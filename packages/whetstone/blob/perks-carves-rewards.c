/*
 * Guild perks: carving (guild.perks). A "<Monster> Trophy" gives its monster
 * one more carve, its subspecies and rare species too.
 *
 * The game builds a carve spot as a 0x20-byte record and registers it with
 * register_spot(quest, spot, position) (EU 0x0886CC24). That is where a spot
 * is copied into the 20-spot global array and where Carving Celebrity and
 * Felyne Dismantle add to the carves left (spot + 0x12, u16). The record
 * names its reward list by pointer number (spot + 0x10, u16) and its kind
 * (spot + 0x14, u16; 2 is a monster body or tail carve).
 *
 * The body carves register from game_task and the tail from game_sub; their
 * calls go through hook 8, so the blob sees the spot first. For a kind-2 spot
 * whose pointer number belongs to an owned Trophy perk's monster, it adds one
 * to the carves left before making the game's call. The pointer-number to
 * species table is built per disc (rf_perks_carves_species).
 *
 * What it found (EU; JP (FUC) is the same code at other addresses): body
 * and tail call register_spot with a fully set-up spot record: the pointer
 * number at +0x10, the count at +0x12 and the kind 2 at +0x14. Every
 * bodytailshiny pointer and every code-picked carve pointer belongs to one
 * species (src/patches/perks-carves-rewards.ts).
 *
 * Not built: Fortune (the picker is Poogie's, rf_hook5), Hoard (a quest
 * reward needs the quest's rank and reward tables), and Lore and the Field
 * Guides (no save state proves the carve animation releases the hunter
 * sooner).
 */
#include "rf.h"

/* Found per disc (src/patches/perks.ts). */
extern const u8 rf_perks_carves_rewards[];      /* 1 when this track's hooks are in, else 0 */
extern const u8 rf_perks_carves_rewards_site[]; /* the first register_spot call's site */
extern const u8 rf_perks_carves_species[] __attribute__((weak)); /* the pointer number's species (1088); none when not found */
#define CARVES_REWARDS_CALLS 5                  /* game_task's four, game_sub's one */

/* A spot record (the game's), and its kind for a monster body or tail carve. */
#define SPOT_POINTER 0x10
#define SPOT_COUNT 0x12
#define SPOT_KIND 0x14
#define CARVE_SPOT 2

/* A Trophy perk: its monster's hunt counter, its name. */
static int trophy(u32 p) {
  const gate_t *g = &perks[p].gate[0];
  return p != ROOT && g->kind == G_MILESTONE && g->what >= CT_HUNT_BULLDROME &&
         g->what <= CT_HUNT_UKANLOS && ends_with(perks[p].name, " Trophy");
}
static int carves_rewards_built(u32 p) {
  return (u32)rf_perks_carves_rewards == 1 && trophy(p);
}
/* Whether an owned Trophy perk covers `species`. */
static int trophy_covers(u32 species) {
  for (u32 p = 1; p < PERKS; p++) {
    if (!trophy(p) || !owned(p)) continue;
    const u8 *row = hunt_species[perks[p].gate[0].what];
    for (u32 k = 0; k < HUNT_SPECIES; k++) {
      if (row[k] == species) return 1;
    }
  }
  return 0;
}

/* The small monsters' emIDs (data/monsters), a bit each. */
static const u32 small_mask[3] = {
    (1u << 3) | (1u << 4) | (1u << 5) | (1u << 9) | (1u << 12) | (1u << 13) | (1u << 16) |
        (1u << 19) | (1u << 23) | (1u << 24) | (1u << 25) | (1u << 30),
    (1u << (34 - 32)) | (1u << (35 - 32)) | (1u << (56 - 32)) | (1u << (57 - 32)) |
        (1u << (61 - 32)) | (1u << (62 - 32)) | (1u << (63 - 32)),
    (1u << (66 - 64)) | (1u << (69 - 64)) | (1u << (70 - 64)) | (1u << (73 - 64)),
};
static int small_species(u32 em) { return em < 96 && (small_mask[em >> 5] >> (em & 31)) & 1; }

/*
 * A carves-rewards call: before the game registers a carve spot, add one
 * carve if a Trophy perk covers its monster, then make the game's call.
 * Returns 1 when the call was one of ours.
 */
static int carves_rewards_call(struct rf_menu *m) {
  const u32 site = (u32)rf_perks_carves_rewards_site;
  if (m->site < site || m->site >= site + CARVES_REWARDS_CALLS) return 0;
  if (m->handled) return 1;
  if ((u32)rf_perks_carves_rewards == 1) {
    u8 *spot = (u8 *)m->args[1];
    if (spot && *(const u16 *)(spot + SPOT_KIND) == CARVE_SPOT) {
      const u16 pointer = *(const u16 *)(spot + SPOT_POINTER);
      const u8 species = pointer < 1088 ? rf_perks_carves_species[pointer] : 0;
      u32 more = species && trophy_covers(species);
      /* Efficient Carving (perks-starter.c): one more from a small monster. */
      if (species && small_species(species) && starter_has(ST_CARVING)) more++;
      if (more) *(u16 *)(spot + SPOT_COUNT) = (u16)(*(const u16 *)(spot + SPOT_COUNT) + more);
    }
  }
  const u32 *a = m->args;
  m->result = (s32)rf_call8(m->game, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
  m->handled = 1;
  return 1;
}
