import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("an upload a push announces is marked for members only when its watch page says so", async () => {
  const root = mkdtempSync(join(tmpdir(), "ytzero-announced-"));
  try {
    const child = Bun.spawn([process.execPath, "app/tests/announcedVideosHarness.ts"], {
      cwd: resolve(import.meta.dir, "../.."),
      env: { ...Bun.env, DB_PATH: join(root, "db/source.db"), AVATAR_DIR: join(root, "avatars"), DOWNLOADS_DIR: join(root, "downloads"), DOWNLOAD_COOKIES_DIR: join(root, "cookies") },
      stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (code !== 0) throw new Error(stderr || stdout || `Harness exited with ${code}`);
    expect(stdout, stderr).toContain("RESULT pushed members-first uploads marked");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a members-first video that opens to everyone is dated from then, and stays so", async () => {
  const root = mkdtempSync(join(tmpdir(), "ytzero-members-opened-"));
  try {
    const child = Bun.spawn([process.execPath, "app/tests/membersFirstOpenedHarness.ts"], {
      cwd: resolve(import.meta.dir, "../.."),
      env: { ...Bun.env, DB_PATH: join(root, "db/source.db"), AVATAR_DIR: join(root, "avatars"), DOWNLOADS_DIR: join(root, "downloads"), DOWNLOAD_COOKIES_DIR: join(root, "cookies") },
      stdout: "pipe", stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (code !== 0) throw new Error(stderr || stdout || `Harness exited with ${code}`);
    expect(stdout, stderr).toContain("RESULT members-first video dated from its opening");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
