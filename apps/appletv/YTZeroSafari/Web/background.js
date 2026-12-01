// Passes the watch-page buttons' requests (content.js) to the extension's
// native handler, which answers with the app's session. A page script cannot
// call the handler itself, and this only passes on requests about the video
// the sending tab shows, from its top frame.
"use strict";

const ext = globalThis.browser ?? globalThis.chrome;

const ACTIONS = new Set(["channel", "follow", "playlists", "playlistVideo", "createPlaylist"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;

/** The video of a YouTube watch page address, or null. */
function watchedVideo(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (!["www.youtube.com", "m.youtube.com"].includes(url.hostname) || url.pathname !== "/watch") return null;
  const id = url.searchParams.get("v");
  return id && VIDEO_ID.test(id) ? id : null;
}

async function native(message) {
  // An answer that never comes must not leave a button waiting for good.
  const timeout = new Promise((resolve) => setTimeout(() => resolve({ error: "unreachable" }), 90000));
  try {
    return await Promise.race([ext.runtime.sendNativeMessage("app.ytzero", message), timeout]);
  } catch {
    return { error: "unreachable" };
  }
}

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "ytzero-watch") return false;
  const videoId = watchedVideo(sender.url ?? sender.tab?.url ?? "");
  const topFrame = sender.frameId === undefined || sender.frameId === 0;
  if (!topFrame || !videoId || message.videoId !== videoId || !ACTIONS.has(message.action)) {
    sendResponse({ error: "invalid" });
    return false;
  }
  const request = { action: message.action, videoId };
  if (typeof message.followed === "boolean") request.followed = message.followed;
  if (Number.isSafeInteger(message.playlistId)) request.playlistId = message.playlistId;
  if (typeof message.present === "boolean") request.present = message.present;
  if (typeof message.name === "string") request.name = message.name.slice(0, 150);
  native(request).then(sendResponse);
  return true;
});
