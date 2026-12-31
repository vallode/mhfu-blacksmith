/*
 * The village ghosts' equipment: the ghosts nearest the hunter wear their
 * players' own armor (village-ghosts.c draws the rest bare, and these too
 * until their pieces are here).
 *
 * A piece is a file of DATA.BIN (src/patches/ghost-gear.ts says which, by the
 * equipment's kind and id, in rf_ghost_gear): a package of a mesh (PMO), a
 * skeleton (AHI) and a 64x64 texture (TMH). The game's own loader has room
 * for four hunters' pieces, so the blob keeps a cache of its own:
 *
 * - The memory is the end of the game's load arena, which the town leaves
 *   free (a quest fills it): held while ghosts are about, given back when
 *   they're gone or the hunter leaves, and at once when an allocation of the
 *   game's finds no room (heap_call). Without it, ghosts stay bare.
 * - A piece is read from the disc by the blob itself (the file's sectors
 *   from the table of contents, through the game's cipher where the disc has
 *   it), one every few frames, with DATA.BIN kept open and the last 256
 *   files' part of the table of contents kept, and kept as its bones, its mesh as
 *   the file has it, and its texture. A hunter's pieces are read only if its
 *   whole set fits. When the cache is full, a piece gives way only to a
 *   hunter well nearer than every hunter wearing it, once it has been here a
 *   while, so hunters passing each other don't trade pieces back and forth.
 * - A mesh is drawn as the game draws it: its own display lists, which hold
 *   their vertices and are placed by where they are (ORIGIN), skinned by
 *   the GE with a bone matrix a palette entry. A piece's bones follow the
 *   hunter's joints by the game's joint map for its kind; a bone's matrix is
 *   the mesh's scale, the bone's place in the piece's rest pose taken away,
 *   and the joint's pose.
 *
 * A piece or weapon under a dyed look comes with its dye (rf_wardrobe_dress), and the
 * same piece in another dye is another of the cache's.
 *
 * rf_ghost_gear is in the town bank (rf.h): nothing here reads it, or the
 * disc, unless rf_town_ready().
 */
#include "dyes.h"
#include "ghost-gear.h"
#include "rf-util.h"

extern const u8 rf_ghost_gear[];  /* the equipment's files (src/patches/ghost-gear.ts) */
extern const u8 rf_ghost_lseek[]; /* sceIoLseek */
extern const u8 rf_ghost_ge_sync[]; /* sceGeDrawSync */
extern struct heap *const rf_ghost_heap[]; /* the load arena's global */
extern const u8 rf_ghost_heap_alloc[]; /* alloc(heap, size, align), which every allocation of the arena's goes through */

/* rf_ghost_gear. */
#define NO_FILE 0xffff
#define FILE_BITS 12 /* a file's number; its sectors less one above them */
#define FILE_MASK ((1u << FILE_BITS) - 1)
#define SEX_FILES 8 /* u16s a sex: hair, face, skin, then the clothes under no plate, gauntlets, waist, leggings */
#define SEX_AT 8
#define KINDS_AT 40
#define MASKS_AT 96
#define ARMOR_KINDS 5
/*
 * The table's kinds, by a record's armour slot after its weapon: legs, head,
 * chest, arms, waist (the game's own kinds 0 to 4, its byte 1). The slot says
 * which: that byte is the table's number instead for a look worn in an empty
 * one (wardrobe.c), as releases to 2026.12.24.3 read it.
 */
static const u8 slot_kind[ARMOR_KINDS] = {3, 4, 0, 1, 2};
#define KIND_HELMET 4
#define KIND_FACE 5 /* not equipment: a cache entry's kind */
#define KIND_SKIN 6
#define KIND_WEAPON 7 /* ... and up: 7 and the weapon's class */
#define CLASSES 11
#define MASK_ALL 8 /* a helmet's face mask: the whole face, or its material 0 or 1 (2 << material) */

/* The cache's memory. */
#define STEP 0x10000
#define MOST 0x180000     /* twelve hunters' pieces fit */
#define LEAST 0x10000
#define HEADROOM 0x60000  /* left free in the arena, so going about the town takes nothing back from the cache */
#define RETRY 600         /* frames before asking again */
#define IDLE 90           /* frames without ghosts before the memory goes back */
#define SECTOR 2048
#define MAX_SECTORS 16    /* a piece's file: 16 at most on the disc */
#define ENTRIES 96
#define BONES 32
#define BONE_BYTES 16
#define JOINTS 21
#define MAX_COMMANDS 1024 /* a display list's: 100 or so */
#define WANTS 24
#define HUNTERS RF_GEAR_HUNTERS
#define LOAD_EVERY 3      /* frames between reads: a read holds the frame up */
#define GRACE 90          /* frames a piece no one has asked for keeps its hunter's distance */
#define HOLD 150          /* frames a piece read stays, whoever is nearer: what it cost isn't thrown away at once */
#define FAR 0xffff        /* a piece's distance when no one near asks for it */
#define STARVE 300        /* frames the nearest hunter waits before it may take a piece from any farther one */
#define HAIR 0x20304a      /* the hair colour every ghost has, as the GE has it (blue, green, red) */

struct bone {
  float at[3]; /* its place in the piece's rest pose */
  s32 joint;   /* the hunter's joint it follows */
};
_Static_assert(sizeof(struct bone) == BONE_BYTES, "bone");

struct tex {
  u32 pixels, clut;
  u8 format, clut_format, wide, high, swizzled, blocks;
};

enum { FREE, LOADED, BAD };
struct entry {
  u8 *at; /* its bones, then its mesh, pixels and palette, each on a 16-byte boundary */
  u32 bytes;
  u32 pmo;
  u32 used; /* the frame it was last asked for */
  struct tex tex;
  u16 file;
  u16 indices;
  u16 words;
  u16 near; /* the nearest hunter's distance that asked for it lately */
  u8 state, kind, nbones, dye;
  u32 read; /* the frame it was read */
};
static struct entry entries[ENTRIES];
static u8 *arena;
static u32 arena_bytes, arena_top;
static u32 retry, idle, now, wait;
static u32 io_failed; /* a read from the disc failed, not a file the crowd can't draw */
/* The nearest hunter's first missing piece, and how many frames it has been waiting for it. */
static u16 starved_file = NO_FILE;
static u8 starved_dye;
static u32 starved_for;
static s32 disc = -1; /* DATA.BIN, open while the cache lives */
struct rf_gear_stats rf_gear_stats;

/* Pieces asked for this frame and not in the cache, nearest hunter's first. */
struct want {
  u16 file, near;
  u8 kind, who, dye;
};
static struct want wants[WANTS];
static u32 nwants;
/* The hunters asking this frame, nearest first: how far, and what their missing pieces take at most. */
static struct {
  u16 near;
  u8 asked; /* it has a want of its own */
  u32 need;
} hunters[HUNTERS];
static u32 nhunters;
static const struct tex *bound; /* the texture the list has set */

#define TOC_FILES 256 /* the table of contents' window kept: its files' first sectors, and the next's */
static u32 words_at[TOC_FILES + 1];
static u32 toc_at; /* the window's first file, from 1: 0 for none */

/* The hunter's joint a piece's bone follows, by the piece's kind: the game's own joint map. */
static const s8 map_plate[] = {-1, 2, 9, 10, 11, 12, 15, 16, 19, 20};
static const s8 map_gauntlets[] = {-1, 10, 11, 12, 13, 14, 15, 16, 17, 18};
static const s8 map_waist[] = {-1, 2, 9, 3, 4, 6, 7};
static const s8 map_leggings[] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20};
static const s8 map_helmet[] = {-1, 10, 19, 20};
static const s8 map_face[] = {-1, 20};
static const struct {
  const s8 *joints;
  u32 n;
} maps[] = {
    {map_plate, sizeof map_plate}, {map_gauntlets, sizeof map_gauntlets}, {map_waist, sizeof map_waist},
    {map_leggings, sizeof map_leggings}, {map_helmet, sizeof map_helmet}, {map_face, sizeof map_face},
};

/*
 * Where a sheathed weapon sits, by its class (the game's weapon type: 0 great
 * sword, 1 heavy bowgun, 2 hammer, 3 lance, 4 sword and shield, 5 light
 * bowgun, 6 dual blades, 7 long sword, 8 hunting horn, 9 gunlance, 10 bow).
 * A weapon's skeleton has a root for each part the game carries apart: the
 * weapon, then a shield, the second blade or a bow's quiver. Each rides one
 * of the hunter's joints, at a place read off the town's own hunters
 * (docs/village-ghosts.md, "Equipment"): the three axes' rows, then the place.
 */
struct attach {
  s32 joint;
  float m[12];
};
#define BACK(a, b, c, d, e, f, g, h, i, x, y, z) {10, {a, b, c, d, e, f, g, h, i, x, y, z}}
#define GREAT BACK(0.602f, 0.524f, 0.056f, -0.051f, -0.026f, 0.798f, 0.524f, -0.604f, 0.014f, -47.0f, 51.0f, -19.0f)
#define NONE {-1, {0}}
#define SHIELD_ARM 17
static const struct attach attach[CLASSES][2] = {
    {GREAT, NONE},
    {BACK(0.024f, 0.066f, 0.797f, 0.313f, -0.734f, 0.051f, 0.736f, 0.311f, -0.048f, 40.0f, -14.0f, -25.0f), NONE},
    {BACK(-0.269f, 0.740f, -0.139f, 0.152f, -0.091f, -0.780f, -0.738f, -0.289f, -0.110f, 62.0f, 8.0f, -12.0f), NONE},
    {BACK(-0.001f, 0.130f, 0.891f, 0.900f, -0.006f, 0.002f, 0.006f, 0.891f, -0.130f, -1.2f, -24.0f, -20.0f),
     {SHIELD_ARM, {-0.989f, 0.043f, 0.139f, -0.009f, 0.935f, -0.355f, -0.145f, -0.352f, -0.924f, -18.0f, 2.0f, -14.0f}}},
    /* The sword hangs at the waist, a little loose: its place is the middle of where it swings. */
    {{9, {0.10427f, -0.99209f, -0.06976f, -0.11396f, -0.0816f, 0.99012f, -0.98799f, -0.09529f, -0.12157f, 31.6f, 1.3f, -16.4f}},
     {SHIELD_ARM, {0.989f, 0.139f, 0.052f, -0.102f, 0.893f, -0.438f, -0.108f, 0.428f, 0.898f, -21.0f, 2.2f, 5.0f}}},
    {BACK(0.966f, 0.017f, 0.259f, -0.254f, -0.144f, 0.957f, 0.053f, -0.989f, -0.134f, -21.0f, 6.0f, 2.5f), NONE},
    {{9, {-0.577f, 0.794f, 0.191f, -0.084f, 0.175f, -0.981f, -0.812f, -0.582f, -0.034f, 32.0f, 37.0f, -16.0f}},
     {9, {0.873f, -0.464f, -0.148f, 0.081f, -0.161f, 0.984f, -0.481f, -0.871f, -0.103f, 17.0f, 50.0f, -18.0f}}},
    {GREAT, NONE},
    {BACK(-0.8f, 0.0f, 0.0f, 0.0f, 0.0f, 0.8f, 0.0f, 0.8f, 0.0f, -2.0f, -60.0f, -21.0f), NONE},
    {BACK(0.007f, -0.012f, -0.800f, -0.800f, 0.0f, -0.007f, 0.0f, 0.800f, -0.012f, 13.0f, 8.0f, -22.0f),
     {SHIELD_ARM, {-0.989f, 0.043f, -0.139f, 0.091f, 0.931f, -0.355f, 0.114f, -0.364f, -0.924f, -18.0f, 2.0f, -14.0f}}},
    {BACK(-0.172f, -0.276f, 0.731f, 0.387f, 0.620f, 0.325f, -0.678f, 0.424f, 0.0f, 13.0f, 15.0f, -24.0f),
     {2, {0.961f, -0.276f, 0.0f, 0.271f, 0.947f, -0.174f, 0.048f, 0.167f, 0.985f, 8.5f, 0.5f, -20.0f}}},
};
/*
 * A sheathed weapon's folds: the game scales a bone (and what hangs from it)
 * about its own place, by class: a great sword's blade drawn in, a lance's
 * shaft, a gunlance's barrel turned over, a bowgun's barrel.
 */
static const struct {
  u8 class, bone;
  float scale[3];
} folds[] = {
    {0, 2, {1.0f, 1.0f, 0.73f}}, {7, 2, {1.0f, 1.0f, 0.73f}}, {3, 2, {1.0f, 1.0f, 0.45f}},
    {9, 2, {1.0f, -1.0f, -1.0f}}, {5, 3, {1.0f, 0.4f, 2.2f}}, {1, 3, {-0.5f, 1.0f, 3.0f}},
};
#define FOLDS (sizeof folds / sizeof folds[0])
/* A mesh's last groups the game leaves out in town, by class: a long sword's and the bowguns'. */
static const u8 hidden[CLASSES] = {0, 2, 0, 0, 0, 2, 0, 2, 0, 0, 0};

static u32 cmd(u32 c, u32 v) { return c << 24 | (v & 0xffffff); }
static u32 fcmd(u32 c, float f) {
  union {
    float f;
    u32 u;
  } x;
  x.f = f;
  return c << 24 | x.u >> 8;
}
static u32 align16(u32 v) { return (v + 15) & ~15u; }
static u32 word(const u8 *p) { return *(const u32 *)p; }
static u32 half(const u8 *p) { return *(const u16 *)p; }

/* `n` bytes down from `from` to `to` (`to` below `from`, or apart). */
static void move(u8 *to, const u8 *from, u32 n) {
  u32 k = 0;
  if (!(((u32)to | (u32)from) & 3)) {
    for (; k + 4 <= n; k += 4) *(u32 *)(to + k) = *(const u32 *)(from + k);
  }
  for (; k < n; k++) to[k] = from[k];
}

/* The game's cipher over DATA.BIN: a byte table, then a key stream from the file's first sector. */
static void decrypt(u32 *words, u32 n, u32 sector, u32 skip) {
  const u32 at = word(rf_ghost_gear + 4);
  if (!(word(rf_ghost_gear) & 1) || !at) return;
  const u8 *table = rf_ghost_gear + at;
  u32 k0 = sector >> 16, k1 = sector & 0xffff;
  if (!k0) k0 = 0x2345;
  if (!k1) k1 = 0x7f8d;
  for (u32 i = 0; i < skip + n; i++) {
    k0 = k0 * 0x2345 % 0xffd9;
    k1 = k1 * 0x7f8d % 0xfff1;
    if (i < skip) continue;
    u32 w = words[i - skip];
    w = table[w & 0xff] | table[w >> 8 & 0xff] << 8 | table[w >> 16 & 0xff] << 16 | (u32)table[w >> 24] << 24;
    words[i - skip] = w ^ (k0 << 16 | k1);
  }
}

/* `bytes` from byte `at` (DATA.BIN is under 4 GB). */
static u32 seek_read(s32 fd, u32 at, void *to, u32 bytes) {
  /* The offset is 64 bits, which the PSP passes in $a2 and $a3. */
  rf_call8(rf_ghost_lseek, (u32)fd, 0, at, 0, 0, 0, 0, 0);
  return sceIoRead(fd, to, bytes) == (s32)bytes;
}

static void disc_close(void) {
  if (disc >= 0) sceIoClose(disc);
  disc = -1;
  toc_at = 0;
}

/*
 * A read that fails on DATA.BIN kept open is tried again on it opened anew
 * (the handle can be stale after the PSP sleeps), so only a read that fails
 * on a fresh handle fails.
 */
static u32 disc_read(u32 at, void *to, u32 bytes) {
  for (;;) {
    const u32 kept = disc >= 0;
    if (!kept) disc = sceIoOpen("disc0:/PSP_GAME/USRDIR/DATA.BIN", 1, 0);
    if (disc < 0) return io_failed = 1, 0;
    if (seek_read(disc, at, to, bytes)) return 1;
    disc_close();
    if (!kept) return io_failed = 1, 0;
  }
}

/*
 * Where DATA.BIN's file `file` is: its first sector, and its sectors' count
 * (0 if it can't be read). The table of contents holds each file's first
 * sector, from the start; the 256 files' part of it with this file's, and
 * the next's, is kept, as a piece's files are near each other.
 */
static u32 locate(u32 file, u32 *start) {
  file &= FILE_MASK;
  const u32 first = file & ~(TOC_FILES - 1);
  if (toc_at != first + 1) {
    toc_at = 0;
    if (!disc_read(first * 4, words_at, sizeof words_at)) return 0;
    decrypt(words_at, TOC_FILES + 1, 0, first);
    toc_at = first + 1;
  }
  const u32 from = words_at[file - first], end = words_at[file + 1 - first];
  if (end <= from || end - from > MAX_SECTORS) return 0;
  *start = from;
  return end - from;
}

/* `sectors` from `start` to `to`, through the cipher: their bytes, or 0. */
static u32 read_file(u32 start, u32 sectors, u8 *to) {
  if (!disc_read(start * SECTOR, to, sectors * SECTOR)) return 0;
  decrypt((u32 *)to, sectors * SECTOR / 4, start, 0);
  return sectors * SECTOR;
}

/*
 * Waits until the GE has drawn every list it was given. A list calls the
 * cache's meshes where they were as it was built, and is drawn a frame later:
 * with 60 FPS on (frames60.c) in PPSSPP, or on a PSP, it can still be waiting
 * when the next frame's pad comes. A piece moved or freed under it leaves the
 * GE running whatever is there now as commands, which can go on for ever: the
 * game froze in Pokke Village at the cache's first eviction (2026-12-23).
 */
static void ge_done(void) { ((s32(*)(s32))rf_ghost_ge_sync)(0); }

/*
 * The load arena (EU *0x09A0B540, 8.2 MB): a heap whose blocks each start with
 * this header and are listed by address, sizes in UNITs. A block knows the free
 * room after it; those with any are in a list of their own, from the heap's
 * own free_next (its fields from `head` on are a block's).
 */
#define UNIT 16
#define MAX_BLOCKS 0x400
struct block {
  struct block *next, *prev, *free_next, *free_prev;
  u32 size; /* its header's too */
  u32 room; /* free after it */
  u32 pad[2];
};
struct heap {
  u32 bytes;
  struct block *first;
  struct {
    struct block *next, *prev, *free_next, *free_prev;
  } head;
};
_Static_assert(__builtin_offsetof(struct heap, head.free_next) == 0x10, "the free list's start");

/* The heap's last block, or 0: before the heap is set up, or if it isn't as expected. */
static struct block *last_block(const struct heap *heap) {
  if (!rf_in_ram_words(heap)) return 0;
  struct block *b = heap->first;
  for (u32 k = 0; k < MAX_BLOCKS && rf_in_ram_words(b); k++) {
    if (!b->next) return b;
    b = b->next;
  }
  return 0;
}

/*
 * What the heap doesn't know it has: from the last block's room to the heap's
 * end, all of it the cache's. Worked out from the heap, so a blob read in
 * again (a save load), which forgets its cache, still gives it back.
 */
static u32 held(const struct heap *heap, const struct block *last) {
  return (u32)heap->first + heap->bytes - ((u32)last + (last->size + last->room) * UNIT);
}

/* The arena's end is the game's again, as part of the room after its last block. */
static void heap_give_back(void) {
  struct heap *heap = *rf_ghost_heap;
  struct block *last = last_block(heap);
  if (!last) return;
  const u32 bytes = held(heap, last);
  if (!bytes) return;
  last->room += bytes / UNIT;
  if (last->free_prev) return; /* it had room besides: it's in the free list */
  struct block *before = last->prev;
  while (before && !before->free_prev) before = before->prev;
  if (!before) before = (struct block *)&heap->head;
  last->free_next = before->free_next;
  last->free_prev = before;
  if (last->free_next) last->free_next->free_prev = last;
  before->free_next = last;
}

/* What the crowd's list has of the cache's this frame, a hunter each: from, to. */
static u32 *drawn[RF_GEAR_HUNTERS][2];
static u32 ndrawn;

void rf_gear_quiet(void) {
  disc_close();
  ndrawn = 0;
}

void rf_gear_drop(void) {
  if (arena) ge_done();
  heap_give_back();
  disc_close();
  arena = 0;
  arena_bytes = arena_top = 0;
  for (u32 k = 0; k < ENTRIES; k++) entries[k].state = FREE;
  nwants = nhunters = 0;
  rf_gear_stats.bytes = rf_gear_stats.used = rf_gear_stats.entries = 0;
}

/* The arena's end, as much as leaves HEADROOM free, up to `cap`. */
static void make_arena(u32 cap) {
  struct heap *heap = *rf_ghost_heap;
  heap_give_back();
  struct block *last = last_block(heap);
  const u32 room = last ? last->room * UNIT : 0;
  for (u32 size = MOST; size >= LEAST; size -= STEP) {
    if ((cap && size > cap) || room < size + HEADROOM) continue;
    last->room -= size / UNIT;
    arena = (u8 *)heap->first + heap->bytes - size;
    arena_bytes = size;
    arena_top = 0;
    rf_gear_stats.bytes = size;
    return;
  }
  retry = RETRY;
  rf_gear_stats.failed++;
}

/*
 * Whether a refused allocation would fit with the cache's memory given back:
 * not 0 bytes, which the allocator always refuses, nor too many. The cache is
 * kept then.
 */
static u32 would_fit(const struct heap *heap, u32 size, u32 align) {
  const struct block *last = last_block(heap);
  /* As the allocator counts it: with the block's header, and what aligning it may take. */
  const u32 units = (size + align + sizeof(struct block) + UNIT - 1) / UNIT;
  return size && last && last->room + held(heap, last) / UNIT >= units;
}

/*
 * Hook 8: an allocation of the load arena's (the hall's movie, a quest's
 * files). One that finds no room is made again with the cache's memory given
 * back: the game goes on with a null block, and crashes. That can be between
 * the crowd's draw and its list's kick, so the pieces' draws are taken out of
 * the list first: the memory they're in is about to be another file's.
 */
static void heap_call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->game != rf_ghost_heap_alloc) return;
  c->handled = 1;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
  const struct heap *heap = *rf_ghost_heap;
  if (c->result || !arena || c->args[0] != (u32)heap || !would_fit(heap, c->args[1], c->args[2])) return;
  for (u32 k = 0; k < ndrawn; k++) {
    for (volatile u32 *o = drawn[k][0]; o < drawn[k][1]; o++) *o = 0;
  }
  ndrawn = 0;
  rf_gear_drop();
  retry = RETRY;
  c->result = (s32)rf_forward(c, c->args[0], c->args[1], c->args[2], c->args[3]);
}

void rf_gear_init(void) { rf_on(RF_HOOK_MENU, heap_call); }

/* The Wardrobe's (dyes.c); not there without it. */
__attribute__((weak)) int rf_dye_palette(u32 file, const u8 *pixels, void *palette, int wide, u32 dye);

static struct entry *find(u32 file, u32 dye) {
  for (u32 k = 0; k < ENTRIES; k++) {
    if (entries[k].state != FREE && entries[k].file == file && entries[k].dye == dye) return &entries[k];
  }
  return 0;
}

/*
 * A piece in another dye, its own colors if they're here, drawn until the
 * one asked for is read: the same mesh. It isn't marked as used, so a full
 * cache can give it up for that one. While there's no room for that, the piece in
 * a wrong color is still nearer the hunter than the stand-in.
 */
static struct entry *in_another_dye(u32 file) {
  struct entry *found = find(file, 0);
  if (found) return found->state == LOADED ? found : 0;
  for (u32 k = 0; k < ENTRIES; k++)
    if (entries[k].state == LOADED && entries[k].file == file) return &entries[k];
  return 0;
}

/* An entry goes: what's above it in the cache moves down over it, once no list the GE has needs it where it is. */
static void evict(struct entry *e) {
  const u32 bytes = e->bytes;
  u8 *const at = e->at;
  ge_done();
  move(at, at + bytes, (u32)(arena + arena_top - (at + bytes)));
  arena_top -= bytes;
  e->state = FREE;
  for (u32 k = 0; k < ENTRIES; k++) {
    struct entry *o = &entries[k];
    if (o->state == FREE || o->at <= at) continue;
    o->at -= bytes;
    if (o->pmo) o->pmo -= bytes;
    if (o->tex.pixels) o->tex.pixels -= bytes;
    if (o->tex.clut) o->tex.clut -= bytes;
  }
  bound = 0;
  rf_gear_stats.evictions++;
}

/* A piece's distance: its nearest hunter's lately, or FAR when no one has asked for it in GRACE frames. */
static u32 near_of(const struct entry *e) { return now - e->used > GRACE ? FAR : e->near; }

/*
 * Whether a hunter `near` away may take `e`: no one has asked for it lately,
 * or it has been here HOLD frames and its hunters are all a quarter farther
 * and more. The margin keeps two hunters about as near from taking each
 * other's pieces in turn as they pass. The nearest hunter, once it has
 * waited STARVE frames, needs only to be nearer: two hunters standing about
 * as near don't leave the nearer bare for good.
 */
static u32 takes(const struct entry *e, u32 near, u32 hungry) {
  const u32 d = near_of(e);
  return d == FAR || (now - e->read >= HOLD && d > near + (hungry ? 0 : near / 4));
}

/* Whether hunter `who` is the nearest, and has waited STARVE frames. */
static u32 starved(u32 who) { return who == 0 && starved_for >= STARVE; }

/* The entry hunter `who` may take: the farthest's first, then the longest unused. */
static struct entry *victim(u32 who) {
  const u32 near = hunters[who].near, hungry = starved(who);
  struct entry *pick = 0;
  u32 pick_near = 0;
  for (u32 k = 0; k < ENTRIES; k++) {
    struct entry *e = &entries[k];
    if (e->state == FREE || !takes(e, near, hungry)) continue;
    const u32 d = near_of(e);
    if (!pick || d > pick_near || (d == pick_near && e->used < pick->used)) pick = e, pick_near = d;
  }
  return pick;
}

/* Whether all a hunter's missing pieces fit, in what's free and what it may take, with an entry to hold the next. */
static u32 fits(u32 who) {
  const u32 near = hunters[who].near, hungry = starved(who);
  u32 room = arena_bytes - arena_top, slot = 0;
  for (u32 k = 0; k < ENTRIES && (room < hunters[who].need || !slot); k++) {
    const struct entry *e = &entries[k];
    if (e->state == FREE) slot = 1;
    else if (takes(e, near, hungry)) room += e->bytes, slot = 1;
  }
  return slot && room >= hunters[who].need;
}

static float flat(float f) { return f < 0 ? -f : f; }

/*
 * A weapon's skeleton into `bones`: each bone's root (0 the weapon, 1 its
 * other part) and fold, and the place its vertices move by before the
 * root's: `at` is taken off, so it's the root's place, or for a folded bone
 * what the fold about its own place leaves of it.
 */
static u32 weapon_bones(const u8 *const *at, u32 n, u32 class, struct bone *bones) {
  if (class >= CLASSES) return 0;
  float place[BONES][3];
  u32 roots = 0;
  for (u32 b = 0; b < n; b++) {
    const float *scale = (const float *)(at[b] + 0x1c), *turn = (const float *)(at[b] + 0x2c);
    const float *t = (const float *)(at[b] + 0x3c);
    /* Placed by their rest places alone: a skeleton with a turned or scaled bone isn't drawn. */
    for (u32 c = 0; c < 3; c++) {
      if (flat(turn[c]) > 0.01f || flat(scale[c] - 1.0f) > 0.01f) return 0;
    }
    const s32 parent = (s32)word(at[b] + 0x10);
    if (parent >= (s32)b) return 0; /* a parent comes first */
    struct bone *out = &bones[b];
    u32 root, fold = FOLDS;
    if (parent < 0) {
      root = roots < 1 ? roots : 1;
      roots++;
      for (u32 c = 0; c < 3; c++) place[b][c] = t[c];
      for (u32 c = 0; c < 3; c++) out->at[c] = t[c];
    } else {
      root = (u32)bones[parent].joint & 0xff;
      fold = (u32)bones[parent].joint >> 8;
      for (u32 c = 0; c < 3; c++) place[b][c] = place[parent][c] + t[c];
      for (u32 c = 0; c < 3; c++) out->at[c] = bones[parent].at[c];
    }
    if (attach[class][root].joint < 0) return 0;
    if (fold == FOLDS) {
      for (u32 f = 0; f < FOLDS; f++) {
        if (folds[f].class != class || folds[f].bone != b) continue;
        fold = f;
        /* p - at = (p - place) * scale + place - root: so at = root + place * scale - place, with the root's in `at`. */
        for (u32 c = 0; c < 3; c++) out->at[c] += place[b][c] * folds[f].scale[c] - place[b][c];
      }
    }
    out->joint = (s32)(root | fold << 8);
  }
  return n;
}

/* A package's skeleton into `bones`: each bone's joint and the rest place it's skinned from. */
static u32 read_bones(const u8 *ahi, u32 bytes, u32 kind, struct bone *bones) {
  if (bytes < 0x20 || word(ahi) != 0xc0000000) return 0;
  const u8 *at[BONES];
  u32 n = 0;
  for (u32 o = 0x0c + word(ahi + 0x14); o + 0x48 <= bytes && word(ahi + o) == 0x40000001;) {
    if (n == BONES || word(ahi + o + 0x0c) != n) return 0;
    at[n++] = ahi + o;
    const u32 size = word(ahi + o + 8);
    if (size < 0x48 || size > bytes) return 0;
    o += size;
  }
  if (kind >= KIND_WEAPON) return weapon_bones(at, n, kind - KIND_WEAPON, bones);
  for (u32 b = 0; b < n; b++) {
    /* The bone the map places it by: itself, or the nearest above it on the map (a helmet's swinging tail). */
    s32 mapped = (s32)b;
    for (u32 up = 0; mapped >= 0 && (u32)mapped >= maps[kind].n && up < BONES; up++) {
      mapped = (s32)word(at[mapped] + 0x10);
      if (mapped >= (s32)n) return 0;
    }
    struct bone *out = &bones[b];
    out->at[0] = out->at[1] = out->at[2] = 0.0f;
    out->joint = mapped >= 0 && (u32)mapped < maps[kind].n ? maps[kind].joints[mapped] : -1;
    if (out->joint < 0) {
      out->joint = 0; /* off the map: it stays with the hunter's root */
      continue;
    }
    s32 up = mapped;
    for (u32 depth = 0; up >= 0 && depth < BONES; depth++) {
      const float *t = (const float *)(at[up] + 0x3c);
      out->at[0] += t[0];
      out->at[1] += t[1];
      out->at[2] += t[2];
      up = (s32)word(at[up] + 0x10);
      if (up >= (s32)n) return 0;
    }
  }
  return n;
}

/* A texture set's first image, moved down to `to`: 0 if it isn't one the crowd can draw. */
static u32 take_texture(const u8 *tmh, u32 bytes, u8 *to, struct tex *tex) {
  if (bytes < 0x40 || word(tmh) != 0x484d542e || !word(tmh + 8) || !word(tmh + 0x1c)) return 0;
  const u32 size = word(tmh + 0x20), format = word(tmh + 0x28);
  const u32 wide = half(tmh + 0x2c), high = half(tmh + 0x2e);
  if (size < 0x10 || 0x20 + size + 0x10 > bytes || (format != 4 && format != 5)) return 0;
  u32 wl = 0, hl = 0;
  while (wl < 9 && (1u << wl) != wide) wl++;
  while (hl < 9 && (1u << hl) != high) hl++;
  const u32 pixels = size - 0x10;
  if (wl > 8 || hl > 8 || pixels != (wide * high >> (format == 4))) return 0;
  const u8 *palette = tmh + 0x20 + size;
  const u32 psize = word(palette), pformat = word(palette + 8), colours = word(palette + 0x0c);
  const u32 pbytes = colours * (pformat == 3 ? 4 : 2);
  if (pformat > 3 || !colours || colours > 256 || psize != pbytes + 0x10 || 0x20 + size + psize > bytes) return 0;
  if (to > tmh + 0x30) return 0;
  move(to, tmh + 0x30, pixels);
  u8 *clut = (u8 *)align16((u32)to + pixels);
  if (clut > palette + 0x10) return 0;
  move(clut, palette + 0x10, pbytes);
  tex->pixels = (u32)to;
  tex->clut = (u32)clut;
  tex->format = (u8)format;
  tex->clut_format = (u8)pformat;
  tex->wide = (u8)wl;
  tex->high = (u8)hl;
  tex->swizzled = word(tmh + 0x24) != 0;
  tex->blocks = (u8)((colours + 7) / 8);
  return align16((u32)clut + pbytes) - (u32)to;
}

/*
 * A mesh as the crowd can draw it: every table inside it, every palette
 * entry a bone the skeleton has in a slot the GE has, and every display list
 * only the commands a mesh's has, ending inside. Counts what drawing it takes.
 */
static u32 check_mesh(struct entry *e, u32 bytes) {
  const u8 *p = (const u8 *)e->pmo;
  if (bytes < 0x38 || word(p) != 0x006f6d70 || word(p + 8) > bytes) return 0;
  const u32 meshes = half(p + 0x1c), materials = half(p + 0x1e);
  const u32 mesh_at = word(p + 0x20), group_at = word(p + 0x24), map_at = word(p + 0x28);
  const u32 palette_at = word(p + 0x2c), material_at = word(p + 0x30), lists = word(p + 0x34);
  if (mesh_at + meshes * 0x18 > bytes || material_at + materials * 0x10 > bytes || lists > bytes) return 0;
  u32 indices = 0, words = 0;
  for (u32 m = 0; m < meshes; m++) {
    const u8 *mesh = p + mesh_at + m * 0x18;
    const u32 base = half(mesh + 0x12), count = half(mesh + 0x14), first = half(mesh + 0x16);
    if (group_at + (first + count) * 0x10 > bytes) return 0;
    words += 2;
    for (u32 g = 0; g < count; g++) {
      const u8 *group = p + group_at + (first + g) * 0x10;
      const u32 slot = base + group[0], npal = group[1], pal = half(group + 2);
      if (map_at + slot >= bytes || p[map_at + slot] >= materials) return 0;
      if (npal && palette_at + (pal + npal) * 2 > bytes) return 0;
      for (u32 i = 0; i < npal; i++) {
        const u8 *pair = p + palette_at + (pal + i) * 2;
        if (pair[0] >= 8 || pair[1] >= e->nbones) return 0;
      }
      words += npal * 13 + 16; /* its bones, then its texture, colours and call */
      u32 at = lists + word(group + 4), n = 0;
      for (;; at += 4, n++) {
        if (n == MAX_COMMANDS || at + 4 > bytes || (at & 3)) return 0;
        const u32 c = word(p + at), op = c >> 24;
        if (op == 0x0b) break;
        if (op == 0x04) indices += c & 0xffff;
        else if (op == 0x01 || op == 0x02) {
          if (lists + word(group + 4) + (c & 0xffffff) >= bytes) return 0;
        } else if (op != 0x00 && op != 0x10 && op != 0x12 && op != 0x13 && op != 0x14 && op != 0x9b)
          return 0;
      }
    }
  }
  if (indices > 0xffff || words > 0xffff) return 0;
  e->indices = (u16)indices;
  e->words = (u16)words;
  return 1;
}

/*
 * A file read to `raw`, made into the entry at the cache's top: its parts
 * move down over what isn't kept. 0 if the file isn't what the crowd draws.
 */
static u32 make_entry(struct entry *e, u8 *raw, u32 bytes) {
  u8 *const top = arena + arena_top;
  e->at = top;
  e->pmo = 0;
  e->nbones = 0;
  e->indices = e->words = 0;
  e->tex.pixels = e->tex.clut = 0;
  if (e->kind == KIND_SKIN) {
    const u32 used = take_texture(raw, bytes, top, &e->tex);
    e->bytes = used;
    return used != 0;
  }
  /* A package: a count, then each part's offset and size; the mesh comes before the texture. */
  const u32 parts = word(raw);
  if (!parts || parts > 8) return 0;
  u32 pmo = 0, pmo_bytes = 0, ahi = 0, ahi_bytes = 0, tmh = 0, tmh_bytes = 0;
  for (u32 k = 0; k < parts; k++) {
    const u32 at = word(raw + 4 + k * 8), size = word(raw + 8 + k * 8);
    if (size < 8 || at < 4 + parts * 8 || (at & 3) || at + size > bytes || at + size < at) continue;
    const u32 magic = word(raw + at);
    if (magic == 0x006f6d70 && !pmo) pmo = at, pmo_bytes = size;
    else if (magic == 0xc0000000 && !ahi) ahi = at, ahi_bytes = size;
    else if (magic == 0x484d542e && !tmh) tmh = at, tmh_bytes = size;
  }
  if (!pmo || !ahi || !tmh || tmh < pmo) return 0;
  struct bone bones[BONES];
  const u32 n = read_bones(raw + ahi, ahi_bytes, e->kind, bones);
  if (!n) return 0;
  e->nbones = (u8)n;
  if (top + n * BONE_BYTES > raw + pmo) return 0;
  for (u32 b = 0; b < n; b++) {
    struct bone *to = (struct bone *)top + b;
    to->at[0] = bones[b].at[0];
    to->at[1] = bones[b].at[1];
    to->at[2] = bones[b].at[2];
    to->joint = bones[b].joint;
  }
  u8 *to = top + n * BONE_BYTES;
  move(to, raw + pmo, pmo_bytes);
  e->pmo = (u32)to;
  to = (u8 *)align16((u32)to + pmo_bytes);
  const u32 used = take_texture(raw + tmh, tmh_bytes, to, &e->tex);
  if (!used || !check_mesh(e, pmo_bytes)) return 0;
  e->bytes = (u32)(to + used - top);
  return 1;
}

/*
 * The nearest hunter's missing piece, read into the cache: 0 when the disc
 * couldn't be read, which leaves the piece to be asked for again later.
 */
static u32 load(const struct want *w) {
  u32 start = 0;
  io_failed = 0;
  const u32 sectors = locate(w->file, &start);
  if (io_failed) return 0;
  struct entry *e = 0;
  for (;;) {
    e = 0;
    for (u32 k = 0; k < ENTRIES && !e; k++) {
      if (entries[k].state == FREE) e = &entries[k];
    }
    /* Room for the file as it's read, past where the bones will go. */
    if (e && arena_top + BONES * BONE_BYTES + sectors * SECTOR <= arena_bytes) break;
    struct entry *out = victim(w->who);
    if (!out) return 1;
    evict(out);
  }
  u8 *raw = arena + arena_top + BONES * BONE_BYTES;
  e->file = w->file;
  e->kind = w->kind;
  e->dye = w->dye;
  e->near = w->near;
  e->used = e->read = now;
  e->bytes = 0;
  const u32 bytes = sectors ? read_file(start, sectors, raw) : 0;
  if (io_failed) return 0; /* the entry is still FREE */
  rf_gear_stats.loads++;
  /* A file the crowd can't draw is kept, as nothing, so it isn't read again. */
  e->state = bytes && make_entry(e, raw, bytes) ? LOADED : BAD;
  if (e->state == BAD) e->bytes = 0;
  /* An armor piece's picture is always 64x64, of 256 colors. */
  if (e->state == LOADED && e->dye && rf_dye_palette && e->tex.wide == 6 && e->tex.high == 6 && e->tex.blocks == 32)
    rf_dye_palette(e->file & FILE_MASK, (const u8 *)e->tex.pixels, (void *)e->tex.clut,
                   e->tex.clut_format == 3, e->dye);
  arena_top += e->bytes;
  return 1;
}

void rf_gear_frame(u32 live, u32 cap) {
  ndrawn = 0;
  if (retry) retry--;
  if (!live || !rf_town_ready()) {
    nwants = 0;
    disc_close(); /* nothing is read until ghosts are back */
    if (arena && ++idle > IDLE) rf_gear_drop();
    return;
  }
  idle = 0;
  if (!arena) {
    if (retry || cap == 1) return;
    make_arena(cap);
    if (!arena) return;
  }
  if (wait) wait--;
  /* How long the nearest hunter has waited for the same piece. */
  if (nwants && wants[0].who == 0 && wants[0].file == starved_file &&
      wants[0].dye == starved_dye) {
    if (starved_for < STARVE) starved_for++;
  } else {
    starved_file = nwants && wants[0].who == 0 ? wants[0].file : NO_FILE;
    starved_dye = wants[0].dye;
    starved_for = 0;
  }
  if (nwants && !wait) {
    /*
     * The nearest hunter's first missing piece whose whole set fits: a piece
     * of a set that can't be finished would only be read to be given up.
     */
    for (u32 k = 0; k < nwants; k++) {
      if (k && wants[k].who == wants[k - 1].who) continue;
      if (!fits(wants[k].who)) continue;
      /* A disc that can't be read (a PSP waking, its disc spinning up) is tried again later. */
      wait = load(&wants[k]) ? LOAD_EVERY - 1 : RETRY;
      break;
    }
  }
  nwants = nhunters = 0;
  u32 held = 0;
  for (u32 k = 0; k < ENTRIES; k++) held += entries[k].state != FREE;
  rf_gear_stats.entries = held;
  rf_gear_stats.used = arena_top;
}

void rf_gear_begin(u32 frame) {
  now = frame;
  bound = 0;
  nwants = nhunters = 0;
}

/* The entry of `file` in `dye`, for a hunter `near` away: 0 when it isn't in the cache, and then it's asked for. */
static struct entry *need(u32 file, u32 kind, u32 near, u32 dye) {
  struct entry *e = find(file, dye);
  if (e) {
    if (e->used != now || near < e->near) e->near = (u16)near;
    e->used = now;
    return e;
  }
  /*
   * What it takes at most: its file (a piece kept is smaller: its bones are
   * fewer bytes than the skeleton's file, its texture's headers are left
   * out), and the 16-byte boundaries it keeps its parts on.
   */
  hunters[nhunters].need += ((file >> FILE_BITS) + 1) * SECTOR + 3 * 16;
  /*
   * Asked for once; but a hunter whose pieces a nearer one has all asked
   * for gets one want of its own, as its set may fit where the nearer's doesn't.
   */
  u32 k = 0;
  while (k < nwants && (wants[k].file != file || wants[k].dye != dye)) k++;
  if (k < nwants && hunters[nhunters].asked) return 0;
  if (nwants < WANTS) {
    hunters[nhunters].asked = 1;
    wants[nwants].file = (u16)file;
    wants[nwants].kind = (u8)kind;
    wants[nwants].near = (u16)near;
    wants[nwants].dye = (u8)dye;
    wants[nwants].who = (u8)nhunters;
    nwants++;
  }
  return 0;
}

/* The dye an equipment slot was sent with (rf_wardrobe_dress), 0 for none. */
static u8 slot_dye(const u8 *slot) {
  return rf_dye_palette && slot[DYE_SLOT + 1] == DYED ? (u8)dye_known(slot[DYE_SLOT]) : 0;
}

u32 rf_gear_resolve(const u8 *gear, u32 sex, u32 apart, struct rf_gear_set *set) {
  if (!arena || nhunters == HUNTERS || !rf_town_ready()) return 0;
  const u32 near = apart < FAR ? apart : FAR - 1;
  hunters[nhunters].near = (u16)near;
  hunters[nhunters].need = BONES * BONE_BYTES;
  hunters[nhunters].asked = 0; /* the last piece's bones, as its file is read */
  const u16 *look = (const u16 *)(rf_ghost_gear + SEX_AT) + (sex ? SEX_FILES : 0);
  u16 files[ARMOR_KINDS + 1];
  for (u32 k = 0; k < 4; k++) files[k] = look[3 + k];
  files[KIND_HELMET] = look[0];
  files[KIND_FACE] = look[1];
  u8 dyes[ARMOR_KINDS + 1] = {0};
  u32 mask = 0;
  for (u32 s = 1; s <= ARMOR_KINDS; s++) {
    const u8 *slot = gear + s * EQUIPMENT_BYTES;
    const u32 kind = slot_kind[s - 1], id = half(slot + 2);
    if (slot[0] != 1) continue;
    const u8 *table = rf_ghost_gear + KINDS_AT + kind * 8;
    if (id >= word(table)) continue;
    const u32 file = half(rf_ghost_gear + word(table + 4) + id * 4 + (sex ? 2 : 0));
    if (file == NO_FILE) continue;
    files[kind] = (u16)file;
    dyes[kind] = slot_dye(slot);
    if (kind == KIND_HELMET) mask = rf_ghost_gear[word(rf_ghost_gear + MASKS_AT) + id] >> (sex ? 4 : 0) & 0xf;
  }
  if (mask & MASK_ALL) files[KIND_FACE] = NO_FILE;
  set->hair = files[KIND_HELMET] == look[0];
  u32 missing = 0;
  set->n = 0;
  set->mask = (u8)mask;
  set->indices = 0;
  set->words = 0;
  set->skin = 0xff;
  const struct entry *skin = need(look[2], KIND_SKIN, near, 0);
  if (!skin) missing++;
  else set->skin = skin->state == LOADED ? (u8)(skin - entries) : 0xff;
  for (u32 kind = 0; kind <= KIND_FACE; kind++) {
    if (files[kind] == NO_FILE) continue;
    const struct entry *e = need(files[kind], kind, near, dyes[kind]);
    if (!e) e = in_another_dye(files[kind]);
    if (!e) {
      missing++;
      continue;
    }
    if (e->state != LOADED) continue;
    set->piece[set->n++] = (u8)(e - entries);
    set->indices += e->indices;
    set->words += e->words;
  }
  const u32 body = set->n; /* the hunter's own pieces to draw, before the weapon */
  /* The weapon: a file and its class. One the crowd can't draw is left off. */
  const u32 kind = gear[1];
  if (gear[0] == 1 && (kind == 5 || kind == 6)) {
    const u8 *table = rf_ghost_gear + KINDS_AT + kind * 8;
    const u32 id = half(gear + 2);
    const u8 *row = rf_ghost_gear + word(table + 4) + id * 4;
    if (id < word(table) && half(row) != NO_FILE && row[2] < CLASSES) {
      const struct entry *e = need(half(row), KIND_WEAPON + row[2], near, slot_dye(gear));
      if (!e) e = in_another_dye(half(row));
      if (!e) missing++;
      else if (e->state == LOADED) {
        set->piece[set->n++] = (u8)(e - entries);
        set->indices += e->indices;
        set->words += e->words;
      }
    }
  }
  nhunters++;
  /* With none of its pieces drawable there'd be a name and nobody under it: bare instead. */
  return !missing && body;
}

static u32 *texture_out(u32 *o, const struct tex *t) {
  if (t == bound) return o;
  bound = t;
  *o++ = cmd(0xc2, t->swizzled);
  *o++ = cmd(0xc3, t->format);
  *o++ = cmd(0xb8, (u32)t->high << 8 | t->wide);
  *o++ = cmd(0xa0, t->pixels);
  *o++ = cmd(0xa8, (t->pixels >> 8 & 0xff0000) | 1u << t->wide);
  *o++ = cmd(0xb0, t->clut);
  *o++ = cmd(0xb1, t->clut >> 8 & 0xff0000);
  *o++ = cmd(0xc5, (t->format == 4 ? 0x0f00u : 0xff00u) | t->clut_format);
  *o++ = cmd(0xc4, t->blocks);
  *o++ = cmd(0xcb, 0);
  return o;
}

static u32 *draw_set(u32 *o, const struct rf_gear_set *set, const float (*W)[12]) {
  const struct tex *skin = set->skin < ENTRIES ? &entries[set->skin].tex : 0;
  for (u32 i = 0; i < set->n; i++) {
    const struct entry *e = &entries[set->piece[i]];
    const u8 *p = (const u8 *)e->pmo;
    const struct bone *bones = (const struct bone *)e->at;
    /* Each bone's matrix: the mesh's scale (the GE reads a position as 1/32768), its rest place off, the joint's pose. */
    float B[BONES][12];
    const float *scale = (const float *)(p + 0x10);
    const u32 class = e->kind - KIND_WEAPON; /* a weapon's */
    for (u32 b = 0; b < e->nbones; b++) {
      const float *at = bones[b].at;
      if (e->kind >= KIND_WEAPON) {
        /* Its fold, its place off, its root's place on the joint, the joint's pose. */
        const struct attach *a = &attach[class][bones[b].joint & 0xff];
        const u32 fold = (u32)bones[b].joint >> 8;
        const float *w = W[a->joint];
        float m[12];
        for (u32 r = 0; r < 3; r++) {
          const float f = fold < FOLDS ? folds[fold].scale[r] : 1.0f;
          for (u32 c = 0; c < 3; c++) m[r * 3 + c] = f * a->m[r * 3 + c];
        }
        for (u32 c = 0; c < 3; c++) {
          m[9 + c] = a->m[9 + c] - (at[0] * a->m[c] + at[1] * a->m[3 + c] + at[2] * a->m[6 + c]);
        }
        for (u32 r = 0; r < 4; r++) {
          const float s = r < 3 ? scale[r] * (32768.0f / 32767.0f) : 1.0f;
          for (u32 c = 0; c < 3; c++) {
            B[b][r * 3 + c] = s * (m[r * 3] * w[c] + m[r * 3 + 1] * w[3 + c] + m[r * 3 + 2] * w[6 + c]) +
                              (r == 3 ? w[9 + c] : 0.0f);
          }
        }
        continue;
      }
      const float *w = W[bones[b].joint];
      for (u32 r = 0; r < 3; r++) {
        const float s = scale[r] * (32768.0f / 32767.0f);
        for (u32 c = 0; c < 3; c++) B[b][r * 3 + c] = s * w[r * 3 + c];
      }
      for (u32 c = 0; c < 3; c++) {
        B[b][9 + c] = w[9 + c] - (at[0] * w[c] + at[1] * w[3 + c] + at[2] * w[6 + c]);
      }
    }
    const u32 meshes = half(p + 0x1c);
    const u32 mesh_at = word(p + 0x20), group_at = word(p + 0x24), map_at = word(p + 0x28);
    const u32 palette_at = word(p + 0x2c), material_at = word(p + 0x30), lists = word(p + 0x34);
    for (u32 m = 0; m < meshes; m++) {
      const u8 *mesh = p + mesh_at + m * 0x18;
      const u32 base = half(mesh + 0x12), count = half(mesh + 0x14), first = half(mesh + 0x16);
      *o++ = fcmd(0x48, *(const float *)mesh);
      *o++ = fcmd(0x49, *(const float *)(mesh + 4));
      const u32 left = e->kind >= KIND_WEAPON && m == 0 ? hidden[class] : 0;
      for (u32 g = 0; g + left < count; g++) {
        const u8 *group = p + group_at + (first + g) * 0x10;
        const u32 npal = group[1], pal = half(group + 2);
        /* A bone stays in its slot until another takes it, so a group not drawn still sets its own. */
        for (u32 k = 0; k < npal; k++) {
          const u8 *pair = p + palette_at + (pal + k) * 2;
          const float *b = B[pair[1]];
          *o++ = cmd(0x2a, pair[0] * 12u);
          for (u32 f = 0; f < 12; f++) *o++ = fcmd(0x2b, b[f]);
        }
        const u32 material = p[map_at + base + group[0]];
        if (e->kind == KIND_FACE && (set->mask & 2u << material)) continue;
        const u32 image = word(p + material_at + material * 0x10 + 8);
        const struct tex *t = image == 0 ? &e->tex : image == 1 ? skin : 0;
        if (!t) continue;
        o = texture_out(o, t);
        /* A hairstyle's hair is grey in its texture: the game dyes it with the material's colours. */
        const u32 dyed = e->kind == KIND_HELMET && set->hair && material == 0;
        if (dyed) {
          *o++ = cmd(0x55, HAIR);
          *o++ = cmd(0x56, HAIR);
        }
        const u32 list = (u32)p + lists + word(group + 4);
        *o++ = cmd(0x10, list >> 8 & 0x0f0000); /* BASE: the list sets it to 0 */
        *o++ = cmd(0x0a, list);                 /* CALL */
        if (dyed) {
          *o++ = cmd(0x55, RF_GEAR_AMBIENT);
          *o++ = cmd(0x56, RF_GEAR_DIFFUSE);
        }
      }
    }
  }
  return o;
}

u32 *rf_gear_draw(u32 *o, const struct rf_gear_set *set, const float (*W)[12]) {
  if (ndrawn == RF_GEAR_HUNTERS) return o;
  drawn[ndrawn][0] = o;
  o = draw_set(o, set, W);
  drawn[ndrawn++][1] = o;
  return o;
}
