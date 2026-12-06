/*
 * Occupied hall marks (for testing, ModsOptions.hallMarks): the Online
 * Gathering Hall's list of halls marks each one that has hunters in it with
 * a "●" after its name, and says so under the list.
 * src/patches/hall-marks.ts finds the addresses below and widens the list's
 * window to make room.
 *
 * The game scans for the halls' ad hoc groups before it shows the list, and
 * marks each of its 24 halls whose group the scan found (a group exists while
 * anyone is in it) in its table of halls. No ad hoc server says how many
 * players a group has, so the mark is all there is to show.
 *
 * Hooks: the menu hook's call of name(hud, row, text), which writes a row's
 * name ("Gathering Hall 01") into the list's 32-byte buffer just before the
 * list prints it.
 */
#include "rf.h"

/* Found per disc (src/patches/hall-marks.ts). */
extern const u8 rf_hall_name[];  /* name(hud, row, text): a row of the list's name */
extern const u8 rf_hall_table[]; /* the halls: 16 bytes each, its group's name, then FOUND */
extern const u8 rf_hall_print[]; /* print(printer, x, y, format, ...) */
extern u8 *const rf_hall_printer[]; /* the global holding the printer the list prints with */

#define HALLS 24
#define HALL_BYTES 16
#define FOUND 0xc     /* u8: the last scan found the hall's group */
#define TEXT_BYTES 32 /* the list's buffer for a row's name */
#define PEN 0x12e     /* the printer's colour, a byte */
#define PLAIN 0       /* the list's colour for a row the cursor isn't on */

#define MARK " \xe2\x97\x8f" /* " ●" */
static const char legend[] = "\xe2\x97\x8f Hunters inside";
/* Under the list's last row (y 232) and right of its middle: the window is 64-416 wide. */
#define LEGEND_X 280
#define LEGEND_Y 249

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_hall_name) return;
  const u32 row = call->args[1];
  char *text = (char *)call->args[2];
  call->handled = 1;
  call->result = (s32)rf_call8(call->game, call->args[0], row, (u32)text, 0, 0, 0, 0, 0);
  if (row == 0) {
    /* Once a frame, in the list's colour for plain rows. */
    u8 *printer = *rf_hall_printer;
    if (printer) {
      const u8 pen = printer[PEN];
      printer[PEN] = PLAIN;
      rf_call8(rf_hall_print, (u32)printer, LEGEND_X, LEGEND_Y, (u32)legend, 0, 0, 0, 0);
      printer[PEN] = pen;
    }
  }
  if (row >= HALLS || !rf_hall_table[row * HALL_BYTES + FOUND]) return;
  u32 length = 0;
  while (length < TEXT_BYTES && text[length]) length++;
  if (length + sizeof MARK > TEXT_BYTES) return;
  for (u32 k = 0; k < sizeof MARK; k++) text[length + k] = MARK[k];
}

void rf_hall_marks_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, hook);
}
