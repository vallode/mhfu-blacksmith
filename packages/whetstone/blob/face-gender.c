/*
 * Face, gender, voice and name: the house's Hair & Clothes menu gets Change
 * Face, Change Gender, Change Voice and Change Name rows, after Change
 * Clothing. Change Name opens the game's keyboard; the others open a list as
 * Change Clothing does: the confirm button on another face (one of the 32
 * the character creator offers), the other gender or another voice (one of
 * its 17) writes it to the save and has the game rebuild the hunter from it,
 * as clothing does. The list stays open to try another; back goes to the
 * menu. The menu has taken the armor
 * off, and puts it back on when it closes; after a change of gender, the
 * game leaves off what the hunter can no longer wear (it stays in the Item
 * Box), and the list says how many pieces that is before the change. See
 * src/patches/face-gender.ts, which finds the game's addresses below on each
 * disc and adds the rows to the menu.
 *
 * Hooks: four calls of the menu hook. The list window's label call (box()
 * with lobby_task's message IDs, rf_look_label_site) names the new rows,
 * the caption's lookup (rf_look_caption_site) gives their captions, and the
 * menu sends them to Change Clothing's case, whose run and draw calls
 * (rf_look_run_site, rf_look_draw_site) run and draw them there, and go on
 * to clothing's otherwise.
 */
#include "keyboard.h"
#include "rf-util.h"

/* Found per disc (src/patches/face-gender.ts). */
extern const u8 rf_look_label_site[];
extern const u8 rf_look_caption_site[];
extern const u8 rf_look_run_site[];
extern const u8 rf_look_draw_site[];
extern const u8 rf_look_names[];   /* the menu's list of row IDs */
extern const u8 rf_look_confirm[]; /* the menu's confirm and back buttons */
extern const u8 rf_look_back[];
extern const u8 rf_look_buttons[]; /* buttons(save): this frame's presses */
extern const u8 rf_look_reload[];  /* reload(queue): rebuild the hunter from the save */
extern const u8 rf_look_busy[];    /* busy(queue): nonzero until that's done */
extern u8 *const rf_look_queue[]; /* 8 requests of 0x84 bytes, each 0 while free */
extern const u8 rf_look_list[];     /* list(out, template, title, 0, 0): a list window from a template */
extern const u8 rf_look_template[]; /* Change Clothing's list's template */
extern const u8 rf_look_hunter[];   /* hunter(players, 0): the hunter's object */
extern u8 *const rf_look_players[];
extern const u8 rf_look_hunter_sex[]; /* the object's copy of the sex, an offset */
extern const u8 rf_look_banned[];     /* banned(save, name, 0): nonzero for a name with a word the game refuses */
/* Each stashed armor piece's slot: the HunterType byte of its armor row 0, then every ARMOR_ROW. */
extern const u8 rf_look_armor0[];
extern const u8 rf_look_armor1[];
extern const u8 rf_look_armor2[];
extern const u8 rf_look_armor3[];
extern const u8 rf_look_armor4[];

/* The house menu's object. */
#define PAGE_OPEN 0x01 /* 1 while one of the bookshelf's pages is open */
#define STATE 0x02
#define CAPTION_FLAGS 0x06 /* bit 0 shows the caption, bit 1 its arrow */
#define ROW 0x09
#define ROWS 0x0a
#define PAGE 0x10 /* 1 Hair & Clothes */
#define CAPTION 0x12
#define STASH 0x20 /* u16 box indexes of the armor it took off, 0xFFFF none */
#define STEP 0x3c  /* an open row's: 0 when it opens (the game clears it) */
#define CURSOR 0x3d
#define PAGE_HAIR_CLOTHES 1
#define STATE_LIST 1
#define STATE_CHOSEN 2
#define STATE_ROW 4 /* Change Clothing's, which the new rows take */
#define STATE_BACK 5
#define FACE_ROW 2
#define GENDER_ROW 3
#define VOICE_ROW 4
#define NAME_ROW 5
#define ROW_COUNT 6
#define RUN_STAY 2
#define RUN_DONE 3

/* The save's character: its sex (0 male, 1 female), voice and face, and the equipment box. */
#define SEX 0x13
#define VOICE 0x14
#define FACE 0x16
#define NAME 0 /* UTF-16, NAME_CHARS and a 0 */
#define NAME_CHARS 8
#define EQUIPMENT 0xa8 /* 12-byte slots: +2 the piece's ID */
#define ARMOR_ROW 40
#define ARMOR_PIECES 5
#define NO_PIECE 0xffff
/* As character creation offers them, for either sex. */
#define FACES 32
#define VOICES 17

/*
 * Tables with a hunter's name in each row: the Felynes', with who hired them
 * and their Guild Card ID, and the hunter's own card's.
 */
#define FELYNE_NAME 0x4e
#define FELYNE_ID 0x60
#define COMRADES 13
#define CHEFS 5
#define SAVE_FOR_HIRE 0x69948 /* the Felynes waiting to be hired, made with the hunter's name already */
#define FOR_HIRE 6
#define SAVE_CARD_COMRADES 0x682f0 /* the card's Comrades, COMRADES of them */
#define CARD_COMRADE_BYTES 0x40
#define CARD_COMRADE_NAME 0x10
#define CARD_COMRADE_ID 0x22
#define SAVE_CARD_BEST 0x68740 /* the card's best trained Felynes: who trained them, by name only */
#define CARD_BEST_BYTES 0x1c
#define CARD_BEST_NAME 8
#define CARD_BESTS 5

#define TEMPLATE_BYTES 0x18
#define TEMPLATE_ROWS 0xa
#define PAGE_ROWS 8
#define ALPHA 0xff
#define NAMES_STRINGS 3

enum { OPENING, LIST, CHANGING, CHANGED };

static u8 *save;
static const char *caption;
static u32 dropped; /* armor pieces the change of gender leaves off */
static u32 original; /* the face the hunter had when Change Face opened (or was last confirmed) */
static u32 shown;    /* the face the hunter is wearing now: the cursor's, once the rebuild is queued */

static u8 *character(void) { return save + SAVE_FILE; }

/* The open row's: the save byte it changes and how many choices it has. */
static u32 field(const u8 *q) {
  return q[ROW] == FACE_ROW ? FACE : q[ROW] == GENDER_ROW ? SEX : VOICE;
}
static u32 choices(const u8 *q) {
  return q[ROW] == FACE_ROW ? FACES : q[ROW] == GENDER_ROW ? 2 : VOICES;
}

static char *number(char *p, u32 n) {
  if (n >= 10) *p++ = '0' + n / 10;
  *p++ = '0' + n % 10;
  return p;
}

static const u8 *const armor[ARMOR_PIECES] = {rf_look_armor0, rf_look_armor1, rf_look_armor2,
                                              rf_look_armor3, rf_look_armor4};

/*
 * How many of the armor pieces the menu took off a hunter of `sex` can't
 * wear. The stash stays as it is: the menu's check drops those pieces when
 * it puts the armor back, by the gender the hunter has then.
 */
static u32 misfits(const u8 *q, u32 sex) {
  const u32 bit = sex ? 2 : 1;
  u32 n = 0;
  for (u32 k = 0; k < ARMOR_PIECES; k++) {
    const u16 *index = (const u16 *)(q + STASH) + k;
    if (*index == NO_PIECE) continue;
    const u8 *slot = character() + EQUIPMENT + *index * EQUIPMENT_BYTES;
    const u32 id = *(const u16 *)(slot + 2);
    if (armor[k][id * ARMOR_ROW] & bit) continue;
    n++;
  }
  return n;
}

static const char face_help[] = "Select the face you would like\nto change to.";
static const char gender_help[] = "Select the gender you would like\nto change to.";
static const char voice_help[] = "Select the voice you would like\nto change to.";
static const char same_face[] = "That's the face you have now.";
static const char same_gender[] = "That's your gender now.";
static const char same_voice[] = "That's the voice you have now.";
static const char changing[] = "Changing...";
static const char busy[] = "Your hunter can't change now.\nTry again in a moment.";
static const char changed[] = "Enjoy your new look!";
static char misfit_line[96];
static char changed_line[96];

/* The gender list's caption: with the other gender highlighted, how many pieces won't fit. */
static const char *gender_caption(u8 *q) {
  const u32 sex = character()[SEX];
  const u32 n = q[CURSOR] != sex ? misfits(q, q[CURSOR]) : 0;
  if (!n) return gender_help;
  char *p = rf_copy(misfit_line, gender_help);
  p = rf_copy(p, "\n~C02");
  p = number(p, n);
  p = rf_copy(p, n == 1 ? " armor piece won't fit.~C00" : " armor pieces won't fit.~C00");
  *p = 0;
  return misfit_line;
}

/* Whether reload() has a free request to queue the rebuild in. */
static int room(void) {
  const u8 *queue = *rf_look_queue;
  for (u32 k = 0; k < LOBBY_QUEUE_SLOTS; k++)
    if (!*(const u32 *)(queue + k * LOBBY_QUEUE_BYTES)) return 1;
  return 0;
}

/* The list's caption. */
static const char *help(u8 *q) {
  return q[ROW] == FACE_ROW ? face_help : q[ROW] == GENDER_ROW ? gender_caption(q) : voice_help;
}

/* --- Change Name: the game's keyboard in place of a list. --- */

static const char name_help[] = "Enter your new name.";
static const char bad_name[] = "That name can't be used.";
static const char renamed[] = "Your name has been changed.";
static u16 name_title[16], name_text[NAME_CHARS + 1], name_out[NAME_CHARS + 1];

static void write_name(u8 *at) {
  for (u32 k = 0; k <= NAME_CHARS; k++) ((u16 *)at)[k] = name_out[k];
}

/* The name in each of `count` Felynes with the hunter's ID. */
static void rename_felynes(u32 table, u32 count, u32 bytes, u32 name, u32 id) {
  for (u8 *row = save + table; count--; row += bytes)
    if (rf_same(row + id, save + SAVE_HUNTER_ID, HUNTER_ID_BYTES)) write_name(row + name);
}

/*
 * The name the keyboard gave, by character creation's rules, everywhere the
 * save has the old one; what to say of it, or 0 for the name the hunter has.
 */
static const char *rename(void) {
  const u16 *own = (const u16 *)(character() + NAME);
  u32 n = 0, blank = 1, same = 1;
  for (; n < NAME_CHARS && name_out[n]; n++)
    if (name_out[n] != ' ') blank = 0;
  for (; n <= NAME_CHARS; n++) name_out[n] = 0;
  for (u32 k = 0; k < NAME_CHARS && same; k++) {
    if (name_out[k] != own[k]) same = 0;
    if (!own[k]) break;
  }
  if (same) return 0;
  if (blank || (((u32(*)(u8 *, const u16 *, u32))rf_look_banned)(save, name_out, 0) & 0xff)) return bad_name;
  rename_felynes(SAVE_COMRADES, COMRADES, FELYNE_BYTES, FELYNE_NAME, FELYNE_ID);
  rename_felynes(SAVE_CHEFS, CHEFS, FELYNE_BYTES, FELYNE_NAME, FELYNE_ID);
  rename_felynes(SAVE_FOR_HIRE, FOR_HIRE, FELYNE_BYTES, FELYNE_NAME, FELYNE_ID);
  rename_felynes(SAVE_CARD_COMRADES, COMRADES, CARD_COMRADE_BYTES, CARD_COMRADE_NAME, CARD_COMRADE_ID);
  /* The game finds a Felyne's row here by the trainer's name, as this does: so before the name changes. */
  u8 *best = save + SAVE_CARD_BEST + CARD_BEST_NAME;
  for (u32 k = 0; k < CARD_BESTS; k++, best += CARD_BEST_BYTES)
    if (rf_same(best, (const u8 *)own, sizeof name_out)) write_name(best);
  write_name(save + SAVE_CARD_NAME);
  write_name(character() + NAME);
  return renamed;
}

/* A frame of Change Name: LIST while the keyboard is up, CHANGED while the caption waits for a button. */
static u32 run_name(u8 *q) {
  q[CAPTION_FLAGS] = 1;
  switch (q[STEP]) {
  case OPENING: {
    const u16 *own = (const u16 *)(character() + NAME);
    for (u32 k = 0; k < NAME_CHARS; k++) name_text[k] = own[k];
    name_text[NAME_CHARS] = 0;
    to_ucs2(name_title, "Your name", sizeof name_title / 2 - 1);
    q[STEP] = LIST;
    caption = name_help;
    if (keyboard_open(name_title, name_text, name_out, NAME_CHARS)) return RUN_STAY;
    caption = busy;
    break;
  }
  case LIST:
    if (keyboard_up()) return RUN_STAY;
    caption = keyboard_changed() ? rename() : 0;
    if (!caption) return RUN_DONE;
    break;
  default:
    q[CAPTION_FLAGS] = 3;
    if (!(((u32(*)(u8 *))rf_look_buttons)(save) &
          (rf_swap_mask((u32)rf_look_confirm) | rf_swap_mask((u32)rf_look_back))))
      return RUN_STAY;
    rf_play_sound(SOUND_CHOOSE);
    return RUN_DONE;
  }
  rf_play_sound(caption == renamed ? SOUND_CHOOSE : SOUND_REFUSED);
  q[STEP] = CHANGED;
  return RUN_STAY;
}

/* A frame of the open row; what the menu's update gets back. */
static u32 run(u8 *q) {
  if (q[ROW] == NAME_ROW) return run_name(q);
  const u32 b = ((u32(*)(u8 *))rf_look_buttons)(save) & 0xffff;
  const u32 confirm = rf_swap_mask((u32)rf_look_confirm), back = rf_swap_mask((u32)rf_look_back);
  const int gender = q[ROW] == GENDER_ROW;
  const int face = q[ROW] == FACE_ROW;
  const u32 count = choices(q);
  u8 *c = character();
  q[CAPTION_FLAGS] = 1;
  switch (q[STEP]) {
  case OPENING:
    q[STEP] = LIST;
    q[CURSOR] = c[field(q)];
    if (q[CURSOR] >= count) q[CURSOR] = 0;
    original = shown = q[CURSOR];
    caption = help(q);
    return RUN_STAY;
  case CHANGING:
    caption = changing;
    if (((u32(*)(u8 *))rf_look_busy)(*rf_look_queue)) return RUN_STAY;
    q[STEP] = CHANGED;
    if (!gender || !dropped) {
      caption = changed;
    } else {
      char *p = rf_copy(changed_line, changed);
      p = rf_copy(p, "\nArmor that doesn't fit stays\nin your Item Box.");
      *p = 0;
      caption = changed_line;
    }
    return RUN_STAY;
  case CHANGED:
    q[CAPTION_FLAGS] = 3;
    if (b & (confirm | back)) {
      rf_play_sound(SOUND_CHOOSE);
      q[STEP] = LIST;
      caption = help(q);
    }
    return RUN_STAY;
  }
  /* The list. */
  if (b & back) {
    rf_play_sound(SOUND_BACK);
    /* Back from a face preview puts the hunter's own face back. */
    if (face && c[FACE] != original) {
      c[FACE] = (u8)original;
      if (room()) ((void (*)(u8 *))rf_look_reload)(*rf_look_queue);
    }
    return RUN_DONE;
  }
  /* The face under the cursor is tried on once the last rebuild is done. */
  if (face && shown != q[CURSOR] && room() && !((u32(*)(u8 *))rf_look_busy)(*rf_look_queue)) {
    c[FACE] = q[CURSOR];
    shown = q[CURSOR];
    ((void (*)(u8 *))rf_look_reload)(*rf_look_queue);
  }
  /* Left and right turn the page, on the same row or the last page's last. */
  const u32 pages = (count + PAGE_ROWS - 1) / PAGE_ROWS;
  u32 to = q[CURSOR];
  if (b & RF_BUTTON_UP) to = (to + count - 1) % count;
  else if (b & RF_BUTTON_DOWN) to = (to + 1) % count;
  else if (pages > 1 && (b & (RF_BUTTON_LEFT | RF_BUTTON_RIGHT))) {
    const u32 page = (to / PAGE_ROWS + (b & RF_BUTTON_LEFT ? pages - 1 : 1)) % pages;
    to = page * PAGE_ROWS + to % PAGE_ROWS;
    if (to >= count) to = count - 1;
  }
  if (to != q[CURSOR]) {
    q[CURSOR] = (u8)to;
    rf_play_sound(SOUND_MOVE);
    caption = help(q);
    return RUN_STAY;
  }
  if (!(b & confirm)) return RUN_STAY;
  if (q[CURSOR] == (face ? original : c[field(q)])) {
    rf_play_sound(SOUND_REFUSED);
    caption = q[ROW] == FACE_ROW ? same_face : gender ? same_gender : same_voice;
    return RUN_STAY;
  }
  /*
   * The rebuild picks the body's models by the hunter object's sex, and
   * only copies the save's into it after them: a change of gender sets it
   * first. Without the hunter, or a free request for the rebuild, nothing
   * changes.
   */
  u8 *hunter = gender ? ((u8 * (*)(u8 *, u32)) rf_look_hunter)(*rf_look_players, 0) : 0;
  if (!room() || (gender && !hunter)) {
    rf_play_sound(SOUND_REFUSED);
    caption = busy;
    return RUN_STAY;
  }
  rf_play_sound(SOUND_CHOOSE);
  if (gender) {
    dropped = misfits(q, q[CURSOR]);
    hunter[(u32)rf_look_hunter_sex] = q[CURSOR];
  }
  c[field(q)] = q[CURSOR];
  /* A face on show already has its rebuild queued. */
  if (!face || shown != q[CURSOR]) ((void (*)(u8 *))rf_look_reload)(*rf_look_queue);
  original = shown = q[CURSOR];
  q[STEP] = CHANGING;
  caption = changing;
  return RUN_STAY;
}

/* --- Drawing: the list, where Change Clothing draws its. --- */

static u8 template[TEMPLATE_BYTES] __attribute__((aligned(4)));
static char row_text[PAGE_ROWS][16];
static const char *rows[PAGE_ROWS];
static char title[24];

static const char *const genders[2] = {"Male", "Female"};

static void draw(u8 *q) {
  u8 *hud = *rf_town_hud;
  if (!hud || q[STEP] == OPENING || q[ROW] == NAME_ROW) return;
  const int gender = q[ROW] == GENDER_ROW;
  const u32 now = q[ROW] == FACE_ROW ? original : character()[field(q)];
  const u32 count = choices(q);
  const u32 first = q[CURSOR] / PAGE_ROWS * PAGE_ROWS;
  const u32 left = count - first;
  const u32 shown = left < PAGE_ROWS ? left : PAGE_ROWS;
  for (u32 k = 0; k < shown; k++) {
    const u32 n = first + k;
    char *p = row_text[k];
    if (n == now) p = rf_copy(p, "~C05");
    if (gender) {
      p = rf_copy(p, genders[n]);
    } else {
      /* "Type 01": two digits, as character creation shows them. */
      p = rf_copy(p, "Type ");
      *p++ = '0' + (n + 1) / 10;
      *p++ = '0' + (n + 1) % 10;
    }
    if (n == now) p = rf_copy(p, "~C00");
    *p = 0;
    rows[k] = row_text[k];
  }
  /* box() prints the title and then the rows in the title's colour: end it with ~C00. */
  char *p = rf_copy(title, q[ROW] == FACE_ROW ? "Face List " : gender ? "Gender" : "Voice List ");
  if (!gender) {
    p = number(p, first / PAGE_ROWS + 1);
    p = rf_copy(p, "/");
    p = number(p, (count + PAGE_ROWS - 1) / PAGE_ROWS);
  }
  p = rf_copy(p, "~C00");
  *p = 0;
  for (u32 k = 0; k < TEMPLATE_BYTES; k++) template[k] = rf_look_template[k];
  *(u16 *)(template + TEMPLATE_ROWS) = (u16)shown;
  rf_list l;
  rf_call8(rf_look_list, (u32)&l, (u32)template, (u32)title, 0, 0, 0, 0, 0);
  l.names = rows;
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)title, q[CURSOR] - first, ALPHA, NAMES_STRINGS, 0,
           0);
}

static const char *const labels[] = {"Change Face", "Change Gender", "Change Voice", "Change Name"};
static const char face_row_help[] =
    "Change your face. Your hairstyle,\nclothes and voice stay the same.";
static const char gender_row_help[] =
    "Change your gender. Armor only the\nother gender can wear goes back\nto your Item Box.";
static const char voice_row_help[] =
    "Change your voice. Your look\nstays the same.";
static const char name_row_help[] =
    "Change your name, on your Guild\nCard too. Cards you've given out\nkeep the old one.";
static const char *const row_helps[] = {face_row_help, gender_row_help, voice_row_help, name_row_help};

static int ours(const u8 *q) {
  return q[PAGE_OPEN] == 1 && q[PAGE] == PAGE_HAIR_CLOTHES && q[ROWS] == ROW_COUNT &&
         q[ROW] >= FACE_ROW && q[ROW] <= NAME_ROW;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_look_label_site) {
    if (m->args[2] != (u32)rf_look_names || m->s2 < FACE_ROW || m->s2 > NAME_ROW) return;
    m->result = (s32)labels[m->s2 - FACE_ROW];
    m->handled = 1;
    return;
  }
  if (m->site == (u32)rf_look_caption_site) {
    const u8 *q = m->s0;
    if (!ours(q)) return;
    const u32 state = q[STATE];
    /* A row that's opening hasn't set its caption yet: the last row's is still there. */
    if (state == STATE_ROW && q[STEP] != OPENING && caption) m->result = (s32)caption;
    else if (state == STATE_LIST || state == STATE_CHOSEN || state == STATE_BACK ||
             state == STATE_ROW)
      m->result = (s32)row_helps[q[ROW] - FACE_ROW];
    else return;
    m->handled = 1;
    return;
  }
  if (m->site != (u32)rf_look_run_site && m->site != (u32)rf_look_draw_site) return;
  u8 *q = (u8 *)m->args[0];
  if (!ours(q)) return; /* Change Clothing's */
  if (m->site == (u32)rf_look_run_site) {
    m->result = (s32)run(q);
  } else {
    draw(q);
    m->result = 0;
  }
  m->handled = 1;
}

void rf_face_gender_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  caption = 0;
  dropped = 0;
  original = shown = 0;
  rf_on(RF_HOOK_MENU, menu);
}
