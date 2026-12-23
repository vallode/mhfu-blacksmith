"use client";

import { useEffect, useRef, useState } from "react";
import type { ArmorSet, SearchData, SearchQuery } from "@/lib/set-search";
import type { BonusSkill } from "@/lib/skill-reach";
import type { SetSearchRequest, SetSearchResponse } from "@/workers/set-search.worker";

export interface BonusSkillsState {
  /** The skills the set's free slots could add; null while checking (or idle). */
  skills: BonusSkill[] | null;
  checking: boolean;
  /** The check failed (in English, for the console). */
  error: string | null;
}

/** Finished checks by query and set, so stepping back to a set shows them at once. */
const cache = new Map<string, BonusSkill[]>();
const CACHE_SIZE = 128;

function remember(key: string, skills: BonusSkill[]) {
  cache.delete(key);
  cache.set(key, skills);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
}

/**
 * The skills the shown result's free slots could add (lib/skill-reach.ts's
 * bonusSkills), checked in a worker of their own while `active`, one set at
 * a time: only the set on show is checked, never all the results. Checks of
 * sets stepped past still finish and are kept, so stepping back is instant.
 */
export function useBonusSkills(
  data: SearchData | null,
  query: SearchQuery | null,
  set: Pick<ArmorSet, "pieces" | "totals"> | null,
  active: boolean,
): BonusSkillsState {
  const key =
    query && set
      ? `${JSON.stringify(query)}|${set.pieces.map((p) => p.id).join()}|${JSON.stringify(set.totals)}`
      : null;
  const [, setDone] = useState(0);
  /** Failed checks: key -> the error's message. */
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const fail = (keys: string[], message: string) =>
    setErrors((prev) => new Map([...prev, ...keys.map((k) => [k, message] as const)]));
  const worker = useRef<Worker | null>(null);
  /** Checks posted and not yet answered, by id. */
  const posted = useRef(new Map<number, string>());
  const ids = useRef(0);

  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
    },
    [],
  );

  // The data changed: the worker has the old one.
  useEffect(() => {
    worker.current?.terminate();
    worker.current = null;
    posted.current.clear();
  }, [data]);

  useEffect(() => {
    if (!active || !data || !query || !set || !key) return;
    if (cache.has(key) || [...posted.current.values()].includes(key)) return;
    let w = worker.current;
    if (!w) {
      w = new Worker(new URL("../workers/set-search.worker.ts", import.meta.url));
      w.postMessage({ type: "init", data } satisfies SetSearchRequest);
      worker.current = w;
      const own = w;
      w.onmessage = (event: MessageEvent<SetSearchResponse>) => {
        const msg = event.data;
        const done = posted.current.get(msg.id);
        if (done === undefined) return;
        if (msg.type === "bonus") remember(done, msg.skills);
        else if (msg.type === "error") fail([done], msg.error);
        else return;
        posted.current.delete(msg.id);
        setDone((n) => n + 1);
      };
      w.onerror = (event) => {
        if (worker.current !== own) return;
        own.terminate();
        worker.current = null;
        const keys = [...posted.current.values()];
        posted.current.clear();
        const message = event.message || "Worker failed";
        // Every check the worker had, not just the last: none will answer.
        if (keys.length) fail(keys, message);
      };
    }
    const id = ++ids.current;
    posted.current.set(id, key);
    w.postMessage({
      type: "bonus",
      id,
      query,
      pieces: set.pieces.map((p) => p.id),
      totals: set.totals,
    } satisfies SetSearchRequest);
    // `key` stands for the query and set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, data, key]);

  const skills = key ? (cache.get(key) ?? null) : null;
  const failed = !!key && errors.has(key) && !skills;
  return {
    skills,
    checking: !!key && active && !skills && !failed,
    error: failed ? errors.get(key)! : null,
  };
}
