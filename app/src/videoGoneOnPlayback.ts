import { database } from "./database";
import { log } from "./logger";
import { isDeletedVideoError, isMembersOnlyVideoError, isPrivateVideoError } from "./youtubeVideoAvailability";

/**
 * Write down what a failed playback already found out.
 *
 * A video removed by its uploader is discovered twice over: the availability
 * sync asks YouTube about it on a cycle, and a reader opens it and is told
 * plainly that it is gone. Only the first was ever written down — so a video
 * somebody had just been refused stayed in their feed, looking perfectly
 * ordinary, until the sync's turn came round.
 *
 * That turn can be a while. Each video is re-asked at most once a day and only
 * a dozen per channel per pass, so a video deleted just after its last check is
 * offered for another day at least. The reader has already paid for the answer
 * by being turned away; this is only a matter of keeping it.
 *
 * Refusals are not this. "Sign in to confirm you're not a bot" is about the
 * address, says nothing about the video, and marking on it would empty a
 * library over one bad afternoon — which is why the two predicates below are
 * narrow and neither of them matches a refusal.
 */
export async function recordVideoGone(videoId: string, error: unknown): Promise<boolean> {
  const isPrivate = isPrivateVideoError(error);
  if (!isPrivate && !isDeletedVideoError(error)) return false;
  const column = isPrivate ? "is_private" : "is_unavailable";
  // Only ever from 0 to 1: a row already marked needs nothing, and the write is
  // skipped rather than repeated on every retry behind a stuck player.
  const result = await database.prepare(
    `UPDATE videos SET ${column} = 1, availability_checked_at = datetime('now')
     WHERE video_id = ? AND ${column} = 0`
  ).run(videoId);
  const changed = Number((result as { changes?: number } | undefined)?.changes ?? 0) > 0;
  if (changed) {
    log.info("video.gone_on_playback", { videoId, reason: isPrivate ? "private" : "deleted" });
  }
  return changed;
}

/**
 * How long a playback's word that a video is for members only outweighs a
 * feed that lists it as an ordinary upload.
 *
 * The RSS feed is taken to hold public uploads only, and clears the flag when
 * it sees a video. But a channel can put a video out for its members first and
 * the feed lists it all the same, so the flag a playback just set would be
 * gone at the next refresh. For this long the playback's answer stands; after
 * it the feed decides again, and a video that is still for members only is
 * marked again by the next person turned away.
 */
export const MEMBERS_ONLY_SEEN_HOLDS = "-1 day";

/**
 * A playback was told the video is for the channel's members only: mark it,
 * so the feed and the players can say so instead of failing. True when it was
 * not marked before.
 */
export async function recordMembersOnly(videoId: string, error: unknown): Promise<boolean> {
  if (!isMembersOnlyVideoError(error)) return false;
  const before = await database.prepare("SELECT members_only FROM videos WHERE video_id = ?")
    .get<{ members_only: number }>(videoId);
  if (!before) return false;
  await database.prepare(
    `UPDATE videos SET members_only = 1, members_only_seen_at = datetime('now') WHERE video_id = ?`
  ).run(videoId);
  if (before.members_only === 1) return false;
  log.info("video.members_only_on_playback", { videoId });
  return true;
}

/**
 * Whether a playback found the video for members only within the last hour:
 * the relay asked for just after the full-quality stream was refused gets the
 * same answer, rather than a stream that fails without saying why.
 */
export async function membersOnlySeenRecently(videoId: string): Promise<boolean> {
  const row = await database.prepare(
    `SELECT 1 AS seen FROM videos WHERE video_id = ? AND members_only = 1
       AND members_only_seen_at > datetime('now', '-60 minutes')`
  ).get<{ seen: number }>(videoId);
  return Boolean(row);
}
