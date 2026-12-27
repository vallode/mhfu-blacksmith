"use client";

import { useT } from "@/context/LanguageContext";
import { cn } from "@/lib/cn";
import { modelOverlay, modelPanel, modelPanelButton, modelTopLeft } from "@/styles/model";

export interface HitzonePart {
  /** The data's part id ("front-legs"). */
  name: string;
  /** The part's name in the site's language. */
  label: string;
  /** `var(--color-hitbox-N)`. */
  color: string;
}

/** A break reward in the legend: its highlight key and name (in the site's language). */
export interface HitzoneBreak {
  key: string;
  name: string;
}

/** A switch over the model: the attack hitboxes', or the size hunter's. */
export interface ModelSwitch {
  show: boolean;
  onShowChange: (show: boolean) => void;
}

/** A colour the attack hitboxes take: physical, or an element (in the site's language). */
export interface AttackKind {
  /** `var(--color-attack…)`. */
  color: string;
  label: string;
}

interface Props {
  /** Hitzone parts that have hitboxes; with none, there is no hitbox switch. */
  parts: HitzonePart[];
  /** Breakable parts, listed under the hitzone parts. */
  breaks?: HitzoneBreak[];
  show: boolean;
  onShowChange: (show: boolean) => void;
  /** The part picked in the legend (a tap on phones), highlighted until picked again. */
  pinned: string | null;
  onPin: (part: string | null) => void;
  /** A part hovered or focused in the legend; null when it leaves. */
  onHover: (part: string | null) => void;
  /** The attack hitboxes' switch, and while they show, a legend of their colours. */
  attacks?: ModelSwitch & { kinds: AttackKind[] };
  /** The switch for the hunter standing beside the monster for its size. */
  hunter?: ModelSwitch;
}

/**
 * Over a monster's 3D model: a switch for its hitboxes and, while they show,
 * a legend of the hitzone parts in their colours, then its breakable parts.
 * Hovering or focusing an entry highlights its hitboxes; clicking pins it.
 * Next to the hitbox switch, one for its attack hitboxes (with a legend of
 * their colours while they show) and one for the hunter beside it. The
 * switches go in the viewer's `controls`, beside its motion controls.
 */
export function HitzoneSwitches({
  parts,
  show,
  onShowChange,
  attacks,
  hunter,
}: Pick<Props, "parts" | "show" | "onShowChange" | "attacks" | "hunter">) {
  const t = useT().monsters.hitzones;
  return (
    <div className="flex flex-col items-start gap-2">
      {parts.length > 0 && (
        <Switch on={show} onChange={onShowChange}>
          {t.show}
        </Switch>
      )}
      {attacks?.show && attacks.kinds.length > 0 && (
        <ul aria-label={t.attackLegend} className={cn(modelPanel, "flex flex-col")}>
          {attacks.kinds.map((kind) => (
            <li key={kind.color} className="flex items-center gap-[0.6rem] text-parchment">
              <span
                aria-hidden
                className="size-[1rem] shrink-0"
                style={{ backgroundColor: kind.color }}
              />
              {kind.label}
            </li>
          ))}
        </ul>
      )}
      {attacks && (
        <Switch on={attacks.show} onChange={attacks.onShowChange}>
          {t.attackBoxes}
        </Switch>
      )}
      {hunter && (
        <Switch on={hunter.show} onChange={hunter.onShowChange}>
          {t.hunter}
        </Switch>
      )}
    </div>
  );
}

/** The legend of hitzone parts and breaks, in the viewer's top-left corner while hitboxes show. */
export function HitzoneLegend({
  parts,
  breaks = [],
  show,
  pinned,
  onPin,
  onHover,
}: Pick<Props, "parts" | "breaks" | "show" | "pinned" | "onPin" | "onHover">) {
  const { hitzones: t, breaks: breakText } = useT().monsters;
  if (!show || parts.length === 0) return null;
  return (
    <ul
      aria-label={t.legend}
      className={cn(modelPanel, modelOverlay, modelTopLeft, "flex flex-col")}
      onPointerLeave={() => onHover(null)}
    >
      {parts.map((part) => (
        <LegendEntry key={part.name} id={part.name} pinned={pinned} onPin={onPin} onHover={onHover}>
          <span
            aria-hidden
            className="size-[1rem] shrink-0"
            style={{ backgroundColor: part.color }}
          />
          {part.label}
        </LegendEntry>
      ))}
      {breaks.length > 0 && (
        <li aria-hidden className="mt-[0.4rem] text-gold">
          {breakText.legend}
        </li>
      )}
      {breaks.map((b) => (
        <LegendEntry key={b.key} id={b.key} pinned={pinned} onPin={onPin} onHover={onHover}>
          <span aria-hidden className="w-[1rem] shrink-0 text-center text-gold">
            ◆
          </span>
          <span className="sr-only">{breakText.legendPrefix}</span>
          {b.name}
        </LegendEntry>
      ))}
    </ul>
  );
}

function Switch({
  on,
  onChange,
  children,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      aria-pressed={on}
      className={cn(modelPanel, modelPanelButton, on ? "text-stat" : "text-parchment")}
    >
      {children}
    </button>
  );
}

interface LegendEntryProps {
  /** The part name or break key it highlights. */
  id: string;
  pinned: string | null;
  onPin: (id: string | null) => void;
  onHover: (id: string | null) => void;
  children: React.ReactNode;
}

function LegendEntry({ id, pinned, onPin, onHover, children }: LegendEntryProps) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={pinned === id}
        onClick={() => onPin(pinned === id ? null : id)}
        onPointerEnter={(e) => e.pointerType === "mouse" && onHover(id)}
        onFocus={() => onHover(id)}
        onBlur={() => onHover(null)}
        className={cn(
          "flex cursor-pointer items-center gap-[0.6rem] text-left hover:text-white focus-visible:text-white",
          pinned === id ? "text-white underline" : "text-parchment",
        )}
      >
        {children}
      </button>
    </li>
  );
}
