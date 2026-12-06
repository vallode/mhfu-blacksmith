/*
 * True raw and element (hunter.trueValues): the menus show a weapon's raw
 * times its class's multiplier, and its element and status ten times over.
 * With this on they show what the damage uses. See src/patches/true-values.ts,
 * which finds the addresses below on each disc and has what the game does.
 *
 * Raw: the weapon class's multiplier is a table of eleven percents the
 * windows read, so while this is on it holds 100 for every class, and the
 * disc's own when it's off.
 *
 * Element and status: the weapon window prints their value with a message
 * whose format ends in a literal 0 ("~C%02d%3d0"), through two sprintf calls
 * on the START menu's hook. This makes the call and takes that 0 off.
 */
#include "rf.h"

#define CLASSES 11
#define TRUE_PERCENT 100

/* Found per disc (src/patches/true-values.ts). */
extern u32 rf_true_mods[];           /* the class multipliers, in percent */
extern const u32 rf_true_original[]; /* what the disc has there */
extern const u8 rf_true_print[];     /* sprintf(buffer, format, ...) */
/* Constant, not an address: the disc's setting + 1. */
extern const u8 rf_true_values[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

#define CHOICES 2
static const char *const names[CHOICES] = {"OFF", "ON"};

static u32 setting(void) {
  const struct rf_save_data *d = rf_save_data();
  const u8 chosen = d ? d->true_values : 0;
  return chosen && chosen <= CHOICES ? chosen - 1u : (u32)rf_true_values - 1u;
}

/* For weapon-tree.c's card, which prints an element as the window does. */
u32 rf_true_values_on(void) { return setting(); }

static void apply(void) {
  const u32 on = setting();
  for (u32 k = 0; k < CLASSES; k++) rf_true_mods[k] = on ? TRUE_PERCENT : rf_true_original[k];
}

static void set(u32 c) {
  struct rf_save_data *d = rf_save_data();
  if (!d || c >= CHOICES) return;
  d->true_values = (u8)(c + 1);
  apply();
}

static const struct rf_setting true_values_setting = {
    "True raw and element",
    "Raw, element and status as\nthe damage uses them, not\nthe game's multiplied ones.",
    names,
    CHOICES,
    setting,
    set,
};

static u32 length(const char *s) {
  u32 n = 0;
  while (s[n]) n++;
  return n;
}

/* The weapon window's element and status lines: its message ends in a literal 0. */
static void print(u8 *arg) {
  struct rf_menu *m = (struct rf_menu *)arg;
  if (m->game != rf_true_print || m->handled) return;
  const u32 *a = m->args;
  m->result = (s32)rf_call8(rf_true_print, a[0], a[1], a[2], a[3], 0, 0, 0, 0);
  m->handled = 1;
  if (!setting()) return;
  /* The literal 0 follows the last number: "...%3d0" or "...%3d0~C00". */
  const char *format = (const char *)a[1];
  const u32 n = length(format);
  u32 at = n;
  for (u32 k = 0; k + 1 < n; k++) {
    if (format[k] == 'd' && format[k + 1] == '0') at = k + 1;
  }
  if (at == n) return;
  char *text = (char *)a[0];
  const u32 shown = length(text);
  const u32 after = n - at - 1; /* what the format has past that 0 */
  if (shown < after + 1) return;
  const u32 zero = shown - after - 1;
  if (text[zero] != '0') return;
  for (u32 k = zero; k <= shown; k++) text[k] = text[k + 1];
  m->result--;
}

void rf_true_values_init(u32 reason, u8 *save) {
  (void)reason;
  (void)save;
  apply();
  if (rf_add_setting) rf_add_setting(&true_values_setting);
  rf_on(RF_HOOK_MENU, print);
}
