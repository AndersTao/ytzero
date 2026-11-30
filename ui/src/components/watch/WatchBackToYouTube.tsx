import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { Check, Undo2, UserPlus } from "lucide-react";
import { api } from "../../api";
import { emit, emitToast } from "../../events";
import { useI18n } from "../../i18n";
import "./WatchBackToYouTube.css";
import { Button } from "../ui";
import { noteYouTubeRedirect, withoutYouTubeRedirectMarker, youTubeReturnUrl } from "../../youtubeUrl";

/**
 * "Back to YouTube" for a video the browser extension sent here from YouTube
 * (it marks the address with #ytRedirected). Goes back at the position
 * reached; other videos show nothing. Next to it, "Follow" for a channel the
 * profile does not follow yet, so one found on YouTube is added in one click.
 */
export function WatchBackToYouTube({ videoId, channelId, currentPlaybackSeconds }: {
  videoId: string;
  channelId: string;
  currentPlaybackSeconds: () => number;
}) {
  const { t } = useI18n();
  const { hash } = useLocation();
  const cameFromYouTube = useMemo(() => noteYouTubeRedirect(hash, videoId), [hash, videoId]);
  useEffect(() => {
    // Keep the marker out of addresses that get copied or bookmarked.
    if (!cameFromYouTube) return;
    const current = window.location;
    const rest = withoutYouTubeRedirectMarker(current.hash);
    if (rest !== current.hash) window.history.replaceState(window.history.state, "", `${current.pathname}${current.search}${rest}`);
  }, [cameFromYouTube, videoId]);
  if (!cameFromYouTube) return null;
  return <>
    <Button
      className="watch-back-to-youtube"
      title={t("backToYouTube")}
      onClick={() => window.location.assign(youTubeReturnUrl(videoId, currentPlaybackSeconds()))}
    >
      <Undo2 />
      <span className="btn-label">{t("backToYouTube")}</span>
    </Button>
    <FollowChannel key={channelId} channelId={channelId} />
  </>;
}

/**
 * Shown only when the channel is not followed when the video opens. Once
 * followed here it stays, showing "Following", so a click by mistake can be
 * taken back.
 */
function FollowChannel({ channelId }: { channelId: string }) {
  const { t } = useI18n();
  // null until known, and for good when the channel cannot be looked up.
  const [followed, setFollowed] = useState<boolean | null>(null);
  const [offered, setOffered] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!channelId) return;
    let cancelled = false;
    api.channel(channelId).then(({ channel }) => {
      if (cancelled) return;
      const following = (channel.followed ?? 0) !== 0;
      setFollowed(following);
      setOffered(!following);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [channelId]);
  if (!offered || followed === null) return null;
  const toggle = async () => {
    const next = !followed;
    setPending(true);
    try {
      await api.followChannel(channelId, next);
      setFollowed(next);
      emit("channels-changed");
    } catch (error) {
      emitToast(error instanceof Error ? error.message : t("error"), "danger");
    } finally {
      setPending(false);
    }
  };
  return <Button
    className={`watch-follow-channel${followed ? " is-followed" : ""}`}
    title={followed ? t("unfollow") : t("follow")}
    aria-pressed={followed}
    disabled={pending}
    onClick={toggle}
  >
    {followed ? <Check /> : <UserPlus />}
    <span className="btn-label">{followed ? t("channelFollowed") : t("follow")}</span>
  </Button>;
}
