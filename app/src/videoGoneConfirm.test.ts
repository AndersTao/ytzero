import { describe, expect, test } from "bun:test";
import { confirmVideoGone } from "./videoGoneConfirm";
import type { VideoAvailabilityAnswer } from "./videoAvailabilitySync";

function run(answer: VideoAvailabilityAnswer | Error) {
  const marked: string[] = [];
  const result = confirmVideoGone(
    "abc",
    "test",
    async () => { if (answer instanceof Error) throw answer; return answer; },
    async (videoId, gone) => { marked.push(`${videoId}:${gone}`); return true; },
  );
  return result.then((verdict) => ({ verdict, marked }));
}

describe("confirming that a video is gone", () => {
  test("writes down what the availability check confirms", async () => {
    expect(await run({ check: "deleted", title: null })).toEqual({ verdict: "deleted", marked: ["abc:deleted"] });
    expect(await run({ check: "private", title: null })).toEqual({ verdict: "private", marked: ["abc:private"] });
  });

  test("writes nothing when the check finds it, cannot tell, or is refused", async () => {
    // "Video unavailable" from a blocked country or a refused address: oEmbed
    // still knows the video, or the question is never answered.
    expect(await run({ check: "available", title: "A video" })).toEqual({ verdict: null, marked: [] });
    expect(await run({ check: "unknown", title: null })).toEqual({ verdict: null, marked: [] });
    expect(await run(new Error("Sign in to confirm you're not a bot"))).toEqual({ verdict: null, marked: [] });
  });
});
