import { strict as assert } from "node:assert";
import { writeSync } from "node:fs";

const { database } = await import("../src/database");
const { addAnnouncedVideos } = await import("../src/announcedVideos");
const { videoInfoFromPlayerResponse } = await import("../src/youtube");

await database.prepare("INSERT INTO channels(channel_id,title) VALUES('UCkitchen','Kitchen')").run();
await database.prepare("INSERT INTO videos(video_id,channel_id,title) VALUES('feedlisted1','UCkitchen','Listed by the feed')").run();

const watchPage = (videoId: string, playabilityStatus: object) => videoInfoFromPlayerResponse(videoId, {
  videoDetails: { videoId, title: "A test", channelId: "UCkitchen", author: "Kitchen", shortDescription: "", lengthSeconds: "823" },
  playabilityStatus,
});
// As the watch page answers for a members-first upload.
const membersFirst = {
  status: "UNPLAYABLE",
  reason: "Join this channel to get access to members-only content like this video, and other exclusive perks.",
  errorScreen: { playerLegacyDesktopYpcOfferRenderer: {} },
};
const answers: Record<string, ReturnType<typeof watchPage>> = {
  members0001: watchPage("members0001", membersFirst),
  feedlisted1: watchPage("feedlisted1", membersFirst),
  ordinary001: watchPage("ordinary001", { status: "OK" }),
};
const added = await addAnnouncedVideos("UCkitchen", Object.keys(answers), {
  fetchInfo: async (videoId) => answers[videoId]!,
  classifyShort: async () => false,
});
assert.deepEqual([...added].sort(), ["members0001", "ordinary001"]);

const row = async (videoId: string) => (await database.prepare("SELECT members_only, members_only_seen_at, duration FROM videos WHERE video_id = ?")
  .get<{ members_only: number; members_only_seen_at: string | null; duration: string }>(videoId))!;
// A new members-first upload is marked, with a lookup behind it, so it is asked about again later.
const pushed = await row("members0001");
assert.equal(pushed.members_only, 1);
assert.ok(pushed.members_only_seen_at);
assert.equal(pushed.duration, "13:43");
// So is one the feed had listed already.
const listed = await row("feedlisted1");
assert.equal(listed.members_only, 1);
assert.ok(listed.members_only_seen_at);
// An ordinary upload is not.
const ordinary = await row("ordinary001");
assert.equal(ordinary.members_only, 0);
assert.equal(ordinary.members_only_seen_at, null);

// YouTube also pushes edits to old uploads: one the library lacks stays out.
const oldUpload = { ...watchPage("oldupload01", { status: "OK" }), publishedAt: "2019-05-01T10:00:00+00:00" };
const oldStream = { ...watchPage("oldstream01", { status: "OK" }), publishedAt: "2019-05-01T10:00:00+00:00", liveStatus: "upcoming" as const };
const pushedOld = await addAnnouncedVideos("UCkitchen", ["oldupload01", "oldstream01"], {
  fetchInfo: async (videoId) => (videoId === "oldupload01" ? oldUpload : oldStream),
  classifyShort: async () => false,
});
assert.deepEqual(pushedOld, ["oldstream01"]);
assert.equal(await database.prepare("SELECT 1 FROM videos WHERE video_id = 'oldupload01'").get(), null);

writeSync(1, "RESULT pushed members-first uploads marked\n");
process.exit(0);
