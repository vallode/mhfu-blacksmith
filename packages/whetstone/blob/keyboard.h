/*
 * The game's on-screen keyboard (the one it names things with in town), for
 * item-sets.c, felyne-rename.c and face-gender.c. src/patches/item-sets.ts finds it.
 */
#ifndef RF_KEYBOARD_H
#define RF_KEYBOARD_H
#include "rf.h"

/* keyboard(object, kind, title, text, out, out_chars, lines) */
extern const u8 rf_keyboard[];
extern u8 *const rf_keyboard_object[];
extern const u8 rf_keyboard_busy[]; /* the object's byte, 1 while the keyboard is up */

#define KEYBOARD_LATIN 2          /* Latin letters, the kind the town's names use */
#define KEYBOARD_PARAMS_DATA 0x34 /* SceUtilityOskParams: its SceUtilityOskData */
#define KEYBOARD_DATA_RESULT 0x2c /* SceUtilityOskData: 2 when the text changed */
#define KEYBOARD_CHANGED 2

static int keyboard_up(void) {
  const u8 *keyboard = *rf_keyboard_object;
  return keyboard && keyboard[(u32)rf_keyboard_busy];
}

/* UTF-8 into UCS-2, up to `chars` characters, then 0. */
__attribute__((unused)) static void to_ucs2(u16 *out, const char *s, u32 chars) {
  u32 n = 0;
  while (*s && n < chars) {
    const u8 c = (u8)*s++;
    u32 u = c;
    if (c >= 0xe0 && s[0] && s[1]) u = (c & 0xf) << 12 | (s[0] & 0x3f) << 6 | (s[1] & 0x3f), s += 2;
    else if (c >= 0xc0 && s[0]) u = (c & 0x1f) << 6 | (s[0] & 0x3f), s += 1;
    out[n++] = (u16)u;
  }
  out[n] = 0;
}

/*
 * The first `chars` characters of the keyboard's text as UTF-8 in `out`,
 * `bytes` long with its 0, without spaces at either end.
 */
__attribute__((unused)) static void from_ucs2(char *out, u32 bytes, const u16 *text, u32 chars) {
  u32 first = 0, end = 0;
  while (first < chars && text[first] == ' ') first++;
  for (u32 k = first; k < chars && text[k]; k++) {
    if (text[k] != ' ') end = k + 1;
  }
  char *p = out, *const last = out + bytes - 1;
  for (u32 k = first; k < end; k++) {
    const u32 u = text[k];
    const u32 size = u < 0x80 ? 1 : u < 0x800 ? 2 : 3;
    if (u < 0x20 || p + size > last) break;
    if (size == 1) *p++ = (char)u;
    else if (size == 2) *p++ = (char)(0xc0 | u >> 6), *p++ = (char)(0x80 | (u & 0x3f));
    else
      *p++ = (char)(0xe0 | u >> 12), *p++ = (char)(0x80 | (u >> 6 & 0x3f)),
      *p++ = (char)(0x80 | (u & 0x3f));
  }
  /* A space left last by the cut at `bytes`. */
  while (p > out && p[-1] == ' ') p--;
  *p = 0;
}

/*
 * from_ucs2 for a name, without `~`, which the game's printing would read as
 * its own colour code or icon, nor `%` for one it prints as the format itself.
 */
__attribute__((unused)) static void name_from_ucs2(char *out, u32 bytes, u16 *text, u32 chars, int format) {
  u32 n = 0;
  for (u32 k = 0; k < chars && text[k]; k++) {
    if (text[k] != '~' && !(format && text[k] == '%')) text[n++] = text[k];
  }
  text[n] = 0;
  from_ucs2(out, bytes, text, chars);
}

/*
 * Opens the keyboard on `text` under `title`, for up to `chars` characters
 * into `out` (chars + 1 long); 0 if it's busy, missing or didn't come up.
 */
__attribute__((unused)) static int keyboard_open(const u16 *title, const u16 *text, u16 *out, u32 chars) {
  u8 *keyboard = *rf_keyboard_object;
  if (!keyboard || keyboard_up()) return 0;
  for (u32 k = 0; k <= chars; k++) out[k] = 0;
  rf_call8(rf_keyboard, (u32)keyboard, KEYBOARD_LATIN, (u32)title, (u32)text, (u32)out, chars + 1, 1,
           0);
  return keyboard_up();
}

/* Once it's down: whether it gave a changed text. */
__attribute__((unused)) static int keyboard_changed(void) {
  const u8 *keyboard = *rf_keyboard_object;
  const u8 *data = keyboard ? *(u8 *const *)(keyboard + KEYBOARD_PARAMS_DATA) : 0;
  return data && *(const s32 *)(data + KEYBOARD_DATA_RESULT) == KEYBOARD_CHANGED;
}

#endif
