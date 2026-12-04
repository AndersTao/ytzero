import { strict as assert } from "node:assert";
import { writeSync } from "node:fs";

const { database } = await import("../src/database");
const { lookUpVideoNoting } = await import("../src/videoLookupNotes");
const { RSS_VIDEO_UPSERT_SQL } = await import("../src/videoUpserts");
const { videoInfoFromPlayerResponse } = await import("../src/youtube");

const firstOut = "2026-12-03T10:56:11+00:00";
await database.prepare("INSERT INTO channels(channel_id,title) VALUES('UCkitchen','Kitchen')").run();
// A members-first upload a lookup has marked, and an ordinary one beside it.
await database.prepare(`INSERT INTO videos(video_id,channel_id,title,published_at,duration,members_only,members_only_seen_at)
  VALUES('members0001','UCkitchen','Members first',?,'13:43',1,datetime('now','-7 hours')),
        ('ordinary001','UCkitchen','Ordinary',?,'10:00',0,NULL)`).run(firstOut, firstOut);

const openWatchPage = (videoId: string) => videoInfoFromPlayerResponse(videoId, {
  videoDetails: { videoId, title: "A test", channelId: "UCkitchen", author: "Kitchen", shortDescription: "", lengthSeconds: "823" },
  microformat: { playerMicroformatRenderer: { publishDate: firstOut, uploadDate: firstOut } },
  playabilityStatus: { status: "OK" },
});
const row = async (videoId: string) => (await database.prepare("SELECT members_only, members_only_seen_at, published_at, public_at FROM videos WHERE video_id = ?")
  .get<{ members_only: number; members_only_seen_at: string | null; published_at: string; public_at: string | null }>(videoId))!;

// The recheck finds it open: let go, and dated from now.
const before = Date.now();
await lookUpVideoNoting("members0001", {}, true, "none", async (videoId) => openWatchPage(videoId));
const opened = await row("members0001");
assert.equal(opened.members_only, 0);
assert.equal(opened.members_only_seen_at, null);
assert.ok(opened.public_at);
assert.equal(opened.published_at, opened.public_at);
assert.ok(Date.parse(opened.published_at) >= before - 1000, `dated from the opening: ${opened.published_at}`);

// The channel feed still says the first date; the opening date stays.
const rss = database.prepare(RSS_VIDEO_UPSERT_SQL);
await rss.run("members0001", "UCkitchen", "Members first", "Members first", "", "t.jpg", firstOut, null, null);
assert.equal((await row("members0001")).published_at, opened.public_at);

// An ordinary video still takes the feed's date.
const corrected = "2026-12-03T11:00:00+00:00";
await rss.run("ordinary001", "UCkitchen", "Ordinary", "Ordinary", "", "t.jpg", corrected, null, null);
assert.equal((await row("ordinary001")).published_at, corrected);
assert.equal((await row("ordinary001")).public_at, null);

writeSync(1, "RESULT members-first video dated from its opening\n");
process.exit(0);
