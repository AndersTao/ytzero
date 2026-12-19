// Before anything reads the queue: a list left under the older name is
// handed over here, at the top of the graph, or the module below would take
// its snapshot first and find nothing.
import "./sessionQueueAdoption";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { I18nProvider } from "./i18n";
import { applyStoredSurfaceMaterial } from "./surfaceMaterial";
import { applyStoredSurfaceTint } from "./surfaceTint";
import { applyStoredUiFont } from "./uiFonts";
import { applyStoredWatchedStyle } from "./watchedStyle";
import { installTvNavigation, resolveTvMode } from "./tvNavigation";
import "./styles.css";

applyStoredWatchedStyle();
if (resolveTvMode()) installTvNavigation();
applyStoredUiFont();
applyStoredSurfaceMaterial();
applyStoredSurfaceTint();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </I18nProvider>
  </React.StrictMode>
);
