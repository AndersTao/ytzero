import { describe, expect, test } from "bun:test";
import { playerSaysMembersOnly, videoInfoFromPlayerResponse } from "./youtube";

const player = (extra: Record<string, unknown>) => ({
  videoDetails: { videoId: "abc", title: "A video", channelId: "UC1", author: "Someone", shortDescription: "" },
  ...extra,
});

describe("knowing in advance that the embed will refuse", () => {
  test("reads the uploader's answer from the watch page", () => {
    // The refusal is the uploader's setting, not a failure: waiting for the
    // iframe to report it means showing YouTube's own notice first, a dead end
    // presented as the outcome, when the direct stream was always the answer.
    expect(videoInfoFromPlayerResponse("abc", player({ playabilityStatus: { status: "OK", playableInEmbed: false } })).playableInEmbed).toBe(false);
    expect(videoInfoFromPlayerResponse("abc", player({ playabilityStatus: { status: "OK", playableInEmbed: true } })).playableInEmbed).toBe(true);
  });

  test("an answer that does not carry it leaves it unknown", () => {
    // The InnerTube and embed fallbacks say nothing about embedding, and an
    // unknown read as a refusal would send every video the long way round.
    expect(videoInfoFromPlayerResponse("abc", player({ playabilityStatus: { status: "OK" } })).playableInEmbed).toBe(null);
    expect(videoInfoFromPlayerResponse("abc", player({})).playableInEmbed).toBe(null);
  });

  test("the detail block is read too, since that is where it sometimes sits", () => {
    const info = videoInfoFromPlayerResponse("abc", {
      videoDetails: { videoId: "abc", title: "A video", channelId: "UC1", author: "Someone", shortDescription: "", playableInEmbed: false },
    });
    expect(info.playableInEmbed).toBe(false);
  });
});

describe("a video kept for the channel's members", () => {
  // As the watch page answered for a members-first upload: the details are
  // there, the video will not play, and a membership is offered instead.
  const membersFirst = player({
    playabilityStatus: {
      status: "UNPLAYABLE",
      reason: "This video is available to this channel's members on level: LTT Members Plus (or any higher level). Join this channel to get access to members-only content and other exclusive perks.",
      errorScreen: { playerLegacyDesktopYpcOfferRenderer: {} },
    },
  });

  test("is recognised from the watch page", () => {
    expect(videoInfoFromPlayerResponse("abc", membersFirst).membersOnly).toBe(true);
  });

  test("by the membership offer alone, whatever language the reason is in", () => {
    expect(playerSaysMembersOnly({ status: "UNPLAYABLE", reason: "Denne video er tilgængelig for kanalens medlemmer", errorScreen: { playerLegacyDesktopYpcOfferRenderer: {} } })).toBe(true);
  });

  test("or by the wording, when the offer is missing", () => {
    expect(playerSaysMembersOnly({ status: "UNPLAYABLE", reason: "Join this channel to get access to members-only content like this video, and other exclusive perks." })).toBe(true);
  });

  test("an ordinary video, or one held back for another reason, is not", () => {
    expect(videoInfoFromPlayerResponse("abc", player({ playabilityStatus: { status: "OK" } })).membersOnly).toBe(false);
    expect(videoInfoFromPlayerResponse("abc", player({})).membersOnly).toBe(false);
    expect(playerSaysMembersOnly({ status: "LOGIN_REQUIRED", reason: "Sign in to confirm your age" })).toBe(false);
    expect(playerSaysMembersOnly({ status: "UNPLAYABLE", reason: "Video unavailable" })).toBe(false);
  });
});
