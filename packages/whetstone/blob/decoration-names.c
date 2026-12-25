/*
 * Decoration names (setting smithy.decorationNames): SELECT in the smithy's
 * decoration lists (Create, Attach and Remove Decoration) shows each
 * decoration by the skill it gives, "Attack +1", rather than its name, and
 * SELECT again its name, as P3rd's smithy does. The choice is kept in the save.
 *
 * The lists' rows point at their names (src/patches/decoration-names.ts):
 * before the frame's first draw the blob points a decoration's row at its
 * skill's name, made once in the town bank, or back at the game's name. It
 * runs on hook 8's calls of the smithy's task and of the two draws that end
 * its frame (the weapon tree's), and never takes a call.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/weapon-tree.ts, decoration-names.ts). */
extern const u8 rf_tree_smithy[];
extern const u8 rf_tree_draw[];
extern const u8 rf_tree_draw_over[];
extern const u8 rf_tree_trigger[];
extern u8 *const rf_tree_pad[];
extern const u8 rf_tree_sfx[];
extern const u8 rf_tree_item_name[]; /* name(save, item) */
extern const u8 rf_deco_skill[];     /* skill(_, item): a decoration's skills record, 0 for another item */
extern const u8 rf_deco_records[];   /* those records, 16 bytes each */
extern const u16 rf_deco_tree_names[]; /* each skill tree's name, as a text ID */
extern const u8 rf_deco_text[];      /* text(save, id): text group 0's */

static u32 call(const void *fn, u32 a, u32 b) { return rf_call8(fn, a, b, 0, 0, 0, 0, 0, 0); }
static u8 *save;
static struct rf_save_data *data(void) { return (struct rf_save_data *)(save + RF_SAVE_DATA); }

/* The smithy's object: its list's rows. */
#define S_DRAWN 0x29 /* the screen its draw shows: 3 a list */
#define S_DRAWN_LIST 3
#define L_BYTES 16
#define L_NAME 4
#define L_ITEM 0xc
#define MAX_ROWS 0x4ed /* the most a builder makes: one an item */
/* A skills record: the decoration's (tree, points) pairs, the one it's named for first. */
#define R_BYTES 16
#define R_TREE 8
#define R_POINTS 9
#define RECORDS 256
#define NAME_BYTES 32

RF_TOWN_BEGIN
static char names[RECORDS][NAME_BYTES];
RF_TOWN_END

static u32 in_list(const u8 *object) {
  /* Backed out of it to the first menu, the screen is still Decorations'. */
  return object[SMITHY_TASK] == SMITHY_TASK_RUNNING && object[SMITHY_STEP] != SMITHY_STEP_MENU1 &&
         object[SMITHY_SCREEN] == SMITHY_DECORATIONS &&
         object[S_DRAWN] == S_DRAWN_LIST;
}

/* "Attack +1": the tree's name and the points, made the first time it's asked for; 0 if it can't be. */
static const char *skill_name(const u8 *record) {
  const u32 k = (u32)(record - rf_deco_records) / R_BYTES;
  if (record < rf_deco_records || k >= RECORDS || !rf_town_ready()) return 0;
  char *out = names[k];
  if (out[0]) return out;
  const char *tree = (const char *)call(rf_deco_text, (u32)save, rf_deco_tree_names[record[R_TREE]]);
  if (!rf_in_ram(tree)) return 0;
  u32 n = 0;
  while (tree[n] && n < NAME_BYTES - 6) out[n] = tree[n], n++;
  const s32 points = (s8)record[R_POINTS];
  u32 v = (u32)(points < 0 ? -points : points);
  out[n++] = ' ';
  out[n++] = points < 0 ? '-' : '+';
  if (v >= 10) out[n++] = (char)('0' + v / 10 % 10);
  out[n++] = (char)('0' + v % 10);
  out[n] = 0;
  return out;
}

static u32 ours(u32 at) {
  return rf_town_ready() && at >= (u32)names && at < (u32)names + sizeof names;
}

/* Each decoration's row named as chosen: by its skill, or by the game's name. */
static void name_rows(u8 *object) {
  u8 *l = *(u8 **)(object + SMITHY_LIST);
  const s32 count = *(const s32 *)(object + SMITHY_COUNT);
  if (!rf_in_ram_words(l) || count <= 0 || count > MAX_ROWS) return;
  const u32 skills = data()->deco_skills;
  for (s32 k = 0; k < count; k++, l += L_BYTES) {
    u32 *name = (u32 *)(l + L_NAME);
    const u32 item = *(const u16 *)(l + L_ITEM);
    if (!skills) {
      if (ours(*name)) *name = call(rf_tree_item_name, (u32)save, item);
      continue;
    }
    const u8 *record = (const u8 *)call(rf_deco_skill, 0, item);
    if (!record) continue;
    const char *s = skill_name(record);
    if (s) *name = (u32)s;
  }
}

/* --- Before the smithy's task: SELECT in a list. --- */
static void before_task(u8 *object) {
  if (!in_list(object)) return;
  const u32 b = call(rf_tree_trigger, (u32)*rf_tree_pad, 0) & 0xffff;
  if (!(b & RF_BUTTON_SELECT)) return;
  data()->deco_skills = !data()->deco_skills;
  rf_call8(rf_tree_sfx, (u32)(object - TOWN_SMITHY), 1, 0, 0, 0, 0, 0, 0); /* the cursor's sound */
}

/* --- After the smithy's own drawing: "SELECT Skills" or "SELECT Names" in the window at the top left. --- */
#define HINT_X 18
#define HINT_Y 80
#define HINT_TEXT_LAYER 3
static void draw_over(const u8 *object) {
  if (!in_list(object) || *(const u32 *)(object + SMITHY_SLIDE) != 6) return;
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u8 gw = printer[PRINTER_GLYPH_W], gh = printer[PRINTER_GLYPH_H], colour = printer[PRINTER_COLOUR];
  const u8 layer = printer[PRINTER_LAYER];
  printer[PRINTER_LAYER] = HINT_TEXT_LAYER;
  printer[PRINTER_COLOUR] = 0;
  rf_button_hint(printer, HINT_X, HINT_Y, "~B07", RF_HINT_TEXT_X_SELECT,
                 data()->deco_skills ? "Names" : "Skills");
  printer[PRINTER_GLYPH_W] = gw, printer[PRINTER_GLYPH_H] = gh, printer[PRINTER_COLOUR] = colour;
  printer[PRINTER_LAYER] = layer;
}

static void hook(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || !save) return;
  u8 *object = (u8 *)m->args[0];
  if (!object) return;
  if (m->game == rf_tree_smithy) before_task(object);
  else if (m->game == rf_tree_draw && in_list(object)) name_rows(object);
  else if (m->game == rf_tree_draw_over) draw_over(object);
}

void rf_decoration_names_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  rf_on(RF_HOOK_MENU, hook);
}
