import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const root = mkdtempSync(resolve(tmpdir(), "ytzero-watch-time-test-"));
let result: Record<string, any> = {};

beforeAll(async () => {
  const process = Bun.spawn(["bun", "app/tests/watchTimeHarness.ts"], {
    cwd: resolve(import.meta.dir, "../.."),
    env: { ...Bun.env, DB_PATH: resolve(root, "db", "source.db"), AVATAR_DIR: resolve(root, "avatars") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited,
  ]);
  if (exitCode !== 0) throw new Error(`Watch-time harness failed:\n${stderr}\n${stdout}`);
  const line = stdout.split("\n").find((entry) => entry.startsWith("RESULT "));
  if (!line) throw new Error(`Watch-time harness returned no result:\n${stdout}`);
  result = JSON.parse(line.slice("RESULT ".length));
}, 30_000);

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("watch time", () => {
  test("counts an app that reports every fifteen seconds of playing", () => expect(result.app).toBe(154));
  test("counts the web player as before", () => expect(result.web).toBe(60));
  test("leaves a pause between two reports out", () => expect(result.paused).toBe(30));
  test("counts a Short from opening to its end", () => expect(result.short).toBe(29));
  test("does not count a screen left paused", () => expect(result.away).toBe(0));
  test("counts the time that passed, not the distance jumped", () => expect(result.seek).toBe(16));
  test("takes in what was watched without a connection, under its own hours", () => {
    expect([result.offlineStatus, result.offline, result.offlineHours, result.visitMatches]).toEqual([200, 1200, 2, true]);
  });
  test("refuses offline plays that cannot be right", () => {
    expect(result.refused).toEqual([400, 400, 400, 400, 400]);
    expect(result.unknown).toBe(404);
  });
});
