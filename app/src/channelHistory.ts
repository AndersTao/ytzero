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

/*
 * A full sync used to walk a channel's whole history every time it came round,
 * about once a day: sixteen requests for a channel with five hundred uploads,
 * and for the largest ones fifty requests that ended in an error and saved
 * nothing. Once the history has been walked to the end, everything past the
 * newest pages is already here. The walk stops at the first page it already
 * knows completely, as long as it has seen the floor.
 */
export function stopAtKnownHistory(known: ReadonlySet<string>, floor = HISTORY_FLOOR): HistoryStop {
  return (collected, pageStart) => {
    if (collected.length < floor || collected.length === pageStart) return false;
    for (let i = pageStart; i < collected.length; i++) if (!known.has(collected[i].videoId)) return false;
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
  const channel = await database.prepare("SELECT last_full_synced_at FROM channels WHERE channel_id = ?")
    .get(channelId) as { last_full_synced_at: string | null } | null;
  // Never walked to the end: nothing here can be trusted to stand for what lies further back.
  if (!channel?.last_full_synced_at) return new Set();
  const rows = await database.prepare("SELECT video_id FROM videos WHERE channel_id = ?").all(channelId) as { video_id: string }[];
  return new Set(rows.map((row) => row.video_id));
}

/**
 * The channel's uploads and streams for a full sync, walked back only as far
 * as is new. A walk that reaches the page cap keeps what it found: the largest
 * channels used to fail there every day and save nothing at all.
 */
export async function fetchChannelHistory(
  channelId: string,
  userId?: number,
): Promise<{ videos: ScrapedVideo[]; streams: ScrapedVideo[] }> {
  const known = await knownVideoIds(channelId);
  const result = { videos: [] as ScrapedVideo[], streams: [] as ScrapedVideo[] };
  // Sequential, so one sync never runs two request chains into YouTube at once.
  for (const tab of ["videos", "streams"] as const) {
    const pass = walk(known);
    result[tab] = tab === "videos"
      ? await fetchAllChannelVideos(channelId, userId, pass.stop)
      : await fetchAllChannelStreams(channelId, userId, pass.stop);
    const reachedPageCap = pass.pages() >= MAX_BROWSE_CONTINUATION_PAGES && !pass.stoppedEarly();
    log[reachedPageCap ? "warn" : "info"]("channel.history_walked", {
      channelId, tab, videos: result[tab].length, pages: pass.pages() + 1, stoppedEarly: pass.stoppedEarly(), reachedPageCap,
    });
  }
  return result;
}
