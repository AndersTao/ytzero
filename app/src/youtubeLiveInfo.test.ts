import { describe, expect, test } from "bun:test";
import { parseChannelLiveInfo, withoutAbandonedSchedule } from "./youtube";

describe("channel /live metadata", () => {
  const watchCanonical = '<link rel="canonical" href="https://www.youtube.com/watch?v=cPkbpMRYC34">';

  test("reads an abandoned scheduled start in seconds from the canonical watch page", () => {
    const info = parseChannelLiveInfo(`${watchCanonical}<meta name="title" content="Late premiere"><script>{"isUpcoming":true,"scheduledStartTime":"1467550680"}</script>`);
    expect(info).toMatchObject({ videoId: "cPkbpMRYC34", isUpcoming: true, isLiveNow: false, scheduledStartTime: 1467550680000 });
  });

  test("keeps the actual live state and tolerates an unknown schedule", () => {
    expect(parseChannelLiveInfo(`${watchCanonical}<script>{"isLive":true}</script>`))
      .toMatchObject({ isLiveNow: true, isUpcoming: false, scheduledStartTime: null });
    expect(parseChannelLiveInfo('<link rel="canonical" href="https://www.youtube.com/channel/UC0000000000000000000000">'))
      .toBeNull();
  });

  test("the slot is left empty for a premiere nobody is waiting for any more", () => {
    const abandoned = parseChannelLiveInfo(`${watchCanonical}<script>{"isUpcoming":true,"scheduledStartTime":"1467550680"}</script>`);
    expect(withoutAbandonedSchedule(abandoned)).toBeNull();
    // A stream a few hours late is still upcoming, and a live one is never dropped.
    const soon = Math.floor(Date.now() / 1000) - 3 * 3600;
    const late = parseChannelLiveInfo(`${watchCanonical}<script>{"isUpcoming":true,"scheduledStartTime":"${soon}"}</script>`);
    expect(withoutAbandonedSchedule(late)).toMatchObject({ isUpcoming: true });
    expect(withoutAbandonedSchedule(parseChannelLiveInfo(`${watchCanonical}<script>{"isLive":true}</script>`))).toMatchObject({ isLiveNow: true });
  });
});
