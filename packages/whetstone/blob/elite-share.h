/* Between elite.c and elite-share.c, which is in the blob only with online play. */
#ifndef RF_ELITE_SHARE_H
#define RF_ELITE_SHARE_H
#include "rf.h"

/* elite.c's: the round this hunter's own quests are rolled in. */
u32 rf_elite_round(void);
/* elite.c's: the band behind the quest's name on its card, where quest `id` has an elite in `round`. */
void rf_elite_band(u32 id, u32 round);
/*
 * elite-share.c's: the round of the hunter whose quest this one has taken; 0
 * if it's their own, offline, or while that hunter hasn't been heard.
 */
__attribute__((weak)) u32 rf_elite_party_round(void);
/* Whether it may be another hunter's: online, in the Gathering Hall or on its quests. */
__attribute__((weak)) int rf_elite_party(void);

#endif
