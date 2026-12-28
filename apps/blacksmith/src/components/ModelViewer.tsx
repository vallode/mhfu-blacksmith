"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import Loading from "@/components/Loading";
import MotionControls from "@/components/MotionControls";
import type { HunterMotion } from "@/lib/hunter";
import type { HunterOutfit } from "@/lib/hunter-armor";
import { motionLists } from "@/lib/model-viewer/motion-lists";
import type {
  CapsuleStyle,
  HunterHit,
  ModelAttack,
  ModelCapsule,
  MotionGroup,
  MotionPlayer,
  MotionState,
  ViewerHandle,
} from "@/lib/model-viewer/types";
import { useT } from "@/context/LanguageContext";
import { cn } from "@/lib/cn";
import { modelOverlay, modelPanel } from "@/styles/model";
import type { Messages } from "@/lib/i18n/messages";

export type { CapsuleStyle, ModelAttack, ModelCapsule } from "@/lib/model-viewer/types";

interface Props {
  /** URL of a .glb file. */
  src: string;
  /** Accessible description, e.g. the monster's name. */
  label: string;
  /**
   * Show the model twice, fanned out from the grip and mirrored, as the game
   * shows a pair of dual blades (each blade's file holds only one). Only when
   * the model shows alone, not held by the hunter.
   */
  pair?: boolean;
  /**
   * Lay a lance or gunlance out as the game's equipment view does, its
   * shield (`part_1`) beside it rather than over its grip (`SHIELD_APART`).
   * Only when the model shows alone, not held by the hunter.
   */
  shieldApart?: boolean;
  /** Translucent capsules over the model, e.g. a monster's hitboxes. */
  capsules?: ModelCapsule[];
  /**
   * A monster's attacks, drawn while the motion playing can hit with them.
   * With them, the motion controls list the motions that attack apart from
   * the rest (its moves), each stepped through on its own.
   */
  attacks?: ModelAttack[];
  /** Whether `attacks` are drawn (default true); the motion lists split either way. */
  showAttacks?: boolean;
  /**
   * The attacks are still loading: the motion controls wait for them, so
   * they don't show one list and then split it in two.
   */
  awaitAttacks?: boolean;
  /**
   * Switches and the like for its bottom-left corner. They share the bottom
   * edge with the motion controls while both fit, and stack above them in a
   * viewer too narrow for that.
   */
  controls?: ReactNode;
  /** How `capsules` and `attacks` are drawn (default `glow`). */
  capsuleStyle?: CapsuleStyle;
  /** Slots of a monster's motions that nothing in the game plays. */
  unusedMotions?: number[];
  /**
   * Show `src` (a weapon) in the hands of the hunter, playing this weapon
   * type's motions. If the hunter's model can't load, the weapon shows alone.
   */
  hunter?: string;
  /**
   * Show `src` (an armor piece, with `parts`: its set) worn by the hunter of
   * its sex, standing idle, in place of the default set's pieces of their
   * slots. If the hunter's model can't load, the pieces show alone. The
   * hunter takes `wear.look`, which can change while it's shown.
   */
  wear?: HunterOutfit;
  /**
   * More .glb files shown with `src`, in the same space: the rest of an
   * armor set, whose pieces all sit on the player's skeleton. One that can't
   * load is left out.
   */
  parts?: string[];
  /**
   * The model's base scale (a monster's `base_scale`): a hunter stands
   * beside it, idle, at 1/scale, as the game draws the two at size 100.
   */
  sizeHunter?: number;
  /** Whether that hunter shows (default true); toggling it keeps the camera. */
  showSizeHunter?: boolean;
}

type Status = "loading" | "ready" | "error";

/** Resolves a `var(--name)` colour against `element`; other colours pass through. */
function resolveColor(element: Element, color: string): string {
  const match = /^var\((--[\w-]+)\)$/.exec(color);
  return match ? getComputedStyle(element).getPropertyValue(match[1]!).trim() : color;
}

/** A hunter motion's name in the site's language ("Sheathed idle", "Move 3", "Attack 12"). */
function motionLabel(t: Messages, motion: HunterMotion): string {
  const m = t.equipment.model;
  switch (motion.kind) {
    case "sheathed-idle":
      return m.sheathedIdle;
    case "drawn-idle":
      return m.drawnIdle;
    case "idle":
      return m.idle;
    case "move":
      return m.moveN(motion.n);
    case "attack":
      return m.attackN(motion.n);
  }
}

/**
 * Interactive 3D view of a .glb model: drag to rotate, scroll/pinch to zoom.
 * three.js comes with `lib/model-viewer/load.ts`, imported on demand so it
 * only loads on pages that show a model; this component keeps to React:
 * props, status, the motion controls and the hit notice.
 */
export default function ModelViewer({
  src,
  label,
  pair = false,
  shieldApart = false,
  capsules,
  attacks,
  showAttacks = true,
  awaitAttacks = false,
  capsuleStyle = "glow",
  unusedMotions,
  hunter,
  parts,
  wear,
  sizeHunter,
  showSizeHunter = true,
  controls,
}: Props) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("loading");
  /** Set while a model is shown, for the effects below. */
  const viewerRef = useRef<ViewerHandle | null>(null);
  const [motion, setMotion] = useState<MotionState | null>(null);
  const playerRef = useRef<MotionPlayer | null>(null);
  /** Shows a frame on the motion controls' counter, each frame rather than through React. */
  const showFrameRef = useRef<((frame: number) => void) | null>(null);
  const [hit, setHit] = useState<HunterHit | null>(null);
  /** The motion last shown in each group, to come back to it. */
  const [lastInGroup, setLastInGroup] = useState<Partial<Record<MotionGroup, number>>>({});
  // The effect below re-runs on the list's contents, not its identity.
  const partsKey = parts?.join("\n") ?? "";
  const look = wear?.look;
  const lookKey = look ? `${look.face}|${look.hair}|${look.hairColor}|${look.clothing}` : "";
  /** The look to show, for the model's first showing (the effect below follows later changes). */
  const lookRef = useRef(look);
  /** Whether the size hunter shows, for its first showing (the effect below follows changes). */
  const showSizeHunterRef = useRef(showSizeHunter);
  useEffect(() => {
    showSizeHunterRef.current = showSizeHunter;
  }, [showSizeHunter]);
  useEffect(() => {
    lookRef.current = look;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookKey]);

  // Shows the model, and takes it away (mid-load too) when it changes or
  // the viewer goes. Only what reloads the model is a dependency: the look
  // and the size hunter's showing go through refs, and effects below.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const abort = new AbortController();
    setStatus("loading");
    setMotion(null);
    setLastInGroup({});
    const outfit: Pick<HunterOutfit, "slot" | "sex"> | undefined = wear && {
      slot: wear.slot,
      sex: wear.sex,
    };
    import("@/lib/model-viewer/load")
      .then(({ showModel }) =>
        showModel(
          container,
          {
            src,
            pair,
            shieldApart,
            hunter,
            parts: partsKey ? partsKey.split("\n") : [],
            wear: outfit,
            sizeHunter,
            look: () => lookRef.current,
            showSizeHunter: () => showSizeHunterRef.current,
          },
          {
            onReady: (viewer) => {
              viewerRef.current = viewer;
              setStatus("ready");
            },
            onMotion: setMotion,
            onPlayer: (player) => {
              playerRef.current = player;
            },
          },
          abort.signal,
        ),
      )
      .catch((error: unknown) => {
        // A load cancelled by unmounting isn't a failure.
        if (abort.signal.aborted) return;
        console.error(`ModelViewer: couldn't show ${src}`, error);
        setStatus("error");
      });

    return () => {
      abort.abort();
      viewerRef.current = null;
      playerRef.current = null;
    };
    // `wear` is compared by its fields: callers pass a fresh object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, pair, shieldApart, hunter, partsKey, wear?.slot, wear?.sex, sizeHunter]);

  // The size hunter shows or hides where it stands.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (status === "ready" && viewer?.hasSizeHunter) viewer.setSizeHunterVisible(showSizeHunter);
  }, [status, showSizeHunter]);

  // A new look goes on the hunter already shown.
  useEffect(() => {
    if (status !== "ready" || !look) return;
    void viewerRef.current?.relook?.(look);
    // `look` is compared by its fields, as `wear` is above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, lookKey]);

  // Capsules are rebuilt when they change.
  useEffect(() => {
    const viewer = viewerRef.current;
    const container = containerRef.current;
    if (status !== "ready" || !viewer || !container || !capsules?.length) return;
    return viewer.showCapsules(capsules, capsuleStyle, (color) => resolveColor(container, color));
  }, [capsules, capsuleStyle, status]);

  // Attacks show while the motion playing can hit with them, and are tested
  // against the size hunter; one that does damage pauses playback.
  useEffect(() => {
    const viewer = viewerRef.current;
    const container = containerRef.current;
    if (status !== "ready" || !viewer || !container || !attacks?.length) return;
    const stop = viewer.showAttacks(attacks, {
      show: showAttacks,
      style: capsuleStyle,
      resolveColor: (color) => resolveColor(container, color),
      onHit: setHit,
      // Shown bare (ModelFrame), nothing would say why it stopped: play on.
      pause: () => {
        if (!container.closest("[data-bare]")) playerRef.current?.setPlaying(false);
      },
    });
    return () => {
      stop();
      setHit(null);
    };
  }, [attacks, showAttacks, capsuleStyle, status]);

  // The frame counter follows the motion every frame, outside React.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (status !== "ready" || !viewer) return;
    const { now } = viewer;
    return viewer.onFrame(() => {
      const at = now();
      if (at) showFrameRef.current?.(Math.floor(at.frame));
    });
  }, [status]);

  const attackSlots = new Set(attacks?.map((attack) => attack.slot));
  const unused = motion !== null && (unusedMotions?.includes(motion.slot) ?? false);
  const { lists, active, go: goTo } = motionLists(motion, attackSlots, lastInGroup);
  const go = (kind: Parameters<typeof goTo>[0], position: number) => {
    const to = goTo(kind, position);
    if (!to) return;
    const { remember } = to;
    if (remember) setLastInGroup((last) => ({ ...last, [remember.group]: remember.index }));
    playerRef.current?.select(to.index);
  };

  const m = t.equipment.model;

  return (
    <div className="relative h-full min-h-48 w-full">
      <div ref={containerRef} className="absolute inset-0" role="img" aria-label={m.label(label)} />
      {/* Always there, so screen readers hear it fill. Under ModelFrame's buttons. */}
      <p
        role="status"
        className={cn(
          modelOverlay,
          "pointer-events-none absolute inset-x-14 top-[5.6rem] z-10 flex justify-center text-center",
        )}
      >
        {hit && (
          <span
            className={cn(
              modelPanel,
              "min-w-0 whitespace-normal",
              hit.harmless ? "text-parchment" : "text-negative",
            )}
          >
            {hit.harmless
              ? t.monsters.hitzones.affectsHunter(hit.frame)
              : t.monsters.hitzones.hitsHunter(hit.frame)}
          </span>
        )}
      </p>
      {status === "loading" && (
        <Loading className="absolute inset-0 justify-center opacity-70">{m.loading}</Loading>
      )}
      {/*
        The motion controls in the bottom-right corner, and `controls` in the
        bottom-left. Laid right to left, so where both don't fit on one line,
        `controls` wraps onto a line above, still at the left. Wrapped in
        reverse, a line's start is its bottom (so `items-start`).
      */}
      <div
        className={cn(
          modelOverlay,
          "pointer-events-none absolute inset-x-2 bottom-2 z-10 flex flex-row-reverse flex-wrap-reverse items-start gap-2 *:pointer-events-auto",
        )}
      >
        {motion && !awaitAttacks && (
          <MotionControls
            lists={lists}
            active={active}
            onGo={go}
            playing={motion.playing}
            onPlayingChange={(playing) => playerRef.current?.setPlaying(playing)}
            frames={motion.frames}
            longestFrames={motion.longestFrames}
            showFrameRef={showFrameRef}
            onStep={(by) => playerRef.current?.step(by)}
            unused={unused}
            attacking={attackSlots.has(motion.slot)}
            named={
              motion.motions && {
                labels: motion.motions.map((hunterMotion) => motionLabel(t, hunterMotion)),
                index: motion.index,
                onSelect: (index) => playerRef.current?.select(index),
              }
            }
          />
        )}
        {controls && <div className="mr-auto">{controls}</div>}
      </div>
      {status === "error" && (
        <p className="absolute inset-0 flex items-center justify-center text-center opacity-70">
          {m.unavailable}
        </p>
      )}
    </div>
  );
}
