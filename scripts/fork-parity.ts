/**
 * Shows what a merge would take away. Compares two git refs (or a ref and the
 * working tree) by the things our apps, settings and saved data rely on, and
 * fails when something is gone that scripts/fork-parity.json does not name.
 *
 *   bun scripts/fork-parity.ts <old-ref> [new-ref]
 */
import { readFileSync } from "node:fs";

const [oldRef, newRef] = process.argv.slice(2);
if (!oldRef) throw new Error("usage: bun scripts/fork-parity.ts <old-ref> [new-ref]");

const git = (...args: string[]) => {
  const result = Bun.spawnSync(["git", ...args], { maxBuffer: 1 << 30 });
  if (!result.success) throw new Error(result.stderr.toString());
  return result.stdout.toString();
};
const sourceFile = /^(app\/src|ui\/src|ui\/public|shared|apps)\/.*\.(ts|tsx|sql|html|swift|css)$/;

function sources(ref: string | undefined): Map<string, string> {
  const names = (ref ? git("ls-tree", "-r", "--name-only", ref) : git("ls-files", "-co", "--exclude-standard")).split("\n");
  const files = new Map<string, string>();
  for (const name of names) {
    if (!sourceFile.test(name) || /\.test\.tsx?$/.test(name)) continue;
    try { files.set(name, ref ? git("show", `${ref}:${name}`) : readFileSync(name, "utf8")); } catch { /* deleted in the working tree */ }
  }
  return files;
}

function collect(files: Map<string, string>, pick: (name: string) => boolean, pattern: RegExp, value: (match: RegExpMatchArray) => string) {
  const found = new Set<string>();
  for (const [name, text] of files) if (pick(name)) for (const match of text.matchAll(pattern)) found.add(value(match));
  return found;
}

function inventory(ref: string | undefined): Record<string, Set<string>> {
  const files = sources(ref);
  const server = (name: string) => name.startsWith("app/src/");
  return {
    "API route": collect(files, server, /\b\w+\.(get|post|put|patch|delete|all)\(\s*["'`](\/[^"'`]*)/g, (m) => `${m[1].toUpperCase()} ${m[2]}`),
    "database migration": collect(files, (name) => /^app\/src\/(databaseMigrations|forkDatabaseMigrations)\.ts$/.test(name), /version: (\d+),\s+name: "([^"]+)"/g, (m) => `${m[1]} ${m[2]}`),
    "database table": collect(files, server, /CREATE TABLE IF NOT EXISTS (\w+)/g, (m) => m[1]),
    "setting": collect(files, (name) => name === "app/src/db.ts", /^  ([a-z][a-z0-9_]+): (?:"|String|`)/gm, (m) => m[1]),
    "environment variable": collect(files, server, /(?:\b(?:process|Bun)\.env\.|_ENV = ")([A-Z][A-Z0-9_]+)/g, (m) => m[1]),
    "page address": collect(files, (name) => name.startsWith("ui/src/"), /path="([^"]+)"/g, (m) => m[1]),
    "Danish text": collect(files, (name) => name.startsWith("ui/src/i18n/") && /(^|\/)da\.ts$/.test(name), /^\s+"?([A-Za-z][\w.]+)"?:\s*["'`]/gm, (m) => m[1]),
    "server message": collect(files, (name) => name === "app/src/serverMessages.ts", /^\s+"?([a-z][\w.]+)"?:/gm, (m) => m[1]),
    "app and TV file": new Set([...files.keys()].filter((name) => /^(apps\/(appletv|webos)|ui\/public)\//.test(name))),
    "client call": collect(files, (name) => name.startsWith("apps/appletv/") || name.startsWith("ui/public/"),
      /["'`](?:\/api)?(\/(?:videos|playlists|channels|feed|auth|profiles|saved-for-later|in-progress|recommendations|refresh|watchlist|settings)\b[^"'`?]*)/g, (m) => m[1]),
  };
}

const before = inventory(oldRef);
const after = inventory(newRef);
const accepted = JSON.parse(readFileSync(new URL("./fork-parity.json", import.meta.url), "utf8")) as Record<string, Record<string, string>>;
let unexplained = 0;
for (const [kind, old] of Object.entries(before)) {
  const gone = [...old].filter((entry) => !after[kind].has(entry)).sort();
  const known = gone.filter((entry) => accepted[kind]?.[entry]);
  const missing = gone.filter((entry) => !accepted[kind]?.[entry]);
  unexplained += missing.length;
  console.log(`${kind}: ${old.size} before, ${after[kind].size} after, ${missing.length} missing, ${known.length} replaced on purpose`);
  for (const entry of missing) console.log(`  - ${entry}`);
}
if (unexplained) process.exitCode = 1;
