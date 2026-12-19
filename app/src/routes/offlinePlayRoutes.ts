import type { Context, Hono } from "hono";
import { database } from "../database";
import { recordOfflinePlay } from "../childTime";
import { refreshDiscoveryInBackground } from "../plugins";
import { videoExistsStmt } from "../videoRoutesSupport";

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean } };

const MAX_OFFLINE_PLAYS = 100;
const MAX_OFFLINE_PLAY_SECONDS = 24 * 60 * 60;
const OFFLINE_PLAY_MAX_AGE_MS = 365 * 24 * 60 * 60_000;

/** The plays a device hands over, or null when any of them cannot be right. */
function offlinePlays(value: unknown): { startedAt: Date; seconds: number }[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_OFFLINE_PLAYS) return null;
  const now = Date.now();
  const plays = value.map((play) => ({ startedAt: new Date(String(play?.started_at)), seconds: Number(play?.seconds) }));
  const valid = plays.every(({ startedAt, seconds }) => {
    const at = startedAt.getTime();
    return Number.isFinite(at) && at <= now + 60_000 && at >= now - OFFLINE_PLAY_MAX_AGE_MS
      && seconds > 0 && seconds <= MAX_OFFLINE_PLAY_SECONDS;
  });
  return valid ? plays : null;
}

export function registerOfflinePlayRoutes(api: Hono<ApiEnvironment>, currentUserId: (c: Context<ApiEnvironment>) => number): void {
  // Plays the iPhone and iPad app made without a connection, handed over once it
  // has one: the visit and the time, under the hour they happened.
  api.post("/videos/:id/offline-plays", async (c) => {
    const uid = currentUserId(c);
    const id = c.req.param("id");
    if (!await videoExistsStmt.get(id)) return c.json({ error: "not found" }, 404);
    const body = await c.req.json().catch(() => ({})) as { plays?: unknown };
    const plays = offlinePlays(body.plays);
    if (!plays) return c.json({ error: "invalid plays" }, 400);
    await database.transaction(async () => {
      for (const play of plays) {
        const visited = play.startedAt.toISOString().slice(0, 19).replace("T", " ");
        await database.prepare("INSERT INTO history (video_id, user_id, watched_at) VALUES (?, ?, ?)").run(id, uid, visited);
        await recordOfflinePlay(uid, id, play.startedAt, play.seconds);
      }
    })();
    refreshDiscoveryInBackground(uid);
    return c.json({ ok: true, recorded: plays.length });
  });
}
