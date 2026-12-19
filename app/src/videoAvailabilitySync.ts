import { database } from "./database";
import { refilteringWrites } from "./filterRules";
import { log } from "./logger";
import {
  fetchVideoInfo,
  fetchVideoOEmbedAvailability,
  fetchVideoOEmbed,
  isDeletedVideoError,
  isPrivateVideoError,
} from "./youtube";
import { isYouTubeRateLimitError } from "./youtubeRateLimit";
import { isYouTubeRefusal } from "./youtubeRefusalQuiet";

const AVAILABILITY_CANDIDATE_SCAN = 100;
const AVAILABILITY_CHECK_LIMIT = 12;

/*
 * How long a video's last check is good for, by the video's age.
 *
 * Every refresh of a channel checks up to twelve videos the channel page no
 * longer shows, and the scan walks back as far as it must to find twelve that
 * are due. With one day for everything, that walk reached the whole library:
 * about 22,000 videos asked about every day, nearly all of them years old.
 * Uploads are taken down or made private mostly while they are new, so new
 * videos are asked about daily and the old ones rarely. A deleted video from
 * years ago now leaves the list within three months rather than a day.
 */
export const AVAILABILITY_RECHECK: ReadonlyArray<{ newerThan: string | null; every: string }> = [
  { newerThan: "-7 days", every: "-1 day" },
  { newerThan: "-30 days", every: "-7 days" },
  { newerThan: "-365 days", every: "-30 days" },
  { newerThan: null, every: "-90 days" },
];

const AVAILABILITY_DUE = `AND (availability_checked_at IS NULL OR ${AVAILABILITY_RECHECK.map(({ newerThan, every }) => newerThan
  ? `(COALESCE(published_at, created_at) >= datetime('now', '${newerThan}') AND availability_checked_at <= datetime('now', '${every}'))`
  : `availability_checked_at <= datetime('now', '${every}')`).join(" OR ")})`;

export type VideoAvailabilityCheck = "available" | "deleted" | "private" | "unknown";

export interface VideoAvailabilityAnswer {
  check: VideoAvailabilityCheck;
  /** The uploader's own title, when the oEmbed answer carried one. */
  title: string | null;
}

export async function checkVideoAvailability(
  videoId: string,
  dependencies: {
    oEmbed?: typeof fetchVideoOEmbed;
    videoInfo?: typeof fetchVideoInfo;
  } = {},
): Promise<VideoAvailabilityAnswer> {
  const oEmbed = dependencies.oEmbed ?? fetchVideoOEmbed;
  const videoInfo = dependencies.videoInfo ?? fetchVideoInfo;
  const lightweight = await oEmbed(videoId);
  if (lightweight.availability === "available") return { check: "available", title: lightweight.title };
  if (lightweight.availability === "unknown") return { check: "unknown", title: null };
  try {
    await videoInfo(videoId, { force: true });
    return { check: "available", title: null };
  } catch (error) {
    if (isPrivateVideoError(error)) return { check: "private", title: null };
    if (isDeletedVideoError(error)) return { check: "deleted", title: null };
    throw error;
  }
}

/**
 * What this pass should write down, given the title oEmbed handed back.
 *
 * oEmbed never translates: it answers with what the uploader wrote. The row's
 * `title` may not be that at all — a library kept in French lists a Japanese
 * video under the French title YouTube shows a French reader — so the question
 * "has this upload been renamed?" is asked of the uploader's title (`uploader_title`, or `title_original` on rows
 * stored before that column existed), and of nothing else. Asked of `title`, the answer is yes for every translated video, every
 * day, and the translation is written over within the hour.
 *
 * A row from before that column existed has nothing to compare against, so the
 * uploader's title is written to both: it is the only title anybody has. That
 * is bookkeeping rather than a rename, and `retitled` says so.
 */
export function titleUpdateFor(
  row: { title: string; uploader_title?: string | null; title_original?: string | null },
  uploaded: string | null,
): { write: string; retitled: boolean } | null {
  if (!uploaded) return null;
  if ((row.uploader_title ?? row.title_original ?? "") === uploaded) return null;
  return { write: uploaded, retitled: row.title !== uploaded };
}

export interface ChannelAvailabilitySyncResult {
  checked: number;
  deleted: number;
  private: number;
  retitled: number;
  failed: number;
  rateLimited: boolean;
  /** Left unasked because the address was being refused. Not the same as failed. */
  skipped: number;
}

/** The videos this pass would ask about, newest first. */
export async function availabilityCandidates(
  channelId: string,
  remotelySeenVideoIds: ReadonlySet<string>,
  options: { force?: boolean } = {},
): Promise<{ video_id: string; title: string; uploader_title: string | null }[]> {
  const dueFilter = options.force ? "" : AVAILABILITY_DUE;
  const rows = await database.prepare(`
    SELECT video_id, title, COALESCE(uploader_title, title_original) AS uploader_title FROM videos
    WHERE channel_id = ? AND is_private = 0 AND is_unavailable = 0
      ${dueFilter}
    ORDER BY COALESCE(published_at, created_at) DESC, video_id DESC
    LIMIT ?
  `).all(channelId, AVAILABILITY_CANDIDATE_SCAN) as { video_id: string; title: string; uploader_title: string | null }[];
  return rows
    .filter((row) => !remotelySeenVideoIds.has(row.video_id))
    .slice(0, AVAILABILITY_CHECK_LIMIT);
}

export async function syncChannelVideoAvailability(
  channelId: string,
  remotelySeenVideoIds: ReadonlySet<string>,
  options: { force?: boolean; check?: typeof checkVideoAvailability } = {},
): Promise<ChannelAvailabilitySyncResult> {
  const check = options.check ?? checkVideoAvailability;
  const candidates = await availabilityCandidates(channelId, remotelySeenVideoIds, options);
  const markChecked = database.prepare("UPDATE videos SET availability_checked_at = datetime('now') WHERE video_id = ?");
  const markPrivate = database.prepare(`
    UPDATE videos SET is_private = 1, availability_checked_at = datetime('now'),
      duration = COALESCE(duration, ''), chapters_json = COALESCE(chapters_json, '[]'),
      chapters_fetched_at = datetime('now'), creators_fetched_at = datetime('now')
    WHERE video_id = ?
  `);
  const markDeleted = database.prepare(`
    UPDATE videos SET is_unavailable = 1, is_short = NULL,
      availability_checked_at = datetime('now')
    WHERE video_id = ?
  `);
  const stopPendingDownload = database.prepare(`
    UPDATE downloads SET status = 'deleted', error = NULL, priority = 0,
      finished_at = datetime('now')
    WHERE video_id = ? AND status != 'done'
  `);
  // Both columns at once: see titleUpdateFor for which is being answered.
  const rememberTitle = refilteringWrites(database.prepare("UPDATE videos SET title = ?, uploader_title = ?, title_original = ? WHERE video_id = ?"), 3);
  const result: ChannelAvailabilitySyncResult = {
    checked: 0, deleted: 0, private: 0, retitled: 0, failed: 0, rateLimited: false, skipped: 0,
  };

  for (const row of candidates) {
    try {
      const answer = await check(row.video_id);
      result.checked++;
      if (answer.check === "deleted") {
        await markDeleted.run(row.video_id);
        await stopPendingDownload.run(row.video_id);
        result.deleted++;
        log.info("video.marked_unavailable", { videoId: row.video_id, channelId, source: "channel_sync" });
      } else if (answer.check === "private") {
        await markPrivate.run(row.video_id);
        await stopPendingDownload.run(row.video_id);
        result.private++;
        log.info("video.marked_private", { videoId: row.video_id, channelId, source: "channel_sync" });
      } else {
        await markChecked.run(row.video_id);
        const update = titleUpdateFor(row, answer.title);
        if (update) {
          await rememberTitle.run(update.write, update.write, update.write, row.video_id);
          if (update.retitled) {
            result.retitled++;
            log.info("video.title_corrected", { videoId: row.video_id, channelId, title: update.write });
          }
        }
      }
    } catch (error) {
      if (isYouTubeRateLimitError(error)) {
        result.rateLimited = true;
        break;
      }
      /*
       * A check that was never made is not a check that failed.
       *
       * Once YouTube is refusing this address, every remaining lookup comes
       * back with the same answer without leaving the building. Marking those
       * videos checked recorded a verification that never happened — so they
       * were not looked at again for as long as a real one would have bought
       * — and warning once per video turned one piece of news into a page of
       * it: twelve lines for a single refusal. The pass stops and says so
       * once, carrying the reason the first one gave.
       */
      if (isYouTubeRefusal(error)) {
        result.skipped = candidates.length - result.checked - result.failed;
        log.warn("channel.availability_sync_refused", {
          channelId,
          skipped: result.skipped,
          error: error instanceof Error ? error.message : String(error),
        });
        break;
      }
      result.failed++;
      await markChecked.run(row.video_id);
      log.warn("video.availability_check_failed", {
        videoId: row.video_id,
        channelId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (candidates.length > 0) log.info("channel.availability_sync_complete", { channelId, ...result });
  return result;
}
