/*
 * 60 FPS (camera.frames60): a frame drawn between each two of the game's, from
 * the matrices of both. The game runs as it did, 30 times a second; only what's
 * shown doubles. See src/patches/frames60.ts and docs/frame-rate.md.
 *
 * The game builds a frame's display list in one of two buffers, turn about,
 * and sends it to the GE a frame later, so when a frame starts the list just
 * built (L) and the one before it (P) are both whole. Models are skinned by
 * the GE: every pose, and the camera with it, is in the lists as bone and
 * world matrices. Each list is walked once, into a table of its models and
 * their draws; where a model of L is found in P's table, L's matrices are
 * written halfway to P's, L is drawn into the framebuffer that isn't on
 * screen, and its matrices are put back. The in-between frame shows at the
 * next vblank, where the game's own would have, and L, drawn by the game as
 * ever, at the one after.
 *
 * Which model of P is which of L isn't in a list, and guessing it from what
 * the two draw mixes up models that draw the same. So while this is on, the
 * game's one routine that writes a world matrix also writes a tag in front
 * of it: the address of the matrix it was given, which a hunter, a monster
 * or a villager keeps from frame to frame. Scenery is written from a matrix
 * on the stack and shares its tag, and is told apart by where the camera's
 * own move says each piece was.
 *
 * Nothing here waits for the GE. An emulator has drawn a list by the time
 * the call that queues it returns, and only says it's busy for as long as a
 * PSP would be; waiting that out is what would cost the frame its time. So
 * the in-between list is queued, shown and put back at once, and the game's
 * own wait in its swap, for the list that clears a framebuffer, is taken out
 * while this is on. A PSP would be drawing the list as it's put back, and
 * would show a frame partly L's own.
 */
/* @fpu: it blends the display lists' matrices */
#include "rf.h"
#include "game.h"
#include "save-file.h"

/* Constant, not an address: 1 off, 2 on. */
extern const u8 rf_frames60[];
/* swap(gfx): the frame's start trades the two buffers and clears the next framebuffer. */
extern const u8 rf_frames60_swap[];
/* The game's two lists that clear a framebuffer and draw to it from then on, by buffer. */
extern u8 rf_frames60_clears[];
/* Constants, not addresses: those lists' first words as the disc has them, the two framebuffers. */
extern const u8 rf_frames60_first[], rf_frames60_second[];
/* show(gfx): the framebuffer of gfx's buffer index goes on screen at the next vblank. */
extern const u8 rf_frames60_show[];
/* The vblanks since the main thread was last woken for a frame. */
extern volatile u32 rf_frames60_vblanks[];
int sceGeListEnQueue(const void *list, void *stall, int callback, void *arg);
int sceKernelDelayThread(u32 us);
/* 0 where the disc's import couldn't be added (src/patches/power-clock.ts). */
__attribute__((weak)) s32 scePowerSetClockFrequency(s32 pll, s32 cpu, s32 bus);
void sceKernelDcacheWritebackAll(void);
void sceKernelIcacheInvalidateAll(void);
/* The swap's `jal sceGeListSync`, which waits for the clear list, and what it calls. */
extern u32 rf_frames60_wait[];
extern const u8 rf_frames60_sync[];
/* world(?, matrix): writes a model's world matrix, the camera's times `matrix`, into the list. */
extern u32 rf_frames60_world[];
/* Constant, not an address: its second instruction as the disc has it, a `lui`. Its first is WORLD_FRAME. */
extern const u8 rf_frames60_world_second[];
/* Where the list being built is written next. */
extern u32 *rf_frames60_list[];
/* The camera's object, whose view matrix `world` multiplies by. */
extern u8 *rf_frames60_camera[];

/* sceUtility*GetStatus of the system dialogs that draw over a frame: the connect's, a message's, the keyboard's. */
extern const u8 rf_frames60_netconf[], rf_frames60_message[], rf_frames60_keyboard[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);
/* photo-look.c: a look is being drawn over the frame, from the frame buffer itself. */
__attribute__((weak)) u32 rf_photo_looking(void);

/* The graphics object: the buffer being built, and per buffer its layers' heads and its list. */
#define GFX_END 0x80198   /* the end of both lists */
#define CLEAR_WORDS 12 /* a clear list */
#define VIEW_AT 0xBC0 /* the camera's view matrix, four by four */
#define WORLD_FRAME 0x27bdffc0 /* `world`'s first instruction, its stack frame: WORLD_SIGNATURE[0] in src/patches/frames60.ts */

#define GE_NOP 0x00
#define GE_PRIM 0x04
#define GE_JUMP 0x08
#define GE_CALL 0x0A
#define GE_END 0x0C
#define GE_FINISH 0x0F
#define GE_BASE 0x10
#define GE_BONE_AT 0x2A  /* which bone matrix, then its words (0x2B) */
#define GE_WORLD_AT 0x3A /* the world matrix, then its words (0x3B) */
#define GE_PROJ_AT 0x3E  /* the projection matrix, then its sixteen words (0x3F) */
#define GE_FRAME_BUFFER 0x9C

/*
 * A no-op command in front of a world matrix, saying whose it is: this bit,
 * and the address of the game's matrix it was made from, in words from the
 * start of memory. A model keeps its matrix where it is from frame to frame.
 */
#define TAG RF_FRAME_TAG_BIT
/* A list's draws, matrices and tagged models that are kept: a list with more has nothing halfway. */
#define DRAWS 1024
#define MATRICES 1536
#define MODELS 384
#define LOOSE 256
#define HEADS 256
/* The models of a frame with no model of the frame before to pair with, that are given one. */
#define SPARE 64
/* How far from where it's looked for a model may be the same one, when what it draws has changed. */
#define NEAR 100.0f
/*
 * How near scenery that stood still is to where it's looked for: matrices'
 * words are rounded to 15 bits, so a few units, and a little more the further
 * it is from the camera.
 */
#define EXACT 2.0f
#define EXACT_PER_UNIT (1.0f / 4096.0f)
/* The most one movement turns, as its cosine squared (45 degrees), and the furthest it goes for certain, squared (300 units). */
#define TURNED_SQUARED 0.5f
#define WENT_SQUARED 90000.0f
/* How far ahead of the camera what it looks at is, near enough: a quest's sits 490 back from the hunter, 735 at most. */
#define LOOKED_AT 500.0f
/* What a turn counts for beside a distance, in telling models apart: units a radian, near enough. */
#define TURN 20.0f
/* Over what `apart`'s turns can round to below none: three axes of a few float steps each, times TURN squared. */
#define ROUNDING 0.001f
/* What drawing something else counts for beside a distance, in units squared: it only tells apart models at one place. */
#define UNLIKE 1.0f
/* The most a model's axis grows or shrinks in a frame, squared (twice as long), when what it draws has changed. */
#define RESIZED_SQUARED 4.0f
/* How far ahead in P a draw of L is looked for, when the two part ways. */
#define LOOK 64
/* The jumps of one list: its layers, with room. */
#define JUMPS 1024
/* The matrices blended in a frame, to put back. */
#define BLENDS (MATRICES + MODELS) /* a tagged model's world matrix is beside the matrices kept */

/* A draw: what tells it from another, and the bone and world matrices set before it. */
struct draw {
  u32 key;
  u32 set; /* the same of its matrices alone: a model's part can change what it calls */
  u16 first; /* in the list's `matrices` */
  u16 n;
};

/* A tagged model: its world matrix and the draws up to the next world matrix. */
struct model {
  u32 tag;
  u32 *world;
  u16 first; /* in the list's `draws` */
  u16 count;
  u16 next;  /* the next model with this tag's hash, from 1; 0 ends them */
  u8 taken;  /* a model of the next list has been paired with it */
  u8 shared; /* another model of its list has its tag: scenery, written from a matrix on the stack */
};

/* A list's draws in turn: L's, which is P's a frame later. */
struct walked {
  struct draw draws[DRAWS];
  u32 *matrices[MATRICES];
  struct model models[MODELS];
  u16 heads[HEADS]; /* the first model of each hash, from 1 */
  u16 loose[LOOSE]; /* the draws of no tagged model */
  u32 count, tagged, free;
  u32 frame; /* the frame it was walked in */
  float view[12]; /* the camera's view matrix its models were written with */
  u32 *lens;      /* its projection matrix's sixteen words, the first there is */
  u8 viewed; /* `view` is read */
  u8 over;   /* it had more than is kept */
  u8 own;    /* it sets a framebuffer itself, so it can't be drawn into another */
};

/* A blended matrix of L, and P's, which holds L's own words meanwhile. */
struct blend {
  u32 *l;
  const u32 *p;
};

static struct walked walks[2];
static struct blend blends[BLENDS];
static u8 *gfx;
static u32 frame;    /* frames counted, to know a walk from the frame before */
static u8 latest;    /* which of `walks` is the last list walked */
static u32 total, jumped, moved;
static u32 first[2]; /* the clear lists' own first words, by buffer */
static u8 known;     /* `shown` is the game's last */
static u8 flip;      /* the game's buffer and its framebuffer have changed about: it draws buffer 0's list into 1's */
static u8 shown;     /* the buffer whose framebuffer is on screen, with the game's last frame */
static u8 into;      /* the buffer whose framebuffer this frame's list is drawn into */
static u8 engaged;   /* this frame's list is drawn into `into`, and shown from here */
static u8 between;   /* an in-between frame waits for its vblank */
static u8 asked;     /* the game has shown its frame since the last swap */
static u32 entry[4]; /* `world`'s first two instructions and a jump to its third */
static float view[12]; /* the view matrix of the list being built, at its first model */
static u8 cut;         /* the camera was cut since the last list's first model */
static u8 cutting;     /* and the list being built is the first from there */
static u8 viewed;      /* `view` is read: 1, or 2 when a later model had another, a second camera */
static float back_turn[9], back_shift[3]; /* from L's view space to P's */
static u8 backed;                         /* those are known */
/*
 * By model of L: its world matrix as the game wrote it, hashed, which every
 * model of one body has alike; its bones' blends, first and how many; and how
 * many of its bones there are and jumped.
 */
static struct bones {
  u32 body;
  u16 first, moved, all, jumped;
} bones[MODELS];
static u32 spare[SPARE][12];              /* the matrices made for L's models that P has none for */
static u32 spared;
static u32 lens[16]; /* L's projection matrix as the game wrote it, while it's halfway */
static u32 *zoomed;  /* where that is, when it is */

/*
 * The choice in a character's save. On the title and Load Game no character
 * has loaded yet, so it's the one last saved whose choice they go by, from
 * when the save file is first read.
 */
static u8 choice(void) {
  static u8 early;
  const struct rf_save_data *d = rf_save_data();
  if (d) return d->frames60;
  const u8 *slot = rf_last_slot();
  if (slot) {
    d = (const struct rf_save_data *)(slot + RF_SAVE_DATA - SLOT_FROM);
    if (d->magic == RF_SAVE_DATA_MAGIC) early = d->frames60;
  }
  return early;
}

static u32 setting(void) {
  const u8 chosen = choice();
  return chosen && chosen <= 2 ? chosen - 1u : (u32)rf_frames60 - 1u;
}

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < 2) d->frames60 = (u8)(c + 1);
}

static const char *const names[2] = {"OFF", "ON"};
static const struct rf_setting frames60_setting = {
    "60 FPS",
    "Draws a frame between each\ntwo of the game's. For\nemulators only: a PSP can\nshow torn frames.",
    names,
    2,
    setting,
    set,
    RF_GROUP_GRAPHICS,
    .kind = RF_ROW_SWITCH,
};

/* What a command is to the walk; most are nothing to it, and passed over. */
enum { PLAIN, MATRIX_AT, CALL, PRIM, JUMP, BASE, END, KEYED, NOP, TARGET };
static const u8 kinds[256] = {
    [GE_NOP] = NOP,
    [GE_BONE_AT] = MATRIX_AT,
    [GE_WORLD_AT] = MATRIX_AT,
    [GE_CALL] = CALL,
    [GE_PRIM] = PRIM,
    [GE_JUMP] = JUMP,
    [GE_BASE] = BASE,
    [GE_END] = END,
    [GE_FRAME_BUFFER] = TARGET,
    /* A matrix word that isn't a whole bone or world matrix: the draw isn't the same without it. */
    [0x2B ... 0x39] = KEYED,
    [0x3B ... 0x41] = KEYED,
};

/* Twelve words of command `op` in a row at `m`: a whole bone or world matrix. The first tells most. */
static inline __attribute__((always_inline)) u32 whole(const u32 *m, u32 op) {
  u32 other = 0;
  if (m[0] >> 24 != op) return 0;
#pragma clang loop unroll(full)
  for (u32 k = 1; k < 12; k++) other |= (m[k] >> 24) ^ op;
  return !other;
}

/*
 * A list's draws, from its head: each call of a model's list or primitive
 * that has whole bone or world matrices set since the draw before, with them,
 * and each model's first whether it has or not. A tagged
 * world matrix starts a model, which has the draws up to the next world
 * matrix; the rest are loose. Jumps are followed while they stay in the two
 * buffers, calls aren't. A list with more than is kept is still walked to
 * its end, for a framebuffer of its own. `seen`: the view matrix was read while it was built.
 */
static void walk(u32 *pc, struct walked *out, u32 seen) {
  u32 *const lo = (u32 *)(gfx + GFX_HEADS), *const hi = (u32 *)(gfx + GFX_END);
  u32 base = 0, key = 0, seed = 0, n = 0, at = 0, count = 0, jumps = JUMPS, tagged = 0, free = 0, still = 0;
  u16 tails[HEADS];
  struct model *model = 0;
  for (u32 h = 0; h < HEADS; h++) out->heads[h] = 0;
  out->over = out->own = 0;
  out->lens = 0;
  while (pc < hi) {
    const u32 w = *pc;
    const u32 kind = kinds[w >> 24];
    if (kind == PLAIN) {
      pc++;
      continue;
    }
    if (kind == NOP) {
      /* A tag has its world matrix right behind it. */
      if (!(w & TAG && pc + 14 < hi && pc[1] >> 24 == GE_WORLD_AT && whole(pc + 2, GE_WORLD_AT + 1))) {
        if (w == RF_FRAME_STILL) still = 1;
        if (w == RF_FRAME_MOVING) still = 0;
        pc++;
        continue;
      }
      if (tagged == MODELS || out->over) {
        out->over = 1;
        model = 0;
        pc += 14;
        continue;
      }
      const u32 h = (w ^ w >> 8) & (HEADS - 1);
      model = &out->models[tagged++];
      model->tag = w;
      model->world = pc + 2;
      model->first = (u16)count;
      model->count = 0;
      model->next = 0;
      model->taken = 0;
      model->shared = 0;
      for (u32 q = out->heads[h]; q; q = out->models[q - 1].next) {
        if (out->models[q - 1].tag == w) {
          out->models[q - 1].shared = model->shared = 1;
          break;
        }
      }
      if (out->heads[h]) out->models[tails[h] - 1].next = (u16)tagged;
      else out->heads[h] = (u16)tagged;
      tails[h] = (u16)tagged;
      key = seed = w;
      pc += 14;
    } else if (kind == MATRIX_AT) {
      /* Which matrix, and from which of its words; then whole matrices, twelve words each. */
      const u32 data = (w >> 24) + 1;
      u32 *m = pc + 1;
      /* A world matrix with no tag: what follows is nobody's. */
      if (w >> 24 == GE_WORLD_AT && model) {
        model = 0;
        seed = 0;
      }
      key = key * 33 + w;
      const int kept = !still || w >> 24 == GE_WORLD_AT;
      while (m + 12 < hi && whole(m, data)) {
        m += 12;
        if (!kept) continue;
        if (at + n < MATRICES) out->matrices[at + n] = m - 12;
        n++;
      }
      pc = m;
    } else if (kind == CALL || kind == PRIM) {
      const u32 set = key;
      if (kind == CALL) key += base;
      /*
       * A draw with no matrix of its own has nothing to go halfway, and most
       * are like that: scenery's further calls, and every quad of the HUD and
       * its text, which follow the last model. Only a model's first is kept,
       * which tells what the model is.
       */
      if (out->over) {
        /* Nothing more is kept. */
      } else if ((n || (model && !model->count)) &&
                 (count == DRAWS || at + n > MATRICES || (!model && free == LOOSE))) {
        out->over = 1;
      } else if (n || (model && !model->count)) {
        out->draws[count].key = key * 33 + w;
        out->draws[count].set = set;
        out->draws[count].first = (u16)at;
        out->draws[count].n = (u16)n;
        if (model) model->count++;
        else out->loose[free++] = (u16)count;
        count++;
        at += n;
      }
      key = seed;
      n = 0;
      pc++;
    } else if (kind == JUMP) {
      pc = (u32 *)(base | (w & 0x00fffffc));
      if (pc < lo || !--jumps) break;
    } else if (kind == BASE) {
      base = (w & 0x000f0000) << 8;
      pc++;
    } else if (kind == END) {
      if (pc > lo && pc[-1] >> 24 == GE_FINISH) break;
      pc++;
    } else if (kind == TARGET) {
      out->own = 1;
      break;
    } else {
      if (w >> 24 == GE_PROJ_AT && !out->lens && pc + 17 < hi) {
        u32 k = 0;
        while (k < 16 && pc[1 + k] >> 24 == GE_PROJ_AT + 1) k++;
        if (k == 16) out->lens = pc + 1;
      }
      key = key * 33 + w;
      pc++;
    }
  }
  for (u32 k = 0; k < 12; k++) out->view[k] = view[k];
  out->viewed = seen == 1;
  out->count = count;
  out->tagged = tagged;
  out->free = free;
  out->frame = frame;
}

static float f24(u32 w) {
  union {
    u32 u;
    float f;
  } x;
  x.u = w << 8;
  return x.f;
}

static u32 w24(u32 w, float f) {
  union {
    u32 u;
    float f;
  } x;
  x.f = f;
  return (w & 0xff000000) | (x.u >> 8);
}

static float dot(const float *a, const float *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

static float sqrt_f(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}

/* Whether going from a to b, both from the camera, can be one movement: half the distance and 300 units. */
static inline __attribute__((always_inline)) u32 near_enough(const float *a, const float *b) {
  const float t[3] = {b[0] - a[0], b[1] - a[1], b[2] - a[2]};
  const float from = dot(a, a), to = dot(b, b);
  return dot(t, t) <= 0.25f * (from > to ? from : to) + WENT_SQUARED;
}

/*
 * One 3x4 matrix of P and L, twelve words in a row in each. L's go halfway
 * to P's and P's take L's own, to put back afterwards, unless the two are too
 * far apart to be one movement (a cut of the camera, a model put somewhere
 * else): an axis turned more than 45 degrees, or moved further than half
 * its distance and 300 units. Whether they were one movement.
 */
static u32 matrix(u32 *p, u32 *l) {
  u32 k = 12, half[12];
  total++;
  /* From the place back, which is what tells apart most that moved. */
  while (k && !((p[k - 1] ^ l[k - 1]) & 0x00ffffff)) k--;
  if (!k) return 1;
  /* A row at a time, three axes and then the place, so little is held at once; out at the first that fails. */
  if (moved == BLENDS) {
    jumped++;
    return 0;
  }
#pragma clang loop unroll(full)
  for (u32 r = 0; r < 12; r += 3) {
    const float a[3] = {f24(p[r]), f24(p[r + 1]), f24(p[r + 2])};
    const float b[3] = {f24(l[r]), f24(l[r + 1]), f24(l[r + 2])};
    u32 ok;
    if (r < 9) {
      const float d = dot(a, b);
      ok = d >= 0.0f && d * d >= TURNED_SQUARED * dot(a, a) * dot(b, b);
    } else {
      ok = near_enough(a, b);
    }
    if (!ok) {
      jumped++;
      return 0;
    }
#pragma clang loop unroll(full)
    for (u32 j = 0; j < 3; j++) half[r + j] = w24(l[r + j], (a[j] + b[j]) * 0.5f);
  }
  blends[moved].l = l;
  blends[moved].p = p;
  moved++;
#pragma clang loop unroll(full)
  for (k = 0; k < 12; k++) {
    p[k] = l[k];
    l[k] = half[k];
  }
  return 1;
}

/* A draw of L and the same draw of P: their matrices, in turn. */
static void pair(const struct walked *p, const struct draw *was, const struct walked *l, const struct draw *d) {
  for (u32 m = 0; m < d->n; m++) matrix(p->matrices[was->first + m], l->matrices[d->first + m]);
}

static u32 same(const struct draw *a, const struct draw *b) { return a->key == b->key && a->n == b->n; }

/* a's three rows of three, times b's. */
static void turned(float *out, const float *a, const float *b) {
  for (u32 i = 0; i < 9; i += 3) {
    for (u32 j = 0; j < 3; j++) out[i + j] = a[i] * b[j] + a[i + 1] * b[3 + j] + a[i + 2] * b[6 + j];
  }
}

/* A point as a row, times three rows of three. */
static void along(float *out, const float *v, const float *m) {
  for (u32 j = 0; j < 3; j++) out[j] = v[0] * m[j] + v[1] * m[3 + j] + v[2] * m[6 + j];
}

/*
 * What takes L's view space to P's: L's view matrix undone, then P's. A
 * world matrix is a model's own times the view, so one of L times this is
 * where the model was in P if it stood still. A view matrix turns and moves
 * and does nothing else, so its turn is undone by its transpose.
 */
static void camera(const struct walked *p, const struct walked *l) {
  backed = p->viewed && l->viewed;
  if (!backed) return;
  float undo[9], moved_back[3];
  for (u32 i = 0; i < 3; i++) {
    for (u32 j = 0; j < 3; j++) undo[i * 3 + j] = l->view[j * 3 + i];
  }
  turned(back_turn, undo, p->view);
  along(moved_back, l->view + 9, back_turn);
  for (u32 j = 0; j < 3; j++) back_shift[j] = p->view[9 + j] - moved_back[j];
}

/*
 * Whether the camera cut between P and L, from the two view matrices: it
 * turned further than one movement does, each axis's turn being on the
 * diagonal, or what it looks at would have gone too far, had it stood still.
 * Not how far the camera itself went: behind the hunter it swings round them,
 * and a turn well inside one movement takes it 500 units.
 */
static u32 camera_cut(void) {
  const float ahead[3] = {0.0f, 0.0f, -LOOKED_AT};
  float was[3];
  for (u32 k = 0; k < 9; k += 4) {
    if (back_turn[k] < 0.0f || back_turn[k] * back_turn[k] < TURNED_SQUARED) return 1;
  }
  along(was, ahead, back_turn);
  for (u32 j = 0; j < 3; j++) was[j] += back_shift[j];
  return !near_enough(was, ahead);
}

/* Where a model of L was in P, if it stood still. */
static void before(float *out, const u32 *world) {
  float m[12];
  for (u32 k = 0; k < 12; k++) m[k] = f24(world[k]);
  if (!backed) {
    for (u32 k = 0; k < 12; k++) out[k] = m[k];
    return;
  }
  turned(out, m, back_turn);
  along(out + 9, m + 9, back_turn);
  for (u32 j = 0; j < 3; j++) out[9 + j] += back_shift[j];
}

/* A model of L with none of P's to go halfway to goes halfway to where it was if it stood still. */
static void still(const struct model *mine) {
  float at[12];
  if (!backed || spared == SPARE) return;
  u32 *made = spare[spared++];
  before(at, mine->world);
  for (u32 k = 0; k < 12; k++) made[k] = w24(mine->world[k], at[k]);
  matrix(made, mine->world);
}

/*
 * How far a model of P is from `at`, where one of L would have been: `far`,
 * the distance squared, and each axis's turn, whatever its length. A model can
 * be scaled thousands of times (the Felyne Kitchen's chicks are), and squash
 * as it moves, which is no turn.
 */
static float apart(const u32 *world, const float *at, float far) {
  for (u32 k = 0; k < 9; k += 3) {
    const float a[3] = {f24(world[k]), f24(world[k + 1]), f24(world[k + 2])};
    const float lengths = dot(a, a) * dot(at + k, at + k);
    /* Two unit axes this far apart: the angle between them squared, near enough. */
    if (lengths > 0.0f) far += (2.0f - 2.0f * dot(a, at + k) / sqrt_f(lengths)) * (TURN * TURN);
  }
  return far;
}

/*
 * Whether each axis of a model of P is about as long as `at`'s. Each mesh has a scale of
 * its own, so one mesh drawn halfway to another's can be many times its size.
 */
static u32 sized(const u32 *world, const float *at) {
  for (u32 k = 0; k < 9; k += 3) {
    const float a[3] = {f24(world[k]), f24(world[k + 1]), f24(world[k + 2])};
    const float was = dot(a, a), is = dot(at + k, at + k);
    if (was > is * RESIZED_SQUARED || is > was * RESIZED_SQUARED) return 0;
  }
  return 1;
}

/*
 * The model of P that a tagged model of L is, or none: one with its tag,
 * wherever P drew it. Several can have one tag, so of those not yet paired
 * it's the nearest, in place and in turn, to `at`, where L's would have been
 * in P had it stood still. What it draws only tells apart models at one place
 * (scenery under one matrix): the Felyne Kitchen's chicks share a tag and each
 * draws one of a few meshes as it moves, so another chick drawing this one's
 * mesh isn't it. One that draws something else is taken only within `NEAR` of
 * there. `place`: how far the one found is, its distance squared.
 *
 * `misfit`: the nearest draws something else and isn't about as big, so it
 * isn't this one. Wyvern's Fire has flames of two meshes at one place, one
 * scaled ten times the other, and a new flame drawn halfway to the other's
 * filled the screen for a frame. A tag only one model has is no exception: the
 * first flame of each mesh can be alone in its list. Such a model waits for
 * the rest to pair, and then (`last`) takes only one that fits, within `NEAR`.
 * Even its own mesh further off isn't taken then: that's likelier another flame
 * than this one, and a wrong guess shows where none doesn't.
 */
static struct model *partner(struct walked *p, const struct walked *l, const struct model *mine, const float *at,
                             u32 last, float *place, u32 *misfit) {
  float least = 0.0f;
  struct model *was = 0;
  *misfit = 0;
  for (u32 q = p->heads[(mine->tag ^ mine->tag >> 8) & (HEADS - 1)]; q; q = p->models[q - 1].next) {
    struct model *m = &p->models[q - 1];
    if (m->tag != mine->tag || m->taken) continue;
    float d[3];
    for (u32 k = 0; k < 3; k++) d[k] = f24(m->world[9 + k]) - at[9 + k];
    const float near = dot(d, d);
    /*
     * No nearer than the nearest yet, whatever its turn and what it draws.
     * A turn is never less than none, but can round to a hair under it, so
     * with room for that.
     */
    if (was && near >= least + ROUNDING) continue;
    const u32 like =
        m->count == mine->count && (!m->count || same(&p->draws[m->first], &l->draws[mine->first]));
    if ((!like || last) && near > NEAR * NEAR) continue;
    if (!like && last && !sized(m->world, at)) continue;
    const float far = apart(m->world, at, near) + (like ? 0.0f : UNLIKE);
    if (was && far >= least) continue;
    was = m;
    *misfit = !like;
    least = far;
    *place = near;
  }
  if (*misfit) *misfit = !sized(was->world, at);
  return was;
}

/* A tagged model of L and its model of P, or none: its world matrix and its draws, among that model's alone. */
static void pair_model(struct walked *p, const struct walked *l, const struct model *mine, struct model *was) {
  struct bones *b = &bones[mine - l->models];
  b->body = 0;
  for (u32 k = 0; k < 12; k++) b->body = b->body * 33 + mine->world[k];
  b->moved = b->all = b->jumped = 0;
  if (!was) {
    still(mine);
    return;
  }
  was->taken = 1;
  if (!matrix(was->world, mine->world)) still(mine);
  const u32 all = total, bad = jumped;
  b->first = (u16)moved;
  u32 j = was->first;
  const u32 end = j + was->count;
  for (u32 k = 0; k < mine->count; k++) {
    const struct draw *d = &l->draws[mine->first + k];
    u32 from = j;
    if (!d->n) continue;
    while (from < end && !same(&p->draws[from], d)) from++;
    /* Not there with what it calls: the next with its matrices, then. */
    if (from == end) {
      from = j;
      while (from < end && (p->draws[from].set != d->set || p->draws[from].n != d->n)) from++;
    }
    if (from == end) continue;
    pair(p, &p->draws[from], l, d);
    j = from + 1;
  }
  b->moved = (u16)(moved - b->first);
  b->all = (u16)(total - all);
  b->jumped = (u16)(jumped - bad);
}

/* `count` of the blended matrices, from `from`, as the game wrote them: P's hold L's own words. */
static void unblend(u32 from, u32 count) {
  for (u32 i = from; i < from + count; i++) {
#pragma clang loop unroll(full)
    for (u32 k = 0; k < 12; k++) blends[i].l[k] = blends[i].p[k];
  }
}

/*
 * A body with more than a quarter of its bones turning too fast to go halfway
 * keeps the later frame's pose, whole: Furious Rajang spins nearly all of its 236 by 50 to 80
 * degrees a frame, and some of them halfway beside the rest would pull its
 * skin apart. It still goes halfway as one, by its world matrix.
 *
 * A body is every model with the same world matrix: a hunter is seven, and a
 * wound (wounds.c) draws its monster's mesh again, where it has to be in the
 * very same pose to show. Not every model with its tag: a wound has its own,
 * and models written from a matrix on the stack share one, however far apart.
 */
static void whole_poses(const struct walked *l) {
  for (u32 r = 0; r < l->tagged; r++) {
    if (!bones[r].jumped) continue;
    const u32 body = bones[r].body;
    u32 all = 0, bad = 0;
    for (u32 q = 0; q < l->tagged; q++) {
      if (bones[q].body != body) continue;
      all += bones[q].all;
      bad += bones[q].jumped;
      bones[q].jumped = 0; /* its body is judged once */
    }
    if (bad * 4 <= all) continue;
    for (u32 q = 0; q < l->tagged; q++) {
      if (bones[q].body == body) unblend(bones[q].first, bones[q].moved);
    }
  }
}

/* Whether a model of L draws what another does: the same draws, starting with the same one. */
static u32 alike(const struct walked *l, const struct model *a, const struct model *b) {
  return a->count == b->count && (!a->count || same(&l->draws[a->first], &l->draws[b->first]));
}

/*
 * Whether a piece of scenery of L with its tag and what it draws stood still
 * since P (`settled`, by model): then this one, which didn't, is new, however
 * near it is to one of P's going out of view. Scenery is still or it isn't.
 */
static u32 scenery(const struct walked *l, const struct model *mine, const u8 *settled) {
  for (u32 q = l->heads[(mine->tag ^ mine->tag >> 8) & (HEADS - 1)]; q; q = l->models[q - 1].next) {
    const struct model *m = &l->models[q - 1];
    if (m->tag == mine->tag && settled[q - 1] && alike(l, m, mine)) return 1;
  }
  return 0;
}

/*
 * L's draws against P's. Each tagged model of L goes with its `partner`,
 * and one with none, or too far from its own to be one movement, is taken to
 * have stood still, so it moves with the camera as the rest do.
 *
 * Models that share a tag pair in two rounds, once the camera says where
 * they were: those that stood still first, then the rest. As the camera
 * turns, pieces of scenery come into view and go out of it, and the Volcano's
 * lava (2026-12-23) is many pieces of one mesh under one tag: a piece coming
 * in took the nearest of P's, which was one going out, or the partner of one
 * later in the list, and was drawn halfway there for a frame. So one that
 * didn't stand still, where another drawing what it does did, is new; others
 * (the Felyne Kitchen's chicks, which move) pair as ever, after the scenery.
 * One whose nearest is a misfit goes after those, so the misfit's own model
 * can take it first, whichever is earlier in the list.
 *
 * The loose draws go in turn: one that isn't P's next is looked for further
 * on in P (what P drew in between is gone from L), and one that isn't found
 * is new, and stays as it is.
 *
 * Whether there's anything halfway: a cut has nothing. It's the camera that
 * cuts, so its view matrices tell. It was told by how many matrices jumped,
 * and still is without those; but one monster's spin or a hunter thrown about
 * can be half of a fight's, and the whole picture went without. A cut to a
 * shot from nearly the same place can't be told from a movement: none of the
 * game's was seen to be one (docs/frame-rate.md), and ours say so themselves
 * (`rf_frames60_cut`).
 */
static u32 blend(struct walked *p, const struct walked *l) {
  u16 later[MODELS];
  u8 settled[MODELS];
  u32 waiting = 0, left = 0, misfit;
  total = jumped = moved = spared = 0;
  camera(p, l);
  if (backed && camera_cut()) return 0;
  for (u32 r = 0; r < l->tagged; r++) {
    const struct model *mine = &l->models[r];
    float at[12], place = 0.0f;
    before(at, mine->world);
    struct model *was = partner(p, l, mine, at, 0, &place, &misfit);
    settled[r] = 0;
    if (misfit) {
      later[waiting++] = (u16)r;
      continue;
    }
    if (backed && mine->shared && was) {
      const float exact = EXACT + sqrt_f(dot(at + 9, at + 9)) * EXACT_PER_UNIT;
      if (place > exact * exact) {
        later[waiting++] = (u16)r;
        continue;
      }
      settled[r] = 1;
    }
    pair_model(p, l, mine, was);
  }
  for (u32 k = 0; k < waiting; k++) {
    const struct model *mine = &l->models[later[k]];
    float at[12], place = 0.0f;
    before(at, mine->world);
    struct model *was = scenery(l, mine, settled) ? 0 : partner(p, l, mine, at, 0, &place, &misfit);
    if (was && misfit) later[left++] = later[k];
    else pair_model(p, l, mine, was);
  }
  for (u32 k = 0; k < left; k++) {
    const struct model *mine = &l->models[later[k]];
    float at[12], place = 0.0f;
    before(at, mine->world);
    pair_model(p, l, mine, partner(p, l, mine, at, 1, &place, &misfit));
  }
  whole_poses(l);
  u32 i = 0;
  for (u32 k = 0; k < l->free; k++) {
    const struct draw *d = &l->draws[l->loose[k]];
    u32 j = i;
    const u32 end = i + LOOK < p->free ? i + LOOK : p->free;
    while (j < end && !same(&p->draws[p->loose[j]], d)) j++;
    if (j == end) continue;
    pair(p, &p->draws[p->loose[j]], l, d);
    i = j + 1;
  }
  return backed || jumped * 4 <= total;
}

/*
 * The projection matrix, which is how far the camera is zoomed in (it zooms
 * on whoever the hunter talks to): L's goes halfway to P's as well.
 */
static void zoom(const struct walked *p, const struct walked *l) {
  u32 same = 1;
  zoomed = 0;
  if (!p->lens || !l->lens) return;
  for (u32 k = 0; k < 16; k++) {
    if ((p->lens[k] ^ l->lens[k]) & 0x00ffffff) same = 0;
  }
  if (same) return;
  zoomed = l->lens;
  for (u32 k = 0; k < 16; k++) {
    lens[k] = l->lens[k];
    l->lens[k] = w24(lens[k], (f24(p->lens[k]) + f24(lens[k])) * 0.5f);
  }
}

/* L's matrices as the game wrote them. */
static void restore(void) {
  if (zoomed) {
    for (u32 k = 0; k < 16; k++) zoomed[k] = lens[k];
    zoomed = 0;
  }
  unblend(0, moved);
  moved = 0;
}

static void show(u32 buffer) {
  u32 *index = (u32 *)(gfx + GFX_INDEX);
  const u32 was = *index;
  *index = buffer;
  ((void (*)(u8 *))rf_frames60_show)(gfx);
  *index = was;
}

/*
 * A system dialog is open: the connect's, a message's or the keyboard's. The
 * system draws one over the framebuffer the game is drawing in, when the
 * game updates it, so an in-between frame wouldn't have it and the dialog
 * would flash at 30 a second. A status above 0 is a dialog of that kind
 * between its start and its shutdown; another kind's open gives an error.
 */
static u32 dialog(void) {
  return ((s32(*)(void))rf_frames60_netconf)() > 0 || ((s32(*)(void))rf_frames60_message)() > 0 ||
         ((s32(*)(void))rf_frames60_keyboard)() > 0;
}

/* The game's `world`, with the tag of the matrix it's given written in front of what it writes. */
static void tagged_world(u32 a, const u8 *from) {
  u32 *at = rf_frames60_list[0];
  const u32 *m = (const u32 *)(rf_frames60_camera[0] + VIEW_AT);
  u32 *mine = (u32 *)view;
  if (!viewed) {
    for (u32 k = 0; k < 12; k++) mine[k] = m[k + k / 3];
    viewed = 1;
    cutting = cut;
    cut = 0;
  } else if (viewed == 1) {
    /* A model seen by another camera: the frame has no one view to tell where its models were. */
    for (u32 k = 0; k < 12; k++) {
      if (mine[k] != m[k + k / 3]) viewed = 2;
    }
  }
  *at = RF_FRAME_TAG(from);
  rf_frames60_list[0] = at + 1;
  ((void (*)(u32, const u8 *))entry)(a, from);
}

static u32 put(u32 *at, u32 word) {
  if (*at == word) return 0;
  *at = word;
  return 1;
}

static u32 jump(const void *to) { return 0x08000000 | (((u32)to & 0x0fffffff) >> 2); }

/* After writing code, or a list the GE reads: the data cache out to memory; and for code, the instructions read again. */
static void written(u32 code) {
  sceKernelDcacheWritebackAll();
  if (code) sceKernelIcacheInvalidateAll();
}

/*
 * The game's code as this needs it while it's on, and as it was while it's
 * off. Its wait for the clear list, in the swap, is taken out; and `world`
 * starts with a jump to the tagging above, which goes on to the two
 * instructions the jump replaced (its stack frame and a `lui`, which run as
 * well anywhere) and the rest of it. What the game had there is known from
 * the disc, not read here: the blob is read again at each save's load, with
 * the game's code as the last one left it.
 */
static void patch(u32 on) {
  u32 *site = rf_frames60_wait, *world = rf_frames60_world;
  const u32 wait = 0x0c000000 | (((u32)rf_frames60_sync & 0x0fffffff) >> 2);
  u32 changed = 0;
  /* Only over the game's own words or these: something else may have changed the code first. */
  if (*site == wait || !*site) changed |= put(site, on ? 0 : wait);
  if ((world[0] == entry[0] && world[1] == entry[1]) || (world[0] == jump(tagged_world) && !world[1])) {
    changed |= put(world, on ? jump(tagged_world) : entry[0]);
    changed |= put(world + 1, on ? 0 : entry[1]);
  }
  if (changed) written(1);
}

/*
 * The PSP's full clock while this is on. The game never sets one, so it runs
 * at the 222 MHz a PSP starts at. PPSSPP charges a frame the GE's time as a
 * PSP's would take it, counted in the clock's cycles, and with this on every
 * list is drawn twice: at 222 a village with ghosts, or a big fight, had no
 * time left and the game itself slowed down. Off, the game's own clock: a PSP
 * keeps its battery life, and its Wi-Fi the clock it was made for.
 *
 * A change stops the game for 150 ms, so it's only asked for once. The blob's
 * statics go with each save load, but the tagging in the game's code doesn't,
 * which tells that this was on.
 */
#define FULL_CLOCK 333, 333, 166
#define GAME_CLOCK 222, 222, 111
static u8 clocked;
static void clock(u32 on) {
  if (!scePowerSetClockFrequency) return;
  if (on && !clocked) {
    clocked = 1;
    scePowerSetClockFrequency(FULL_CLOCK);
  } else if (!on && (clocked || rf_frames60_world[0] != entry[0])) {
    clocked = 0;
    scePowerSetClockFrequency(GAME_CLOCK);
  }
}

/*
 * The game's call that puts the last frame on screen, once its list is drawn.
 * With an in-between frame up for the next vblank, the game's own waits for
 * the one after.
 */
static void on_show(struct rf_menu *c) {
  asked = 1;
  gfx = (u8 *)c->args[0];
  if (!engaged) {
    /* The game's own frame, from the framebuffer its list was drawn into. */
    shown = (u8)((*(u32 *)(gfx + GFX_INDEX) & 1) ^ flip);
    known = 1;
    if (!flip) return;
    c->handled = 1;
    show(shown);
    return;
  }
  c->handled = 1;
  if (between) {
    for (u32 tries = 0; *rf_frames60_vblanks == 0 && tries < 80; tries++) sceKernelDelayThread(500);
  }
  between = 0;
  show(into);
  shown = into;
  known = 1;
}

/*
 * The game's buffer swap at the start of a frame, which clears the framebuffer
 * the last frame's list (L) is about to be drawn in. Before it, L is in the
 * buffer the object names and the list before it (P) in the other, both whole.
 * The game's two clear lists differ in their first word, the framebuffer:
 * while this is on both name the one this frame's list goes in, whichever
 * the swap picks. With an in-between frame that's the framebuffer on screen,
 * which the in-between one replaces at the next vblank; without (it was too
 * late), it's the other, as in the game's own turn about, so a frame is never drawn where
 * it can be seen.
 *
 * That leaves the game's buffers and the framebuffers out of step half the
 * time. So when this stands aside (it's off, or photo mode draws a look) the
 * clear lists get the two framebuffers back in whichever order has the game
 * draw into the one that isn't on screen, and if that's not the game's, the
 * show is still made from here (`flip`).
 *
 * While a movie plays (the title's, left alone) the game doesn't show its own
 * frames: the movie puts its pictures on screen itself. This stands aside
 * then too, with the clear lists as the disc has them.
 */
static void on_swap(struct rf_menu *c) {
  u32 *clears = (u32 *)rf_frames60_clears;
  gfx = (u8 *)c->args[0];
  const u32 was = engaged, movie = !asked;
  asked = 0;
  engaged = 0;
  between = 0;
  frame++;
  /* The list just built has the view matrix read while it was; the next reads its own. */
  const u32 seen = viewed, cutaway = cutting;
  viewed = cutting = 0;
  const u32 index = (*(u32 *)(gfx + GFX_INDEX) & 1) ^ 1; /* P's buffer, and the next list's */
  clock(setting());
  if (!setting() || !known || movie || dialog() || (rf_photo_looking && rf_photo_looking())) {
    if (movie) flip = 0;
    else if (was) flip = (u8)(index ^ shown ^ 1);
    if (put(clears, first[flip]) | put(clears + CLEAR_WORDS, first[flip ^ 1])) written(0);
    patch(0);
    return;
  }
  patch(1);
  const u32 other = shown ^ 1u;
  /* L is walked, and was P when it was walked a frame ago, unless this stood aside then. */
  struct walked *p = &walks[latest];
  struct walked *l = &walks[latest ^= 1];
  u8 *list = gfx + GFX_HEADS + (index ^ 1) * GFX_HEAD_BYTES;
  walk((u32 *)list, l, seen);
  total = jumped = moved = 0;
  if (!cutaway && p->frame + 1 == frame && !p->over && !l->over && !p->own && !l->own) {
    if (blend(p, l)) zoom(p, l);
    else restore();
  }
  /*
   * With nothing halfway (a cut, a still screen, a list past what's kept),
   * the frame added is L itself, a vblank early. It's still added: an
   * emulator counts the frames that are drawn, and one that comes and goes
   * reads as 60 dropping to 30.
   */
  if (!l->own) {
    clears[0] = first[other];
    written(0);
    /*
     * Not shown if the GE took no list (nothing was drawn), or if it's too
     * late for its vblank: it would show after the frame it comes before.
     */
    if (sceGeListEnQueue(clears, 0, -1, 0) >= 0 && sceGeListEnQueue(list, 0, -1, 0) >= 0 &&
        *rf_frames60_vblanks == 0) {
      between = 1;
      show(other);
    }
  }
  restore();
  into = (u8)(between ? shown : other);
  /* What standing aside at the next swap would find, for photo mode's list of this frame. */
  flip = (u8)(index ^ into);
  clears[0] = first[into];
  clears[CLEAR_WORDS] = first[into];
  written(0);
  engaged = 1;
}

/* rf.h: the next list drawn from here is the first after a cut of the camera. */
void rf_frames60_cut(void) { cut = 1; }

/* photo-look.c: whether the game's buffers and their framebuffers have changed about. */
u32 rf_frames60_flip(void) { return flip; }

/* rf.h: whether each of the game's frames is drawn twice, and costs the GE's time twice. */
u32 rf_frames60_on(void) { return setting(); }

static void call(u8 *arg) {
  struct rf_menu *c = (struct rf_menu *)arg;
  if (c->game == (const void *)rf_frames60_show) on_show(c);
  else if (c->game == (const void *)rf_frames60_swap) on_swap(c);
}

/*
 * At each save's load the blob is read again and starts empty, while the
 * game's code and its clear lists are as the last one left them. So what the
 * game had is taken from the disc, and what's on screen from the clear
 * lists: both naming one framebuffer, this frame's list is drawn into it
 * and shown from here; the two changed about, `flip`. It's read at boot too,
 * for the title and Load Game, where there's no menu to put the setting in.
 */
void rf_frames60_init(u32 reason, u8 *save) {
  const u32 *clears = (const u32 *)rf_frames60_clears;
  (void)save;
  first[0] = (u32)rf_frames60_first;
  first[1] = (u32)rf_frames60_second;
  entry[0] = WORLD_FRAME;
  entry[1] = (u32)rf_frames60_world_second;
  entry[2] = jump(rf_frames60_world + 2);
  entry[3] = 0;
  written(1);
  if (clears[0] == clears[CLEAR_WORDS]) {
    into = clears[0] == first[1];
    engaged = 1;
  } else {
    flip = clears[0] == first[1];
  }
  rf_on(RF_HOOK_MENU, call);
  if (reason != RF_BOOT && rf_add_setting) rf_add_setting(&frames60_setting);
}
