/*
 * Monsters following the hunter between areas (chase.h), for elites
 * (elite.c) and the Hunted pact (pact-hunted.c).
 *
 * MHFU's large monsters move between areas through two mechanisms:
 * - op 06 mode 3 (`walks`, emChunk +0x15C): flyers and jumpers (Rathalos,
 *   Kut-Ku, Tigrex, Khezu, elders, ...) route through a per-map neighbour
 *   graph and fly across intermediate areas without landing until
 *   DEST_AREA == ROUTE_GOAL.
 * - op 3F (`moves`, species data +0x18): ground runners, burrowers and
 *   leapers (the dromes, Diablos, Gravios, Hermitaur/Ceanataur, Cephadrome,
 *   Plesioth, Kirin, Rajang, Bulldrome, and Congalala/Blangonga) follow
 *   explicit 1-hop exit paths from their movement table.
 *
 * Both ops are hooked on RF_HOOK_MENU instead of polling mode 3 after the
 * fact. A BFS over `walks` or `moves` tells whether the hunter's area is
 * reachable for this species and gives the true shortest-path first hop:
 * - For op 3F, the operand is rewritten to that 1-hop neighbour so every
 *   ground/burrow species follows cleanly along genuine exits (even over
 *   multiple hops, and even when its script passes 0xFFFF for nearest exit).
 * - For op 06 mode 3, CAME_FROM is cleared and the operand is rewritten to
 *   the hunter's area so flyers head straight there without detouring round
 *   the map.
 * - Unreachable areas (Base Camp, caves, or areas outside the species'
 *   movement graph) are left out: the ops are as the script had them.
 */
#include "chase.h"
#include "rf-util.h"

/*
 * Found per disc (src/patches/chase.ts), all of them or none: game_task's
 * area-change AI ops (06 route, 3F exit path), game_sub's day/night stage
 * twins, and the map's stages.
 */
extern const u8 rf_chase_op_route[] __attribute__((weak));
extern const u8 rf_chase_op_move[] __attribute__((weak));
extern const u16 rf_chase_stage_twins[] __attribute__((weak));
extern u8 *const rf_chase_stage_manager[] __attribute__((weak));
extern const u8 rf_chase_stage_lists[] __attribute__((weak));
extern const u8 rf_em_chunks[] __attribute__((aligned(4)));

#define MONSTER_ROUTE_MODE2 0x50a
#define MONSTER_AIM 0x5d0 /* f32 x, y, z: where its move is headed */
#define MONSTER_SUBSCRIPT_DEPTH 0x520
#define MONSTER_ROUTE_VARIANT 0x5f3
#define MOVE_ENTRY_BYTES 24 /* {u16 to, u16 npoints, ...} */
#define BFS_MAX 32
#define EM_RATHIAN 1

#define CHASERS 2
static rf_chaser chasers[CHASERS];

void rf_add_chaser(rf_chaser fn) {
  for (u32 k = 0; k < CHASERS; k++) {
    if (!chasers[k]) {
      chasers[k] = fn;
      return;
    }
  }
}

int rf_chase_found(void) { return rf_chase_op_move != 0; }

u32 rf_chase_stages(u16 *camp) {
  if (!rf_chase_found()) return 0;
  return rf_map_stages(rf_quest_map(rf_chase_stage_manager), rf_chase_stage_lists, camp);
}

static u16 stage_twin(u16 st) {
  if (st >= MAX_AREA || !rf_in_ram(rf_chase_stage_twins)) return st;
  const u16 t = rf_chase_stage_twins[st];
  return t == 0 || t >= MAX_AREA ? st : t;
}

int rf_chase_same_stage(u16 a, u16 b) {
  return a == b || (a < MAX_AREA && b < MAX_AREA && stage_twin(a) == b);
}

static const u8 *moves_table(const u8 *m) {
  const u8 *d = *(const u8 *const *)(rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_DATA);
  if (!rf_in_ram_words(d)) return 0;
  const u8 *mv = *(const u8 *const *)(d + DATA_MOVES);
  return rf_in_ram_words(mv) ? mv : 0;
}

static const u8 *find_moves_rec(const u8 *mv, u16 area) {
  for (u32 k = 0; k < 128; k++) {
    const u8 *rec = mv + k * 8;
    const s16 a = *(const s16 *)rec;
    if (a < 0) return 0;
    if (rf_chase_same_stage((u16)a, area)) return rec;
  }
  return 0;
}

static int moves_has_edge(const u8 *rec) {
  if (!rec) return 0;
  s16 cnt = *(const s16 *)(rec + 2);
  const u8 *ent = *(const u8 *const *)(rec + 4);
  if (cnt <= 0 || !rf_in_ram_words(ent)) return 0;
  if (cnt > 16) cnt = 16;
  for (s16 k = 0; k < cnt; k++) {
    if (*(const u16 *)(ent + k * MOVE_ENTRY_BYTES) < MAX_AREA) return 1;
  }
  return 0;
}

/* Shortest-path first hop from `from` to `goal` in the species' op 3F movement table, or 0xFFFF. */
static u16 moves_next_hop(const u8 *m, u16 from, u16 goal, int *in_graph) {
  *in_graph = 0;
  const u8 *mv = moves_table(m);
  if (!mv || !moves_has_edge(find_moves_rec(mv, from))) return 0xffff;
  *in_graph = 1;
  u16 q[BFS_MAX], hop[BFS_MAX];
  u32 head = 0, tail = 1;
  q[0] = from;
  hop[0] = 0xffff;
  while (head < tail) {
    const u16 u = q[head], h0 = hop[head];
    head++;
    const u8 *rec = find_moves_rec(mv, u);
    if (!rec) continue;
    s16 cnt = *(const s16 *)(rec + 2);
    const u8 *ent = *(const u8 *const *)(rec + 4);
    if (cnt <= 0 || !rf_in_ram_words(ent)) continue;
    if (cnt > 16) cnt = 16;
    for (s16 k = 0; k < cnt; k++) {
      const u16 to = *(const u16 *)(ent + k * MOVE_ENTRY_BYTES);
      if (to >= MAX_AREA) continue;
      const u16 fh = h0 == 0xffff ? to : h0;
      if (rf_chase_same_stage(to, goal)) return fh;
      u32 j = 0;
      while (j < tail && !rf_chase_same_stage(q[j], to)) j++;
      if (j == tail && tail < BFS_MAX) {
        q[tail] = to;
        hop[tail] = fh;
        tail++;
      }
    }
  }
  return 0xffff;
}

static const u8 *chunk_walks(const u8 *m) {
  const u8 *walks =
      *(const u8 *const *)(rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES + EM_CHUNK_WALKS);
  return rf_in_ram_words(walks) ? walks : 0;
}

/*
 * Iodrome and both Plesioths have Rathian's walks (em01's overlay, loaded or
 * not), though they only take exits: hers aren't those of a species with a
 * movement table.
 */
static int walks_borrowed(const u8 *m) {
  const u8 *walks = chunk_walks(m);
  if (!walks ||
      walks != *(const u8 *const *)(rf_em_chunks + EM_RATHIAN * EM_CHUNK_BYTES + EM_CHUNK_WALKS))
    return 0;
  const u8 *mv = moves_table(m);
  return mv && *(const s16 *)mv >= 0;
}

/* The species' own walks, 0 for none. */
static const u8 *species_walks(const u8 *m) { return walks_borrowed(m) ? 0 : chunk_walks(m); }

int rf_chase_exits_only(const u8 *m) { return !species_walks(m); }

static const u8 *walks_entries(const u8 *m) {
  const u8 *walks = species_walks(m);
  if (!walks) return 0;
  const u32 map = rf_quest_map(rf_chase_stage_manager);
  if (map >= 32) return 0;
  const u8 *ml = *(const u8 *const *)(walks + map * 4);
  if (!rf_in_ram_words(ml)) return 0;
  const u8 variant = m[MONSTER_ROUTE_VARIANT];
  for (u32 k = 0; k < 16; k++) {
    const u32 v = *(const u32 *)(ml + k * 8);
    if (v == 0xffffffffu || v == variant) {
      const u8 *ent = *(const u8 *const *)(ml + k * 8 + 4);
      return rf_in_ram_words(ent) ? ent : 0;
    }
  }
  return 0;
}

static const s16 *find_walks_nbrs(const u8 *entries, u16 area) {
  for (u32 k = 0; k < 32; k++) {
    const s16 a = *(const s16 *)(entries + k * 8);
    if (a < 0) return 0;
    if (rf_chase_same_stage((u16)a, area)) {
      const s16 *nbrs = *(const s16 *const *)(entries + k * 8 + 4);
      return rf_in_ram(nbrs) && !((u32)nbrs & 1) ? nbrs : 0;
    }
  }
  return 0;
}

/* Shortest-path first hop from `from` to `goal` in the species' op 06 walks graph, or 0xFFFF. */
static u16 walks_next_hop(const u8 *m, u16 from, u16 goal, int *in_graph) {
  *in_graph = 0;
  const u8 *entries = walks_entries(m);
  if (!entries || !find_walks_nbrs(entries, from)) return 0xffff;
  *in_graph = 1;
  u16 q[BFS_MAX], hop[BFS_MAX];
  u32 head = 0, tail = 1;
  q[0] = from;
  hop[0] = 0xffff;
  while (head < tail) {
    const u16 u = q[head], h0 = hop[head];
    head++;
    const s16 *nbrs = find_walks_nbrs(entries, u);
    if (!nbrs) continue;
    for (u32 k = 0; k < 8; k++) {
      if (nbrs[k] < 0) break;
      const u16 to = (u16)nbrs[k];
      if (to >= MAX_AREA) continue;
      const u16 fh = h0 == 0xffff ? to : h0;
      if (rf_chase_same_stage(to, goal)) return fh;
      u32 j = 0;
      while (j < tail && !rf_chase_same_stage(q[j], to)) j++;
      if (j == tail && tail < BFS_MAX) {
        q[tail] = to;
        hop[tail] = fh;
        tail++;
      }
    }
  }
  return 0xffff;
}

/*
 * Whether `goal` is reachable from `from` for this species: exact when the
 * species has a native walks or moves graph for `from`, and true on foreign
 * maps (event quests under roam.c) where neither table lists `from`, but for
 * one with borrowed walks: roam.c takes it to walk by them, and has no path.
 */
int rf_chase_reachable(const u8 *m, u16 from, u16 goal) {
  int in_walks = 0, in_moves = 0;
  if (walks_next_hop(m, from, goal, &in_walks) != 0xffff) return 1;
  if (moves_next_hop(m, from, goal, &in_moves) != 0xffff) return 1;
  return !in_walks && !in_moves && !walks_borrowed(m);
}

/* Whether `m` is actively leaving `area` (an in-progress op 3F path or op 06 mode 3 route). */
int rf_chase_leaving(const u8 *m, u16 area) {
  const u16 mode = *(const u16 *)(m + MONSTER_ROUTE_MODE);
  if (mode == MODE_MOVE && *(const u32 *)(m + MONSTER_3F_RESUME)) return 1;
  if (mode == MODE_AREA) {
    const u16 dest = *(const u16 *)(m + MONSTER_DEST_AREA);
    if (dest < MAX_AREA && !rf_chase_same_stage(dest, area)) return 1;
  }
  return 0;
}

/*
 * Resets a monster's AI to state 0 (as the game's own 0x09AC8A78 does) after
 * its current move, clearing any active route/3F path and sub-script stack.
 * State 0 is every species' root dispatcher; not over a reaction (0 then).
 */
int rf_chase_restart(u8 *m, u16 area) {
  const u32 root = *(const u32 *)(m + MONSTER_AI_ROOT);
  if ((m[MONSTER_RESUME_FLAGS] & MONSTER_REACTING) || !rf_in_ram((const void *)root) ||
      !rf_in_ram(*(const void *const *)root))
    return 0;
  const u32 script = (*(const u32 *const *)root)[0];
  if (!rf_in_ram((const void *)script)) return 0;
  *(u16 *)(m + MONSTER_AI_STATE) = 0;
  *(u32 *)(m + MONSTER_RESUME) = script;
  m[MONSTER_RESUME_FLAGS] = 0;
  m[MONSTER_SUBSCRIPT_DEPTH] = 0;
  *(u32 *)(m + MONSTER_3F_RESUME) = 0;
  *(u16 *)(m + MONSTER_ROUTE_MODE) = 0;
  *(u16 *)(m + MONSTER_ROUTE_MODE2) = 0;
  *(u16 *)(m + MONSTER_DEST_AREA) = area;
  *(u16 *)(m + MONSTER_ROUTE_GOAL) = 0xffff;
  return 1;
}

int rf_chase_has_exits(const u8 *m, u16 area) {
  const u8 *mv = moves_table(m);
  return mv && moves_has_edge(find_moves_rec(mv, area));
}

u16 rf_chase_exit(const u8 *m, u16 from, u16 goal) {
  const u8 *mv = moves_table(m);
  int in_moves = 0;
  /*
   * On a map it has no movement table for, roam.c's lookup supplies the path.
   * An area whose exits name no other (Khezu's) has a record: op 3F finds none
   * of them by an area.
   */
  if (!mv || !find_moves_rec(mv, from)) return goal;
  return moves_next_hop(m, from, goal, &in_moves);
}


void rf_chase_notice(u8 *m, u32 hi) {
  /* Being made aware ends a reaction's script: once it's over. */
  if (m[MONSTER_AWARE] != 1 && (m[MONSTER_RESUME_FLAGS] & MONSTER_REACTING)) return;
  const u8 *chunk = rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES;
  if (m[MONSTER_AWARE] != 1) {
    *(s16 *)(m + MONSTER_AWARE_TIMER) = *(const s16 *)(chunk + EM_CHUNK_AWARE);
    m[MONSTER_AWARE] = 1;
    m[MONSTER_RESUME_FLAGS] &= 0xc0;
  }
  m[MONSTER_ENGAGED] |= (u8)(1u << hi);
  *(s16 *)(m + MONSTER_ENGAGE_TIMER + hi * 2) = *(const s16 *)(chunk + EM_CHUNK_ENGAGE);
}

/* Put to sleep, paralysed, knocked out or in a trap. */
static int held_down(const u8 *m) {
  return m[MONSTER_AILMENT] || *(const s8 *)(m + MONSTER_IN_PIT) > 0 ||
         *(const s8 *)(m + MONSTER_IN_SHOCK) > 0;
}

/*
 * Whether `m` is at something its script has to see the end of: held down; in
 * the air, or taking off or landing, as without its route it never comes down.
 */
int rf_chase_busy(const u8 *m) {
  return held_down(m) || rf_chase_flying(m);
}

void rf_chase_route(u8 *m, u16 goal) {
  *(u16 *)(m + MONSTER_ROUTE_AREA) = goal;
  *(u16 *)(m + MONSTER_ROUTE_AREA2) = goal;
  *(u16 *)(m + MONSTER_DEST_AREA) = goal;
  *(u16 *)(m + MONSTER_ROUTE_GOAL) = 0xffff;
}

/* `stage` as this map has it, by day or by night: walks name each map's by day. */
static u16 stage_here(u16 stage) {
  u16 camp;
  const u32 n = rf_chase_stages(&camp);
  const u16 *stages =
      n ? *(const u16 *const *)(rf_chase_stage_lists + rf_quest_map(rf_chase_stage_manager) * 8) : 0;
  for (u32 k = 0; k < n; k++) {
    if (rf_chase_same_stage(stages[k], stage)) return stages[k];
  }
  return stage;
}

/*
 * The game lands a flight only where the area it's coming to is its goal.
 * Short of that it flies on, to the goal if that's next door, else to whichever
 * area lies most its way, never the one it came from. So with its goal alone
 * changed, as the hunter moved or its script had named another area, one bound
 * the other way flew right round the map to a hunter next door, and on and on
 * after one who kept moving. The area it's coming to is changed as well. Only
 * here: the other consoles are told of it as the next action starts, which is
 * as it crosses.
 */
void rf_chase_redirect(u8 *m, u16 goal) {
  u16 *to = (u16 *)(m + MONSTER_ROUTE_GOAL);
  if (*to >= MAX_AREA) return;
  int in_walks = 0;
  u16 hop = walks_next_hop(m, *(const u16 *)(m + UNIT_AREA), goal, &in_walks);
  if (hop != 0xffff) {
    hop = rf_chase_same_stage(hop, goal) ? goal : stage_here(hop);
    *(u16 *)(m + MONSTER_ROUTE_AREA) = hop;
    *(u16 *)(m + MONSTER_ROUTE_AREA2) = goal;
    *(u16 *)(m + MONSTER_DEST_AREA) = hop;
  }
  *to = goal;
}

/*
 * A monster on its way out of the area the hunter is in, as it had set off
 * after them before they came back, made to stay: left to go, it was out
 * before it could turn, and a hunter going after it crossed it over and over.
 *
 * One arriving isn't taken for one leaving: its path by op 3F is done with, or
 * its op 06 is to here, by the frame it's in its new area.
 *
 * One on foot (op 3F, by which none takes to the air; Daimyo and Shogun walk
 * by the group flyers fly by, so rf_chase_busy won't do) decides afresh after
 * the step it's at. One flying (op 06) needs a route to come down by, so
 * that's changed to this area: it turns at the map's edge and lands here.
 * Until it has turned, its goal says so (rf_chase_turning), and one brought
 * down before then decides afresh.
 *
 * Online, only the console that runs it turns it, and each action it starts
 * takes its route along. The others' copies are given this area to arrive in,
 * with no goal, as the game leaves one, or they would come in elsewhere.
 */
int rf_chase_recall(u8 *m, u16 area) {
  const u16 mode = *(const u16 *)(m + MONSTER_ROUTE_MODE);
  if (!m[MONSTER_CONTROLLED]) {
    const u16 dest = *(const u16 *)(m + MONSTER_DEST_AREA);
    if (mode != MODE_AREA || !rf_chase_flying(m) || held_down(m) || rf_chase_driven(m) ||
        dest >= MAX_AREA || rf_chase_same_stage(dest, area))
      return 0;
    rf_chase_route(m, area);
    return 1;
  }
  /*
   * One flying by its route to here has been turned, as one that comes in is in
   * another mode from its first frame here. Just handed over, it may have only
   * its destination changed, as above, and not the mark.
   */
  if (mode == MODE_AREA && rf_chase_flying(m) && !held_down(m) && !rf_chase_driven(m) &&
      *(const u16 *)(m + MONSTER_ROUTE_GOAL) == 0xffff &&
      rf_chase_same_stage(*(const u16 *)(m + MONSTER_DEST_AREA), area)) {
    rf_chase_route(m, area);
    *(u16 *)(m + MONSTER_ROUTE_GOAL) = area;
    return 1;
  }
  if (!(rf_chase_leaving(m, area) || rf_chase_downed(m)) || rf_chase_driven(m)) return 0;
  if (mode == MODE_AREA) {
    if (!rf_chase_busy(m)) return rf_chase_restart(m, area);
    if (held_down(m)) return 0;
    rf_chase_route(m, area);
    *(u16 *)(m + MONSTER_ROUTE_GOAL) = area;
    return 1;
  }
  if (held_down(m) || m[MONSTER_POSTURE] == POSTURE_AIR) return 0;
  return rf_chase_restart(m, area);
}

/*
 * Some moves in the air fly between places their species has listed for the
 * area it's in. A chase takes it to areas it has none for, where the game
 * gives them a corner of the map (EU em01 0x09D2E614) and tells no other
 * console: there they flew on to the last place. So does it here.
 */
#define NO_PLACE 0x447a0000 /* 1000.0f, both ways */
static struct {
  u32 at[3];
  u16 area;
  u8 type;
  u8 known; /* `at` is of this area, not left from the one before */
} aims[MANAGER_SLOTS];

void rf_chase_aim(u8 *m) {
  const u32 slot = m[UNIT_SLOT];
  if (slot >= MANAGER_SLOTS) return;
  u32 *at = (u32 *)(m + MONSTER_AIM);
  const u16 area = *(const u16 *)(m + UNIT_AREA);
  const int other = rf_monster_is_new(slot) || aims[slot].type != m[UNIT_TYPE];
  if (other || aims[slot].area != area) aims[slot].known = 0;
  aims[slot].area = area;
  aims[slot].type = m[UNIT_TYPE];
  const int none = at[0] == NO_PLACE && at[2] == NO_PLACE;
  for (u32 k = 0; k < 3; k++) {
    if (none && aims[slot].known) at[k] = aims[slot].at[k];
    if (at[k] == aims[slot].at[k]) continue;
    aims[slot].at[k] = at[k];
    if (!none && !other) aims[slot].known = 1;
  }
}

/*
 * An aware and engaged monster's AI put back to its first state goes into the
 * fight, or sets off. Left alone, one that was roaming when it was made aware,
 * or as it arrived, roamed on for up to half a minute, and one on its way to
 * another area went there first. One already on its way to the hunter goes
 * on, and one in the air lands first. One underground needn't come up: its
 * script digs on from there (seen live on Diablos, Monoblos, Cephadrome and
 * Shogun Ceanataur, cut short mid-dig).
 */
int rf_chase_decide(u8 *m, u16 goal) {
  const u16 area = *(const u16 *)(m + UNIT_AREA);
  const u8 posture = m[MONSTER_POSTURE], group = m[UNIT_ACTION_GROUP];
  if (rf_chase_busy(m)) return 0;
  if (area != goal && rf_chase_leaving(m, area)) {
    const u16 mode = *(const u16 *)(m + MONSTER_ROUTE_MODE);
    /*
     * An explicit area is changed to the hunter's by the chase. Op 3F keeps
     * its exit as the map's time of day has it, the table as either.
     */
    const u16 exit = rf_chase_exit(m, area, goal);
    if (mode == MODE_AREA ||
        (exit < MAX_AREA && rf_chase_same_stage(exit, *(const u16 *)(m + MONSTER_DEST_AREA))))
      return 1;
  }
  if (!rf_chase_restart(m, area)) return 0;
  /*
   * Some stand about in one long move, which nothing needs it to finish. One
   * limping may be asleep in its nest: it wakes in its own time, or to a hit.
   */
  if (!posture && !group && !m[MONSTER_LIMP]) m[MONSTER_THINK] = 1;
  return 1;
}

/*
 * The dromes, Blangonga, Bulldrome, Diablos and Monoblos, once aware, stand
 * about where they are without a call; the others leave on their area time.
 * Not called as well: a script may answer only in some maps' areas (Daimyo
 * Hermitaur's, the Jungle's), and wander where it is in the rest.
 */
#define EM_CHUNK_CALLS 0x152 /* s8: the set of reasons it's called to move on with, 0 for none */
#define CALLS_DROMES 4
#define CALL_REASON 1 /* the game's one reason for them (its table, EU 0x09BCCA88) */
u8 rf_chase_call_reason(const u8 *m) {
  const u8 *chunk = rf_em_chunks + m[UNIT_TYPE] * EM_CHUNK_BYTES;
  return chunk[EM_CHUNK_CALLS] == CALLS_DROMES ? CALL_REASON : 0;
}

/*
 * Hook 8 on AI op 06 (route) and op 3F (exit path): redirects a chasing
 * monster's area choice at the exact moment its AI picks where to go.
 */
static void op_call(u8 *p) {
  struct rf_menu *c = (struct rf_menu *)p;
  if (c->handled) return;
  const int is_route = c->game == rf_chase_op_route;
  const int is_move = c->game == rf_chase_op_move;
  if (!is_route && !is_move) return;
  u8 *m = (u8 *)c->args[0];
  const u8 *pc = (const u8 *)c->args[1];
  if (!rf_in_ram_words(m) || !rf_in_ram(pc) || *(const s16 *)(m + UNIT_HP) <= 0) return;
  u16 goal = 0xffff;
  u32 k = 0;
  while (k < CHASERS && chasers[k] && !chasers[k](m, is_move, &goal)) k++;
  if (k == CHASERS || !chasers[k]) return;
  const u16 area = *(const u16 *)(m + UNIT_AREA);
  if (area == goal) return;
  if (is_move) {
    const u16 hop = rf_chase_exit(m, area, goal);
    if (hop == 0xffff) return;
    u8 copy[3] = {(u8)(hop >> 8), (u8)hop, pc[2]};
    const u8 *next = (const u8 *)rf_forward(c, c->args[0], (u32)copy, c->args[2], c->args[3]);
    u32 *resume = (u32 *)(m + MONSTER_3F_RESUME);
    if (*resume >= (u32)copy && *resume <= (u32)copy + sizeof copy)
      *resume = (u32)pc + (*resume - (u32)copy);
    if (next >= copy && next <= copy + sizeof copy) next = pc + (next - copy);
    c->result = (s32)next;
    c->handled = 1;
    return;
  }
  /* op 06: only intercept mode 3 (explicit area route). */
  if (pc[0] != MODE_AREA) return;
  int in_walks = 0;
  if (walks_next_hop(m, area, goal, &in_walks) == 0xffff && in_walks) return;
  *(u16 *)(m + MONSTER_CAME_FROM) = 0xffff;
  u8 copy[4] = {MODE_AREA, pc[1], (u8)(goal >> 8), (u8)goal};
  const u8 *next = (const u8 *)rf_forward(c, c->args[0], (u32)copy, c->args[2], c->args[3]);
  if (next >= copy && next <= copy + sizeof copy) next = pc + (next - copy);
  c->result = (s32)next;
  c->handled = 1;
}

void rf_chase_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_chase_found()) rf_on(RF_HOOK_MENU, op_call);
}
