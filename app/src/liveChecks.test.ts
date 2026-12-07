import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("only channels with live checks on are asked whether they are live; the others' streams are settled by lookup", async () => {
  const root = mkdtempSync(join(tmpdir(), "ytzero-live-checks-"));
  try {
    const child = Bun.spawn([process.execPath, "app/tests/liveChecksHarness.ts"], {
      cwd: resolve(import.meta.dir, "../.."),
      env: { ...Bun.env, DB_PATH: join(root, "db/source.db"), AVATAR_DIR: join(root, "avatars"), DOWNLOADS_DIR: join(root, "downloads"), DOWNLOAD_COOKIES_DIR: join(root, "cookies") },
      stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (code !== 0) throw new Error(stderr || stdout || `Harness exited with ${code}`);
    expect(stdout, stderr).toContain("RESULT live checks per channel verified");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
