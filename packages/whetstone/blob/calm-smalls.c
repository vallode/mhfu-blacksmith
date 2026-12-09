/*
 * Small monsters near a large one: while a living large monster is in their
 * area, the small monsters Whetstone made more aggressive behave as in the
 * game again. Two things made them so, and each part here undoes one:
 *
 * - Monster aggression's odds. Some small monsters' AI is a large one's too
 *   (Blangos run Blangonga's), so the script can't just be changed back: on
 *   the AI's call for a weighted choice (`80 00 N`), a small monster's near a
 *   large one has the choice's old weights written in for that one pick.
 * - Liver of Legend!'s Cephalos, whose distance bands in the species table
 *   are the game's again while a large monster is in the hunter's area. A
 *   Cephalos copies them as it starts its next move.
 *
 * src/patches/calm-smalls.ts finds the call and builds the table.
 */
#include "rf.h"

extern u8 rf_game_task[];       /* game_task.ovl's load address */
extern u8 *const rf_monsters[]; /* the global holding the monster manager */
extern u8 rf_em_chunks[];       /* game_task's per-species table */
/* The AI's weighted choice, (monster, the byte after its `80`) -> where it goes on. */
extern const u8 rf_calm_choose[] __attribute__((weak));
/*
 * Words, ending in 0: per choice, its offset in game_task with its count of
 * weights << 24, then each weight's offset with its old value << 24.
 */
extern const u8 rf_calm_choices[] __attribute__((weak));
/* A constant, 1 when Cephalos's distance bands were changed. */
extern const u8 rf_calm_cephalos[] __attribute__((weak));

#define MANAGER_SLOTS 0x1220
#define SLOTS 20
#define FLAGS 0x4 /* bit 0: active */
#define EM_ID 0x1e8
#define AREA 0x29a
#define HP 0x2e4
#define SPECIES 90
#define CHUNK_BYTES 0x1d0
#define CHUNK_SET 0x14f /* the species' stat set: 0 for small monsters */
#define HUD_HUNTER 0x530
#define OFFSET 0xffffff
#define CEPHALOS 34
#define CHUNK_BANDS 0xa0 /* two sets of 0x20 bytes, four f32 first */

/* f32s: 300, 700, 2500, 4000 and -1, as the game has them; 1000000. */
#define F300 0x43960000
#define F700 0x442f0000
#define FAR 0x49742400
static const u32 game_bands[2][4] = {{F300, F700, 0x451c4000, 0x457a0000},
                                     {0xbf800000, 0xbf800000, 0xbf800000, 0xbf800000}};
static const u32 near_bands[4] = {F300, F700, FAR, FAR};

static int is_large(const u8 *m) {
  u32 em = m[EM_ID];
  return em > 0 && em < SPECIES && (s8)rf_em_chunks[em * CHUNK_BYTES + CHUNK_SET] > 0;
}

static int large_in(u32 area) {
  const u8 *manager = *rf_monsters;
  if (!manager) return 0;
  for (u32 slot = 0; slot < SLOTS; slot++) {
    const u8 *m = *(u8 *const *)(manager + MANAGER_SLOTS + slot * 4);
    if (m && (m[FLAGS] & 1) && is_large(m) && *(const u16 *)(m + AREA) == area &&
        *(const s16 *)(m + HP) > 0)
      return 1;
  }
  return 0;
}

static void choose(u8 *p) {
  struct rf_menu *call = (struct rf_menu *)p;
  if (!rf_calm_choose || call->game != (const void *)rf_calm_choose) return;
  const u8 *m = (const u8 *)call->args[0];
  const u8 *pc = (const u8 *)call->args[1];
  /* Only a choice's start (`80 00`) reads weights. */
  if (*pc || is_large(m) || !large_in(*(const u16 *)(m + AREA))) return;
  const u32 at = (u32)(pc - 1 - rf_game_task);
  for (const u32 *t = (const u32 *)rf_calm_choices; *t; t += 1 + (*t >> 24)) {
    if ((*t & OFFSET) != at) continue;
    const u32 n = *t >> 24;
    u8 raised[16];
    for (u32 k = 0; k < n && k < 16; k++) {
      u8 *w = rf_game_task + (t[1 + k] & OFFSET);
      raised[k] = *w;
      *w = (u8)(t[1 + k] >> 24);
    }
    call->result = (s32)rf_forward(call, call->args[0], call->args[1], call->args[2], call->args[3]);
    call->handled = 1;
    for (u32 k = 0; k < n && k < 16; k++) rf_game_task[t[1 + k] & OFFSET] = raised[k];
    return;
  }
}

static void frame(u8 *hud) {
  const u32 *name = (const u32 *)(rf_game_task + 0x20);
  if (name[0] != 0x656d6167 || name[1] != 0x7361745f) return; /* "game_tas" */
  const u8 *hunter = *(u8 *const *)(hud + HUD_HUNTER);
  if (!hunter) return;
  const int calm = large_in(*(const u16 *)(hunter + AREA));
  u32 *sets = (u32 *)(rf_em_chunks + CEPHALOS * CHUNK_BYTES + CHUNK_BANDS);
  for (u32 s = 0; s < 2; s++) {
    for (u32 k = 0; k < 4; k++) sets[s * 8 + k] = calm ? game_bands[s][k] : near_bands[k];
  }
}

void rf_calm_smalls_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_calm_choose) rf_on(RF_HOOK_MENU, choose);
  if (rf_calm_cephalos) rf_on(RF_HOOK_QUEST_FRAME, frame);
}
