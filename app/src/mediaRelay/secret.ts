import { randomBytes } from "node:crypto";
import { getSetting, setSetting } from "../db";

const SECRET_SETTING = "invidious_compat_secret";

let pending: Promise<string> | null = null;

/**
 * The key, minted once and kept.
 *
 * A per-process key would be simpler and would invalidate every link in flight
 * on each restart — a container that updates overnight would strand a playing
 * video. Serialised through one promise because two first requests arriving
 * together would otherwise mint two keys, and the loser's links would already
 * be signed with a secret no longer stored.
 */
export function mediaSecret(): Promise<string> {
  const existing = getSetting(SECRET_SETTING);
  if (existing) return Promise.resolve(existing);
  pending ??= (async () => {
    const again = getSetting(SECRET_SETTING);
    if (again) return again;
    const minted = randomBytes(32).toString("hex");
    await setSetting(SECRET_SETTING, minted);
    return minted;
  })().finally(() => { pending = null; });
  return pending;
}
