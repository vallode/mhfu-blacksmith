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
  clearHandleRecord,
  fileHandleSupported,
  getHandleRecord,
  patchHandleRecord,
  setHandleRecord,
  type FileHandleRecord,
} from "@/lib/file-handle-store";
import { parseSaveBuffer, type Region, type WorkerResult } from "@/hooks/useSaveWorker";
import { useSave } from "@/context/SaveContext";
import { usePpssppLink } from "@/context/PpssppLinkContext";
import { useT } from "@/context/LanguageContext";
import { saveFromCharacter } from "@/lib/save-store";

export interface FileSyncState {
  isSupported: boolean;
  hasHandle: boolean;
  permission: PermissionState | null;
  syncing: boolean;
  lastSynced: number | null;
  fileName: string | null;
  error: FileSyncError | null;
}

/** What went wrong (translated by the page), and the browser's own message if it gave one. */
export interface FileSyncError {
  code: "hunterMissing" | "syncFailed" | "openFailed" | "permissionFailed";
  message?: string;
}

const errorFrom = (code: FileSyncError["code"], err: unknown): FileSyncError =>
  err instanceof Error && err.message ? { code, message: err.message } : { code };

export interface FilePickResult {
  file: File;
  handle: FileSystemFileHandle;
  /**
   * Whether the handle was stored for syncing; settles after the file is
   * returned, or later still if the browser's storage is slow. When it wasn't,
   * or another file has been picked since (or this one forgotten), the hunter
   * picked from this file mustn't be remembered against the record.
   */
  remembered: Promise<boolean>;
}

interface FileSyncContextValue extends FileSyncState {
  /** Opens the native file picker, remembers the handle, and returns the file to parse. */
  pickFile: (region: Region) => Promise<FilePickResult | null>;
  /**
   * Remembers which character slot of the stored handle's file to auto-load on
   * future syncs, and the region it was loaded with. Only call it for a result
   * parsed from that file (pickFile). No-op if no handle is stored.
   */
  confirmSelection: (characterIndex: number, region: Region) => Promise<void>;
  /** Re-reads the file if it changed and auto-loads the previously selected character. */
  syncNow: () => Promise<void>;
  /** Re-requests read permission from a user gesture (e.g. a toast/button click). */
  requestReconnect: () => Promise<void>;
  /** Forgets the stored handle entirely. */
  forget: () => Promise<void>;
}

const DEFAULT_STATE: FileSyncState = {
  isSupported: false,
  hasHandle: false,
  permission: null,
  syncing: false,
  lastSynced: null,
  fileName: null,
  error: null,
};

const FileSyncContext = createContext<FileSyncContextValue>({
  ...DEFAULT_STATE,
  pickFile: async () => null,
  confirmSelection: async () => {},
  syncNow: async () => {},
  requestReconnect: async () => {},
  forget: async () => {},
});

/**
 * Single source of truth for the persisted save-file handle, mirroring
 * OfflineContext: shared by the upload page (initial pick + character
 * choice), a toast that asks for one click to reconnect on a new session
 * (SaveSyncReconnect), and a persistent options-page control
 * (SaveSyncSettings) — so all three always agree on sync status.
 */
export function FileSyncProvider({ children }: { children: React.ReactNode }) {
  const pickerDescription = useT().site.saveSync.filePickerDescription;
  const { load } = useSave();
  // While the hunter comes live from PPSSPP, the file (only as new as the
  // game's last save) mustn't replace it.
  const linked = usePpssppLink().status === "linked";
  const linkedRef = useRef(linked);
  linkedRef.current = linked;
  const [state, setState] = useState<FileSyncState>(DEFAULT_STATE);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const rerunRef = useRef(false);
  const pickingRef = useRef(false);
  // Counts picks, and forgetting: a slow write is only its own pick's.
  const pickRef = useRef(0);

  // Merges a partial update, returning the same object when nothing changed so
  // routine focus/visibility checks don't re-render every consumer.
  const patchState = useCallback((patch: Partial<FileSyncState>) => {
    setState((s) =>
      (Object.keys(patch) as (keyof FileSyncState)[]).every((k) => s[k] === patch[k])
        ? s
        : { ...s, ...patch },
    );
  }, []);

  const applyResult = useCallback(
    (record: FileHandleRecord, result: WorkerResult) => {
      if (record.characterIndex == null || linkedRef.current) return;
      const character = result.characters[record.characterIndex];
      if (!character) {
        setState((s) => ({
          ...s,
          error: { code: "hunterMissing" },
        }));
        return;
      }
      load(saveFromCharacter(character, record.region, record.characterIndex));
    },
    [load],
  );

  const syncOnce = useCallback(async () => {
    const record = await getHandleRecord();
    if (!record) {
      patchState({ hasHandle: false, permission: null, fileName: null });
      return;
    }

    let permission: PermissionState;
    try {
      permission = await record.handle.queryPermission({ mode: "read" });
    } catch {
      permission = "denied";
    }
    patchState({ hasHandle: true, fileName: record.handle.name, permission });
    if (permission !== "granted") return;

    try {
      const file = await record.handle.getFile();
      if (file.lastModified === record.lastModified) {
        // Unchanged file: only the "last synced" time moves. No syncing flag
        // flip for this cheap check, so it's a single update.
        patchState({ lastSynced: Date.now() });
        return;
      }
      patchState({ syncing: true, error: null });
      const buffer = await file.arrayBuffer();
      const result = await parseSaveBuffer(buffer, record.region as Region);
      await patchHandleRecord({ lastModified: file.lastModified });
      // error was already cleared when syncing started; applyResult may set a
      // new one, so it must run after this update or the message is lost.
      setState((s) => ({ ...s, syncing: false, lastSynced: Date.now() }));
      applyResult(record, result);
    } catch (err) {
      setState((s) => ({
        ...s,
        syncing: false,
        error: errorFrom("syncFailed", err),
      }));
    }
  }, [applyResult, patchState]);

  /**
   * Serialized entry point for syncing. Tab return fires both `focus` and
   * `visibilitychange`, and a permission prompt closing fires `focus` while
   * requestReconnect is about to sync too, so calls overlap. Overlapping
   * calls join the in-flight run and schedule one more pass after it (cheap:
   * an unchanged file is skipped by lastModified), so a request made after
   * permission changed is never dropped. Skipped entirely while the picker is
   * replacing the stored handle, so a sync can't act on the old record.
   */
  const runSync = useCallback((): Promise<void> => {
    if (pickingRef.current) return Promise.resolve();
    if (inFlightRef.current) {
      rerunRef.current = true;
      return inFlightRef.current;
    }
    const run = (async () => {
      try {
        do {
          rerunRef.current = false;
          await syncOnce();
        } while (rerunRef.current && !pickingRef.current);
      } finally {
        inFlightRef.current = null;
      }
    })();
    inFlightRef.current = run;
    return run;
  }, [syncOnce]);

  const pickFile = useCallback(
    async (region: Region): Promise<FilePickResult | null> => {
      if (typeof window === "undefined" || !window.showOpenFilePicker) return null;
      setState((s) => ({ ...s, error: null }));
      pickingRef.current = true;
      try {
        // Call the picker first, while the click's user activation is fresh.
        const [handle] = await window.showOpenFilePicker({
          types: [
            {
              description: pickerDescription,
              accept: { "application/octet-stream": [".bin", ".BIN"] },
            },
          ],
          excludeAcceptAllOption: false,
          multiple: false,
        });
        const file = await handle.getFile();
        const pick = ++pickRef.current;
        const remember = (async () => {
          // A sync that started before the click is still working on the old
          // record; let it finish before the record is replaced.
          await inFlightRef.current;
          if (pickRef.current !== pick) return false;
          await setHandleRecord({
            handle,
            region,
            lastModified: file.lastModified,
            characterIndex: null,
          });
          setState((s) => ({
            ...s,
            hasHandle: true,
            permission: "granted",
            fileName: handle.name,
            lastSynced: Date.now(),
            error: null,
          }));
          return true;
        })().catch((err) => {
          // Remembering the file is only for syncing on later visits. When
          // it fails, the previous file's record mustn't stay: it would be
          // synced, and given this file's hunter slot, on the next visit.
          console.warn("Could not remember the save file for syncing", err);
          // Another file's record by now.
          if (pickRef.current !== pick) return false;
          clearHandleRecord().catch(() => {});
          setState((s) => ({ ...s, hasHandle: false, permission: null, fileName: null }));
          return false;
        });
        // Syncs stay off until the record is replaced, so none acts on the
        // previous file's record meanwhile.
        void remember.then(() => {
          if (pickRef.current === pick) pickingRef.current = false;
        });
        // The file is read straight away, while the handle is stored. A
        // Chrome profile's IndexedDB can break so that it never answers
        // (incognito's fresh one works), so nothing on the page waits for this:
        // the hunter's slot is stored whenever the write lands.
        const remembered = remember.then((stored) => stored && pickRef.current === pick);
        return { file, handle, remembered };
      } catch (err) {
        pickingRef.current = false;
        if (err instanceof DOMException && err.name === "AbortError") return null;
        setState((s) => ({
          ...s,
          error: errorFrom("openFailed", err),
        }));
        return null;
      }
    },
    [pickerDescription],
  );

  const confirmSelection = useCallback(async (characterIndex: number, region: Region) => {
    // Store the region the hunter was actually loaded with: the select may
    // have changed since the file was picked.
    await patchHandleRecord({ characterIndex, region });
  }, []);

  const requestReconnect = useCallback(async () => {
    const record = await getHandleRecord();
    if (!record) return;
    try {
      const permission = await record.handle.requestPermission({ mode: "read" });
      setState((s) => ({ ...s, permission }));
      if (permission === "granted") await runSync();
    } catch (err) {
      setState((s) => ({
        ...s,
        error: errorFrom("permissionFailed", err),
      }));
    }
  }, [runSync]);

  const forget = useCallback(async () => {
    pickRef.current++;
    pickingRef.current = false;
    await clearHandleRecord();
    // Browser support doesn't change by forgetting the file; keep it so the
    // picker UI and focus listener stay active.
    setState((s) => ({ ...DEFAULT_STATE, isSupported: s.isSupported }));
  }, []);

  useEffect(() => {
    const supported = fileHandleSupported();
    setState((s) => ({ ...s, isSupported: supported }));
    if (supported) void runSync();
    // Only run once on mount — runSync is stable but re-checking permission
    // belongs to the visibility listener below, not every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!state.isSupported) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void runSync();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [state.isSupported, runSync]);

  const value = useMemo(
    () => ({
      ...state,
      pickFile,
      confirmSelection,
      syncNow: runSync,
      requestReconnect,
      forget,
    }),
    [state, pickFile, confirmSelection, runSync, requestReconnect, forget],
  );

  return <FileSyncContext.Provider value={value}>{children}</FileSyncContext.Provider>;
}

export function useFileSync() {
  return useContext(FileSyncContext);
}
