/*
 * Light sensitivity mode (mods.lightSensitivity): skips the game's
 * full-screen whiteout flashbang draw (Flash Bombs and Gypceros's crest flash)
 * while leaving gameplay effects intact. See src/patches/light-sensitivity.ts.
 */
#include "rf.h"

/* Constant, not an address: 1 off, 2 on. */
extern const u8 rf_light_sensitivity[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define CHOICES 2
static const char *const names[CHOICES] = {"OFF", "ON"};

static u32 setting(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->light_sensitivity : 0;
  return chosen && chosen <= CHOICES ? chosen - 1u : (u32)rf_light_sensitivity - 1u;
}

/* For damage.c: a critical's number doesn't strobe. */
u32 rf_light_sensitivity_on(void) { return setting(); }

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (d && c < CHOICES) d->light_sensitivity = (u8)(c + 1);
}

static const struct rf_setting light_sensitivity_setting = {
    "Light sensitivity",
    "Hides full-screen whiteouts\nlike Flash Bombs and\nGypceros's flash.",
    names,
    CHOICES,
    setting,
    set,
    RF_GROUP_ACCESS,
    .kind = RF_ROW_SWITCH,
};

/* Entry hook on the stage flashbang draw: clear its active state when enabled. */
void rf_hook11(u8 *stage) {
  if (setting()) *(u16 *)(stage + 0x3a0) = 0;
}

void rf_light_sensitivity_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  if (rf_add_setting) rf_add_setting(&light_sensitivity_setting);
}
