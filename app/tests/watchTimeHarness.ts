const { api } = await import("../src/routes");
const { db } = await import("../src/db");

db.prepare("INSERT INTO channels(channel_id,title,url) VALUES('UCwatchtime','Watched channel','https://youtube.com/channel/UCwatchtime')").run();
const ids = ["watchLg0001", "watchPause1", "watchWeb001", "watchShort1", "watchAway01", "watchOffl01", "watchSeek01"];
for (const id of ids) {
  db.prepare("INSERT INTO videos(video_id,channel_id,title,description,thumbnail) VALUES(?,'UCwatchtime','Watched','','thumb.jpg')").run(id);
}

// The clock is moved rather than waited for.
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const pass = (seconds: number) => { ahead += seconds * 1000; };

const request = (path: string, method: string, body: unknown = {}) => api.request(`http://localhost${path}`, {
  method,
  headers: { Cookie: "ytzero_profile=1", "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const open = (id: string) => request(`/videos/${id}/watch`, "POST");
const save = (id: string, position: number) => request(`/videos/${id}/progress`, "PUT", { position, duration: 600 });
const seconds = (id: string) => Math.round((db.prepare("SELECT COALESCE(SUM(seconds),0) AS s FROM watch_time_log WHERE user_id=1 AND video_id=?").get(id) as { s: number }).s);

// A television or phone app: a position each time it has moved 15 s, looked at once a second.
await open("watchLg0001");
for (let report = 1; report <= 10; report++) { pass(15.4); await save("watchLg0001", report * 15.4); }

// Paused for forty seconds between two reports.
pass(600);
await open("watchPause1");
pass(15.2); await save("watchPause1", 15);
pass(55); await save("watchPause1", 30);

// The web player: every five seconds.
pass(600);
await open("watchWeb001");
for (let position = 5; position <= 60; position += 5) { pass(5); await save("watchWeb001", position); }

// A Short played out: one report, then the end.
pass(600);
await open("watchShort1");
pass(15.3); await save("watchShort1", 15);
pass(14); await request("/videos/watchShort1/complete", "POST");

// Left on a paused screen for an hour.
pass(600);
await open("watchAway01");
pass(3600); await save("watchAway01", 15);

// Jumped far ahead: the time that passed counts, not the distance.
pass(600);
await open("watchSeek01");
pass(16); await save("watchSeek01", 500);

// Watched on a plane, across an hour, and handed over later.
const started = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - 2 * 3_600_000 + 50 * 60_000);
const offline = await request("/videos/watchOffl01/offline-plays", "POST", { plays: [{ started_at: started.toISOString(), seconds: 1200 }] });
const offlineHours = (db.prepare("SELECT COUNT(*) AS n FROM watch_time_log WHERE video_id='watchOffl01'").get() as { n: number }).n;
const visit = db.prepare("SELECT watched_at FROM history WHERE video_id='watchOffl01'").get() as { watched_at: string };
const refused = [];
for (const plays of [[], [{ started_at: "never", seconds: 5 }], [{ started_at: started.toISOString(), seconds: -1 }],
  [{ started_at: new Date(Date.now() + 3_600_000).toISOString(), seconds: 5 }], "x"]) {
  refused.push((await request("/videos/watchOffl01/offline-plays", "POST", { plays })).status);
}
const unknown = (await request("/videos/nosuchvid01/offline-plays", "POST", { plays: [{ started_at: started.toISOString(), seconds: 5 }] })).status;

console.log("RESULT " + JSON.stringify({
  app: seconds("watchLg0001"), paused: seconds("watchPause1"), web: seconds("watchWeb001"), short: seconds("watchShort1"),
  away: seconds("watchAway01"), seek: seconds("watchSeek01"), offlineStatus: offline.status, offline: seconds("watchOffl01"),
  offlineHours, visitMatches: visit.watched_at === started.toISOString().slice(0, 19).replace("T", " "), refused, unknown,
}));
process.exit(0);
