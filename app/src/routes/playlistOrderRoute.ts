import type { Context, Hono } from "hono";
import { database } from "../database";
import { orderedPlaylistIds } from "../playlistOrder";

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean } };

/**
 * PUT /playlists/order: the whole order of the profile's playlists, as "My
 * playlists" shows them on every screen. Sent whole, as a playlist's videos
 * are (see orderedPlaylistIds). Must be registered before /playlists/:id.
 */
export function registerPlaylistOrderRoute(
  api: Hono<ApiEnvironment>,
  currentUserId: (context: Context<ApiEnvironment>) => number,
): void {
  api.put("/playlists/order", async (c) => {
    const uid = currentUserId(c);
    const body = await c.req.json().catch(() => null) as { playlist_ids?: unknown } | null;
    if (!Array.isArray(body?.playlist_ids)) return c.json({ error: "invalid playlist ids" }, 400);
    const held = (await database.prepare("SELECT id FROM user_playlists WHERE user_id = ? ORDER BY sort_order ASC, name COLLATE NOCASE").all(uid) as { id: number }[])
      .map((row) => row.id);
    const ordered = orderedPlaylistIds(body.playlist_ids, held);
    await database.transaction(async () => {
      for (const [position, playlistId] of ordered.entries()) {
        await database.prepare("UPDATE user_playlists SET sort_order = ? WHERE id = ? AND user_id = ?").run(position, playlistId, uid);
      }
    })();
    return c.json({ playlist_ids: ordered });
  });
}
