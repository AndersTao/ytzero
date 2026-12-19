// Watch-time accounting for every profile (feeds the child limits today and
// the stats pages later) plus child-profile locks: daily time limits with
// parent-granted extensions, and a lockout after repeated wrong child-lock
// PINs. Enforcement is cooperative — the server stops counting and reports
// `locked`, and the UI locks the screen.
import { database, databaseConfig } from "./database";
import { getUserSetting, setUserSetting } from "./db";
import { recordWatchTagSignals } from "./contentSignals";
import { zonedDayHour } from "./timeZone";
import { publishAppEvent } from "./appEvents";

export type ChildGrant = "15m" | "1h" | "video_end" | "today_off";
export const CHILD_GRANTS: ChildGrant[] = ["15m", "1h", "video_end", "today_off"];

const today = () => zonedDayHour().day;

export async function isChildUser(userId: number): Promise<boolean> {
  const row = await database.prepare("SELECT is_child FROM users WHERE id = ?").get(userId) as { is_child: number } | null;
  return row?.is_child === 1;
}

/** Configured daily limit in seconds, or null when the profile has no limit. */
export function childLimitSeconds(userId: number): number | null {
  const min = parseInt(getUserSetting(userId, "child_limit_minutes") ?? "", 10);
  return Number.isFinite(min) && min > 0 ? min * 60 : null;
}

// ---------- watch-time log (all profiles) ----------

// Progress heartbeats arrive while a video actually plays, so wall-clock deltas
// between ticks are a good watch-time measure. The web player reports every few
// seconds; the LG, Apple TV and iPhone apps only once the position has moved 15 s,
// so their ticks always land just past HEARTBEAT_GAP_SECONDS. Up to there a delta
// counts as it is. Beyond it, up to POSITION_GAP_SECONDS, only as much counts as
// the same video's position moved on: a pause or a wait for data adds nothing.
// The latest heartbeat is database-backed so consecutive requests may land on
// different HTTP replicas.
const HEARTBEAT_GAP_SECONDS = 15;
const POSITION_GAP_SECONDS = 90;

/** The watch time, in seconds, a heartbeat stands for. */
export function heartbeatSeconds(elapsed: number, sameVideo: boolean, moved: number | null): number {
  if (!(elapsed > 0)) return 0;
  if (elapsed <= HEARTBEAT_GAP_SECONDS) return elapsed;
  if (elapsed > POSITION_GAP_SECONDS || !sameVideo || moved === null || !(moved > 0)) return 0;
  return Math.min(elapsed, moved);
}

async function creditWatchTime(userId: number, videoId: string, seconds: number, at: Date) {
  const local = zonedDayHour(at);
  await database.prepare(
    `INSERT INTO watch_time_log (user_id, video_id, day, hour, seconds)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, video_id, day, hour) DO UPDATE SET seconds = watch_time_log.seconds + excluded.seconds`
  ).run(userId, videoId, local.day, local.hour, seconds);
  await recordWatchTagSignals(userId, videoId, seconds, local);
}

/**
 * A video was opened: its first heartbeat is measured from here. Without this the
 * first seconds of every video, and most of a Short, were never counted.
 */
export async function startWatchClock(userId: number, videoId: string) {
  if (isParentLocked(userId)) return;
  await database.prepare(`
    INSERT INTO playback_activity(user_id, video_id, seen_at_ms) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET video_id=excluded.video_id, seen_at_ms=excluded.seen_at_ms
  `).run(userId, videoId, Date.now());
}

/**
 * The video was played out or closed near its end: counts the stretch since its
 * last heartbeat, which the apps are too far from the next one to report.
 */
export async function finishWatchClock(userId: number, videoId: string) {
  const row = await database.prepare("SELECT seen_at_ms FROM playback_activity WHERE user_id = ? AND video_id = ?")
    .get<{ seen_at_ms: number }>(userId, videoId);
  if (!row || isParentLocked(userId)) return;
  const elapsed = (Date.now() - Number(row.seen_at_ms)) / 1000;
  // One second of slack: the apps look at the position once a second.
  if (elapsed <= HEARTBEAT_GAP_SECONDS + 1) await recordWatchTick(userId, videoId, elapsed);
}

/** Watched on a device with no connection, and handed over afterwards. */
export async function recordOfflinePlay(userId: number, videoId: string, startedAt: Date, seconds: number) {
  let at = startedAt.getTime();
  let left = seconds;
  while (left > 0) {
    const untilNextHour = 3600 - (Math.floor(at / 1000) % 3600);
    const part = Math.min(left, untilNextHour);
    await creditWatchTime(userId, videoId, part, new Date(at));
    at += part * 1000;
    left -= part;
  }
}

const lastChildEvent = new Map<number, number>();
const childIdleTimers = new Map<number, ReturnType<typeof setTimeout>>();

/** Active playback heartbeats, used by the small parent "now watching" panel. */
export async function activeChildPlayback(maxAgeMs = 12_000) {
  const cutoff = Date.now() - maxAgeMs;
  const rows = await database.prepare(`
    SELECT activity.user_id, activity.video_id
    FROM playback_activity activity JOIN users u ON u.id=activity.user_id
    WHERE u.is_child=1 AND activity.seen_at_ms >= ?
  `).all(cutoff) as Array<{ user_id: number; video_id: string }>;
  return rows.map((row) => ({ userId: Number(row.user_id), videoId: row.video_id }));
}

/** `moved` is how far the position went since the last report, when that is known. */
export async function recordWatchTick(userId: number, videoId: string, moved: number | null = null) {
  if (isParentLocked(userId)) return;
  const now = Date.now();
  const last = await database.transaction(async () => {
    const row = await database.prepare(`SELECT video_id, seen_at_ms FROM playback_activity WHERE user_id = ?${databaseConfig.engine === "postgres" ? " FOR UPDATE" : ""}`)
      .get<{ video_id: string; seen_at_ms: number }>(userId);
    await database.prepare(`
      INSERT INTO playback_activity(user_id, video_id, seen_at_ms) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET video_id=excluded.video_id, seen_at_ms=excluded.seen_at_ms
    `).run(userId, videoId, now);
    return row ? { at: Number(row.seen_at_ms), videoId: row.video_id } : null;
  })();
  const child = await isChildUser(userId);
  if (child && now - (lastChildEvent.get(userId) ?? 0) >= 2_000) {
    lastChildEvent.set(userId, now);
    publishAppEvent("child-status");
    publishAppEvent("child-watching");
  }
  if (child) {
    const idleTimer = childIdleTimers.get(userId);
    if (idleTimer) clearTimeout(idleTimer);
    childIdleTimers.set(userId, setTimeout(() => {
      childIdleTimers.delete(userId);
      publishAppEvent("child-watching");
    }, 12_500));
  }
  if (!last) return;
  const seconds = heartbeatSeconds((now - last.at) / 1000, last.videoId === videoId, moved);
  if (seconds > 0) await creditWatchTime(userId, videoId, seconds, new Date(now));
}

/** The video the user was most recently watching (for "until video ends"). */
export async function lastWatchedVideo(userId: number): Promise<string | null> {
  const row = await database.prepare("SELECT video_id FROM playback_activity WHERE user_id = ?").get<{ video_id: string }>(userId);
  return row?.video_id ?? null;
}

async function usedSecondsToday(userId: number): Promise<number> {
  return (await database.prepare("SELECT COALESCE(SUM(seconds), 0) AS s FROM watch_time_log WHERE user_id = ? AND day = ?")
    .get(userId, today()) as { s: number }).s;
}

// ---------- child-lock PIN lockout ----------

// Wrong child-lock PIN attempts (leaving the profile, approving extensions)
// count against the child profile; the third one locks it. The lock lives in
// user_settings so it survives restarts; the counter is transient DB state.
const PIN_LOCK_MINUTES = 30;
const PIN_LOCK_ATTEMPTS = 3;

export function isPinLocked(userId: number): boolean {
  const until = getUserSetting(userId, "child_pin_lock_until");
  return Boolean(until && Date.parse(until) > Date.now());
}

export function isParentLocked(userId: number): boolean {
  return getUserSetting(userId, "child_parent_locked") === "1";
}

export async function lockChildByParent(userId: number) {
  await setUserSetting(userId, "child_parent_locked", "1");
  await database.prepare("DELETE FROM playback_activity WHERE user_id = ?").run(userId);
}

/** Count one failed attempt; returns true when this attempt locked the profile. */
export async function registerChildLockFailure(userId: number): Promise<boolean> {
  if (!await isChildUser(userId)) return false;
  const row = await database.prepare(`
    INSERT INTO child_pin_failures(user_id, failures) VALUES (?, 1)
    ON CONFLICT(user_id) DO UPDATE SET failures=child_pin_failures.failures + 1
    RETURNING failures
  `).get<{ failures: number }>(userId);
  if (Number(row?.failures ?? 0) < PIN_LOCK_ATTEMPTS) return false;
  await database.prepare("DELETE FROM child_pin_failures WHERE user_id = ?").run(userId);
  await setUserSetting(userId, "child_pin_lock_until", new Date(Date.now() + PIN_LOCK_MINUTES * 60_000).toISOString());
  return true;
}

export async function clearChildLockFailures(userId: number) {
  await database.prepare("DELETE FROM child_pin_failures WHERE user_id = ?").run(userId);
}

export async function unlockChildProfile(userId: number) {
  await clearChildLockFailures(userId);
  await setUserSetting(userId, "child_pin_lock_until", "");
  await setUserSetting(userId, "child_parent_locked", "");
}

// ---------- status & grants ----------

export interface ChildStatus {
  is_child: boolean;
  limit_seconds: number | null;
  used_seconds: number;
  extra_seconds: number;
  unlimited_today: boolean;
  remaining_seconds: number | null;
  locked: boolean;
  lock_reason: "time" | "pin" | "parent" | null;
  local_only: boolean;
  hide_shorts: boolean;
  hide_live: boolean;
  downloads_only: boolean;
  /** The child may ask a parent to download a video they cannot play yet. */
  can_request_download: boolean;
  has_pending_request: boolean;
}

export async function childStatus(userId: number): Promise<ChildStatus> {
  if (!await isChildUser(userId)) {
    return {
      is_child: false, limit_seconds: null, used_seconds: 0, extra_seconds: 0,
      unlimited_today: false, remaining_seconds: null, locked: false, lock_reason: null,
      local_only: false, hide_shorts: false, hide_live: false, downloads_only: false,
      can_request_download: false, has_pending_request: false,
    };
  }
  const limit = childLimitSeconds(userId);
  const used = await usedSecondsToday(userId);
  const extras = await database.prepare("SELECT extra_seconds, unlimited FROM child_time_extras WHERE user_id = ? AND day = ?")
    .get(userId, today()) as { extra_seconds: number; unlimited: number } | null;
  const extra = extras?.extra_seconds ?? 0;
  const unlimited = extras?.unlimited === 1;
  const remaining = limit == null || unlimited ? null : Math.max(0, limit + extra - used);
  const pinLocked = isPinLocked(userId);
  const parentLocked = isParentLocked(userId);
  const timeLocked = remaining != null && remaining <= 0;
  const pending = await database.prepare(
    "SELECT 1 FROM child_time_requests WHERE user_id = ? AND status = 'pending' AND created_at > datetime('now', '-1 hour')"
  ).get(userId);
  return {
    is_child: true,
    limit_seconds: limit,
    used_seconds: Math.round(used),
    extra_seconds: Math.round(extra),
    unlimited_today: unlimited,
    remaining_seconds: remaining == null ? null : Math.round(remaining),
    locked: pinLocked || parentLocked || timeLocked,
    lock_reason: parentLocked ? "parent" : pinLocked ? "pin" : timeLocked ? "time" : null,
    local_only: getUserSetting(userId, "child_local_only") === "1",
    hide_shorts: getUserSetting(userId, "child_hide_shorts") === "1",
    hide_live: getUserSetting(userId, "child_hide_live") === "1",
    downloads_only: getUserSetting(userId, "child_downloads_only") === "1",
    can_request_download: getUserSetting(userId, "child_downloads_only") === "1"
      && getUserSetting(userId, "child_download_requests") !== "0",
    has_pending_request: Boolean(pending),
  };
}

/** Child profile restricted to locally downloaded files (no YouTube playback). */
export function childDownloadsOnly(userId: number): boolean {
  return getUserSetting(userId, "child_downloads_only") === "1";
}

export function childLocalOnly(userId: number): boolean {
  return getUserSetting(userId, "child_local_only") === "1";
}

export function childHidesLive(userId: number): boolean {
  return getUserSetting(userId, "child_hide_live") === "1";
}

export function childHidesShorts(userId: number): boolean {
  return getUserSetting(userId, "child_hide_shorts") === "1";
}

export async function applyGrant(userId: number, grant: ChildGrant, videoId: string | null) {
  const day = today();
  if (grant === "today_off") {
    await database.prepare(
      `INSERT INTO child_time_extras (user_id, day, unlimited) VALUES (?, ?, 1)
       ON CONFLICT(user_id, day) DO UPDATE SET unlimited = 1`
    ).run(userId, day);
    return;
  }
  let seconds = grant === "1h" ? 3600 : 900;
  if (grant === "video_end" && videoId) {
    const row = await database.prepare(
      "SELECT watch_position, watch_duration FROM user_videos WHERE user_id = ? AND video_id = ?"
    ).get(userId, videoId) as { watch_position: number | null; watch_duration: number | null } | null;
    if (row?.watch_duration && row.watch_position != null) {
      // Remaining runtime plus a small buffer so the video can actually finish.
      seconds = Math.max(60, Math.round(row.watch_duration - row.watch_position) + 60);
    }
  }
  // The grant means "this much time from now": raise the extras so remaining
  // time equals the grant even when usage overshot the limit (a slow lock,
  // another device), but never shrink extras that are already larger.
  const limit = childLimitSeconds(userId) ?? 0;
  const used = await usedSecondsToday(userId);
  const current = (await database.prepare("SELECT extra_seconds FROM child_time_extras WHERE user_id = ? AND day = ?")
    .get(userId, day) as { extra_seconds: number } | null)?.extra_seconds ?? 0;
  const extra = Math.max(current + seconds, Math.round(used - limit + seconds));
  await database.prepare(
    `INSERT INTO child_time_extras (user_id, day, extra_seconds) VALUES (?, ?, ?)
     ON CONFLICT(user_id, day) DO UPDATE SET extra_seconds = excluded.extra_seconds`
  ).run(userId, day, extra);
}
