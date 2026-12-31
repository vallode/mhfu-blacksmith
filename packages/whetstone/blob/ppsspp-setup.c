/*
 * Setting PPSSPP up for online play (part of the Online setting, online.play;
 * docs/online-play.md, "The disc's own setup").
 *
 * PPSSPP needs three settings for Whetstone's server: networking on, the
 * server's name, and its packet relay set to Yes, which it greys out while a
 * game runs. All three can be a game's own, in PSP/SYSTEM/<disc ID>_ppsspp.ini
 * on the memory stick, which a game can write, and a Whetstone disc's ID is
 * nobody else's (src/patches/disc-id.ts). So where one of them is missing, the
 * disc writes that file by itself, the first time the village comes up after
 * the game starts. PPSSPP reads it the next time the game starts; Online
 * turned on before then opens a window that says to start it again.
 *
 * - Only a new file: over one that's there, PPSSPP writes its own settings as
 *   the game closes, so what we'd change would be lost.
 * - The settings a game's file leaves out stay the player's, but not the
 *   buttons (controls.ini) or the post-processing shaders (ppsspp.ini): with
 *   a file of its own, PPSSPP takes a game's from there alone. They're copied.
 *   The on-screen buttons stay the player's only if the file has their
 *   sections, even empty, so it has those.
 * - Nor where ppsspp.ini already has all three: then something else is wrong,
 *   such as a blocked port, and the row's help says so.
 * - Where the player never chose a nickname (ppsspp.ini has PPSSPP's own,
 *   "PPSSPP", or none), the file gives the hunter's name. The nickname alone
 *   is no reason to write it.
 * - A PPSSPP before 1.20 puts every setting a game's file leaves out
 *   (resolution, frameskip, skip buffer effects...) back to PPSSPP's default, not
 *   to the player's. Which PPSSPP runs can't be told: a ppsspp.ini with no
 *   packet relay setting is an older one's, or one updated since that hasn't
 *   saved its settings yet. So then the file has the player's settings too,
 *   copied from there. It's written whether or not Online is ever turned on,
 *   as everywhere: waiting for that left ways to go online with no file.
 * - PPSSPP has no ppsspp.ini either until its settings are closed or it is,
 *   the first time it's used: every setting is its own then, so all three
 *   are missing. A PSP isn't PPSSPP, and nothing is written there.
 */
#include "rf.h"
#include "game.h"
#include "keyboard.h"
#include "ppsspp-text.h"
#include "rf-util.h"

__attribute__((weak)) void rf_menu_panel(const struct rf_panel *panel);
/* The EBOOT's imports (src/patches/village-ghosts.ts). */
extern const u8 rf_setup_write[];  /* sceIoWrite */
extern const u8 rf_setup_rename[]; /* sceIoRename */
extern const u8 rf_setup_devctl[]; /* sceIoDevctl */
extern const u8 rf_setup_wlan[];   /* sceWlanGetSwitchState: PPSSPP's "Enable networking" */

extern u8 *const rf_ghost_players[]; /* the players table, which starts the save */

/*
 * The file's text and names, in the town bank with the
 * buffers (src/patches/ppsspp-setup.ts writes it, in this order), as the
 * blob's room is short and Online only comes up in the village.
 */
enum { MAIN_INI, CONTROLS_INI, OWN_INI, NEW_INI, NETWORK, KEPT_SECTIONS, RIGHT, SHADER_SETTINGS = RIGHT + 7, SHADERS,
       GENERAL, ACHIEVEMENTS = GENERAL + 6, NETWORK_SECTION, SYSTEM_SECTION, OURS, OURS_LAST = OURS + 2, CONTROLS, NICKNAME, NO_NICKNAME, OWN_NICKNAME };
extern const char rf_setup_text[];

__attribute__((noinline)) static const char *text_of(u32 n) {
  const char *s = rf_setup_text;
  for (; n; n--) {
    while (*s++) {}
  }
  return s;
}

#define READ_ONLY 1
#define NOT_FOUND ((s32)0x80010002)
#define WRITE_NEW 0x602 /* write, create, truncate */

/* --- The file. --- */

RF_TOWN_BEGIN
static char out[4096]; /* more than the file, as a rule: it goes in one write; with all the player's settings, in several */
static char in[4096]; /* ppsspp.ini is some 40 KB, and PPSSPP takes 100 us or more a read */
static u32 in_at, in_size;
static char line[1024];
static char shown[640]; /* a translation is longer, and in Japanese three bytes a character */
RF_TOWN_END
static u32 out_size;
static u32 failed;
static u32 sum;         /* of what was put out, to tell a change by */
static u32 main_there;    /* there's a ppsspp.ini, as lacking() read */
static u32 main_networks; /* ppsspp.ini has networking on, likewise */
static u32 main_relays;   /* ppsspp.ini has the relay's setting, whatever it says: PPSSPP 1.20 or later saved it, likewise */
static u32 right;     /* PPSSPP's own settings had all three when last read: there's nothing to do */
static u32 nicknamed; /* the player chose a nickname, as lacking() read */

/* Nowhere with no file (`fd` < 0): only summed. */
static void flush(s32 fd) {
  if (fd >= 0 && out_size && (u32)rf_call8(rf_setup_write, (u32)fd, (u32)out, out_size, 0, 0, 0, 0, 0) != out_size)
    failed = 1;
  out_size = 0;
}
__attribute__((noinline)) static void emit(s32 fd, char c) {
  out[out_size++] = c;
  sum = sum * 31 + (u8)c;
  if (out_size == sizeof out) flush(fd);
}
__attribute__((noinline)) static void emit_all(s32 fd, const char *s) {
  while (*s) emit(fd, *s++);
}

__attribute__((noinline)) static u32 begins(const char *s, const char *with) {
  while (*with) {
    if (*s++ != *with++) return 0;
  }
  return 1;
}
/* Whether `s` starts with text `n`. */
static u32 starts(const char *s, u32 n) { return begins(s, text_of(n)); }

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
  const s32 fd = sceIoOpen(text_of(path), READ_ONLY, 0);
  if (fd < 0 && fd != NOT_FOUND) failed = 1; /* there, but not for now */
  return fd;
}

/* Copies the sections `first` to `last` of an ini as they are, or, after our own lines for them (`bare`), without their names and those lines; one that isn't there has none. */
__attribute__((noinline)) static void copy_sections(s32 to, u32 path, u32 first, u32 last, u32 bare) {
  const s32 fd = open_ini(path);
  if (fd < 0) return;
  u32 copying = 0, n;
  while ((n = read_line(fd))) {
    if (line[0] == '[') {
      if (bare && copying) break;
      copying = 0;
      for (u32 k = first; k <= last; k++) copying |= starts(line, k);
      if (bare) continue;
    }
    if (!copying) continue;
    u32 ours = 0;
    for (u32 k = OURS; bare && k <= OURS_LAST; k++) ours |= starts(line, k);
    if (ours) continue;
    emit_all(to, line);
    if (n == sizeof line - 1) failed = 1; /* cut: longer than any PPSSPP writes */
    else if (line[n - 1] != '\n') emit(to, '\n');
  }
  sceIoClose(fd);
}

/* Whether `line` is a nickname the player chose: not empty, nor PPSSPP's own. */
static u32 chosen_nickname(void) {
  if (!starts(line, NICKNAME)) return 0;
  const char *end = line;
  for (const char *s = text_of(NICKNAME); *s; s++) end++;
  if ((u8)*end <= ' ') return 0;
  if (!starts(line, NO_NICKNAME)) return 1;
  end = line;
  for (const char *s = text_of(NO_NICKNAME); *s; s++) end++;
  while (*end && (u8)*end <= ' ') end++;
  return *end != 0; /* more than PPSSPP's own */
}

/* The hunter's name as the nickname, if it has one; '#' starts a comment there unless it's escaped. */
#define NAME_CHARS 8
static u32 emit_nickname(s32 fd) {
  const u8 *save = *rf_ghost_players;
  if (!save) return 0;
  from_ucs2(line, sizeof line, (const u16 *)(save + SAVE_FILE), NAME_CHARS);
  if (!line[0]) return 0;
  emit_all(fd, text_of(OWN_NICKNAME));
  for (const char *s = line; *s; s++) {
    if (*s == '#') emit(fd, '\\');
    emit(fd, *s);
  }
  emit(fd, '\n');
  return 1;
}

/* PPSSPP answers this device's "is it an emulator"; a PSP has no such device. */
static const char emulator_device[] = "kemulator:"; /* an array, so it isn't offered for translation */
static u32 emulator(void) {
  u32 yes = 0;
  return rf_call8(rf_setup_devctl, (u32)emulator_device, 3, 0, 0, (u32)&yes, sizeof yes, 0, 0) == 0 && yes;
}

/*
 * Whether PPSSPP's own settings aren't all three right: none are with no
 * ppsspp.ini. The relay is on as Yes, or as Auto with the server among those
 * added with their relay.
 */
static u32 lacking(void) {
  enum { NETWORK_ON, SERVER_OURS, RELAY_YES, RELAY_AUTO, RELAY_LIST, SERVER_NAME, RELAY_ANY };
  const s32 fd = open_ini(MAIN_INI);
  u32 got = 0;
  nicknamed = main_networks = main_relays = 0;
  main_there = fd >= 0;
  if (fd < 0) return 1;
  /* Found once: it's over a thousand lines, and the game stands still meanwhile. */
  const char *keys[RELAY_ANY + 1];
  for (u32 k = 0; k <= RELAY_ANY; k++) keys[k] = text_of(RIGHT + k);
  while (read_line(fd)) {
    for (u32 k = NETWORK_ON; k <= RELAY_AUTO; k++) got |= begins(line, keys[k]) << k;
    main_relays |= begins(line, keys[RELAY_ANY]);
    if (line[0] == 'N') nicknamed |= chosen_nickname();
    if (!begins(line, keys[RELAY_LIST])) continue;
    for (const char *p = line; *p; p++) got |= begins(p, keys[SERVER_NAME]) << RELAY_LIST;
  }
  sceIoClose(fd);
  main_networks = got & 1 << NETWORK_ON;
  const u32 both = 1 << NETWORK_ON | 1 << SERVER_OURS, listed = 1 << RELAY_AUTO | 1 << RELAY_LIST;
  return (got & both) != both || (!(got & 1 << RELAY_YES) && (got & listed) != listed);
}

/* The first byte of the file at `path`: 0 with none or an empty one, which is as good, or -1 if it can't be read. */
__attribute__((noinline)) static s32 first_byte(u32 path) {
  const s32 fd = open_ini(path);
  if (fd < 0) return fd == NOT_FOUND ? 0 : -1;
  const s32 got = sceIoRead(fd, in, 1);
  sceIoClose(fd);
  return got > 0 ? (u8)in[0] : got;
}

/*
 * The file's text into `fd`, after lacking(). Of a section that's there twice
 * PPSSPP takes the first, so the player's lines go under ours. A setting isn't
 * there twice: PPSSPP keeps the second as it was, which set_up() would read.
 */
static void put_ini(s32 fd) {
  out_size = failed = sum = 0;
  emit_all(fd, text_of(NETWORK));
  const u32 all = main_there && !main_relays;
  if (all) copy_sections(fd, MAIN_INI, NETWORK_SECTION, NETWORK_SECTION, 1);
  emit_all(fd, text_of(KEPT_SECTIONS));
  const u32 named = !nicknamed && emit_nickname(fd);
  if (all) copy_sections(fd, MAIN_INI, SYSTEM_SECTION, SYSTEM_SECTION, named);
  if (named) emit(fd, '\n');
  copy_sections(fd, MAIN_INI, SHADER_SETTINGS, all ? ACHIEVEMENTS : SHADERS, 0);
  copy_sections(fd, CONTROLS_INI, CONTROLS, CONTROLS, 0);
  flush(fd);
}

/* Writes the file at `path` over: 1 if it's whole. */
__attribute__((noinline)) static u32 put_file(u32 path) {
  const s32 fd = sceIoOpen(text_of(path), WRITE_NEW, 0777);
  if (fd < 0) return 0;
  put_ini(fd);
  if (sceIoClose(fd) < 0) failed = 1;
  return !failed;
}

/*
 * Under another name until it's whole, so PPSSPP never reads half of one, and
 * then renamed: 1 if it's there. A rename onto a file that's there (`over`)
 * doesn't work everywhere, so that one is written over, once the other has
 * shown there's room.
 */
static u32 write_ini(u32 over) {
  u32 done = put_file(NEW_INI);
  if (done && over) {
    done = put_file(OWN_INI);
    if (!done) {
      /* No room for both: the other's is this one's. */
      const s32 other = sceIoOpen(text_of(NEW_INI), WRITE_NEW, 0777);
      if (other >= 0) sceIoClose(other);
      done = put_file(OWN_INI);
    }
  } else if (done) {
    rf_call8(rf_setup_rename, (u32)text_of(NEW_INI), (u32)text_of(OWN_INI), 0, 0, 0, 0, 0, 0);
    done = first_byte(OWN_INI) != 0;
  }
  if (done && !over) return 1;
  /* The game has no call to remove a file: emptied, it takes no room, and the next try writes over it. */
  const s32 left = sceIoOpen(text_of(NEW_INI), WRITE_NEW, 0777);
  if (left >= 0) sceIoClose(left);
  return done;
}

/* The settings are written, and wait for the game to start again: also past a save load. */
static u32 written(void) { return *rf_kept & RF_KEPT_PPSSPP_SETUP; }

/* PPSSPP's networking is off (or a PSP's switch). */
u32 rf_setup_no_network(void) { return !rf_call8(rf_setup_wlan, 0, 0, 0, 0, 0, 0, 0, 0); }

/*
 * Until that start, the player may still change what the file copies in
 * PPSSPP, which the copies would undo: written over where they differ from
 * the file, whose sum is `file_sum`.
 */
static void refresh(u32 file_sum) {
  put_ini(-1);
  if (!failed && sum != file_sum) write_ini(1);
}

/*
 * Writes the file where it's missing and needed, and keeps it up to date: 1
 * if it waits for the game to start again, or couldn't be written.
 *
 * A savestate brings back the bit that says it waits as it was, so what can
 * be told is told anew. The game runs on the file if networking is on with
 * ppsspp.ini's off, or if the file isn't as we start it (PPSSPP starts its
 * own with a byte order mark). It doesn't yet if networking is off with the
 * file's on; with the file's off too, no restart would help. Nor is that
 * told with no ppsspp.ini: RetroArch's PPSSPP has none, and never reads the
 * game's file.
 */
static u32 set_up(void) {
  if (!emulator()) {
    right = 1;
    return 0;
  }
  failed = 0;
  const u32 needed = lacking();
  const s32 fd = open_ini(OWN_INI);
  const u32 empty = fd < 0 || !read_line(fd);
  if (empty) {
    if (fd >= 0) sceIoClose(fd);
    if (failed) return written(); /* one of them can't be read now: it isn't known what to write */
    right = !needed;
    *rf_kept &= ~(u32)RF_KEPT_PPSSPP_SETUP;
    if (needed && write_ini(fd >= 0)) *rf_kept |= RF_KEPT_PPSSPP_SETUP;
    return needed;
  }
  const u32 ours = starts(in, NETWORK);
  u32 networks = 0, file_sum = 0;
  do {
    networks |= starts(line, RIGHT);
    for (const char *p = line; *p; p++) file_sum = file_sum * 31 + (u8)*p;
  } while (read_line(fd));
  sceIoClose(fd);
  if (failed) return written();
  const u32 off = rf_setup_no_network();
  if (off && networks && main_there) *rf_kept |= RF_KEPT_PPSSPP_SETUP;
  else if ((off && !networks) || !ours || (!off && needed && !main_networks)) *rf_kept &= ~(u32)RF_KEPT_PPSSPP_SETUP;
  if (written() && ours) refresh(file_sum);
  return written();
}

/* --- The window. --- */

static u32 told; /* since Online was last turned on */

static u32 buttons(u32 b) {
  return (b & (RF_BUTTON_CIRCLE | RF_BUTTON_CROSS | RF_BUTTON_START)) != 0;
}

void rf_link_window(u8 *hud, const char *shown); /* link.c's */

#define BUTTON_ROW 8 /* the ninth, link.c's last */
static void draw(u8 *hud, u8 *printer) {
  (void)printer;
  if (!rf_town_ready()) return;
  char *p = rf_copy(shown, rf_setup_says[written() ? SAYS_WRITTEN : SAYS_NOT_WRITTEN]);
  /* The button on the window's last line, however many the text takes. */
  u32 row = 0;
  for (const char *s = shown; s < p; s++) row += *s == '\n';
  for (; row < BUTTON_ROW; row++) *p++ = '\n';
  *rf_copy(rf_copy(p, rf_confirm_is_cross() ? "~B01" : "~B00"), rf_setup_says[SAYS_CLOSE]) = 0;
  rf_link_window(hud, shown);
}
static const struct rf_panel panel = {draw, buttons};

/* --- village-ghosts.c's calls. --- */

/* Online was turned on: the window may open again. */
void rf_setup_again(void) { told = 0; }

/*
 * On entering a place in the village, and as a save dialog opens: writes the
 * settings if they're missing, and keeps them up to date while they wait for
 * the next start. Once PPSSPP's own have been seen to be right, they aren't
 * read again but for Online.
 */
void rf_setup_village(void) {
  if (!rf_town_ready() || (right && !written())) return;
  const s32 first = written() ? 0 : first_byte(OWN_INI);
  if (!first || first == '[') set_up(); /* none, or it may be ours */
}

/* The settings are written and the game hasn't started since: what's wrong online is that. */
u32 rf_setup_waits(void) { return written() != 0; }

/*
 * With the Online row drawn, and Online not working for want of a setting:
 * opens the window once for each time Online is turned on, trying again first
 * if the settings aren't written. The row's help once they are and wait for
 * the game to start again; else 0.
 */
const char *rf_setup_offer(void) {
  if (!rf_town_ready()) return 0;
  if (!told && rf_menu_panel) {
    told = 1;
    if (set_up()) rf_menu_panel(&panel);
  }
  return written() ? rf_setup_says[SAYS_HELP] : 0;
}

void rf_setup_init(void) { told = 0; }
