import { youtubeFetch } from "./youtubeFetch";
import { mentionsDeletedVideo } from "./youtubeLocaleText";

export class PrivateVideoError extends Error {
  readonly code = "PRIVATE_VIDEO";

  constructor(message = "Private video") {
    super(message);
    this.name = "PrivateVideoError";
  }
}

export class DeletedVideoError extends Error {
  readonly code = "DELETED_VIDEO";

  constructor(message = "Video unavailable") {
    super(message);
    this.name = "DeletedVideoError";
  }
}

/**
 * "This video is private", in the languages the pages are asked for.
 *
 * The same trap as the deleted wordings below, and the one that was left in
 * it. A private video answers `LOGIN_REQUIRED: Vidéo privée` on an instance
 * whose requests go out in French, which this did not recognise — so it was
 * not filed as private but returned as a failure, and a failure to read a
 * video is what the refusal quiet counts. Three of them and the instance
 * stopped looking up any video at all: every video a reader opened said
 * YouTube had not answered, on a library where nothing was wrong.
 *
 * Measured on the same private video, one request per language:
 *
 *     en  Private video
 *     fr  Vidéo privée
 *     de  Privates Video
 *     pl  Film prywatny
 */
const PRIVATE_WORDINGS = [
  /\bprivate video\b/i,
  /vid(?:é|e)o priv(?:é|e)e/i,
  /privates video/i,
  /film prywatny/i,
];

export function isPrivateVideoError(error: unknown): boolean {
  if (error instanceof PrivateVideoError) return true;
  return error instanceof Error && PRIVATE_WORDINGS.some((wording) => wording.test(error.message));
}

/**
 * "This video is gone", in the languages the pages are asked for.
 *
 * The watch page answers in whatever language the request asked for, and the
 * requests follow the library's language now — so an English-only test stopped
 * recognising a deleted video the day that changed, and the row was never
 * marked. Measured on the same deleted video, one request per language:
 *
 *     en  Video unavailable
 *     fr  Vidéo non disponible
 *     de  Video nicht verfügbar
 *     pl  Film niedostępny
 *
 * yt-dlp's own wording is not localised, so the English phrasings below still
 * carry the paths that read its stderr rather than a page.
 */
const DELETED_WORDINGS = [
  /\b(?:video unavailable|video (?:has been|was) removed|removed by (?:the )?uploader)\b/i,
  /vid(?:é|e)o non disponible/i,
  /video nicht verf(?:ü|u)gbar/i,
  /film niedost(?:ę|e)pny/i,
];

export function isDeletedVideoError(error: unknown): boolean {
  if (error instanceof DeletedVideoError) return true;
  return error instanceof Error
    && (mentionsDeletedVideo(error.message) || DELETED_WORDINGS.some((wording) => wording.test(error.message)));
}

/** Choose the most authoritative source's verdict: watch page, client, embed. */
export function firstAvailabilityFailure(errors: readonly unknown[]): PrivateVideoError | DeletedVideoError | null {
  for (const error of errors) {
    if (isPrivateVideoError(error)) return new PrivateVideoError();
    if (isDeletedVideoError(error)) return new DeletedVideoError();
  }
  return null;
}

/**
 * "Only this channel's members may watch this", as yt-dlp says it.
 *
 * Not gone and not private: the video is there, for paying members only, and
 * often only for a while — a channel can let members watch first and open it
 * to everyone a day later. yt-dlp's wording is not localised.
 *
 *     ERROR: [youtube] 3SmyY602ePc: This video is available to this channel's
 *     members on level: LTT Members Plus (or any higher level). Join this
 *     channel to get access to members-only content and other exclusive perks.
 */
const MEMBERS_ONLY_WORDINGS = [
  /available to this channel's members/i,
  /join this channel to get access to members-only content/i,
];

export function isMembersOnlyVideoError(error: unknown): boolean {
  return error instanceof Error && MEMBERS_ONLY_WORDINGS.some((wording) => wording.test(error.message));
}

/** What a lookup of the video says about membership (part of `VideoInfo`). */
export interface VideoMembership {
  /**
   * Whether YouTube keeps the video for the channel's paying members: the
   * watch page names it but will not play it, and offers a membership
   * instead. A channel can let its members watch a new upload first, and the
   * feed lists such a video like any other.
   */
  membersOnly: boolean;
}

/** When a scheduled video goes out (part of `VideoInfo`). */
export interface VideoSchedule {
  /**
   * When a premiere or a scheduled live stream starts, as the database keeps
   * times (`YYYY-MM-DD HH:MM:SS`, UTC); null for anything else. A premiere
   * arrives through the channel feed like an ordinary upload, and only the
   * watch page says it has not gone out yet.
   */
  scheduledStart: string | null;
}

/** YouTube's scheduled start (seconds since 1970, as a string) as the database keeps times. */
export function scheduledStartFrom(epochSeconds: unknown): string | null {
  const seconds = Number(epochSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString().replace("T", " ").slice(0, 19);
}

/**
 * "Only this channel's members may watch this", from a player response.
 *
 * The video is not playable and the error screen offers a paid membership
 * (YPC: YouTube paid content), which does not depend on the language the page
 * was asked in. The wording is the fallback for an answer without the offer.
 */
export function playerSaysMembersOnly(playability: any): boolean {
  if (!playability || playability.status === "OK") return false;
  if (playability.errorScreen?.playerLegacyDesktopYpcOfferRenderer) return true;
  const said = [playability.reason, playability.errorScreen?.playerErrorMessageRenderer?.reason?.simpleText]
    .filter((text) => typeof text === "string").join(" ");
  return isMembersOnlyVideoError(new Error(said));
}

export type VideoOEmbedAvailability = "available" | "unavailable" | "unknown";

export function videoOEmbedAvailabilityFromStatus(status: number): VideoOEmbedAvailability {
  if (status >= 200 && status < 300) return "available";
  if (status === 401 || status === 403 || status === 404) return "unavailable";
  return "unknown";
}

export interface VideoOEmbed {
  availability: VideoOEmbedAvailability;
  /**
   * The uploader's own title, or null when the answer carried none.
   *
   * oEmbed is the one YouTube endpoint that does not translate. Asked with
   * `Accept-Language: en-US`, it still answers "Donnez-moi 15 minutes. Vous ne
   * verrez plus l'argent pareil." — measured on three French videos whose watch
   * pages, asked the same way, answered in English. That makes it the only
   * place a stored title can be corrected from without asking twice.
   */
  title: string | null;
}

export async function fetchVideoOEmbed(
  videoId: string,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = youtubeFetch,
): Promise<VideoOEmbed> {
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  const response = await fetchImpl(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
    { headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en-US,en;q=0.9" } },
  );
  if (response.status === 429) throw new Error("YouTube oEmbed availability failed (429)");
  const availability = videoOEmbedAvailabilityFromStatus(response.status);
  if (availability !== "available") {
    await response.body?.cancel().catch(() => {});
    return { availability, title: null };
  }
  const payload = await response.json().catch(() => null) as { title?: unknown } | null;
  const title = typeof payload?.title === "string" ? payload.title.trim() : "";
  return { availability, title: title || null };
}

export async function fetchVideoOEmbedAvailability(
  videoId: string,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = youtubeFetch,
): Promise<VideoOEmbedAvailability> {
  return (await fetchVideoOEmbed(videoId, fetchImpl)).availability;
}
