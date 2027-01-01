/* A Dire monster's scars (dire.c), for what wraps the monsters' draws (wounds.c). */
#ifndef RF_DIRE_H
#define RF_DIRE_H

/* Round what a patch adds to a monster's commands: what draws them again leaves it out. */
#define DIRE_BEGIN 0x00d12e01
#define DIRE_END 0x00d12e02

/* Whether manager slot k's monster is Dire (elite.c), also once it's slain. */
__attribute__((weak)) int rf_elite_slot(u32 k);
/* Before the frame's draws: gets the scars of a Dire monster here from the disc; none on is no quest. */
__attribute__((weak)) void rf_dire_frame(int on, u16 area);
/* Whether manager slot k's monster has scars to draw. */
__attribute__((weak)) int rf_dire_scarred(u32 k, const u8 *m);
/* Its commands this frame, from `from` to `to`, given its scars: where they end now. */
__attribute__((weak)) u32 *rf_dire_drawn(const u8 *m, u32 *from, u32 *to);

#endif
