import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { SCHEDULED_START_PENDING } from "./videoLookupNotes";
import { videoInfoFromPlayerResponse } from "./youtube";
import { scheduledStartFrom } from "./youtubeVideoAvailability";

describe("a premiere that has not gone out yet", () => {
  // As the watch page answered for a premiere, a day and a half before it
  // started: no length, not playable, and a start time on the slate.
  // The start is a day and a half from now: a fixed date stops being upcoming once it has passed.
  const startsAt = Math.floor(Date.now() / 1000) + 32 * 60 * 60;
  const startsAtText = new Date(startsAt * 1000).toISOString().slice(0, 19).replace("T", " ");
  const premiere = {
    videoDetails: { videoId: "T7otq1M6b-s", title: "Nintendo and the Minnesota State Lottery", channelId: "UC1", author: "Someone", shortDescription: "", lengthSeconds: "0", isUpcoming: true, isLiveContent: false },
    playabilityStatus: {
      status: "LIVE_STREAM_OFFLINE",
      reason: "Premieres in 32 hours",
      liveStreamability: { liveStreamabilityRenderer: { offlineSlate: { liveStreamOfflineSlateRenderer: { scheduledStartTime: String(startsAt) } } } },
    },
  };

  test("is upcoming, with when it starts", () => {
    const info = videoInfoFromPlayerResponse("T7otq1M6b-s", premiere);
    expect(info.liveStatus).toBe("upcoming");
    expect(info.scheduledStart).toBe(startsAtText);
    expect(info.duration).toBe(null);
  });

  test("an ordinary upload has no start time", () => {
    const info = videoInfoFromPlayerResponse("abc", {
      videoDetails: { videoId: "abc", title: "A video", channelId: "UC1", author: "Someone", shortDescription: "", lengthSeconds: "600" },
      playabilityStatus: { status: "OK" },
    });
    expect(info.liveStatus).toBe("none");
    expect(info.scheduledStart).toBe(null);
  });

  test("a start time YouTube did not give is no start time", () => {
    expect(scheduledStartFrom(undefined)).toBe(null);
    expect(scheduledStartFrom("0")).toBe(null);
    expect(scheduledStartFrom("not a time")).toBe(null);
  });
});

describe("the live-status refresh and a premiere", () => {
  // The same statement the refresh runs for a channel whose live listings
  // name nothing: a premiere is not a live stream and is never listed there.
  const demote = (db: Database) => db.query(
    `UPDATE videos SET live_status = CASE live_status WHEN 'live' THEN 'was_live' ELSE 'none' END
     WHERE channel_id = 'channel' AND live_status IN ('live', 'upcoming') AND NOT ${SCHEDULED_START_PENDING}`,
  ).run();
  const library = () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE videos (video_id TEXT PRIMARY KEY, channel_id TEXT, live_status TEXT, scheduled_start_at TEXT)`);
    db.exec(`INSERT INTO videos VALUES
      ('premiere', 'channel', 'upcoming', datetime('now', '+1 day')),
      ('started', 'channel', 'upcoming', datetime('now', '-1 hour')),
      ('stream', 'channel', 'upcoming', NULL)`);
    return db;
  };
  const status = (db: Database, id: string) => (db.query("SELECT live_status FROM videos WHERE video_id = ?").get(id) as { live_status: string }).live_status;

  test("keeps a premiere upcoming until it starts", () => {
    const db = library();
    demote(db);
    expect(status(db, "premiere")).toBe("upcoming");
  });

  test("lets it go once its time has passed, so it is looked up again for its length", () => {
    const db = library();
    demote(db);
    expect(status(db, "started")).toBe("none");
  });

  test("an upcoming stream with no start time on record is ended as before", () => {
    const db = library();
    demote(db);
    expect(status(db, "stream")).toBe("none");
  });
});
