#ifndef RF_TEXT_NOW_H
#define RF_TEXT_NOW_H
#include "game.h"
#include "rf-util.h"

/*
 * Draws the text queued so far in the printer's layer. The printer only
 * draws a layer's text at the frame's end, over every fill and sprite of
 * that layer: a name tag's icon, drawn as it's met, would be under the names
 * of the tags behind it. Called before such a fill, the names already queued
 * go under it and only the ones after it over it.
 *
 * `rf_text_draw(printer, layer)` is the game's own for the frame's end, once
 * a layer (hud-text.ts's findTextDraw). It leaves the layer's two counts, of
 * runs and of the marks among its text, which only the frame's start clears.
 */
extern const u8 rf_text_draw[];
#define PRINTER_RUNS 0x134  /* u8 a layer */
#define PRINTER_SIGNS 0x13a /* u8 a layer */
static inline void rf_text_now(u8 *printer) {
  const u32 layer = printer[PRINTER_LAYER];
  if (!printer[PRINTER_RUNS + layer] && !printer[PRINTER_SIGNS + layer]) return;
  rf_call8(rf_text_draw, (u32)printer, layer, 0, 0, 0, 0, 0, 0);
  printer[PRINTER_RUNS + layer] = printer[PRINTER_SIGNS + layer] = 0;
}

#endif
