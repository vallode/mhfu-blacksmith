/*
 * The hunts kept (quests.huntStats, with hunt-stats.c, which counts them):
 * see hunt-log.h for what, and docs/hunt-stats.md, "All hunts".
 *
 * The save has the totals and the last HUNT_LOG records, so they come and go
 * with it: a hunt that wasn't saved never was. The file has every record, in
 * order after a header, a record's place being its number's. It's brought up
 * to date once a save has worked: the save's records are compared with the
 * file's and those that differ are written, then the header says which is the
 * last. So a write that failed is made good by the next, and after going back
 * to an older save its new hunts take the place of those that came after it.
 *
 * More of each hunt (struct hunt_extra) is in a second file, HUNTX_, since a
 * record can't grow. The save has only the last EXTRAS, so the file's are kept
 * for as long as the hunt in their place is the same one.
 *
 * It's written in one go on the game's main thread, in the town, once the
 * save dialog's memory stick work is over. No file is left open between frames: a
 * PSP put to sleep would lose it.
 */
#include "rf-util.h"
#include "hunt-log.h"

/* Found per disc (src/patches/hunt-log.ts). */
extern u8 *const rf_hunts_task[]; /* the global holding the save dialogs' object */
extern const u8 rf_hunts_write[], rf_hunts_lseek[], rf_hunts_rename[]; /* sceIo's */
extern const u8 rf_hunts_clock[]; /* sceRtcGetCurrentClockLocalTime */
extern const char rf_hunts_folder[]; /* data: the save's folder, "WHSTONE_EU"; empty for no file */
__attribute__((weak)) extern const char rf_version[]; /* data: "2026.12.01" (menu.ts) */

/* --- The save's. --- */

#define TOTALS (RF_SAVE_MORE - (1 + LOG_SLOTS) * RF_SAVE_DATA_BYTES) /* the card slot RF_HUNTS_CARD */
#define LOG_SLOTS 2
#define SLOT_RECORDS 32
#define HUNT_LOG (LOG_SLOTS * SLOT_RECORDS)
#define TOTALS_MAGIC 0x31544852 /* "RHT1" */
#define EXTRAS 20 /* the last hunts' extras the save has: what the totals' slot had room for */

struct totals {
  u32 empty; /* always 0, as each slot's: an empty Guild Card slot to the game */
  u32 magic;
  u32 id;    /* this hunter's file's */
  u32 count; /* hunts kept so far: the last one's number */
  struct hunt_class classes[WEAPON_CLASSES];
  struct hunt_monster monsters[EM_SPECIES];
  struct hunt_class lent; /* the hunts with lent gear, which are in the others too */
  /* Hunt n's place is (n - 1) % EXTRAS. All 0 in saves from before it. */
  struct hunt_extra recent[EXTRAS];
};
struct log_slot {
  u32 empty, pad;
  struct hunt_record records[SLOT_RECORDS];
};
_Static_assert(sizeof(struct totals) <= RF_SAVE_DATA_BYTES, "the totals are one Guild Card slot");
_Static_assert(sizeof(struct hunt_class) == 196 && sizeof(struct hunt_monster) == 12, "their sizes are in saves");
_Static_assert(__builtin_offsetof(struct totals, classes) == 0x10 &&
                   __builtin_offsetof(struct totals, monsters) == 0x87c &&
                   __builtin_offsetof(struct totals, lent) == 0xcb4 && __builtin_offsetof(struct totals, recent) == 0xd78,
               "where they are is in saves");
_Static_assert(sizeof(struct log_slot) <= RF_SAVE_DATA_BYTES, "32 records are one Guild Card slot");
_Static_assert(RF_HUNTS_CARD + 1 + LOG_SLOTS == RF_SAVE_MORE_CARD, "the slots end at RF_SAVE_MORE's");

static u8 *save;
static struct totals *totals;

static struct hunt_record *record(u32 number) {
  const u32 at = (number - 1) % HUNT_LOG;
  struct log_slot *slot =
      (struct log_slot *)(save + TOTALS + (1 + at / SLOT_RECORDS) * RF_SAVE_DATA_BYTES);
  return &slot->records[at % SLOT_RECORDS];
}

/* SceKernel's ScePspDateTime. */
struct clock {
  u16 year, month, day, hour, minute, second;
  u32 microsecond;
};

static void read_clock(struct clock *c) {
  if ((s32)rf_call8(rf_hunts_clock, (u32)c, 0, 0, 0, 0, 0, 0, 0) < 0) rf_zero(c, sizeof *c);
}

/* Seconds since 1970, with the years from March so a leap day ends one. */
static u32 seconds(const struct clock *c) {
  if (c->year < 1970 || c->year > 2100 || c->month < 1 || c->month > 12) return 0;
  const u32 y = c->year - (c->month < 3), m = (c->month + 9u) % 12;
  const u32 days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + c->day - 1 - 719468;
  return ((days * 24 + c->hour) * 60 + c->minute) * 60 + c->second;
}

u32 rf_hunts_id(void) { return totals->id; }

u32 rf_hunts_now(void) {
  struct clock now;
  read_clock(&now);
  return seconds(&now);
}

u32 rf_hunts_version(void) {
  u32 n = 0;
  if (!(u32)rf_version) return 0;
  /* "2026.12.16.2": the date's eight digits. */
  for (u32 k = 0, digits = 0; digits < 8 && rf_version[k]; k++) {
    if (rf_version[k] == '.') continue;
    n = n * 10 + (u32)(rf_version[k] - '0');
    digits++;
  }
  return n;
}

static u32 saving_to; /* the last hunt in the save being written, 0 when none is */
static u8 running;    /* and the memory stick's work has begun */
static u32 due;       /* the last hunt to bring the file up to */

void rf_hunts_load(u8 *s) {
  save = s;
  totals = (struct totals *)(save + TOTALS);
  if (totals->magic == TOTALS_MAGIC) return;
  rf_zero(totals, (1 + LOG_SLOTS) * RF_SAVE_DATA_BYTES);
  totals->magic = TOTALS_MAGIC;
}

const struct hunt_class *rf_hunts_class(u32 c) {
  return c == LENT_GEAR ? &totals->lent : &totals->classes[c];
}

const struct hunt_monster *rf_hunts_monster(u32 em) { return &totals->monsters[em]; }

const struct hunt_record *rf_hunts_recent(u32 back) {
  if (!totals || back >= HUNT_LOG || back >= totals->count) return 0;
  return record(totals->count - back);
}

/* Says which record an extra is of: never 0, so an empty one is nobody's. */
static u16 tag_of(const struct hunt_record *r) {
  u32 n = (r->number * 0x01000193 ^ r->ended) * 0x01000193;
  n = (n ^ r->quest) * 0x01000193;
  const u16 tag = (u16)(n >> 16);
  return tag ? tag : 1;
}

const struct hunt_extra *rf_hunts_extra(const struct hunt_record *r) {
  if (!totals || !r || !r->number || r->number > totals->count || totals->count - r->number >= EXTRAS)
    return 0;
  const struct hunt_extra *e = &totals->recent[(r->number - 1) % EXTRAS];
  return e->tag == tag_of(r) ? e : 0;
}

/* By words: assigning a struct would call memcpy, which the blob doesn't have. */
static void copy_words(void *to, const void *from, u32 bytes) {
  for (u32 w = 0; w < bytes / 4; w++) ((u32 *)to)[w] = ((const u32 *)from)[w];
}

static u16 capped(u32 n) { return (u16)(n > 0xffff ? 0xffff : n); }
static u8 byte(u32 n) { return (u8)(n > 0xff ? 0xff : n); }
static void add_half(u16 *to, u32 n) { *to = capped(*to + n); }

/* A large monster's species: the quest's own answer, as its table isn't there in the town. */
static int is_large(const struct hunt *h, u32 em) { return h->large[em >> 5] >> (em & 31) & 1; }

/* Whether a cleared quest, or an emergency won on it, was to hunt it: if it's neither slain nor captured, it was driven off. */
static int driven_off(const struct hunt *h, u32 em) {
  if (h->result != HUNT_CLEARED) return 0;
  if (h->second == em) return 1;
  for (u32 k = 0; k < GOALS; k++) {
    if (h->goals[k] == em) return 1;
  }
  return 0;
}

static void add_up(struct hunt_class *c, const struct hunt *h, u32 slain, u32 captured, u32 zenny) {
  struct hunt_sums *sums = &c->sums;
  rf_hunts_merge(c->v, h->v);
  sums->hunts++;
  if (h->result == HUNT_CLEARED) sums->cleared++;
  if (h->result == HUNT_FAILED) sums->failed++;
  rf_hunts_sum(&sums->party_damage, h->party_damage);
  rf_hunts_sum(&sums->slain, slain);
  rf_hunts_sum(&sums->captured, captured);
  rf_hunts_sum(&sums->parts, h->parts);
  rf_hunts_sum(&sums->small, h->small);
  rf_hunts_sum(&sums->zenny, zenny);
}

/* Large monsters on the quest that weren't beaten, after those that were: with a count of 0. */
static void add_unbeaten(struct hunt_record *r, const struct hunt *h, u32 at) {
  if (!h->foes) return;
  for (u32 em = 1; em < EM_SPECIES && at < HUNT_MONSTERS; em++) {
    if (!h->foes[em] || h->slain[em] || h->captured[em] || driven_off(h, em) || !is_large(h, em))
      continue;
    r->monsters[at++].em = (u8)em;
  }
}

static void keep_extra(const struct hunt_record *r, const struct hunt *h) {
  struct hunt_extra *e = &totals->recent[(r->number - 1) % EXTRAS];
  rf_zero(e, sizeof *e);
  if (!h->extra && !h->foes) return;
  if (h->extra) {
    for (u32 k = 0; k < sizeof *e; k++) ((u8 *)e)[k] = ((const u8 *)h->extra)[k];
  }
  for (u32 k = 0; k < HUNT_MONSTERS; k++) {
    const u32 em = r->monsters[k].em;
    u32 foe = em && h->foes ? h->foes[em] : 0;
    /* Its count is 0 too, as an unbeaten one's is: this is how they're told apart. */
    if (em && h->foes && !r->monsters[k].count && driven_off(h, em))
      foe = (foe & (HUNT_ELITE_BEATEN | HUNT_ELITE_UNBEATEN)) | HUNT_LEFT_BEATEN;
    e->foes[k] = (u8)(foe & ~HUNT_FOE_THERE);
  }
  e->tag = tag_of(r);
}

void rf_hunts_add(const struct hunt *h) {
  if (h->weapon_class >= WEAPON_CLASSES) return;
  struct clock now;
  read_clock(&now);
  if (!totals->id) {
    /* The hunter's own, so one made later in the same place has another file. */
    u32 id = 0x811c9dc5;
    const u8 *from[2] = {(const u8 *)&now, save + SAVE_FILE};
    for (u32 k = 0; k < 2; k++) {
      for (u32 n = 0; n < 16; n++) id = (id ^ from[k][n]) * 0x01000193;
    }
    totals->id = id ? id : 1;
  }
  struct hunt_record *r = record(++totals->count);
  rf_zero(r, sizeof *r);
  r->number = totals->count;
  r->ended = seconds(&now);
  r->version = rf_hunts_version();
  r->quest = h->quest;
  r->weapon = h->weapon;
  r->weapon_class = h->weapon_class;
  r->result = h->result;
  r->hunters = byte(h->hunters);
  r->comrades = byte(h->comrades);
  const u32 zenny = h->result == HUNT_CLEARED && h->zenny > 0 ? (u32)h->zenny : 0;
  r->zenny = zenny;
  r->party_damage = h->party_damage;
  r->parts = byte(h->parts);
  r->party_faints = byte(h->party_faints);
  u32 slain = 0, captured = 0, kinds = 0;
  for (u32 em = 1; em < EM_SPECIES; em++) {
    if (!(h->slain[em] | h->captured[em]) && !driven_off(h, em)) continue;
    if (!is_large(h, em)) continue;
    const u32 s = h->slain[em], c = h->captured[em];
    slain += s, captured += c;
    if (kinds < HUNT_MONSTERS) {
      r->monsters[kinds].em = (u8)em;
      r->monsters[kinds].count = (u8)((s > 15 ? 15 : s) | (c > 15 ? 15 : c) << 4);
    }
    kinds++;
  }
  add_unbeaten(r, h, kinds);
  r->flags = (h->lent ? HUNT_LENT : 0) | (u32)h->rank << HUNT_RANK_SHIFT | (h->pacts & HUNT_PACTS);
  r->slain = byte(slain);
  r->captured = byte(captured);
  r->damage = h->v[S_DAMAGE];
  r->element = h->v[S_ELEMENT];
  r->small_damage = h->v[S_SMALL];
  r->fixed = h->v[S_FIXED];
  for (u32 k = S_HITS; k < STATS; k++) {
    const u32 unit = k == S_DISTANCE ? METRE : k == S_UNHURT || k == S_COMBAT || k == S_TIME ? SECOND : 1;
    r->counts[k - S_HITS] = capped(h->v[k] / unit);
  }
  keep_extra(r, h);

  add_up(&totals->classes[h->weapon_class], h, slain, captured, zenny);
  if (h->lent) add_up(&totals->lent, h, slain, captured, zenny);
  const u32 time = r->counts[S_TIME - S_HITS];
  for (u32 em = 1; em < EM_SPECIES; em++) {
    struct hunt_monster *m = &totals->monsters[em];
    rf_hunts_sum(&m->damage, h->hurt[em]);
    const u32 hunted = (u32)h->slain[em] + h->captured[em];
    if (!hunted) continue;
    add_half(&m->slain, h->slain[em]);
    add_half(&m->captured, h->captured[em]);
    if (h->result != HUNT_CLEARED) continue;
    add_half(&m->hunts, 1);
    if (kinds == 1 && slain + captured == 1 && is_large(h, em) && time && (!m->fastest || time < m->fastest))
      m->fastest = (u16)time;
  }
}

/* --- The file's. --- */

#define READ_ONLY 1
#define READ_WRITE 3
#define CREATE 0xa00 /* made, or an error if it's there: it may hold hunts */
#define FILE_MAGIC 0x31484857 /* "WHH1" */
#define MORE_MAGIC 0x31584857 /* "WHX1": HUNTX_, the extras */

/* As long as a record; in HUNTS_ in the place of one. */
struct file_header {
  u32 magic;
  u16 header_bytes, record_bytes;
  u32 id;
  u32 first; /* the number of the first record in the file */
  u32 last;  /* and of the last that counts: any after it are from a save gone back on */
  u16 name[10]; /* the hunter's, UTF-16 */
  u32 later[22];
};
_Static_assert(sizeof(struct file_header) == sizeof(struct hunt_record), "the header is a record long");

/* The PSP Go keeps its saves in its own memory when the game is there. */
static const char *const devices[] = {"ms0", "ef0"};
#define DEVICES (sizeof devices / sizeof *devices)

/* The file is only written in the town, so what it's compared in is the town's memory. */
#define PIECE 16
RF_TOWN_BEGIN
static struct hunt_record ours[PIECE] __attribute__((aligned(64)));
static struct hunt_record theirs[PIECE] __attribute__((aligned(64)));
RF_TOWN_END

/* The save's folder, unterminated: to after it. */
static char *folder(char *path, const char *device) {
  path = rf_copy(path, device);
  path = rf_copy(path, ":/PSP/SAVEDATA/");
  path = rf_copy(path, rf_hunts_folder);
  return rf_copy(path, "/");
}
#define PATH 64
/* In these, `more` is the extras' file rather than the records'. */
static u32 entry_bytes(int more) { return more ? sizeof(struct hunt_extra) : sizeof(struct hunt_record); }

static void file_path(char *path, const char *device, int more, const char *type) {
  path = rf_copy(folder(path, device), more ? "HUNTX_" : "HUNTS_");
  for (s32 k = 28; k >= 0; k -= 4) *path++ = "0123456789ABCDEF"[totals->id >> k & 15];
  *rf_copy(path, type) = 0;
}

static int seek(s32 fd, u32 from) {
  /* The offset is 64 bits, which the PSP passes in $a2 and $a3. */
  return rf_call8(rf_hunts_lseek, (u32)fd, 0, from, 0, 0, 0, 0, 0) == from;
}
/* The bytes read at `from`, negative if they couldn't be. */
static s32 get(s32 fd, u32 from, void *data, u32 bytes) {
  if (!seek(fd, from)) return -1;
  return (s32)rf_call8(sceIoRead, (u32)fd, (u32)data, bytes, 0, 0, 0, 0, 0);
}
/* 1 if all of them were written. */
static int put(s32 fd, u32 from, const void *data, u32 bytes) {
  return seek(fd, from) && rf_call8(rf_hunts_write, (u32)fd, (u32)data, bytes, 0, 0, 0, 0, 0) == bytes;
}

static s32 open(const char *path, s32 flags) { return sceIoOpen(path, flags, 0777); }

static int ours_header(const struct file_header *f, u32 to, int more) {
  return f->magic == (more ? MORE_MAGIC : FILE_MAGIC) && f->header_bytes == sizeof *f &&
         f->record_bytes == entry_bytes(more) && f->id == totals->id && f->first && f->first <= to;
}

/* Sets aside a file that isn't this hunter's history, under the first name free: 1 if it's gone. */
static int set_aside(const char *path, const char *device, int more) {
  char other[PATH], type[] = ".OL1";
  for (; type[3] <= '9'; type[3]++) {
    file_path(other, device, more, type);
    const s32 fd = open(other, READ_ONLY);
    if (fd < 0) return (s32)rf_call8(rf_hunts_rename, (u32)path, (u32)other, 0, 0, 0, 0, 0, 0) >= 0;
    sceIoClose(fd);
  }
  return 0;
}

/*
 * One of the hunter's files, open with its header in `f`: the one there, or a new one from record
 * `first`. One that can't be read is left for the next save; one that isn't ours, or starts after
 * every hunt of the save, is set aside. Nothing that holds hunts is ever emptied. `device` is the
 * one to look on, or DEVICES for any, and is left as the file's.
 */
static s32 open_file(struct file_header *f, u32 first, u32 to, int more, u32 *device) {
  char path[PATH];
  const u32 from = *device < DEVICES ? *device : 0;
  const u32 end = *device < DEVICES ? *device + 1 : DEVICES;
  for (u32 d = from; d < end; d++) {
    file_path(path, devices[d], more, ".BIN");
    const s32 fd = open(path, READ_WRITE);
    if (fd < 0) continue;
    const s32 read = sceIoRead(fd, f, sizeof *f);
    if (read == sizeof *f && ours_header(f, to, more)) {
      *device = d;
      return fd;
    }
    sceIoClose(fd);
    if (read < 0 || !set_aside(path, devices[d], more)) return -1;
    break;
  }
  for (u32 d = from; d < end; d++) {
    /* Where the save is. */
    *rf_copy(folder(path, devices[d]), "MHP2NDG.BIN") = 0;
    s32 fd = open(path, READ_ONLY);
    if (fd < 0) continue;
    sceIoClose(fd);
    file_path(path, devices[d], more, ".BIN");
    fd = open(path, READ_WRITE | CREATE);
    if (fd < 0) continue;
    rf_zero(f, sizeof *f);
    f->magic = more ? MORE_MAGIC : FILE_MAGIC;
    f->header_bytes = sizeof *f;
    f->record_bytes = (u16)entry_bytes(more);
    f->id = totals->id;
    f->first = first;
    f->last = first - 1;
    /* First, so every record goes at the file's end or before it. */
    if (put(fd, 0, f, sizeof *f)) {
      *device = d;
      return fd;
    }
    sceIoClose(fd);
    return -1;
  }
  return -1;
}

/* What the save has for hunt `n`'s place in a file. */
static void take(u8 *to, u32 n, int more) {
  const void *from = record(n);
  if (more) from = rf_hunts_extra(record(n));
  if (from)
    copy_words(to, from, entry_bytes(more));
  else
    rf_zero(to, entry_bytes(more));
}

/* Brings the open file up to hunt `to`, from `first`, the oldest the save has. */
static void update(s32 fd, struct file_header *f, u32 first, u32 to, int more) {
  const u32 size = entry_bytes(more), piece = sizeof ours / size;
  u8 *const mine = (u8 *)ours, *const its = (u8 *)theirs;
  if (first < f->first) first = f->first;
  int changed = f->last != to;
  /* Hunts the file missed and the save no longer has: places without a number. */
  rf_zero(ours, sizeof ours);
  for (u32 n = f->last + 1; n < first;) {
    const u32 count = first - n < piece ? first - n : piece;
    if (!put(fd, sizeof *f + (n - f->first) * size, mine, count * size)) return;
    n += count;
  }
  for (u32 n = first; n <= to;) {
    const u32 count = to - n + 1 < piece ? to - n + 1 : piece;
    const u32 from = sizeof *f + (n - f->first) * size, bytes = count * size;
    for (u32 k = 0; k < count; k++) take(mine + k * size, n + k, more);
    rf_zero(theirs, sizeof theirs);
    const s32 got = get(fd, from, theirs, bytes);
    if (more) {
      /* Writing without knowing what's there could lose what only the file has. */
      if (got < 0) return;
      /* An extra the save has let go of, of the same hunt still: the file's stays. */
      for (u32 k = 0; k < count; k++) {
        struct hunt_extra *mine_k = (struct hunt_extra *)(mine + k * size);
        const struct hunt_extra *its_k = (const struct hunt_extra *)(its + k * size);
        if (!mine_k->tag && its_k->tag == tag_of(record(n + k))) copy_words(mine_k, its_k, size);
      }
    }
    n += count;
    if (got == (s32)bytes && rf_same(mine, its, bytes)) continue;
    if (!put(fd, from, mine, bytes)) return;
    changed = 1;
  }
  /* The name too: Change Name (face-gender.c) may have changed it since. */
  const u16 *name = (const u16 *)(save + SAVE_FILE);
  for (u32 k = 0, ended = 0; k < sizeof f->name / sizeof *f->name; k++) {
    if (k >= NAME || !name[k]) ended = 1;
    const u16 c = ended ? 0 : name[k];
    if (f->name[k] != c) f->name[k] = c, changed = 1;
  }
  if (!changed) return;
  f->last = to;
  put(fd, 0, f, sizeof *f);
}

/* The records' file, then the extras' beside it: whatever goes wrong with that one, the first is done. */
static void write_files(u32 to) {
  if (!rf_hunts_folder[0]) return;
  const u32 first = to > HUNT_LOG ? to - HUNT_LOG + 1 : 1;
  u32 device = DEVICES, start = first;
  struct file_header f;
  for (int more = 0; more <= 1; more++) {
    const s32 fd = open_file(&f, start, to, more, &device);
    if (fd < 0) return;
    /* A new extras' file starts where the records' does, so a hunt has the same place in both. */
    start = f.first;
    update(fd, &f, first, to, more);
    sceIoClose(fd);
  }
}

/* The save dialogs' object: the memory stick's work going on, and its SceUtilitySavedataParam's. */
#define TASK_RUNNING 0x970
#define TASK_RESULT 0x34 /* 0 for done */
#define TASK_MODE 0x48
#define MODE_AUTOSAVE 1
#define MODE_SAVE 3

void rf_hunts_saving(void) {
  saving_to = totals->count;
  running = 0;
}

void rf_hunts_frame(void) {
  if (saving_to) {
    const u8 *task = *rf_hunts_task;
    if (!rf_in_ram_words(task)) return;
    const u32 mode = *(const u32 *)(task + TASK_MODE);
    if (task[TASK_RUNNING]) {
      if (mode == MODE_AUTOSAVE || mode == MODE_SAVE) running = 1;
    } else if (running) {
      /* One that failed can be tried again from the dialog, with no new copy made. */
      running = 0;
      if (!*(const u32 *)(task + TASK_RESULT)) {
        due = saving_to;
        saving_to = 0;
      }
    }
  }
  if (!due || !rf_town_ready()) return;
  write_files(due);
  due = 0;
}
