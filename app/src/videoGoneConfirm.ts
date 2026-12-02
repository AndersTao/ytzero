import { database } from "./database";
import { log } from "./logger";
import { checkVideoAvailability, type VideoAvailabilityAnswer } from "./videoAvailabilitySync";

type Gone = "deleted" | "private";

/**
 * Something said a video is gone: its watch page while the suggestions beside
 * it were fetched, or a download that failed. That wording alone is not proof.
 * "Video unavailable" is also what a video blocked in this country says, and
 * what YouTube has said to an address it is turning away. So the video is
 * asked about once more, the way the daily availability sync asks (oEmbed
 * first, the watch page only after it says no), and only that answer is
 * written down. Unknown, refused or failing: nothing is written, and the sync
 * gets to it in its own time.
 */
export async function confirmVideoGone(
  videoId: string,
  source: string,
  check: (videoId: string) => Promise<VideoAvailabilityAnswer> = checkVideoAvailability,
  mark: (videoId: string, gone: Gone) => Promise<boolean> = markGone,
): Promise<Gone | null> {
  let answer: VideoAvailabilityAnswer;
  try {
    answer = await check(videoId);
  } catch {
    return null;
  }
  if (answer.check !== "deleted" && answer.check !== "private") return null;
  if (await mark(videoId, answer.check)) log.info(answer.check === "deleted" ? "video.marked_unavailable" : "video.marked_private", { videoId, source });
  return answer.check;
}

/** As the availability sync marks them. True when the row changed. */
async function markGone(videoId: string, gone: Gone): Promise<boolean> {
  const result = gone === "deleted"
    ? await database.prepare(`
        UPDATE videos SET is_unavailable = 1, is_short = NULL, availability_checked_at = datetime('now')
        WHERE video_id = ? AND is_unavailable = 0
      `).run(videoId)
    : await database.prepare(`
        UPDATE videos SET is_private = 1, availability_checked_at = datetime('now'),
          duration = COALESCE(duration, ''), chapters_json = COALESCE(chapters_json, '[]'),
          chapters_fetched_at = datetime('now'), creators_fetched_at = datetime('now')
        WHERE video_id = ? AND is_private = 0
      `).run(videoId);
  const changed = Number((result as { changes?: number } | undefined)?.changes ?? 0) > 0;
  if (changed) {
    await database.prepare(`
      UPDATE downloads SET status = 'deleted', error = NULL, priority = 0, finished_at = datetime('now')
      WHERE video_id = ? AND status != 'done'
    `).run(videoId);
  }
  return changed;
}
