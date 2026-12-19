import type { Context, Hono } from "hono";
import { existsSync, statSync } from "node:fs";
import { isChildUser } from "../../childTime";
import { database } from "../../database";
import { ytdlpStatus } from "../../downloadConfig";
import { getDirectVideoResponse, getDownload, listSubtitleFiles, srtToVtt } from "../../downloader";
import { log } from "../../logger";
import { nativePlaybackAccess } from "../../nativePlayback";
import { normalizeSubtitleLanguage, subtitleStreamForVideo } from "../../subtitleAvailability";
import { fetchSubtitleUpstream, MAX_SUBTITLE_BYTES, proxySubtitleResponse } from "../../subtitleUpstream";
import { validYouTubeVideoId } from "../../youtubeComments";
import { captionPreferences } from "./captionLanguages";
import { localFileResponse } from "./fileResponse";
import { separateTrack, separateTrackResource } from "./separateTracks";
import { servedDownload } from "./servedDownload";
import { assembledResponse, probeLength } from "./progressiveStream";
import { compatSigningSecret } from "./policy";
import { claimedProfile, linkValid, mediaResource } from "./signedLinks";
import { RELAY_HEIGHT } from "./videoDetail";
import { cachedMedia, growingFileResponse, mimeFor, offeredHeight, pendingFetch, partialFileResponse, startFetch, type MediaKind } from "../../mediaRelay/cache";
import { localFileResponse as cacheFileResponse } from "../../mediaRelay/file";

const LANGUAGE_CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

/** The link is the only credential here, so the profile it names must still exist and still be allowed this API. */
async function profileStillAllowed(userId: number): Promise<boolean> {
  return Boolean(await database.prepare("SELECT 1 FROM users WHERE id = ?").get(userId)) && !await isChildUser(userId);
}

async function verifiedLink(c: Context, resource: string, videoId: string): Promise<number | null> {
  const userId = claimedProfile(c.req.query("u"));
  if (userId === null) return null;
  if (!linkValid(await compatSigningSecret(), resource, userId, videoId, c.req.query("expires"), c.req.query("signature"))) return null;
  return await profileStillAllowed(userId) ? userId : null;
}

/** Our disk cache, after the relay: a cached file, or the one a fetch is writing as it arrives. */
async function diskCacheResponse(
  userId: number,
  videoId: string,
  height: number,
  range: string | null,
  headOnly: boolean,
  signal: AbortSignal,
  kind: MediaKind = "muxed",
): Promise<Response | null> {
  const kept = cachedMedia(videoId, kind, height);
  if (kept) {
    const response = cacheFileResponse(kept, range ?? undefined, mimeFor(kind, kept));
    if (!response) return null;
    return headOnly ? new Response(null, { status: response.status, headers: response.headers }) : response;
  }
  // A probe is not worth a yt-dlp run; the player's next request starts it.
  if (headOnly) return null;
  const arriving = pendingFetch(videoId, kind, height) ?? startFetch(userId, videoId, kind, height);
  if (!arriving) return null;
  return range ? await partialFileResponse(arriving, range, signal, kind) : await growingFileResponse(arriving, kind);
}

const expiredLink = (c: Context) => c.json({ error: "expired or invalid link" }, 403);

/**
 * The bytes themselves. Both routes are reached by a media player that carries
 * no credentials, so the link's signature is the whole authorisation: it names
 * the profile, the video, the kind of resource and the hour it expires.
 */
export function registerMediaRoutes(app: Hono): void {
  app.on(["GET", "HEAD"], "/api/v1/media/:id", async (c) => {
    const videoId = c.req.param("id");
    if (!validYouTubeVideoId(videoId)) return c.json({ error: "not found" }, 404);
    // A link naming a lower quality is signed with it; the relay carries one stream, so only the cache can answer that one.
    const asked = c.req.query("height") === undefined ? null : offeredHeight(c.req.query("height"));
    // A picture without sound, or the sound alone: only the cache holds those.
    const track = separateTrack((name) => c.req.query(name));
    const userId = await verifiedLink(c, track ? separateTrackResource(track) : mediaResource(asked), videoId);
    if (userId === null) return expiredLink(c);
    const cacheOnly = asked !== null || track !== null;
    const headOnly = c.req.method === "HEAD";
    const range = c.req.header("range") ?? null;

    const access = await nativePlaybackAccess(userId, videoId);
    if ("error" in access) return c.json({ error: access.error }, access.status);

    // A kept copy answers immediately, at the quality that was chosen, without asking YouTube for anything.
    // Only in a form the client was told about (H.264/AAC); until that exists the relay below answers.
    const kept = await servedDownload(userId, videoId);
    if (kept && !cacheOnly) {
      const response = localFileResponse(kept.path, range, headOnly);
      if (response) return response;
    }

    const { video } = access;
    if (video.members_only || video.is_private || video.is_unavailable || ["live", "upcoming"].includes(video.live_status)) {
      return c.json({ error: "stream unavailable" }, 409);
    }
    if (!await ytdlpStatus()) return c.json({ error: "yt-dlp unavailable" }, 503);

    const signal = c.req.raw.signal;
    const fetchRange = (wanted: string) => getDirectVideoResponse(userId, videoId, wanted, signal);
    if (!cacheOnly) {
      if (headOnly) {
        const total = await probeLength(fetchRange);
        if (total !== null) {
          return new Response(null, { headers: { "Content-Type": "video/mp4", "Content-Length": String(total), "Accept-Ranges": "bytes", "Cache-Control": "private, no-store" } });
        }
      } else {
        const response = range ? await fetchRange(range) : await assembledResponse(fetchRange, signal);
        if (response) return response;
      }
      if (signal.aborted) return new Response(null, { status: 499 });
    }
    // The relay was refused (YouTube answers some videos 403 to an address another process resolved): the file yt-dlp fetches itself.
    const fallback = await diskCacheResponse(userId, videoId, track?.height ?? asked ?? RELAY_HEIGHT, range, headOnly, signal, track?.kind);
    if (fallback) return fallback;
    if (signal.aborted) return new Response(null, { status: 499 });
    log.warn("invidious.media_unavailable", { videoId, userId, range, height: asked });
    return c.json({ error: "stream unavailable" }, 502);
  });

  const captions = async (c: Context) => {
    const videoId = c.req.param("id") ?? "";
    const language = c.req.query("lang") ?? "";
    if (!validYouTubeVideoId(videoId) || !LANGUAGE_CODE.test(language)) return c.json({ error: "not found" }, 404);
    const userId = await verifiedLink(c, `caption:${language}`, videoId);
    if (userId === null) return expiredLink(c);

    if (await getDownload(userId, videoId)) {
      const file = (await listSubtitleFiles(videoId)).find((subtitle) => normalizeSubtitleLanguage(subtitle.lang) === language);
      if (file && existsSync(file.path) && statSync(file.path).size <= MAX_SUBTITLE_BYTES) {
        const text = await Bun.file(file.path).text();
        return vtt(file.ext === "srt" ? srtToVtt(text) : text);
      }
    }
    try {
      const url = await subtitleStreamForVideo(userId, videoId, language, captionPreferences(userId));
      if (!url) return c.json({ error: "not found" }, 404);
      const upstream = await fetchSubtitleUpstream(fetch, url, { signal: c.req.raw.signal });
      const proxied = upstream && proxySubtitleResponse(upstream);
      if (!proxied) {
        await upstream?.body?.cancel().catch(() => {});
        return c.json({ error: "subtitle unavailable" }, 502);
      }
      return proxied;
    } catch {
      return c.json({ error: "subtitle unavailable" }, 502);
    }
  };
  app.get("/api/v1/captions/:id", captions);
  // Yattee prefixes caption paths with `/companion`, matching split Invidious deployments; one process answers both.
  app.get("/companion/api/v1/captions/:id", captions);
}

function vtt(text: string): Response {
  return new Response(text, { headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "private, no-store" } });
}
