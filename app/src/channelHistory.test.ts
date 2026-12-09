import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isRecentUpload, stopAtKnownHistory } from "./channelHistory";
import type { ScrapedVideo } from "./youtube";

const scraped = (...ids: string[]) => ids.map((videoId) => ({ videoId }) as ScrapedVideo);

describe("where a channel history walk stops", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const dated = (videoId: string, daysAgo: number | null, isLive = false) =>
    ({ videoId, publishedAt: daysAgo === null ? null : new Date(now - daysAgo * 86_400_000).toISOString(), isLive }) as ScrapedVideo;
  const stop = stopAtKnownHistory(new Set(["a", "b", "c", "d"]), 3, now);

  test("not before the floor has been seen", () => {
    expect(stop([dated("a", 1), dated("b", 1)], 1)).toBe(false);
  });

  test("at a page that is known in full", () => {
    expect(stop([dated("x", 1), dated("a", 1), dated("b", 1)], 1)).toBe(true);
  });

  test("not at a page with a recent upload it lacks", () => {
    expect(stop([dated("a", 1), dated("b", 1), dated("new", 2)], 1)).toBe(false);
  });

  test("at a page whose uploads it lacks are all old", () => {
    expect(stop([dated("a", 1), dated("old", 900), dated("undated", null)], 1)).toBe(true);
  });

  test("not at a page that added nothing", () => {
    expect(stop([dated("a", 1), dated("b", 1), dated("c", 1)], 3)).toBe(false);
  });
});

test("only uploads from the last month, and anything live, are new", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
  expect(isRecentUpload({ publishedAt: ago(3) }, now)).toBe(true);
  expect(isRecentUpload({ publishedAt: ago(400) }, now)).toBe(false);
  expect(isRecentUpload({ publishedAt: null }, now)).toBe(false);
  expect(isRecentUpload({ publishedAt: null, isLive: true }, now)).toBe(true);
});

test("background calls: availability by age and history walks", async () => {
  const root = mkdtempSync(join(tmpdir(), "ytzero-background-calls-"));
  try {
    const child = Bun.spawn([process.execPath, "app/tests/backgroundCallsHarness.ts"], {
      cwd: resolve(import.meta.dir, "../.."),
      env: { ...Bun.env, DB_PATH: join(root, "db/source.db"), AVATAR_DIR: join(root, "avatars"), DOWNLOADS_DIR: join(root, "downloads"), DOWNLOAD_COOKIES_DIR: join(root, "cookies") },
      stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (code !== 0) throw new Error(stderr || stdout || `Harness exited with ${code}`);
    expect(stdout, stderr).toContain("RESULT background calls verified");
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 30_000);
