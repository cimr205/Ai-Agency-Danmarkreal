import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { reloadOnceForChunkError, clearChunkReloadGuard } from "./lib/chunkErrorRecovery";
import { reportClientError } from "./lib/errorReporting";
import { initSentry } from "./lib/sentry";
import { getLocaleFromPath, loadLocale } from "./lib/i18n";
import { preloadRoute } from "./lib/prefetchAppRoutes";

// Must run before the first render so unhandled errors and rejections during
// startup are captured. No-op unless VITE_SENTRY_DSN is set.
initSentry();

// A new deploy invalidates old JS chunk URLs. Any user with the app still
// open (or a stale cached index.html) will fail to fetch a lazy-loaded
// route's chunk — recover automatically with a single hard reload instead
// of leaving them stuck on a dead page.
window.addEventListener("vite:preloadError", () => {
  reloadOnceForChunkError();
});

// Catches what React's ErrorBoundary can't: errors thrown outside render
// (event handlers, timers) and unhandled promise rejections.
window.addEventListener("error", (event) => {
  reportClientError(event.error ?? event.message);
});
window.addEventListener("unhandledrejection", (event) => {
  reportClientError(event.reason);
});

preloadRoute(window.location.pathname);

// Fetch the language before the first render, so prerendered content stays up until it can be replaced.
loadLocale(getLocaleFromPath())
  .catch(() => {})
  .finally(() => createRoot(document.getElementById("root")!).render(<App />));

// Added from a script so the stylesheet does not block the first paint.
const fonts = document.createElement("link");
fonts.rel = "stylesheet";
fonts.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Inter+Tight:wght@400;500;600;700;800&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500;600&family=Caveat:wght@500;600&display=swap";
document.head.appendChild(fonts);

// If we're still running a few seconds after the reload that recovered from
// a chunk-load error, the app is healthy again — clear the guard so a later,
// unrelated deploy can also trigger a one-time auto-recovery.
setTimeout(clearChunkReloadGuard, 5000);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // The CRM remains fully functional when installation is unsupported.
    });
  });
}
