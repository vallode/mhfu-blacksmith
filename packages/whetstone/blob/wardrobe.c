/*
 * Wardrobe spike (testing only, ModsOptions.wardrobeSpike): the local hunter
 * is drawn in a fixed layered look while the real armour stays worn.
 *
 * Every question the game asks about a hunter's armour model goes through six
 * EBOOT getters, two families:
 *
 * - by player record, (players, n, part): model() (the model ID), equipped
 *   has_model() (whether the piece has a model) and its row byte getter;
 *   record n is players + 0x30 + n * 0x8C, its armour IDs at +0x3E (legs),
 *   +0x4A (head), +0x56 (chest), +0x62 (arms), +0x6E (waist), sex at +0x10;
 * - by save, (save, part, ...): saved_model(), saved has_model() and its row
 *   byte getter; the character at save + 0x4A0, the IDs at +0x2E, +0x3A,
 *   +0x46, +0x52, +0x5E, sex at +0x13.
 *
 * Entry hooks on all six (rf_hook14 for the first family, rf_hook15 for the
 * second) point the getter's first argument at a shadow copy of the record
 * or character with the layered IDs written in, so every caller (the EBOOT's
 * part loader, the head ID cache's writers, lobby_task's town builder,
 * game_sub, arcade_task) sees the same look and nothing needs hooking per
 * call. A layered piece without a model for the hunter's sex is skipped: the
 * real piece stays. Only the local hunter's record (players +0x28) changes.
 */
#include "rf.h"

extern u8 *const rf_wardrobe_players[]; /* the players table's global (the save struct) */
extern const u8 rf_wardrobe_legs[];     /* armour model tables, 40-byte rows: male u16, female u16 */
extern const u8 rf_wardrobe_head[];
extern const u8 rf_wardrobe_chest[];
extern const u8 rf_wardrobe_arms[];
extern const u8 rf_wardrobe_waist[];

#define PARTS 6 /* 0 legs, 1 face, 2 head, 3 chest, 4 arms, 5 waist */
#define ROW 40
#define OWN 0x28
#define CHARACTER 0x4a0
#define CHARACTER_BYTES 0x80
#define RECORD_SEX 0x10
#define SAVED_SEX 0x13

/* The fixed look: Guardian Boots (male only), Mafumofu Hood, Rathalos Mail (Blademaster), Kut-Ku Guards (Gunner), Helper Skirt (female only). */
static const u16 look[PARTS] = {52, 0, 252, 32, 20, 54};
static const u8 record_id[PARTS] = {0x3e, 0, 0x4a, 0x56, 0x62, 0x6e};
static const u8 saved_id[PARTS] = {0x2e, 0, 0x3a, 0x46, 0x52, 0x5e};

static u8 shadow_record[PLAYER_BYTES] __attribute__((aligned(4)));
static u8 shadow_character[CHARACTER_BYTES] __attribute__((aligned(4)));

static const u8 *table(u32 part) {
  switch (part) {
  case 0: return rf_wardrobe_legs;
  case 2: return rf_wardrobe_head;
  case 3: return rf_wardrobe_chest;
  case 4: return rf_wardrobe_arms;
  case 5: return rf_wardrobe_waist;
  }
  return 0;
}

/* Whether piece `id` of `part` has a model for `sex` (0 male, 1 female). */
static int fits(u32 part, u32 id, u32 sex) {
  const u8 *t = table(part);
  return t && id && *(const u16 *)(t + id * ROW + (sex ? 2 : 0)) != 0;
}

static void layer(u8 *to, const u8 *ids, u32 sex) {
  for (u32 p = 0; p < PARTS; p++)
    if (look[p] && fits(p, look[p], sex)) *(u16 *)(to + ids[p]) = look[p];
}

/* model(), has_model(players, n, part) and the row byte getter: $a0 players, $a1 n. */
void rf_hook14(u32 *r) {
  u8 *players = *rf_wardrobe_players;
  if (!players || (u8 *)r[0] != players) return;
  const u32 n = r[1] & 0xff;
  if (n != players[OWN]) return;
  const u32 *from = (const u32 *)(players + PLAYERS_FIRST + n * PLAYER_BYTES);
  u32 *to = (u32 *)shadow_record;
  for (u32 k = 0; k < PLAYER_BYTES / 4; k++) to[k] = from[k];
  layer(shadow_record, record_id, shadow_record[RECORD_SEX]);
  r[0] = (u32)shadow_record - PLAYERS_FIRST - n * PLAYER_BYTES;
}

/* saved_model(), saved has_model(save, part) and its row byte getter: $a0 the save. */
void rf_hook15(u32 *r) {
  u8 *save = *rf_wardrobe_players;
  if (!save || (u8 *)r[0] != save) return;
  const u32 *from = (const u32 *)(save + CHARACTER);
  u32 *to = (u32 *)shadow_character;
  for (u32 k = 0; k < CHARACTER_BYTES / 4; k++) to[k] = from[k];
  layer(shadow_character, saved_id, shadow_character[SAVED_SEX]);
  r[0] = (u32)shadow_character - CHARACTER;
}
