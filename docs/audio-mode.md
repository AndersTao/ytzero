# Audio mode

Audio mode replaces the watch-page video player with a compact audio-only
player. It is intended for music, podcasts, long-form videos, and livestreams
that should continue playing while the browser is in the background. On iOS
Safari and other supported mobile browsers, it can continue from the lock
screen and exposes system controls through the Media Session API.

## Using audio mode

Open a video and use the audio/video control near the player controls. To start
a playlist in audio mode, open the arrow menu beside **Play all** or **Continue
watching** and choose the audio-only option; the main part of each button
starts it in video mode. The current playback position is handed to the audio
player when switching from a regular video and handed back when returning to
video. Audio mode participates in the normal progress, completion, playlist,
and continuous-playback flow.

The choice is stored in browser `localStorage`, namespaced by the active
profile. It remains enabled while navigating between videos, including the rest
of a playlist started in audio mode, but only in that browser and for that
profile. It is not a server setting, does not follow the profile to another
device, and is not included in backups.

## Requirements and supported content

For videos without a local copy, the YT Zero server must have a working
[yt-dlp](https://github.com/yt-dlp/yt-dlp) installation and Deno 2.3 or newer
available on `PATH`. Deno runs yt-dlp's JavaScript challenge solver for videos
that YouTube does not expose without that step. The official Docker image and
native installer bundle both. A completed download is played directly from the
local file instead, so it does not require yt-dlp or access to YouTube.

Audio mode is available for:

- regular public videos with a compatible AAC audio stream;
- active public livestreams with a compatible HLS audio stream.

It is not available for upcoming, private, members-only, or unavailable videos,
child profiles, or Watch Together sessions. An ended livestream can use the
regular-video path after YouTube publishes a compatible audio format.

### Proof-of-origin tokens

An address YouTube does not recognise is increasingly answered with "Sign in to
confirm you're not a bot", and the clients that accept cookies are handed media
URLs bound to a proof-of-origin token. Cookies alone do not settle this: they
get the extraction through, and the URL that comes back is then refused with a
403 to whoever fetches it — which reads in the log as a resolution that
succeeded followed by `audio.upstream_failed`.

The image carries the `bgutil` provider and its yt-dlp plugin, and runs it
under the Deno that is already there, so the token is computed locally and no
companion service is needed. Two variables adjust it:

- `POT_PROVIDER_HOME` — where the provider lives, `off` to ignore it; by
  default the install the image declares in `YTDLP_BGUTIL_SERVER_HOME`. yt-dlp
  run by hand finds neither the plugin nor the script on its own, so checking
  on it needs both spelled out:
  `--plugin-dirs /opt/ytzero/yt-dlp-plugins --extractor-args "youtubepot-bgutilscript:server_home=/opt/ytzero/bgutil/server"`;
- `POT_PROVIDER_URL` — the address of a companion provider service, if one is
  preferred to the bundled script.

Every attempt carries a token, cookies or not. A token once went only to the
anonymous attempt — measured on a refused address, the same answer cost 4.5 s
with cookies alone and 6.0 s with a token as well — until YouTube began
challenging a signed-in caller too, and the attempt that could have answered was
the one going without.

A token is computed when someone opens a page rather than when a track starts:
it is about the caller, not about a video, so nothing needs to be playing to
obtain one, and paying its few seconds in the middle of the first track of the
day is the worst possible moment. Browsing keeps it fresh (`ytdlp.pot_warmed`),
and an instance nobody uses stops paying for it.

Two things keep the wait down once an address is being challenged. The
anonymous attempt is tried first by default, because a logged-in client offers
fewer formats — but once it has been refused and cookies have carried the same
profile through, cookies go first for fifteen minutes. The other attempt still
follows, so an expired cookie costs one resolution rather than a dead player.
And yt-dlp's cache lives on the data volume, so the player script it solves
and the tokens it computes survive a restart instead of being paid for again.

A resolved source carries the headers yt-dlp used, and the proxy asks with
them, setting only the range itself. Those headers describe yt-dlp's fetch of
the watch page — an HTML accept list, `Sec-Fetch-Mode: navigate` — and this
fork spent a while asking with the user agent alone, on the strength of an
August measurement that had them answered 403. Measured again in September on
the instance, with a profile's own cookie jar and a freshly resolved URL, the
same range answers 206 with all of them, with the user agent alone, and with
none at all. Whatever was refusing us then, it was not these.

A refusal also quiets the video-info lookups for ninety seconds. Opening a
video refreshes its row first, and that refresh tries the watch page, then
InnerTube, then the embed — three attempts that all fail while the address is
being turned away, paid before the player is even chosen. The refusal is about
the address rather than the video, so the first one speaks for the rest until
something gets through again.

Building a playlist reads the head of the file, and that head is kept for ten
minutes (`audio.start_served`): the init segment and the start of the first
fragment are exactly what the player asks for next. Warming the following
entry of a list therefore leaves its resolution, its index and its first bytes
all in hand before the track changes.

A freshly signed URL is not usable the instant it is issued: every request in
the first second or so is answered 403, whatever it looks like, and the same
URL then serves in forty milliseconds. The proxy asks again on a short ladder
(`audio.upstream_not_ready_yet`) rather than resolving another URL, which
would be just as new and cost six seconds to obtain.

A source refused twice in a row is left alone for ten seconds
(`audio.source_quiet`), including before its playlist is built. One refusal is
worth another go — the same video often plays a moment later — but a player
retrying every couple of seconds must not become a stream of requests aimed at
a host that has already said no. Asking for a retry by hand clears it.

## How streaming works

For a completed download, the audio element reads the existing range-capable
`/stream` response directly. It does not request an audio manifest, resolve a
new source, or contact YouTube.

For regular videos without a completed download, yt-dlp resolves an AAC stream
in an MP4 container. When the source publishes an MP4 segment index (`sidx`),
YT Zero exposes its existing fragments as a same-origin HLS VOD playlist. This
lets a seek request the fragment at the target time directly, including in
recordings many hours long. The index and fragments are read through the same
bounded, validated byte-range proxy; there is no transcoding and signed upstream
URLs are never exposed to the browser. Sources without a usable index fall back
to the regular byte-range audio stream.

Safari consumes the VOD playlist through its native HLS support, and decides
its own buffering. Other supported browsers use the same lazily loaded
`hls.js` path as live audio, reading up to four minutes ahead of a recording —
a few megabytes at the 129 kbps the AAC track carries, enough to cross a
tunnel or a dead spot without stopping. A broadcast keeps the shorter window:
it cannot read past its own edge.

For active livestreams, yt-dlp resolves an HLS audio rendition. YT Zero rewrites
the rolling playlist and proxies its manifests and segments through opaque,
same-origin URLs. Redirects between allowed YouTube media hosts are followed
with every hop revalidated against the media-host allowlist.

Resolved sources, parsed VOD indexes, and live sessions are isolated by profile
because yt-dlp may use profile-specific YouTube cookies. They are kept only as
short-lived runtime cache entries and are invalidated when their upstream source
expires, fails, or is explicitly retried.

## Controls and browser behavior

The audio player provides play/pause, seeking for regular videos, elapsed and
remaining time, volume and mute controls, playback speed where applicable, and
live-state presentation for broadcasts. Media Session metadata includes the
video title, channel, and thumbnail.

iOS will not let a page start media until the listener has touched that page,
and a tap that navigates does not carry its permission across. A remembered
audio mode therefore arrives on an untouched page and is refused — which looks
like nothing happening. Until the player has played once, any touch anywhere
starts it, so the listener's next gesture serves whatever else it was for.
After that the rule stops applying: a pause is deliberate.

Background and lock-screen playback ultimately depend on browser and operating
system policy. iOS may still stop playback under memory pressure, after a
network change, or when a live playlist is temporarily unavailable.

When iOS blocks the initial autoplay after navigation, the first touch anywhere
on the watch page retries the audio start. This one-time fallback stops as soon
as the element has started, so a listener's deliberate pause is never undone by
a later touch.

A player can also starve without raising an error: it keeps its source and
position but stops producing sound, for example on iOS after seeking far into a
long recording. For on-demand audio, the player notices when it has wanted to
play but had nothing buffered for about four seconds, first asks the element to
request its data again, and if that does not help re-resolves and reloads the
source at the current position. This is attempted at most three times until
about thirty seconds of healthy playback earn the attempts back. Livestreams
are left to `hls.js`. The lock-screen controls keep reflecting the element's
real state while the page re-registers them, so they do not disappear during
playback.

## Errors and retrying

If no compatible source can be resolved, the player displays **Try again**.
Each retry invalidates the previous source instead of reusing a failed cache
entry and asks yt-dlp to resolve it again. After three unsuccessful attempts,
the control is disabled and the player suggests trying again later.

The backend also refreshes the video's current live status after a failed
resolution. This repairs rows imported through channel RSS without a live
marker and automatically changes between progressive and livestream audio when
YouTube reports a different current state.

Useful server log events include:

- `audio.source_attempt_failed` and `audio.source_resolution_failed`;
- `audio.upstream_failed` and `audio.upstream_redirect`;
- `audio.vod_index_ready` and `audio.vod_index_unavailable`;
- `audio.live_status_probe_failed`;
- `video.live_status_corrected`;
- `downloads.ytdlp_js_runtime_missing` when Deno cannot be executed;
- `audio.source_quiet` while a refused source is being left alone;
- `youtube.address_refused` and `youtube.address_accepted`, said once each
  rather than per skipped lookup.

These diagnostics contain video/profile identifiers and safe failure reasons,
but do not log signed media URLs or cookie contents.
