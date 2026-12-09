import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isRecentUpload, stopAtKnownHistory } from "./channelHistory";
import type { ScrapedVideo } from "./youtube";

const scraped = (...ids: string[]) => ids.map((videoId) => ({ videoId }) as ScrapedVideo);

describe("where a channel history walk stops", () => {
  const stop = stopAtKnownHistory(new Set(["a", "b", "c", "d"]), 3);

  test("not before the floor has been seen", () => {
    expect(stop(scraped("a", "b"), 1)).toBe(false);
  });

  test("at a page that is known in full", () => {
    expect(stop(scraped("x", "a", "b"), 1)).toBe(true);
  });

  test("not at a page with anything new on it", () => {
    expect(stop(scraped("a", "b", "new"), 1)).toBe(false);
  });

  test("not at a page that added nothing", () => {
    expect(stop(scraped("a", "b", "c"), 3)).toBe(false);
  });
});

describe("a channel whose history is settled", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const dated = (videoId: string, daysAgo: number | null, isLive = false) =>
    ({ videoId, publishedAt: daysAgo === null ? null : new Date(now - daysAgo * 86_400_000).toISOString(), isLive }) as ScrapedVideo;

  test("adds only uploads from the last month, and anything live", () => {
    expect(isRecentUpload(dated("x", 3), now)).toBe(true);
    expect(isRecentUpload(dated("x", 400), now)).toBe(false);
    expect(isRecentUpload(dated("x", null), now)).toBe(false);
    expect(isRecentUpload(dated("x", null, true), now)).toBe(true);
  });

  test("stops at a page of old uploads it does not have", () => {
    const stop = stopAtKnownHistory(new Set(["a"]), 1, true, now);
    expect(stop([dated("a", 1), dated("old", 900), dated("undated", null)], 1)).toBe(true);
    expect(stop([dated("a", 1), dated("old", 900), dated("fresh", 2)], 1)).toBe(false);
  });

  test("walks on past old uploads when the history is not settled", () => {
    expect(stopAtKnownHistory(new Set(["a"]), 1, false, now)([dated("a", 1), dated("old", 900)], 1)).toBe(false);
  });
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
