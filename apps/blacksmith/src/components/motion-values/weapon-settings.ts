"use client";

/**
 * How the damage calculator's weapon is used, kept by the damage page beside
 * the weapon: the sharpness picked, Demon Mode, the spirit gauge, and a
 * bow's distance stage and coating. Each applies only where the weapon has
 * it, so they stay when the weapon changes.
 */
import { useState } from "react";
import { CRITICAL_STAGE, type BowCoating } from "@/lib/arrows";

export function useWeaponSettings() {
  /** The sharpness colour picked (unset: the weapon's own). */
  const [sharpness, setSharpness] = useState<number>();
  const [demon, setDemon] = useState(false);
  const [glow, setGlow] = useState(false);
  /** The distance stage a bow's arrows hit in: the critical distance to start. */
  const [stage, setStage] = useState(CRITICAL_STAGE);
  const [coating, setCoating] = useState<BowCoating>("none");
  return {
    stage,
    setStage,
    coating,
    setCoating,
    sharpness,
    setSharpness,
    demon,
    setDemon,
    glow,
    setGlow,
  };
}

export type WeaponSettings = ReturnType<typeof useWeaponSettings>;
