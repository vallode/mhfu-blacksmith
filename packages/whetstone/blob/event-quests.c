/*
 * Event quests from the server (online.eventQuests, with online.play): the
 * quests Whetstone's server hands out, weekly challenges and the like, on
 * the Gathering Hall's Event Quest board, as if they had been downloaded.
 *
 * Where the game keeps them (src/patches/event-quests.ts finds the
 * addresses): the save holds six download slots (FUComplete's EBOOT: 18
 * smaller ones) from +0x142300, each a quest file in QuestCipher. When the
 * game reads the save, `load(task, image, no_copy)` checks it, decrypts
 * each slot that isn't empty, copies its title into the task's table
 * (`title(task, quest, slot)`) and, unless `no_copy`, writes the plain quest
 * back over the slot. The board lists the slots with a title and finds a
 * quest by its ID; accepting and departing read the plain quest there. The
 * image is a scratch copy of the save file that the Event Quest counter
 * reads again each time it opens, never the save the game writes back.
 *
 * So hook 8 takes the save task's call to `load`, makes it, and then, when
 * the slots were made plain, puts each of the server's quests it has into a
 * slot of its own (an empty one first, from the last; else the last ones)
 * and gives it its title. They're there for as long as the image is, and
 * never saved. The game's own downloads keep the slots left: with all six
 * full, the last ones' downloads are off the board while the server's
 * quests are in, and back once offline. A slot that holds a quest with the
 * same ID (the server's IDs aren't the game's own, but a save may hold
 * anything) is the one it goes in, so an ID is never listed twice.
 *
 * Getting them (apps/adhoc-server/src/events.ts): while the Online
 * Gathering Hall is up (the game's own online state, not the village
 * ghosts' net), a PDP socket of its own asks the beacon for the list
 * (EVENTS_ASK), and the server answers EVENTS_LIST: each quest's ID, size
 * and version. The blob then fetches each quest it lacks, one at a time:
 * it asks for each part (EVENTS_GET), and the server answers EVENTS_PART,
 * PART_BYTES of the plain quest at a time. A quest whole, and looking like
 * one (its magic, its ID), goes on the boards. The list is asked for again
 * every few minutes; a new version or a quest the server stopped listing
 * changes the boards at the next load (see `shown`).
 */
#include "beacon.h"
#include "rf.h"

/* Found per disc. */
extern const u8 rf_events_site[];  /* hook 8's site: the save task's call to load */
extern const u8 rf_events_title[]; /* title(task, quest, slot) */
extern u8 *const rf_events_state[];
extern const u8 rf_events_link[];
extern const u8 rf_events_pdp_create[];
extern const u8 rf_events_pdp_delete[];
extern const u8 rf_events_pdp_send[];
extern const u8 rf_events_pdp_recv[];
extern const u8 rf_events_ether[];
/* Constants, not addresses. */
extern const u8 rf_events_online[]; /* the network state's online word's offset (bit 0) */
extern const u8 rf_events_slots[];  /* the save's download slots: 6, FUComplete 18 */
extern const u8 rf_events_stride[]; /* and each one's bytes: 0x6810, FUComplete 0x22B0 */
/* FUComplete's slot stub, which its PRELOAD.BIN loads at boot (0x08A35FF0); 0 on other discs. */
extern u8 rf_events_fuc_stub[] __attribute__((weak)); /* written: not const */

#define SLOTS_AT 0x142300 /* the first slot, in the save image */
#define MAX_SLOTS 18

/* The packets (apps/adhoc-server/src/events.ts). */
#define EVENTS_PORT 20104 /* hunter marks' is 20103 */
#define MAGIC 0x314b4e4c  /* 'LNK1' */
#define HEADER 8
#define EVENTS_ASK 13
#define EVENTS_LIST 14
#define EVENTS_GET 15
#define EVENTS_PART 16
#define LIST_ENTRY 8 /* id u16, size u16, version u32 */
#define PART_HEAD 8  /* id u16, part u16, version u32 */

/* The quests kept: as many as the vanilla board has slots, each as big as a FUComplete slot. */
#define EVENTS_MAX 6
#define QUEST_MAX 0x22b0
#define PART_BYTES 1024
#define PARTS ((QUEST_MAX + PART_BYTES - 1) / PART_BYTES)
#define QUEST_MAGIC 0x4c   /* a plain quest's first word: its header's offset */
#define QUEST_ID 100       /* u16: the quest's ID */
#define FIRST_ID 60000     /* an event quest's */
#define LAST_ID 60999

#define OPEN_EVERY 30      /* frames between tries to open the socket: 1 s */
#define ASK_EVERY 150      /* frames between asks until a list is heard: 5 s */
#define ASK_AGAIN 9000     /* and after: 5 minutes */
#define GET_EVERY 2        /* frames between asks for a part */
#define WOULD_BLOCK 0x80410709
#define NET_UP 1
#define NET_PROGRESS 5
#define NET_ALL_UP 4
#define SOCKET_BUFFER 0x2000
#define READS 4

struct quest {
  u16 id;
  u16 size; /* 0: none */
  u32 version;
};
/* What the server lists, a place each: quest k is fetched into files[k]. */
static struct quest quests[EVENTS_MAX];
/*
 * What files[k] holds, which the boards read: FUComplete's bundled board
 * where it stands, at any moment (`live`), and the others only through
 * load, which copies it into the save's slots. So on FUComplete it changes
 * only where nothing can be reading it half way: an empty one is filled
 * with its first word (QUEST_MAGIC) last, as a quest's first word 0 reads
 * as empty; one that shows a quest is changed or cleared only in load, as
 * the save is read again for the board, so never under the board or a
 * quest accepted from it. Until then, the version it has stays on the
 * board, and a quest the server no longer lists too; and as `incoming`
 * holds the one quest that waits, the next is fetched once it's in. Other
 * discs read nothing of it but in load, so a quest goes in as it comes.
 */
static struct quest shown[EVENTS_MAX];
static u8 files[EVENTS_MAX][QUEST_MAX] __attribute__((aligned(4)));
/* The quest being fetched, a part at a time, into a buffer of its own. */
static u8 incoming[QUEST_MAX] __attribute__((aligned(4)));
static struct quest pending;
static s32 fetching = -1; /* the place it's for, or -1 */
static u32 have;          /* a bit per part in */
static u32 waiting;       /* it's whole, and waits for load: its place shows another quest */
static u32 live;          /* FUComplete's bundled board reads files[] where it stands */
/* A version that came whole but isn't a quest, a place each: not fetched again while listed. */
static struct quest bad[EVENTS_MAX];

static s32 sock = -1;
static u32 frames;
static u32 heard; /* a list came on this socket */
static u32 ask_now; /* the list's out of date: ask for it at the next frame */
static u32 next;  /* the place looked at first for the next quest to fetch */
static u8 own_mac[6];

static u32 parts_of(u32 size) {
  return (size + PART_BYTES - 1) / PART_BYTES;
}

static u32 same(const struct quest *a, const struct quest *b) {
  return a->id == b->id && a->size == b->size && a->version == b->version;
}

static void set(struct quest *to, const struct quest *from) {
  to->id = from->id;
  to->size = from->size;
  to->version = from->version;
}

/* Online, and the game's ad hoc net all up (hunter-marks.c's). */
static int online(void) {
  const u8 *state = *rf_events_state;
  return state && (*(const u32 *)(state + (u32)rf_events_online) & 1) &&
         rf_events_link[0] == NET_UP && rf_events_link[NET_PROGRESS] == NET_ALL_UP;
}

static void close_socket(void) {
  if (sock >= 0) ((s32(*)(s32, u32))rf_events_pdp_delete)(sock, 0);
  sock = -1;
  heard = 0;
}

/* A link packet to the beacon: its header, then `body` (at most 4 bytes). */
static void to_beacon(u32 type, u32 body, u32 size) {
  static const u8 beacon[6] = RF_BEACON_BSSID;
  static u32 out[(HEADER + 4) / 4]; /* static: the pad hook's stack is the game's */
  out[0] = MAGIC;
  out[1] = type;
  out[2] = body;
  rf_call8(rf_events_pdp_send, (u32)sock, (u32)beacon, EVENTS_PORT, (u32)out, HEADER + size, 0, 1,
           0);
}

/* The incoming quest into files[fetching], its first word last. */
static void commit(void) {
  u8 *f = files[fetching];
  *(u32 *)f = 0;
  for (u32 b = 4; b < QUEST_MAX; b++) f[b] = b < pending.size ? incoming[b] : 0;
  *(u32 *)f = *(const u32 *)incoming;
  set(&shown[fetching], &pending);
  fetching = -1;
  waiting = 0;
}

/*
 * EVENTS_LIST: each quest listed keeps its place, else takes a free one:
 * one showing that quest still, then an empty one, then any. Whether it
 * was taken: a list that doesn't add up isn't.
 */
static u32 take_list(const u8 *body, u32 length) {
  const u32 count = body[0];
  if (count > EVENTS_MAX || length < 4 + count * LIST_ENTRY) return 0;
  struct quest placed[EVENTS_MAX];
  for (u32 k = 0; k < EVENTS_MAX; k++) placed[k].id = placed[k].size = placed[k].version = 0;
  for (u32 pass = 0; pass < 4; pass++) {
    for (u32 l = 0; l < count; l++) {
      const u8 *e = body + 4 + l * LIST_ENTRY;
      struct quest q;
      q.id = e[0] | e[1] << 8;
      q.size = e[2] | e[3] << 8;
      q.version = e[4] | e[5] << 8 | e[6] << 16 | (u32)e[7] << 24;
      if (q.id < FIRST_ID || q.id > LAST_ID || q.size < QUEST_ID + 2 || q.size > QUEST_MAX) continue;
      u32 done = 0;
      for (u32 k = 0; k < EVENTS_MAX; k++) done |= placed[k].size && placed[k].id == q.id;
      for (u32 k = 0; k < EVENTS_MAX && !done; k++) {
        if (placed[k].size) continue;
        const u32 fits = pass == 0   ? quests[k].size && quests[k].id == q.id
                         : pass == 1 ? shown[k].size && shown[k].id == q.id
                         : pass == 2 ? !quests[k].size && !shown[k].size
                                     : 1;
        if (!fits) continue;
        set(&placed[k], &q);
        done = 1;
      }
    }
  }
  for (u32 k = 0; k < EVENTS_MAX; k++) set(&quests[k], &placed[k]);
  /* The quest being fetched, if no longer listed as it was, is fetched no more. */
  if (fetching >= 0 && !same(&quests[fetching], &pending)) {
    fetching = -1;
    waiting = 0;
  }
  return 1;
}

/* EVENTS_PART: a piece of the quest being fetched. */
static void take_part(const u8 *body, u32 length) {
  if (length < PART_HEAD || fetching < 0 || waiting) return;
  const u16 id = body[0] | body[1] << 8, part = body[2] | body[3] << 8;
  const u32 version = body[4] | body[5] << 8 | body[6] << 16 | (u32)body[7] << 24;
  if (id != pending.id || part >= parts_of(pending.size)) return;
  if (version != pending.version) {
    /* The server has another version now: the list again, at once, and no asks till it comes. */
    heard = 0;
    ask_now = 1;
    return;
  }
  const u32 at = part * PART_BYTES;
  const u32 want = pending.size - at < PART_BYTES ? pending.size - at : PART_BYTES;
  if (length - PART_HEAD != want) return;
  for (u32 b = 0; b < want; b++) incoming[at + b] = body[PART_HEAD + b];
  have |= 1u << part;
  if (have != (1u << parts_of(pending.size)) - 1) return;
  if (*(const u32 *)incoming != QUEST_MAGIC || *(const u16 *)(incoming + QUEST_ID) != pending.id) {
    set(&bad[fetching], &pending); /* not a quest: the version shown stays */
    fetching = -1;
  } else if (!shown[fetching].size || !live) {
    commit();
  } else {
    waiting = 1;
  }
}

/* Asks for the next part the quest being fetched lacks, taking up the next quest to fetch if none is. */
static void ask_part(void) {
  if (waiting) return;
  for (u32 n = 0; n < EVENTS_MAX && fetching < 0; n++) {
    const u32 k = (next + n) % EVENTS_MAX;
    if (!quests[k].size || same(&shown[k], &quests[k]) || same(&bad[k], &quests[k])) continue;
    fetching = k;
    set(&pending, &quests[k]);
    have = 0;
    next = k + 1;
  }
  if (fetching < 0) return;
  for (u32 part = 0; part < parts_of(pending.size); part++) {
    if (have & (1u << part)) continue;
    to_beacon(EVENTS_GET, pending.id | part << 16, 4);
    return;
  }
}

/*
 * FUComplete's Event Quest board. FUComplete's loader rewrites the lobby's
 * slot_get(ctx, n) (EU 0x09A88370) to jump into a stub of its own, which its
 * PRELOAD.BIN puts at 0x08A35FF0 at boot (not on the disc). With its event
 * quest byte (0x09A0077E) clear, as it ships, the board lists its 38 bundled
 * quests, an array of plain quests 0x22B0 apart from 0x08CD3EC0, and never
 * the save's slots; set, it lists the 18 slots, which load fills.
 *
 * So, for the bundled board: its two loops (the list, and finding a quest by
 * its ID) count to 38 + EVENTS_MAX, and the stub's bundled branch goes by
 * `tramp`, which hands quest 38 + k back as files[k], 0x22B0 apart like
 * the rest. A quest not (yet) in has its first word 0, which the lobby skips.
 * The stub is checked word by word first: another FUComplete is left alone.
 */
#define BUNDLED 38
#define STUB_BUNDLED 0x3c /* lui v0, 0x08cd; ori at, zero, 0x3ec0: the array, in two halves */
#define STUB_RESUME 0x44  /* where both branches meet: v0 + at + n * 0x22B0 is quest n */
/*
 * The loops' counts: each is a stub of its own that reads the byte and
 * takes `slti 18` with it set, `slti 38` with it clear. Only the second
 * is raised, so the slot board still stops at its 18.
 */
#define STUB_LIST 0x84    /* slti v0, s3, 38: the list's, bundled */
#define STUB_FIND 0xbc    /* slti v0, s1, 38: finding by ID's, bundled */
#define LUI_V0_ARRAY 0x3c0208cdu
#define ORI_AT_ARRAY 0x34013ec0u
#define SLTI_LIST 0x2a620000u
#define SLTI_FIND 0x2a220000u
_Static_assert(QUEST_MAX == 0x22b0, "files[] must be FUComplete's stride");

static u32 tramp[9];
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);

static u32 j_to(const volatile void *at) { return 0x08000000 | (((u32)at >> 2) & 0x03ffffff); }

static void fuc_board(void) {
  volatile u32 *stub = (volatile u32 *)rf_events_fuc_stub;
  if (!stub || stub[STUB_BUNDLED / 4] != LUI_V0_ARRAY || stub[STUB_BUNDLED / 4 + 1] != ORI_AT_ARRAY ||
      stub[STUB_LIST / 4] != (SLTI_LIST | BUNDLED) || stub[STUB_FIND / 4] != (SLTI_FIND | BUNDLED))
    return; /* not loaded yet, done already, or not the FUComplete this knows */
  const u32 ours = (u32)files - BUNDLED * QUEST_MAX; /* + n * 0x22B0 is files[n - 38] */
  tramp[0] = 0x2ca10000 | BUNDLED;            /* sltiu at, a1, 38 */
  tramp[1] = 0x10200004;                      /* beq at, zero, +4: ours */
  tramp[2] = LUI_V0_ARRAY;                    /* FUComplete's array */
  tramp[3] = ORI_AT_ARRAY;
  tramp[4] = j_to(stub + STUB_RESUME / 4);
  tramp[5] = 0;                               /* nop */
  tramp[6] = 0x3c020000 | ((ours + 0x8000) >> 16); /* lui v0, %hi(ours); at is 0 */
  tramp[7] = j_to(stub + STUB_RESUME / 4);
  tramp[8] = 0x24420000 | (ours & 0xffff);    /* addiu v0, v0, %lo(ours) */
  stub[STUB_LIST / 4] = SLTI_LIST | (BUNDLED + EVENTS_MAX);
  stub[STUB_FIND / 4] = SLTI_FIND | (BUNDLED + EVENTS_MAX);
  stub[STUB_BUNDLED / 4 + 1] = 0;             /* nop */
  stub[STUB_BUNDLED / 4] = j_to(tramp);
  live = 1;
  sceKernelDcacheWritebackAll();
  sceKernelIcacheInvalidateAll();
}

static void network(u8 *ctrl) {
  (void)ctrl;
  fuc_board();
  if (!online()) {
    close_socket();
    return;
  }
  frames++;
  if (sock < 0) {
    if (frames % OPEN_EVERY) return;
    ((s32(*)(u8 *))rf_events_ether)(own_mac);
    sock = ((s32(*)(const u8 *, u32, u32, u32))rf_events_pdp_create)(own_mac, EVENTS_PORT,
                                                                      SOCKET_BUFFER, 0);
    if (sock < 0) return;
    frames = 0; /* ask at once */
  }
  if (ask_now || frames % (heard ? ASK_AGAIN : ASK_EVERY) == 0) {
    ask_now = 0;
    to_beacon(EVENTS_ASK, 0, 0);
  }
  else if (heard && frames % GET_EVERY == 0) ask_part();
  static const u8 beacon[6] = RF_BEACON_BSSID;
  static u32 inbox[(HEADER + PART_HEAD + PART_BYTES) / 4 + 8];
  for (u32 n = 0; n < READS; n++) {
    u8 mac[6];
    u16 port;
    s32 length = sizeof inbox;
    const u32 r = rf_call8(rf_events_pdp_recv, (u32)sock, (u32)mac, (u32)&port, (u32)inbox,
                           (u32)&length, 0, 1, 0);
    if (r == WOULD_BLOCK) break;
    if ((s32)r < 0) {
      close_socket(); /* gone: opened again later */
      break;
    }
    const u8 *in = (const u8 *)inbox;
    u32 same = 1;
    for (u32 b = 0; b < 6; b++) same &= mac[b] == beacon[b];
    if (!same || length < HEADER || inbox[0] != MAGIC) continue;
    if (in[4] == EVENTS_LIST && length >= HEADER + 4) {
      heard |= take_list(in + HEADER, length - HEADER);
    } else if (in[4] == EVENTS_PART) {
      take_part(in + HEADER, length - HEADER);
    }
  }
}

/*
 * The slot a quest with this ID goes in, of those `taken` leaves: one with
 * the same ID, else an empty one from the last, else the last.
 */
static s32 slot_for(const u8 *slots, u32 count, u32 stride, u32 taken, u16 id) {
  for (s32 n = count - 1; n >= 0; n--) {
    const u8 *slot = slots + n * stride;
    if (!(taken & 1u << n) && *(const u32 *)slot == QUEST_MAGIC &&
        *(const u16 *)(slot + QUEST_ID) == id)
      return n;
  }
  for (s32 n = count - 1; n >= 0; n--)
    if (!(taken & 1u << n) && !*(const u32 *)(slots + n * stride)) return n;
  for (s32 n = count - 1; n >= 0; n--)
    if (!(taken & 1u << n)) return n;
  return -1;
}

static void load(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->site != (u32)rf_events_site) return;
  m->result = rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  /* The save is read again for the board: what waited goes on it now. */
  if (waiting) commit();
  for (u32 k = 0; k < EVENTS_MAX; k++) {
    if (shown[k].size && !(quests[k].size && quests[k].id == shown[k].id)) {
      *(u32 *)files[k] = 0;
      shown[k].size = 0;
    }
  }
  /* A save that failed its check, or slots left in QuestCipher: nothing to add to. */
  if (!m->result || m->args[2]) return;
  u8 *task = (u8 *)m->args[0], *slots = (u8 *)m->args[1] + SLOTS_AT;
  const u32 count = (u32)rf_events_slots, stride = (u32)rf_events_stride;
  if (count > MAX_SLOTS || stride < QUEST_MAX) return;
  u32 taken = 0;
  for (u32 k = 0; k < EVENTS_MAX; k++) {
    if (!shown[k].size) continue;
    const s32 n = slot_for(slots, count, stride, taken, shown[k].id);
    if (n < 0) return;
    taken |= 1u << n;
    u8 *slot = slots + n * stride;
    for (u32 b = 0; b < stride; b++) slot[b] = b < shown[k].size ? files[k][b] : 0;
    rf_call8(rf_events_title, (u32)task, (u32)slot, (u32)n, 0, 0, 0, 0, 0);
  }
}

void rf_event_quests_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_MENU, load);
  rf_on(RF_HOOK_PAD, network);
}
