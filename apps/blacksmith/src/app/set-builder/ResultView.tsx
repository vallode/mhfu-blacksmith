"use client";

/**
 * A search result, laid out for a phone first: the "◀ Set 1  1/60 ▶"
 * selector, defence and resistances in a strip, the weapon and pieces as
 * big rows with their jewels under them, then [Activate Skill]. Swipe or use
 * the arrows to step through the sets. Tapping a piece opens its sheet: its
 * stats, swaps that keep the skills, the slot's other pieces (choosing one
 * locks it and searches again), and Always use / Never use (lock and exclude
 * for the next search). Tapping the weapon suggests weapons with its slots,
 * or finds any weapon of a class by name (WeaponSuggestions).
 *
 * Sets that differ from a better one in one piece are its variants
 * (lib/set-variants.ts): the arrows step over them, and a list under the
 * selector shows them. After the skills, with a plus, the skills the set's
 * free slots could add (useBonusSkills): tapping one adds it and searches again.
 */
import { useRef, useState } from "react";
import Link from "next/link";
import Icon from "@/components/Icon";
import type { BonusSkillsState } from "@/hooks/useBonusSkills";
import type { BonusSkill } from "@/lib/skill-reach";
import type { ArmorSlot } from "@/lib/constants";
import { useGameText, useLocale, useT } from "@/context/LanguageContext";
import { cn } from "@/lib/cn";
import { ARMOR_SLOTS, type WeaponType } from "@/lib/constants";
import { damageMitigation } from "@/lib/defense";
import { readLastWeapon } from "@/lib/last-weapon";
import { usedSlots } from "@/lib/set-build";
import { differingPieces } from "@/lib/set-variants";
import type { QuestProgress } from "@/lib/quest-progress";
import type { ArmorSet, DecoBin, Piece, SearchQuery, SortKey } from "@/lib/set-search";
import { pressable, primaryButton, resultRow, secondaryButton } from "@/styles/set-builder";
import * as ui from "@/styles/settings";
import { binLabel, SetHeader } from "./ArmorSetView";
import { PiecePicker } from "./Pickers";
import SlotPips from "./SlotPips";
import { weaponTypesFor } from "@/lib/weapon-suggest";
import SetModel from "./SetModel";
import SetWishlistButton from "./SetWishlistButton";
import Sheet from "./Sheet";
import type { OwnedArmorMode } from "./SearchOptions";
import WeaponSuggestions from "./WeaponSuggestions";

/** Search actions on a result's pieces: use one in every set, or leave it out. */
export interface PieceActions {
  isLocked: (piece: Piece) => boolean;
  /** Lock the piece, or unlock it if it's locked. */
  onLock: (piece: Piece) => void;
  /** Lock the piece in its slot (in place of any other locked there). */
  onUse: (piece: Piece) => void;
  onExclude: (piece: Piece) => void;
}

const ELEMENTS = ["fire", "water", "thunder", "ice", "dragon"] as const;

/** Each element's resistance name, in the status messages. */
const RES_KEYS = {
  fire: "fireRes",
  water: "waterRes",
  thunder: "thunderRes",
  ice: "iceRes",
  dragon: "dragonRes",
} as const;

const rarityColor = (rarity?: number) =>
  rarity ? `var(--color-rarity-${Math.min(10, Math.max(4, rarity))})` : undefined;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const resColor = (n: number) => (n > 0 ? "text-positive" : n < 0 ? "text-negative" : "text-white");

/**
 * Horizontal swipes on the element step the set. Not those in a sheet it
 * opens: React passes a portal's touches up to the element too.
 */
function useSwipe(onStep: (by: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent) => {
      if (!e.currentTarget.contains(e.target as Node)) {
        start.current = null;
        return;
      }
      const t = e.touches[0];
      start.current = { x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const s = start.current;
      start.current = null;
      if (!s) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - s.x;
      // Mostly sideways and far enough: a swipe, not a scroll or a tap.
      if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(t.clientY - s.y)) {
        onStep(dx < 0 ? 1 : -1);
      }
    },
  };
}

export default function ResultView({
  set,
  index,
  count,
  onStep,
  action,
  weaponSlots,
  hunterType,
  sex,
  progress,
  pieces,
  wantedTrees,
  ownedArmor,
  isOwned,
  weaponClass,
  onWeaponClass,
  sort,
  wanted,
  actions,
  variants,
  bonus,
  onAddSkill,
  children,
}: {
  set: ArmorSet;
  /** The set's place among the results, counting a set and its variants once. */
  index: number;
  count: number;
  onStep: (by: 1 | -1) => void;
  /** A button beside Add to wishlist (edit this set). */
  action?: React.ReactNode;
  weaponSlots: number;
  hunterType: SearchQuery["hunterType"];
  sex: SearchQuery["sex"];
  /** The search's quest progress, for the weapon suggestions and piece lists. */
  progress: QuestProgress | null;
  /** Every armor piece, for a piece's sheet to offer the slot's others. */
  pieces: Piece[];
  /** The wanted skill trees, which the piece lists sort by. */
  wantedTrees: string[];
  ownedArmor: OwnedArmorMode;
  /** Only with a save loaded. */
  isOwned?: (p: Piece) => boolean;
  /** The weapon class chosen for the suggestions (kept with the form), if any. */
  weaponClass: WeaponType | null;
  onWeaponClass: (type: WeaponType) => void;
  /** What the sets are sorted by, highlighted in the status strip. */
  sort?: SortKey;
  /** The wanted skills, highlighted under [Activate Skill]. */
  wanted: string[];
  actions: PieceActions;
  /**
   * The set's group (lib/set-variants.ts): `sets` is its leader, then its
   * variants; `current` is the one shown. Omitted for a set without variants.
   */
  variants?: { sets: ArmorSet[]; current: number; onPick: (member: number) => void };
  /** The skills the set's free slots could add. */
  bonus: BonusSkillsState;
  /** Add a skill to the wanted ones (in place of its tree's) and search again. */
  onAddSkill: (name: string) => void;
  /** Notes under the selector bar (the search stopped early). */
  children?: React.ReactNode;
}) {
  const text = useT().setBuilder;
  const [picked, setPicked] = useState<{ piece: Piece; index: number } | null>(null);
  const [weaponsOpen, setWeaponsOpen] = useState(false);
  // The weapon class suggested: the last one chosen in the sheet, else the
  // last browsed on the site, if the hunter type uses it.
  // (Results only render in the browser, after a search, so storage is there.)
  const chosenType = weaponClass ?? readLastWeapon();
  const classes = weaponTypesFor(hunterType);
  const weaponType = classes.includes(chosenType) ? chosenType : classes[0];
  const swipe = useSwipe(onStep);
  return (
    <div className="flex flex-col gap-[1.2rem]">
      <SetHeader index={index} count={count} variant={variants?.current} onStep={onStep} />
      {variants && variants.sets.length > 1 && <VariantList {...variants} number={index + 1} />}
      {children}
      <div className="flex flex-col gap-[1.2rem]" {...swipe}>
        <StatusStrip set={set} sort={sort} />
        <PieceRows
          set={set}
          weaponSlots={weaponSlots}
          weaponType={weaponType}
          isLocked={actions.isLocked}
          onPiece={(piece, i) => setPicked({ piece, index: i })}
          onWeapon={() => setWeaponsOpen(true)}
        />
        <div className="flex flex-col gap-[0.6rem]">
          <h3 className="m-0 text-sub font-normal text-stat">{text.setView.activeSkills}</h3>
          <SkillLine set={set} wanted={wanted} bonus={bonus.skills} onAdd={onAddSkill} />
        </div>
      </div>
      {/* Inline when they fit; otherwise the wishlist keeps its label on its own
          line and the other two share a full second row. */}
      <div className="flex flex-wrap gap-[0.8rem]">
        <SetWishlistButton set={set} main className="min-w-min" />
        <div className="flex min-w-fit flex-1 gap-[0.8rem]">
          {action}
          <SetModel
            variant="button"
            pieces={set.pieces}
            sex={sex === "Female" ? "female" : "male"}
            label={text.setView.setNumber(index + 1)}
          />
        </div>
      </div>
      <PieceSheet
        piece={picked?.piece ?? null}
        alternatives={picked ? (set.alternatives[picked.index] ?? []) : []}
        set={set}
        actions={actions}
        onClose={() => setPicked(null)}
        picker={
          picked && (
            <PiecePicker
              embedded
              slot={picked.piece.slot as ArmorSlot}
              pieces={pieces}
              current={picked.piece}
              hunter={{ hunterType, sex }}
              wanted={wantedTrees}
              questLimit={progress}
              ownedArmor={ownedArmor}
              isOwned={isOwned}
              onPick={(p) => {
                if (p && p.id !== picked.piece.id) actions.onUse(p);
                setPicked(null);
              }}
              onClose={() => setPicked(null)}
            />
          )
        }
      />
      <WeaponSuggestions
        open={weaponsOpen}
        onClose={() => setWeaponsOpen(false)}
        type={weaponType}
        onType={onWeaponClass}
        hunterType={hunterType}
        slots={usedSlots(set, "weapon")}
        progress={progress}
      />
    </div>
  );
}

/** Defence, big, over the damage it takes off, then the five resistances as element icons, then free slots. */
function StatusStrip({
  set,
  sort,
}: {
  set: Pick<ArmorSet, "defence" | "res" | "freeSlots">;
  sort?: SortKey;
}) {
  const text = useT().setBuilder;
  const { formatNumber } = useLocale();
  return (
    <div className="flex items-center gap-[1.4rem]">
      <div className="flex flex-none flex-col items-start leading-none">
        <span className="flex items-center gap-[0.4rem] text-fine text-parchment">
          <img src="/images/defence.png" alt="" className="size-[1.6rem] pixelated" />
          {text.result.def}
        </span>
        <span
          className={cn(
            "text-[2.8rem] text-shadow-[0.15rem_0.15rem_black]",
            sort === "defence" ? "text-stat" : "text-white",
          )}
        >
          {formatNumber(set.defence)}
        </span>
        <span className="mt-[0.4rem] text-fine whitespace-nowrap text-parchment">
          {text.status.mitigation}:{" "}
          <span className="text-white">
            {text.status.percent(formatNumber(damageMitigation(set.defence)))}
          </span>
        </span>
      </div>
      <ul
        className="m-0 grid min-w-0 flex-1 list-none grid-cols-5 gap-[0.4rem] p-0"
        aria-label={text.result.resistances}
      >
        {ELEMENTS.map((el, i) => (
          <li
            key={el}
            className={cn(
              "flex flex-col items-center gap-[0.2rem] py-[0.2rem]",
              sort === el && "bg-stat/15 outline outline-stat/60",
            )}
          >
            <img
              src={`/images/${el}.png`}
              alt={text.status[RES_KEYS[el]]}
              className="size-[1.6rem] pixelated"
            />
            <span className={cn("text-fine leading-none", resColor(set.res[i]))}>
              {signed(set.res[i])}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-none flex-col items-end leading-none">
        <span className="text-fine text-parchment">{text.result.free}</span>
        <span className={cn("text-sub", sort === "slots" ? "text-stat" : "text-white")}>
          {set.freeSlots}
        </span>
      </div>
    </div>
  );
}

/** Decorations in a bin, with repeats counted: "Fierce Jewel ×2". */
function decoSummary(set: Pick<ArmorSet, "decorations">, bin: DecoBin) {
  const counts = new Map<string, { name: string; color?: string; n: number }>();
  for (const { deco, bin: b } of set.decorations) {
    if (b !== bin) continue;
    const c = counts.get(deco.name) ?? { name: deco.name, color: deco.color, n: 0 };
    c.n++;
    counts.set(deco.name, c);
  }
  return [...counts.values()];
}

function DecoLine({ set, bin }: { set: Pick<ArmorSet, "decorations">; bin: DecoBin }) {
  const game = useGameText();
  const decos = decoSummary(set, bin);
  if (decos.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-[1rem] text-fine text-white/65">
      {decos.map((d) => (
        <span key={d.name} className="flex items-center">
          <Icon type="decoration" size="mini" color={d.color} className="mr-[0.2rem] scale-75" />
          {game.name("decoration", d.name)}
          {d.n > 1 && <span className="ml-[0.4rem] text-white/45">×{d.n}</span>}
        </span>
      ))}
    </span>
  );
}

/**
 * The weapon and pieces as full-width rows (5.2rem+ tall, easy to tap):
 * icon, name and its jewels under it, slots at the right.
 */
function PieceRows({
  set,
  weaponSlots,
  weaponType,
  isLocked,
  onPiece,
  onWeapon,
}: {
  set: ArmorSet;
  weaponSlots: number;
  weaponType: WeaponType;
  isLocked: (p: Piece) => boolean;
  onPiece: (p: Piece, index: number) => void;
  onWeapon: () => void;
}) {
  const t = useT();
  const text = t.setBuilder;
  const game = useGameText();
  const row = resultRow;
  return (
    <ul className="m-0 list-none p-0">
      <li>
        <button
          type="button"
          className={cn(pressable, row, decoSummary(set, "weapon").length === 0 && "min-h-[4rem]")}
          aria-haspopup="dialog"
          onClick={onWeapon}
        >
          <Icon type={weaponType} size="mini" alt="" className="mr-0" />
          <span className="flex min-w-0 flex-col gap-[0.2rem]">
            <span className="text-small text-white/55">
              <span aria-hidden="true">{text.setView.weapon}</span>
              <span className="sr-only">{text.result.weaponRow}</span>
            </span>
            <DecoLine set={set} bin="weapon" />
          </span>
          <SlotPips
            total={weaponSlots}
            decorations={set.decorations}
            bin="weapon"
            className="text-sub"
          />
        </button>
      </li>
      {ARMOR_SLOTS.map((slot) => {
        const i = set.pieces.findIndex((p) => p.slot === slot);
        const p = set.pieces[i];
        if (!p) return null;
        const locked = isLocked(p);
        const alts = set.alternatives[i]?.length ?? 0;
        const name = game.name("armor", p.name);
        return (
          <li key={slot}>
            <button
              type="button"
              className={cn(pressable, row)}
              aria-label={text.result.pieceLabel(binLabel(t, slot), name, locked)}
              onClick={() => onPiece(p, i)}
            >
              <Icon type={slot} size="mini" rarity={p.rarity} alt="" className="mr-0" />
              <span className="flex min-w-0 flex-col gap-[0.2rem]">
                <span className="flex min-w-0 items-center gap-[0.8rem]">
                  <span className="truncate text-sub text-white">{name}</span>
                  {alts > 0 && (
                    <span className="flex-none text-fine text-white/40" title={text.result.swaps}>
                      +{alts}
                    </span>
                  )}
                </span>
                <span className="flex flex-wrap items-center gap-x-[1rem] gap-y-[0.2rem] empty:hidden">
                  <DecoLine set={set} bin={slot} />
                  {locked && (
                    <span className="border border-stat px-[0.4rem] text-fine leading-[1.3] text-stat">
                      {text.result.alwaysUsed}
                    </span>
                  )}
                </span>
              </span>
              <SlotPips
                total={p.slots}
                decorations={set.decorations}
                bin={slot}
                className="text-sub"
              />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** How many of the skills the set's free slots could add show before "+N more". */
const BONUS_SHOWN = 6;

/**
 * The activated skills, one to a cell like the game's Activate Skill list (a
 * wrapped line ran them together): wanted in yellow, others in white, bad in
 * red. After them, dimmed with a plus, the skills the set's free slots could
 * add (one at a time): tap one to add it to the wanted skills and search again.
 */
function SkillLine({
  set,
  wanted,
  bonus,
  onAdd,
}: {
  set: Pick<ArmorSet, "skills">;
  wanted: string[];
  /** The skills the free slots could add; null until checked. */
  bonus: BonusSkill[] | null;
  onAdd: (name: string) => void;
}) {
  const t = useT().setBuilder;
  const text = t.setView;
  const game = useGameText();
  const [open, setOpen] = useState(false);
  const extra = bonus ?? [];
  const shown = extra.slice(0, BONUS_SHOWN);
  const more = extra.length - BONUS_SHOWN;
  const cells = set.skills.length + shown.length + (more > 0 ? 1 : 0);
  if (cells === 0) {
    return <p className="m-0 text-small text-white/40">{text.noSkills}</p>;
  }
  // Lines between skills; a lone one needs none.
  const cell = cn("py-[0.4rem]", cells > 1 && "border-b border-white/10");
  return (
    <>
      <ul className={skillGrid}>
        {set.skills.map((sk) => (
          <li
            key={sk.tree}
            className={cn(
              cell,
              sk.threshold < 0
                ? "text-negative"
                : wanted.includes(sk.name)
                  ? "text-stat"
                  : "text-white/80",
            )}
          >
            {game.name("skill", sk.name)}
          </li>
        ))}
        {shown.map((b) => (
          <li key={`+${b.tree}`} className={cn(cell, "py-0")}>
            <BonusButton skill={b.skill} onAdd={onAdd} />
          </li>
        ))}
        {more > 0 && (
          <li className={cn(cell, "py-0")}>
            <button
              type="button"
              aria-haspopup="dialog"
              className={bonusButton}
              onClick={() => setOpen(true)}
            >
              {t.result.bonusMore(more)}
            </button>
          </li>
        )}
      </ul>
      <Sheet open={open} onClose={() => setOpen(false)} title={t.result.bonusTitle}>
        <ul className={skillGrid}>
          {extra.map((b) => (
            <li key={b.tree} className="border-b border-white/10">
              <BonusButton
                skill={b.skill}
                onAdd={(name) => {
                  setOpen(false);
                  onAdd(name);
                }}
              />
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}

/** The Activate Skill grid: a cell per skill, as many columns as fit. */
const skillGrid =
  "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-x-[1.6rem] p-0 text-small";

/** A dimmed cell of the Activate Skill grid that does something. */
const bonusButton = cn(pressable, "w-full py-[0.4rem] text-white/45 hover:text-white");

/** A skill the free slots could add, "+Guard +1": tap to add it and search again. */
function BonusButton({ skill, onAdd }: { skill: string; onAdd: (name: string) => void }) {
  const text = useT().setBuilder.result;
  const name = useGameText().name("skill", skill);
  return (
    <button
      type="button"
      className={bonusButton}
      aria-label={text.bonusAdd(name)}
      title={text.bonusAdd(name)}
      onClick={() => onAdd(skill)}
    >
      <span aria-hidden="true" className="text-stat/70">
        +
      </span>
      {name}
    </button>
  );
}

/**
 * A set's variants, folded under it: "4 variants", which opens a list of the
 * set and each variant by the piece it changes. Picking one shows it.
 */
function VariantList({
  sets,
  current,
  onPick,
  number,
}: {
  sets: ArmorSet[];
  current: number;
  onPick: (member: number) => void;
  /** The set's number in the selector. */
  number: number;
}) {
  const t = useT();
  const text = t.setBuilder;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const [open, setOpen] = useState(false);
  const leader = sets[0];
  return (
    <div className="flex flex-col gap-[0.6rem]">
      <button
        type="button"
        aria-expanded={open}
        className={cn(
          pressable,
          "flex min-h-[4rem] items-center gap-[0.8rem] border-b border-white/10 px-[0.6rem] text-small text-white/80",
        )}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden="true" className="w-[1.2rem] text-stat">
          {open ? "▾" : "▸"}
        </span>
        <span className="flex-1">{text.result.variants(sets.length - 1)}</span>
        {current > 0 && (
          <span className="text-fine text-white/50">
            {current}/{sets.length - 1}
          </span>
        )}
      </button>
      {open && (
        <>
          <p className={ui.note}>{text.result.variantsNote}</p>
          <ul className="m-0 flex list-none flex-col p-0">
            {sets.map((s, i) => {
              const slot = i === 0 ? undefined : differingPieces(leader, s)[0];
              const piece = slot === undefined ? undefined : s.pieces[slot];
              return (
                <li key={s.pieces.map((p) => p.id).join()}>
                  <button
                    type="button"
                    aria-current={i === current}
                    className={cn(
                      pressable,
                      "flex min-h-[4.4rem] w-full items-center gap-[0.8rem] border-b border-white/10 px-[0.4rem] text-small",
                      i === current ? "text-stat" : "text-white/80",
                    )}
                    onClick={() => onPick(i)}
                  >
                    {piece ? (
                      <Icon
                        type={piece.slot}
                        size="mini"
                        rarity={piece.rarity}
                        alt=""
                        className="mr-0 scale-75"
                      />
                    ) : (
                      <span aria-hidden="true" className="w-[2.4rem] flex-none" />
                    )}
                    <span className="flex-1 truncate">
                      {piece
                        ? text.result.variantRow(
                            binLabel(t, piece.slot),
                            game.name("armor", piece.name),
                          )
                        : text.setView.setNumber(number)}
                    </span>
                    <span className="flex-none text-fine text-white/50">
                      {text.result.defValue(formatNumber(s.defence))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** A piece's sheet: what it gives, swaps that keep the skills, its page, lock and exclude. */
function PieceSheet({
  piece: p,
  alternatives,
  set,
  actions,
  onClose,
  picker,
}: {
  piece: Piece | null;
  alternatives: Piece[];
  set: ArmorSet;
  actions: PieceActions;
  onClose: () => void;
  /** The slot's other pieces, to use one in its place. */
  picker: React.ReactNode;
}) {
  const t = useT();
  const text = t.setBuilder.result;
  const game = useGameText();
  const { formatNumber } = useLocale();
  const name = p ? game.name("armor", p.name) : "";
  const locked = p ? actions.isLocked(p) : false;
  const points = p ? Object.entries(p.points).filter(([, v]) => v !== 0) : [];
  return (
    <Sheet
      open={!!p}
      onClose={onClose}
      tall
      title={
        p && (
          <span className="flex items-center gap-[0.8rem]">
            <Icon type={p.slot} size="mini" rarity={p.rarity} className="mr-0" />
            <span className="truncate" style={{ color: rarityColor(p.rarity) }}>
              {name}
            </span>
          </span>
        )
      }
      footer={
        p && (
          <>
            <button
              type="button"
              className={cn(primaryButton, locked && "border-white/40 bg-line")}
              aria-label={locked ? text.unlockLabel(name) : text.alwaysUseLabel(name)}
              onClick={() => {
                actions.onLock(p);
                onClose();
              }}
            >
              {locked ? text.unlock : text.alwaysUse}
            </button>
            <button
              type="button"
              className={cn(secondaryButton, "hover:border-negative hover:text-negative")}
              aria-label={text.neverUseLabel(name)}
              onClick={() => {
                actions.onExclude(p);
                onClose();
              }}
            >
              {text.neverUse}
            </button>
          </>
        )
      }
    >
      {p && (
        <>
          <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-[1.6rem] gap-y-[0.6rem] text-small">
            <dt className="text-stat">{text.defense}</dt>
            <dd className="m-0 text-white">{formatNumber(p.defence)}</dd>
            <dt className="text-stat">{text.slots}</dt>
            <dd className="m-0">
              <SlotPips total={p.slots} decorations={set.decorations} bin={p.slot} />
            </dd>
            <dt className="text-stat">{text.skills}</dt>
            <dd className="m-0 flex flex-wrap gap-x-[1.2rem]">
              {points.length === 0 && "-"}
              {points.map(([tree, v]) => (
                <span key={tree} className={v < 0 ? "text-negative" : "text-white"}>
                  {game.name("skill", tree)} {signed(v)}
                </span>
              ))}
            </dd>
            <dt className="text-stat">{text.jewels}</dt>
            <dd className="m-0">
              {decoSummary(set, p.slot).length ? <DecoLine set={set} bin={p.slot} /> : "-"}
            </dd>
          </dl>
          {alternatives.length > 0 && (
            <div className="flex flex-col gap-[0.6rem]">
              <span className={ui.statusLabel}>{text.swapsTitle}</span>
              <p className={ui.note}>{t.setBuilder.setView.alternativesNote}</p>
              <ul className="m-0 flex list-none flex-col p-0">
                {alternatives.map((a) => (
                  <li key={a.id}>
                    <Link
                      href={a.href}
                      prefetch={false}
                      className={cn(
                        pressable,
                        "flex min-h-[4.4rem] items-center gap-[0.8rem] border-b border-white/10 px-[0.4rem] text-small",
                      )}
                    >
                      <Icon type={a.slot} size="mini" rarity={a.rarity} className="mr-0 scale-75" />
                      <span className="flex-1 truncate">{game.name("armor", a.name)}</span>
                      <span className="text-fine text-white/50">
                        {text.defValue(formatNumber(a.defence))}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Link
            href={p.href}
            prefetch={false}
            className="text-small text-white/70 underline hover:text-white"
          >
            {text.openPage(name)}
          </Link>
          <div className="flex flex-col gap-[0.6rem] border-t border-white/15 pt-[1.2rem]">
            <span className={ui.statusLabel}>{text.otherPiece(binLabel(t, p.slot))}</span>
            <p className={ui.note}>{text.otherPieceNote}</p>
          </div>
          {picker}
        </>
      )}
    </Sheet>
  );
}
