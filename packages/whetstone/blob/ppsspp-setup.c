/*
 * Setting PPSSPP up for online play (part of the Online setting, online.play;
 * docs/online-play.md, "The disc's own setup").
 *
 * PPSSPP needs three settings for Whetstone's server: networking on, the
 * server's name, and its packet relay set to Yes, which it greys out while a
 * game runs. All three can be a game's own, in PSP/SYSTEM/<disc ID>_ppsspp.ini
 * on the memory stick, which a game can write, and a Whetstone disc's ID is
 * nobody else's (src/patches/disc-id.ts). So when Online can't work for want
 * of one of them, a window asks, and on Yes writes that file. PPSSPP reads it
 * the next time the game starts.
 *
 * - Only a new file: over one that's there, PPSSPP writes its own settings as
 *   the game closes, so what we'd change would be lost.
 * - The settings a game's file leaves out stay the player's, but not the
 *   buttons (controls.ini) or the post-processing shaders (ppsspp.ini): with
 *   a file of its own, PPSSPP takes a game's from there alone. They're copied.
 * - Nor where ppsspp.ini already has all three: then something else is wrong,
 *   such as a blocked port, and the row's help says so.
 * - A PSP has no ppsspp.ini, so nothing is asked or written there.
 */
#include "rf.h"
#include "rf-util.h"

__attribute__((weak)) void rf_menu_panel(const struct rf_panel *panel);
/* The EBOOT's imports (src/patches/village-ghosts.ts). */
extern const u8 rf_setup_write[];  /* sceIoWrite */
extern const u8 rf_setup_rename[]; /* sceIoRename */
extern const u8 rf_setup_wlan[];   /* sceWlanGetSwitchState: PPSSPP's "Enable networking" */

/*
 * The file's text and names and the window's, in the town bank with the
 * buffers (src/patches/ppsspp-setup.ts writes it, in this order), as the
 * blob's room is short and Online only comes up in the village.
 */
enum { MAIN_INI, CONTROLS_INI, OWN_INI, NEW_INI, NETWORK, RIGHT, SHADER_SETTINGS = RIGHT + 6, SHADERS,
       CONTROLS, ASKING_TEXT, WRITTEN_TEXT, NOT_WRITTEN_TEXT, BUTTONS, HELP_TEXT = BUTTONS + 4 };
extern const char rf_setup_text[];

__attribute__((noinline)) static const char *text_of(u32 n) {
  const char *s = rf_setup_text;
  for (; n; n--) {
    while (*s++) {}
  }
  return s;
}

#define READ_ONLY 1
#define WRITE_NEW 0x602 /* write, create, truncate */

/* --- The file. --- */

RF_TOWN_BEGIN
static char out[256];
static char in[256];
static u32 in_at, in_size;
static char line[1024];
static char shown[400];
RF_TOWN_END
static u32 out_size;
static u32 failed;

static void flush(s32 fd) {
  if (out_size && (u32)rf_call8(rf_setup_write, (u32)fd, (u32)out, out_size, 0, 0, 0, 0, 0) != out_size)
    failed = 1;
  out_size = 0;
}
__attribute__((noinline)) static void emit(s32 fd, char c) {
  out[out_size++] = c;
  if (out_size == sizeof out) flush(fd);
}
__attribute__((noinline)) static void emit_all(s32 fd, const char *s) {
  while (*s) emit(fd, *s++);
}

/* Whether `s` starts with text `n`. */
__attribute__((noinline)) static u32 starts(const char *s, u32 n) {
  const char *with = text_of(n);
  while (*with) {
    if (*s++ != *with++) return 0;
  }
  return 1;
}

/* An ini's next line into `line`, with its end if it has one: 0 when there are no more. */
__attribute__((noinline)) static u32 read_line(s32 fd) {
  u32 n = 0;
  while (n < sizeof line - 1) {
    if (in_at == in_size) {
      const s32 got = sceIoRead(fd, in, sizeof in);
      if (got < 0) failed = 1;
      in_at = in_size = 0;
      if (got <= 0) break;
      in_size = (u32)got;
    }
    const char c = in[in_at++];
    if (!n && (c & 0x80)) continue; /* the byte order mark PPSSPP starts its files with */
    line[n++] = c;
    if (c == '\n') break;
  }
  line[n] = 0;
  return n;
}

__attribute__((noinline)) static s32 open_ini(u32 path) {
  in_at = in_size = 0;
  return sceIoOpen(text_of(path), READ_ONLY, 0);
}

/* Copies the sections `a` and `b` of an ini as they are; one that isn't there has none. */
__attribute__((noinline)) static void copy_sections(s32 to, u32 path, u32 a, u32 b) {
  const s32 fd = open_ini(path);
  if (fd < 0) return;
  u32 copying = 0, n;
  while ((n = read_line(fd))) {
    if (line[0] == '[') copying = starts(line, a) || starts(line, b);
    if (!copying) continue;
    emit_all(to, line);
    if (n == sizeof line - 1) failed = 1; /* cut: longer than any PPSSPP writes */
    else if (line[n - 1] != '\n') emit(to, '\n');
  }
  sceIoClose(fd);
}

/*
 * Whether ppsspp.ini is there without all three settings. The relay is on as
 * Yes, or as Auto with the server among those added with their relay.
 */
static u32 lacking(void) {
  enum { NETWORK_ON, SERVER_OURS, RELAY_YES, RELAY_AUTO, RELAY_LIST, SERVER_NAME };
  const s32 fd = open_ini(MAIN_INI);
  if (fd < 0) return 0;
  u32 got = 0;
  while (read_line(fd)) {
    for (u32 k = NETWORK_ON; k <= RELAY_AUTO; k++) got |= starts(line, RIGHT + k) << k;
    if (!starts(line, RIGHT + RELAY_LIST)) continue;
    for (const char *p = line; *p; p++) got |= starts(p, RIGHT + SERVER_NAME) << RELAY_LIST;
  }
  sceIoClose(fd);
  const u32 both = 1 << NETWORK_ON | 1 << SERVER_OURS, listed = 1 << RELAY_AUTO | 1 << RELAY_LIST;
  return (got & both) != both || (!(got & 1 << RELAY_YES) && (got & listed) != listed);
}

__attribute__((noinline)) static u32 there(u32 path) {
  const s32 fd = sceIoOpen(text_of(path), READ_ONLY, 0);
  if (fd < 0) return 0;
  sceIoClose(fd);
  return 1;
}

/* Under another name until it's whole, so PPSSPP never reads half of one: 1 if it's there. */
static u32 write_ini(void) {
  const s32 fd = sceIoOpen(text_of(NEW_INI), WRITE_NEW, 0777);
  if (fd < 0) return 0;
  out_size = failed = 0;
  emit_all(fd, text_of(NETWORK));
  copy_sections(fd, MAIN_INI, SHADER_SETTINGS, SHADERS);
  copy_sections(fd, CONTROLS_INI, CONTROLS, CONTROLS);
  flush(fd);
  if (sceIoClose(fd) < 0) failed = 1;
  if (!failed) rf_call8(rf_setup_rename, (u32)text_of(NEW_INI), (u32)text_of(OWN_INI), 0, 0, 0, 0, 0, 0);
  if (there(OWN_INI)) return 1;
  /* The game has no call to remove a file: emptied, it takes no room, and the next try writes over it. */
  const s32 left = sceIoOpen(text_of(NEW_INI), WRITE_NEW, 0777);
  if (left >= 0) sceIoClose(left);
  return 0;
}

/* --- The window. --- */

enum { ASKING, WRITTEN, NOT_WRITTEN };
static u32 state;
static u32 asked; /* since Online was last turned on */

/* The settings are written, and wait for the game to start again: also past a save load. */
static u32 written(void) { return *rf_kept & RF_KEPT_PPSSPP_SETUP; }

static u32 buttons(u32 b) {
  if (state == ASKING && rf_town_ready() && (b & rf_confirm_button())) {
    state = NOT_WRITTEN;
    if (write_ini()) {
      *rf_kept |= RF_KEPT_PPSSPP_SETUP;
      state = WRITTEN;
    }
    return 0;
  }
  return (b & (RF_BUTTON_CIRCLE | RF_BUTTON_CROSS | RF_BUTTON_START)) != 0;
}

void rf_link_window(u8 *hud, const char *shown); /* link.c's */

static void draw(u8 *hud, u8 *printer) {
  (void)printer;
  if (!rf_town_ready()) return;
  char *p = rf_copy(shown, text_of(ASKING_TEXT + state));
  /* The buttons' line: × or ○ confirms, asking or not. */
  *rf_copy(p, text_of(BUTTONS + (state == ASKING ? 0 : 2) + !rf_confirm_is_cross())) = 0;
  rf_link_window(hud, shown);
}
static const struct rf_panel panel = {draw, buttons};

/* --- village-ghosts.c's calls. --- */

/* PPSSPP's networking is off (or a PSP's switch). */
u32 rf_setup_no_network(void) { return !rf_call8(rf_setup_wlan, 0, 0, 0, 0, 0, 0, 0, 0); }

/* Online was turned on: it may ask again. */
void rf_setup_again(void) { asked = 0; }

/*
 * With the Online row drawn, and Online not working for want of a setting:
 * opens the window once for each time Online is turned on. The row's help once
 * the settings are written and wait for the game to start again; else 0.
 */
const char *rf_setup_offer(void) {
  if (!rf_town_ready()) return 0;
  if (!asked && rf_menu_panel) {
    asked = 1;
    if (written() || (!there(OWN_INI) && lacking())) {
      state = written() ? WRITTEN : ASKING;
      rf_menu_panel(&panel);
    }
  }
  return written() ? text_of(HELP_TEXT) : 0;
}

void rf_setup_init(void) { asked = 0; }
