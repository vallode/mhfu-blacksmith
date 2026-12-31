/*
 * The Bestiary's monster HUD perks (part of guild.perks): Sighting, Tracks and
 * Captor, for a monster, its subspecies and rare species.
 *
 * - Sighting: the monster's map icon shows for the quest's first 10 seconds,
 *   as if Psychoserum were drunk. Tracks: the same for the whole quest.
 *   Both answer the map's per-monster test (EBOOT, (hud, monster)) with 1
 *   for the species while the perk is owned, leaving the game's own test
 *   alone otherwise (the monster must be active; it shows in any area, as
 *   Psychoserum does).
 * - Captor: the monster's map icon pulses when it can be captured, as
 *   Capture Guru makes it, for the species whose perk is owned. The game
 *   only asks the Capture Guru skill test (has_skill(hunter, 0x5A)) once
 *   its own capture check said yes, so answering 1 there shows exactly when
 *   it can be captured; the monster is the calling routine's $s0.
 *
 * The quest's clock (the HUD's +0x1230, ticks left) tells a new quest when
 * it jumps up, and a quest load starts Sighting over too. The first
 * SIGHTING_FRAMES quest frames the game isn't paused are Sighting's.
 *
 * Vitals and the Bestiary's name are not built: a name per species needs a
 * table of names the blob doesn't have yet, and Vitals would draw its own
 * gauge in a place the HUD's own monster health gauge already suits.
 */
#include "rf.h"

/* Found per disc (src/patches/perks-monster-hud.ts); missing means not built. */
__attribute__((weak)) extern const u8 rf_perks_monster_hud_site[]; /* the calls' first site: the map's three, then the capture check */
__attribute__((weak)) extern const u8 rf_perks_monster_hud[];      /* 1 when the game's map and capture code was found */

/* The map's per-monster test, called for each monster by each map view. */
#define MAP_CALLS 3
/* A monster: active, its area and species. */
/* The HUD's hunter and the quest's clock (ticks left). */
/* 10 seconds, at the quest's 30 frames a second. */
#define SIGHTING_FRAMES 300
/* The lowest s32 a quest clock can be: every quest's time is above it. */
#define QUEST_TIME_LOWEST ((s32)0x80000000u)

static u32 quest_frame;
static s32 last_time;

/* A perk of the track: a hunt counter gate in `track`. */
static int monster_hud_named(u32 p, u32 track) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE && g->what >= CT_HUNT_BULLDROME &&
         g->what <= CT_HUNT_UKANLOS && in_track(p, track);
}
/* Whether an owned track perk with this name covers `species`. */
static int monster_hud_covers(u32 species, u32 track) {
  for (u32 p = track_first(track); p; p = track_next[p]) {
    if (!monster_hud_named(p, track) || !owned(p)) continue;
    const u8 *row = hunt_species[perks[p].gate[0].what];
    for (u32 k = 0; k < HUNT_SPECIES; k++) {
      if (row[k] == species) return 1;
    }
  }
  return 0;
}
/* Sighting's 10 seconds, or Tracks for the whole quest. */
static int monster_hud_shown(u32 species) {
  if (monster_hud_covers(species, TRACKS)) return 1;
  return quest_frame < SIGHTING_FRAMES && monster_hud_covers(species, SIGHTING);
}
/* The map's condition: the monster is active and the HUD shows a hunter. */
static int monster_hud_on_map(const u8 *hud, const u8 *monster) {
  const u8 *hunter = *(const u8 *const *)(hud + HUD_HUNTER);
  if (!hunter) return 0;
  return (monster[UNIT_FLAGS] & 1) != 0;
}
/*
 * Whether Sighting or Tracks has the monster on the map: they answer at the
 * map's own calls, so asking its test directly leaves them out (hud-show.c).
 */
int rf_perks_on_map(const u8 *hud, const u8 *monster) {
  return (u32)rf_perks_monster_hud == 1 && monster_hud_on_map(hud, monster) &&
         monster_hud_shown(monster[UNIT_TYPE]);
}

/* The map's test and the capture icon's skill check, when their sites come. */
static int monster_hud_call(struct rf_menu *m) {
  if ((u32)rf_perks_monster_hud != 1) return 0;
  const u32 site = (u32)rf_perks_monster_hud_site;
  if (m->site >= site && m->site < site + MAP_CALLS) {
    u8 *hud = (u8 *)m->args[0];
    u8 *monster = (u8 *)m->args[1];
    /* Answered already: the Hunter's Pact's Cloaked hides it (pact-cloak.c). */
    if (m->handled) return 1;
    if (hud && monster && rf_perks_on_map(hud, monster)) {
      m->result = 1;
      m->handled = 1;
    }
    return 1;
  }
  if (m->site == site + MAP_CALLS) {
    /* The icon colour routine's $s0: the monster it is drawing. */
    u8 *monster = m->s0;
    if (monster && monster_hud_covers(monster[UNIT_TYPE], CAPTOR)) {
      m->result = 1;
      m->handled = 1;
    }
    return 1;
  }
  return 0;
}

/* The track's perks that are in, on a disc whose code was found. */
static int monster_hud_built(u32 p) {
  if ((u32)rf_perks_monster_hud != 1) return 0;
  return monster_hud_named(p, SIGHTING) || monster_hud_named(p, TRACKS) ||
         monster_hud_named(p, CAPTOR);
}

/* A quest load starts Sighting's 10 seconds over, whatever the quest's clock. */
static void monster_hud_loaded(u8 *arg) {
  (void)arg;
  quest_frame = 0;
  last_time = QUEST_TIME_LOWEST;
}

/*
 * Every quest frame: a new quest's clock jumped up, and the frame it is on.
 * Paused or while the Hunter's Pact window is open (including online when
 * another hunter isn't in the vote and the game doesn't pause), the map is
 * hidden or the hunter is choosing, so those frames don't count.
 */
static void monster_hud_frame(u8 *hud) {
  if (!hud) return;
  const s32 time = *(s32 *)(hud + HUD_QUEST + QUEST_TIME);
  if (rf_clock_restarted(time, last_time)) quest_frame = 0;
  last_time = time;
  if (quest_frame < SIGHTING_FRAMES && rf_played(save) && !(rf_pact_open && rf_pact_open())) {
    quest_frame++;
  }
}

static void monster_hud_init(void) {
  rf_on(RF_HOOK_QUEST_FRAME, monster_hud_frame);
  rf_on(RF_HOOK_QUEST_LOAD, monster_hud_loaded);
}
