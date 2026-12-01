"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  cachesSupported,
  clearOffline,
  collectOfflineManifest,
  countCached,
  downloadOffline,
} from "@/lib/offline-cache";

export type OfflineDownloadStatus =
  "unsupported" | "checking" | "idle" | "downloading" | "complete" | "error";

export interface OfflineState {
  status: OfflineDownloadStatus;
  /** Files already cached, as of the last check/download. */
  cached: number;
  /** Total files the site knows how to cache for offline use. */
  total: number;
  /** 0–100, only meaningful while `status` is "downloading". */
  progress: number;
}

interface OfflineContextValue extends OfflineState {
  download: () => Promise<void>;
  clear: () => Promise<void>;
  refresh: () => Promise<void>;
}

const DEFAULT_STATE: OfflineState = {
  status: "checking",
  cached: 0,
  total: 0,
  progress: 0,
};

const OfflineContext = createContext<OfflineContextValue>({
  ...DEFAULT_STATE,
  download: async () => {},
  clear: async () => {},
  refresh: async () => {},
});

/**
 * Single source of truth for the site's offline-caching status, read by the
 * control on the options page (OfflineSettings). A context in the layout
 * (rather than a plain hook) so a download keeps going, and its progress
 * stays known, when the user leaves the options page.
 */
export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<OfflineState>(DEFAULT_STATE);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const refresh = useCallback(async () => {
    if (!cachesSupported()) {
      setState((s) => ({ ...s, status: "unsupported" }));
      return;
    }
    setState((s) => ({ ...s, status: "checking" }));
    try {
      const manifest = await collectOfflineManifest();
      const total = manifest.dataUrls.length + manifest.imageUrls.length;
      const cached = await countCached(manifest);
      if (!mounted.current) return;
      setState({ status: cached >= total ? "complete" : "idle", cached, total, progress: 0 });
    } catch {
      if (!mounted.current) return;
      setState((s) => ({ ...s, status: "error" }));
    }
  }, []);

  const download = useCallback(async () => {
    setState((s) => ({ ...s, status: "downloading", progress: 0 }));
    try {
      const manifest = await collectOfflineManifest();
      const total = manifest.dataUrls.length + manifest.imageUrls.length;
      const cached = await downloadOffline(manifest, (done, jobTotal) => {
        if (!mounted.current) return;
        setState((s) => ({
          ...s,
          cached: done,
          total: jobTotal,
          progress: Math.round((done / jobTotal) * 100),
        }));
      });
      if (!mounted.current) return;
      setState({ status: "complete", cached, total, progress: 100 });
    } catch {
      if (!mounted.current) return;
      setState((s) => ({ ...s, status: "error" }));
    }
  }, []);

  const clear = useCallback(async () => {
    try {
      await clearOffline();
    } finally {
      await refresh();
    }
  }, [refresh]);

  // Don't fetch manifests or scan caches on every page load: OfflineSettings
  // calls refresh() on mount when the visitor opens the Options page.

  const value = useMemo(
    () => ({ ...state, download, clear, refresh }),
    [state, download, clear, refresh],
  );

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

export function useOffline() {
  return useContext(OfflineContext);
}
