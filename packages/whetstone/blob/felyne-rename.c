/*
 * Rename Felyne Comrades (`house.renameComrades`): a Comrade whose Fondness is
 * full can be named in the Comrade list, with SELECT. See
 * src/patches/felyne-rename.ts, which finds the game's calls and addresses.
 *
 * The town prints a Comrade's name by looking its record's name byte up in the
 * town's text file, so a rename points that message's offset at the name kept
 * in the save, and every screen shows it. The file is read again each time the
 * town loads, so this is done each frame the town is in memory. Quests print
 * the copy the save holds of the chosen Comrade's name, which is written when
 * it's chosen, and here when it's renamed.
 */
#include "keyboard.h"
#include "rf-util.h"

/* Found per disc (src/patches/felyne-rename.ts, menu.ts, item-sets.ts). */
extern const u8 rf_rename_list_site[];  /* the Comrade list's update call */
extern const u8 rf_rename_row_site[];   /* the buttons' box's text lookup */
extern const u8 rf_rename_plate_site[]; /* a Comrade's quest name plate, printing its name */
extern const u8 rf_rename_plate_columns[]; /* what the plate fits before its icon */
extern const u8 rf_rename_pressed[];    /* pressed(save): the buttons pressed this frame */
extern const u16 rf_rename_messages[];  /* town data: each name byte's message */
extern const u8 rf_rename_first[];      /* the first of them, as the disc has it */
extern u8 *const rf_rename_files[];     /* the global holding the loaded files */
extern const u8 rf_rename_file[];       /* file(files, id): a loaded file, or 0 */
/* The instructions placing that box: its x and width, and its text's x. */
extern u32 rf_rename_row_x;
extern u32 rf_rename_row_w;
extern u32 rf_rename_row_text;
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

#define NAMES 192 /* name bytes */
#define TEXT_FILE 4
#define RECORDS 13
#define ACTIVE 3
#define COMING 2        /* record +0 */
#define NAME_ID 1       /* record +1 */
#define FONDNESS 0x2a   /* s16 */
#define FONDNESS_FULL 7000
#define LIST_STATE 0x152  /* 0 while the list is browsed */
#define LIST_CURSOR 0x154
#define LIST_SHOWN 0x157  /* bit 2: the buttons' box is drawn */
#define LIST_ASKING 0x160 /* a window over the list */
#define CHARS 16 /* what the Comrade list's windows fit; the save's copy holds 19 bytes */

/* The buttons' box, as the game has it, and widened leftwards for a third button. */
#define ROW_X 312
#define ROW_W 160
#define ROW_TEXT 322
#define WIDER 64
#define ADDIU_A1 0x24050000u /* addiu $a1, $zero, n */
#define ADDIU_A3 0x24070000u /* addiu $a3, $zero, n */

static struct rf_save_data *data;
static u8 *save;
static u16 pointed[RF_FELYNES];  /* the name byte + 1 each entry's message was pointed for */
static u32 original[RF_FELYNES]; /* and the offset it had */
static u8 hint;                  /* the cursor is on a Comrade that can be named */
static u8 listed;                /* the list ran this frame */
static s32 naming = -1;          /* the record the keyboard is up for */
static u16 title[24], text[CHARS + 1], out[CHARS + 1];
static char row[96]; /* the buttons' text, with SELECT's */
/* A plate's name each: the printer keeps the pointer until the frame is drawn. */
static char plates[2][RF_FELYNE_NAME + 4];
static u32 next_plate;

static u8 *record(u32 i) { return save + SAVE_COMRADES + FELYNE_BYTES * i; }

/* The town's text group of names, or 0 when the town isn't loaded. */
static u8 *messages(void) {
  const u32 first = (u32)rf_rename_first;
  if (rf_rename_messages[0] != first || rf_rename_messages[NAMES - 1] != first + NAMES - 1) return 0;
  u8 *files = *rf_rename_files;
  if (!files) return 0;
  u8 *file = ((u8 * (*)(u8 *, u32)) rf_rename_file)(files, TEXT_FILE);
  return file ? file + ((const u32 *)file)[2] : 0;
}

/* The offsets can be unaligned. */
static u8 *entry_of(u8 *group, u32 id) { return group + 4 * rf_rename_messages[id]; }
static u32 read32(const u8 *p) { return p[0] | p[1] << 8 | p[2] << 16 | (u32)p[3] << 24; }
static void write32(u8 *p, u32 v) {
  for (u32 k = 0; k < 4; k++) p[k] = (u8)(v >> (8 * k));
}

static u32 in_roster(u8 id) {
  for (u32 i = 0; i < RECORDS; i++) {
    if (record(i)[0] && record(i)[NAME_ID] == id) return 1;
  }
  return 0;
}

/* Points each renamed Comrade's message at its name; a dismissed one's name is dropped. */
static void apply(u8 *group) {
  for (u32 e = 0; e < RF_FELYNES; e++) {
    char *name = data->felyne_names[e];
    const u8 id = data->felyne_ids[e];
    if (name[0] && (id >= NAMES || !in_roster(id))) name[0] = 0;
    const u32 ours = (u32)name - (u32)group;
    if (pointed[e] && (!name[0] || pointed[e] != id + 1u)) {
      u8 *at = entry_of(group, pointed[e] - 1u);
      if (read32(at) == ours && original[e]) write32(at, original[e]);
      pointed[e] = 0;
    }
    if (!name[0]) continue;
    u8 *at = entry_of(group, id);
    const u32 had = read32(at);
    if (had != ours) {
      original[e] = had;
      write32(at, ours);
    }
    pointed[e] = id + 1u;
  }
}

/* The entry holding name byte `id`'s name, else a free one, else -1. */
static s32 find(u8 id) {
  s32 free = -1;
  for (u32 e = 0; e < RF_FELYNES; e++) {
    if (!data->felyne_names[e][0]) free = (s32)e;
    else if (data->felyne_ids[e] == id) return (s32)e;
  }
  return free;
}

static void copy_name(u8 *to, const char *from) {
  u32 k = 0;
  for (; k < RF_FELYNE_NAME - 1 && from[k]; k++) to[k] = (u8)from[k];
  for (; k < RF_FELYNE_NAME; k++) to[k] = 0;
}

/* The save's copies: the chosen Comrade's name, and Second Comrade's (two-comrades.c). */
static void keep(u32 i, const char *name) {
  const u8 id = record(i)[NAME_ID];
  for (u32 k = 0; k < ACTIVE; k++) {
    if (record(k)[0] & COMING) {
      if (k == i) copy_name(save + SAVE_COMRADE_NAME, name);
      break;
    }
  }
  for (u32 k = 0; k < ACTIVE; k++) {
    if (data->comrade_names[k][0] && data->comrade_name_ids[k] == id) {
      copy_name(data->comrade_names[k], name);
    }
  }
}

static void start(u8 *group, u32 i) {
  const u8 id = record(i)[NAME_ID];
  to_ucs2(title, "Name your Felyne", sizeof title / 2 - 1);
  to_ucs2(text, (const char *)group + read32(entry_of(group, id)), CHARS);
  if (keyboard_open(title, text, out, CHARS)) naming = (s32)i;
}

/* The keyboard is down: the name it gave, or the game's own for an empty one. */
static void finish(u8 *group) {
  const u32 i = (u32)naming;
  naming = -1;
  if (!keyboard_changed() || !record(i)[0]) return;
  const u8 id = record(i)[NAME_ID];
  const s32 e = find(id);
  if (id >= NAMES || e < 0) return;
  char name[RF_FELYNE_NAME];
  name_from_ucs2(name, sizeof name, out, CHARS, 1);
  data->felyne_ids[e] = id;
  copy_name((u8 *)data->felyne_names[e], name);
  apply(group);
  keep(i, (const char *)group + read32(entry_of(group, id)));
}

/*
 * The box over the list with its buttons, shared with other screens: while the
 * cursor is on a Comrade that can be named, it's wider and lists SELECT too.
 * The overlay is read again each visit to town. Its instructions are set as the
 * list runs, before the frame's draw, and put back once the list stops.
 */
static void row_layout(u32 wider) {
  const u32 words[3] = {ADDIU_A1 | (ROW_X - wider), ADDIU_A3 | (ROW_W + wider),
                        ADDIU_A1 | (ROW_TEXT - wider)};
  volatile u32 *const at[3] = {&rf_rename_row_x, &rf_rename_row_w, &rf_rename_row_text};
  u32 changed = 0;
  for (u32 k = 0; k < 3; k++) {
    if (*at[k] != words[k]) *at[k] = words[k], changed = 1;
  }
  if (!changed) return;
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

static void row_text(struct rf_menu *m) {
  if (!hint) return;
  const char *s = ((const char *(*)(u32, u32))m->game)(m->args[0], m->args[1]);
  u32 n = 0;
  while (s && s[n] && n < sizeof row - 16) row[n] = s[n], n++;
  for (const char *add = " ~B07Rename"; *add; add++) row[n++] = *add;
  row[n] = 0;
  m->handled = 1;
  m->result = (s32)row;
}

/* The record the list's cursor is on, if it can be named, else -1. */
static s32 nameable(const u8 *list) {
  const u32 i = list[LIST_CURSOR];
  if (list[LIST_STATE] || list[LIST_ASKING] || !(list[LIST_SHOWN] & 4) || i >= ACTIVE ||
      !record(i)[0] || *(const s16 *)(record(i) + FONDNESS) < FONDNESS_FULL) {
    return -1;
  }
  return (s32)i;
}

/* A frame of the list: the game's update, then what its cursor is left on. */
static void list_frame(struct rf_menu *m) {
  u8 *group = messages();
  if (!group) return;
  listed = 1;
  m->handled = 1;
  if (naming >= 0) {
    m->result = 2; /* what the list's update answers on a frame it stays open */
    if (!keyboard_up()) finish(group);
    return;
  }
  m->result = (s32)((u32 (*)(u32))m->game)(m->args[0]);
  const s32 i = nameable((const u8 *)m->args[0]);
  hint = i >= 0;
  row_layout(hint ? WIDER : 0);
  if (hint && (((u32 (*)(u8 *))rf_rename_pressed)(save) & RF_BUTTON_SELECT)) start(group, (u32)i);
}

/* print(printer, name) in a Comrade's quest name plate, which is narrower than the list. */
static void plate_text(struct rf_menu *m) {
  const char *name = (const char *)m->args[1];
  if (!name || rf_columns(name) <= (u32)rf_rename_plate_columns) return;
  char *s = plates[next_plate++ & 1];
  copy_name((u8 *)s, name);
  rf_fit(s, s + rf_length(s), (u32)rf_rename_plate_columns);
  m->args[1] = (u32)s;
}

static void call(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (!save) return;
  if (m->site == (u32)rf_rename_plate_site) plate_text(m);
  if (m->site == (u32)rf_rename_row_site) row_text(m);
  if (m->site == (u32)rf_rename_list_site) list_frame(m);
}

static void frame(u8 *pad) {
  (void)pad;
  if (!save) return;
  if (!listed) {
    hint = 0;
    /* Only over our own word: the overlay may be gone. */
    if (rf_rename_row_x == (ADDIU_A1 | (ROW_X - WIDER))) row_layout(0);
  }
  listed = 0;
  u8 *group = messages();
  if (group) apply(group);
}

void rf_felyne_rename_init(u32 reason, u8 *s) {
  (void)reason;
  data = rf_save_data();
  save = data ? s : 0;
  for (u32 e = 0; e < RF_FELYNES; e++) pointed[e] = 0, original[e] = 0;
  hint = 0;
  listed = 0;
  naming = -1;
  rf_on(RF_HOOK_MENU, call);
  rf_on(RF_HOOK_PAD, frame);
}
