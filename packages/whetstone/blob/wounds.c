/*
 * Monster wounds (the monsterAi.wounds option): a large monster's part that
 * flinches three times opens a wound there, shown as scored hide or a crack
 * in its shell. While it's open the part takes WOUNDED_EXTRA more from the
 * hunter's hits; its next flinch bursts it for the part's flinch threshold
 * in bonus damage. Neither brings a flinch closer. A wound left alone heals
 * after a minute or more (longer on a part slow to flinch); a monster has
 * one at a time. See docs/monsters.md
 * ("Monster wounds") and src/patches/wounds.ts, which finds the game's
 * addresses below on each disc.
 *
 * The rules read the game's own flinch counters (monster +0x580, 8 bytes a
 * part: s16 damage until the next flinch, then the u8 flinch count), once a
 * quest frame. The burst and the open wound's extra go in as the part's
 * damage for the frame (RF_HIT_PART_DAMAGE), which the monster's update
 * takes off its health times its defense multiplier, and off the part's
 * counter: the counter is paid back as much, so neither brings a flinch
 * closer.
 *
 * The marks: scored hide (claw rakes) on a part of flesh, cracked shell on
 * a hard one (its softest cut hitzone under SHELL_CUT), bleeding a little,
 * on the side of the part the hit that opened it came from. They're a
 * texture on the monster's own mesh, drawn again after the solid things
 * with the depth test on "equal", so they lie on its hide and only multiply
 * it: its texture and light show through. Where is baked once (bake()): the
 * wound is kept in the UV space of the hide's texture, so it rides the hide
 * as that texture does. A box round the wound, marked in the stencil, keeps
 * it off the far side of the part. Where the texture repeats or is mirrored
 * within the box's reach, the wound is projected from the model's positions
 * instead (repeats()).
 *
 * A splat of paint, where a Paint Coating marked a monster (primer.c), is
 * drawn the same way: a wound's place and pass, with a texture of its own,
 * as a glaze and then a tint of the hide, and none of a wound's rules.
 *
 * It wraps a Dire monster's draw too, for its scars (dire.c), which are among
 * its own commands and in none of this.
 *
 * Built with the FPU (single precision only), like hitboxes.c.
 */
/* @fpu */
#include "rf.h"
#include "rf-util.h"
#include "dire.h"

typedef struct {
  float x, y, z;
} vec3;

/* Found per disc (src/patches/wounds.ts). */
extern u32 *rf_wounds_list[];        /* the global holding where the next GE command goes */
extern u8 *const rf_wounds_camera[]; /* the global holding the renderer: its view */
extern const u8 rf_wounds_draw[];    /* the scene's draw, draw(scene): hook 8's `game` */
extern const u8 rf_em_chunks[];      /* game_task's per-species table */
extern const u8 rf_wounds_blue[];    /* 2: carapaceons bleed blue; 1: red (the Blue crab blood option) */

/* The part a Paint Coating marked, its seed and where the painter stood, 0 if that was a while ago (primer.c); 0 for none. */
__attribute__((weak)) int rf_primer_mark(const u8 *m, u32 *part, u32 *seed, const float **from);

/* A monster's flinch counters (docs/monsters.md, "Monster wounds"). */
#define FLINCH_COUNT 0x582   /* u8 a part: its flinches */
#define FLINCH_MODE 0x4c2    /* u16: 8 or 9, a counter a part; else one or none */
#define PART_BYTES 8
#define PARTS 8              /* those with hitboxes and a frame damage (RF_HIT_PART_DAMAGE) */
#define COUNTER_MOST 4000    /* the game's cap */

/* The species' hitboxes: EM_CHUNK + 0x50 points at RF_HITBOX_* records of 0x28 bytes. */
#define EM_CHUNK_HITBOXES 0x50
#define HITBOX_BYTES 0x28
#define HITBOX_FLAGS 0x8   /* u32: 5 and 0x300 are the body's collision, not a part; but the only boxes a primate's parts have */
#define HITBOX_NOT_A_PART 0x304
#define HITBOX_RADIUS 0xc
#define HITBOX_START 0x10
#define HITBOX_END 0x1c
#define HITBOX_END_MARK 0xffff
#define JOINT_PLACED 0x7d  /* and up: placed by code, not on a joint */
#define HITBOX_ZONE 0x4   /* u16: its row of the hitzone table */
#define MAX_HITBOXES 64
#define MAX_ENDS 16        /* capsule ends of a part */

/* The species' hitzone tables (bestiary.c, perks-felyne.c): the monster's is MONSTER_ZONES. */
#define ZONE_BYTES 10       /* lead, cut, bash, shot, five elements, KO */
#define ZONE_CUT 1
#define MAX_ZONES 64

/* The rules. */
#define OPEN_AFTER 3       /* flinches of a part, since its last wound, that open one */
#define HEAL 1800          /* frames a wound stays without a burst: a minute, */
#define HEAL_FROM 200      /* and on a part whose threshold is over this, */
#define HEAL_MORE 9        /* this many frames more for each point over: 30 s a 100 */
#define FADE 90            /* the last of them, it fades over */
#define GROW 12            /* frames it takes to come up */
#define FLASH 18           /* frames a burst bleeds for */
#define WOUNDED_EXTRA 15   /* percent more a hit on the wounded part does */

/* The marks' look. */
#define SHELL_CUT 35       /* a cut hitzone under this is shell, and cracks */
#define HUNTER_CHEST 90.0f /* over a hunter's feet: where a hit comes from */

#define NONE 0xff
#define MAX_DRAWN 2 /* monsters whose marks are drawn at once */
#define MAX_WRAPPED 4 /* and whose draws are wrapped, with the Dire ones with no marks */

static struct wound {
  u8 *monster;      /* whose this is; another in the slot starts afresh */
  u8 counts[PARTS]; /* its parts' flinch counts, as last seen */
  u8 since[PARTS];  /* flinches since the part's last wound */
  u8 part;          /* the wounded part, or NONE */
  u8 flash_part;    /* the part a burst flashes on, or NONE */
  u8 flash;         /* frames of it left */
  u8 hunted;        /* a bit a part: a hunter's hit landed on it, on the console that runs the monster */
  u8 shell;         /* its texture: RAKED, a CRACK, or a splat of PAINT */
  u8 aimed;         /* facing is set */
  u8 slain;         /* the monster died: its wound stays, healing no more */
  u8 tried;         /* rays that met no hide */
  u8 baked;         /* 0: not yet; 1: its place is in `texture`'s UV space; 2: not, as no hide was found or its
                     * texture repeats (`tried` tells which); FOUND: hide found, its texture not yet looked over for that */
  u32 texture;      /* the texture of the hide it's on */
  float uv[6];      /* the wound texture's u and v from that texture's: u = uv[0] u + uv[1] v + uv[2] */
  vec3 spot;        /* where its hide was found, in its capsule joint's terms */
  u16 age;          /* frames since it opened */
  u16 heal;         /* frames it stays without a burst; a splat's strength, of 256 */
  u32 seed;         /* its pattern's */
  u8 from_set;      /* a bit a part: from[] holds where its last hit came from */
  vec3 facing;      /* the side the wound is on, in its capsule joint's terms */
  vec3 from[PARTS]; /* where each part's last hit came from */
} wounds[MANAGER_SLOTS], splats[MAX_DRAWN]; /* as many splats as are drawn: a free one goes to whoever's painted */
#define FOUND 3
enum { RAKED, CRACK, PAINT };
static u16 area; /* the hunter's, as the HUD shows them */
#define SPLAT_GROW 6 /* frames a splat takes to come up, and to go; its age is how far up it is */

static u32 ticks;
static u8 *save;
static u8 stopped; /* the game didn't play this frame: wounds neither heal nor drip */
static int shell(const u8 *m, u32 part);
static void aim(struct wound *w, const u8 *m, u32 part);

static int wounding(const u8 *m) {
  const u16 mode = *(const u16 *)(m + FLINCH_MODE);
  return (mode == 8 || mode == 9) && *(const s16 *)(m + UNIT_HP) > 0;
}

/*
 * Damage on a part that brings no flinch closer: `taken` (what its health
 * loses, after defense) goes in as its damage for the frame, before
 * defense, and as much back on its counter.
 */
static void extra(u8 *m, u32 part, s32 taken) {
  s16 *counter = (s16 *)(m + MONSTER_FLINCH + part * PART_BYTES);
  const float defense = *(const float *)(m + MONSTER_DEFENSE);
  if (taken <= 0 || !(defense > 0.0f)) return;
  s16 *damage = (s16 *)(m + RF_HIT_PART_DAMAGE) + part;
  const s32 raw = (s32)((float)taken / defense + 0.5f);
  const s32 sum = *damage + raw;
  *damage = (s16)(sum > 0x7fff ? 0x7fff : sum);
  const s32 back = *counter + taken;
  *counter = (s16)(back > COUNTER_MOST ? COUNTER_MOST : back);
}

/*
 * The burst: the part's threshold. The game's damage update takes a frame's
 * part damage off the counter once a frame and refills it to the threshold
 * when it flinches, and this runs once a frame too, so no damage comes off
 * between the refill and this read: the counter is the threshold.
 */
static void burst(u8 *m, u32 part) { extra(m, part, *(const s16 *)(m + MONSTER_FLINCH + part * PART_BYTES)); }

/* Whether a slot's monster is a new one at the same address: a flinch count went down. */
static int counts_fell(const struct wound *w, const u8 *m) {
  for (u32 p = 0; p < PARTS; p++)
    if (m[FLINCH_COUNT + p * PART_BYTES] < w->counts[p]) return 1;
  return 0;
}

static int slain(const u8 *m) { return *(const s16 *)(m + UNIT_HP) <= 0; }

static void forget(void) {
  for (u32 k = 0; k < MANAGER_SLOTS; k++) wounds[k].monster = 0;
  for (u32 k = 0; k < MAX_DRAWN; k++) splats[k].monster = 0;
}

/*
 * A slain monster keeps the wound it had, for good, at its fullest (see
 * openness()). Its dying frame is counted as any other, but a flinch of the
 * wounded part (the killing hit's) only bleeds, and a wound that burst just
 * before (its burst, or the hit that set it off, killed the monster) comes
 * back, so a wound that kills is left on the carcass too. After that its
 * flinch counts no longer count.
 */
static void track(struct wound *w, u8 *m) {
  const int dead = slain(m);
  /* A carcass's counts may do as they like; it's another monster only once it has health. */
  if (w->monster != m || (w->slain ? !dead : counts_fell(w, m))) {
    w->monster = m;
    for (u32 p = 0; p < PARTS; p++) {
      w->counts[p] = m[FLINCH_COUNT + p * PART_BYTES];
      w->since[p] = 0;
    }
    w->part = w->flash_part = NONE;
    w->flash = w->hunted = 0;
    w->age = 0;
    w->from_set = 0;
    w->slain = 0;
  }
  if (w->flash) w->flash--;
  if (!w->slain) {
    if (!dead && !wounding(m)) {
      w->part = NONE;
      return;
    }
    for (u32 p = 0; p < PARTS; p++) {
      const u8 count = m[FLINCH_COUNT + p * PART_BYTES];
      const u8 more = (u8)(count - w->counts[p]);
      w->counts[p] = count;
      if (!more || more > 15) continue; /* 15: the game's most; anything else isn't a flinch */
      if (w->part == p) {
        if (!dead) {
          /* Only where the monster runs: its health is the others' too. */
          if ((w->hunted & (1 << p)) && m[MONSTER_CONTROLLED]) burst(m, p);
          w->part = NONE;
        }
        w->flash_part = (u8)p;
        w->flash = FLASH;
        w->since[p] = 0;
        continue;
      }
      if (dead) continue;
      w->since[p] = (u8)(w->since[p] + more);
      /* Not while a burst still bleeds: its mark is drawn in the wound's place. */
      if (w->part == NONE && !w->flash && w->since[p] >= OPEN_AFTER) {
        w->part = (u8)p;
        w->age = 0;
        w->shell = (u8)shell(m, p);
        aim(w, m, p);
        {
          const s32 over = *(const s16 *)(m + MONSTER_FLINCH + p * PART_BYTES) - HEAL_FROM;
          const s32 heal = HEAL + (over > 0 ? over * HEAL_MORE : 0);
          w->heal = (u16)(heal > 0xffff ? 0xffff : heal);
        }
        w->baked = w->tried = 0;
        w->seed = ticks * 2654435761u + p;
        w->since[p] = 0;
      }
    }
    if (dead) {
      w->slain = 1;
      if (w->part == NONE && w->flash && w->flash_part != NONE) w->part = w->flash_part;
    }
  }
  if (w->part == NONE) return;
  if (!w->slain) {
    if (++w->age >= w->heal) w->part = NONE;
  } else if (w->age < GROW) {
    w->age++;
  }
}

/* Every frame of a quest. */
static void frame(u8 *hud) {
  if (!rf_game_task_loaded()) {
    forget();
    return;
  }
  const u8 *hunter = *(u8 *const *)(hud + HUD_HUNTER);
  if (rf_in_ram_words(hunter)) area = *(const u16 *)(hunter + UNIT_AREA);
  /* Paused, or stopped by photo mode: no time passes for a wound either. */
  stopped = !rf_played(save);
  if (stopped) return;
  u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(manager)) return;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + k * 4);
    if (rf_in_ram_words(m)) track(&wounds[k], m);
    else wounds[k].monster = 0;
  }
}

/* A hunter's unit, not a Comrade's or a monster's (as felyne-fling.c tells them). */
static int is_hunter(const u8 *unit) {
  return unit && rf_in_ram_words(unit) && unit[UNIT_KIND] == 0 && unit[UNIT_TYPE] != TYPE_COMRADE;
}

/* What the open wound adds to a hunter's hit on it, after defense; 0 for any other hit. */
static s32 wound_extra(const struct wound *w, const struct rf_hit *h, u32 part) {
  if (w->part != part || !is_hunter(h->hunter) || !wounding(h->monster) || h->damage <= 0) return 0;
  const float defense = *(const float *)(h->monster + MONSTER_DEFENSE);
  return (s32)((float)h->damage * defense * WOUNDED_EXTRA / 100.0f + 0.5f);
}

/* The same before defense, for the runtime: on a hit whose monster another console runs, which adds it there. */
s32 rf_wound_added(const struct rf_hit *h);
s32 rf_wound_added(const struct rf_hit *h) {
  const u32 part = h->hitbox ? *(const u16 *)(h->hitbox + RF_HITBOX_PART) : PARTS;
  const float defense = *(const float *)(h->monster + MONSTER_DEFENSE);
  if (part >= PARTS || !(defense > 0.0f)) return 0;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    if (wounds[k].monster == h->monster) return (s32)((float)wound_extra(&wounds[k], h, part) / defense + 0.5f);
  }
  return 0;
}

/*
 * Each hit on a monster, on which part. Online the hook runs only on the
 * console that runs the monster, for every hunter's hits (docs/code-loader.md,
 * "A hit on a monster another console runs"): it adds the extra and the
 * burst for them all.
 */
static void hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  u8 *manager = *rf_monsters;
  if (!h->hitbox || !rf_in_ram_words(manager)) return;
  const u32 part = *(const u16 *)(h->hitbox + RF_HITBOX_PART);
  if (part >= PARTS) return;
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    if (*(u8 **)(manager + MANAGER_MONSTERS + k * 4) != h->monster) continue;
    struct wound *w = &wounds[k];
    if (w->monster != h->monster) return;
    if (is_hunter(h->hunter)) {
      w->hunted |= (u8)(1 << part);
      /* The open wound: a hunter's hits on it do more. */
      extra(h->monster, part, wound_extra(w, h, part));
    }
    if (h->hunter && rf_in_ram_words(h->hunter)) {
      const float *at = (const float *)(h->hunter + UNIT_PLACE);
      w->from[part] = (vec3){at[0], at[1] + HUNTER_CHEST, at[2]};
      w->from_set |= (u8)(1 << part);
    }
    return;
  }
}

/* --- The marks. --- */

static float sqrt_f(float x) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(x));
  return r;
}
static vec3 add(vec3 a, vec3 b) { return (vec3){a.x + b.x, a.y + b.y, a.z + b.z}; }
static vec3 sub(vec3 a, vec3 b) { return (vec3){a.x - b.x, a.y - b.y, a.z - b.z}; }
static vec3 times(vec3 a, float k) { return (vec3){a.x * k, a.y * k, a.z * k}; }
static float dot(vec3 a, vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static vec3 cross(vec3 a, vec3 b) {
  return (vec3){a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
static vec3 unit(vec3 a) {
  const float l = sqrt_f(dot(a, a));
  return l > 1e-6f ? times(a, 1.0f / l) : a;
}

/* A joint's matrix (row vectors) on a point, and on a direction. */
static vec3 on_joint(const float *mt, vec3 p) {
  return (vec3){p.x * mt[0] + p.y * mt[4] + p.z * mt[8] + mt[12],
                p.x * mt[1] + p.y * mt[5] + p.z * mt[9] + mt[13],
                p.x * mt[2] + p.y * mt[6] + p.z * mt[10] + mt[14]};
}
static vec3 turn(const float *mt, vec3 d) {
  return (vec3){d.x * mt[0] + d.y * mt[4] + d.z * mt[8], d.x * mt[1] + d.y * mt[5] + d.z * mt[9],
                d.x * mt[2] + d.y * mt[6] + d.z * mt[10]};
}
/* A world direction in the joint's own terms: its rows are at right angles. */
static vec3 turn_back(const float *mt, vec3 d) {
  vec3 r[3];
  for (u32 k = 0; k < 3; k++) r[k] = (vec3){mt[k * 4], mt[k * 4 + 1], mt[k * 4 + 2]};
  return unit((vec3){dot(d, r[0]) / dot(r[0], r[0]), dot(d, r[1]) / dot(r[1], r[1]),
                     dot(d, r[2]) / dot(r[2], r[2])});
}

/*
 * The hitbox flags that rule a part's box out: HITBOX_NOT_A_PART's, unless none of its boxes would
 * be left, as on Blangonga, Congalala and Rajang (0x101 on every one of their body's).
 */
static u32 skipped_boxes(const u8 *box, u32 part) {
  for (u32 k = 0; k < MAX_HITBOXES; k++, box += HITBOX_BYTES) {
    const u32 joint = *(const u16 *)(box + RF_HITBOX_JOINT);
    if (joint == HITBOX_END_MARK) break;
    if (*(const u16 *)(box + RF_HITBOX_PART) == part && joint < JOINT_PLACED &&
        !(*(const u32 *)(box + HITBOX_FLAGS) & HITBOX_NOT_A_PART))
      return HITBOX_NOT_A_PART;
  }
  return 0;
}

/* The part's biggest hitbox capsule, as the game places it on its joint. */
static struct {
  const float *mt; /* its joint */
  vec3 a, b;       /* its ends, on the joint */
  float radius;    /* in the world */
  float scale;     /* the model's */
} part_at;

static int place(const u8 *m, u32 part) {
  const u8 *box = *(const u8 *const *)(rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_HITBOXES);
  const u8 *joints = *(const u8 *const *)(m + UNIT_JOINTS);
  if (!rf_in_ram_words(box) || !rf_in_ram_words(joints)) return 0;
  part_at.scale = *(const float *)(m + UNIT_SCALE);
  part_at.radius = -1.0f;
  const u32 skipped = skipped_boxes(box, part);
  for (u32 k = 0; k < MAX_HITBOXES; k++, box += HITBOX_BYTES) {
    const u32 joint = *(const u16 *)(box + RF_HITBOX_JOINT);
    if (joint == HITBOX_END_MARK) break;
    if (*(const u16 *)(box + RF_HITBOX_PART) != part || joint >= JOINT_PLACED) continue;
    if (*(const u32 *)(box + HITBOX_FLAGS) & skipped) continue;
    const float radius = *(const float *)(box + HITBOX_RADIUS) * part_at.scale;
    if (radius <= part_at.radius) continue;
    const float *f = (const float *)(box + HITBOX_START);
    part_at.radius = radius;
    part_at.mt = (const float *)(joints + joint * JOINT_BYTES + JOINT_MATRIX);
    part_at.a = (vec3){f[0], f[1], f[2]};
    part_at.b = (vec3){f[3], f[4], f[5]};
  }
  return part_at.radius > 0.0f;
}
static vec3 capsule_middle(void) {
  return times(add(on_joint(part_at.mt, part_at.a), on_joint(part_at.mt, part_at.b)), 0.5f);
}

/* The side the hit that opened a wound came from, in the capsule joint's terms. */
static void aim(struct wound *w, const u8 *m, u32 part) {
  w->aimed = 0;
  if (!(w->from_set & (1 << part)) || !place(m, part)) return;
  const vec3 way = sub(w->from[part], capsule_middle());
  if (dot(way, way) < 1.0f) return;
  w->facing = turn_back(part_at.mt, way);
  w->aimed = 1;
}

/*
 * Whether a part is shell: its softest hitbox's cut hitzone under
 * SHELL_CUT. The rows are the species' hitzone table the monster uses
 * (bestiary.c and perks-felyne.c read them too).
 */
static int shell(const u8 *m, u32 part) {
  const u8 *chunk = rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES;
  const u8 *const *tables = *(const u8 *const *const *)(chunk + EM_CHUNK_ZONES);
  if (!rf_in_ram_words(tables)) return 0;
  const s32 table = (s8)m[MONSTER_ZONES];
  if (table < 0) return 0;
  const u8 *rows = tables[table];
  const u8 *box = *(const u8 *const *)(chunk + EM_CHUNK_HITBOXES);
  if (!rf_in_ram(rows) || !rf_in_ram_words(box)) return 0;
  s32 softest = -1;
  const u32 skipped = skipped_boxes(box, part);
  for (u32 k = 0; k < MAX_HITBOXES; k++, box += HITBOX_BYTES) {
    const u32 joint = *(const u16 *)(box + RF_HITBOX_JOINT);
    if (joint == HITBOX_END_MARK) break;
    if (*(const u16 *)(box + RF_HITBOX_PART) != part || joint >= JOINT_PLACED) continue;
    if (*(const u32 *)(box + HITBOX_FLAGS) & skipped) continue;
    const u32 row = *(const u16 *)(box + HITBOX_ZONE);
    if (row >= MAX_ZONES) continue;
    const s32 cut = rows[row * ZONE_BYTES + ZONE_CUT];
    if (cut > softest) softest = cut;
  }
  return softest >= 0 && softest < SHELL_CUT;
}

/* --- The textures: 64 × 64, four bits a texel, each a shade of the palette. --- */

#define TEXELS 64
#define SHADES 16
enum { HIDE, RIM, LIP, FLESH }; /* untouched hide (white: multiplies by nothing), a pale rim, a dark lip, the flesh */
static const u32 shade_colour[4] = {0xffffffff, 0xffb4c0d0, 0xff10103c, 0xff2a2a96};
static const u32 crab_colour[4] = {0xffffffff, 0xffb4c0d0, 0xff3c1810, 0xff963c10}; /* the lip and flesh navy */
/*
 * Paint, a shade its thickness: a thin glaze by its alpha, so it shows on dark hide, then the hide
 * and glaze times twice the tint, half its colour being no change. Both keep the hide's grain and light.
 */
#define GLAZE 0x007846be
#define GLAZE_THICK 110.0f /* its alpha at its thickest */
static const float tint[3] = {134.0f, 99.0f, 115.0f};
static u8 textures[3][TEXELS * TEXELS / 2] __attribute__((aligned(16))); /* by RAKED, CRACK, PAINT */

/* The distance from (u, v) to the segment from a to b, and how far along it, 0 to 1. */
static float to_segment(float u, float v, const float *a, const float *b, float *along) {
  const float du = b[0] - a[0], dv = b[1] - a[1], pu = u - a[0], pv = v - a[1];
  const float l2 = du * du + dv * dv;
  float t = l2 > 0.0f ? (pu * du + pv * dv) / l2 : 0.0f;
  t = t < 0.0f ? 0.0f : t > 1.0f ? 1.0f : t;
  *along = t;
  const float eu = pu - t * du, ev = pv - t * dv;
  return sqrt_f(eu * eu + ev * ev);
}

/* A stroke through n points (u, v in -0.5 to 0.5) of half width w at each, into a texture. */
static void stroke(u8 *t, const float (*uv)[2], const float *w, u32 n) {
  for (u32 y = 0; y < TEXELS; y++)
    for (u32 x = 0; x < TEXELS; x++) {
      const float u = ((float)x + 0.5f) / TEXELS - 0.5f, v = ((float)y + 0.5f) / TEXELS - 0.5f;
      float near = 1.0f, half = 0.0f;
      for (u32 k = 0; k + 1 < n; k++) {
        float along;
        const float d = to_segment(u, v, uv[k], uv[k + 1], &along);
        const float h = w[k] + (w[k + 1] - w[k]) * along;
        if (d - h < near - half) near = d, half = h;
      }
      const u32 shade = near < half * 0.35f ? FLESH : near < half * 0.8f ? LIP : near < half * 1.6f ? RIM : HIDE;
      u8 *at = &t[(y * TEXELS + x) / 2];
      const u32 shift = x & 1 ? 4 : 0, was = *at >> shift & 0xf;
      if (shade > was) *at = (u8)((*at & ~(0xf << shift)) | shade << shift);
    }
}

/* Scored hide: four claw rakes across. */
#define RAKES 4
static void make_rakes(u8 *t) {
  static const float taper[4] = {0.1f, 0.9f, 0.8f, 0.1f};
  static const float jitter[RAKES][3] = {
      {0.01f, 0.06f, 0.95f}, {-0.012f, 0.02f, 1.1f}, {0.008f, 0.09f, 0.9f}, {-0.005f, 0.04f, 1.05f}};
  for (u32 k = 0; k < RAKES; k++) {
    const float off = ((float)k - (RAKES - 1) * 0.5f) * 0.11f + jitter[k][0];
    const float from = -0.34f + jitter[k][1], to = 0.32f - jitter[k][1] * 0.5f;
    float uv[4][2], w[4];
    for (u32 j = 0; j < 4; j++) {
      const float s = (float)j / 3.0f, u = from + (to - from) * s;
      uv[j][0] = u;
      uv[j][1] = off + 0.18f * u + 0.05f * (s - 0.5f) * (s - 0.5f);
      w[j] = 0.03f * jitter[k][2] * taper[j];
    }
    stroke(t, (const float (*)[2])uv, w, 4);
  }
}

/* Cracked shell: one crack across, three branches off it. */
static const float crack_main[7][2] = {{-0.42f, -0.05f}, {-0.26f, 0.03f}, {-0.12f, -0.02f}, {0.0f, 0.06f},
                                       {0.13f, 0.02f},   {0.27f, 0.09f},  {0.42f, 0.05f}};
static const float crack_widths[7] = {0.004f, 0.02f, 0.022f, 0.03f, 0.022f, 0.02f, 0.004f};
static const float crack_branch[3][3][2] = {{{-0.12f, -0.02f}, {-0.08f, -0.14f}, {-0.1f, -0.24f}},
                                            {{0.13f, 0.02f}, {0.18f, 0.13f}, {0.16f, 0.24f}},
                                            {{-0.26f, 0.03f}, {-0.31f, 0.13f}, {-0.37f, 0.17f}}};
static const float branch_widths[3] = {0.014f, 0.012f, 0.003f};
static void make_crack(u8 *t) {
  stroke(t, crack_main, crack_widths, 7);
  for (u32 b = 0; b < 3; b++) stroke(t, crack_branch[b], branch_widths, 3);
}

/*
 * A splat: blobs run together, a clump, runs thinning out of it and drops beyond. Each texel is how
 * thick the paint is there, thinner in the middle than where it pools at the rim.
 */
static void make_splat(u8 *t) {
  /* Where each is, in 96ths of the texture from its middle, and its radius in 384ths. */
  static const s8 blobs[][3] = {
      {-8, 1, 30}, {1, -1, 36}, {3, -1, 37}, {-2, -1, 34}, {-3, -6, 40}, {3, 4, 30},
      {-5, -17, 15}, {-8, -21, 10}, {-4, -25, 8}, {-3, -28, 6}, {-14, -11, 14}, {-17, -15, 9},
      {4, 17, 12}, {1, 21, 10}, {7, 23, 7}, {-18, 0, 15}, {-22, -3, 11}, {-14, 12, 16},
      {-18, 14, 13}, {-20, 17, 9}, {-21, 20, 7}, {-32, -16, 9}, {-29, 2, 7}, {3, 29, 9},
      {-41, 5, 7}, {-31, 8, 9}, {-35, 7, 10}, {-19, -35, 9},
  };
  for (u32 y = 0; y < TEXELS; y++)
    for (u32 x = 0; x < TEXELS; x++) {
      const float u = ((float)x - 31.5f) * 1.5f, v = ((float)y - 31.5f) * 1.5f;
      float f = 0.0f;
      for (u32 k = 0; k < sizeof(blobs) / sizeof(*blobs); k++) {
        const float du = u - (float)blobs[k][0], dv = v - (float)blobs[k][1], r = (float)blobs[k][2];
        const float q = r * r * 0.0625f / (du * du + dv * dv + 0.25f);
        f += q * q;
      }
      float thick = (f - 0.55f) * 1.1f;
      thick = thick < 0.0f ? 0.0f : thick > 1.0f ? 1.0f : thick;
      const u32 shade = (u32)(thick * (0.72f + 0.28f / (1.0f + 0.12f * f)) * 15.0f + 0.5f);
      t[(y * TEXELS + x) / 2] |= (u8)(shade << (x & 1 ? 4 : 0));
    }
}

/* --- The draw. --- */

/*
 * The wounded monster's own draw is wrapped for the frame (its object's
 * table swapped for a copy whose draw is ours), so its GE commands are
 * known: our object, last among the solid things, draws its mesh again
 * (bones, world matrix, geometry; no material) with the wound's texture
 * projected onto it from the side the wound faces, multiplying the hide,
 * where the depth is equal to what the monster left: its own front surface.
 * A box round the wound, the texture's square from just inside the part
 * out past its hide, marks the stencil where the mesh can be in it, so the
 * texture lands only there and not through to the far side.
 */
#define PASSES (MAX_DRAWN * 2) /* a wound and a splat each: the wounds first, as they have the room first */
#define TABLE_WORDS 64    /* of the monster's object table copied: more than it has */
#define DRAW 3            /* an object's draw: its table's fourth */
/*
 * The frame's GE list is 0x40000 bytes, a few tens of KB of it used in a
 * quest. A pass copies a monster's commands again, so a monster's are
 * taken at most MOST_WORDS, and the passes all together at most
 * ROOM_WORDS: past either, its wound isn't drawn that frame.
 */
#define MOST_WORDS 0x2000
#define ROOM_WORDS 0x4000
#define PASS_WORDS 0x100  /* a pass's own commands, round its copy */
#define LOOK_BACK 0x2000  /* words before its commands looked through for its world matrix */
#define DECAL_LEAST 260.0f /* the texture's width: this times the model's size */
#define SPLAT_MOST 170.0f  /* a splat's, at most: this times the model's size, where that's under 1, */
#define SPLAT_PART 1.6f    /* and this times its part's radius, so it fits a slim limb, */
#define SPLAT_LEAST 100.0f /* but no less than this times the model's size */
#define BOX_SIDE 0.6f     /* of the texture's width: the box's half side, wide of the wound's own */
#define SPLAT_SIDE 0.9f   /* a splat's, which its hide's UVs can stretch wider */
#define SPLAT_DEEP 0.4f   /* of its width: how far under the hide it's on its box starts, short of the far cheek's copy */
#define BOX_IN 0.4f       /* of the capsule's radius: how far inside its middle the box starts */
#define BOX_OUT 3.0f      /* and how far out it reaches */
#define TURN_MOST 0.35f   /* radians a wound's pattern is turned, either way, by its seed */
#define MAX_DROPS 3
#define DRIP_FRAMES 40
#define DRIP_FALL 1.2f    /* of the capsule's radius */
#define DRIP_SIZE 0.12f   /* of the capsule's radius */
#define BLOOD 0x00080664  /* dark red, its alpha apart */
#define CRAB_BLOOD 0x00783200 /* and a carapaceon's: the blue of its hits' blood (crab-blood.ts) */
#define UNCACHED 0x40000000

struct node {
  const void *const *vtable;
  u32 flags;
  struct node *next;
  float depth;
};
typedef void (*draw_fn)(u8 *);

static struct drawn {
  u8 *monster;
  struct wound *marks[2]; /* its wound and its splat; 0 for none */
  const void *const *table; /* its own */
  const void *copy[TABLE_WORDS];
  u32 *from, *to;           /* its commands this frame */
  u32 dire;                 /* it has a Dire monster's scars */
} drawn[MAX_WRAPPED]; /* those with marks first */

static void record(u32 k) {
  struct drawn *d = &drawn[k];
  d->from = *rf_wounds_list;
  ((draw_fn)d->table[DRAW])(d->monster);
  d->to = *rf_wounds_list;
  if (d->dire) *rf_wounds_list = d->to = rf_dire_drawn(d->monster, d->from, d->to);
}
/* Called by the game with the monster in $a0; each takes none, as the game's caller has no room for an O32 callee's. */
static void record0(void) { record(0); }
static void record1(void) { record(1); }
static void record2(void) { record(2); }
static void record3(void) { record(3); }
static const void *const recorders[MAX_WRAPPED] = {(const void *)record0, (const void *)record1, (const void *)record2,
                                                   (const void *)record3};

/* Gives each monster we wrapped its own table back. */
static void unwrap(void) {
  for (u32 k = 0; k < MAX_WRAPPED; k++) {
    struct drawn *d = &drawn[k];
    if (d->monster && rf_in_ram_words(d->monster) && *(const void *const **)d->monster == d->copy)
      *(const void *const **)d->monster = d->table;
    d->monster = 0;
  }
}

/* GE commands: the number in the top byte. */
#define VADDR 0x01000000
#define PRIM 0x04000000
#define CALL 0x0a
#define BASE 0x10000000
#define OFFSET 0x13000000
#define VTYPE 0x12000000
#define LIGHTING 0x17000000
#define CULL 0x1d000000
#define TEXTURE 0x1e000000
#define FOG 0x1f000000
#define BLEND 0x21000000
#define ALPHA_TEST 0x22000000
#define STENCIL 0x24000000
#define WORLD_NUMBER 0x3a000000
#define WORLD_DATA 0x3b000000
#define TEXGEN_NUMBER 0x40000000
#define TEXGEN_DATA 0x41000000
#define TEXTURE_AT 0xa0000000
#define TEXTURE_WIDTH 0xa8000000
#define CLUT_AT 0xb0000000
#define CLUT_HIGH 0xb1000000
#define TEXTURE_SIZE 0xb8000606 /* 64 × 64 */
#define TEXTURE_MAP 0xc0000000
#define TEXTURE_FROM_POSITION 0xc0000001 /* projected by the texgen matrix from the model's positions */
#define TEXTURE_FROM_UV 0xc0000101       /* by the texgen matrix from the vertices' own UVs */
#define TEXTURE_MODE 0xc2000000
#define TEXTURE_FORMAT 0xc3000000
#define FOUR_BITS 4
#define CLUT_LOAD 0xc4000000
#define CLUT_MODE 0xc500ff03 /* 8888 entries, no shift, every bit of the index */
#define TEXTURE_FILTER 0xc6000101 /* linear both ways */
#define TEXTURE_CLAMP 0xc7000101
/*
 * The scene's own filter (linear, between mipmaps too) and wrap. The game sets
 * them at the frame's start, in the list's layer 1, and hardly any of the
 * scene's draws set their own, so what's drawn after us counts on them (two do
 * set the filter: docs/monsters.md, "Monster wounds"). Don't look for them in
 * the list's memory: the HUD's layers are drawn after the scene but written
 * before it, so the last filter behind us there is the HUD's, nearest.
 */
#define SCENE_FILTER 0xc6000107
#define SCENE_WRAP 0xc7000000
#define TEXTURE_FUNCTION 0xc9000000
#define REPLACE_RGBA 0x103
#define MODULATE_RGBA 0x100 /* the game's */
#define TEXTURE_FLUSH 0xcb000000
#define STENCIL_TEST 0xdc000000
#define STENCIL_OP 0xdd000000
#define DEPTH_TEST 0xde000000
#define BLEND_MODE 0xdf000000
#define BLEND_SOURCE 0xe0000000
#define BLEND_TARGET 0xe1000000
#define DEPTH_KEEP 0xe7000000
#define COLOUR_KEEP 0xe8000000
/*
 * The stencil is the framebuffer's alpha. Ours is its top bit only (the
 * tests' mask, 0x80): the other bits are kept from every write, and the top
 * one is left 0, as the game clears it each frame.
 */
#define ALPHA_KEEP 0xe9000000
#define OTHER_BITS 0x7f

#define FLOAT_POSITIONS 0x180
#define COLOURS_8888 0x1c
#define TRIANGLES 0x30000
#define ALWAYS_DEPTH 1
#define EQUAL 2
#define NEARER 5  /* the game's: passes where it's nearer or as near */
#define FARTHER 6 /* passes where what's drawn already is nearer */
#define MULTIPLY 0x0a /* the scene times the source's colour (BLEND_SOURCE 0) */
#define BY_ALPHA 0x32 /* the game's blend */
#define MULTIPLY_TWICE 0x00 /* the scene times twice the source's colour */
#define ALWAYS 0x80ff01
#define IF_SET 0x80ff02
#define SET 0x020000
#define CLEAR 0x010000
#define KEEP 0

/* Of a monster's commands, those that place and draw its mesh, which the wound's pass draws again. */
static int mesh_command(u32 c) {
  return c == 0x00 || c == 0x01 || c == 0x02 || c == 0x04 || c == CALL || c == 0x10 || c == 0x12 || c == 0x13 ||
         c == 0x1d || c == 0x9b || (c >= 0x2a && c <= 0x33) || c == 0x3a || c == 0x3b;
}
/* Whether its commands can be drawn again: no jump or list end among them. */
static int plain(const u32 *from, const u32 *to) {
  if (to <= from || (u32)(to - from) > MOST_WORDS || !rf_in_ram_words(from)) return 0;
  for (const u32 *c = from; c < to; c++) {
    const u32 command = *c >> 24;
    if (command == 0x08 || command == 0x09 || (command >= 0x0b && command <= 0x0f)) return 0;
  }
  return 1;
}

static float from_bits(u32 w) {
  union {
    u32 bits;
    float f;
  } v = {w << 8};
  return v.f;
}
static u32 bits(float value) {
  union {
    float f;
    u32 bits;
  } v = {value};
  return v.bits >> 8;
}

/* The world matrix the monster's mesh is drawn with: the last one set before its first call. */
static int world_of(const struct drawn *d, float *w) {
  const u32 *set = 0;
  for (const u32 *c = d->from; c < d->to && *c >> 24 != CALL; c++)
    if (*c >> 24 == WORLD_NUMBER >> 24) set = c;
  if (!set)
    for (const u32 *c = d->from - 1; c > d->from - LOOK_BACK && rf_in_ram_words(c); c--)
      if (*c >> 24 == WORLD_NUMBER >> 24) {
        set = c;
        break;
      }
  if (!set) return 0;
  for (u32 k = 0; k < 12; k++) {
    if (set[k + 1] >> 24 != WORLD_DATA >> 24) return 0;
    w[k] = from_bits(set[k + 1] & 0xffffff);
  }
  return 1;
}

struct vertex {
  u32 colour;
  float x, y, z;
};
#define BOX_VERTICES 36
static struct vertex boxes[PASSES][BOX_VERTICES] __attribute__((aligned(16)));
static struct vertex drop_vertices[MAX_DRAWN][MAX_DROPS][24] __attribute__((aligned(16)));
static u32 palettes[PASSES + MAX_DRAWN][SHADES] __attribute__((aligned(16)));
static u32 *put_view(u32 *out, const float *view, const void *of);

/* c, faded toward white (multiplying by nothing) as k goes to 0. */
static u32 toward_white(u32 c, float k) {
  u32 out = 0xff000000;
  for (u32 shift = 0; shift < 24; shift += 8) {
    const u32 part = c >> shift & 0xff;
    out |= (255 - (u32)((float)(255 - part) * k)) << shift;
  }
  return out;
}

/* How far open a wound is now, 0 to 1: up as it opens, down as it heals (a slain monster's doesn't). */
static float openness(const struct wound *w) {
  float level = 1.0f;
  if (w->age < GROW) level = (float)(w->age + 1) / (float)GROW;
  if (!w->slain && w->age + FADE > w->heal) level = (float)(w->heal - w->age) / (float)FADE;
  return level;
}

static u32 *at_base(u32 *out, const void *p) {
  *out++ = BASE | ((u32)p >> 8 & 0x0f0000);
  return out;
}
static u32 *prim(u32 *out, const struct vertex *v, u32 count) {
  const u32 at = (u32)v & ~UNCACHED;
  out = at_base(out, (const void *)at);
  *out++ = VADDR | (at & 0xffffff);
  *out++ = PRIM | TRIANGLES | count;
  return out;
}
/* The view as the world matrix, tagged for 60 FPS (frames60.c) as `of`'s. */
static u32 *put_view(u32 *out, const float *view, const void *of) {
  *out++ = RF_FRAME_TAG(of);
  *out++ = WORLD_NUMBER;
  for (u32 row = 0; row < 4; row++)
    for (u32 column = 0; column < 3; column++) *out++ = WORLD_DATA | bits(view[row * 4 + column]);
  return out;
}

/* A splat's two palettes, k of its paint there: its glaze's and its tint's. */
static void paint_palettes(u32 *glaze, u32 *tints, float k) {
  for (u32 s = 0; s < SHADES; s++) {
    const float thick = (float)s / (SHADES - 1) * k;
    glaze[s] = GLAZE | (u32)(GLAZE_THICK * thick) << 24;
    tints[s] = 0;
    for (u32 c = 0; c < 3; c++) tints[s] |= (u32)(128.0f + (tint[c] - 128.0f) * thick) << c * 8;
  }
}

static vec3 toward_camera;
static u32 drops_of[MAX_DRAWN];

/* --- Baking: where the wound sits in the texture the mesh there is drawn with. --- */

/*
 * Once, as a wound is first drawn: the monster's mesh is read as the GE
 * would draw it (its bones, then each called list's vertices), skinned on
 * the CPU, and a ray from outside the part, down the side the wound faces,
 * finds the first hide facing it. The wound is then kept in that texture's
 * UV space: the GE makes the wound texture's coordinates from each vertex's
 * own UV by a fixed matrix, so the wound rides the hide as its texture does,
 * whatever the bones, the camera or the frame.
 */
#define MAX_BONE_WORDS 96
#define MAX_PRIM 0x4000      /* vertices a prim, at most */
#define RAY_FROM 2.0f        /* of the capsule's radius: where the ray starts, outside the part */
#define RAYS 3               /* tried, at most */
#define RAY_PAST 3.0f        /* and how far it looks: to the capsule's far side, not on to another part */
#define REPEAT_LEAST 0.2f    /* of the texture's width: how far off the wound's own place its UV is a repeat, not that place moved */
#define UV_LEAST 1e-8f       /* a triangle's UV area under this is no guide */

static struct mesh {
  float bones[MAX_BONE_WORDS];
  float world[12];
  u32 bone_at, world_at;
  u32 texture;
  /* a called list's */
  u32 vtype, vertices, indices, base, offset;
  /* the ray, in the camera's terms, and the best hit */
  vec3 from, way;
  float best;
  u32 hit_texture;
  float uv[3][2];
  vec3 at[3];
  /* looking for the wound's place again (repeats()): its UV, how near it's the same
   * place and how far off it counts along the wound's own sides, and whether it's there */
  u32 seeking, again;
  float seek[2], near, far;
  vec3 along, across;
} mesh;

static int gpu_readable(u32 a, u32 bytes) {
  a &= 0x3fffffff; /* uncached or not */
  return (a >= 0x04000000 && a + bytes <= 0x04200000) || (a >= 0x08800000 && a + bytes <= 0x0a000000);
}

struct layout {
  u32 size, weights, weight_size, uv_at, uv_size, normal_at, normal_size, position_at, position_size, index_size;
};
static const u8 component[4] = {0, 1, 2, 4};
static u32 align_to(u32 at, u32 a) { return a ? (at + a - 1) & ~(a - 1) : at; }
/* The vertex layout a VTYPE gives (as PPSSPP's decoder lays it out); 0 if it's one we don't read. */
static int layout_of(u32 vt, struct layout *l) {
  const u32 uv = vt & 3, colour = vt >> 2 & 7, normal = vt >> 5 & 3, position = vt >> 7 & 3;
  const u32 weight = vt >> 9 & 3, index = vt >> 11 & 3;
  if (!uv || !position || (vt >> 18 & 7) || (vt >> 23 & 1) || (colour && colour < 4) || index == 3) return 0;
  u32 at = 0, most = 1;
  l->weights = weight ? (vt >> 14 & 7) + 1 : 0;
  l->weight_size = component[weight];
  if (l->weights > 8) return 0;
  at += l->weights * l->weight_size;
  if (l->weight_size > most) most = l->weight_size;
  l->uv_size = component[uv];
  at = align_to(at, l->uv_size);
  l->uv_at = at;
  at += 2 * l->uv_size;
  if (l->uv_size > most) most = l->uv_size;
  if (colour) {
    const u32 size = colour == 7 ? 4 : 2;
    at = align_to(at, size) + size;
    if (size > most) most = size;
  }
  l->normal_size = component[normal];
  if (normal) {
    at = align_to(at, l->normal_size);
    l->normal_at = at;
    at += 3 * l->normal_size;
    if (l->normal_size > most) most = l->normal_size;
  }
  l->position_size = component[position];
  at = align_to(at, l->position_size);
  l->position_at = at;
  at += 3 * l->position_size;
  if (l->position_size > most) most = l->position_size;
  l->size = align_to(at, most);
  l->index_size = index ? (index == 1 ? 1 : 2) : 0;
  return 1;
}

/* A component: unsigned (UVs, weights) or signed (normals, positions), as the GE scales it. */
static float read_unsigned(const u8 *p, u32 size) {
  if (size == 1) return (float)*p * (1.0f / 128.0f);
  if (size == 2) return (float)*(const u16 *)p * (1.0f / 32768.0f);
  return *(const float *)p;
}
static float read_signed(const u8 *p, u32 size) {
  if (size == 1) return (float)*(const s8 *)p * (1.0f / 128.0f);
  if (size == 2) return (float)*(const s16 *)p * (1.0f / 32768.0f);
  return *(const float *)p;
}
/* A 4 × 3 matrix (row vectors) on a point, and on a direction. */
static vec3 by(const float *mt, vec3 p) {
  return (vec3){p.x * mt[0] + p.y * mt[3] + p.z * mt[6] + mt[9], p.x * mt[1] + p.y * mt[4] + p.z * mt[7] + mt[10],
                p.x * mt[2] + p.y * mt[5] + p.z * mt[8] + mt[11]};
}
static vec3 by_turn(const float *mt, vec3 p) {
  return (vec3){p.x * mt[0] + p.y * mt[3] + p.z * mt[6], p.x * mt[1] + p.y * mt[4] + p.z * mt[7],
                p.x * mt[2] + p.y * mt[5] + p.z * mt[8]};
}

/* Vertex n of the prim: where it is, in the camera's terms, its UV and which way its hide faces. */
static void vertex_at(const struct layout *l, u32 n, vec3 *at, float *uv, vec3 *facing) {
  const u8 *v = (const u8 *)(mesh.vertices + n * l->size);
  const vec3 p = {read_signed(v + l->position_at, l->position_size),
                  read_signed(v + l->position_at + l->position_size, l->position_size),
                  read_signed(v + l->position_at + 2 * l->position_size, l->position_size)};
  vec3 q = {0.0f, 0.0f, 0.0f}, nq = {0.0f, 0.0f, 0.0f};
  vec3 nm = {0.0f, 0.0f, 0.0f};
  if (l->normal_size)
    nm = (vec3){read_signed(v + l->normal_at, l->normal_size), read_signed(v + l->normal_at + l->normal_size, l->normal_size),
                read_signed(v + l->normal_at + 2 * l->normal_size, l->normal_size)};
  if (l->weights) {
    for (u32 k = 0; k < l->weights; k++) {
      const float w = read_unsigned(v + k * l->weight_size, l->weight_size);
      if (w == 0.0f) continue;
      q = add(q, times(by(&mesh.bones[k * 12], p), w));
      nq = add(nq, times(by_turn(&mesh.bones[k * 12], nm), w));
    }
  } else {
    q = p;
    nq = nm;
  }
  *at = by(mesh.world, q);
  *facing = by_turn(mesh.world, nq);
  uv[0] = read_unsigned(v + l->uv_at, l->uv_size);
  uv[1] = read_unsigned(v + l->uv_at + l->uv_size, l->uv_size);
}

/*
 * Whether one triangle has the wound's UV too, on hide facing the same way, where the pattern there would
 * reach into the wound's box: the texture repeats, or this is its mirrored half. As far in as to the sides,
 * though the box is less deep: hide bends, and a copy under the box can come up into it.
 */
static void seek_triangle(const vec3 *p, const float (*uv)[2], const vec3 *n) {
  if (mesh.texture != mesh.hit_texture || mesh.again) return;
  const float du1 = uv[1][0] - uv[0][0], dv1 = uv[1][1] - uv[0][1], du2 = uv[2][0] - uv[0][0],
              dv2 = uv[2][1] - uv[0][1], area = du1 * dv2 - du2 * dv1;
  if (area > -UV_LEAST && area < UV_LEAST) return;
  const float u = mesh.seek[0] - uv[0][0], v = mesh.seek[1] - uv[0][1];
  const float a = (u * dv2 - v * du2) / area, b = (v * du1 - u * dv1) / area;
  if (a < 0.0f || b < 0.0f || a + b > 1.0f) return;
  if (dot(add(add(times(n[0], 1.0f - a - b), times(n[1], a)), times(n[2], b)), mesh.way) >= 0.0f) return;
  const vec3 off = sub(add(p[0], add(times(sub(p[1], p[0]), a), times(sub(p[2], p[0]), b))), mesh.from);
  if (dot(off, off) < mesh.near * mesh.near) return;
  const float x = dot(off, mesh.along), y = dot(off, mesh.across), z = dot(off, mesh.way), far = mesh.far;
  if (x < far && x > -far && y < far && y > -far && z < far && z > -far) mesh.again = 1;
}

/* The ray against one triangle: keeps it if it's the nearest hit on hide facing the ray. */
static void try_triangle(const vec3 *p, const float (*uv)[2], const vec3 *n) {
  const vec3 e1 = sub(p[1], p[0]), e2 = sub(p[2], p[0]), s = cross(mesh.way, e2);
  const float det = dot(e1, s);
  if (det > -1e-6f && det < 1e-6f) return;
  const float inv = 1.0f / det;
  const vec3 o = sub(mesh.from, p[0]);
  const float a = dot(o, s) * inv;
  if (a < 0.0f || a > 1.0f) return;
  const vec3 qv = cross(o, e1);
  const float b = dot(mesh.way, qv) * inv;
  if (b < 0.0f || a + b > 1.0f) return;
  const float t = dot(e2, qv) * inv;
  if (t <= 0.0f || t >= mesh.best) return;
  const vec3 facing = add(add(times(n[0], 1.0f - a - b), times(n[1], a)), times(n[2], b));
  if (dot(facing, mesh.way) >= 0.0f) return; /* the inside of the far wall */
  const float area = (uv[1][0] - uv[0][0]) * (uv[2][1] - uv[0][1]) - (uv[2][0] - uv[0][0]) * (uv[1][1] - uv[0][1]);
  if (area > -UV_LEAST && area < UV_LEAST) return;
  mesh.best = t;
  mesh.hit_texture = mesh.texture;
  for (u32 k = 0; k < 3; k++) {
    mesh.at[k] = p[k];
    mesh.uv[k][0] = uv[k][0];
    mesh.uv[k][1] = uv[k][1];
  }
}

static void prim_of(u32 word) {
  struct layout l;
  const u32 type = word >> 16 & 7, count = word & 0xffff;
  if (!layout_of(mesh.vtype, &l) || count > MAX_PRIM || type < 3 || type > 5) return;
  const u32 last = l.index_size ? 0 : count; /* vertices read */
  if (l.index_size && !gpu_readable(mesh.indices, count * l.index_size)) return;
  u32 most = last;
  if (l.index_size)
    for (u32 k = 0; k < count; k++) {
      const u32 i = l.index_size == 1 ? ((const u8 *)mesh.indices)[k] : ((const u16 *)mesh.indices)[k];
      if (i + 1 > most) most = i + 1;
    }
  if (!gpu_readable(mesh.vertices, most * l.size)) return;
  vec3 p[3], n[3];
  float uv[3][2];
  for (u32 k = 0; k < count; k++) {
    const u32 i = !l.index_size ? k : l.index_size == 1 ? ((const u8 *)mesh.indices)[k] : ((const u16 *)mesh.indices)[k];
    /* The triangle's corners: a strip keeps the last two, a fan its first, a list starts again every three. */
    u32 slot;
    if (type == 3) slot = k % 3;
    else if (type == 4) slot = k < 3 ? k : 2;
    else slot = k < 3 ? k : 2;
    if (type == 4 && k >= 3) {
      p[0] = p[1], n[0] = n[1], uv[0][0] = uv[1][0], uv[0][1] = uv[1][1];
      p[1] = p[2], n[1] = n[2], uv[1][0] = uv[2][0], uv[1][1] = uv[2][1];
    } else if (type == 5 && k >= 3) {
      p[1] = p[2], n[1] = n[2], uv[1][0] = uv[2][0], uv[1][1] = uv[2][1];
    }
    vertex_at(&l, i, &p[slot], uv[slot], &n[slot]);
    if ((type == 3 && slot == 2) || (type != 3 && k >= 2)) {
      if (mesh.seeking) seek_triangle(p, (const float (*)[2])uv, n);
      else try_triangle(p, (const float (*)[2])uv, n);
    }
  }
  if (l.index_size) mesh.indices += count * l.index_size;
  else mesh.vertices += count * l.size;
}

/* A called list: its vertices and prims. */
static void called(u32 at) {
  mesh.base = mesh.offset = 0;
  for (u32 k = 0; k < 0x400 && gpu_readable(at, 4); k++, at += 4) {
    const u32 w = *(const u32 *)at, c = w >> 24;
    if (c == 0x0b || c == 0x0c || c == 0x0f || c == 0x08 || c == 0x09 || c == 0x0a) return;
    if (c == 0x14) mesh.offset = at;
    else if (c == 0x13) mesh.offset = (w & 0xffffff) << 8;
    else if (c == 0x10) mesh.base = (w & 0x0f0000) << 8;
    else if (c == 0x12) mesh.vtype = w & 0xffffff;
    else if (c == 0x01) mesh.vertices = (mesh.base | (w & 0xffffff)) + mesh.offset;
    else if (c == 0x02) mesh.indices = (mesh.base | (w & 0xffffff)) + mesh.offset;
    else if (c == 0x04) prim_of(w);
  }
}

/* The texture a texture-address pair of commands sets. */
static u32 texture_from(u32 texture, u32 w) {
  if (w >> 24 == 0xa0) return (texture & 0xff000000) | (w & 0xffffff);
  if (w >> 24 == 0xa8) return (texture & 0xffffff) | (w >> 16 & 0xff) << 24;
  return texture;
}

/* Reads d's mesh through, each triangle to try_triangle, or seek_triangle. */
static void read_mesh(const struct drawn *d) {
  mesh.bone_at = mesh.world_at = 0;
  mesh.texture = 0;
  mesh.base = mesh.offset = 0;
  u32 base = 0, offset = 0;
  for (const u32 *c = d->from; c < d->to; c++) {
    const u32 v = *c, command = v >> 24;
    if (command == 0x2a) mesh.bone_at = v & 0x7f;
    else if (command == 0x2b) {
      if (mesh.bone_at < MAX_BONE_WORDS) mesh.bones[mesh.bone_at++] = from_bits(v & 0xffffff);
    } else if (command == 0x3a) mesh.world_at = 0;
    else if (command == 0x3b) {
      if (mesh.world_at < 12) mesh.world[mesh.world_at++] = from_bits(v & 0xffffff);
    } else if (command == 0x10) base = (v & 0x0f0000) << 8;
    else if (command == 0x13) offset = (v & 0xffffff) << 8;
    else if (command == 0xa0 || command == 0xa8) mesh.texture = texture_from(mesh.texture, v);
    else if (command == CALL) called((base | (v & 0xffffff)) + offset);
  }
}

/* Bakes w: 1 if the ray found its hide. `from`, `way` and the frame are in the camera's terms. */
static int bake(struct wound *w, const struct drawn *d, vec3 from, vec3 way, float reach, vec3 along, vec3 across,
                float width) {
  mesh.from = from;
  mesh.way = way;
  mesh.best = reach;
  mesh.hit_texture = 0;
  mesh.seeking = 0;
  read_mesh(d);
  if (!(mesh.best < reach)) return 0;
  /* The hit triangle's way across the hide for each of u and v, then the wound's coordinates from them. */
  const float (*uv)[2] = (const float (*)[2])mesh.uv;
  const float du1 = uv[1][0] - uv[0][0], dv1 = uv[1][1] - uv[0][1], du2 = uv[2][0] - uv[0][0],
              dv2 = uv[2][1] - uv[0][1];
  const float inv = 1.0f / (du1 * dv2 - du2 * dv1);
  const vec3 e1 = sub(mesh.at[1], mesh.at[0]), e2 = sub(mesh.at[2], mesh.at[0]);
  const vec3 by_u = times(sub(times(e1, dv2), times(e2, dv1)), inv);
  const vec3 by_v = times(sub(times(e2, du1), times(e1, du2)), inv);
  const vec3 hit = add(from, times(way, mesh.best));
  /* The hit's own UV, from where it lies on the triangle. */
  const vec3 rel = sub(hit, mesh.at[0]);
  const float e11 = dot(e1, e1), e12 = dot(e1, e2), e22 = dot(e2, e2), r1 = dot(rel, e1), r2 = dot(rel, e2);
  const float den = e11 * e22 - e12 * e12;
  if (den <= 0.0f) return 0;
  const float a = (e22 * r1 - e12 * r2) / den, b = (e11 * r2 - e12 * r1) / den;
  const float hu = uv[0][0] + du1 * a + du2 * b, hv = uv[0][1] + dv1 * a + dv2 * b;
  w->uv[0] = dot(by_u, along) / width;
  w->uv[1] = dot(by_v, along) / width;
  w->uv[2] = 0.5f - w->uv[0] * hu - w->uv[1] * hv;
  w->uv[3] = dot(by_u, across) / width;
  w->uv[4] = dot(by_v, across) / width;
  w->uv[5] = 0.5f - w->uv[3] * hu - w->uv[4] * hv;
  w->texture = mesh.hit_texture;
  mesh.from = hit;
  return 1;
}

/*
 * Whether the hide's texture repeats round a wound at `spot` (Blangonga's tail: every tuft of its fur is
 * the same patch) or is mirrored beside it, so that it would show there too: another place with its UV,
 * from which its pattern would reach into its box, `side` each way. In the camera's terms.
 */
static int repeats(const struct wound *w, const struct drawn *d, vec3 spot, vec3 way, vec3 along, vec3 across,
                   float width, float side) {
  const float *m = w->uv, det = m[0] * m[4] - m[1] * m[3];
  if (det == 0.0f) return 0;
  /* The UV at the middle of its texture. */
  mesh.seek[0] = (m[4] * (0.5f - m[2]) - m[1] * (0.5f - m[5])) / det;
  mesh.seek[1] = (m[0] * (0.5f - m[5]) - m[3] * (0.5f - m[2])) / det;
  mesh.from = spot;
  mesh.way = way;
  mesh.hit_texture = w->texture;
  mesh.along = along;
  mesh.across = across;
  mesh.near = REPEAT_LEAST * width;
  mesh.far = side + 0.5f * width; /* the box, and half the pattern */
  mesh.seeking = 1;
  mesh.again = 0;
  read_mesh(d);
  return (int)mesh.again;
}

/* A point, and a direction, in the camera's terms. */
static vec3 to_camera(const float *view, vec3 p) {
  return (vec3){p.x * view[0] + p.y * view[4] + p.z * view[8] + view[12],
                p.x * view[1] + p.y * view[5] + p.z * view[9] + view[13],
                p.x * view[2] + p.y * view[6] + p.z * view[10] + view[14]};
}
/* A point in the camera's terms, back in the world's: the view's rows are at right angles. */
static vec3 from_camera(const float *view, vec3 q) {
  const vec3 d = sub(q, (vec3){view[12], view[13], view[14]});
  return (vec3){d.x * view[0] + d.y * view[1] + d.z * view[2], d.x * view[4] + d.y * view[5] + d.z * view[6],
                d.x * view[8] + d.y * view[9] + d.z * view[10]};
}
/* A world point in a joint's own terms. */
static vec3 joint_point_back(const float *mt, vec3 p) {
  const vec3 d = sub(p, (vec3){mt[12], mt[13], mt[14]});
  vec3 out = {0.0f, 0.0f, 0.0f};
  float *o = &out.x;
  for (u32 k = 0; k < 3; k++) {
    const vec3 row = {mt[k * 4], mt[k * 4 + 1], mt[k * 4 + 2]};
    o[k] = dot(d, row) / dot(row, row);
  }
  return out;
}
static vec3 turn_to_camera(const float *view, vec3 d) {
  return (vec3){d.x * view[0] + d.y * view[4] + d.z * view[8], d.x * view[1] + d.y * view[5] + d.z * view[9],
                d.x * view[2] + d.y * view[6] + d.z * view[10]};
}

/* Whether a monster's blood is blue: a carapaceon's, the species the game gives its own colour row. */
static int bleeds_blue(const u8 *m) {
  const u32 em = m[UNIT_TYPE];
  return (u32)rf_wounds_blue == 2 && (em == 48 || em == 86 || em == 67 || em == 87 || em == 66 || em == 73 || em == 55);
}

/* How wide a splat on the part at part_at is. */
static float splat_width(void) {
  const float scale = part_at.scale, most = SPLAT_MOST * (scale < 1.0f ? scale : 1.0f);
  const float fits = SPLAT_PART * part_at.radius, least = SPLAT_LEAST * scale;
  const float width = fits < most ? fits : most;
  return width > least ? width : least;
}

/* A monster's wound's pass, or its splat's (k from MAX_DRAWN on), after the scene's solid things. `coats`: times its mesh is drawn. */
static u32 *wound_pass(u32 *out, u32 k, const float *view, u32 coats) {
  struct drawn *d = &drawn[k % MAX_DRAWN];
  struct wound *w = d->marks[k / MAX_DRAWN];
  const u32 painted = w->shell == PAINT;
  const u8 *m = d->monster;
  const u32 flashing = w->flash && w->flash_part != NONE;
  const u32 part = flashing ? w->flash_part : w->part;
  const int blue = bleeds_blue(m);
  const u32 *shades = blue ? crab_colour : shade_colour;
  const u32 blood = blue ? CRAB_BLOOD : BLOOD;
  if (!painted) drops_of[k] = 0;
  if (!plain(d->from, d->to) || !place(m, part)) return out;
  float world[12];
  if (!world_of(d, world)) return out;

  /* Its frame: along the capsule, out the side the wound faces, turned a little by its seed. */
  const float *mt = part_at.mt;
  const vec3 a = on_joint(mt, part_at.a), b = on_joint(mt, part_at.b), middle = times(add(a, b), 0.5f);
  vec3 along = sub(b, a);
  along = dot(along, along) > 1.0f ? unit(along) : unit(turn(mt, (vec3){1.0f, 0.0f, 0.0f}));
  if (!w->aimed) {
    w->facing = turn_back(mt, toward_camera);
    w->aimed = 1;
  }
  vec3 out_way = turn(mt, w->facing);
  out_way = sub(out_way, times(along, dot(out_way, along)));
  if (dot(out_way, out_way) < 1e-6f) out_way = sub(toward_camera, times(along, dot(toward_camera, along)));
  out_way = unit(out_way);
  vec3 across = cross(out_way, along);
  {
    const float x = ((float)(w->seed >> 8 & 0xff) / 255.0f * 2.0f - 1.0f) * TURN_MOST, x2 = x * x;
    const float c = 1.0f - x2 * 0.5f, s = x * (1.0f - x2 / 6.0f);
    const vec3 u = add(times(along, c), times(across, s)), v = sub(times(across, c), times(along, s));
    along = w->seed & 1 ? times(u, -1.0f) : u; /* mirrored by its seed, too */
    across = v;
  }
  const float r = part_at.radius, width = painted ? splat_width() : DECAL_LEAST * part_at.scale;
  const float side = (painted ? SPLAT_SIDE : BOX_SIDE) * width; /* half its box's */
  if (w->baked == FOUND) {
    const vec3 way = turn_to_camera(view, times(out_way, -1.0f));
    w->baked = repeats(w, d, to_camera(view, on_joint(mt, w->spot)), way, turn_to_camera(view, along),
                       turn_to_camera(view, across), width, side) ? 2 : 1;
  }
  if (!w->baked) {
    const vec3 way = turn_to_camera(view, times(out_way, -1.0f));
    /* From over its middle, then toward an end where that misses the hide; one a frame, as each reads the mesh. */
    static const float over[RAYS] = {0.0f, 0.35f, -0.35f};
    const vec3 from = add(add(middle, times(sub(b, a), over[w->tried])), times(out_way, RAY_FROM * r));
    if (bake(w, d, to_camera(view, from), way, RAY_PAST * r, turn_to_camera(view, along), turn_to_camera(view, across), width)) {
      w->baked = FOUND;
      w->spot = joint_point_back(mt, from_camera(view, mesh.from));
    } else if (++w->tried == RAYS) w->baked = 2;
  }
  const int baked = w->baked == 1;
  /* Its hide was found, baked or not: it's over that spot, which can be toward an end. */
  const int found = w->baked && w->tried < RAYS;
  vec3 centre = middle;
  float hide_out = 0.0f; /* how far out of its middle that is */
  if (found) {
    const vec3 off = sub(on_joint(mt, w->spot), middle);
    hide_out = dot(off, out_way);
    centre = add(middle, sub(off, times(out_way, hide_out)));
  }

  /* The projector, on the world: u and v from 0 to 1 across the texture. */
  vec3 gu = times(along, 1.0f / width), gv = times(across, 1.0f / width);
  float ku = 0.5f - dot(centre, gu), kv = 0.5f - dot(centre, gv);
  /* On the camera's points (the GE's view is the identity, so the world matrix takes the model there). */
  const vec3 t = {view[12], view[13], view[14]};
  const vec3 qu = {gu.x * view[0] + gu.y * view[4] + gu.z * view[8], gu.x * view[1] + gu.y * view[5] + gu.z * view[9],
                   gu.x * view[2] + gu.y * view[6] + gu.z * view[10]};
  const vec3 qv = {gv.x * view[0] + gv.y * view[4] + gv.z * view[8], gv.x * view[1] + gv.y * view[5] + gv.z * view[9],
                   gv.x * view[2] + gv.y * view[6] + gv.z * view[10]};
  ku -= dot(t, qu);
  kv -= dot(t, qv);
  /* And on the model's, through its world matrix. */
  const vec3 r0 = {world[0], world[1], world[2]}, r1 = {world[3], world[4], world[5]},
             r2 = {world[6], world[7], world[8]}, wt = {world[9], world[10], world[11]};
  const float by_position[12] = {dot(r0, qu), dot(r0, qv), 0.0f, dot(r1, qu), dot(r1, qv), 0.0f,
                                 dot(r2, qu), dot(r2, qv), 0.0f, ku + dot(wt, qu), kv + dot(wt, qv), 1.0f};
  const float by_uv[12] = {w->uv[0], w->uv[3], 0.0f, w->uv[1], w->uv[4], 0.0f, 0.0f, 0.0f, 0.0f, w->uv[2], w->uv[5], 1.0f};
  const float *texgen = baked ? by_uv : by_position;

  /* The box: far faces mark the stencil behind them, near faces unmark what's in front of them. */
  static const u8 face[6][4] = {{0, 1, 3, 2}, {4, 5, 7, 6}, {0, 1, 5, 4}, {2, 3, 7, 6}, {0, 2, 6, 4}, {1, 3, 7, 5}};
  static const u8 tri[6] = {0, 1, 2, 0, 2, 3};
  float inside = -BOX_IN * r;
  if (found) {
    if (painted) inside = hide_out - SPLAT_DEEP * width;
    else if (hide_out < 0.0f) inside += hide_out; /* past the middle: no deeper under it than that */
  }
  vec3 corner[8];
  for (u32 c = 0; c < 8; c++)
    corner[c] = add(add(add(centre, times(along, c & 1 ? side : -side)), times(across, c & 2 ? side : -side)),
                    times(out_way, c & 4 ? BOX_OUT * r : inside));
  const vec3 normal[6] = {times(out_way, -1.0f), out_way, times(across, -1.0f), across, times(along, -1.0f), along};
  struct vertex *box = (struct vertex *)((u32)boxes[k] | UNCACHED);
  u32 far = 0, near = BOX_VERTICES;
  for (u32 f = 0; f < 6; f++) {
    const int away = dot(normal[f], toward_camera) < 0.0f;
    for (u32 j = 0; j < 6; j++) {
      const vec3 p = corner[face[f][tri[j]]];
      struct vertex *v = away ? &box[far++] : &box[--near];
      v->colour = 0;
      v->x = p.x;
      v->y = p.y;
      v->z = p.z;
    }
  }

  /*
   * The palette: the shades, faded toward white as it opens and heals; a burst bleeds hard, then
   * closes, or settles back to the wound a slain monster keeps.
   */
  const float open = w->part == part ? openness(w) * 0.9f : 0.0f;
  const float bleed = flashing ? (float)w->flash / (float)FLASH : 0.0f;
  const float deep = bleed > open ? bleed : open;
  u32 *palette = (u32 *)((u32)palettes[k] | UNCACHED);
  if (painted) paint_palettes(palette, (u32 *)((u32)palettes[k + MAX_DRAWN] | UNCACHED), (float)(w->age * w->heal) / (SPLAT_GROW * 256.0f));
  else
    for (u32 s = 0; s < SHADES; s++) palette[s] = toward_white(shades[s < 4 ? s : 0], deep);

  *out++ = OFFSET; /* our addresses are whole: the game's lists may leave one set */
  *out++ = VTYPE | FLOAT_POSITIONS | COLOURS_8888;
  *out++ = TEXTURE;
  *out++ = LIGHTING;
  *out++ = ALPHA_TEST;
  *out++ = BLEND;
  *out++ = CULL;
  *out++ = FOG;
  out = put_view(out, view, w);
  *out++ = DEPTH_KEEP | 1;
  *out++ = COLOUR_KEEP | 0xffffff;
  *out++ = ALPHA_KEEP | OTHER_BITS;
  *out++ = STENCIL | 1;
  *out++ = DEPTH_TEST | FARTHER;
  *out++ = STENCIL_TEST | ALWAYS;
  *out++ = STENCIL_OP | SET;
  out = prim(out, box, far);
  *out++ = STENCIL_OP | CLEAR;
  out = prim(out, box + far, BOX_VERTICES - far);
  *out++ = COLOUR_KEEP;
  *out++ = STENCIL_TEST | IF_SET;
  *out++ = STENCIL_OP | KEEP;

  /* The texture, projected onto the mesh, multiplying the hide (paint: a glaze first) where the mesh is what's there. */
  const u32 texture = (u32)textures[w->shell];
  *out++ = TEXTURE | 1;
  *out++ = CLUT_MODE;
  *out++ = TEXTURE_FORMAT | FOUR_BITS;
  *out++ = TEXTURE_MODE;
  *out++ = TEXTURE_AT | (texture & 0xffffff);
  *out++ = TEXTURE_WIDTH | (texture >> 24) << 16 | TEXELS;
  *out++ = TEXTURE_SIZE;
  *out++ = TEXTURE_FILTER;
  *out++ = TEXTURE_CLAMP;
  *out++ = TEXTURE_FUNCTION | REPLACE_RGBA;
  *out++ = TEXTURE_FLUSH;
  *out++ = baked ? TEXTURE_FROM_UV : TEXTURE_FROM_POSITION;
  *out++ = TEXGEN_NUMBER;
  for (u32 j = 0; j < 12; j++) *out++ = TEXGEN_DATA | bits(texgen[j]);
  *out++ = BLEND | 1;
  /* A wound's once; a splat's glaze, then its tint. */
  for (u32 tinting = 0; tinting < coats; tinting++) {
    const u32 clut = (u32)palettes[k + tinting * MAX_DRAWN];
    *out++ = CLUT_AT | (clut & 0xffffff);
    *out++ = CLUT_HIGH | (clut >> 24) << 16;
    *out++ = CLUT_LOAD | SHADES * 4 / 32;
    *out++ = BLEND_MODE | (!painted ? MULTIPLY : tinting ? MULTIPLY_TWICE : BY_ALPHA);
    *out++ = BLEND_SOURCE;
    *out++ = BLEND_TARGET;
    *out++ = DEPTH_TEST | EQUAL;
    *out++ = RF_FRAME_TAG((const u8 *)w + 4 + tinting * 8);
    *out++ = WORLD_NUMBER;
    for (u32 j = 0; j < 12; j++) *out++ = WORLD_DATA | bits(world[j]);
    /* Baked, only what's drawn with the texture of the hide it's on: its UVs mean nothing on another's. */
    u32 texture_now = 0;
    for (const u32 *c = d->from; c < d->to; c++) {
      if (*c == DIRE_BEGIN) /* a scar's patch is over hide that's drawn already */
        while (c < d->to && *c != DIRE_END) c++;
      if (c == d->to) break;
      const u32 command = *c >> 24;
      texture_now = texture_from(texture_now, *c);
      if (baked && (command == CALL || command == 0x04) && texture_now != w->texture) continue;
      if (mesh_command(command)) *out++ = *c;
    }
  }
  *out++ = TEXTURE_MAP;
  *out++ = TEXTURE;
  *out++ = BLEND;

  /* Take the marks off again: the far faces cover the box's whole footprint. */
  *out++ = OFFSET; /* the monster's commands set their own */
  *out++ = VTYPE | FLOAT_POSITIONS | COLOURS_8888;
  out = put_view(out, view, (const u8 *)w + 8);
  *out++ = COLOUR_KEEP | 0xffffff;
  *out++ = DEPTH_TEST | ALWAYS_DEPTH;
  *out++ = STENCIL_TEST | ALWAYS;
  *out++ = STENCIL_OP | CLEAR;
  *out++ = CULL;
  out = prim(out, box, far);
  *out++ = COLOUR_KEEP;
  *out++ = ALPHA_KEEP;
  *out++ = STENCIL;
  if (painted) return out;

  /* Blood: drops from the hide where the wound is, while it faces the camera. */
  const vec3 hide = found ? on_joint(mt, w->spot) : add(middle, times(out_way, r));
  if (dot(out_way, toward_camera) > 0.2f) {
    const vec3 right = {view[0], view[4], view[8]}, up = {view[1], view[5], view[9]};
    static const float around[8][2] = {{1.0f, 0.0f},   {0.707f, 0.707f},   {0.0f, 1.0f},  {-0.707f, 0.707f},
                                       {-1.0f, 0.0f},  {-0.707f, -0.707f}, {0.0f, -1.0f}, {0.707f, -0.707f}};
    const u32 many = flashing ? MAX_DROPS : 2;
    for (u32 j = 0; j < many; j++) {
      float fall = flashing ? 1.0f - (float)w->flash / (float)FLASH + 0.25f * (float)j
                            : (float)((ticks + j * (DRIP_FRAMES / 2)) % DRIP_FRAMES) / (float)DRIP_FRAMES;
      fall -= (float)(s32)fall;
      const float alpha = (fall < 0.75f ? 1.0f : (1.0f - fall) * 4.0f) * deep;
      const vec3 c = add(add(hide, times(along, ((float)j - 0.5f) * 0.25f * width * 0.5f)),
                         add((vec3){0.0f, -fall * fall * DRIP_FALL * r, 0.0f}, times(toward_camera, r * 0.1f)));
      const float size = r * DRIP_SIZE;
      const u32 inner = (u32)(235.0f * alpha) << 24 | blood;
      struct vertex *v = (struct vertex *)((u32)drop_vertices[k][drops_of[k]] | UNCACHED);
      for (u32 s = 0; s < 8; s++) {
        const float *p = around[s], *q = around[(s + 1) & 7];
        *v++ = (struct vertex){inner, c.x, c.y, c.z};
        const vec3 e = add(c, add(times(right, p[0] * size), times(up, p[1] * size)));
        const vec3 f = add(c, add(times(right, q[0] * size), times(up, q[1] * size)));
        *v++ = (struct vertex){blood, e.x, e.y, e.z};
        *v++ = (struct vertex){blood, f.x, f.y, f.z};
      }
      drops_of[k]++;
    }
  }
  if (drops_of[k]) {
    *out++ = DEPTH_TEST | NEARER;
    *out++ = BLEND | 1;
    *out++ = BLEND_MODE | BY_ALPHA;
    *out++ = BLEND_SOURCE | 0xffffff;
    *out++ = BLEND_TARGET | 0xffffff;
    for (u32 j = 0; j < drops_of[k]; j++) out = prim(out, drop_vertices[k][j], 24);
  }
  return out;
}

/* Our object's draw, called by the game with the object in $a0, which it takes none of. */
static void draw_wounds(void) {
  if (!stopped) ticks++;
  const u8 *renderer = *rf_wounds_camera;
  if (!rf_in_ram_words(renderer)) {
    unwrap();
    return;
  }
  const float *view = (const float *)(renderer + CAMERA_VIEW);
  toward_camera = (vec3){view[2], view[6], view[10]};
  u32 *out = *rf_wounds_list;
  const u32 *begun = out;
  for (u32 k = 0; k < PASSES; k++) {
    const struct drawn *d = &drawn[k % MAX_DRAWN];
    if (!d->monster || !d->marks[k / MAX_DRAWN] || !d->from || d->to <= d->from) continue;
    /* A splat with no room for both its coats has its glaze alone. */
    u32 coats = k < MAX_DRAWN ? 1 : 2;
    while (coats && (u32)(out - begun) + (u32)(d->to - d->from) * coats + PASS_WORDS > ROOM_WORDS) coats--;
    if (coats) out = wound_pass(out, k, view, coats);
  }
  unwrap();
  if (out == begun) return;
  /* As the game usually has what we set; culling is off here, and what follows counts on it. */
  *out++ = SCENE_FILTER; /* the decal's texture was clamped */
  *out++ = SCENE_WRAP;
  *out++ = TEXTURE_FUNCTION | MODULATE_RGBA;
  *out++ = LIGHTING | 1;
  *out++ = TEXTURE | 1;
  *out++ = ALPHA_TEST | 1;
  *out++ = FOG | 1;
  *out++ = BLEND;
  *out++ = BLEND_MODE | BY_ALPHA;
  *out++ = BLEND_SOURCE | 0xffffff;
  *out++ = BLEND_TARGET | 0xffffff;
  *out++ = DEPTH_TEST | NEARER;
  *out++ = DEPTH_KEEP;
  *rf_wounds_list = out;
}

#define SOLID 5
#define BUCKETS 32
#define MAX_OBJECTS 256

static const void *const vtable[DRAW + 1] = {0, 0, 0, (const void *)draw_wounds};
static struct node node = {vtable, 0, 0, 0.0f};

/*
 * A monster's splat this frame, if it has one: as primer.c has its mark, coming up and going. A new
 * one is for a monster `here`, in the hunter's area, and takes one elsewhere's place if it must.
 */
static struct wound *splat_of(u8 *m, int here) {
  u32 part, seed;
  const float *from;
  if (!rf_primer_mark) return 0;
  const int marked = rf_primer_mark(m, &part, &seed, &from);
  struct wound *w = 0;
  for (u32 k = 0; k < MAX_DRAWN; k++)
    if (splats[k].monster == m) w = &splats[k];
  for (u32 k = 0; k < MAX_DRAWN && !w && marked && here; k++)
    if (!splats[k].monster) w = &splats[k];
  for (u32 k = 0; k < MAX_DRAWN && !w && marked && here; k++)
    if (*(const u16 *)(splats[k].monster + UNIT_AREA) != area) w = &splats[k];
  if (!w) return 0;
  if (marked && (w->monster != m || w->seed != seed)) {
    w->monster = m;
    w->part = (u8)part;
    w->shell = PAINT;
    w->seed = seed;
    w->age = w->baked = w->tried = 0;
    /* Painted a while ago (it wasn't here, or had no place): on the camera's side. */
    w->from_set = from ? (u8)(1 << part) : 0;
    if (from) w->from[part] = (vec3){from[0], from[1] + HUNTER_CHEST, from[2]};
    aim(w, m, part);
  }
  if (marked) w->heal = (u16)marked;
  if (!stopped) {
    if (marked && w->age < SPLAT_GROW) w->age++;
    if (!marked && w->age) w->age--; /* it can be 0: made while the game was stopped */
    if (!w->age) w->monster = 0;
  }
  return w->monster && w->age ? w : 0;
}

/*
 * The scene's draw: wraps the wounded monsters' draws for the frame and puts
 * our object last among the solid things, while a quest is on.
 */
static void scene(u8 *arg) {
  const struct rf_menu *c = (const struct rf_menu *)arg;
  if (c->game != rf_wounds_draw) return;
  unwrap();
  u8 *manager = *rf_monsters;
  if (!rf_game_task_loaded()) {
    forget();
    if (rf_dire_frame) rf_dire_frame(0, 0);
    return;
  }
  if (!rf_in_ram_words(manager)) return;
  if (rf_dire_frame) rf_dire_frame(1, area);
  /* One whose monster is gone is free again. */
  for (u32 j = 0; j < MAX_DRAWN; j++) {
    u32 k = 0;
    while (k < MANAGER_SLOTS && *(u8 **)(manager + MANAGER_MONSTERS + k * 4) != splats[j].monster) k++;
    if (k == MANAGER_SLOTS) splats[j].monster = 0;
  }
  struct node **buckets = *(struct node ***)(c->args[0] + SCENE_BUCKETS + SOLID * 4);
  if (!rf_in_ram_words(buckets)) return;
  struct wound *painted[MANAGER_SLOTS]; /* each monster's splat, all of them kept up to date */
  for (u32 k = 0; k < MANAGER_SLOTS; k++) {
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + k * 4);
    painted[k] = rf_in_ram_words(m) ? splat_of(m, *(const u16 *)(m + UNIT_AREA) == area) : 0;
  }
  /* The wounded first, then those with only a splat, then the Dire with neither; the game draws none in another area. */
  u32 used = 0;
  for (u32 j = 0; j < 3 * MANAGER_SLOTS && used < MAX_WRAPPED; j++) {
    const u32 k = j % MANAGER_SLOTS;
    struct wound *w = &wounds[k], *splat = painted[k];
    u8 *m = *(u8 **)(manager + MANAGER_MONSTERS + k * 4);
    if (!rf_in_ram_words(m) || *(const u16 *)(m + UNIT_AREA) != area) continue;
    if (w->monster != m || (w->part == NONE && !(w->flash && w->flash_part != NONE))) w = 0;
    const int dire = rf_dire_scarred && rf_dire_scarred(k, m);
    if (j < 2 * MANAGER_SLOTS) {
      if (used == MAX_DRAWN || (j < MANAGER_SLOTS ? !w : w || !splat)) continue;
    } else {
      if (!dire || *(const void *const **)m == drawn[0].copy || *(const void *const **)m == drawn[1].copy) continue;
      w = splat = 0;
    }
    const void *const *table = *(const void *const **)m;
    if (!rf_in_ram_words(table)) continue;
    struct drawn *d = &drawn[used];
    for (u32 j = 0; j < TABLE_WORDS; j++) d->copy[j] = table[j];
    d->copy[DRAW] = recorders[used];
    d->table = table;
    d->monster = m;
    d->marks[0] = w;
    d->marks[1] = splat;
    d->dire = (u32)dire;
    d->from = d->to = 0;
    *(const void *const **)m = d->copy;
    used++;
  }
  if (!used) return;
  struct node **tail = &buckets[BUCKETS - 1];
  for (u32 k = 0; *tail; k++) {
    if (k >= MAX_OBJECTS || *tail == &node) return;
    tail = &(*tail)->next;
  }
  node.next = 0;
  *tail = &node;
}

void rf_wounds_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  stopped = 0;
  forget();
  make_rakes((u8 *)((u32)textures[RAKED] | UNCACHED));
  make_crack((u8 *)((u32)textures[CRACK] | UNCACHED));
  if (rf_primer_mark) make_splat((u8 *)((u32)textures[PAINT] | UNCACHED));
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_HIT, hit);
  rf_on(RF_HOOK_MENU, scene);
}
