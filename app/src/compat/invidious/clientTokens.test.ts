import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { runIsolatedTestFile } from "../../../tests/isolatedTestFile";

const ISOLATION_FLAG = "YTZERO_CLIENT_TOKENS_TEST_ISOLATED";
if (process.env[ISOLATION_FLAG] !== "1") {
  test("client token suite runs in an isolated application runtime", async () => {
    await runIsolatedTestFile("src/compat/invidious/clientTokens.test.ts", ISOLATION_FLAG);
  });
} else {
  const root = mkdtempSync(resolve(tmpdir(), "ytzero-client-tokens-"));
  process.env.DB_PATH = resolve(root, "tokens.db");
  process.env.DOWNLOADS_DIR = resolve(root, "downloads");
  const { db } = await import("../../db");
  const { database } = await import("../../database");
  const { api } = await import("../../routes");
  const { MAX_TOKENS_PER_PROFILE, authenticateClientToken, clientTokenStamps, clientTokenStampStands } = await import("./tokens");

  const { earlierTokenHash } = await import("../earlierClientTokens");

  const ask = (path: string, init: RequestInit = {}) => api.request(`http://localhost${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Cookie: "ytzero_profile=1", ...(init.headers ?? {}) },
  });
  const mint = async (name: string) => (await ask("/invidious/tokens", { method: "POST", body: JSON.stringify({ label: name }) })).json() as Promise<{ id: string; token: string }>;
  const list = async () => ((await (await ask("/invidious/status")).json()) as { tokens: Array<{ id: string; label: string }> }).tokens;

  afterAll(async () => { db.close(); await database.close(); rmSync(root, { recursive: true, force: true }); });

  describe("a profile's client tokens", () => {
    test("are several, each under its own name", async () => {
      const ipad = await mint("  Yattee   on the iPad ");
      const tv = await mint("Rivulet on TV Stue");
      expect((await list()).map((token) => token.label).sort()).toEqual(["Rivulet on TV Stue", "Yattee on the iPad"]);
      expect(await authenticateClientToken(ipad.token)).toBe(1);
      expect(await authenticateClientToken(tv.token)).toBe(1);
    });

    test("go one at a time: revoking one leaves the others signed in", async () => {
      const kept = await mint("Kept");
      const gone = await mint("Gone");
      expect((await ask(`/invidious/tokens/${gone.id}`, { method: "DELETE" })).status).toBe(200);
      expect(await authenticateClientToken(gone.token)).toBeNull();
      expect(await authenticateClientToken(kept.token)).toBe(1);
      expect((await ask(`/invidious/tokens/${gone.id}`, { method: "DELETE" })).status).toBe(404);
    });

    test("can be renamed, and never show the token again", async () => {
      const { id } = await mint("Old name");
      expect((await ask(`/invidious/tokens/${id}`, { method: "PATCH", body: JSON.stringify({ label: "New name" }) })).status).toBe(200);
      const listed = (await list()).find((token) => token.id === id)!;
      expect(listed.label).toBe("New name");
      expect(JSON.stringify(listed)).not.toContain("ytz_");
    });

    test("made before the server had its own Invidious API still sign in, and are managed alike", async () => {
      const token = `ytz_${"a".repeat(64)}`;
      db.prepare("INSERT INTO client_tokens (user_id, name, token_hash) VALUES (1, 'Old iPad', ?)").run(await earlierTokenHash(token));
      expect(await authenticateClientToken(token)).toBe(1);
      const listed = (await list()).find((entry) => entry.label === "Old iPad")!;
      const [, stamp] = await clientTokenStamps(token);
      expect(await clientTokenStampStands(1, stamp)).toBe(true);
      expect((await ask(`/invidious/tokens/${listed.id}`, { method: "PATCH", body: JSON.stringify({ label: "iPad" }) })).status).toBe(200);
      expect((await list()).some((entry) => entry.label === "iPad")).toBe(true);
      expect((await ask(`/invidious/tokens/${listed.id}`, { method: "DELETE" })).status).toBe(200);
      expect(await authenticateClientToken(token)).toBeNull();
      expect(await clientTokenStampStands(1, stamp)).toBe(false);
    });

    test("belong to their profile only", async () => {
      db.prepare("INSERT INTO users (id, name) VALUES (2, 'Other')").run();
      const { id } = await mint("Mine");
      expect((await ask(`/invidious/tokens/${id}`, { method: "DELETE", headers: { Cookie: "ytzero_profile=2" } })).status).toBe(404);
      expect((await list()).some((token) => token.id === id)).toBe(true);
    });

    test("stop at a limit, so a runaway script cannot fill the table", async () => {
      while ((await list()).length < MAX_TOKENS_PER_PROFILE) await mint("Filler");
      expect((await ask("/invidious/tokens", { method: "POST", body: JSON.stringify({ label: "One more" }) })).status).toBe(409);
    });
  });
}
