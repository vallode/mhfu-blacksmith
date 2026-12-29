/*
 * Hunters on time in the hall (online.hallMoves, with online.play): in an
 * Online Gathering Hall the others are seen to start, walk and stop about when
 * they do. src/patches/hall-moves.ts finds the call below.
 *
 * The game (EU) sends a hunter's place every 20 frames (0x09AB0A58), and a
 * receiver glides its unit there over the next 20 (0x088D64E0): two thirds of
 * a second late, at the best. A shorter wait alone makes the stops later still,
 * as each packet starts a glide of 20 frames anew from where the unit is.
 *
 * So each disc says where its hunter is on the features' shared socket too
 * (net-share.c): every other frame on the move, at once as it starts or stops,
 * and now and then as it stands. The game's own packets go on as they were,
 * for hunters on older discs, and are all there is to go by from those.
 *
 * The receiver takes the call of the follow code (EU 0x09AAE308), which picks
 * a unit's walk, run or stop by how far its target is, and comes before the
 * frame's glide (EU 0x088D71B8). It gives it a target at the distance that
 * makes it do what the sender's unit does, then sets the glide to one step:
 * the unit goes at the sender's speed, a couple of frames behind the last
 * place heard, faster when further behind and slower when nearer. It never
 * goes past a place that was heard, so a stop isn't overrun; and only a unit
 * that stands, walks, runs or stops on both sides is steered at all. Sitting
 * down, gestures and the rest are the game's.
 */
/* @fpu: places, distances and speeds */
#include "net.h"
#include "rf-util.h"
#include "who.h"

/* Found per disc. */
extern const u8 rf_hall_moves_follow[]; /* follow(unit): another's unit, each frame its action group is 0 */

#define GLIDE_X 0x660     /* f32 x, y, z: added to its place ... */
#define GLIDE_LEFT 0x670  /* s16: ... for this many frames */

/* UNIT_ACTION in group 0. */
#define ACT_STAND 0
#define ACT_WALK 1
#define ACT_RUN 2
#define ACT_SET_OFF 3 /* into a run, for half a second: others' units go from a walk to a run instead */
#define ACT_STOP 4
#define ACT_OTHER 0xff /* a packet's: something the game's own packets see to */

/* What the follow code does by the distance: walks past 20, runs past 150, and stops under 1; a run becomes
 * a walk within 150 as a glide of the game's own, 20 frames, has had its first. */
#define WALK_REACH 80.0f
#define RUN_REACH 300.0f
#define GLIDE_BEGUN 19

#define MOVES_MAGIC 0x31564f4d /* 'MOV1' */
struct moves {
  u32 magic;
  u16 frame; /* the sender's, 30 a second */
  u8 act, pad;
  u16 heading, pad2;
  float x, z;
};
_Static_assert(sizeof(struct moves) == 20, "the packet");

#define SEND_EVERY 2   /* frames between packets on the move */
#define STAND_EVERY 15 /* ... and standing */
#define AGAIN 3        /* packets at SEND_EVERY after a change: real PSPs lose some */
#define STILL 0.05f    /* a frame's move under this is none */

#define UNHEARD 45     /* frames without a packet before a unit is the game's again */
#define PLACES 6
/* How far behind the last place heard a walker is kept, in frames: more as its packets come unevenly. */
#define BEHIND 2.0f
#define BEHIND_MOST 8.0f
#define BEHIND_MORE 0.5f
#define BEHIND_LESS 0.001f
#define CATCH_UP 0.2f  /* the speed's change for each frame it's off that */
#define SLOWEST 0.6f
#define FASTEST 2.0f
#define SPEED_LEAST 4.0f /* units a frame, to where it stopped or when no walk has been heard: a walk is about 5.5 */
#define CREEPS 0.5f     /* and of a walk's: under this it hasn't got going */
#define SPEED_MOST 30.0f
#define ARRIVED 0.5f
#define NUDGE 20.0f     /* a standing unit this near is moved without walking, as the game does */
#define LOST 10         /* frames without a packet before a walker is taken to have stopped where it was heard last */
#define GIVE_UP 90      /* frames after a stop before a unit that can't get there stops walking ... */
#define TRY_AGAIN 180   /* ... and then before it has another go */
#define FAR 800.0f     /* put there at once, as the game does (+0x200 alone, EU 0x088D6528) */
#define NOWHERE 1e5f   /* no hall is this big: a broken packet's */

static struct {
  u8 mac[6];
  u8 act, gait; /* what it does; and its last walk or run, for the way still to go once it has stopped */
  u16 frame, heading;
  u16 left; /* frames until it counts as unheard; 0 for a free place */
  u8 dry;   /* it has caught up with a walker */
  u8 quiet; /* frames since it was heard to walk, or in a new place, round to 0 at TRY_AGAIN */
  float x, z, speed, behind;
} heard[PLACES];

static u32 seen; /* rf_net_ready's */
static u16 frame;
static u32 since, again;
static struct moves said;
static float last_x, last_z;

static float root(float v) {
  float r;
  __asm__("sqrt.s %0, %1" : "=f"(r) : "f"(v));
  return r;
}
static float span(float x, float z) { return root(x * x + z * z); }

/* Whether a unit in group 0 stands or walks about, which is what this steers. */
static u32 about(const u8 *unit) {
  const u32 act = unit[UNIT_ACTION];
  return unit[UNIT_ACTION_GROUP] == 0 && (act <= ACT_RUN || act == ACT_STOP);
}

static void say(void) {
  const u8 *players = *rf_who_players;
  const u8 *own = players ? rf_who_unit(players[SAVE_HUNTER]) : 0;
  if (!own || *(const u16 *)(own + UNIT_AREA) != AREA_HALL) return;
  const float x = *(const float *)(own + UNIT_X), z = *(const float *)(own + UNIT_Z);
  const u32 moves = span(x - last_x, z - last_z) > STILL;
  last_x = x;
  last_z = z;
  u32 act = about(own) ? own[UNIT_ACTION] : ACT_OTHER;
  if (act == ACT_STOP) act = ACT_STAND;
  if (own[UNIT_ACTION_GROUP] == 0 && own[UNIT_ACTION] == ACT_SET_OFF) act = ACT_WALK;
  since++;
  if (act != said.act) {
    again = AGAIN;
    since = STAND_EVERY;
  }
  if (act == ACT_OTHER && !again) return;
  if (since < (moves || again || act == ACT_WALK || act == ACT_RUN ? SEND_EVERY : STAND_EVERY)) return;
  static const u8 everyone[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
  said.magic = MOVES_MAGIC;
  said.frame = frame;
  said.act = (u8)act;
  /* Standing, the way it has turned, as the game's own packet: it may have let go before it was round. */
  said.heading = *(const u16 *)(own + (act == ACT_WALK || act == ACT_RUN ? HUNTER_HEADING : UNIT_FACING));
  said.x = x;
  said.z = z;
  rf_net_send(rf_net_sock, everyone, NET_PORT_SHARED, &said, sizeof said);
  since = 0;
  if (again) again--;
}

static u32 place_of(const u8 *mac) {
  for (u32 k = 0; k < PLACES; k++)
    if (heard[k].left && rf_same(heard[k].mac, mac, 6)) return k;
  return PLACES;
}

static void hear(const u8 *mac, const struct moves *p) {
  if (!(span(p->x, p->z) < NOWHERE)) return; /* or not a number */
  u32 k = place_of(mac);
  const u32 fresh = k == PLACES;
  for (u32 n = 0; k == PLACES && n < PLACES; n++)
    if (!heard[n].left) k = n;
  if (k == PLACES) return;
  const u32 frames = (u16)(p->frame - heard[k].frame);
  if (fresh) {
    for (u32 b = 0; b < 6; b++) heard[k].mac[b] = mac[b];
    heard[k].gait = ACT_WALK;
    heard[k].speed = SPEED_LEAST;
    heard[k].behind = BEHIND;
    heard[k].dry = 0;
  } else {
    if (!frames || frames >= 0x8000) return; /* one that was overtaken */
    if (p->act == ACT_WALK || p->act == ACT_RUN) {
      float speed = span(p->x - heard[k].x, p->z - heard[k].z) / (float)(s32)frames;
      if (speed > SPEED_MOST) speed = SPEED_MOST;
      heard[k].speed = speed;
    }
  }
  if (p->act == ACT_WALK || p->act == ACT_RUN) heard[k].gait = p->act;
  if (fresh || p->act != ACT_STAND || p->x != heard[k].x || p->z != heard[k].z) heard[k].quiet = 0;
  heard[k].left = UNHEARD;
  heard[k].frame = p->frame;
  heard[k].act = p->act;
  heard[k].heading = p->heading;
  heard[k].x = p->x;
  heard[k].z = p->z;
}

static void pad(u8 *ctrl) {
  (void)ctrl;
  frame++;
  const u32 ready = rf_net_up() ? rf_net_ready(&seen) : 0;
  if (ready != 1) { /* offline, or another hall: nobody has been told, nobody heard */
    for (u32 k = 0; k < PLACES; k++) heard[k].left = 0;
    again = AGAIN;
  }
  if (!ready) return;
  for (u32 k = 0; k < PLACES; k++) {
    if (!heard[k].left) continue;
    heard[k].left--;
    if (++heard[k].quiet >= TRY_AGAIN) heard[k].quiet = 0;
    if (heard[k].behind > BEHIND) heard[k].behind -= BEHIND_LESS;
  }
  for (const struct rf_net_packet *p = rf_net_next(0); p; p = rf_net_next(p)) {
    if (p->length != sizeof(struct moves) || p->data[0] != MOVES_MAGIC) continue;
    if (!rf_same(p->mac, rf_net_own_mac, 6)) hear(p->mac, (const struct moves *)p->data);
  }
  say();
}

/* Another's unit, before its glide. The game may call this twice in a frame, so it only goes by where the unit is. */
static void follow(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->handled || m->game != (const void *)rf_hall_moves_follow || rf_net_sock < 0) return;
  u8 *unit = (u8 *)m->args[0];
  if (*(const u16 *)(unit + UNIT_AREA) != AREA_HALL || !about(unit)) return;
  const u8 *mac = rf_who_mac(unit, rf_net_own_mac);
  const u32 k = mac ? place_of(mac) : PLACES;
  if (k == PLACES || heard[k].act == ACT_OTHER) return;

  float *x = (float *)(unit + UNIT_X), *z = (float *)(unit + UNIT_Z);
  float dx = heard[k].x - *x, dz = heard[k].z - *z;
  float gap = span(dx, dz);
  if (gap > FAR) {
    *x = heard[k].x;
    *z = heard[k].z;
    dx = dz = gap = 0.0f;
  }
  const u32 walks = heard[k].act != ACT_STAND && heard[k].quiet < LOST;
  float speed = heard[k].speed;
  if (gap < ARRIVED && walks && speed > CREEPS && !heard[k].dry) {
    /* Out of places to go to while the hunter walks on: kept further behind from now on. */
    heard[k].dry = 1;
    if (heard[k].behind < BEHIND_MOST) heard[k].behind += BEHIND_MORE;
  } else if (gap >= ARRIVED) {
    heard[k].dry = 0;
  }
  if (speed < (walks ? CREEPS : SPEED_LEAST)) speed = SPEED_LEAST;
  float pace = 1.0f + (gap / speed - heard[k].behind) * CATCH_UP;
  const float slowest = walks ? SLOWEST : 1.0f; /* to where it stopped, there's nothing to wait for */
  if (pace < slowest) pace = slowest;
  if (pace > FASTEST) pace = FASTEST;
  float step = speed * pace;
  if (step > gap) step = gap;

  const u32 now = unit[UNIT_ACTION];
  const u32 going = walks || (gap >= (now == ACT_WALK || now == ACT_RUN ? ARRIVED : NUDGE) && heard[k].quiet < GIVE_UP);
  if (!going && gap >= NUDGE) step = 0.0f; /* it doesn't slide there */
  float reach = !going ? 0.0f : heard[k].gait == ACT_RUN ? RUN_REACH : WALK_REACH;
  if (going && heard[k].gait == ACT_WALK && now == ACT_RUN) *(s16 *)(unit + GLIDE_LEFT) = GLIDE_BEGUN;
  *(float *)(unit + UNIT_TARGET) = *x + reach;
  *(float *)(unit + UNIT_TARGET + 8) = *z;
  rf_forward(m, m->args[0], m->args[1], m->args[2], m->args[3]);
  m->handled = 1;
  m->result = 0;

  *(float *)(unit + UNIT_TARGET) = heard[k].x;
  *(float *)(unit + UNIT_TARGET + 8) = heard[k].z;
  *(u16 *)(unit + HUNTER_HEADING) = heard[k].heading;
  float *glide = (float *)(unit + GLIDE_X);
  const float part = gap > 0.0f ? step / gap : 0.0f;
  glide[0] = dx * part;
  glide[1] = 0.0f;
  glide[2] = dz * part;
  *(s16 *)(unit + GLIDE_LEFT) = part > 0.0f;
}

void rf_hall_moves_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_MENU, follow);
}
