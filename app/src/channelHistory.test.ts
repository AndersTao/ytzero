import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stopAtKnownHistory } from "./channelHistory";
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
