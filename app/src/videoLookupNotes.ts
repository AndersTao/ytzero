import { database } from "./database";
import { getSetting, setSetting } from "./db";
import { log } from "./logger";
import { fetchVideoInfo, type VideoInfo } from "./youtube";

/**
 * What the metadata pass's watch-page lookup says beyond length and date:
 * whether the video is for members only, and whether it is a premiere that
 * has not gone out yet.
 *
 * Members-only videos, as the metadata pass finds them.
 *
 * A channel can let its paying members watch a new upload first and open it to
 * everyone hours or days later. The channel feed lists it all along, as an
 * ordinary upload. The watch page the metadata pass reads for every new video
 * says otherwise (see `playerSaysMembersOnly`), so the pass marks the video
 * then, and the profile's members-only feed setting applies from the start.
 * A video marked this way is asked about again every `MEMBERS_ONLY_RECHECK`
 * and let go once it plays for everyone, dated from then (`public_at`). A members-only flag from the channel
 * page's own badge, with no lookup behind it, is never cleared here.
 */
export const MEMBERS_ONLY_RECHECK = "-6 hours";

/** For the pass's candidate query: whether a lookup marked the row. */
export const MEMBERS_MARKED_COLUMN = "CASE WHEN members_only_seen_at IS NOT NULL THEN 1 ELSE 0 END AS members_marked";

/** For the pass's candidate query: a marked video that is due to be asked about again. */
export const MEMBERS_ONLY_RECHECK_DUE = `(members_only = 1 AND members_only_seen_at <= datetime('now', '${MEMBERS_ONLY_RECHECK}'))`;

/**
 * Premieres, as the metadata pass finds them.
 *
 * A premiere comes in through the channel feed (or a push) as an ordinary
 * upload with no length, and opening it fails until it goes out. The watch
 * page says it is upcoming and when it starts, so the pass stores it as
 * upcoming, which every player leaves off Main, with `scheduled_start_at`.
 * The live-status refresh keeps an upcoming video until that time even when
 * the channel's live listings do not name it (premieres are not live
 * streams); after it, the video is an ordinary one again and the pass looks
 * it up once more for its length.
 */
export const SCHEDULED_START_PENDING = "(scheduled_start_at IS NOT NULL AND scheduled_start_at > datetime('now'))";

const NO_LENGTH_REOPENED = "premieres_no_length_reopened";

/**
 * Once: let the metadata pass look again at the last two weeks' videos it
 * noted as having no length. Premieres were among them, stored as ordinary
 * uploads that would not play, before the pass knew to look for a schedule.
 */
export async function reopenNoLengthVideosOnce(): Promise<void> {
  if (getSetting(NO_LENGTH_REOPENED) === "1") return;
  const result = await database.prepare(
    `UPDATE videos SET duration = NULL
     WHERE duration = '' AND live_status = 'none' AND is_private = 0 AND is_unavailable = 0
       AND created_at >= datetime('now', '-14 days')`
  ).run();
  await setSetting(NO_LENGTH_REOPENED, "1");
  log.info("video.no_length_reopened", { videos: Number((result as { changes?: number }).changes ?? 0) });
}

/**
 * Marks a video a watch-page lookup found for members only. The mark is then
 * asked about again every `MEMBERS_ONLY_RECHECK`, like one the pass made.
 */
export async function noteMembersOnly(videoId: string): Promise<void> {
  await database.prepare("UPDATE videos SET members_only = 1, members_only_seen_at = datetime('now') WHERE video_id = ?").run(videoId);
}

/**
 * The watch-page lookup the metadata pass makes, writing down what it says
 * about membership and about a premiere still to come. A recheck asks YouTube
 * afresh rather than reading back the answer from hours ago.
 */
export async function lookUpVideoNoting(
  videoId: string,
  options: Parameters<typeof fetchVideoInfo>[1],
  marked: boolean,
  storedLiveStatus: string,
  fetchInfo: typeof fetchVideoInfo = fetchVideoInfo,
): Promise<VideoInfo> {
  const info = await fetchInfo(videoId, { ...options, force: marked || options?.force });
  if (info.liveStatus === "upcoming" && info.scheduledStart && storedLiveStatus === "none") {
    await database.prepare(
      "UPDATE videos SET live_status = 'upcoming', scheduled_start_at = ?, duration = NULL WHERE video_id = ? AND live_status = 'none'"
    ).run(info.scheduledStart, videoId);
    log.info("video.premiere_found", { videoId, startsAt: info.scheduledStart });
  }
  if (info.membersOnly) {
    await noteMembersOnly(videoId);
    if (!marked) log.info("video.members_only_found", { videoId });
  } else if (marked) {
    // Out for everyone now: dated today, so the feed lists it among the new
    // videos rather than back on the day the channel's members got it.
    const openedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    await database.prepare(
      `UPDATE videos SET members_only = 0, members_only_seen_at = NULL, published_at = ?, published_at_approximate = 0, public_at = ?
       WHERE video_id = ? AND members_only_seen_at IS NOT NULL`
    ).run(openedAt, openedAt, videoId);
    log.info("video.members_only_ended", { videoId, openedAt });
  }
  return info;
}
