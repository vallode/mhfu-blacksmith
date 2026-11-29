"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SaveLook } from "@/lib/hunter-look";
import type {
  AwardRecords,
  EquipSlot,
  KitchenChef,
  MonsterRecord,
  SaveEquipmentSet,
} from "@/lib/save-store";

/** One hunter, as the worker parses it; it always reads the award records (`AwardRecords`). */
export interface CharacterResult extends Required<AwardRecords> {
  name: string;
  sex: "Male" | "Female";
  /** The look picked at character creation. */
  look: SaveLook;
  zenny: number;
  /** Total play time in seconds. */
  playTime: number;
  hunterRank: number;
  /** Used equipment box slots, in box order. */
  equipBox: EquipSlot[];
  /** Equipment sets registered at the smithy, in their in-game slots. */
  equipmentSets: SaveEquipmentSet[];
  itemChest: { id: number; qty: number }[];
  itemPouch: { id: number; qty: number }[];
  /** IDs of the quests the hunter has cleared. */
  clearedQuests: number[];
  /** Monsters with a kill, capture or size record. */
  monsters: MonsterRecord[];
  /** Indexes into AWARDS (src/lib/awards.ts) of the awards the game has given the hunter. */
  awards: number[];
  /** The hunter's Felyne Chefs, in the kitchen's order. */
  kitchenChefs: KitchenChef[];
}

export interface WorkerResult {
  ok: true;
  characters: (CharacterResult | null)[];
  decrypted: boolean;
  /** The region whose keys decrypted the save (US and EU share keys, so EU reports as "us"). */
  region: Region;
}

export interface WorkerError {
  ok: false;
  error: string;
}

type WorkerMessage = WorkerResult | WorkerError;

export type Region = "us" | "eu" | "jp";

interface UseSaveWorkerReturn {
  parse: (buffer: ArrayBuffer, region: Region) => void;
  result: WorkerResult | null;
  error: string | null;
  loading: boolean;
}

export function useSaveWorker(): UseSaveWorkerReturn {
  const workerRef = useRef<Worker | null>(null);
  const [result, setResult] = useState<WorkerResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const worker = new Worker("/javascript/save-worker.js", { type: "module" });
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      setLoading(false);
      const msg = e.data;
      if (msg.ok) {
        setResult(msg);
        setError(null);
      } else {
        setError(msg.error);
        setResult(null);
      }
    };

    worker.onerror = (e) => {
      setLoading(false);
      setError(e.message ?? "Worker error");
    };

    return () => worker.terminate();
  }, []);

  const parse = useCallback((buffer: ArrayBuffer, region: Region) => {
    if (!workerRef.current) return;
    setLoading(true);
    setError(null);
    setResult(null);
    workerRef.current.postMessage({ buffer, region }, [buffer]);
  }, []);

  return { parse, result, error, loading };
}

/**
 * One-off, promise-based parse for callers that aren't React components
 * (e.g. a background sync running from a context on tab focus) and don't
 * need the persistent worker + streaming state that useSaveWorker provides.
 */
export function parseSaveBuffer(buffer: ArrayBuffer, region: Region): Promise<WorkerResult> {
  return runWorker({ buffer, region });
}

/**
 * Parses one hunter's character block as the game keeps it in RAM (plaintext,
 * the layout of a save's slot), as read from PPSSPP. The result has one
 * character.
 */
export function parseHunterBlock(buffer: ArrayBuffer, region: Region): Promise<WorkerResult> {
  return runWorker({ buffer, region, block: true });
}

function runWorker(message: {
  buffer: ArrayBuffer;
  region: Region;
  block?: boolean;
}): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker("/javascript/save-worker.js", { type: "module" });
    worker.onmessage = (e: MessageEvent<WorkerMessage>) => {
      worker.terminate();
      const msg = e.data;
      if (msg.ok) resolve(msg);
      else reject(new Error(msg.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message ?? "Worker error"));
    };
    worker.postMessage(message, [message.buffer]);
  });
}
