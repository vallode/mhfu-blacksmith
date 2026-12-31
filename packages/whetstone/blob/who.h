/*
 * Who a hunter on screen is: the unit in a unit slot, a unit's MAC on the
 * network, and the hunter whose quest name plate is being drawn. Shared by
 * the features that show something per hunter online (hunter-marks.c,
 * signal-bars.c, away.c). Their patch spreads `findWho(game)`'s externs
 * (src/patches/hunter-marks.ts) into theirs; the shadows (monster-shadows.c), which only ask
 * for `rf_who_unit`, give `rf_who_units` alone (`findUnits`, src/patches/extra-hunter.ts).
 *
 * A unit's player number (+0x1E6) gives the player's record (players + 0x30
 * + n × 0x8C), whose hunter ID (+0x81) is matched against the net manager's
 * members, whose first 6 bytes are the MAC; the local hunter's is the
 * caller's own (sceNetGetLocalEtherAddr's).
 *
 * Out of line (not inlined at each call), so an object that calls them from
 * two places carries one copy.
 *
 * A quest's name plate draws its weapon icon with a coloured sprite routine,
 * `sprite(hud, x, y, r, g, b, sprite, 0)`, the colour read from `$s0`: the
 * plate's colour table plus (player & 3) × 4. The plate's unit is in no
 * register hook 8 keeps, so it's the one hunter in the unit table whose
 * player number gives that colour; with two (a hall of six has players 4
 * and 5), neither is told.
 */
#ifndef RF_WHO_H
#define RF_WHO_H

#include "rf-util.h"

extern u8 *const rf_who_players[]; /* the players table's global */
extern u8 *const rf_who_units[];   /* the unit manager's global */
extern u8 *const rf_who_members[]; /* the net manager's global: the hall's members */
extern const u8 rf_who_plate_colours[]; /* the plate's colour table: 4 bytes a player, by number & 3 */

#define WHO_PLATE_COLOURS 4

/* The unit in unit slot `slot`, or 0. */
__attribute__((noinline, unused)) static const u8 *rf_who_unit(u32 slot) {
  u8 *units = *rf_who_units;
  return units && slot < PLAYERS_COUNT ? ((u8 **)(units + UNITS_SLOTS))[slot] : 0;
}

/* The MAC of the hunter whose unit this is (`own` for the local one's); 0 if it can't be told. */
__attribute__((noinline, unused)) static const u8 *rf_who_mac(const u8 *unit, const u8 *own) {
  static const u16 lists[] = NET_MEMBER_LISTS;
  u8 *players = *rf_who_players, *net = *rf_who_members;
  if (!unit || !players) return 0;
  const u32 n = *(const u16 *)(unit + HUNTER_INDEX);
  if (n >= PLAYERS_COUNT) return 0;
  if (n == players[SAVE_HUNTER]) return own;
  const u8 *id = players + PLAYERS_FIRST + n * PLAYER_BYTES + PLAYER_ID;
  for (u32 l = 0; net && l < sizeof lists / sizeof *lists; l++) {
    for (u32 m = 0; m < NET_MEMBERS; m++) {
      const u8 *member = net + lists[l] + m * NET_MEMBER_BYTES;
      u32 any = 0; /* a member there at all: its MAC */
      for (u32 b = 0; b < 6; b++) any |= member[b];
      if (any && rf_same(member + NET_MEMBER_RECORD + PLAYER_ID, id, PLAYER_ID_BYTES)) return member;
    }
  }
  return 0;
}

/*
 * The hunter whose quest name plate has this colour (`$s0`): the only active
 * hunter in the unit table whose player number gives it; 0 if none or more,
 * or if it isn't a plate colour at all.
 */
__attribute__((noinline, unused)) static const u8 *rf_who_plate_unit(u32 colour) {
  const u32 at = colour - (u32)rf_who_plate_colours;
  if (at % WHO_PLATE_COLOURS || at / WHO_PLATE_COLOURS >= 4) return 0;
  const u8 *found = 0;
  for (u32 slot = 0; slot < PLAYERS_COUNT; slot++) {
    const u8 *unit = rf_who_unit(slot);
    if (!unit || !(unit[UNIT_FLAGS] & 1) || unit[UNIT_TYPE] == TYPE_COMRADE) continue;
    if ((*(const u16 *)(unit + HUNTER_INDEX) & 3) != at / WHO_PLATE_COLOURS) continue;
    if (found) return 0;
    found = unit;
  }
  return found;
}

#endif
