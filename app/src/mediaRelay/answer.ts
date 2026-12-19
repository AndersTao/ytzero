import type { Context } from "hono";
import { getDownload } from "../downloader";
import { log } from "../logger";
import { notePlayback } from "../playbackActivity";
import { cachedMedia, growingFileResponse, mimeFor, partialFileResponse, pendingFetch, startFetch, streamingRangeResponse, type MediaKind } from "./cache";
import { localFileResponse } from "./file";

/**
 * Serve one video's bytes from this server: a finished download, a kept copy,
 * or a yt-dlp fetch served as it arrives. Behind the native apps'
 * relay tickets (see nativePlaybackRoutes).
 */
export async function answerMedia(c: Context, userId: number, videoId: string, kind: MediaKind, height: number, options: { bounded?: boolean; quiet?: boolean } = {}): Promise<Response> {
  const bounded = options.bounded ?? true;
  const askedAt = Date.now();
  // Somebody is watching: the background passes stand aside until they stop.
  notePlayback();
  /*
   * Every path says how long it took and which copy answered — the ones that
   * cost nothing included. Served from a kept file, this route used to log
   * nothing at all, so a quiet log meant either the fastest path or no
   * request, and reading it required knowing which silences were good ones.
   */
  const answered = (by: string, response: Response) => {
    // An HLS player asks once per segment: hundreds of these a video.
    if (options.quiet) return response;
    log.info("invidious.media_answered", {
      videoId, kind, height, by, ms: Date.now() - askedAt,
      // What was asked for and what went back. Without these a kept copy
      // answered "cached, 0 ms" and said nothing about the hundred megabytes
      // it had just promised to push down one socket.
      asked: c.req.header("range") ?? null,
      sent: response.headers.get("content-range") ?? response.headers.get("content-length"),
    });
    return response;
  };

  /*
   * A kept copy answers immediately, at the quality that was chosen, without
   * asking YouTube for anything — but only for the muxed file it is. A client
   * asking for a separate track wants that track, not a file with both.
   */
  const download = kind === "muxed" ? await getDownload(userId, videoId) : null;
  if (download?.status === "done" && download.path) {
    const response = localFileResponse(download.path, c.req.header("range"), undefined, bounded);
    if (response) return answered("downloaded", response);
  }

  // Fetched for an earlier play, or by the warm when the video was opened.
  const kept = cachedMedia(videoId, kind, height);
  if (kept) {
    const response = localFileResponse(kept, c.req.header("range"), mimeFor(kind, kept), bounded);
    if (response) return answered("cached", response);
  }

  const range = c.req.header("range");

  /*
   * One source for the whole of a video, and it is this server's own file.
   *
   * There used to be a second: the address YouTube would have served, raced
   * against the fetch so that a working one answered first. It served the
   * profile's progressive stream — one stream, whatever the link asked for —
   * so a client playing the 1080p track got a few megabytes of the muxed
   * file before the fetch took over, and a client playing the separate audio
   * track got video. Two files under one address. It plays for a while and
   * stops in the middle, nothing is logged at either end, and the second
   * attempt is perfect because by then the file is cached and every byte
   * comes from it.
   *
   * A shortcut that has to be right about which file it is serving, and is
   * not, is not a shortcut. The fetch answers in about a second, and it
   * answers with the track that was asked for.
   */
  const arriving = pendingFetch(videoId, kind, height) ?? startFetch(userId, videoId, kind, height);
  if (arriving) {
    /*
     * No range at all means the whole file, and that is a downloader.
     *
     * A player asks in ranges and comes back for more, so it is served as
     * the file arrives. A downloader issues one plain GET and expects one
     * complete body — answered with a partial one it saves a truncated file
     * or calls the download failed, which is what a client reported.
     */
    if (!range) return answered("streamed-file", await growingFileResponse(arriving, kind));
    if (!bounded) return answered("streamed-range", await streamingRangeResponse(arriving, range, kind));
    const served = await partialFileResponse(arriving, range, c.req.raw.signal, kind);
    if (served) return answered("fetch", served);
  }
  /*
   * Nothing came back, and the two reasons for that are not the same event.
   * A native player opens connections it abandons a moment later — probing
   * the file, then reopening at the byte it actually wants — and answering a
   * request nobody is listening to with a 502 logged as a failure buries the
   * real refusals among them.
   */
  if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
  log.warn("invidious.media_unavailable", { videoId, kind, height, range: range ?? null, downloaded: Boolean(download?.path) });
  return c.json({ error: "video unavailable" }, 502);
}
