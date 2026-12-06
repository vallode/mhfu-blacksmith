/*
 * Face and gender: the house's Hair & Clothes menu gets Change Face, Change
 * Gender and Change Voice rows, after Change Clothing. Each opens a list as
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
#include "rf.h"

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
/* Each stashed armor piece's slot: the HunterType byte of its armor row 0, then every ARMOR_ROW. */
extern const u8 rf_look_armor0[];
extern const u8 rf_look_armor1[];
extern const u8 rf_look_armor2[];
extern const u8 rf_look_armor3[];
extern const u8 rf_look_armor4[];
extern u8 *const rf_town_hud[];
extern const u8 rf_sound[]; /* sound(object, 0, id, 0, 0, 0, 0, 0, [sp] 0) */
extern u8 *const rf_sound_object[];
extern const u8 rf_box[]; /* box(hud, list, title, cursor, alpha, names) */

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
#define ROW_COUNT 5
#define RUN_STAY 2
#define RUN_DONE 3

/* The save's character: its sex (0 male, 1 female), voice and face, and the equipment box. */
#define CHARACTER 0x4a0
#define SEX 0x13
#define VOICE 0x14
#define FACE 0x16
#define EQUIPMENT 0xa8 /* 12-byte slots: +2 the piece's ID */
#define EQUIPMENT_SLOT 12
#define ARMOR_ROW 40
#define ARMOR_PIECES 5
#define NO_PIECE 0xffff
#define QUEUE_SLOTS 8
#define QUEUE_SLOT 0x84
/* As character creation offers them, for either sex. */
#define FACES 32
#define VOICES 17

#define SOUND_MOVE 9
#define SOUND_CHOOSE 0x13
#define SOUND_BACK 0x14
#define SOUND_REFUSED 0x15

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

static u8 *character(void) { return save + CHARACTER; }

/* The open row's: the save byte it changes and how many choices it has. */
static u32 field(const u8 *q) {
  return q[ROW] == FACE_ROW ? FACE : q[ROW] == GENDER_ROW ? SEX : VOICE;
}
static u32 choices(const u8 *q) {
  return q[ROW] == FACE_ROW ? FACES : q[ROW] == GENDER_ROW ? 2 : VOICES;
}

static void sound(u32 id) {
  rf_call9(rf_sound, (u32)*rf_sound_object, 0, id, 0, 0, 0, 0, 0, 0);
}

static char *copy(char *p, const char *s) {
  while (*s) *p++ = *s++;
  return p;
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
    const u8 *slot = character() + EQUIPMENT + *index * EQUIPMENT_SLOT;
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
  char *p = copy(misfit_line, gender_help);
  p = copy(p, "\n~C02");
  p = number(p, n);
  p = copy(p, n == 1 ? " armor piece won't fit.~C00" : " armor pieces won't fit.~C00");
  *p = 0;
  return misfit_line;
}

/* Whether reload() has a free request to queue the rebuild in. */
static int room(void) {
  const u8 *queue = *rf_look_queue;
  for (u32 k = 0; k < QUEUE_SLOTS; k++)
    if (!*(const u32 *)(queue + k * QUEUE_SLOT)) return 1;
  return 0;
}

/* The list's caption. */
static const char *help(u8 *q) {
  return q[ROW] == FACE_ROW ? face_help : q[ROW] == GENDER_ROW ? gender_caption(q) : voice_help;
}

/* A frame of the open row; what the menu's update gets back. */
static u32 run(u8 *q) {
  const u32 b = ((u32(*)(u8 *))rf_look_buttons)(save) & 0xffff;
  const u32 confirm = (u32)rf_look_confirm, back = (u32)rf_look_back;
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
      char *p = copy(changed_line, changed);
      p = copy(p, "\nArmor that doesn't fit stays\nin your Item Box.");
      *p = 0;
      caption = changed_line;
    }
    return RUN_STAY;
  case CHANGED:
    q[CAPTION_FLAGS] = 3;
    if (b & (confirm | back)) {
      sound(SOUND_CHOOSE);
      q[STEP] = LIST;
      caption = help(q);
    }
    return RUN_STAY;
  }
  /* The list. */
  if (b & back) {
    sound(SOUND_BACK);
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
    sound(SOUND_MOVE);
    caption = help(q);
    return RUN_STAY;
  }
  if (!(b & confirm)) return RUN_STAY;
  if (q[CURSOR] == (face ? original : c[field(q)])) {
    sound(SOUND_REFUSED);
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
    sound(SOUND_REFUSED);
    caption = busy;
    return RUN_STAY;
  }
  sound(SOUND_CHOOSE);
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

/* The list window box() reads (menu.c's). */
typedef struct {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
} rf_list;

static u8 template[TEMPLATE_BYTES] __attribute__((aligned(4)));
static char row_text[PAGE_ROWS][16];
static const char *rows[PAGE_ROWS];
static char title[24];

static const char *const genders[2] = {"Male", "Female"};

static void draw(u8 *q) {
  u8 *hud = *rf_town_hud;
  if (!hud || q[STEP] == OPENING) return;
  const int gender = q[ROW] == GENDER_ROW;
  const u32 now = q[ROW] == FACE_ROW ? original : character()[field(q)];
  const u32 count = choices(q);
  const u32 first = q[CURSOR] / PAGE_ROWS * PAGE_ROWS;
  const u32 left = count - first;
  const u32 shown = left < PAGE_ROWS ? left : PAGE_ROWS;
  for (u32 k = 0; k < shown; k++) {
    const u32 n = first + k;
    char *p = row_text[k];
    if (n == now) p = copy(p, "~C05");
    if (gender) {
      p = copy(p, genders[n]);
    } else {
      /* "Type 01": two digits, as character creation shows them. */
      p = copy(p, "Type ");
      *p++ = '0' + (n + 1) / 10;
      *p++ = '0' + (n + 1) % 10;
    }
    if (n == now) p = copy(p, "~C00");
    *p = 0;
    rows[k] = row_text[k];
  }
  /* box() prints the title and then the rows in the title's colour: end it with ~C00. */
  char *p = copy(title, q[ROW] == FACE_ROW ? "Face List " : gender ? "Gender" : "Voice List ");
  if (!gender) {
    p = number(p, first / PAGE_ROWS + 1);
    p = copy(p, "/");
    p = number(p, (count + PAGE_ROWS - 1) / PAGE_ROWS);
  }
  p = copy(p, "~C00");
  *p = 0;
  for (u32 k = 0; k < TEMPLATE_BYTES; k++) template[k] = rf_look_template[k];
  *(u16 *)(template + TEMPLATE_ROWS) = (u16)shown;
  rf_list l;
  rf_call8(rf_look_list, (u32)&l, (u32)template, (u32)title, 0, 0, 0, 0, 0);
  l.names = rows;
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)title, q[CURSOR] - first, ALPHA, NAMES_STRINGS, 0,
           0);
}

static const char *const labels[3] = {"Change Face", "Change Gender", "Change Voice"};
static const char face_row_help[] =
    "Change your face. Your hairstyle,\nclothes and voice stay the same.";
static const char gender_row_help[] =
    "Change your gender. Armor only the\nother gender can wear goes back\nto your Item Box.";
static const char voice_row_help[] =
    "Change your voice. Your look\nstays the same.";
static const char *const row_helps[3] = {face_row_help, gender_row_help, voice_row_help};

static int ours(const u8 *q) {
  return q[PAGE_OPEN] == 1 && q[PAGE] == PAGE_HAIR_CLOTHES && q[ROWS] == ROW_COUNT &&
         q[ROW] >= FACE_ROW && q[ROW] <= VOICE_ROW;
}

static void menu(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled) return;
  if (m->site == (u32)rf_look_label_site) {
    if (m->args[2] != (u32)rf_look_names || m->s2 < FACE_ROW || m->s2 > VOICE_ROW) return;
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
