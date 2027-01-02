/*
 * Photo mode's Anchor: the camera looks at the hunter or a large monster in their area and keeps
 * its angle and distance to it as Time runs, the stick turning it round them. Included by photo.c,
 * whose camera (`focus`, `offset`) it moves.
 *
 * What it looks at is the middle of the target's joints, so a Kut-Ku and an Akantor are both framed
 * on their bodies, and how far the joints reach from there is how far off the camera first stands.
 * The middle is kept as a place apart from where the target stands (`lead`), and moves to where the
 * joints are now slowly, so a swinging tail or a turn doesn't shake the picture.
 *
 * It lets go by itself, the camera staying where it is, once the target isn't there: another or none
 * in its slot, out of the area, taken away by the game, back from the dead (the game gives a repeat
 * hunt's next monster the same body), or somewhere else in one frame.
 */

/* The Hunter's Pact's Cloaked (pact-cloak.c), when the pact is in: nothing may find those. */
__attribute__((weak)) int rf_pact_cloaked(const u8 *monster);

#define ANCHOR_OFF 0
#define ANCHOR_HUNTER 1
#define ANCHOR_MONSTER 2 /* the first of them */

#define LEAD_EASE 0.08f   /* a frame of the game's, how far `lead` goes to the joints' middle */
#define HEIGHT_EASE 0.5f  /* and the target's own height, which jumps as one leaps out of the sand */
#define ELSEWHERE 1000.0f /* further across than anything moves in a frame */
#define FIT 0.8f          /* of half the picture's width, what the joints' reach takes as it's first framed, and at most of half its height */
#define BULK 120.0f       /* the body past its joints, which a Bulldrome has the most of for its size */
/* The sines of the flattest and the steepest angle it starts at: over the ground a burrowed one is under, and not overhead. */
#define FIT_MIN_UP 0.17f
#define FIT_MAX_UP 0.5f

/* Of `anchored` (photo.c): */
static u8 anchored_type;   /* what it was: a slot's next monster may be in the same body */
static u16 anchored_area; /* where it was: the hunter is carted to another */
static u8 anchored_down; /* slain or captured */
static float stood[3];     /* where it stood, its height eased */
static float lead[3];      /* from there to the middle of its joints */
static float raised;       /* the player's own, by △ and × */

static const float *joint_place(const u8 *joints, u32 j) {
  return (const float *)(joints + j * JOINT_BYTES + JOINT_MATRIX) + 12;
}

static const u8 *anchor_hunter(void) {
  return rf_in_ram_words(scene_hunter) && scene_runs() ? scene_hunter : 0;
}

static int same_area(const u8 *a, const u8 *b) { return *(const u16 *)(a + UNIT_AREA) == *(const u16 *)(b + UNIT_AREA); }

/* The large monster in a slot of the manager's, if it's with the hunter: slain and captured ones too. */
static const u8 *anchor_slot(const u8 *manager, u32 slot, const u8 *hunter) {
  const u8 *m = *(const u8 *const *)(manager + MANAGER_MONSTERS + slot * 4);
  if (!rf_in_ram_words(m) || !(m[UNIT_FLAGS] & 1) || m[U_LIFE] == UNIT_GONE || !same_area(m, hunter)) return 0;
  return rf_em_is_large(rf_em_chunks, m[UNIT_TYPE]) && !(rf_pact_cloaked && rf_pact_cloaked(m)) ? m : 0;
}

/* The row's choice `n`'s unit, and how many choices there are; 0 for Off and past the last. */
static const u8 *anchor_unit(u32 n, u32 *count) {
  const u8 *hunter = anchor_hunter(), *found = n == ANCHOR_HUNTER ? hunter : 0;
  *count = hunter ? ANCHOR_MONSTER : ANCHOR_HUNTER;
  if (!hunter || in_town || !rf_monsters || !rf_em_chunks || !rf_game_task_loaded()) return found;
  const u8 *manager = *rf_monsters;
  if (!rf_in_ram_words(manager)) return found;
  for (u32 slot = 0; slot < MANAGER_SLOTS; slot++) {
    const u8 *m = anchor_slot(manager, slot, hunter);
    if (m && (*count)++ == n) found = m;
  }
  return found;
}

static u32 anchor_count(void) {
  u32 count;
  anchor_unit(ANCHOR_OFF, &count);
  return count;
}

/* Which of the row's choices the camera is on; Off once what it was on isn't there. */
static u32 anchor_at(void) {
  const u32 count = anchored ? anchor_count() : 0;
  u32 ignore;
  for (u32 n = ANCHOR_HUNTER; n < count; n++)
    if (anchor_unit(n, &ignore) == anchored) return n;
  return ANCHOR_OFF;
}

/* The large monsters that go under the sand, water or lava by their place: those whose code reads
 * MONSTER_SURFACE, which the game keeps for no others (Khezu's does too, for its ceiling). */
static int goes_under(u32 em) {
  static const u8 species[] = {8 /* Cephadrome */, 14, 43 /* Diablos */, 26, 44 /* Monoblos */, 21, 46 /* Plesioth */,
                               83 /* Lavasioth */};
  for (u32 k = 0; k < sizeof species; k++)
    if (species[k] == em) return 1;
  return 0;
}

/* Where it stands, or the surface over it, whatever its posture: a Cephadrome dives in POSTURE_AIR. */
static void standing(const u8 *u, float *at) {
  const float *p = (const float *)(u + UNIT_POSITION);
  for (u32 k = 0; k < 3; k++) at[k] = p[k];
  if (!u[UNIT_KIND] || !goes_under(u[UNIT_TYPE])) return;
  const float surface = *(const float *)(u + MONSTER_SURFACE);
  if (at[1] < surface) at[1] = surface;
}

/* Slain or captured: a unit alive after that is the repeat hunt's next, in the same body. */
static int down(const u8 *u) {
  return *(const s16 *)(u + UNIT_HP) <= 0 || (u[UNIT_KIND] && captured((u8 *)u));
}

/* From its own place, under the surface or not, to the middle of its joints; how far they reach from
 * there, and how far up or down (`tall`). 0 with none to go by. */
static float middle(const u8 *u, float *to, float *tall) {
  const float *at = (const float *)(u + UNIT_POSITION);
  const u8 *joints;
  const u32 count = rf_monster_joints(u, &joints);
  *tall = 0.0f;
  if (!count) return 0.0f;
  float sum[3] = {0.0f, 0.0f, 0.0f}, reach = 0.0f;
  for (u32 j = 0; j < count; j++)
    for (u32 k = 0; k < 3; k++) sum[k] += joint_place(joints, j)[k] - at[k];
  for (u32 k = 0; k < 3; k++) to[k] = sum[k] / (float)count;
  for (u32 j = 0; j < count; j++) {
    float away[3];
    for (u32 k = 0; k < 3; k++) away[k] = joint_place(joints, j)[k] - at[k] - to[k];
    const float far = length(away);
    if (far > reach) reach = far;
    const float high = away[1] < 0.0f ? -away[1] : away[1];
    if (high > *tall) *tall = high;
  }
  /* Burrowed in its motion, its body is under its own place: the camera stays over that. */
  if (to[1] < 0.0f && !(u[UNIT_KIND] && u[MONSTER_POSTURE] == POSTURE_AIR)) to[1] = 0.0f;
  return reach;
}

static void anchor_focus(void) {
  for (u32 k = 0; k < 3; k++) focus[k] = stood[k] + lead[k];
  focus[1] += raised;
}

/* The camera on the row's choice `n`, from the side it's on now and as far off as shows all of it. */
static void anchor_on(u32 n) {
  u32 count;
  const u8 *u = anchor_unit(n, &count);
  anchored = u;
  if (!u) return;
  anchored_type = u[UNIT_TYPE];
  anchored_area = *(const u16 *)(u + UNIT_AREA);
  anchored_down = (u8)down(u);
  raised = 0.0f;
  for (u32 k = 0; k < 3; k++) lead[k] = 0.0f;
  standing(u, stood);
  float tall;
  const float reach = middle(u, lead, &tall) + BULK, across_fit = reach / WIDE;
  anchor_focus();

  float s, c;
  sine(fov * 0.5f, &s, &c);
  float d = (across_fit > tall ? across_fit : tall) * c / (s * FIT);
  if (d < reach) d = reach; /* a wide lens would fit it from inside */
  if (d < MIN_DISTANCE) d = MIN_DISTANCE;
  if (d > MAX_DISTANCE) d = MAX_DISTANCE;
  const float was = length(offset), flat = root(offset[0] * offset[0] + offset[2] * offset[2]);
  float up = offset[1] / was;
  up = up < FIT_MIN_UP ? FIT_MIN_UP : up > FIT_MAX_UP ? FIT_MAX_UP : up;
  const float across = root(1.0f - up * up) * d;
  offset[0] = flat > 0.001f ? offset[0] / flat * across : 0.0f;
  offset[2] = flat > 0.001f ? offset[2] / flat * across : across;
  offset[1] = up * d;
  if (rf_frames60_cut) rf_frames60_cut();
}

/* After a frame of the game's: the camera with its target, or free where it is if that has gone. */
static void anchor_follow(void) {
  if (!anchored) return;
  const u8 *u = anchor_at() ? anchored : 0;
  if (u) {
    const int is_down = down(u);
    float now[3], away[3], tall, to[3] = {lead[0], lead[1], lead[2]};
    standing(u, now);
    for (u32 k = 0; k < 3; k++) away[k] = now[k] - stood[k];
    /* A hunter who fainted and is up again is still themselves. */
    const int another = u[UNIT_KIND] && (u[UNIT_TYPE] != anchored_type || (anchored_down && !is_down));
    if (!another && *(const u16 *)(u + UNIT_AREA) == anchored_area && root(away[0] * away[0] + away[2] * away[2]) < ELSEWHERE) {
      anchored_down = (u8)is_down;
      /* A hunter making a Gesture is the game's here, not as they're drawn: the framing waits. */
      if (u[UNIT_KIND] || !gesture) middle(u, to, &tall);
      stood[0] = now[0];
      stood[1] += away[1] * HEIGHT_EASE;
      stood[2] = now[2];
      for (u32 k = 0; k < 3; k++) lead[k] += (to[k] - lead[k]) * LEAD_EASE;
      anchor_focus();
      return;
    }
  }
  anchored = 0;
}
