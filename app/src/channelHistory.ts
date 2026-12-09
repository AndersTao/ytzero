import { database } from "./database";
import { log } from "./logger";
import {
  fetchAllChannelStreams,
  fetchAllChannelVideos,
  MAX_BROWSE_CONTINUATION_PAGES,
  type HistoryStop,
  type ScrapedVideo,
} from "./youtube";

/*
 * How much of a channel's history a full sync must still see, however much of
 * it is already known: the availability pass asks after the newest hundred
 * rows the sync did not see, so anything newer than that has to have been seen.
 */
export const HISTORY_FLOOR = 100;

/** How new an upload must be for a full sync to add it once a channel's history is settled. */
export const RECENT_UPLOAD_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/*
 * Once a channel has had its first full sync, or its history is too long to
 * walk to the end, anything older than a month that the library does not have
 * is not wanted: it was removed on purpose, or it lies beyond what the walk
 * can reach. Adding it back cost the largest channels thousands of rows and a
 * day of lookups to date them. New uploads arrive through push and the feed
 * long before they are a month old. A live stream is always current.
 */
export function isRecentUpload(video: Pick<ScrapedVideo, "publishedAt" | "isLive">, now = Date.now()): boolean {
  if (video.isLive) return true;
  const at = Date.parse(video.publishedAt ?? "");
  return Number.isFinite(at) && now - at <= RECENT_UPLOAD_WINDOW_MS;
}

/*
 * A full sync used to walk a channel's whole history every time it came round,
 * about once a day: sixteen requests for a channel with five hundred uploads,
 * and for the largest ones fifty requests that ended in an error and saved
 * nothing. Once the history has been walked to the end, everything past the
 * newest pages is already here. The walk stops at the first page it already
 * knows completely, as long as it has seen the floor.
 */
export function stopAtKnownHistory(
  known: ReadonlySet<string>,
  floor = HISTORY_FLOOR,
  recentOnly = false,
  now = Date.now(),
): HistoryStop {
  // With a settled history, an old upload the library lacks counts as known: it is not going to be added.
  const settled = (video: ScrapedVideo) => known.has(video.videoId) || (recentOnly && !isRecentUpload(video, now));
  return (collected, pageStart) => {
    if (collected.length < floor || collected.length === pageStart) return false;
    for (let i = pageStart; i < collected.length; i++) if (!settled(collected[i])) return false;
    return true;
  };
}

interface Walk { stop: HistoryStop; pages: () => number; stoppedEarly: () => boolean }

function walk(known: ReadonlySet<string>, recentOnly: boolean): Walk {
  const stop = stopAtKnownHistory(known, HISTORY_FLOOR, recentOnly);
  let pages = 0;
  let stopped = false;
  return {
    stop: (collected, pageStart) => {
      pages++;
      stopped = stop(collected, pageStart);
      return stopped;
    },
    pages: () => pages,
    stoppedEarly: () => stopped,
  };
}

async function channelVideoIds(channelId: string): Promise<Set<string>> {
  const rows = await database.prepare("SELECT video_id FROM videos WHERE channel_id = ?").all(channelId) as { video_id: string }[];
  return new Set(rows.map((row) => row.video_id));
}

async function knownVideoIds(channelId: string): Promise<Set<string> | null> {
  const channel = await database.prepare("SELECT last_full_synced_at FROM channels WHERE channel_id = ?")
    .get(channelId) as { last_full_synced_at: string | null } | null;
  // Never walked to the end: nothing here can be trusted to stand for what lies further back.
  if (!channel?.last_full_synced_at) return null;
  return channelVideoIds(channelId);
}

/**
 * The channel's uploads and streams for a full sync, walked back only as far
 * as is new. A walk that reaches the page cap keeps what it found: the largest
 * channels used to fail there every day and save nothing at all.
 *
 * Once the history is settled (see isRecentUpload), what comes back holds
 * only uploads the library has and recent ones it lacks.
 */
export async function fetchChannelHistory(
  channelId: string,
  userId?: number,
): Promise<{ videos: ScrapedVideo[]; streams: ScrapedVideo[]; recentOnly: boolean }> {
  const knownIds = await knownVideoIds(channelId);
  let known = knownIds ?? new Set<string>();
  const result = { videos: [] as ScrapedVideo[], streams: [] as ScrapedVideo[], recentOnly: knownIds !== null };
  // Sequential, so one sync never runs two request chains into YouTube at once.
  for (const tab of ["videos", "streams"] as const) {
    const pass = walk(known, result.recentOnly);
    result[tab] = tab === "videos"
      ? await fetchAllChannelVideos(channelId, userId, pass.stop)
      : await fetchAllChannelStreams(channelId, userId, pass.stop);
    const reachedPageCap = pass.pages() >= MAX_BROWSE_CONTINUATION_PAGES && !pass.stoppedEarly();
    if (reachedPageCap) result.recentOnly = true;
    log[reachedPageCap ? "warn" : "info"]("channel.history_walked", {
      channelId, tab, videos: result[tab].length, pages: pass.pages() + 1, stoppedEarly: pass.stoppedEarly(), reachedPageCap,
    });
  }
  if (!result.recentOnly) return result;
  if (!knownIds) known = await channelVideoIds(channelId);
  const now = Date.now();
  let skipped = 0;
  for (const tab of ["videos", "streams"] as const) {
    result[tab] = result[tab].filter((video) => known.has(video.videoId) || isRecentUpload(video, now) || (skipped++, false));
  }
  if (skipped) log.info("channel.history_old_skipped", { channelId, skipped });
  return result;
}
