/*
 * Guild perks: Poogie's Pen (part of guild.perks), the island of Poogie's
 * luck. Its eight perks are found in the chart by name, owned by their bit in
 * the save's `poogie_perks` (rf.h), not `perks`, each
 * gated by Bonded: hunts cleared after a happy pet, which poogie.c counts in
 * the save's Whetstone data. The effects are poogie.c's (Poogie's luck,
 * `poogie.enabled`), which reads the perks' bits itself; here the chart only
 * asks it which it can do, so a disc without Poogie's luck shows them as
 * "Not in yet".
 */
static const char *const poogie_names[RF_POOGIE_PERK_COUNT] = {
    [RF_POOGIE_PEN] = "Poogie's Pen",       [RF_POOGIE_RARE] = "Rare Scent",
    [RF_POOGIE_TRUFFLE] = "Truffle Hunter", [RF_POOGIE_BELLY] = "Belly Rub",
    [RF_POOGIE_GENTLE] = "Gentle Hands",    [RF_POOGIE_LINGERING] = "Lingering Luck",
    [RF_POOGIE_FAITHFUL] = "Faithful Friend", [RF_POOGIE_DEVOTION] = "Poogie's Devotion",
};

static int poogie_same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

/* Which Poogie perk `p` is, by its name, or -1. */
static s32 poogie_perk(u32 p) {
  if (p == ROOT) return -1;
  for (u32 k = 0; k < RF_POOGIE_PERK_COUNT; k++) {
    if (poogie_same(perks[p].name, poogie_names[k])) return (s32)k;
  }
  return -1;
}

static int poogie_built(u32 p) {
  const s32 k = poogie_perk(p);
  return k >= 0 && rf_poogie_can && (rf_poogie_can() >> k) & 1;
}

/* Bonded's progress, from the save (the design board has its own). */
static int poogie_progress(const gate_t *g, u32 *out) {
  if (g->kind != G_MILESTONE || g->what != CT_POOGIE_BONDED) return 0;
  *out = data->poogie_bonded;
  return 1;
}
