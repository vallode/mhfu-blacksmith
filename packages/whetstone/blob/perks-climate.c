/*
 * The climate Native perks: Desert Native, Volcano Native and Snowy Mountains
 * Native. None is built for now: their effect on heat and cold isn't known.
 *
 * An earlier audit took the hunter's +0x55C, +0x67C and +0x67D for climate
 * fields and zeroed them every quest frame. They are the gunner's loaded
 * shot/coating type (+0x55C), the rounds loaded in its clip (+0x67C) and the
 * clip's capacity (+0x67D), so zeroing them emptied a bowgun's clip and did
 * nothing to heat or cold. The real heat and cold mechanism isn't known yet;
 * this writes nothing, and owned bits stay as they are for old saves.
 *
 * Native: climate_built() returns 0, so built() reports all three unbuilt
 * and they aren't for sale. The Acclimation perks are in
 * blob/perks-acclimation.c.
 */

/* Whether the climate Native perk `p` is built: never for now. */
static int climate_built(u32 p) {
  (void)p;
  return 0;
}
