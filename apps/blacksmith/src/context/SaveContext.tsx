"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getSave, setSave, clearSave, withHunterRank, type SaveData } from "@/lib/save-store";

interface SaveContextValue {
  save: SaveData | null;
  load: (data: Omit<SaveData, "savedAt">) => void;
  clear: () => void;
}

const SaveContext = createContext<SaveContextValue>({
  save: null,
  load: () => {},
  clear: () => {},
});

export function SaveProvider({ children }: { children: React.ReactNode }) {
  const [save, setSaveState] = useState<SaveData | null>(null);

  useEffect(() => {
    setSaveState(getSave());
  }, []);

  const load = useCallback((data: Omit<SaveData, "savedAt">) => {
    try {
      setSave(data);
      setSaveState(getSave());
    } catch (err) {
      // localStorage refused it (full, or the profile's storage is broken):
      // the hunter still shows for this visit, it just isn't kept.
      console.error("Could not store the hunter", err);
      // The previous hunter mustn't come back on the next page load.
      try {
        clearSave();
      } catch {}
      setSaveState(withHunterRank({ ...data, savedAt: Date.now() }));
    }
    window.dispatchEvent(new CustomEvent("mhfu:save-loaded"));
  }, []);

  const clear = useCallback(() => {
    clearSave();
    setSaveState(null);
    window.dispatchEvent(new CustomEvent("mhfu:save-loaded"));
  }, []);

  const value = useMemo(() => ({ save, load, clear }), [save, load, clear]);

  return <SaveContext.Provider value={value}>{children}</SaveContext.Provider>;
}

export function useSave() {
  return useContext(SaveContext);
}
