import type { Context, Hono } from "hono";
import { database } from "../database";
import { log } from "../logger";
import { getUserSetting } from "../db";
import { panelLanguage, type PanelLanguage } from "../relatedVideoText";
import { languageAsked } from "../searchLanguage";
import { childLocalOnly, isChildUser } from "../childTime";
import { profileDownloadsEnabled } from "../downloadConfig";
import { cancelAutoDownloadIfUnwanted } from "../downloader";
import { refreshDiscoveryInBackground, searchQuerySuggestions } from "../plugins";
import { searchYouTube } from "../youtube";
import { requestedProviders, SEARCH_PROVIDERS } from "../searchProviderCatalog";
import { searchAcrossProviders } from "../searchProviders";
import { continueWatchingStatusSql, feedSortSql, shortsUiVisibilitySql } from "../feedQuery";
import { buildCleanupWhere, countCleanupMatches, listCleanupVideoIds, snapshotUserVideoState, applyCleanupAction, restoreUserVideoState, saveBulkUndo, loadBulkUndo, clearBulkUndo, type CleanupFilter } from "../cleanup";
import { attachLibraryState, videoSelect, type VideoRow } from "../videoRoutesSupport";

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean } };
type Api = Hono<ApiEnvironment>;
type ApiContext = Context<ApiEnvironment>;
type AttachWatchedState = typeof import("../videoRoutesSupport").attachWatchedState;

export function registerLibraryRoutes(
  api: Api,
  access: {
    currentUserId: (context: ApiContext) => number;
    attachTags: (userId: number, videos: VideoRow[]) => Promise<Array<VideoRow & Record<string, unknown>>>;
    attachWatchedState: AttachWatchedState;
  },
): void {
  const { currentUserId, attachTags, attachWatchedState } = access;

// ---------- feed cleanup ----------
// "clean" previews/counts what the filter would affect; "remain" previews what
// the feed would still look like afterwards. Both share buildCleanupWhere with
// GET /feed's own visibility rules, so what's shown here can never drift from
// what /cleanup/apply actually touches.
const CLEANUP_PAGE_SIZE = 24;

api.post("/cleanup/preview", async (c) => {
  const uid = currentUserId(c);
  const body = await c.req.json() as { filter?: CleanupFilter; exclude_video_ids?: string[]; side?: "clean" | "remain"; page?: number };
  const filter = body.filter ?? {};
  const excludeIds = body.exclude_video_ids ?? [];
  const side = body.side === "remain" ? "remain" : "clean";
  const page = Math.max(0, Number(body.page ?? 0));

  const { where, params } = buildCleanupWhere(filter, uid, side, excludeIds);
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const rows = await database
    .prepare(`${videoSelect(uid)} ${whereSql} ORDER BY ${feedSortSql()} DESC LIMIT ? OFFSET ?`)
    .all(...params, CLEANUP_PAGE_SIZE, page * CLEANUP_PAGE_SIZE) as VideoRow[];
  const total = await countCleanupMatches(filter, uid, side, excludeIds);
  return c.json({ videos: await attachTags(uid, rows), total, page, limit: CLEANUP_PAGE_SIZE });
});

api.post("/cleanup/apply", async (c) => {
  const uid = currentUserId(c);
  const body = await c.req.json() as { filter?: CleanupFilter; exclude_video_ids?: string[]; action?: "archive" | "watched" };
  const filter = body.filter ?? {};
  const excludeIds = body.exclude_video_ids ?? [];
  if (body.action !== "archive" && body.action !== "watched") return c.json({ error: "invalid action" }, 400);

  const videoIds = await listCleanupVideoIds(filter, uid, excludeIds);
  if (videoIds.length === 0) return c.json({ affected: 0 });

  const snapshot = await snapshotUserVideoState(uid, videoIds);
  await applyCleanupAction(uid, videoIds, body.action);
  // Both outcomes end in status=archived, so a pending auto download nobody
  // will see anymore should stop the same way a single reject/watch does.
  for (const id of videoIds) await cancelAutoDownloadIfUnwanted(uid, id);
  await saveBulkUndo(uid, body.action, snapshot);
  refreshDiscoveryInBackground(uid);
  return c.json({ affected: videoIds.length });
});

api.post("/cleanup/undo", async (c) => {
  const uid = currentUserId(c);
  const entry = await loadBulkUndo(uid);
  if (!entry) return c.json({ error: "nothing to undo" }, 404);
  await restoreUserVideoState(uid, entry.snapshot);
  await clearBulkUndo(uid);
  refreshDiscoveryInBackground(uid);
  return c.json({ restored: entry.count });
});

api.get("/in-progress", async (c) => {
  const uid = currentUserId(c);
  const rows = await database.prepare(`
    ${videoSelect(uid)}
    JOIN (SELECT video_id, MAX(watched_at) AS last_watched FROM history WHERE user_id = ${uid} GROUP BY video_id) lw ON lw.video_id = v.video_id
    WHERE v.published_at IS NOT NULL AND v.published_at != ''
      -- Something to carry on with has to be openable. A video deleted since it
      -- was started would otherwise head this shelf for good, being the most
      -- recently watched thing on it.
      AND COALESCE(v.is_unavailable, 0) = 0 AND COALESCE(v.is_private, 0) = 0
      AND uv.watch_position IS NOT NULL AND uv.watch_duration IS NOT NULL
      AND uv.watch_duration > 30
      AND uv.watch_position >= 3
      AND COALESCE(uv.watched, 0) = 0
      AND CAST(uv.watch_position AS REAL) / uv.watch_duration < 0.92
      AND ${continueWatchingStatusSql(uid)}
      AND ${shortsUiVisibilitySql(uid)}
    ORDER BY lw.last_watched DESC
    LIMIT 20
  `).all() as VideoRow[];
  return c.json({ videos: await attachTags(uid, rows) });
});

/**
 * The language this reader's results are named in.
 *
 * A search is answered to whoever asked it, so it follows their own interface
 * language rather than the one the library is kept in — the two differ on any
 * instance whose profiles do not all read the same language, and a French
 * profile was being handed English titles because the primary profile was set
 * up in English.
 */
function readerLanguage(userId: number): PanelLanguage {
  return panelLanguage(getUserSetting(userId, "language"));
}

function askedLanguage(c: Context, userId: number): PanelLanguage {
  return languageAsked(c.req.query("hl"), readerLanguage(userId));
}

api.get("/search/youtube", async (c) => {
  const uid = currentUserId(c);
  // Restricted child profiles search only the local library. `restricted` tells
  // the client this is a profile boundary rather than a search that found
  // nothing, so it can say so instead of showing an empty result list.
  if (childLocalOnly(uid)) return c.json({ results: [], channels: [], restricted: true });
  const q = c.req.query("q");
  if (!q?.trim()) return c.json({ results: [] });
  try {
    // Answered in the language the page says it is reading in, so a card in a
    // list is named the same way whichever half of the search produced it.
    const search = await searchYouTube(q.trim(), askedLanguage(c, uid));
    const watched = await attachWatchedState(uid, search.results, (result) => result.videoId);
    const ids = watched.map((result) => result.videoId);
    const placeholders = ids.map(() => "?").join(",");
    const downloads = ids.length === 0 ? [] : await database.prepare(
      `SELECT owner.video_id, d.status
       FROM download_owners owner JOIN downloads d ON d.video_id = owner.video_id
       WHERE owner.user_id = ? AND owner.video_id IN (${placeholders})`,
    ).all(uid, ...ids) as { video_id: string; status: string }[];
    const downloadStatus = new Map(downloads.map((download) => [download.video_id, download.status]));
    const downloadsAllowed = !await isChildUser(uid);
    return c.json({
      results: await attachLibraryState(uid, await attachWatchedState(uid, search.results, (result) => result.videoId)),
      channels: search.channels,
      downloads_allowed: downloadsAllowed,
      downloads_enabled: downloadsAllowed && await profileDownloadsEnabled(uid),
    });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

/**
 * Who this profile may be offered results from.
 *
 * The page builds its filter from this rather than from a list of its own, so
 * a provider added to the catalogue appears in the interface without the
 * interface being told about it. A restricted child profile is offered none of
 * them, and the search below refuses for the same reason — the gate is on the
 * registry, not on remembering to add a condition per provider.
 */
api.get("/search/providers", (c) => {
  const uid = currentUserId(c);
  return c.json({ providers: childLocalOnly(uid) ? [] : SEARCH_PROVIDERS });
});

/**
 * Every provider asked for, searched at once.
 *
 * Answers are kept apart by provider because ranking across them would mean
 * comparing relevance scores that are not the same quantity. One that fails is
 * named in `failed` and costs the page only its own results.
 */
api.get("/search/external", async (c) => {
  const uid = currentUserId(c);
  if (childLocalOnly(uid)) return c.json({ providers: {}, failed: [] });
  const q = c.req.query("q")?.trim();
  if (!q) return c.json({ providers: {}, failed: [] });

  const asked = requestedProviders(c.req.query("sources"));
  // Scrolling asks for the next window. A page nobody named is the first one.
  const page = Math.max(1, Math.trunc(Number(c.req.query("page"))) || 1);
  const language = askedLanguage(c, uid);
  const { found, failed } = await searchAcrossProviders(q, asked, page, uid, language);
  log.info("search.answered", {
    userId: uid, asked: c.req.query("hl") ?? null, used: language, page,
    first: found.youtube?.results[0]?.title ?? null,
  });
  const downloadsAllowed = !await isChildUser(uid);
  const providers: Record<string, unknown> = {};
  for (const provider of asked) {
    const search = found[provider.id];
    if (!search) continue;
    providers[provider.id] = {
      /*
       * Only a provider whose videos the library can hold is asked about the
       * library. The others' ids are not in that space: looked up there, a
       * Dailymotion id would answer about whatever row happens to share the
       * string, and a card would offer to play a copy that is not the video.
       */
      results: provider.capabilities.library
        ? await attachLibraryState(uid, await attachWatchedState(uid, search.results, (result) => result.videoId))
        : search.results,
      channels: search.channels,
      more: search.more,
    };
  }
  return c.json({
    providers,
    failed,
    downloads_allowed: downloadsAllowed,
    downloads_enabled: downloadsAllowed && await profileDownloadsEnabled(uid),
  });
});

// Type-ahead for the search box. The library answers for itself: followed
// channels are matched locally so the box can jump straight to a channel,
// without anything leaving the server.
//
// `suggestions` carries free-text query completions. Nothing in core produces
// them — that is a source a plugin supplies, the way TubeArchivist feeds the
// feed — so it stays empty until one is installed and enabled.
api.get("/search/suggest", async (c) => {
  const uid = currentUserId(c);
  const q = c.req.query("q")?.trim();
  if (!q) return c.json({ suggestions: [], channels: [] });

  // Escape LIKE metacharacters so a user's literal prefix is matched literally.
  const escaped = q.replace(/[\\%_]/g, "\\$&");
  const channels = await database.prepare(
    `SELECT ch.channel_id, COALESCE(ch.custom_title, ch.title) AS title, ch.thumbnail
       FROM channels ch
       JOIN user_channels uc ON uc.channel_id = ch.channel_id AND uc.user_id = ? AND uc.followed = 1
      WHERE ch.external = 0 AND COALESCE(ch.custom_title, ch.title) LIKE ? ESCAPE '\\'
      ORDER BY COALESCE(ch.custom_title, ch.title) COLLATE NOCASE
      LIMIT 4`
  ).all(uid, `%${escaped}%`);

  // Restricted child profiles never see anything but their own library.
  const language = askedLanguage(c, uid);
  const suggestions = childLocalOnly(uid) ? [] : await searchQuerySuggestions(uid, q, language);
  return c.json({ suggestions, channels });
});

}
