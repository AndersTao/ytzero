import { getUserSetting } from "./db";
import { normalizeLanguage } from "../../shared/uiLanguages";
import { dubbedAudioLanguage } from "../../shared/audioTrackPreference";
import { resolvePlayerLanguage } from "../../shared/playerLanguage";

/** The dubbed-track language a profile asks for, or null when it wants the original audio. */
export function preferredAudioLanguage(userId: number): string | null {
  // The player's language, which follows the profile unless one was chosen:
  // one setting for the dub, the captions and the embed's own controls.
  const language = resolvePlayerLanguage(getUserSetting(userId, "player_hl"), normalizeLanguage(getUserSetting(userId, "language")));
  return dubbedAudioLanguage(getUserSetting(userId, "audio_track"), language);
}

/** Without a language yt-dlp ranks the original track first, so the plain pair keeps the source audio. */
export function preferDubbedAudio(pair: string, audio: string, language: string | null, fallback: string): string {
  const plain = `${pair}+${audio}${fallback ? `/${fallback}` : ""}`;
  return language ? `${pair}+${audio}[language^=${language}]/${plain}` : plain;
}
