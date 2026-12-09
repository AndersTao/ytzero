import { strict as assert } from "node:assert";
import { writeSync } from "node:fs";

const { database } = await import("../src/database");
const { availabilityCandidates } = await import("../src/videoAvailabilitySync");
const { fetchChannelHistory } = await import("../src/channelHistory");

// --- Availability: how long a check is good for depends on the video's age. ---
await database.prepare("INSERT INTO channels(channel_id,title) VALUES('UCages','Ages')").run();
const video = (id: string, publishedAgo: string, checkedAgo: string | null) => database.prepare(`
  INSERT INTO videos(video_id,channel_id,title,published_at,availability_checked_at)
  VALUES(?, 'UCages', ?, datetime('now', ?), ${checkedAgo ? "datetime('now', ?)" : "NULL"})
`).run(...[id, id, publishedAgo, ...(checkedAgo ? [checkedAgo] : [])]);
await video("week_due", "-2 days", "-30 hours");
await video("week_fresh", "-2 days", "-6 hours");
await video("month_due", "-20 days", "-8 days");
await video("month_fresh", "-20 days", "-3 days");
await video("year_due", "-200 days", "-31 days");
await video("year_fresh", "-200 days", "-10 days");
await video("old_due", "-1100 days", "-91 days");
await video("old_fresh", "-1100 days", "-40 days");
await video("old_never", "-1200 days", null);

const due = await availabilityCandidates("UCages", new Set());
assert.deepEqual(due.map((row) => row.video_id), ["week_due", "month_due", "year_due", "old_due", "old_never"]);
// Seen on the channel page: never asked about.
assert.deepEqual((await availabilityCandidates("UCages", new Set(["week_due"]))).map((row) => row.video_id), ["month_due", "year_due", "old_due", "old_never"]);
// A forced pass (the full sync) still asks about anything it did not see.
assert.equal((await availabilityCandidates("UCages", new Set(), { force: true })).length, 9);

// --- Channel history: walked back only as far as is new. ---
const published = new Map<string, string>();
const renderer = (videoId: string) => ({ videoRenderer: {
  videoId, title: { simpleText: videoId }, lengthText: { simpleText: "1:00" },
  ...(published.has(videoId) ? { publishedTimeText: { simpleText: published.get(videoId) } } : {}),
} });
const ids = (prefix: string, from: number, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${String(from + i).padStart(8, "0")}`);
const firstPage = ids("v", 0, 100);
const pages = [ids("v", 100, 30), ids("v", 130, 30), ids("v", 160, 30)];
const html = (tab: string) => `ytInitialData = ${JSON.stringify({
  contents: tab === "videos" ? firstPage.map(renderer) : [],
  continuationItemRenderer: tab === "videos" ? { continuationEndpoint: { continuationCommand: { token: "page-0" } } } : undefined,
})}; "INNERTUBE_API_KEY":"key","INNERTUBE_CONTEXT_CLIENT_VERSION":"1.0"`;
let browseRequests = 0;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (!url.includes("/youtubei/v1/browse")) return new Response(html(url.endsWith("/streams") ? "streams" : "videos"));
  browseRequests++;
  const page = Number(JSON.parse(String(init?.body)).continuation.slice("page-".length));
  const items: unknown[] = pages[page].map(renderer);
  if (page + 1 < pages.length) items.push({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: `page-${page + 1}` } } } });
  return new Response(JSON.stringify({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: items } }] }));
}) as typeof fetch;

await database.prepare("INSERT INTO channels(channel_id,title) VALUES('UChistory','History')").run();
const insertKnown = database.prepare("INSERT INTO videos(video_id,channel_id,title) VALUES(?, 'UChistory', ?)");
for (const id of [...firstPage, ...pages.flat()]) await insertKnown.run(id, id);

// The first page already known in full ends the walk.
browseRequests = 0;
let history = await fetchChannelHistory("UChistory");
assert.equal(history.videos.length, 130);
assert.equal(browseRequests, 1);

// An old upload the library lacks does not hold up the walk, and is not
// brought back.
await database.prepare("DELETE FROM videos WHERE video_id = ?").run(pages[0][5]);
published.set(pages[0][5], "3 years ago");
browseRequests = 0;
history = await fetchChannelHistory("UChistory");
assert.equal(history.videos.length, 129);
assert.ok(!history.videos.some((v) => v.videoId === pages[0][5]));
assert.equal(browseRequests, 1);

// Something recent on a continuation page: the walk goes on past it, and
// stops at the next page it knows in full.
published.set(pages[0][5], "2 days ago");
browseRequests = 0;
history = await fetchChannelHistory("UChistory");
assert.equal(history.videos.length, 160);
assert.equal(browseRequests, 2);

// A channel new to the library: its old uploads stay out, and the walk stops
// once it has seen the floor.
await database.prepare("DELETE FROM videos WHERE channel_id = 'UChistory'").run();
published.set(firstPage[0], "1 day ago");
browseRequests = 0;
history = await fetchChannelHistory("UChistory");
assert.deepEqual(history.videos.map((v) => v.videoId).sort(), [firstPage[0], pages[0][5]].sort());
assert.equal(browseRequests, 2);
await insertKnown.run(pages[0][0], pages[0][0]);

// --- A channel's playlists add only what is new; a followed playlist adds all. ---
const { videosWorthImporting } = await import("../src/channelPlaylistImport");
const now = Date.now();
const dates = new Map([["fresh_new", new Date(now - 3 * 86_400_000).toISOString()], ["stale_new", new Date(now - 400 * 86_400_000).toISOString()]]);
const playlist = [{ videoId: pages[0][0] }, { videoId: "fresh_new" }, { videoId: "stale_new" }, { videoId: "undated_new" }];
const kept = await videosWorthImporting(playlist, (id) => dates.get(id), true, now);
assert.deepEqual(kept.map((v) => v.videoId), [pages[0][0], "fresh_new"]);
assert.equal((await videosWorthImporting(playlist, (id) => dates.get(id), false, now)).length, 4);

writeSync(1, "RESULT background calls verified\n");
process.exit(0);
