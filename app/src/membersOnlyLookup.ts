import { database } from "./database";
import { log } from "./logger";
import { fetchVideoInfo, type VideoInfo } from "./youtube";

/**
 * Members-only videos, as the metadata pass finds them.
 *
 * A channel can let its paying members watch a new upload first and open it to
 * everyone hours or days later. The channel feed lists it all along, as an
 * ordinary upload. The watch page the metadata pass reads for every new video
 * says otherwise (see `playerSaysMembersOnly`), so the pass marks the video
 * then, and the profile's members-only feed setting applies from the start.
 * A video marked this way is asked about again every `MEMBERS_ONLY_RECHECK`
 * and let go once it plays for everyone. A members-only flag from the channel
 * page's own badge, with no lookup behind it, is never cleared here.
 */
export const MEMBERS_ONLY_RECHECK = "-6 hours";

/** For the pass's candidate query: whether a lookup marked the row. */
export const MEMBERS_MARKED_COLUMN = "CASE WHEN members_only_seen_at IS NOT NULL THEN 1 ELSE 0 END AS members_marked";

/** For the pass's candidate query: a marked video that is due to be asked about again. */
export const MEMBERS_ONLY_RECHECK_DUE = `(members_only = 1 AND members_only_seen_at <= datetime('now', '${MEMBERS_ONLY_RECHECK}'))`;

/**
 * The watch-page lookup the metadata pass makes, writing down what it says
 * about membership. A recheck asks YouTube afresh rather than reading back the
 * answer from hours ago.
 */
export async function lookUpVideoNotingMembership(
  videoId: string,
  options: Parameters<typeof fetchVideoInfo>[1],
  marked: boolean,
  fetchInfo: typeof fetchVideoInfo = fetchVideoInfo,
): Promise<VideoInfo> {
  const info = await fetchInfo(videoId, { ...options, force: marked || options?.force });
  if (info.membersOnly) {
    await database.prepare("UPDATE videos SET members_only = 1, members_only_seen_at = datetime('now') WHERE video_id = ?").run(videoId);
    if (!marked) log.info("video.members_only_found", { videoId });
  } else if (marked) {
    await database.prepare("UPDATE videos SET members_only = 0, members_only_seen_at = NULL WHERE video_id = ? AND members_only_seen_at IS NOT NULL").run(videoId);
    log.info("video.members_only_ended", { videoId });
  }
  return info;
}
