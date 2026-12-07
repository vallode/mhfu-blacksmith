/*
 * The Online Gathering Hall (the Online setting, online.play): it opens only
 * on Whetstone's ad hoc server, and its list of halls marks each one that
 * has hunters in it with a "●" after its name, and says so under the list.
 * src/patches/hall-marks.ts finds the addresses below and widens the list's
 * window to make room.
 *
 * The game scans for the halls' ad hoc groups before it shows the list, and
 * marks each of its 24 halls whose group the scan found (a group exists while
 * anyone is in it) in its table of halls. No ad hoc server says how many
 * players a group has, so the mark is all there is to show.
 *
 * Whetstone's server lists a group of its own, the beacon (beacon.h), to a
 * Whetstone disc (apps/adhoc-server). A scan without it lists no halls, and sets the net
 * manager's failure byte, so the hall says why (its communication error's
 * text, swapped) and walks the hunter out, as when the net fails.
 *
 * Hooks: the menu hook's calls of
 * - name(hud, row, text), which writes a row's name ("Gathering Hall 01")
 *   into the list's 32-byte buffer just before the list prints it;
 * - sceNetAdhocctlGetScanInfo(&length, entries), at the scan's end;
 * - message(texts, id), the communication error's text;
 * - begin(1, product), the net's ad hoc bring-up, which gets Whetstone's
 *   product code (beacon.h) in place of the disc's;
 * and the pad hook, which forgets a refusal once the net's teardown clears
 * the failure byte.
 */
#include "beacon.h"

/* Found per disc (src/patches/hall-marks.ts). */
extern const u8 rf_hall_name[];  /* name(hud, row, text): a row of the list's name */
extern const u8 rf_hall_table[]; /* the halls: 16 bytes each, its group's name, then FOUND */
extern const u8 rf_hall_print[]; /* print(printer, x, y, format, ...) */
extern u8 *const rf_hall_printer[]; /* the global holding the printer the list prints with */
extern const u8 rf_hall_scan_info[]; /* sceNetAdhocctlGetScanInfo */
extern const u8 rf_hall_message[];   /* message(texts, id): a lobby message's text */
extern u8 *const rf_hall_net[];      /* the net manager's global */
extern const u8 rf_hall_begin[];     /* begin(type, product): the net's bring-up */
extern const u8 rf_hall_legend_x[];  /* the legend's place, numbers: under the list's last row, right of its middle */
extern const u8 rf_hall_legend_y[];

#define HALLS 24
#define HALL_BYTES 16
#define FOUND 0xc     /* u8: the last scan found the hall's group */
#define TEXT_BYTES 32 /* the list's buffer for a row's name */
#define PEN 0x12e     /* the printer's colour, a byte */
#define PLAIN 0       /* the list's colour for a row the cursor isn't on */

#define NET_FAILED 0x1afc /* the net manager's byte: the hall says so and walks the hunter out */

#define MARK " \xe2\x97\x8f" /* " ●" */
static const char legend[] = "\xe2\x97\x8f Hunters inside";
#define LEGEND_X ((u32)rf_hall_legend_x) /* EU 280 */
#define LEGEND_Y ((u32)rf_hall_legend_y) /* EU 249 */
#define AD_HOC 1
static const char product[] = RF_ONLINE_PRODUCT;

static const char refusal[] =
    "This isn't Whetstone's ad hoc server.\nIn PPSSPP's Settings, Networking, set the\nad hoc server to adhoc.vallode.com,\nwith relay mode on.";
static u32 refused; /* this try's scan didn't list the beacon, and its error hasn't been shown */

static void scanned(struct rf_menu *call) {
  s32 *length = (s32 *)call->args[0];
  const u8 *entries = (const u8 *)call->args[1];
  const s32 room = *length;
  call->handled = 1;
  call->result = (s32)rf_call8(call->game, (u32)length, (u32)entries, 0, 0, 0, 0, 0, 0);
  /* Only this scan's answer counts: a failed call's error is the game's own. */
  refused = call->result >= 0 && !rf_beacon_listed(entries, *length < room ? *length : room);
  if (!refused) return;
  *length = 0;
  u8 *net = *rf_hall_net;
  if (net) net[NET_FAILED] = 1;
}

/*
 * A refusal is its own try's: the hall asks for the error's text once, a
 * frame or two after the scan, and the net's teardown clears the failure
 * byte after that. Once the byte is clear the refusal is over, so a later
 * try that fails before it scans (no WLAN, no server), or Group Training's,
 * whose text isn't one of these, never shows a stale one.
 */
static void pad(u8 *ctrl) {
  (void)ctrl;
  const u8 *net = *rf_hall_net;
  if (refused && (!net || !net[NET_FAILED])) refused = 0;
}

static void hook(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled) return;
  if (call->game == rf_hall_begin) {
    /* The hall's ad hoc bring-up, as Whetstone. */
    if (call->args[0] == AD_HOC) call->args[1] = (u32)product;
    call->handled = 1;
    call->result = (s32)rf_call8(call->game, call->args[0], call->args[1], 0, 0, 0, 0, 0, 0);
    return;
  }
  if (call->game == rf_hall_scan_info) {
    scanned(call);
    return;
  }
  if (call->game == rf_hall_message) {
    if (!refused) return;
    refused = 0; /* shown once */
    call->handled = 1;
    call->result = (s32)refusal;
    return;
  }
  if (call->game != rf_hall_name) return;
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
  refused = 0;
  rf_on(RF_HOOK_MENU, hook);
  rf_on(RF_HOOK_PAD, pad);
}
