/*
 * Damage numbers (the hud.damageNumbers option). See ../docs/code-loader.md
 * and src/patches/damage.ts, which finds the game's addresses below on each
 * disc. Each of the hunter's hits on a monster (their barrel bombs' blasts
 * too) pops a number at the part it struck, in the game's font, bold over a black drop shadow: it flashes in
 * big, settles to its size, rises and shrinks away; a weak point's shakes
 * as it lands. It's the HP the hit takes (the monster's defense multiplier
 * applied). White, orange on a weak point; split, the element's share is a
 * second, smaller number in its element's colour. A critical hit slams
 * in: bigger, with a "!", strobing red and yellow as it squashes and
 * bounces, hopping up with sparks bursting from it, and stays a little
 * longer (a big one has "!!" and a little more of it all); a negative one
 * sinks away in grey. With status numbers on (hud.statusNumbers), the
 * poison, paralysis, sleep and KO the hit builds follow it, as "+" and the
 * amount in the status's colour, as an element number does. It only reads
 * game state (it runs the game's status buildup on the monster's counters
 * to see what it adds, and puts them back, and works KO out as the game
 * does). With Comrade numbers on (hud.comradeNumbers), the hunter's Felyne
 * Comrade's hits show too, smaller and in green, with no weak point or
 * critical (a Comrade has no affinity or sharpness to tell). The mode, status numbers and Comrade numbers can be changed in game,
 * in Whetstone's START menu entry (menu.c), and are kept in Whetstone's save
 * data; until then they're the disc's.
 */
#include "rf.h"
#include "rf-util.h"
#include "soft-float.h"

/* Found per disc (src/patches/damage.ts). */
extern const u8 rf_project[];        /* project(camera, out vec4, in vec3): screen x, y, z, w */
extern const u8 rf_joint_pos[];      /* joint_pos(entity, out vec3, joint) */
extern const u8 rf_status_buildup[]; /* buildup(monster, attack), attacker in $s4: the call hook 7 takes */
extern const u8 rf_kitchen_skill[];  /* kitchen_skill(hunter, skill): 1 if the meal gave it; 1 if not found */
/* Constants, not addresses: the disc's default MODE_* + 1 (an extern's address is never 0), and
 * whether status numbers show, off 1 or on 2. */
extern const u8 rf_damage_mode[];
extern const u8 rf_damage_status[];
extern const u8 rf_damage_comrade[];

#define MODE_OFF 0
#define MODE_TOTAL 1
#define MODE_SPLIT 2
#define MODES 3

/* The mode: the one chosen in game (kept in Whetstone's save data), else the disc's. */
static u32 mode(void) {
  const struct rf_save_data *d = rf_save_data();
  u32 chosen = d ? d->damage_numbers : 0;
  return chosen && chosen <= MODES ? chosen - 1 : (u32)rf_damage_mode - 1;
}

/* Whether status numbers show: as chosen in game, else the disc's. */
static u32 status_on(void) {
  const struct rf_save_data *d = rf_save_data();
  u32 chosen = d ? d->damage_status : 0;
  return (chosen && chosen <= 2 ? chosen : (u32)rf_damage_status) == 2;
}

/* Whether the Comrade's hits show: as chosen in game, else the disc's. */
static u32 comrade_on(void) {
  const struct rf_save_data *d = rf_save_data();
  u32 chosen = d ? d->damage_comrade : 0;
  return (chosen && chosen <= 2 ? chosen : (u32)rf_damage_comrade) == 2;
}

/* Monsters. */
/* The attack record: element flags, and the hit's quality. */
#define ATTACK_ELEMENT 0x28 /* u16 */
#define E_FIRE 0x10
#define E_WATER 0x20
#define E_THUNDER 0x40
#define E_ICE 0x80
#define E_DRAGON 0x100
/* The HUD object (the hooks' argument) and the printer. */

#define SCREEN_W 480
#define SCREEN_H 272

/* Colours (packages/randomfu/src/hints/style.ts). */
enum { WHITE, ORANGE, FIRE, WATER, ICE, THUNDER, DRAGON, BLACK, FLASH, RED, GREY, LAVENDER, AMBER,
       LIGHT_BLUE, PEACH, GREEN };
static const u8 codes[] = {0, 11, 19, 17, 4, 18, 16, 1, 18, 19, 9, 23, 24, 22, 6, 20};

/*
 * Statuses. The status buildup adds the attack's value to a counter for each
 * status flag it has (+0x28: 1 sleep, 2 poison, 4 paralysis, 8 tranquilizer),
 * which the monster's update takes in, as it does its part damage. KO isn't
 * one of them: the hit function adds it to its own counter after the
 * buildup (ko_built). A status whose threshold is below 1 is one the
 * monster is immune to, as the update skips it.
 *
 * The monster's update (EU game_task 0x09AC84A8) takes the counters into
 * their meters only while its status pause (+0x4C0, s8 frames: 30 as it
 * falls asleep) has run out, and sleep, paralysis and KO only while the
 * monster isn't already in them (+0x522: 2 asleep, 8 paralysed, 0x10 KO'd):
 * what a hit builds then is thrown away, so it isn't shown. Poison builds
 * while poisoned, held just under its threshold.
 */
#define STATUS_FLAGS 0x07   /* sleep, poison, paralysis; not the tranquilizer (8) */
#define STATUSES 4
#define COUNTERS 0x38c /* s16 sleep, tranquilizer, poison, paralysis */
#define COUNTED 4
#define KO 3
static const struct {
  u16 counter, threshold; /* KO's counter is 0: it isn't the buildup's */
  u8 colour;
  u8 in; /* its +0x522 bit while the monster is in it and takes no more; 0 if it always takes it */
} statuses[STATUSES] = {
    {0x390, 0x450, LAVENDER, 0},
    {0x392, 0x456, AMBER, 0x08},
    {0x38c, 0x444, LIGHT_BLUE, 0x02},
    {0, 0x566, PEACH, 0x10},
};
#define MONSTER_STATUS_PAUSE 0x4c0 /* s8: frames until statuses build again */
#define MONSTER_STATUSES_IN 0x522  /* u8: the statuses the monster is in */
/* KO: the attack's KO value, its hitzone's, and the meal's skill that adds a tenth. */
#define ATTACK_NO_KO 0x0f /* u8: no KO when set */
#define ATTACK_KO 0x30    /* u8 */
#define ZONE_KO 9
#define KITCHEN_KO 48 /* Felyne Knock-Out */
/* --- Floats, without an FPU. --- */

static const u32 ONE = 0x3f800000;

static int positive(u32 f) { return !(f >> 31) && (f & 0x7fffffff); }

/* --- State. --- */

static u8 *hud;
static s32 last_time;
static u8 quest_over;
static u8 ticked;
static u8 stale;

#define POPS 16
#define LIFE 36   /* clock ticks a number shows (about 30 a second) */
#define POP_IN 4  /* ticks it takes to settle */
#define FADE 10   /* ticks it shrinks for, at the end */
#define FLASHING 3 /* ticks it shows in its flash colour */
#define SHAKING 8  /* ticks a weak point's number shakes */
#define LINGER 10  /* ticks longer a critical shows */
#define STROBE 6   /* ticks a critical's number strobes red and yellow */
#define HOP 10     /* ticks a critical's number hops up for */
#define SPARKS 8   /* ticks a critical's sparks fly */
/*
 * Room kept over the start of a number that shows for `life` ticks: the most
 * it fans up (6), its rise until it starts to shrink away (a critical's hop is
 * over by then), and half the biggest settled number (11). A negative one
 * rises only at first (12), then sinks. Under the start, room for a split's
 * element number, set lower, or a negative one sunk.
 */
#define RISE_ROOM(life) (6 + 12 + ((s32)(life) - FADE) + 11)
#define SINK_ROOM 24

#define CRIT 1
#define NEGATIVE 2
/* A critical's slam: far bigger, squashed under its size, a bounce, then its size. */
static const s8 slam[] = {20, 9, -4, 3, -1};
#define SLAM (sizeof slam)
/* A big critical (by the whole hit, element and all): "!!", a slightly harder slam, two more sparks. */
#define BIG 100
#define BIG_SLAM 4
/*
 * Criticals throwing sparks at once. The printer keeps 128 runs a layer a
 * frame, for all its text: 16 numbers take 64, these sparks 24 at most.
 */
#define SPARKING 4
/* Its sparks fly out from its corners; a big one's from its top and bottom too. */
static const s8 spark_dir[6][2] = {{-3, -2}, {3, -2}, {-3, 2}, {3, 2}, {0, -3}, {0, 3}};

typedef struct {
  u32 at[4]; /* the world position: floats, 16-aligned for the projection's lv.q */
  u16 value;
  u8 colour, size, age, live, weak, crit, life;
  u8 bangs, sparks; /* how many "!" and sparks a critical has */
  u8 motion;        /* the crit it moves as: its own, or its raw number's */
  s8 dx, dy;
  u8 lead; /* an element or status number: its raw number's place in pops + 1; else 0 */
  u8 tag;  /* a status number: its place in statuses + 1; else 0 */
} __attribute__((aligned(16))) pop_t;
static pop_t pops[POPS];
static u32 spread;
/* How far each number was moved this frame to keep it on screen, for its element number to follow. */
static s16 moved_x[POPS], moved_y[POPS];
/* The screen's top left corner, where text is printed (ratio.c's squash moves it). */
static s32 edge_x, edge_y;

static u32 screen[4] __attribute__((aligned(16)));

static void clear(void) {
  for (u32 k = 0; k < POPS; k++) pops[k].live = 0;
}

/* --- Hits (hook 7). --- */

static void joint_pos(u8 *m, u32 *out, u32 joint) {
  ((void (*)(u8 *, u32 *, u32))rf_joint_pos)(m, out, joint);
  out[3] = ONE;
}

/* A number at the joint; the oldest makes way when they're all showing. */
static pop_t *add_pop(u8 *m, u32 joint, u32 value, u32 colour, u32 size, u32 weak, u32 crit,
                      u32 big) {
  if (!value) return 0;
  u32 sparking = 0;
  for (u32 k = 0; k < POPS; k++) {
    if (pops[k].live && pops[k].sparks && pops[k].age < SPARKS) sparking++;
  }
  pop_t *p = &pops[0];
  for (u32 k = 0; k < POPS; k++) {
    if (!pops[k].live) {
      p = &pops[k];
      break;
    }
    if (pops[k].age > p->age) p = &pops[k];
  }
  joint_pos(m, p->at, joint);
  p->value = (u16)(value > 9999 ? 9999 : value);
  p->colour = (u8)colour;
  p->size = (u8)size;
  p->weak = (u8)weak;
  p->crit = p->motion = (u8)crit;
  p->bangs = crit != CRIT ? 0 : big ? 2 : 1;
  p->sparks = crit != CRIT || sparking >= SPARKING ? 0 : big ? 6 : 4;
  p->life = LIFE + (crit == CRIT ? LINGER : 0);
  p->age = 0;
  p->live = 1;
  p->lead = 0;
  p->tag = 0;
  spread = (spread + 1) % 5; /* a few hits at one joint fan out */
  p->dx = (s8)(((s32)spread - 2) * 8);
  p->dy = (s8)(-(s32)(spread & 1) * 6);
  return p;
}

static u32 digits(u32 n) {
  u32 k = 1;
  while (n >= 10) n /= 10, k++;
  return k;
}

/* Its text's length: a status number's "+", the digits and the "!"s. */
static u32 chars(const pop_t *p) { return (p->tag ? 1 : 0) + digits(p->value) + p->bangs; }

/* Bigger numbers, bigger text; a weak point's and a critical's bigger still. */
static u32 size_of(u32 value, u32 weak, u32 crit) {
  u32 size = value < 20 ? 12 : value < 50 ? 14 : value < 100 ? 16 : 18;
  return size + (weak ? 2 : 0) + (crit == CRIT ? 2 : 0);
}

static u32 element_colour(const u8 *attack) {
  u16 e = *(const u16 *)(attack + ATTACK_ELEMENT);
  return e & E_FIRE      ? FIRE
         : e & E_WATER   ? WATER
         : e & E_ICE     ? ICE
         : e & E_THUNDER ? THUNDER
         : e & E_DRAGON  ? DRAGON
                         : WHITE;
}

/*
 * The status buildup, called as the hit function calls it: Element by
 * motion value's buildup (weapons.elementMotion) reads who attacked from the
 * hit function's $s4, not an argument, so it is set to the attacker here.
 * Left as the blob had it, the attacker is never a Blademaster and every hit
 * shows the unscaled value. The clobbers leave out $at and the FPU's
 * registers, which Element by motion value's code also writes: that holds
 * only while clang keeps $at to itself and the blob is built soft-float
 * (blob/compile.mjs).
 */
static void status_buildup(u8 *m, u8 *attack, u8 *attacker) {
  register u8 *a0 __asm__("$4") = m;
  register u8 *a1 __asm__("$5") = attack;
  register u8 *s4 __asm__("$20") = attacker;
  register const u8 *t9 __asm__("$25") = rf_status_buildup;
  __asm__ volatile(".set push\n.set noreorder\njalr $25\nnop\n.set pop"
                   : "+r"(a0), "+r"(a1), "+r"(t9)
                   : "r"(s4)
                   : "$2", "$3", "$6", "$7", "$8", "$9", "$10", "$11", "$12", "$13", "$14", "$15",
                     "$24", "$31", "hi", "lo", "memory");
}

/*
 * What the hit's status buildup will add to each status, as the game works
 * it out (Element by motion value's scaling and all): it runs on the
 * monster's counters, which are put back for the game's own call after.
 */
static void status_built(u8 *m, u8 *attack, u8 *attacker, s32 *built) {
  for (u32 k = 0; k < STATUSES; k++) built[k] = 0;
  if (!m[UNIT_KIND] || !(*(const u16 *)(attack + ATTACK_ELEMENT) & STATUS_FLAGS)) return;
  s16 before[COUNTED];
  for (u32 k = 0; k < COUNTED; k++) before[k] = *(s16 *)(m + COUNTERS + k * 2);
  status_buildup(m, attack, attacker);
  for (u32 k = 0; k < STATUSES; k++) {
    if (!statuses[k].counter) continue;
    s16 *c = (s16 *)(m + statuses[k].counter);
    built[k] = *c - before[(statuses[k].counter - COUNTERS) / 2];
  }
  for (u32 k = 0; k < COUNTED; k++) *(s16 *)(m + COUNTERS + k * 2) = before[k];
}

/*
 * The KO the hit function adds after the buildup, as it works it out: the
 * attack's KO value times the hitzone's over 100, in floats and cut to a
 * whole s16, then a tenth more (cut again) when the kitchen skill check
 * (the one Felyne Constructor's is) says whoever hit has Felyne Knock-Out.
 * The game asks it of a Comrade too, and of no one for a hit with no
 * attacker (a barrel bomb's blast). Where the check wasn't found (the
 * extern 1), there's no tenth.
 */
static s32 ko_built(const struct rf_hit *h) {
  if (h->attack[ATTACK_NO_KO]) return 0;
  s32 ko = (s16)rf_ftoi(rf_mul_f(rf_float_n(h->attack[ATTACK_KO]), rf_div_n(h->zone[ZONE_KO], 100)));
  if (ko <= 0) return 0;
  if ((u32)rf_kitchen_skill > 1 && h->hunter &&
      (((u32 (*)(u8 *, u32))rf_kitchen_skill)(h->hunter, KITCHEN_KO) & 0xff) == 1) {
    return (s16)rf_ftoi(rf_mul_f(0x3f8ccccd, rf_float_n((u32)ko)));
  }
  return ko;
}

/*
 * What a hit builds of poison, paralysis, sleep and KO that the monster
 * takes in, each 0 if it's immune, its statuses are paused, or it's already
 * in that one (hunt-stats.c).
 */
void rf_hit_statuses(const struct rf_hit *h, s32 *built) {
  const u8 *m = h->monster;
  status_built(h->monster, h->attack, h->hunter, built);
  built[KO] = ko_built(h);
  const u32 paused = (s8)m[MONSTER_STATUS_PAUSE] > 0;
  for (u32 k = 0; k < STATUSES; k++) {
    if (paused || *(const s16 *)(m + statuses[k].threshold) <= 0 || (m[MONSTER_STATUSES_IN] & statuses[k].in)) {
      built[k] = 0;
    }
  }
}

static void hit(u8 *arg) {
  const struct rf_hit *h = (const struct rf_hit *)arg;
  u8 *m = h->monster;
  const u32 shown = mode();
  /* A hit that takes no HP can still build a status (Sleep S has no power), so it goes on. */
  if (shown == MODE_OFF || !hud || !m || h->damage < 0 || *(s16 *)(m + UNIT_HP) <= 0) return;
  if (!h->attack || !h->hitbox || !h->zone) return;
  /* Only the hunter's own (their barrel bombs' too), and their Comrade's when that's on. */
  const u8 *by = rf_hit_by(h);
  if (!by) return;
  const u32 comrade = by != *(u8 **)(hud + HUD_HUNTER);
  if (comrade && !(comrade_on() && by[UNIT_KIND] == 0 && by[UNIT_TYPE] == TYPE_COMRADE)) {
    return;
  }
  const u32 joint = *(u16 *)(h->hitbox + RF_HITBOX_JOINT);
  const u32 defense = *(u32 *)(m + MONSTER_DEFENSE);
  const u32 look = rf_hit_look(h, comrade);
  const u32 weak = (look & RF_HIT_WEAK) != 0;
  const u32 crit = look & RF_HIT_CRIT ? CRIT : look & RF_HIT_NEGATIVE ? NEGATIVE : 0;
  const u32 base = comrade ? GREEN : crit == NEGATIVE ? GREY : weak ? ORANGE : WHITE;
  const u32 lessen = comrade ? 2 : 0; /* a Comrade's numbers are smaller */
  /* With what other features added to the hit: what the monster takes. */
  const u32 damage = (u32)(h->damage + (h->added > 0 ? h->added : 0));
  s32 element = rf_ftoi(h->element);
  /*
   * Felyne Constructor: on breakable rocks, the hit function makes raw and
   * element ten times what they were, after adding them, so the element's
   * share of the damage is ten times $f26's too. The checks are the game's
   * (a barrel bomb's blast has no attacker to ask); the game calls the skill
   * check before it looks at the unit, but the blob looks first, so the call
   * is made only on rocks. With no check
   * found (the extern 1), the share is left as it is.
   */
  if ((u32)rf_kitchen_skill > 1 && h->hunter && (h->s6 & 0xff) == 1 && m[UNIT_KIND] == 1 &&
      m[UNIT_TYPE] == RF_EM_ROCKS &&
      (((u32 (*)(u8 *, u32))rf_kitchen_skill)(h->hunter, RF_KITCHEN_CONSTRUCTOR) & 0xff) == 1) {
    element *= 10;
  }
  if (element < 0 || (u32)element > damage) element = 0;
  const u32 total = rf_damage_taken(damage, defense), big = total >= BIG;
  s32 built[STATUSES] = {0};
  if (status_on() && m[UNIT_KIND]) rf_hit_statuses(h, built);
  pop_t *p, *q = 0;
  /*
   * The game takes defense off the hit as a whole, so the element's share is
   * cut on its own and the raw number is the rest: the two add up to the HP
   * taken. A share that comes to nothing, or leaves raw nothing, shows the
   * hit as one number.
   */
  const u32 e = shown == MODE_SPLIT && element ? rf_ftoi(rf_mul_f(rf_float_n((u32)element), defense)) : 0;
  if (!total) {
    p = 0; /* no number of its own: its first status leads */
  } else if (e && e < total) {
    const u32 r = total - e;
    p = add_pop(m, joint, r, base, size_of(r, weak, crit) - lessen, weak, crit, big);
    if (!p) return;
    /* The element's share doesn't grow on a critical, so it doesn't celebrate. */
    q = add_pop(m, joint, e, element_colour(h->attack), size_of(e, 0, 0) - 2 - lessen, 0, 0, 0);
  } else {
    p = add_pop(m, joint, total, base, size_of(total, weak, crit) - lessen, weak, crit, big);
    if (!p) return;
  }
  /*
   * Right of it, one after another, each smaller with its baseline a little
   * lower: a split's element number, then each status the hit builds (not
   * one the monster is immune to).
   */
  pop_t *last = p;
  for (s32 k = q ? -1 : 0; k < STATUSES; k++) {
    if (k >= 0) {
      if (built[k] <= 0) continue;
      const u32 v = (u32)built[k];
      q = add_pop(m, joint, v, statuses[k].colour, size_of(v, 0, 0) - 2 - lessen, 0, 0, 0);
      if (!q) continue;
      q->tag = (u8)(k + 1);
      if (!p) {
        p = last = q;
        continue;
      }
    }
    if (q == p || q == last) break; /* made way for */
    q->life = p->life; /* they move and go together */
    q->motion = p->motion;
    q->dx = (s8)(last->dx + (s32)(chars(last) * last->size + chars(q) * q->size) / 4 + 4);
    q->dy = (s8)(p->dy + (s32)(p->size - q->size) / 2 + 4);
    q->lead = (u8)(p - pops + 1);
    last = q;
  }
}

/* --- Time (hook 0). --- */

static void tick(u32 ticks) {
  for (u32 k = 0; k < POPS; k++) {
    pop_t *p = &pops[k];
    if (!p->live) continue;
    u32 age = p->age + ticks;
    if (age >= p->life) p->live = 0;
    p->age = (u8)age;
  }
}

static void frame(u8 *q) {
  if (!rf_game_task_loaded()) {
    hud = 0;
    return;
  }
  s32 time = *(s32 *)(q + HUD_QUEST + QUEST_TIME);
  if (quest_over || hud != q || time > last_time) clear(); /* a new quest */
  quest_over = 0;
  hud = q;
  ticked = 0;
  if (time < last_time) {
    tick((u32)(last_time - time > 4 ? 4 : last_time - time));
    ticked = 1;
    stale = 0;
  }
  last_time = time;
}

static void pad(u8 *p) {
  (void)p;
  if (!rf_game_task_loaded()) quest_over = 1;
}

/* --- Drawing (hook 1). --- */

/* Where a world position shows on the screen, unsquashed; 0 when it's behind or off either side. */
static int project(const u32 *at, s32 *x, s32 *y) {
  u8 *camera = *rf_camera;
  if (!camera) return 0;
  /* Where it shows on the stretched scene, whatever the screen ratio. */
  if (rf_ratio_hold) rf_ratio_hold();
  ((void (*)(u8 *, u32 *, const u32 *))rf_project)(camera, screen, at);
  if (rf_ratio_done) rf_ratio_done();
  if (!positive(screen[3]) || (screen[2] >> 31)) return 0;
  *x = rf_ftoi(screen[0]);
  *y = rf_ftoi(screen[1]);
  return *x > -32 && *x < SCREEN_W + 32;
}

static const char percent_s[] = "%s";

/* In the printer's colour, not a leading ~C code, which would cost an empty run (see SPARKING). */
static void print_at(u8 *printer, s32 x, s32 y, u32 colour, const char *text) {
  printer[PRINTER_COLOUR] = codes[colour];
  rf_call8(rf_print, (u32)printer, (u32)x, (u32)y, (u32)percent_s, (u32)text, 0, 0, 0);
}

/*
 * Digits centred on x, y, `size` pixels high on glyphs an eighth wider;
 * digits are half as wide as a glyph. Bold is the text twice, a pixel
 * apart, over a black shadow drawn the same way further down and right.
 */
static void print(u8 *printer, s32 x, s32 y, u32 size, u32 colour, const char *text, u32 n) {
  if (size < 4) return;
  const u32 w = size + size / 8;
  printer[PRINTER_GLYPH_W] = (u8)w;
  printer[PRINTER_GLYPH_H] = printer[PRINTER_LINE_H] = (u8)size;
  x -= (s32)(n * w / 4);
  y -= (s32)size / 2;
  if (x < edge_x || y < edge_y) return;
  const s32 drop = size >= 20 ? 2 : 1;
  for (s32 k = 0; k < 2; k++) print_at(printer, x + drop + k, y + drop, BLACK, text);
  for (s32 k = 0; k < 2; k++) print_at(printer, x + k, y, colour, text);
}

static const char spark[] = "+";

/* Whether numbers may strobe: not in light sensitivity mode. */
static int strobes(void) { return !rf_light_sensitivity_on || !rf_light_sensitivity_on(); }

/* A critical's sparks: bright, flying out from its edges and shrinking; each is a single print. */
static void draw_sparks(u8 *printer, s32 x, s32 y, u32 size, u32 n, u32 age, u32 sparks) {
  const s32 out = (s32)(age + 2) * 3, half_w = (s32)(n * size) / 4, half_h = (s32)size / 2;
  const u32 colour = (age & 1) && strobes() ? WHITE : FLASH;
  const u32 spark_size = 12 - age, w = spark_size + spark_size / 8;
  printer[PRINTER_GLYPH_W] = (u8)w;
  printer[PRINTER_GLYPH_H] = printer[PRINTER_LINE_H] = (u8)spark_size;
  for (u32 k = 0; k < sparks; k++) {
    const s32 sx = spark_dir[k][0], sy = spark_dir[k][1];
    const s32 at_x = x + (sx < 0 ? -half_w : sx ? half_w : 0) + sx * out / 3 - (s32)w / 4;
    const s32 at_y = y + (sy < 0 ? -half_h : half_h) + sy * out / 3 - (s32)spark_size / 2;
    if (at_x >= edge_x && at_y >= edge_y) print_at(printer, at_x, at_y, colour, spark);
  }
}

/* An element or status number's raw number, while it shows. */
static const pop_t *lead_of(const pop_t *p) {
  if (!p->lead) return 0;
  const pop_t *l = &pops[p->lead - 1];
  return l != p && l->live && !l->lead && l->age == p->age ? l : 0;
}

static void draw_pop(u8 *printer, u32 k) {
  const pop_t *p = &pops[k];
  moved_x[k] = moved_y[k] = 0;
  s32 x, y;
  if (!project(p->at, &x, &y)) return;
  /*
   * A tall monster's part can be over the top (or under the bottom): the
   * number starts on screen, with room to rise. A split's two share it.
   */
  const s32 room = RISE_ROOM(p->motion == NEGATIVE ? FADE : p->life);
  if (y < room) y = room;
  if (y > SCREEN_H - SINK_ROOM) y = SCREEN_H - SINK_ROOM;
  /* Its text is drawn with the frame's, squashed towards the middle. */
  if (rf_ratio_out) rf_ratio_out(&x, &y);
  const u32 age = p->age, crit = p->crit;
  s32 size = p->size;
  if (crit == CRIT) {
    if (age < SLAM) size += slam[age]; /* slammed in, squashed, bounced */
    if (p->bangs == 2 && age < 2) size += BIG_SLAM;
  } else if (age < POP_IN) {
    size += (POP_IN - age) * 3; /* in big, then settle */
  }
  if (age + FADE > p->life) size -= (s32)(age + FADE - p->life) * size / (FADE + 2); /* shrink away */
  /* Flash: white for a coloured number, bright yellow for a white one; a critical strobes. */
  u32 colour = p->colour;
  if (crit == CRIT && age < STROBE) colour = (age & 1) && strobes() ? RED : FLASH;
  else if (crit != NEGATIVE && age < FLASHING) colour = colour == WHITE ? FLASH : WHITE;
  /* A weak point's number shakes as it lands, less every tick. */
  s32 sx = 0, sy = 0;
  if (p->weak && age < SHAKING) {
    s32 amp = (s32)(SHAKING - age) / 2;
    sx = age & 1 ? amp : -amp;
    sy = age & 2 ? amp / 2 : -amp / 2;
  }
  /* It rises; a critical's hops up and comes back, a negative one's sinks. */
  s32 rise = 12 + (s32)age;
  if (p->motion == CRIT && age < HOP) rise += (s32)(age * (HOP - age)) / 3;
  if (p->motion == NEGATIVE) rise = 12 - (s32)age / 2;
  char text[8];
  const u32 at = p->tag ? 1 : 0, d = digits(p->value), n = chars(p);
  u32 v = p->value;
  text[n] = 0;
  if (at) text[0] = '+';
  for (u32 k = at + d; k < n; k++) text[k] = '!';
  for (u32 k = d; k--; v /= 10) text[at + k] = (char)('0' + v % 10);
  /* An element or status number moves as its raw number was moved, so they stay apart. */
  const pop_t *lead = lead_of(p);
  s32 mx = lead ? moved_x[lead - pops] : 0, my = lead ? moved_y[lead - pops] : 0;
  x += p->dx + sx + mx;
  y += p->dy + sy - rise + my;
  /* Kept on screen: print() drops text past the left or top, and a critical's slam is wide. */
  const s32 left = edge_x + (s32)(n * (u32)(size + size / 8) / 4), top = edge_y + size / 2;
  if (x < left) mx += left - x, x = left;
  if (y < top) my += top - y, y = top;
  moved_x[k] = (s16)mx;
  moved_y[k] = (s16)my;
  print(printer, x, y, (u32)(size > 0 ? size : 0), colour, text, n);
  if (p->sparks && age < SPARKS) {
    draw_sparks(printer, x, y, (u32)size + (u32)size / 8, n, age, p->sparks);
  }
}

static void draw(u8 *q) {
  if (!hud || q != hud || !rf_game_task_loaded()) return;
  if (mode() == MODE_OFF) {
    clear(); /* turned off in game: what's showing goes too */
    return;
  }
  u8 *printer = *rf_printer;
  if (!printer) return;
  const u8 w = printer[PRINTER_GLYPH_W], h = printer[PRINTER_GLYPH_H], lh = printer[PRINTER_LINE_H],
           layer = printer[PRINTER_LAYER], colour = printer[PRINTER_COLOUR];
  if (rf_ratio_full) rf_ratio_full(); /* over the world, not in the panel */
  printer[PRINTER_LAYER] = 0; /* under the rest of the HUD */
  edge_x = edge_y = 0;
  if (rf_ratio_out) rf_ratio_out(&edge_x, &edge_y);
  /* Element and status numbers right after their raw number, to follow where that was moved. */
  for (u32 k = 0; k < POPS; k++) {
    if (!pops[k].live || lead_of(&pops[k])) continue;
    draw_pop(printer, k);
    for (u32 j = 0; j < POPS; j++) {
      if (pops[j].live && lead_of(&pops[j]) == &pops[k]) draw_pop(printer, j);
    }
  }
  printer[PRINTER_GLYPH_W] = w;
  printer[PRINTER_GLYPH_H] = h;
  printer[PRINTER_LINE_H] = lh;
  printer[PRINTER_LAYER] = layer;
  printer[PRINTER_COLOUR] = colour;
  if (rf_ratio_middle_done) rf_ratio_middle_done();
  /*
   * During Quest Clear, QUEST_TIME stops while the HUD still draws (unlike pause,
   * which skips hook 1). Wait 4 consecutive frozen frames (past any 60fps
   * half-frame cadence) before advancing pops so killing-blow numbers animate
   * and fade out instead of freezing for 60 seconds.
   */
  if (!ticked) {
    if (stale < 4) stale++;
    else tick(1);
  }
}

/* --- The setting, in Whetstone's START menu entry (menu.c), when the disc has it. --- */

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

static const char *const mode_names[MODES] = {"OFF", "TOTAL", "SPLIT"};
static u32 get_mode(void) { return mode(); }
static void set_mode(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < MODES) d->damage_numbers = (u8)(choice + 1);
}
static const struct rf_setting setting = {
    "Damage numbers",
    "Show the damage of each of\nyour hits where it strikes.\nSPLIT shows the element's\nshare apart.",
    mode_names,
    MODES,
    get_mode,
    set_mode,
    RF_GROUP_NUMBERS,
};

static const char *const status_names[2] = {"OFF", "ON"};
static u32 get_status(void) { return status_on(); }
static void set_status(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->damage_status = (u8)(choice + 1);
}
static const struct rf_setting status_setting = {
    "Status numbers",
    "With damage numbers, show\nthe poison, paralysis,\nsleep and KO each hit\nbuilds, after its number.",
    status_names,
    2,
    get_status,
    set_status,
    RF_GROUP_NUMBERS,
};

static const char *const comrade_names[2] = {"OFF", "ON"};
static u32 get_comrade(void) { return comrade_on(); }
static void set_comrade(u32 choice) {
  struct rf_save_data *d = rf_save_data();
  if (d && choice < 2) d->damage_comrade = (u8)(choice + 1);
}
static const struct rf_setting comrade_setting = {
    "Comrade numbers",
    "With damage numbers, show\nyour Felyne Comrade's hits\ntoo, smaller and in green.",
    comrade_names,
    2,
    get_comrade,
    set_comrade,
    RF_GROUP_NUMBERS,
};

void rf_damage_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  hud = 0;
  quest_over = 1;
  ticked = 0;
  stale = 0;
  if (rf_add_setting) {
    rf_add_setting(&setting);
    rf_add_setting(&status_setting);
    rf_add_setting(&comrade_setting);
  }
  rf_on(RF_HOOK_QUEST_FRAME, frame);
  rf_on(RF_HOOK_HUD, draw);
  rf_on(RF_HOOK_PAD, pad);
  rf_on_hit_taken(hit);
}
