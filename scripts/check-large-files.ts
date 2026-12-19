import { readFile } from "node:fs/promises";

const lineLimits: Record<string, number> = {
  "app/src/routes.ts": 473,
  "app/src/routes/authRoutes.ts": 462,
  "app/src/routes/backupRoutes.ts": 143,
  "app/src/routes/channelPlaylistRoutes.ts": 227,
  "app/src/routes/channelRoutes.ts": 701,
  "app/src/routes/childRoutes.ts": 259,
  "app/src/routes/downloadRoutes.ts": 553,
  "app/src/routes/feedRoutes.ts": 163,
  "app/src/routes/historyRoutes.ts": 63,
  "app/src/routes/importRoutes.ts": 245,
  "app/src/routes/insightRoutes.ts": 65,
  "app/src/routes/libraryRoutes.ts": 252,
  "app/src/routes/pluginRoutes.ts": 80,
  "app/src/routes/profileRoutes.ts": 444,
  "app/src/routes/settingsRoutes.ts": 349,
  "app/src/routes/socialRoutes.ts": 187,
  "app/src/routes/systemRoutes.ts": 145,
  "app/src/routes/tagRoutes.ts": 148,
  "app/src/routes/userPlaylistRoutes.ts": 290,
  "app/src/routes/videoActionRoutes.ts": 233,
  "app/src/routes/videoRoutes.ts": 609,
  "app/src/videoRoutesSupport.ts": 138,
  "app/src/routeCache.ts": 11,
  "ui/src/App.tsx": 26,
  "ui/src/AppRoutes.tsx": 117,
  "ui/src/app-shell/AppBootstrap.tsx": 17,
  "ui/src/app-shell/AppShell.tsx": 119,
  "ui/src/app-shell/AppSidebar.tsx": 112,
  "ui/src/app-shell/AppTopBar.tsx": 157,
  "ui/src/app-shell/SidebarPlaylists.tsx": 126,
  "ui/src/app-shell/SidebarSubscriptions.tsx": 86,
  "ui/src/app-shell/sidebarVisibility.ts": 30,
  "ui/src/app-shell/useAppPreferences.ts": 115,
  "ui/src/app-shell/useAppToast.ts": 23,
  "ui/src/app-shell/useNavigationActivity.ts": 53,
  "ui/src/app-shell/usePluginRoutes.ts": 43,
  "ui/src/app-shell/useProfileSession.ts": 63,
  "ui/src/pages/SettingsPage.tsx": 1343,
  "ui/src/pages/useSettingsPageController.tsx": 1608,
  "ui/src/components/settings/SettingsDisplayView.tsx": 786,
  "ui/src/pages/WatchPage.tsx": 1129,
  "ui/src/pages/useWatchPageController.tsx": 1878,
  "ui/src/pages/WatchPage.css": 1155,
  "ui/src/components/LocalPlayer.css": 345,
  "ui/src/components/VideoCreators.css": 104,
  "ui/src/components/Popconfirm.css": 25,
  "ui/src/components/settings/SettingsDisplayView.css": 83,
  "ui/src/components/VideoCard.css": 693,
  "ui/src/components/VideoThumbnail.css": 120,
  "ui/src/pages/SearchPage.css": 176,
  "app/src/plugins.ts": 1112,
  "app/src/pluginCatalog.ts": 463,
  "ui/src/api.ts": 646,
  "ui/src/apiTypes.ts": 1261,
  "app/src/refresher.ts": 1539,
  "app/src/refreshScheduler.ts": 106,
  "app/src/downloader.ts": 1273,
  "app/src/downloadConfig.ts": 165,
  "app/src/downloadStreaming.ts": 38,
  "app/src/youtube.ts": 1460,
  "app/src/youtubeSearch.ts": 537,
  "app/src/db.ts": 683,
  "app/src/schema.sql": 809,
  "app/src/portableBackup.ts": 668,
  "app/src/portableArchive.ts": 76,
  "ui/src/pages/SettingsPage.css": 993,
};

// Locale modules are typed message catalogs: every product string legitimately
// adds a line, so file length is not a useful complexity signal for them.
// TypeScript still enforces that every locale implements the English key set.

const failures: string[] = [];
for (const [path, maximum] of Object.entries(lineLimits)) {
  const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");
  const lines = source.endsWith("\n") ? source.split("\n").length - 1 : source.split("\n").length;
  if (lines > maximum) failures.push(`${path} grew to ${lines} lines (ratchet: ${maximum})`);
}

if (failures.length) {
  console.error("Large-file ratchet failed:\n" + failures.map((failure) => `- ${failure}`).join("\n"));
  process.exit(1);
}
