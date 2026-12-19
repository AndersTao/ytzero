import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { runIsolatedTestFile } from "../tests/isolatedTestFile";

const ISOLATION_FLAG = "YTZERO_AVAILABILITY_TITLE_SYNC_TEST_ISOLATED";
if (process.env[ISOLATION_FLAG] !== "1") {
  test("availability title sync suite runs in an isolated application runtime", async () => {
    await runIsolatedTestFile("src/videoAvailabilityTitleSync.test.ts", ISOLATION_FLAG);
  });
} else {
  const root = mkdtempSync(resolve(tmpdir(), "ytzero-availability-title-"));
  process.env.DB_PATH = resolve(root, "db.sqlite");
  const { db } = await import("./db");
  const { syncChannelVideoAvailability } = await import("./videoAvailabilitySync");
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  for (const id of ["UC1", "UC2", "UC3"]) db.prepare("INSERT INTO channels(channel_id,title,url) VALUES(?,'Chaine','')").run(id);
  const answer = (title: string) => async () => ({ check: "available" as const, title });
  const row = (id: string) => db.prepare("SELECT title, uploader_title, title_original FROM videos WHERE video_id=?").get(id) as any;

  describe("a title pass over rows written by the current ingest", () => {
    test("keeps the translated title when only uploader_title knows the original", async () => {
      db.prepare("INSERT INTO videos(video_id,channel_id,title,uploader_title,title_original) VALUES('v1','UC1','Culture de champignons shiitakés','椎茸の生産から',NULL)").run();
      const result = await syncChannelVideoAvailability("UC1", new Set(), { force: true, check: answer("椎茸の生産から") });
      expect(result.retitled).toBe(0);
      expect(row("v1").title).toBe("Culture de champignons shiitakés");
    });

    test("a real rename writes both columns, so later rows keep the comparison", async () => {
      db.prepare("INSERT INTO videos(video_id,channel_id,title,uploader_title,title_original) VALUES('v2','UC2','Culture','椎茸','椎茸')").run();
      const result = await syncChannelVideoAvailability("UC2", new Set(), { force: true, check: answer("椎茸（改訂版）") });
      expect(result.retitled).toBe(1);
      expect(row("v2")).toEqual({ title: "椎茸（改訂版）", uploader_title: "椎茸（改訂版）", title_original: "椎茸（改訂版）" });
    });

    test("a row that has neither column yet gets both written", async () => {
      db.prepare("INSERT INTO videos(video_id,channel_id,title) VALUES('v3','UC3','Old')").run();
      await syncChannelVideoAvailability("UC3", new Set(), { force: true, check: answer("New") });
      expect(row("v3")).toEqual({ title: "New", uploader_title: "New", title_original: "New" });
    });
  });
}
