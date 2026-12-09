import { RECENT_UPLOAD_WINDOW_MS } from "./channelHistory";
import { database } from "./database";

/** How new a video found only through a channel's playlist must be to be added. */
export const PLAYLIST_NEW_VIDEO_WINDOW_MS = RECENT_UPLOAD_WINDOW_MS;

const KNOWN_LOOKUP_CHUNK = 500;

/*
 * Which of a playlist's videos a channel's full sync may import.
 *
 * The full sync imports up to 25 of the channel's playlists, and anything in
 * them it has never seen becomes a new row. For a channel whose upload history
 * was walked to the end, that is nothing: every upload is already here. For
 * the largest channels it was thousands of uploads from years back, most with
 * no date beyond the playlist page's, each then looked up one by one to fill
 * in the date and length. A channel's playlists now only add a video the
 * playlist's own feed dates within the last month. The rest of the playlist is
 * still recorded wherever its videos are already known.
 *
 * A playlist someone follows or imports is not a channel's full sync and is
 * imported whole, as before.
 */
export async function videosWorthImporting<T extends { videoId: string }>(
  videos: readonly T[],
  publishedAt: (videoId: string) => string | null | undefined,
  recentOnly: boolean,
  now = Date.now(),
): Promise<T[]> {
  if (!recentOnly || videos.length === 0) return [...videos];
  const known = new Set<string>();
  for (let i = 0; i < videos.length; i += KNOWN_LOOKUP_CHUNK) {
    const ids = videos.slice(i, i + KNOWN_LOOKUP_CHUNK).map((video) => video.videoId);
    const rows = await database.prepare(`SELECT video_id FROM videos WHERE video_id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as { video_id: string }[];
    for (const row of rows) known.add(row.video_id);
  }
  return videos.filter((video) => {
    if (known.has(video.videoId)) return true;
    const at = Date.parse(publishedAt(video.videoId) ?? "");
    return Number.isFinite(at) && now - at <= PLAYLIST_NEW_VIDEO_WINDOW_MS;
  });
}
