import { ADAPTIVE_HEIGHTS, BEST_HEIGHT, cachedEntry, offeredHeight, offeredKind } from "../../mediaRelay/cache";
import { compatSigningSecret } from "./policy";
import { labelledQualities } from "./shapes";
import { LINK_TTL_SECONDS, linkSignature } from "./signedLinks";

/**
 * The qualities that exist only as separate video and audio.
 *
 * A client fetches the two as two files and plays or keeps them side by side,
 * so 1080p costs nothing here: no assembly, two ordinary fetches by the disk
 * cache. The kind is signed with the height, so a link to one track is never a
 * link to the other.
 */
export interface SeparateTrack { kind: "video" | "audio"; height: number }

/** The track a media link asks for, or null when it is for the muxed file. */
export function separateTrack(query: (name: string) => string | undefined): SeparateTrack | null {
  const kind = offeredKind(query("kind"));
  return kind === "video" || kind === "audio" ? { kind, height: offeredHeight(query("height")) } : null;
}

export const separateTrackResource = ({ kind, height }: SeparateTrack) => `media:${kind}:${height}`;

async function trackUrl(origin: string, userId: number, videoId: string, track: SeparateTrack): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + LINK_TTL_SECONDS;
  const signature = linkSignature(await compatSigningSecret(), separateTrackResource(track), userId, videoId, expires);
  return `${origin}/api/v1/media/${encodeURIComponent(videoId)}?u=${userId}&kind=${track.kind}&height=${track.height}&expires=${expires}&signature=${signature}`;
}

/** What `adaptiveFormats` lists: 1080p pictures, and the sound that goes with them. */
export async function separateTrackFormats(userId: number, videoId: string, origin: string): Promise<unknown[]> {
  const qualities = labelledQualities(ADAPTIVE_HEIGHTS, (asked) => cachedEntry(videoId, "video", asked)?.height ?? null);
  return [
    ...await Promise.all(qualities.map(async ({ asked, label }) => ({
      url: await trackUrl(origin, userId, videoId, { kind: "video", height: asked }),
      itag: "137",
      type: 'video/mp4; codecs="avc1.640028"',
      container: "mp4",
      encoding: "h264",
      resolution: `${label}p`,
      qualityLabel: `${label}p`,
      fps: 30,
    }))),
    {
      url: await trackUrl(origin, userId, videoId, { kind: "audio", height: BEST_HEIGHT }),
      itag: "140",
      // A client reads `type` starting with "audio/" as the whole test for a track without a picture.
      type: 'audio/mp4; codecs="mp4a.40.2"',
      container: "m4a",
      encoding: "aac",
      audioQuality: "AUDIO_QUALITY_MEDIUM",
      bitrate: "128000",
    },
  ];
}
