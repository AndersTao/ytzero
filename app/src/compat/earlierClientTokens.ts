import { createHmac } from "node:crypto";
import { database } from "../database";
import { mediaSecret } from "../mediaRelay/secret";

/**
 * Client tokens made before YT Zero had its own Invidious API.
 *
 * They are kept as a keyed hash in their own table, which cannot be turned into
 * the digest new tokens are stored as. So they stay where they are and go on
 * working: an app signed in with one never has to sign in again. They are listed
 * and revoked beside the new ones, told apart by the prefix on their id.
 */
const ID_PREFIX = "earlier-";

const rowId = (id: string) => id.startsWith(ID_PREFIX) ? Number(id.slice(ID_PREFIX.length)) : Number.NaN;

export const isEarlierToken = (id: string) => Number.isSafeInteger(rowId(id));

export async function earlierTokenHash(token: string): Promise<string> {
  return createHmac("sha256", await mediaSecret()).update(token).digest("hex");
}

export async function listEarlierTokens(userId: number) {
  const rows = await database
    .prepare("SELECT id, name, created_at, last_used_at FROM client_tokens WHERE user_id = ? ORDER BY created_at DESC, id DESC")
    .all(userId) as { id: number; name: string; created_at: string; last_used_at: string | null }[];
  return rows.map((row) => ({ id: `${ID_PREFIX}${row.id}`, label: row.name, created_at: row.created_at, last_used_at: row.last_used_at }));
}

export async function revokeEarlierToken(userId: number, id: string): Promise<boolean> {
  return (await database.prepare("DELETE FROM client_tokens WHERE id = ? AND user_id = ?").run(rowId(id), userId)).changes > 0;
}

export async function renameEarlierToken(userId: number, id: string, label: string): Promise<boolean> {
  return (await database.prepare("UPDATE client_tokens SET name = ? WHERE id = ? AND user_id = ?").run(label, rowId(id), userId)).changes > 0;
}

/** The profile an earlier token belongs to. The caller has checked its form. */
export async function authenticateEarlierToken(token: string, usedAt: string): Promise<number | null> {
  const row = await database.prepare("SELECT id, user_id FROM client_tokens WHERE token_hash = ?")
    .get(await earlierTokenHash(token)) as { id: number; user_id: number } | null;
  if (!row) return null;
  await database.prepare("UPDATE client_tokens SET last_used_at = ? WHERE id = ?").run(usedAt, row.id);
  return Number(row.user_id);
}
