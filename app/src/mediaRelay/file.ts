import { existsSync, statSync } from "node:fs";

/*
 * Serving the disk cache's own files. The native apps play from them, and the
 * Invidious relay falls back to them when YouTube refuses.
 */

/**
 * The most one range answer carries.
 *
 * A player opens with `bytes=0-`, meaning the rest of the file, and a kept
 * copy could answer that literally: a hundred megabytes in a single body, on a
 * socket held open for as long as the player takes to drink it. It reads at
 * the speed it plays, so the gaps between its reads are minutes, and anything
 * between here and the phone — this server's own idle timeout at two minutes,
 * a reverse proxy, a CDN — closes a connection that quiet. The video stops in
 * the middle of nowhere, and nothing on either side calls it an error.
 *
 * So every answer is bounded, and the player comes back for the next one, the
 * way it already does while a file is still arriving. Eight megabytes is about
 * a minute of the 1080p tracks here.
 */
export const MAX_ANSWER_BYTES = 8 * 1024 * 1024;

/**
 * A downloaded file, served with the byte ranges a player seeks by.
 *
 * The local copy is preferred over resolving anything upstream: it is already
 * the quality that was chosen, it costs no yt-dlp call, and it plays when
 * YouTube would refuse us.
 *
 * A request with no range at all is a downloader rather than a player: it gets
 * the file entire, because a bounded answer is a truncated download.
 */
export function localFileResponse(path: string, range: string | undefined, contentType?: string, bounded = true): Response | null {
  if (!existsSync(path)) return null;
  const size = statSync(path).size;
  const type = contentType ?? (path.endsWith(".webm") ? "video/webm" : "video/mp4");
  const file = Bun.file(path);
  const match = range?.match(/bytes=(\d*)-(\d*)/);
  if (!match) {
    return new Response(file, {
      headers: { "Content-Type": type, "Content-Length": String(size), "Accept-Ranges": "bytes" },
    });
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || start >= size) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  // AVPlayer rejects an answer shorter than the range it asked for, so native
  // players get the whole range; Invidious clients get bounded answers (above).
  const last = Math.min(Number.isFinite(end) ? end : size - 1, bounded ? start + MAX_ANSWER_BYTES - 1 : Number.POSITIVE_INFINITY, size - 1);
  return new Response(file.slice(start, last + 1), {
    status: 206,
    headers: {
      "Content-Type": type,
      "Content-Length": String(last - start + 1),
      "Content-Range": `bytes ${start}-${last}/${size}`,
      "Accept-Ranges": "bytes",
    },
  });
}
