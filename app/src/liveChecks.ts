import { database } from "./database";
import { log } from "./logger";
import { persistDirectVideoInfo } from "./videoInfoPersistence";
import { SCHEDULED_START_PENDING } from "./videoLookupNotes";
import { fetchVideoInfo, type VideoInfo } from "./youtube";
import { isYouTubeRateLimitError, isYouTubeRefusalError } from "./youtubeRateLimit";

/*
 * Live checks, per channel.
 *
 * Asking a channel whether it is live costs two requests, and the live pass
 * asked every followed channel every few minutes: thousands of requests an
 * hour, most of the server's traffic to YouTube, for channels nobody watches
 * live. So a channel is asked only when a profile that follows it has turned
 * its live checks on (`user_channels.live_checks`); they are off by default.
 *
 * A channel's streams still arrive without them: a push announces a stream
 * when it is scheduled or starts, and it is stored as upcoming or live. What
 * the live pass also did was end it, so it could reach the feed as a
 * recording. For channels without live checks that is done here, a lookup of
 * each such video on its own watch page, at most every `SETTLE_INTERVAL_MS`:
 * usually nothing to look up at all.
 */

/** SQL: channel `c` is followed by a profile that has its live checks on. */
export const LIVE_CHECKED_CHANNEL = `EXISTS (SELECT 1 FROM user_channels live_check
  WHERE live_check.channel_id = c.channel_id AND live_check.followed = 1 AND live_check.live_checks = 1)`;

export async function channelIsLiveChecked(channelId: string): Promise<boolean> {
  const row = await database.prepare(
    "SELECT 1 AS present FROM user_channels WHERE channel_id = ? AND followed = 1 AND live_checks = 1 LIMIT 1"
  ).get(channelId);
  return Boolean(row);
}

export const SETTLE_INTERVAL_MS = 30 * 60_000;
const SETTLE_BATCH = 10;
let lastSettledAt = 0;

/**
 * Settle the streams of channels without live checks, when the last time was
 * long enough ago. Returns whether any video's live state changed.
 */
export async function settleUncheckedStreamsWhenDue(now = Date.now()): Promise<boolean> {
  if (now - lastSettledAt < SETTLE_INTERVAL_MS) return false;
  lastSettledAt = now;
  return (await settleUncheckedStreams()).changed > 0;
}

/**
 * Look up the followed channels' videos stored as live or upcoming whose
 * channel has no live checks, and store what their watch pages say now. A
 * premiere or stream with a start still ahead is left until then.
 */
export async function settleUncheckedStreams(
  fetchInfo: (videoId: string) => Promise<VideoInfo> = (videoId) => fetchVideoInfo(videoId, { force: true }),
): Promise<{ checked: number; changed: number }> {
  const rows = await database.prepare(
    `SELECT v.video_id, v.live_status FROM videos v JOIN channels c ON c.channel_id = v.channel_id
     WHERE v.live_status IN ('live', 'upcoming') AND NOT ${SCHEDULED_START_PENDING.replaceAll("scheduled_start_at", "v.scheduled_start_at")}
       AND c.external = 0 AND c.manual_status = 'active'
       AND EXISTS (SELECT 1 FROM user_channels uc WHERE uc.channel_id = c.channel_id AND uc.followed = 1)
       AND NOT ${LIVE_CHECKED_CHANNEL}
     ORDER BY COALESCE(v.published_at, v.created_at) DESC
     LIMIT ?`
  ).all(SETTLE_BATCH) as { video_id: string; live_status: string }[];
  let checked = 0;
  let changed = 0;
  for (const row of rows) {
    let info: VideoInfo;
    try {
      info = await fetchInfo(row.video_id);
    } catch (error) {
      log.warn("live.settle_failed", { videoId: row.video_id, error: error instanceof Error ? error.message : String(error) });
      if (isYouTubeRateLimitError(error) || isYouTubeRefusalError(error)) break;
      continue;
    }
    checked++;
    if (info.videoId !== row.video_id) continue;
    await persistDirectVideoInfo(info);
    if (info.liveStatus !== row.live_status) {
      changed++;
      log.info("live.settled", { videoId: row.video_id, from: row.live_status, to: info.liveStatus });
    }
  }
  if (rows.length) log.info("live.settle_complete", { candidates: rows.length, checked, changed });
  return { checked, changed };
}
