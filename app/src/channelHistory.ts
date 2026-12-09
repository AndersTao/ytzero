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

/** How new an upload must be for the library to add it on its own. */
export const RECENT_UPLOAD_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/*
 * The library takes in new uploads only. Anything older than a month that it
 * does not have, whether it was removed on purpose or never came in, stays
 * out, from a channel's history walk, its feed and its pushes alike. Adding
 * old uploads cost the largest channels thousands of rows each and a day of
 * lookups to date them. New uploads arrive through push and the feed long
 * before they are a month old. A live stream is always current.
 *
 * Playlists someone follows or imports, and videos imported by hand, are
 * asked for and still come in whole.
 */
export function isRecentUpload(video: { publishedAt?: string | null; isLive?: boolean }, now = Date.now()): boolean {
  if (video.isLive) return true;
  const at = Date.parse(video.publishedAt ?? "");
  return Number.isFinite(at) && now - at <= RECENT_UPLOAD_WINDOW_MS;
}

/*
 * A full sync used to walk a channel's whole history every time it came round,
 * about once a day: sixteen requests for a channel with five hundred uploads,
 * and for the largest ones fifty requests that ended in an error and saved
 * nothing. The walk now stops, once it has seen the floor, at the first page
 * with nothing on it to add: every upload there is either known or too old.
 */
export function stopAtKnownHistory(known: ReadonlySet<string>, floor = HISTORY_FLOOR, now = Date.now()): HistoryStop {
  const settled = (video: ScrapedVideo) => known.has(video.videoId) || !isRecentUpload(video, now);
  return (collected, pageStart) => {
    if (collected.length < floor || collected.length === pageStart) return false;
    for (let i = pageStart; i < collected.length; i++) if (!settled(collected[i])) return false;
    return true;
  };
}

interface Walk { stop: HistoryStop; pages: () => number; stoppedEarly: () => boolean }

function walk(known: ReadonlySet<string>): Walk {
  const stop = stopAtKnownHistory(known);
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

async function knownVideoIds(channelId: string): Promise<Set<string>> {
  const rows = await database.prepare("SELECT video_id FROM videos WHERE channel_id = ?").all(channelId) as { video_id: string }[];
  return new Set(rows.map((row) => row.video_id));
}

/**
 * The channel's uploads and streams for a full sync, walked back only as far
 * as is new: the ones the library has, and recent ones it lacks.
 */
export async function fetchChannelHistory(
  channelId: string,
  userId?: number,
): Promise<{ videos: ScrapedVideo[]; streams: ScrapedVideo[] }> {
  const known = await knownVideoIds(channelId);
  const result = { videos: [] as ScrapedVideo[], streams: [] as ScrapedVideo[] };
  const now = Date.now();
  let skipped = 0;
  // Sequential, so one sync never runs two request chains into YouTube at once.
  for (const tab of ["videos", "streams"] as const) {
    const pass = walk(known);
    const found = tab === "videos"
      ? await fetchAllChannelVideos(channelId, userId, pass.stop)
      : await fetchAllChannelStreams(channelId, userId, pass.stop);
    const reachedPageCap = pass.pages() >= MAX_BROWSE_CONTINUATION_PAGES && !pass.stoppedEarly();
    log[reachedPageCap ? "warn" : "info"]("channel.history_walked", {
      channelId, tab, videos: found.length, pages: pass.pages() + 1, stoppedEarly: pass.stoppedEarly(), reachedPageCap,
    });
    result[tab] = found.filter((video) => known.has(video.videoId) || isRecentUpload(video, now) || (skipped++, false));
  }
  if (skipped) log.info("channel.history_old_skipped", { channelId, skipped });
  return result;
}
