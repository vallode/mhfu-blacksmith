/*
 * Hunter's Pact's island (included by perks.c): perks for randomfu's pact
 * (pact.enabled), bought like the rest and gated by what the pact counts in
 * the save's Whetstone data: pacts kept by weight (`pact_marks`) and
 * jackpots kept (`pact_jackpots`). randomfu's pact.c counts them, at a
 * completed quest's rewards, and reads the owned perks through
 * rf_pact_perks(). What each does is pact.c's.
 *
 * The island is there only where the pact is: pact.c's rf_pact_init is
 * linked on a disc with it (weak, so 0 otherwise). Without it, its perks,
 * land, marks and routes aren't drawn, the cursor doesn't stop on them and
 * the chart doesn't reach them. Its perks come last in the tree, and its
 * land and marks last in theirs (perks-chart.h, PACT_*).
 */
__attribute__((weak)) void rf_pact_init(u32 reason, u8 *save);
static int pact_on(void) { return rf_pact_init != 0; }
static int pact_perk(u32 p) { return p >= PACT_FIRST && p < PACT_FIRST + PACT_PERKS; }
static int pact_built(u32 p) { return pact_perk(p) && pact_on(); }
/* Whether the pact's island lets the chart show perk `p` (perks.c's shown adds the fog). */
static int pact_shown(u32 p) { return !pact_perk(p) || pact_on(); }

/* A pact milestone's count, from the save (the design board makes its own up). */
static int pact_progress(const gate_t *g, u32 *out) {
  if (g->kind != G_MILESTONE) return 0;
  if (g->what == CT_PACT_MARKS) *out = data->pact_marks;
  else if (g->what == CT_PACT_JACKPOTS) *out = data->pact_jackpots;
  else return 0;
  return 1;
}

u32 rf_pact_perks(void) {
  u32 m = 0;
  if (!data) return 0;
  for (u32 k = 0; k < PACT_PERKS; k++) m |= (u32)owned(PACT_FIRST + k) << k;
  return m;
}
