/*
 * A Dire monster's scars: Tigrex's blind eye, Khezu's shredded wings. Made by
 * hand for each species (scripts/dire/skins.ts), a page each on the disc
 * (src/patches/dire.ts, disc-page.h). See docs/dire.md.
 *
 * The monster's texture has 256 colours. The scarred texels are given entries
 * of their own in its palette, freed by moving the few texels that used them
 * to the nearest colour left. In the game's palette those entries have the
 * hide's own colours, so another of the species in the same quest looks as it
 * did; a Dire one is drawn with a copy of the palette where they're the scar's,
 * or clear, which the game's alpha test cuts out: a hole. That's written once,
 * as it's first drawn, over the texture in memory, never on the disc.
 *
 * Both sides of a body share their texels, so there's a copy for each look:
 * its left's and its right's draws take their own, told apart by the side their
 * first vertex is on, and where a draw has both sides (a head), a patch draws
 * the scarred side's triangles again, just after it, with the same bones.
 * A draw can also be made again without some of its triangles, or with others on
 * the points it has: a claw that's snapped off.
 * All of it is a few commands put among the monster's own, once they're made
 * (wounds.c, which wraps its draw).
 */
#include "rf.h"
#include "rf-util.h"
#include "disc-page.h"
#include "dire.h"

/* src/patches/dire.ts: a species' page, in the blob's file from rf_dire_pages. The last has no em. */
struct entry {
  u8 em, spare;
  u16 bytes;
  u32 page, check;
};
extern const struct entry rf_dire_index[];
extern const u8 rf_dire_pages[];

/* A page: its em, how many textures and patches; then each texture, then each patch (scripts/dire/data.ts). */
#define PAGE_HEAD 4
struct texture_head {
  u32 peek;    /* the word at PEEK in the texture as the game has it, */
  u32 plain;   /* its checksum, */
  u32 scarred; /* and what that is once it's scarred */
  u16 runs;    /* bytes of runs: texels to leave, texels that follow, and those */
  u8 entries;
  u8 looks;    /* a bit each: LEFT, RIGHT, PATCH */
}; /* then the entries' colours, the hide's own and each look's; their numbers; the runs */
struct patch {
  u32 vtype, prim; /* the draw it's over: its vertex type and first primitive, */
  s16 first[3];    /* its first vertex, */
  u8 count;
  u8 texture;      /* the texture's number; FROM; and REPLACES if it's drawn instead of it, not over it */
  u8 indices[4];   /* and its first indices' bytes */
  u8 corners[];    /* `count` of them, three a triangle, from the draw's vertex FROM on */
};

#define PEEK 0x1000
#define TEXELS (128 * 128)
#define COLOURS 256
#define TEXTURES 4
#define LOOKS 3    /* a texture's */
#define PALETTES 6 /* a species' looks, all told */
#define REPLACES 0x80
#define TEXTURE_BITS 3 /* of a patch's texture */
#define FROM_SHIFT 2   /* and then the first vertex its corners count from, over FROM_STEP */
#define FROM_BITS 31
#define FROM_STEP 16
enum { LEFT, RIGHT, PATCH };
#define SKINS 2 /* species scarred at once */
#define PATCH_BYTES 2048
#define UNCACHED 0x40000000

/* What the GE reads of a skin, in the room a quest shares with the town (rf.h): written anew by take() and scar(). */
struct drawn {
  u32 palettes[PALETTES][COLOURS]; /* on 64 bytes, as the GE needs */
  u8 patches[PATCH_BYTES] __attribute__((aligned(4)));
};
_Static_assert(sizeof(struct drawn) % 64 == 0 && sizeof(struct drawn) * SKINS <= RF_STAGE_ROOM_BYTES, "the stage room is too small");

static struct skin {
  struct {
    u32 at;            /* the scarred texture, 0 while it isn't */
    const u32 *mark;   /* a word of it that's scarred, and what that is: the game loading it again undoes it */
    u32 marked;
    u8 look[LOOKS];    /* each look's palette, plus one; 0 for none */
  } textures[TEXTURES];
  u8 em;       /* 0: free */
  u8 many;     /* its textures */
  u8 patched;  /* its patches */
  u8 failed;   /* its page or texture isn't what this was made for */
} skins[SKINS];
static struct drawn *drawn_of(const struct skin *s) { return (struct drawn *)rf_stage_room + (s - skins); }

static const struct entry *entry_of(u32 em) {
  for (const struct entry *e = rf_dire_index; e->em; e++)
    if (e->em == em) return e;
  return 0;
}
static struct skin *skin_of(u32 em) {
  for (u32 k = 0; k < SKINS; k++)
    if (skins[k].em == em) return &skins[k];
  return 0;
}

static int done(const struct skin *s) {
  for (u32 t = 0; t < s->many; t++)
    if (!s->textures[t].at) return 0;
  return s->many != 0;
}

static u32 checksum(const u8 *p) {
  u32 h = 0x811c9dc5;
  for (u32 k = 0; k < TEXELS; k++) h = (h ^ p[k]) * 0x01000193;
  return h;
}

static const u8 *page_of(const struct entry *e) { return rf_disc_page((u32)rf_dire_pages + e->page, e->bytes, e->check); }

int rf_dire_scarred(u32 k, const u8 *m) {
  if (!rf_elite_slot || !rf_elite_slot(k)) return 0;
  const struct skin *s = skin_of(m[UNIT_TYPE]);
  return s && s->many && !s->failed;
}

/* A species' place, as it's needed: a free one, or none. */
static void begin(u32 em) {
  struct skin *s = skin_of(0);
  if (!s) return;
  s->em = (u8)em;
  s->many = s->patched = s->failed = 0;
}

/* The page's parts that are kept: its patches. Its textures' are written as each is first drawn. */
static void take(struct skin *s, const u8 *page) {
  const u8 *at = page + PAGE_HEAD;
  if (page[1] > TEXTURES) {
    s->failed = s->many = 1;
    return;
  }
  s->many = page[1];
  u32 look = 0;
  for (u32 t = 0; t < s->many; t++) {
    const struct texture_head *h = (const struct texture_head *)at;
    u32 looks = 1;
    for (u32 l = 0; l < LOOKS; l++) {
      s->textures[t].look[l] = 0;
      if (h->looks >> l & 1) s->textures[t].look[l] = (u8)++look, looks++;
    }
    s->textures[t].at = 0;
    at += sizeof *h + looks * h->entries * 4u + ((h->entries + h->runs + 3u) & ~3u);
  }
  s->patched = page[2];
  for (u32 k = 0; k < PATCH_BYTES; k++) ((u8 *)((u32)drawn_of(s)->patches | UNCACHED))[k] = 0;
  const u8 *end = at;
  for (u32 k = 0; k < s->patched; k++) end += (sizeof(struct patch) + ((const struct patch *)end)->count + 3u) & ~3u;
  if (end - at > PATCH_BYTES || look > PALETTES) {
    s->failed = 1;
    return;
  }
  /* The GE reads its indices, past the cache. */
  for (u32 k = 0; at + k < end; k++) ((u8 *)((u32)drawn_of(s)->patches | UNCACHED))[k] = at[k];
}

/*
 * One page is held at a time (disc-page.h), so this asks for one species' a
 * frame: one here first, else one elsewhere, so it's there before it's met.
 */
void rf_dire_frame(int on, u16 area) {
  if (!on) {
    for (u32 k = 0; k < SKINS; k++) skins[k].em = 0;
    return;
  }
  u8 *manager = *rf_monsters;
  if (!rf_elite_slot || !rf_in_ram_words(manager)) return;
  for (u32 k = 0; k < SKINS; k++)
    for (u32 t = 0; skins[k].em && t < skins[k].many; t++)
      if (skins[k].textures[t].at && *skins[k].textures[t].mark != skins[k].textures[t].marked) skins[k].textures[t].at = 0;
  u32 want = 0;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    const u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + k * 4);
    if (!rf_in_ram_words(m) || !rf_elite_slot(k) || !entry_of(m[UNIT_TYPE])) continue;
    const u32 em = m[UNIT_TYPE];
    if (!skin_of(em)) begin(em);
    const struct skin *s = skin_of(em);
    if (!s || s->failed || done(s)) continue;
    const int here = *(const u16 *)(m + UNIT_AREA) == area;
    if (here || !want) want = em;
    if (here) break;
  }
  if (!want) return;
  struct skin *s = skin_of(want);
  const u8 *page = page_of(entry_of(want));
  if (page && !s->many) take(s, page);
}

/* The texture at `at`, drawn with the palette at `palette`, if it's one of the skin's that's still to be scarred. */
static void scar(struct skin *s, u32 at, u32 palette) {
  if (!rf_in_ram_words((const void *)at) || !rf_in_ram_words((const void *)palette)) return;
  const u8 *page = page_of(entry_of(s->em));
  if (!page) return;
  const u8 *p = page + PAGE_HEAD;
  for (u32 t = 0; t < s->many; t++) {
    const struct texture_head *h = (const struct texture_head *)p;
    const u32 *colours = (const u32 *)(h + 1);
    u32 looks = 1;
    for (u32 l = 0; l < LOOKS; l++) looks += h->looks >> l & 1;
    const u8 *numbers = (const u8 *)(colours + looks * h->entries), *run = numbers + h->entries;
    p = numbers + ((h->entries + h->runs + 3u) & ~3u);
    if (s->textures[t].at || *(const u32 *)(at + PEEK) != h->peek) continue;
    const u32 sum = checksum((const u8 *)at);
    if (sum != h->plain && sum != h->scarred) {
      s->failed = 1;
      return;
    }
    u8 *texels = (u8 *)(at | UNCACHED);
    u32 *own = (u32 *)(palette | UNCACHED);
    u32 to = 0;
    s->textures[t].mark = 0;
    for (const u8 *end = run + h->runs; run < end;) {
      to += *run++;
      u32 n = *run++;
      if (n && !s->textures[t].mark) s->textures[t].mark = (const u32 *)((u32)(texels + to) & ~3u);
      for (; n; n--) texels[to++] = *run++;
    }
    for (u32 e = 0; e < h->entries; e++) own[numbers[e]] = colours[e];
    const u32 *look = colours;
    for (u32 l = 0; l < LOOKS; l++) {
      if (!s->textures[t].look[l]) continue;
      u32 *mine = (u32 *)((u32)drawn_of(s)->palettes[s->textures[t].look[l] - 1] | UNCACHED);
      look += h->entries;
      for (u32 c = 0; c < COLOURS; c++) mine[c] = own[c];
      for (u32 e = 0; e < h->entries; e++) mine[numbers[e]] = look[e];
    }
    s->textures[t].marked = *s->textures[t].mark;
    s->textures[t].at = at;
    return;
  }
}

/* --- The commands. --- */

#define CALL 0x0a
#define BASE 0x10000000
#define OFFSET 0x13000000
#define VTYPE 0x12000000
#define VADDR 0x01000000
#define IADDR 0x02000000
#define TRIANGLES 0x04030000
#define CLUT_AT 0xb0000000
#define CLUT_HIGH 0xb1000000
#define CLUT_LOAD 0xc4000020 /* 256 colours of 32 bits */
#define INDEX_SIZE 0x1800 /* of a vertex type */
#define INDEX_BYTE 0x0800
#define SWAP_WORDS 3
#define PATCH_WORDS (2 + 2 * SWAP_WORDS + 7)
#define REPLACE_WORDS 7
#define MOST_ADDED 64
#define LIST_WORDS 12 /* of a called list, before its first primitive */

/* What goes in before the command at `at`: a palette, or a patch between two. */
static struct added {
  u32 *at;
  u32 palette; /* to draw with from here on; for a patch, its own */
  u32 back;    /* and the one after it */
  u32 base;    /* the draw's vertices */
  const struct patch *patch;
} added[MOST_ADDED];

/* What a called list draws, up to its first primitive. */
static struct {
  u32 vtype, prim, vertices, indices;
} list;

static int in_vram(u32 a) { return (a & 0x3fffffff) >= 0x04000000 && (a & 0x3fffffff) < 0x04200000 - 64; }
static int readable(u32 a) { return !(a & 1) && (in_vram(a) || rf_in_ram((const void *)a)); }

static int read_list(u32 at) {
  u32 offset = 0, base = 0;
  list.vtype = list.vertices = list.indices = 0;
  for (u32 k = 0; k < LIST_WORDS && !(at & 3) && readable(at); k++, at += 4) {
    const u32 w = *(const u32 *)at, c = w >> 24;
    if (c == 0x14) offset = at;
    else if (c == 0x13) offset = (w & 0xffffff) << 8;
    else if (c == 0x10) base = (w & 0x0f0000) << 8;
    else if (c == 0x12) list.vtype = w & 0xffffff;
    else if (c == 0x01) list.vertices = (base | (w & 0xffffff)) + offset;
    else if (c == 0x02) list.indices = (base | (w & 0xffffff)) + offset;
    else if (c == 0x04) {
      list.prim = w;
      return readable(list.vertices) && readable(list.indices & ~1u);
    } else if (c == 0x0b || c == CALL) return 0;
  }
  return 0;
}

/* Bytes of a vertex before its place, where the model's are 8-bit weights, 16-bit UVs, 8-bit normals. */
static u32 before_place(u32 vtype) { return (((vtype >> 14 & 7) + 2) & ~1u) + 8; }
#define PLACE_BYTES 6

/* The first vertex's place, in whole numbers, if the model's are laid out so: or 0. */
static const s16 *first_vertex(void) {
  if ((list.vtype & 0x7ff) != 0x322) return 0;
  return (const s16 *)(list.vertices + before_place(list.vtype));
}

static u32 *swap(u32 *out, u32 palette) {
  *out++ = CLUT_AT | (palette & 0xffffff);
  *out++ = CLUT_HIGH | (palette >> 24 & 0xf) << 16;
  *out++ = CLUT_LOAD;
  return out;
}

static u32 *put(u32 *out, const struct added *a) {
  if (!a->patch) return swap(out, a->palette);
  const u32 corners = (u32)a->patch->corners;
  const u32 base = a->base + (a->patch->texture >> FROM_SHIFT & FROM_BITS) * FROM_STEP * (before_place(a->patch->vtype) + PLACE_BYTES);
  /* One that replaces its draw is part of the monster like any other: what draws it again has it too. */
  const int over = !(a->patch->texture & REPLACES);
  if (over) {
    *out++ = DIRE_BEGIN;
    out = swap(out, a->palette);
  }
  *out++ = OFFSET; /* the next draw sets both again */
  *out++ = VTYPE | (a->patch->vtype & ~INDEX_SIZE) | INDEX_BYTE;
  *out++ = BASE | (corners >> 24 & 0xf) << 16;
  *out++ = IADDR | (corners & 0xffffff);
  *out++ = BASE | (base >> 24 & 0xf) << 16;
  *out++ = VADDR | (base & 0xffffff);
  *out++ = TRIANGLES | a->patch->count;
  if (over) {
    out = swap(out, a->back);
    *out++ = DIRE_END;
  }
  return out;
}

/* The next patch of the draw just read, from number `*k` at `*p` on. */
static const struct patch *patch_here(const struct skin *s, u32 texture, u32 *k, const u8 **p) {
  const s16 *v = first_vertex();
  if (!v) return 0;
  while (*k < s->patched) {
    const struct patch *x = (const struct patch *)*p;
    ++*k;
    *p += (sizeof *x + x->count + 3u) & ~3u;
    if ((x->texture & TEXTURE_BITS) != texture || x->vtype != list.vtype || x->prim != list.prim) continue;
    if (x->first[0] != v[0] || x->first[1] != v[1] || x->first[2] != v[2]) continue;
    const u8 *i = (const u8 *)list.indices;
    if (i[0] == x->indices[0] && i[1] == x->indices[1] && i[2] == x->indices[2] && i[3] == x->indices[3]) return x;
  }
  return 0;
}

u32 *rf_dire_drawn(const u8 *m, u32 *from, u32 *to) {
  struct skin *s = skin_of(m[UNIT_TYPE]);
  if (!s || !s->many || s->failed || to <= from) return to;
  u32 texture = 0, clut = 0, base = 0, offset = 0, using = 0, many = 0, grow = 0;
  const u32 looking = !done(s);
  for (u32 *c = from; c < to; c++) {
    const u32 w = *c, command = w >> 24;
    /* A jump, or the list's end: not a monster's plain draw. */
    if (command == 0x08 || command == 0x09 || (command >= 0x0b && command <= 0x0f)) return to;
    if (command == 0xa0) texture = (texture & 0xff000000) | (w & 0xffffff);
    else if (command == 0xa8) texture = (texture & 0xffffff) | (w >> 16 & 0xf) << 24;
    else if (command == 0xb0) clut = (clut & 0xff000000) | (w & 0xffffff);
    else if (command == 0xb1) clut = (clut & 0xffffff) | (w >> 16 & 0xf) << 24;
    else if (command == 0x10) base = (w & 0x0f0000) << 8;
    else if (command == 0x13) offset = (w & 0xffffff) << 8;
    else if (command == 0xc4) {
      using = clut;
      if (looking && w == CLUT_LOAD) scar(s, texture, clut);
      if (s->failed) return to;
    } else if (command == CALL && using) {
      u32 t = 0;
      while (t < s->many && s->textures[t].at != texture) t++;
      if (t == s->many || !read_list((base | (w & 0xffffff)) + offset)) continue;
      const s16 *v = first_vertex();
      const u8 *look = s->textures[t].look;
      if (v && (look[LEFT] || look[RIGHT])) {
        const u32 mine = look[v[0] > 0 ? LEFT : RIGHT], palette = mine ? (u32)drawn_of(s)->palettes[mine - 1] : clut;
        if (palette != using) {
          if (many == MOST_ADDED) return to;
          added[many++] = (struct added){c, palette, 0, 0, 0};
          grow += SWAP_WORDS;
          using = palette;
        }
      }
      u32 k = 0;
      const u8 *p = drawn_of(s)->patches;
      for (const struct patch *x; (x = patch_here(s, t, &k, &p));) {
        const int replaces = x->texture & REPLACES;
        if (!replaces && !look[PATCH]) continue;
        if (many == MOST_ADDED) return to;
        added[many++] = (struct added){c + 1, replaces ? 0 : (u32)drawn_of(s)->palettes[look[PATCH] - 1], using, list.vertices, x};
        grow += replaces ? REPLACE_WORDS : PATCH_WORDS;
      }
    }
  }
  /* Room is made from the end back. */
  u32 *const end = to + grow;
  u32 *out = end;
  for (u32 k = many; k; k--) {
    const struct added *a = &added[k - 1];
    while (to > a->at) *--out = *--to;
    const int replaces = a->patch && (a->patch->texture & REPLACES);
    if (replaces) a->at[-1] = 0; /* its draw's call, not moved yet */
    out -= replaces ? REPLACE_WORDS : a->patch ? PATCH_WORDS : SWAP_WORDS;
    put(out, a);
  }
  return end;
}
