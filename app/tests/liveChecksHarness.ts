import { strict as assert } from "node:assert";
import { writeSync } from "node:fs";

const { database } = await import("../src/database");
const { channelIsLiveChecked, LIVE_CHECKED_CHANNEL, settleUncheckedStreams } = await import("../src/liveChecks");
const { videoInfoFromPlayerResponse } = await import("../src/youtube");

// Two followed channels: one with live checks on, one left as it comes (off).
await database.prepare("INSERT INTO channels(channel_id,title) VALUES('UCchecked','Checked'),('UCquiet','Quiet')").run();
await database.prepare("INSERT INTO user_channels(user_id,channel_id,followed,live_checks) VALUES(1,'UCchecked',1,1),(1,'UCquiet',1,0)").run();
assert.equal((await database.prepare("SELECT live_checks FROM user_channels WHERE channel_id = 'UCquiet'").get<{ live_checks: number }>())!.live_checks, 0);
await database.prepare(`INSERT INTO videos(video_id,channel_id,title,live_status,scheduled_start_at) VALUES
  ('checkedlive','UCchecked','On now','live',NULL),
  ('quietended1','UCquiet','Was on, has ended','live',NULL),
  ('quietlater1','UCquiet','Starts tomorrow','upcoming',datetime('now','+1 day'))`).run();

// Only the channel with live checks on is asked by the live pass.
const asked = await database.prepare(`SELECT c.channel_id FROM channels c WHERE ${LIVE_CHECKED_CHANNEL} ORDER BY c.channel_id`).all<{ channel_id: string }>();
assert.deepEqual(asked.map((row) => row.channel_id), ["UCchecked"]);
assert.equal(await channelIsLiveChecked("UCchecked"), true);
assert.equal(await channelIsLiveChecked("UCquiet"), false);

// The settle pass looks up only the quiet channel's stream that should have
// started, and stores it as the recording its watch page now says it is.
const looked: string[] = [];
const result = await settleUncheckedStreams(async (videoId) => {
  looked.push(videoId);
  return videoInfoFromPlayerResponse(videoId, {
    videoDetails: { videoId, title: "Was on, has ended", channelId: "UCquiet", author: "Quiet", shortDescription: "", lengthSeconds: "3600", isLiveContent: true },
    playabilityStatus: { status: "OK" },
  });
});
assert.deepEqual(looked, ["quietended1"]);
assert.deepEqual(result, { checked: 1, changed: 1 });
const status = async (videoId: string) => (await database.prepare("SELECT live_status FROM videos WHERE video_id = ?").get<{ live_status: string }>(videoId))!.live_status;
assert.equal(await status("quietended1"), "was_live");
assert.equal(await status("quietlater1"), "upcoming");
assert.equal(await status("checkedlive"), "live");

// Nothing left to settle: no requests at all.
looked.length = 0;
assert.deepEqual(await settleUncheckedStreams(async () => { throw new Error("should not be asked"); }), { checked: 0, changed: 0 });

writeSync(1, "RESULT live checks per channel verified\n");
process.exit(0);
