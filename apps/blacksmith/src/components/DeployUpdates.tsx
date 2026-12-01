"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/** How often an open page asks whether a new deploy is out. */
const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Moves an open page onto a new deploy.
 *
 * The build ID is fixed (next.config.mjs), so client-side navigation never
 * reloads, and a new deploy's service worker takes the page over without
 * reloading it either (skipWaiting, clientsClaim). A tab or installed app
 * left open would keep the old build's code for as long as it stays open.
 *
 * So the page asks the browser to look for a new service worker whenever it
 * comes back into view, and hourly. Once a new one has taken over (the
 * deploy's data and pages are in its caches by then), the next link the
 * visitor follows is a full page load, and any other navigation (back,
 * forward, a router push) reloads the page it lands on. Nothing reloads
 * under the visitor while they stay on a page, or while offline.
 */
export default function DeployUpdates() {
  const pathname = usePathname();
  const updated = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    // A first visit's service worker taking over is not a new deploy.
    let controlled = sw.controller !== null;

    function onControllerChange() {
      if (controlled) updated.current = true;
      controlled = true;
    }

    function checkForUpdate() {
      if (document.visibilityState !== "visible") return;
      sw.getRegistration()
        .then((registration) => registration?.update())
        .catch(() => {
          // offline, or the browser refused: the next check tries again
        });
    }

    function onClick(e: MouseEvent) {
      // Offline, OfflineNavGuard renders the link from cached data instead.
      if (!updated.current || !navigator.onLine) return;
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as Element | null)?.closest?.("a");
      if (!anchor?.href || (anchor.target && anchor.target !== "_self")) return;
      if (anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // Same page, another anchor: no navigation to turn into a load.
      if (url.pathname === window.location.pathname && url.search === window.location.search)
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      window.location.assign(url.href);
    }

    sw.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", checkForUpdate);
    document.addEventListener("click", onClick, true);
    const timer = window.setInterval(checkForUpdate, UPDATE_CHECK_MS);
    return () => {
      sw.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", checkForUpdate);
      document.removeEventListener("click", onClick, true);
      window.clearInterval(timer);
    };
  }, []);

  // A navigation the click handler didn't catch: reload where it landed.
  useEffect(() => {
    if (updated.current && navigator.onLine) window.location.reload();
  }, [pathname]);

  return null;
}
