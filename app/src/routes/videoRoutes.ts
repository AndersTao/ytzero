import type { Context, Hono } from "hono";
import { publishAppEvent } from "../appEvents";
import { database } from "../database";
import { getUserSetting } from "../db";
import { fetchVideoChapters, fetchVideoCreators, fetchVideoInfo } from "../youtube";
import { discoveryRecommendations, dismissDiscoveryRecommendation, getPluginSettings, pluginEnabled, recommendationFeed, refreshDiscoveryInBackground, refreshDiscoveryNow } from "../plugins";
import { validYouTubeVideoId } from "../youtubeComments";
import { childDownloadsOnly, childHidesLive, childHidesShorts, childLocalOnly, isChildUser, isParentLocked } from "../childTime";
import { channelLiveHiddenSql, followedExists, profileVideoOwnershipExists, shortsUiVisibilitySql } from "../feedQuery";
import { profileDownloadsEnabled } from "../downloadConfig";
import { getDeArrowBranding } from "../dearrow";
import { log } from "../logger";
import { ageMs, CHAPTERS_DB_TTL, CREATORS_DB_TTL } from "../routeCache";
import { attachLibraryState, attachWatchedState, videoExistsStmt, videoSelect, type VideoRow } from "../videoRoutesSupport";
import { selectRelatedForPanel, type RelatedVideo } from "../relatedVideos";
import { panelLanguage } from "../relatedVideoText";
import { readRelatedVideos, saveRelatedVideos } from "../relatedVideoStore";
import { fetchRelatedVideos, type RelatedSource } from "../relatedVideoFetch";
import { registerVideoCommentRoutes } from "./videoCommentRoutes";
import { registerLiveChatRoutes } from "./liveChatRoutes";
import { importExternalVideoInfo, type VideoInfoImportResult } from "../externalVideoInfoImport";
import { refreshExternalWatchVideo } from "../externalVideoRefresh";
import type { AudioSource } from "../audioSourceResolver";
import { isYouTubeRefusalError, youtubeRefusalGate } from "../youtubeRateLimit";
import { AsyncTtlCache } from "../asyncTtlCache";
import { resolveYouTubeLanguage } from "../youtubeRequestLanguage";
import { isLocalChannelId } from "../localChannels";

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean } };
type Api = Hono<ApiEnvironment>;
type ApiContext = Context<ApiEnvironment>;

const relatedRefreshSuppression = new Map<string, { kind: "empty" | "refused"; until: number }>();
const RELATED_EMPTY_TTL_MS = 6 * 60 * 60_000;
const RELATED_REFUSED_TTL_MS = 90_000;
const VIDEO_INFO_IMPORT_TTL_MS = 60_000;

const videoInfoImports = new AsyncTtlCache<VideoInfoImportResult>({ ttlMs: VIDEO_INFO_IMPORT_TTL_MS });

export function registerVideoRoutes(
  api: Api,
  access: {
    currentUserId: (context: ApiContext) => number;
    isAdmin: (context: ApiContext) => boolean;
    attachTags: (userId: number, videos: VideoRow[]) => Promise<Array<VideoRow & Record<string, unknown>>>;
  },
): void {
  const { currentUserId, isAdmin, attachTags } = access;

api.get("/recommendations", async (c) => {
  const uid = currentUserId(c);
  const requestedPage = Number(c.req.query("page") ?? 0);
  const requestedLimit = Number(c.req.query("limit") ?? 40);
  const page = Number.isFinite(requestedPage) ? Math.max(0, Math.floor(requestedPage)) : 0;
  const limit = Number.isFinite(requestedLimit) ? Math.min(60, Math.max(1, Math.floor(requestedLimit))) : 40;
  const data = await recommendationFeed(uid, {
    page,
    limit,
    refresh: page === 0 && c.req.query("refresh") === "1",
    allowExternal: !childLocalOnly(uid),
    downloadsOnly: childDownloadsOnly(uid),
  });

  // Hydrate the ranked ids through the same complete per-profile projection as
  // Feed (download state, progress, source playlist, channel metadata), then
  // restore the deterministic ranking order. Scores/reasons stay server-side.
  const ids = data.recommendations
    .map((recommendation) => recommendation.video?.video_id as string | undefined)
    .filter((id): id is string => Boolean(id));
  let videos: Awaited<ReturnType<typeof attachTags>> = [];
  if (ids.length > 0) {
    const placeholders = ids.map(() => "?").join(",");
    const rows = await database.prepare(`${videoSelect(uid)}
      WHERE v.video_id IN (${placeholders})
        AND v.is_short = 0 AND v.live_status = 'none'
        AND COALESCE(v.is_private, 0) = 0 AND COALESCE(v.is_unavailable, 0) = 0
    `).all(...ids) as VideoRow[];
    const tagged = await attachTags(uid, rows);
    const byId = new Map(tagged.map((video) => [video.video_id, video]));
    videos = ids.map((id) => byId.get(id)).filter((video): video is (typeof tagged)[number] => Boolean(video));
  }

  return c.json({
    enabled: data.enabled,
    external_enabled: data.external_enabled,
    videos,
    page: data.page,
    limit: data.limit,
    has_more: data.has_more,
    summary: data.summary,
  });
});

api.get("/discovery/recommendations", async (c) => {
  const uid = currentUserId(c);
  // Discovery mixes in external videos — off for restricted child profiles.
  if (childLocalOnly(uid)) return c.json({ enabled: false, recommendations: [] });
  const data = c.req.query("refresh") === "1"
    ? await refreshDiscoveryNow(uid)
    : await discoveryRecommendations(uid);
  const localVideos = data.recommendations
    .filter((r) => r.kind === "local" && r.video)
    .map((r) => r.video as VideoRow);
  const tagged = await attachTags(uid, localVideos);
  let localIndex = 0;
  return c.json({
    enabled: data.enabled,
    recommendations: data.recommendations.map((r) => {
      if (r.kind !== "local") return r;
      return { ...r, video: tagged[localIndex++] };
    }),
  });
});

api.post("/discovery/recommendations/:id/dismiss", async (c) => {
  await dismissDiscoveryRecommendation(currentUserId(c), c.req.param("id"));
  return c.json({ ok: true });
});

api.get("/live", async (c) => {
  const uid = currentUserId(c);
  if (childHidesLive(uid)) return c.json({ videos: [] });
  // The subquery pins the scan to the handful of live/upcoming rows (idx_videos_live_status);
  // filtering v.live_status directly let the planner walk every followed channel's uploads.
  const rows = await database
    .prepare(`${videoSelect(uid)} WHERE v.video_id IN (SELECT lv.video_id FROM videos lv WHERE lv.live_status IN ('live','upcoming')) AND COALESCE(uv.status, 'inbox') = 'inbox' AND v.is_private = 0 AND v.is_unavailable = 0 AND ${followedExists(uid)} AND NOT ${channelLiveHiddenSql(uid)} ORDER BY v.live_status = 'live' DESC, v.published_at DESC, v.video_id DESC`)
    .all() as VideoRow[];
  return c.json({ videos: await attachTags(uid, rows) });
});

// Unlike the global Live page, a channel page can be opened before the channel
// is followed, so this intentionally does not require a subscription.
api.get("/channels/:id/live", async (c) => {
  const uid = currentUserId(c);
  if (childHidesLive(uid)) return c.json({ videos: [] });
  const rows = await database
    .prepare(`${videoSelect(uid)} WHERE v.channel_id = ? AND v.live_status = 'live' AND COALESCE(uv.status, 'inbox') = 'inbox' AND v.is_private = 0 AND v.is_unavailable = 0 ORDER BY COALESCE(v.published_at, v.created_at) DESC`)
    .all(c.req.param("id")) as VideoRow[];
  return c.json({ videos: await attachTags(uid, rows) });
});

api.get("/watchlist", async (c) => {
  const uid = currentUserId(c);
  const rows = await database
    .prepare(`${videoSelect(uid)} WHERE uv.status = 'queued' AND COALESCE(uv.watched, 0) = 0 AND v.is_private = 0 AND v.is_unavailable = 0 AND ${shortsUiVisibilitySql(uid)} ORDER BY uv.queued_at DESC`)
    .all() as VideoRow[];
  return c.json({ videos: await attachTags(uid, rows) });
});

api.get("/archive", async (c) => {
  const uid = currentUserId(c);
  const page = Math.max(0, Number(c.req.query("page") ?? 0));
  const rows = await database
    .prepare(`${videoSelect(uid)} WHERE uv.status = 'archived' AND ${shortsUiVisibilitySql(uid)} ORDER BY COALESCE(v.published_at, v.created_at) DESC LIMIT 60 OFFSET ?`)
    .all(page * 60) as VideoRow[];
  return c.json({ videos: await attachTags(uid, rows), page });
});

// External ("orphan") videos pulled in for one-off watching: anything that
// belongs to an external channel (not followed, brought in just to watch).
// Watched ones (with a saved position) float to the top.
api.get("/external", async (c) => {
  if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
  const uid = currentUserId(c);
  const rows = await database
    .prepare(`${videoSelect(uid)} WHERE c.external = 1
      ORDER BY (uv.watch_position IS NOT NULL) DESC, v.created_at DESC LIMIT 200`)
    .all() as VideoRow[];
  return c.json({ videos: await attachTags(uid, rows) });
});

// Clear orphan externals. Protects anything the user actively saved
// (queued, liked or added to a playlist), then drops now-empty external channels.
api.delete("/external", async (c) => {
  if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
  // Protect anything ANY profile actively saved (queued, liked, or in a playlist).
  const res = await database.prepare(`
    DELETE FROM videos
    WHERE channel_id IN (SELECT channel_id FROM channels WHERE external = 1)
      AND video_id NOT IN (SELECT video_id FROM user_videos WHERE status = 'queued' OR liked = 1)
      AND video_id NOT IN (SELECT video_id FROM user_playlist_videos)
      AND video_id NOT IN (SELECT video_id FROM social_posts)
  `).run();
  await database.prepare(`
    DELETE FROM channels
    WHERE external = 1 AND channel_id NOT IN (SELECT DISTINCT channel_id FROM videos)
  `).run();
  return c.json({ deleted: res.changes });
});

// Refuse removal when any profile has deliberately kept this video. Keep the
// membership checks and delete in one transaction so a concurrent save cannot
// be silently cascaded away.
api.delete("/external/:id", async (c) => {
  if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
  const id = c.req.param("id");
  const result = await database.transaction(async () => {
    const lock = database.engine === "postgres" ? " FOR UPDATE" : "";
    if (!await database.prepare(`SELECT 1 FROM videos WHERE video_id=? AND channel_id IN (SELECT channel_id FROM channels WHERE external=1)${lock}`).get(id)) {
      return { deleted: 0 };
    }
    if (await database.prepare("SELECT 1 FROM user_videos WHERE video_id=? AND status='queued' LIMIT 1").get(id)) {
      return { error: "video is queued", code: "queued_video_in_use" };
    }
    if (await database.prepare("SELECT 1 FROM user_videos WHERE video_id=? AND liked=1 LIMIT 1").get(id)) {
      return { error: "video is liked", code: "liked_video_in_use" };
    }
    if (await database.prepare("SELECT 1 FROM user_playlist_videos WHERE video_id=? LIMIT 1").get(id)) {
      return { error: "video is in a playlist", code: "playlist_video_in_use" };
    }
    if (await database.prepare("SELECT 1 FROM social_posts WHERE video_id=? LIMIT 1").get(id)) {
      return { error: "video is shared in Social", code: "social_video_in_use" };
    }
    const res = await database.prepare("DELETE FROM videos WHERE video_id=? AND channel_id IN (SELECT channel_id FROM channels WHERE external=1)").run(id);
    await database.prepare("DELETE FROM channels WHERE external=1 AND channel_id NOT IN (SELECT DISTINCT channel_id FROM videos)").run();
    return { deleted: res.changes };
  })();
  if ("error" in result) return c.json(result, 409);
  return c.json(result);
});

api.get("/videos/:id/info", async (c) => {
  if (isLocalChannelId(c.req.param("id"))) return c.json({ info: null, related_refresh: "empty" });
  const uid = currentUserId(c);
  // Restricted child profiles may only open videos already in the library.
  if (childLocalOnly(uid) && !await videoExistsStmt.get(c.req.param("id"))) {
    return c.json({ error: "restricted" }, 403);
  }
  const videoId = c.req.param("id");
  const relatedRefresh = c.req.query("related") === "1";
  const suppressed = relatedRefreshSuppression.get(videoId);
  if (relatedRefresh && suppressed && suppressed.until > Date.now()) {
    return c.json({ info: null, related_refresh: suppressed.kind, retry_at: suppressed.until });
  }
  if (suppressed) relatedRefreshSuppression.delete(videoId);
  try {
    // The player lookup has its own coalescing cache. Keep this policy check
    // outside the completed-import cache so profile setting changes apply at once.
    const importKey = `${resolveYouTubeLanguage(uid).cacheKey}:${videoId}`;
    const related: { videos: RelatedVideo[] } = { videos: [] };
    const info = await fetchVideoInfo(videoId, { userId: uid, related, language: panelLanguage(getUserSetting(uid, "language")) });
    if (childHidesLive(uid) && info.liveStatus !== "none") {
      return c.json({ error: "live streams are disabled for this profile" }, 403);
    }
    const imported = await videoInfoImports.run(importKey, () => importExternalVideoInfo(info, uid));
    if (related.videos.length > 0) await saveRelatedVideos(info.videoId, uid, related.videos);
    const { feed, feedError } = imported;
    if (relatedRefresh && feedError && isYouTubeRefusalError(feedError)) {
      const until = Date.now() + RELATED_REFUSED_TTL_MS;
      relatedRefreshSuppression.set(videoId, { kind: "refused", until });
      return c.json({ info: null, related_refresh: "refused", retry_at: until }, 503);
    }
    if (relatedRefresh && feed && feed.videos.length === 0) {
      const until = Date.now() + RELATED_EMPTY_TTL_MS;
      relatedRefreshSuppression.set(videoId, { kind: "empty", until });
      return c.json({ info, related_refresh: "empty", retry_at: until });
    }
    return c.json({ info, related_refresh: "loaded" });
  } catch (e) {
    log.error("external.video_info_failed", { videoId: c.req.param("id"), error: e instanceof Error ? e.message : String(e) });
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

api.get("/videos/:id/dearrow", async (c) => {
  const uid = currentUserId(c);
  const titlesEnabled = getUserSetting(uid, "dearrow_titles_enabled") === "1";
  const thumbnailsEnabled = getUserSetting(uid, "dearrow_thumbnails_enabled") === "1";
  if (!titlesEnabled && !thumbnailsEnabled) return c.json({ title: null, thumbnail: null });
  const videoId = c.req.param("id");
  if (!validYouTubeVideoId(videoId)) return c.json({ error: "invalid video id" }, 400);
  const branding = await getDeArrowBranding(videoId);
  return c.json({
    title: titlesEnabled ? branding.title : null,
    thumbnail: thumbnailsEnabled ? branding.thumbnail : null,
  });
});

async function refreshVideoChapters(videoId: string, userId?: number) {
  const chapters = await fetchVideoChapters(videoId, userId);
  // Persist only when the video is in our DB (UPDATE no-ops otherwise).
  await database.prepare("UPDATE videos SET chapters_json = ?, chapters_fetched_at = datetime('now') WHERE video_id = ?")
    .run(JSON.stringify(chapters), videoId);
  return chapters;
}

api.get("/videos/:id/chapters", async (c) => {
  const videoId = c.req.param("id");
  if (isLocalChannelId(videoId)) return c.json({ chapters: [] });
  const cached = await database.prepare("SELECT chapters_json, chapters_fetched_at, is_private FROM videos WHERE video_id = ?")
    .get(videoId) as { chapters_json: string | null; chapters_fetched_at: string | null; is_private: number } | null;
  if (cached?.is_private === 1) return c.json({ chapters: [] });

  if (cached?.chapters_json) {
    if (ageMs(cached.chapters_fetched_at) > CHAPTERS_DB_TTL) {
      refreshVideoChapters(videoId, currentUserId(c)).catch((error) => {
        log.warn("video.chapters_background_refresh_failed", { videoId, error: error instanceof Error ? error.message : String(error) });
      });
    }
    try {
      return c.json({ chapters: JSON.parse(cached.chapters_json) });
    } catch { /* corrupted cache — fall through */ }
  }

  try {
    return c.json({ chapters: await refreshVideoChapters(videoId, currentUserId(c)) });
  } catch {
    return c.json({ chapters: [] });
  }
});

registerVideoCommentRoutes(api, currentUserId);
registerLiveChatRoutes(api, currentUserId);

interface StoredVideoCreator {
  channelId: string;
  title: string;
  avatar: string;
  subscriberCount: string;
  handle: string;
  isOwner: boolean;
}

async function storedVideoCreators(videoId: string): Promise<StoredVideoCreator[]> {
  return (await database.prepare(`
    SELECT vc.channel_id AS channelId,
           COALESCE(NULLIF(c.custom_title, ''), c.title) AS title,
           c.thumbnail AS avatar,
           COALESCE(c.subscriber_count, '') AS subscriberCount,
           COALESCE(vc.handle, '') AS handle,
           vc.is_owner AS isOwner
    FROM video_creators vc
    JOIN channels c ON c.channel_id = vc.channel_id
    WHERE vc.video_id = ?
    ORDER BY vc.sort_order, vc.channel_id
  `).all(videoId) as (Omit<StoredVideoCreator, "isOwner"> & { isOwner: number })[])
    .map((creator) => ({ ...creator, isOwner: creator.isOwner === 1 }));
}

api.get("/videos/:id/creators", async (c) => {
  const videoId = c.req.param("id");
  if (isLocalChannelId(videoId)) {
    const channel = await database.prepare(`SELECT c.channel_id AS channelId, COALESCE(c.custom_title,c.title) AS title, c.thumbnail AS avatar
      FROM local_videos lv JOIN channels c ON c.channel_id=lv.channel_id WHERE lv.video_id=?`)
      .get<{ channelId: string; title: string; avatar: string }>(videoId);
    return channel ? c.json({ creators: [{ ...channel, subscriberCount: "", handle: "", isOwner: true }] }) : c.json({ creators: [] });
  }
  const video = await database.prepare(`
    SELECT v.video_id, v.channel_id,
           COALESCE(NULLIF(c.custom_title, ''), c.title) AS title,
           c.thumbnail AS avatar,
           COALESCE(c.subscriber_count, '') AS subscriberCount,
           v.creators_fetched_at, v.is_private
    FROM videos v JOIN channels c ON c.channel_id = v.channel_id
    WHERE v.video_id = ?
  `).get(videoId) as {
    video_id: string;
    channel_id: string;
    title: string;
    avatar: string;
    subscriberCount: string;
    creators_fetched_at: string | null;
    is_private: number;
  } | null;
  if (!video) return c.json({ error: "not found" }, 404);

  const fallback: StoredVideoCreator = {
    channelId: video.channel_id,
    title: video.title,
    avatar: video.avatar,
    subscriberCount: video.subscriberCount,
    handle: "",
    isOwner: true,
  };
  if (video.is_private === 1) return c.json({ creators: [fallback] });
  const cached = await storedVideoCreators(videoId);
  const missingCollaboratorHandles = cached.length > 1 && cached.some((creator) => !creator.handle);
  if (cached.length > 0 && !missingCollaboratorHandles && ageMs(video.creators_fetched_at) <= CREATORS_DB_TTL) {
    return c.json({ creators: cached });
  }

  try {
    const fetched = await fetchVideoCreators(videoId, currentUserId(c));
    const creators = fetched.length > 1 ? fetched : [fallback];
    await database.transaction(async () => {
      await database.prepare("DELETE FROM video_creators WHERE video_id = ?").run(videoId);
      const ensureChannel = database.prepare(`
        INSERT INTO channels (channel_id, title, url, thumbnail, followed, external)
        VALUES (?, ?, ?, ?, 0, 1)
        ON CONFLICT(channel_id) DO UPDATE SET
          title = CASE WHEN channels.title = '' THEN excluded.title ELSE channels.title END,
          thumbnail = CASE WHEN channels.thumbnail = '' THEN excluded.thumbnail ELSE channels.thumbnail END
      `);
      const addCreator = database.prepare(`
        INSERT INTO video_creators (video_id, channel_id, handle, sort_order, is_owner) VALUES (?, ?, ?, ?, ?)
      `);
      for (const [index, creator] of creators.entries()) {
        await ensureChannel.run(
          creator.channelId,
          creator.title,
          `https://www.youtube.com/channel/${creator.channelId}`,
          creator.avatar,
        );
        await addCreator.run(videoId, creator.channelId, creator.handle, index, creator.isOwner ? 1 : 0);
      }
      await database.prepare("UPDATE videos SET creators_fetched_at = datetime('now') WHERE video_id = ?").run(videoId);
    })();
    return c.json({ creators: await storedVideoCreators(videoId) });
  } catch (error) {
    log.warn("video.creators.fetch_failed", { videoId, error: error instanceof Error ? error.message : String(error) });
    return c.json({ creators: cached.length > 0 ? cached : [fallback] });
  }
});

/**
 * YouTube's own suggestions for this video, when the plugin is on.
 *
 * They were read from the watch page at import time and have been sitting in
 * the library ever since, so showing them costs a row lookup. Nothing here
 * goes to YouTube: a suggestion is a title and a thumbnail until somebody
 * acts on it.
 */
/**
 * Whether a panel is worth asking YouTube for at all.
 *
 * Setting the count to zero is how someone says they want the library's own
 * list and nothing else. Asking anyway, and then rendering none of the answer,
 * is a request nobody wanted made.
 */
function relatedSource(value: unknown): RelatedSource {
  return value === "personal" || value === "account" ? value : "video";
}

/** Which of these the profile has put aside. */
async function dismissedFromPanel(uid: number, videoIds: readonly string[]): Promise<Set<string>> {
  if (videoIds.length === 0) return new Set();
  const placeholders = videoIds.map(() => "?").join(",");
  const rows = await database.prepare(
    `SELECT video_id FROM user_videos WHERE user_id = ? AND status = 'archived' AND video_id IN (${placeholders})`
  ).all(uid, ...videoIds) as { video_id: string }[];
  return new Set(rows.map((row) => row.video_id));
}

async function relatedPanelWanted(uid: number): Promise<boolean> {
  if (!pluginEnabled("related")) return false;
  const { settings } = await getPluginSettings(uid, "related");
  return Number(settings.related_count ?? 15) > 0;
}

async function suggestedVideos(uid: number, videoId: string, fetchMissing = false, refresh = false) {
  if (!pluginEnabled("related")) return [];
  const { settings } = await getPluginSettings(uid, "related");
  const limit = Number(settings.related_count ?? 15);
  if (limit <= 0) return [];
  const stored = fetchMissing
    ? await fetchRelatedVideos(videoId, uid, refresh, relatedSource(settings.related_source))
    : await readRelatedVideos(videoId, uid, 25, relatedSource(settings.related_source));
  if (stored.length === 0) return [];
  const known = await attachLibraryState(uid, stored);
  const inLibrary = new Set(known.filter((video) => video.in_library === 1).map((video) => video.videoId));
  const hideKnown = Number(settings.related_hide_known ?? 0) === 1;
  // Watched is judged on the whole answer, before it is cut to length: a
  // suggestion already seen gives its place to the next one rather than
  // leaving a gap, so a panel never arrives short for having been useful.
  const seen = await attachWatchedState(uid, stored, (video) => video.videoId);
  const watched = new Set(seen.filter((video) => video.watched === 1).map((video) => video.videoId));
  // Dismissing a suggestion has to stick, or the gesture means nothing: it is
  // read back on the next pass and takes the same place as watched, so the slot
  // goes to the next suggestion rather than being left empty.
  const dismissed = await dismissedFromPanel(uid, stored.map((video) => video.videoId));
  const chosen = selectRelatedForPanel(stored, { limit, currentVideoId: videoId, inLibrary, hideKnown, watched, dismissed });
  // What was fetched and what survives are different numbers, and the gap
  // between them is where a panel quietly loses the suggestions that made it
  // worth having: the ones from channels somebody follows are in the library
  // by definition, so hiding what is known strips the most relevant first.
  if (chosen.length < Math.min(stored.length, limit)) {
    log.info("related.narrowed", {
      videoId, userId: uid, fetched: stored.length, shown: chosen.length,
      limit, hideKnown, inLibrary: inLibrary.size, watched: watched.size, dismissed: dismissed.size,
    });
  }
  // Carried back through both so each card knows whether it is downloaded,
  // whether acting on it has to import it first, and whether this profile has
  // already watched it — the panel leaves out what has been watched, the same
  // way it leaves out a watched library video.
  return attachLibraryState(uid, await attachWatchedState(uid, chosen, (video) => video.videoId));
}


api.get("/videos/:id", async (c) => {
  const uid = currentUserId(c);
  let row = await database
    .prepare(`${videoSelect(uid)} WHERE v.video_id = ?`)
    .get(c.req.param("id")) as VideoRow | null;
  if (!row) return c.json({ error: "not found" }, 404);

  row = await refreshExternalWatchVideo(row, uid);
  if (childHidesLive(uid) && (row.live_status === "live" || row.live_status === "upcoming")) {
    return c.json({ error: "live streams are disabled for this profile" }, 403);
  }
  // Same restrictions the native player applies, enforced for the web client too.
  if ((childHidesShorts(uid) && row.is_short === 1) || (childLocalOnly(uid) && row.external === 1)) {
    return c.json({ error: "restricted" }, 403);
  }
  const [video] = await attachTags(uid, [row]);

  // Collect all tag IDs for this video (direct + via channel)
  const tagRows = await database.prepare(`
    SELECT DISTINCT x.tag_id FROM (
      SELECT tag_id FROM video_tags WHERE video_id = ?
      UNION
      SELECT tag_id FROM channel_tags WHERE channel_id = ?
    ) x JOIN tags t ON t.id = x.tag_id AND t.user_id = ?
  `).all(row.video_id, row.channel_id, uid) as { tag_id: number }[];

  const RELATED_TARGET = 15;
  const seen = new Set<string>([row.video_id]);
  const related: VideoRow[] = [];
  // `videos` is an instance-wide cache. Keep an orphan imported by another
  // profile (or by an incognito tab, which creates no profile state) out of
  // later recommendation panels. A temporary video's own same-channel panel
  // remains useful, so that one stage has a narrow exception below.
  const ownedByProfile = profileVideoOwnershipExists(uid);

  const fill = (rows: VideoRow[]) => {
    for (const r of rows) {
      if (seen.has(r.video_id) || r.is_short === 1 || r.watched === 1) continue;
      seen.add(r.video_id);
      related.push(r);
      if (related.length >= RELATED_TARGET) break;
    }
  };

  const need = () => RELATED_TARGET - related.length;
  // Every stage requires a publication date, so COALESCE(published_at, created_at) is just
  // published_at here. Ordering by the indexed column lets SQLite walk idx_videos_feed_order /
  // idx_videos_channel_published and stop at the first matches instead of sorting the library.
  const relatedOrder = "ORDER BY v.published_at DESC, v.video_id DESC";

  // Step 1 — same tags (own + channel-inherited), non-archived, most recent. Another video
  // sharing a tag can only come from here, so no later stage repeats this search.
  if (tagRows.length > 0) {
    const tagIds = tagRows.map((t) => t.tag_id);
    const ph = tagIds.map(() => "?").join(",");
    fill(await database.prepare(
      `${videoSelect(uid)} WHERE v.video_id != ? AND v.published_at IS NOT NULL AND v.published_at != '' AND COALESCE(uv.status, 'inbox') != 'archived' AND COALESCE(uv.watched, 0) != 1 AND COALESCE(v.is_short, 0) = 0 AND v.is_private = 0 AND COALESCE(v.is_unavailable, 0) = 0 AND ${ownedByProfile}
       AND (EXISTS (SELECT 1 FROM video_tags vt WHERE vt.video_id = v.video_id AND vt.tag_id IN (${ph}))
         OR EXISTS (SELECT 1 FROM channel_tags ct WHERE ct.channel_id = v.channel_id AND ct.tag_id IN (${ph})))
       ${relatedOrder} LIMIT ?`
    ).all(row.video_id, ...tagIds, ...tagIds, RELATED_TARGET) as VideoRow[]);
  }

  // Step 2 — same channel, fill what's missing
  if (need() > 0) {
    const seenPh = [...seen].map(() => "?").join(",");
    fill(await database.prepare(
      `${videoSelect(uid)} WHERE v.channel_id = ? AND v.video_id NOT IN (${seenPh}) AND v.published_at IS NOT NULL AND v.published_at != '' AND COALESCE(uv.status, 'inbox') != 'archived' AND COALESCE(uv.watched, 0) != 1 AND COALESCE(v.is_short, 0) = 0 AND v.is_private = 0 AND COALESCE(v.is_unavailable, 0) = 0${row.external === 1 ? "" : ` AND ${ownedByProfile}`}
       ${relatedOrder} LIMIT ?`
    ).all(row.channel_id, ...seen, need()) as VideoRow[]);
  }

  // Step 3 — any recent non-archived non-short inbox/queued videos
  if (need() > 0) {
    const seenPh = [...seen].map(() => "?").join(",");
    fill(await database.prepare(
      `${videoSelect(uid)} WHERE v.video_id NOT IN (${seenPh}) AND v.published_at IS NOT NULL AND v.published_at != '' AND COALESCE(uv.status, 'inbox') != 'archived' AND COALESCE(uv.watched, 0) != 1 AND COALESCE(v.is_short, 0) = 0 AND v.is_private = 0 AND COALESCE(v.is_unavailable, 0) = 0 AND ${ownedByProfile}
       ${relatedOrder} LIMIT ?`
    ).all(...seen, need()) as VideoRow[]);
  }

  // Active profile's channel-level player overrides (NULL = use global).
  const channelPlayerRow = await database.prepare(
    "SELECT playback_speed, caption_mode, caption_language FROM user_channels WHERE user_id = ? AND channel_id = ?"
  ).get(uid, row.channel_id) as { playback_speed: string | null; caption_mode: string | null; caption_language: string | null } | null;
  (video as any).channel_playback_speed = channelPlayerRow?.playback_speed ?? null;
  (video as any).channel_caption_mode = channelPlayerRow?.caption_mode ?? null;
  (video as any).channel_caption_language = channelPlayerRow?.caption_language ?? null;

  const suggested = await suggestedVideos(uid, row.video_id);
  // The same two flags search and /suggestions send, so the panel drawn on the
  // first paint carries the same actions as the one that replaces it.
  const downloadsAllowed = !await isChildUser(uid);
  return c.json({
    video,
    related: await attachTags(uid, related),
    related_external: suggested,
    downloads_allowed: downloadsAllowed,
    downloads_enabled: downloadsAllowed && await profileDownloadsEnabled(uid),
    // The panel was never read for this video. Saying so lets the page open on
    // what it has and ask for the rest, rather than wait a second for it.
    related_pending: suggested.length === 0 && await relatedPanelWanted(uid),
  });
});

// The panel for a video that has none stored: one request to YouTube, once,
// and only because somebody is looking at the video right now.
api.get("/videos/:id/suggestions", async (c) => {
  const uid = currentUserId(c);
  const videoId = c.req.param("id");
  if (childLocalOnly(uid) || !validYouTubeVideoId(videoId)) return c.json({ suggestions: [], downloads_allowed: false, downloads_enabled: false });
  // `refresh` is the reader saying the panel is not theirs, or not current.
  // A suggestion is a card like any other, and the actions on it are the
  // card's own — the same two flags search sends, so the panel can offer to
  // download what search would have offered to download.
  const downloadsAllowed = !await isChildUser(uid);
  return c.json({
    suggestions: await suggestedVideos(uid, videoId, true, c.req.query("refresh") === "1"),
    downloads_allowed: downloadsAllowed,
    downloads_enabled: downloadsAllowed && await profileDownloadsEnabled(uid),
  });
});

}
