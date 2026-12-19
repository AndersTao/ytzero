export type WatchSourceMode = "youtube" | "ask" | "download";
export type SourceChoice = "undecided" | "youtube" | "wait";
export type PlayerKind = "loading" | "local" | "youtube" | "blocked" | "choice" | "waiting" | "stream";

export function shouldLatchCompletedDownload(
  playerKind: PlayerKind,
  previousStatus: string | null,
  nextStatus: string | null,
): boolean {
  if (nextStatus !== "done") return false;
  if (playerKind === "stream") return true;
  return playerKind === "youtube" && (previousStatus === "queued" || previousStatus === "downloading");
}

export function resolvePlayerKind(input: {
  hasVideo: boolean;
  isLive: boolean;
  isUpcoming?: boolean;
  downloadStatus: string | null;
  isLocal?: boolean;
  localMediaSource?: "download" | "tubearchivist" | null;
  playerSource: "auto" | "youtube";
  playbackPolicyReady: boolean;
  childDownloadsOnly: boolean;
  sourceChoice: SourceChoice;
  watchMode: WatchSourceMode;
  streamingEnabled: boolean;
  keepStreamingAfterDownload: boolean;
  // "youtube" = embed first (drop to the direct stream only if it can't play);
  // "stream" = the experimental stream first. Defaults to "youtube".
  defaultSource?: "youtube" | "stream";
  // The YouTube embed reported it can't play (embedding disabled / unavailable).
  iframeFallback?: boolean;
  // The row this page is about is not here yet, and is being fetched.
  playerPending?: boolean;
}): PlayerKind {
  // Local-channel media must never route through a YouTube or yt-dlp source.
  if (input.hasVideo && input.isLocal) return "local";
  // Every branch below falls through to the embed when there is no row, and
  // the embed is the wrong answer twice over: it mounts an empty black frame
  // while an import runs, and it plays a second of video at a listener whose
  // audio mode cannot be judged yet. Wait instead — the panel says so.
  if (input.playerPending) return "loading";
  const streamWouldTakeOver = input.streamingEnabled && input.playerSource === "auto" && input.sourceChoice !== "youtube";
  // The embed has already said it will never play this one, and the row it
  // needs in order to stream it instead is still being imported. Leaving
  // YouTube's "video unavailable" on screen for those few seconds tells the
  // viewer something that is not true: it is coming.
  if (input.iframeFallback && streamWouldTakeOver && !input.hasVideo) return "loading";
  const canStream = input.hasVideo && streamWouldTakeOver;
  // A live broadcast has no stable local file. When streaming is on we play it in
  // the native player (via YouTube's own rolling HLS), which — unlike the iframe —
  // can go Picture-in-Picture / background. An *upcoming* (not-yet-started) stream
  // has nothing to play, and without streaming we fall back to the iframe.
  if (input.hasVideo && input.isLive) return canStream && !input.isUpcoming ? "stream" : "youtube";
  // Finishing the background download must not tear down a stream that is
  // already playing. The viewer explicitly hands off to the local file.
  if (canStream && input.keepStreamingAfterDownload && input.downloadStatus === "done") return "stream";
  // The fast background download finished: switch to the local file, which
  // seeks natively and perfectly (the streaming path hands off to it here).
  if (input.hasVideo && (input.downloadStatus === "done" || input.localMediaSource === "tubearchivist") && input.playerSource === "auto") return "local";
  if (!input.playbackPolicyReady) return "loading";
  if (input.hasVideo && input.childDownloadsOnly) return "blocked";
  // A video with no muxed/progressive format routes here (sourceChoice "wait") to
  // download-and-play; checked first so it works whichever default is set.
  if (input.hasVideo && input.sourceChoice === "wait") return "waiting";
  // When streaming applies, the default source decides: "stream" opens on the
  // stream; "youtube" (default) uses the embed and only drops to a stream when
  // the embed can't play (iframeFallback). With streaming off, the watchMode
  // preference below takes over.
  if (canStream) {
    if ((input.defaultSource ?? "youtube") === "stream") return "stream";
    if (input.iframeFallback) return "stream";
    return "youtube";
  }
  if (input.hasVideo && input.watchMode === "download" && input.sourceChoice !== "youtube") return "waiting";
  if (input.hasVideo && input.watchMode === "ask" && input.sourceChoice === "undecided") return "choice";
  return "youtube";
}

/**
 * Whether the page already knows the YouTube embed will refuse this video.
 *
 * `embeddable` is what the watch page said at import: 0 when the uploader
 * forbade playback outside youtube.com, 1 when it allows it, and null when
 * nobody has asked yet. Only 0 is a refusal; an unknown answer must not send
 * every video not yet imported to the direct stream.
 */
export function embedKnownToRefuse(iframeFallback: boolean, embeddable: number | null | undefined): boolean {
  return iframeFallback || embeddable === 0;
}

/**
 * Whether the page has a YouTube embed mounted, and so one to drive.
 *
 * The embed is not React's: the IFrame API replaces the element it is given
 * with an iframe of its own. When the page gives up on the video and swaps that
 * element for a notice, React removes a node that is no longer there and the
 * iframe would play on behind it. This is the one question both the render and
 * the effect owning the embed ask, so a page that has given up
 * (`videoUnavailable`) or shows a notice in its place answers no.
 */
export function youtubeEmbedMounted(state: {
  shellReady: boolean;
  audioActive: boolean;
  restrictedPlayer: boolean;
  videoUnavailable: boolean;
  playerKind: PlayerKind;
  playerTargetId: string | null | undefined;
}): boolean {
  return state.shellReady && !state.audioActive && !state.restrictedPlayer && !state.videoUnavailable
    && (state.playerKind === "youtube" || !state.playerTargetId);
}
