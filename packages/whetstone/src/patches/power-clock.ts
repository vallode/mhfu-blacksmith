/**
 * `scePowerSetClockFrequency` for the blob, which the game doesn't import: it
 * never sets the PSP's clock, so it runs at the 222 MHz a PSP starts at. 60 FPS
 * raises it while it's on (`blob/frames60.c`; `docs/frame-rate.md`). It joins
 * the one call of `scePower` the game imports, `scePowerRegisterCallback`
 * (EU: its entry in the import table at 0x0890E8F0, NID at 0x0890F01C, stub at
 * 0x0890E580).
 */
import type { MoreImports } from "./more-imports.js";

export const POWER_CLOCK: MoreImports = {
  library: "scePower",
  beside: 0x04b7766e,
  add: { scePowerSetClockFrequency: 0x737486f2 },
};
