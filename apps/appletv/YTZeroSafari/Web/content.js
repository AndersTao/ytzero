// Buttons on a YouTube watch page in Safari: Subscribe follows the channel in
// YT Zero instead of on YouTube, "Add to playlist" lists the profile's YT Zero
// playlists like YouTube's own "Save" menu, and YT Zero carries on in the app.
// Everything goes through background.js to the native handler, so it uses
// the app's session. On the iPad's desktop page the buttons take the place of
// YouTube's subscribe button; on the iPhone's mobile page they get a row of
// their own under the action bar.
"use strict";

(() => {
  const ext = globalThis.browser ?? globalThis.chrome;
  const text = (key, ...substitutions) => ext.i18n.getMessage(key, substitutions) || key;

  const ACTIONS_ID = "ytzero-watch-actions";
  const STYLE_ID = "ytzero-watch-style";
  const MENU_ID = "ytzero-playlist-menu";
  const TOAST_ID = "ytzero-toast";
  const SVG = "http://www.w3.org/2000/svg";
  const PLAY = "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z";
  const CHECK = "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z";
  const PLAYLIST_ADD = "M14 10H3v2h11v-2zm0-4H3v2h11V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM3 16h7v-2H3v2z";
  const PLUS = "M20 11h-7V4h-2v7H4v2h7v7h2v-7h7z";
  const KEY_EVENTS = ["keydown", "keypress", "keyup"];
  const mobile = location.hostname === "m.youtube.com";
  // Desktop: in place of YouTube's subscribe button. Mobile: under the action
  // bar, in either of the two layouts YouTube serves.
  const ANCHORS = mobile
    ? ["yt-compactify-video-action-bar-view-model", "ytm-slim-video-action-bar-renderer"]
    : ["ytd-watch-metadata #subscribe-button"];
  const HIDE = mobile
    ? "yt-compact-channel-bar-view-model yt-subscribe-button-view-model, ytm-slim-video-action-bar-renderer .slim-subscribe-button"
    : "ytd-watch-metadata #subscribe-button";
  // The desktop page marks its dark theme with html[dark]; the mobile page
  // does not say, so there the colour behind the buttons decides.
  function pageIsDark(anchor) {
    if (document.documentElement.hasAttribute("dark")) return true;
    for (let node = anchor; node && node.nodeType === 1; node = node.parentElement) {
      const parts = getComputedStyle(node).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
      if (parts.length < 3 || (parts.length > 3 && parts[3] < 0.5)) continue;
      return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2] < 128;
    }
    return matchMedia("(prefers-color-scheme: dark)").matches;
  }

  const STYLE = `
${HIDE}{display:none!important}
#${ACTIONS_ID}{display:inline-flex;align-items:center;gap:8px;flex:none;margin-left:12px}
#${ACTIONS_ID}.mobile{display:flex;flex-wrap:wrap;margin:0;padding:4px 12px 12px}
#${ACTIONS_ID} button{display:inline-flex;align-items:center;gap:6px;flex:none;box-sizing:border-box;height:36px;margin:0;padding:0 16px;border:0;border-radius:18px;font:500 14px/36px "Roboto","YouTube Sans","Arial",sans-serif;white-space:nowrap;cursor:pointer;-webkit-tap-highlight-color:transparent}
#${ACTIONS_ID} button:disabled{cursor:default;opacity:.6}
#${ACTIONS_ID} button svg{width:20px;height:20px;margin-left:-4px;fill:currentColor}
#${ACTIONS_ID} .subscribe,#${ACTIONS_ID} .app{background:#0a5fff;color:#fff}
#${ACTIONS_ID} .subscribe.followed{background:rgba(10,95,255,.14);color:#0a5fff}
#${ACTIONS_ID} .playlist{background:rgba(0,0,0,.05);color:#0f0f0f}
#${ACTIONS_ID} .app{padding:0 16px 0 10px}
#${ACTIONS_ID} .app svg{width:18px;height:18px;margin:0;stroke:#fff;stroke-width:2;stroke-linejoin:round}
#${ACTIONS_ID}[data-theme=dark] .subscribe.followed{background:rgba(10,95,255,.28);color:#9dbcff}
#${ACTIONS_ID}[data-theme=dark] .playlist{background:rgba(255,255,255,.1);color:#f1f1f1}
#${MENU_ID}{position:fixed;z-index:2300;left:0;top:0;box-sizing:border-box;width:280px;max-width:calc(100vw - 16px);padding:8px 0;border-radius:12px;background:#fff;color:#0f0f0f;box-shadow:0 4px 32px rgba(0,0,0,.3);font:400 14px/20px "Roboto","YouTube Sans","Arial",sans-serif;text-align:left}
#${MENU_ID}[data-theme=dark]{background:#282828;color:#f1f1f1}
#${MENU_ID} .title{padding:8px 16px 12px;font-size:16px;font-weight:500}
#${MENU_ID} .list{max-height:min(300px,50vh);overflow-y:auto}
#${MENU_ID} label{display:flex;align-items:center;gap:12px;padding:10px 16px;cursor:pointer}
#${MENU_ID} input[type=checkbox]{width:20px;height:20px;margin:0;flex:none;accent-color:#0a5fff}
#${MENU_ID} label span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#${MENU_ID} .status{padding:8px 16px;opacity:.7}
#${MENU_ID} .status:empty{display:none}
#${MENU_ID} .footer{margin-top:8px;padding:8px 16px 0;border-top:1px solid rgba(127,127,127,.25)}
#${MENU_ID} [hidden]{display:none!important}
#${MENU_ID} .new{display:flex;align-items:center;gap:12px;width:100%;padding:8px 0;border:0;background:none;color:inherit;font:inherit;font-weight:500;cursor:pointer}
#${MENU_ID} .new svg{width:20px;height:20px;fill:currentColor}
#${MENU_ID} form{display:flex;gap:8px;padding:4px 0}
#${MENU_ID} input[type=text]{flex:1;min-width:0;padding:6px 8px;border:0;border-bottom:1px solid currentColor;border-radius:0;background:none;color:inherit;font:inherit;font-size:16px;outline:none}
#${MENU_ID} form button{padding:0 14px;height:32px;border:0;border-radius:16px;background:#0a5fff;color:#fff;font:500 14px "Roboto","Arial",sans-serif;cursor:pointer}
#${MENU_ID} form button:disabled{opacity:.5}
#${TOAST_ID}{position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:2147483647;max-width:min(480px,calc(100vw - 32px));padding:12px 18px;border-radius:12px;color:#fff;font:500 14px/1.4 "Roboto","Arial",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);pointer-events:none}
`;

  function videoId() {
    if (location.pathname !== "/watch") return null;
    const id = new URLSearchParams(location.search).get("v");
    return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
  }

  function ask(message) {
    return ext.runtime.sendMessage({ type: "ytzero-watch", ...message }).catch(() => ({ error: "unreachable" }));
  }

  function errorText(answer) {
    switch (answer?.error) {
      case "signedOut": return text("signedOut");
      case "restricted": return text("restricted");
      case "unreachable": return text("unreachable");
      default: return text("actionFailed", answer?.message || answer?.error || "?");
    }
  }

  function toast(message, ok) {
    document.getElementById(TOAST_ID)?.remove();
    const note = document.createElement("div");
    note.id = TOAST_ID;
    note.setAttribute("role", "status");
    note.style.background = ok ? "#0a5fff" : "#b42318";
    note.textContent = message;
    (document.body ?? document.documentElement).append(note);
    setTimeout(() => note.remove(), 3500);
  }

  function icon(path) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(SVG, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    return svg;
  }

  function button(className, label, path) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    if (path) element.append(icon(path));
    element.append(document.createTextNode(label));
    return element;
  }

  // MARK: Subscribe

  function subscribeButton(id) {
    const element = button("subscribe", text("subscribe"));
    let known = false;
    let followed = false;
    let lastError = null;
    const show = () => {
      element.classList.toggle("followed", followed);
      element.setAttribute("aria-pressed", String(followed));
      element.replaceChildren(...(followed ? [icon(CHECK)] : []), document.createTextNode(text(followed ? "subscribed" : "subscribe")));
    };
    const load = async () => {
      element.disabled = true;
      const answer = await ask({ action: "channel", videoId: id });
      known = answer?.ok === true;
      followed = known && answer.followed === true;
      lastError = known ? null : answer;
      show();
      element.disabled = false;
    };
    element.addEventListener("click", async (event) => {
      // Only the user's own tap, never one the page makes up.
      if (!event.isTrusted) return;
      if (!known) {
        if (lastError) toast(errorText(lastError), false);
        load();
        return;
      }
      element.disabled = true;
      const next = !followed;
      const answer = await ask({ action: "follow", videoId: id, followed: next });
      element.disabled = false;
      if (!answer?.ok) {
        toast(errorText(answer), false);
        return;
      }
      followed = next;
      show();
      toast(text(followed ? "subscribedToast" : "unsubscribedToast"), true);
    });
    show();
    load();
    return element;
  }

  // MARK: Add to playlist

  let closeMenu = null;

  function playlistRow(playlist, id) {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = playlist.hasVideo === true;
    const name = document.createElement("span");
    name.textContent = playlist.name;
    label.append(box, name);
    box.addEventListener("change", async (event) => {
      const present = box.checked;
      if (!event.isTrusted) {
        box.checked = !present;
        return;
      }
      box.disabled = true;
      const answer = await ask({ action: "playlistVideo", videoId: id, playlistId: playlist.id, present });
      box.disabled = false;
      if (!answer?.ok) {
        box.checked = !present;
        toast(errorText(answer), false);
        return;
      }
      toast(text(present ? "addedToPlaylist" : "removedFromPlaylist", playlist.name), true);
    });
    return label;
  }

  function openMenu(anchor, id) {
    closeMenu?.();
    const menu = document.createElement("div");
    menu.id = MENU_ID;
    menu.dataset.theme = anchor.closest(`#${ACTIONS_ID}`)?.dataset.theme ?? "light";
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", text("addToPlaylist"));
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = text("saveVideoTo");
    const list = document.createElement("div");
    list.className = "list";
    const status = document.createElement("div");
    status.className = "status";
    status.textContent = text("loadingPlaylists");
    const footer = document.createElement("div");
    footer.className = "footer";
    const create = document.createElement("button");
    create.type = "button";
    create.className = "new";
    create.append(icon(PLUS), document.createTextNode(text("newPlaylist")));
    const form = document.createElement("form");
    form.hidden = true;
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 150;
    input.placeholder = text("playlistName");
    input.setAttribute("aria-label", text("playlistName"));
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = text("createPlaylist");
    form.append(input, submit);
    footer.append(create, form);
    menu.append(title, list, status, footer);

    create.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      create.hidden = true;
      form.hidden = false;
      input.focus();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!event.isTrusted) return;
      const name = input.value.trim();
      if (!name) return;
      submit.disabled = input.disabled = true;
      const answer = await ask({ action: "createPlaylist", videoId: id, name });
      submit.disabled = input.disabled = false;
      if (!answer?.ok) {
        toast(errorText(answer), false);
        return;
      }
      status.textContent = "";
      list.append(playlistRow(answer.playlist, id));
      input.value = "";
      form.hidden = true;
      create.hidden = false;
      toast(text("addedToPlaylist", answer.playlist.name), true);
      place();
    });

    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
      const below = rect.bottom + 8;
      const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 8);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    };
    const outside = (event) => {
      if (!menu.contains(event.target) && !anchor.contains(event.target)) close();
    };
    // YouTube reads keys in its own capture listeners, so these sit on the
    // window, which sees them first: what is typed in the menu stays out of
    // the player's hotkeys, and Escape closes the menu wherever focus is.
    const keys = (event) => {
      if (event.type === "keydown" && event.key === "Escape") {
        event.stopPropagation();
        close();
        anchor.focus();
        return;
      }
      if (menu.contains(event.target)) event.stopPropagation();
    };
    const close = () => {
      menu.remove();
      document.removeEventListener("pointerdown", outside, true);
      for (const type of KEY_EVENTS) window.removeEventListener(type, keys, true);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      anchor.setAttribute("aria-expanded", "false");
      closeMenu = null;
    };
    closeMenu = close;
    document.addEventListener("pointerdown", outside, true);
    for (const type of KEY_EVENTS) window.addEventListener(type, keys, true);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    anchor.setAttribute("aria-expanded", "true");
    (document.body ?? document.documentElement).append(menu);
    place();

    ask({ action: "playlists", videoId: id }).then((answer) => {
      if (!menu.isConnected) return;
      if (!answer?.ok) {
        status.textContent = errorText(answer);
      } else {
        status.textContent = answer.playlists.length ? "" : text("noPlaylists");
        list.append(...answer.playlists.map((playlist) => playlistRow(playlist, id)));
      }
      place();
    });
  }

  function playlistButton(id) {
    const element = button("playlist", text("addToPlaylist"), PLAYLIST_ADD);
    element.setAttribute("aria-haspopup", "dialog");
    element.setAttribute("aria-expanded", "false");
    element.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      if (document.getElementById(MENU_ID)) closeMenu?.();
      else openMenu(element, id);
    });
    return element;
  }

  // MARK: YT Zero

  function appButton(id) {
    const element = button("app", "YT Zero", PLAY);
    element.setAttribute("aria-label", text("watchInApp"));
    element.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      const video = document.querySelector("video");
      const live = Boolean(document.querySelector(".ytp-live")) || video?.duration === Infinity;
      const url = new URL("ytzero://play");
      url.searchParams.set("v", id);
      if (video && !live && Number.isFinite(video.currentTime) && video.currentTime >= 1) url.searchParams.set("t", String(Math.floor(video.currentTime)));
      video?.pause();
      // Safari asks whether to open the page in YT Zero.
      location.href = url.toString();
    });
    return element;
  }

  // MARK: Keeping the row in place

  let pending = 0;
  function render() {
    pending = 0;
    const id = videoId();
    const existing = document.getElementById(ACTIONS_ID);
    const anchor = id ? ANCHORS.map((selector) => document.querySelector(selector)).find(Boolean) : null;
    if (!anchor) {
      existing?.remove();
      closeMenu?.();
      // Without our buttons YouTube keeps its own subscribe button.
      document.getElementById(STYLE_ID)?.remove();
      return;
    }
    const theme = pageIsDark(anchor) ? "dark" : "light";
    if (existing && existing.previousElementSibling === anchor && existing.dataset.videoId === id) {
      // The page may change theme while the video plays.
      existing.dataset.theme = theme;
      return;
    }
    existing?.remove();
    closeMenu?.();
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = STYLE;
      (document.head ?? document.documentElement).append(style);
    }
    const actions = document.createElement(mobile ? "div" : "span");
    actions.id = ACTIONS_ID;
    if (mobile) actions.className = "mobile";
    actions.dataset.videoId = id;
    actions.dataset.theme = theme;
    actions.append(subscribeButton(id), playlistButton(id), appButton(id));
    anchor.after(actions);
  }

  const schedule = () => {
    if (!pending) pending = setTimeout(render, 200);
  };
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("popstate", schedule);
  render();
})();
