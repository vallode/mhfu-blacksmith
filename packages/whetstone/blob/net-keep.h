/*
 * One login from place to place (net-keep.c), as village-ghosts.c uses it.
 * docs/village-join.md, "One login", has why.
 */
#ifndef RF_NET_KEEP_H
#define RF_NET_KEEP_H
#include "rf.h"

/* Starts over, as the blob is read in: a login kept before it ends. */
void rf_keep_init(void);
/* A call of hook 8's, from village-ghosts.c's callback: answered if it's one of the net code's that a kept login spares. */
void rf_keep_call(struct rf_menu *m);
/* Once a frame. `wanted`: someone will have the net again soon; else a kept login ends. */
void rf_keep_frame(u32 wanted);
/* The village's net, which has left its group, stays logged in for the hall's: 0 if it can't, and has to go down. */
u32 rf_keep_now(void);
/* A kept login ends, and its libraries go down. 0 if there was none. */
u32 rf_keep_end(void);
/* Whether the net that's up came up on a kept login, so it needn't wait for one. */
u32 rf_keep_used(void);

/* village-ghosts.c's: whether its net is down, so what the net code does is the game's own. */
u32 rf_ghost_net_off(void);
#endif
