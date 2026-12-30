"use client";

/**
 * /compare/: up to four weapons, of any types, side by side (CompareTable).
 * The picks are kept in the browser (compare-store) and added here or with
 * the Compare button on each weapon's page. A link carries them as
 * `?w=<type>/<slug>,…`, which replaces the stored picks when it's opened.
 */
import { useCallback, useEffect, useState } from "react";
import Card from "@/components/Card";
import CardBox from "@/components/CardBox";
import { useT } from "@/context/LanguageContext";
import { useToast } from "@/context/ToastContext";
import { cn } from "@/lib/cn";
import { MAX_PICKS, parsePicks, picksKey, useComparePicks } from "@/lib/compare-store";
import type { WeaponRef } from "@/lib/damage-store";
import { pressable, textButton } from "@/styles/set-builder";
import WeaponPicker from "../damage/WeaponPicker";
import { PanelTitle } from "../set-builder/ArmorSetView";
import Sheet from "../set-builder/Sheet";
import { usePickedWeapons } from "./compare-state";
import CompareTable from "./CompareTable";

const PARAM = "w";
/** The history state key under which this page notes the picks it wrote into the address. */
const STAMP = "comparePicks";
const NONE: WeaponRef[] = [];

/** The address with the picks in it, their slashes and commas left readable. */
function addressWith(key: string): string {
  const url = new URL(location.href);
  if (key) url.searchParams.set(PARAM, key);
  else url.searchParams.delete(PARAM);
  const search = url.search.replace(
    new RegExp(`([?&]${PARAM}=)([^&]*)`),
    (_, name: string, value: string) => name + value.replace(/%2F/gi, "/").replace(/%2C/gi, ","),
  );
  return url.pathname + search + url.hash;
}

export default function CompareClient() {
  const t = useT();
  const tc = t.compare;
  const { toast } = useToast();
  const picks = useComparePicks();
  const refs = picks.picks ?? NONE;
  const weapons = usePickedWeapons(refs);
  const [picking, setPicking] = useState(false);
  const close = useCallback(() => setPicking(false), []);
  const [linkRead, setLinkRead] = useState(false);

  // A shared link's weapons replace the stored ones, once. Not picks this
  // page wrote into the address itself: coming Back to them would undo what
  // was added since (from a weapon page's Compare button).
  const { replace } = picks;
  useEffect(() => {
    const linked = new URLSearchParams(location.search).get(PARAM);
    const stamped = (history.state as Record<string, unknown> | null)?.[STAMP];
    if (linked !== null && linked !== stamped) replace(parsePicks(linked));
    setLinkRead(true);
  }, [replace]);

  // The address follows the picks, so a reload or a copied URL keeps them.
  const key = picksKey(refs);
  useEffect(() => {
    if (!linkRead || picks.picks === null) return;
    const next = addressWith(key);
    const state = history.state as Record<string, unknown> | null;
    if (next !== location.pathname + location.search + location.hash || state?.[STAMP] !== key)
      history.replaceState({ ...state, [STAMP]: key }, "", next);
  }, [linkRead, key, picks.picks]);

  const share = async () => {
    const href = location.href;
    try {
      await navigator.clipboard.writeText(href);
      toast({ id: "compare-share", title: tc.linkCopied, message: tc.linkCopiedNote });
    } catch {
      toast({ id: "compare-share", title: tc.copyLink, message: href });
    }
  };

  return (
    <>
      <div className="flex w-full flex-col pb-[1.6rem] min-[900px]:h-full min-[900px]:pb-0">
        <CardBox className="flex-none min-[900px]:h-full">
          <Card scroll className="text-small" bodyClassName="card-py-7 gap-[1.3rem]">
            <div className="flex items-baseline justify-between gap-[1.6rem]">
              <PanelTitle>{tc.title}</PanelTitle>
              {refs.length > 0 && (
                <span className="flex gap-[1.6rem]">
                  <button
                    type="button"
                    className={cn(textButton, "text-small")}
                    onClick={() => void share()}
                  >
                    {tc.share}
                  </button>
                  <button
                    type="button"
                    className={cn(textButton, "text-small")}
                    onClick={picks.clear}
                  >
                    {tc.clear}
                  </button>
                </span>
              )}
            </div>
            {picks.picks === null ? null : refs.length === 0 ? (
              <div className="flex flex-col items-start gap-[1.2rem]">
                <p className="m-0 whitespace-normal text-white">{tc.empty}</p>
                <p className="m-0 whitespace-normal text-white/60">{tc.emptyHint}</p>
                <button
                  type="button"
                  className={cn(
                    pressable,
                    "border-2 border-stat bg-accent px-[1.6rem] py-[0.8rem] text-sub text-white shadow-[0.2rem_0.2rem_0_black]",
                  )}
                  onClick={() => setPicking(true)}
                >
                  {tc.addWeapon}
                </button>
              </div>
            ) : (
              <CompareTable
                picks={picks}
                refs={refs}
                weapons={weapons}
                onAdd={() => setPicking(true)}
              />
            )}
          </Card>
        </CardBox>
      </div>

      <Sheet open={picking} onClose={close} title={tc.addWeapon} tall>
        {refs.length >= MAX_PICKS && <p className="m-0 text-fine text-negative">{tc.full}</p>}
        <WeaponPicker
          current={refs.at(-1) ?? null}
          onPick={(ref) => {
            picks.add(ref);
            setPicking(false);
          }}
        />
      </Sheet>
    </>
  );
}
