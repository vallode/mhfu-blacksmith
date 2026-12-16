/*
 * A second line on an Item Box's prompt, as the game draws an NPC's second
 * choice under the first: harvest.c's at the farm's box, put-all.c's at the
 * house's. The externs are harvest.ts' findBoxPrompt and findBoxButtons.
 */
#ifndef BOX_PROMPT_H
#define BOX_PROMPT_H

extern const u8 rf_buttons[];       /* buttons(save): this frame's presses, 0 while input is locked */
extern const u8 rf_prompt_prefix[]; /* u16: the prompt's " :" after the button, a message ID */
extern const u8 rf_prompt_print[];  /* print(printer, x, y, format, a, b) */
extern const u8 rf_prompt_format[]; /* "%s%s" */
extern const u8 rf_prompt_width[];  /* width(printer, text): its columns */
extern const u8 rf_prompt_banner[]; /* banner(hud, 0, y, w, h, colour, 0) */
extern const u8 rf_prompt_icon[];   /* icon(hud, x, y, sprite, blink, 0x14): its button */

#define TRIANGLE_SPRITE 0x34 /* the HUD's button sprites: 50 ○, 51 ×, 52 △, 53 □ */
#define LINE 0x10
#define BANNER_X 0x10
#define BANNER_Y (0x10 + LINE)
#define TEXT_X 0x24
#define TEXT_Y (0x12 + LINE)
#define ADVANCE 7 /* a column's pixels */
#define BANNER_COLOUR 0x801d3905
#define HUD_BLINK 0x535 /* s8 */

/* The banner's width for `columns` of text, as the game's tail works it out. */
#define BANNER_WIDTH(columns) (((columns) + 4) * ADVANCE + 0x24)

#endif
