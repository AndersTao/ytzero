import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "ytzero-invidious-cache-"));
process.env.YTZERO_INVIDIOUS_CACHE_DIR = root;
process.env.YTZERO_INVIDIOUS_MAX_FETCHES = "3";

const { BEST_HEIGHT, OFFERED_HEIGHTS, cacheableVideoId, cachedEntry, cachedMedia, mimeFor, offeredHeight, offeredKind, partialFileResponse, fetchSlotFree, growingFileResponse, promisedTotal, pruneCache, wantedRange } = await import("./cache");
const { alreadyPlayable } = await import("../compat/invidious/videoDetail");
const { MAX_ANSWER_BYTES, localFileResponse } = await import("./file");

// Each test owns the directory: the order they run in is not fixed, and one
// leaving files behind decided what the next one measured.
beforeEach(() => {
  for (const name of readdirSync(root)) rmSync(join(root, name), { force: true });
});

function file(name: string, bytes: number, usedAt: number) {
  const path = join(root, name);
  writeFileSync(path, new Uint8Array(bytes));
  utimesSync(path, new Date(usedAt), new Date(usedAt));
  return path;
}

describe("the cache a player is served from", () => {
  /* The id becomes a filename, and a filename is a way out of a directory. */
  test("refuses a name that could escape the directory", () => {
    expect(cacheableVideoId("dQw4w9WgXcQ")).toBe(true);
    expect(cacheableVideoId("../../etc/passwd")).toBe(false);
    expect(cacheableVideoId("a/b")).toBe(false);
    expect(cacheableVideoId("")).toBe(false);
    expect(cacheableVideoId("x".repeat(64))).toBe(false);
  });

  test("says nothing is kept when nothing is", () => {
    expect(cachedMedia("absent00001")).toBeNull();
  });

  test("evicts the least recently served until it is back under the cap", () => {
    const old = file("oldest00001.mp4", 400, Date.now() - 60_000);
    const middle = file("middle00001.mp4", 400, Date.now() - 30_000);
    const recent = file("recent00001.mp4", 400, Date.now());

    pruneCache(900);

    const left = readdirSync(root).filter((name) => name.endsWith(".mp4")).sort();
    expect(left).toEqual(["middle00001.mp4", "recent00001.mp4"]);
    expect(old).toContain("oldest");
    expect(middle).toContain("middle");
    expect(recent).toContain("recent");
  });

  test("keeps the one just fetched even when it is the biggest", () => {
    file("small000001.mp4", 100, Date.now() - 60_000);
    const fresh = file("fresh000001.mp4", 900, Date.now());

    pruneCache(200, fresh);

    expect(readdirSync(root)).toContain("fresh000001.mp4");
  });

  test("leaves a cache that fits alone", () => {
    file("kept0000001.mp4", 100, Date.now());
    pruneCache(1_000);
    expect(readdirSync(root)).toHaveLength(1);
  });
});

describe("a range asked for while the file is still arriving", () => {
  const total = 10_000;

  test("is the front of the file when a player asks for everything", () => {
    // A player that sends `bytes=0-` wants the file; answering it in full
    // would mean holding a film in memory to put a length on it.
    expect(wantedRange("bytes=0-", total)).toEqual({ start: 0, end: 9_999 });
  });

  test("is bounded by what was asked for", () => {
    expect(wantedRange("bytes=100-199", total)).toEqual({ start: 100, end: 199 });
  });

  test("never runs past the end of the finished file", () => {
    expect(wantedRange("bytes=9990-99999", total)).toEqual({ start: 9_990, end: 9_999 });
  });

  test("is the whole front when no range was asked for at all", () => {
    expect(wantedRange(undefined, total)).toEqual({ start: 0, end: 9_999 });
  });

  /* Past the end is not a range to wait for; it is a request to refuse. */
  test("is nothing when it starts past the end", () => {
    expect(wantedRange("bytes=10000-", total)).toBeNull();
    expect(wantedRange("bytes=99999-", total)).toBeNull();
  });

  test("is capped so one answer cannot be a whole film", () => {
    const huge = 200 * 1024 * 1024;
    const asked = wantedRange("bytes=0-", huge)!;
    expect(asked.end - asked.start + 1).toBe(8 * 1024 * 1024);
  });
});

describe("answering while the file is still arriving", () => {
  /*
   * A player opens with `bytes=0-`, meaning the whole file. Waiting for all of
   * it is the whole point of serving early thrown away — measured on a live
   * instance, the first bytes went out at the same instant the download
   * finished, twenty-four seconds after it began.
   */
  test("sends what has arrived instead of waiting for what was asked", async () => {
    const path = join(root, "growing.partial");
    writeFileSync(path, new Uint8Array(300 * 1024));
    const entry = { path, total: Promise.resolve(4_000_000), done: new Promise<string | null>(() => {}) };

    const answered = await Promise.race([
      partialFileResponse(entry, "bytes=0-"),
      Bun.sleep(1_000).then(() => "waited" as const),
    ]);

    expect(answered).not.toBe("waited");
    const response = answered as Response;
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 0-${300 * 1024 - 1}/4000000`);
  });

  test("refuses a range that starts past the end", async () => {
    const path = join(root, "short.partial");
    writeFileSync(path, new Uint8Array(1_000));
    const entry = { path, total: Promise.resolve(1_000), done: Promise.resolve(path) };
    const response = await partialFileResponse(entry, "bytes=5000-");
    expect(response?.status).toBe(416);
  });

  /*
   * A range answer must name the total, so a file whose size yt-dlp would not
   * say cannot be served while it grows. It is served once it is whole — which
   * is slower, and is the difference between a separate track that plays and
   * one that fails.
   */
  test("waits for the whole file when the size was never announced", async () => {
    const path = join(root, "sizeless.partial");
    writeFileSync(path, new Uint8Array(1_000));
    const entry = { path, total: Promise.resolve(null), done: Promise.resolve(path) };
    const response = await partialFileResponse(entry, "bytes=0-99", undefined, "audio");
    expect(response?.status).toBe(206);
    expect(response?.headers.get("content-type")).toBe("audio/mp4");
  });

  test("says nothing when a sizeless fetch failed outright", async () => {
    const entry = { path: join(root, "gone.partial"), total: Promise.resolve(null), done: Promise.resolve(null) };
    expect(await partialFileResponse(entry, "bytes=0-")).toBeNull();
  });
});

describe("a video that can already be played", () => {
  /*
   * A copy on disk is the whole point of keeping it. Warming past one meant
   * every opened video paid an extraction and then downloaded a file that was
   * already there — on an address being watched for robots.
   */
  test("is one that was downloaded", () => {
    const path = join(root, "kept.mp4");
    writeFileSync(path, new Uint8Array(10));
    expect(alreadyPlayable(null, { status: "done", path })).toBe(true);
  });

  test("is one already in the cache", () => {
    expect(alreadyPlayable("/somewhere/x.mp4", null)).toBe(true);
  });

  test("is not one whose download never finished", () => {
    const path = join(root, "queued.mp4");
    writeFileSync(path, new Uint8Array(10));
    expect(alreadyPlayable(null, { status: "queued", path })).toBe(false);
  });

  /* A row saying "done" for a file somebody deleted is not a video. */
  test("is not one whose file has gone", () => {
    expect(alreadyPlayable(null, { status: "done", path: join(root, "vanished.mp4") })).toBe(false);
  });

  test("is not one nothing is known about", () => {
    expect(alreadyPlayable(null, null)).toBe(false);
  });
});

describe("the qualities offered to a client", () => {
  /*
   * A client's downloader keeps only the streams that declare a resolution.
   * Without a height there is nothing to declare, the list it filters comes
   * out empty, and asking to download the video fails before any request
   * reaches this server.
   */
  test("are a real list, best first", () => {
    expect(OFFERED_HEIGHTS).toEqual([720, 360]);
    expect(BEST_HEIGHT).toBe(720);
  });

  test("are the only ones a link can name", () => {
    expect(offeredHeight("360")).toBe(360);
    expect(offeredHeight("720")).toBe(720);
  });

  test("include the ones that exist only as separate tracks", () => {
    expect(offeredHeight("1080")).toBe(1080);
  });

  /* A height nobody offered is not an error to answer with, it is the best one. */
  test("stand in for anything else asked for", () => {
    expect(offeredHeight("4320")).toBe(720);
    expect(offeredHeight("nonsense")).toBe(720);
    expect(offeredHeight(undefined)).toBe(720);
    expect(offeredHeight("../../etc")).toBe(720);
  });

  test("keep one quality's file apart from another's", () => {
    writeFileSync(join(root, "abc12345678.muxed720.h720.mp4"), new Uint8Array(4));
    expect(cachedMedia("abc12345678", "muxed", 720)).toContain("720");
    expect(cachedMedia("abc12345678", "muxed", 360)).toBeNull();
  });

  /* A separate track is a different file from the one that carries both. */
  test("keep a separate track apart from the muxed file", () => {
    writeFileSync(join(root, "def12345678.muxed720.h720.mp4"), new Uint8Array(4));
    expect(cachedMedia("def12345678", "video", 1080)).toBeNull();
    expect(cachedMedia("def12345678", "audio")).toBeNull();
  });

  test("keep one audio file for the video, whatever height was asked", () => {
    writeFileSync(join(root, "ghi12345678.audio.h0.mp4"), new Uint8Array(4));
    expect(cachedMedia("ghi12345678", "audio", 1080)).toBe(cachedMedia("ghi12345678", "audio", 360)!);
  });

  /*
   * What was asked for and what YouTube had are not the same thing, and the
   * difference is what a document must not misreport. It is kept in the name,
   * so it needs no table, survives restarts, and is evicted with the file.
   */
  test("remember what a quality really turned out to be", () => {
    writeFileSync(join(root, "jkl12345678.muxed360.h720.mp4"), new Uint8Array(4));
    expect(cachedEntry("jkl12345678", "muxed", 360)?.height).toBe(720);
  });

  test("say nothing about a height nobody has fetched", () => {
    expect(cachedEntry("mno12345678", "muxed", 720)).toBeNull();
  });

  test("name only the kinds a link may ask for", () => {
    expect(offeredKind("video")).toBe("video");
    expect(offeredKind("audio")).toBe("audio");
    expect(offeredKind("../etc")).toBe("muxed");
    expect(offeredKind(undefined)).toBe("muxed");
  });

  test("say what each kind is, so a player knows what it reads", () => {
    expect(mimeFor("audio", "/x/a.mp4")).toBe("audio/mp4");
    expect(mimeFor("video", "/x/v.mp4")).toBe("video/mp4");
    expect(mimeFor("muxed", "/x/m.webm")).toBe("video/webm");
  });
});

describe("streaming a file that is still being written", () => {
  /*
   * A downloader asks with no range and waits for one body. Holding the
   * response until the fetch finishes sends nothing for a minute or more, and
   * a connection that has gone that long without a byte is abandoned — which
   * leaves no trace on the server and shows as a failed download on the phone.
   */
  test("answers at once, before the file is complete", async () => {
    const path = join(root, "streaming.partial");
    writeFileSync(path, new Uint8Array(500));
    let finish: (value: string) => void = () => {};
    const entry = {
      path,
      total: Promise.resolve(1_500),
      done: new Promise<string | null>((resolve) => { finish = resolve as (value: string) => void; }),
    };

    const answered = await Promise.race([
      growingFileResponse(entry, "video"),
      Bun.sleep(1_000).then(() => "waited" as const),
    ]);
    expect(answered).not.toBe("waited");
    const response = answered as Response;

    // Bun answers a stream chunked, so the size travels in the header the
    // client reads when Content-Length is missing.
    expect(response.headers.get("x-expected-content-length")).toBe("1500");
    expect(response.headers.get("content-type")).toBe("video/mp4");

    // The rest arrives as it is written, and the body ends when the fetch does.
    setTimeout(() => {
      writeFileSync(path, new Uint8Array(1_500));
      finish(path);
    }, 60);
    expect((await response.arrayBuffer()).byteLength).toBe(1_500);
  });

  test("carries no expected length when nobody announced one", async () => {
    const path = join(root, "sizeless-stream.partial");
    writeFileSync(path, new Uint8Array(10));
    const entry = { path, total: Promise.resolve(null), done: Promise.resolve(path) };
    const response = await growingFileResponse(entry, "audio");
    expect(response.headers.get("x-expected-content-length")).toBeNull();
    expect(response.headers.get("content-type")).toBe("audio/mp4");
    expect((await response.arrayBuffer()).byteLength).toBe(10);
  });
});

describe("how many videos are fetched at once", () => {
  /*
   * These routes answer before the session middleware, so the caller asking
   * for a video is unknown by design. What bounds the processes is this.
   */
  test("stops at the limit the instance was given", () => {
    expect(fetchSlotFree(0)).toBe(true);
    expect(fetchSlotFree(2)).toBe(true);
    expect(fetchSlotFree(3)).toBe(false);
    expect(fetchSlotFree(30)).toBe(false);
  });

  test("takes the limit it is handed over the configured one", () => {
    expect(fetchSlotFree(3, 6)).toBe(true);
    expect(fetchSlotFree(6, 6)).toBe(false);
  });
});

describe("the length a player is promised", () => {
  /*
   * The bug this exists to prevent: yt-dlp rewrites the m4a container after
   * the download, in place, on the file being served. A player that read the
   * front before the rewrite and the rest after it stops mid-video with no
   * error at either end — and plays perfectly on the second attempt, when the
   * file is finished and still.
   */
  test("is nothing for a track that will be rewritten", () => {
    expect(promisedTotal("audio", 13_371_734)).toBeNull();
  });

  test("is what was announced for the files that are left alone", () => {
    expect(promisedTotal("muxed", 50_986_833)).toBe(50_986_833);
    expect(promisedTotal("video", 96_166_042)).toBe(96_166_042);
    expect(promisedTotal("video", null)).toBeNull();
  });
});

describe("a whole file asked for with no range", () => {
  test("is the finished file when nothing was promised, not the growing one", async () => {
    const path = join(root, "rewritten.m4a");
    writeFileSync(path, new Uint8Array(2_048));
    const entry = { path, total: Promise.resolve(null), done: Promise.resolve(path) };
    const response = await growingFileResponse(entry, "audio");
    expect(response.status).toBe(200);
    // The length of the file that exists, which is the point of waiting for it.
    expect(response.headers.get("content-length")).toBe("2048");
    expect(response.headers.get("content-type")).toBe("audio/mp4");
  });

  test("says so when the fetch it was waiting for failed", async () => {
    const entry = { path: join(root, "never.m4a"), total: Promise.resolve(null), done: Promise.resolve(null) };
    expect((await growingFileResponse(entry, "audio")).status).toBe(502);
  });
});

describe("a kept file answered to a player", () => {
  /*
   * `bytes=0-` means the rest of the file, and answering it literally is a
   * hundred megabytes on one socket for as long as the player takes to drink
   * it — minutes of silence between its reads, which every timeout between
   * here and the phone reads as a dead connection. The video then stops in the
   * middle, and nobody logs anything, because nothing failed.
   */
  test("is bounded, so the player comes back instead of holding a socket open", () => {
    const path = file("kept.muxed720.h720.mp4", 20 * 1024 * 1024, Date.now());
    const response = localFileResponse(path, "bytes=0-");
    expect(response?.status).toBe(206);
    expect(response?.headers.get("content-length")).toBe(String(MAX_ANSWER_BYTES));
    expect(response?.headers.get("content-range")).toBe(`bytes 0-${MAX_ANSWER_BYTES - 1}/${20 * 1024 * 1024}`);
  });

  test("is what was asked for when that is less than the bound", () => {
    const path = file("small.muxed720.h720.mp4", 4096, Date.now());
    const response = localFileResponse(path, "bytes=0-1023");
    expect(response?.headers.get("content-range")).toBe("bytes 0-1023/4096");
  });

  // A downloader sends no range and wants one complete body; bounding that is
  // a truncated file, which is the bug this cap must not reintroduce.
  test("is the whole file when no range was asked for at all", () => {
    const path = file("whole.muxed720.h720.mp4", 12 * 1024 * 1024, Date.now());
    const response = localFileResponse(path, undefined);
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-length")).toBe(String(12 * 1024 * 1024));
  });
});
