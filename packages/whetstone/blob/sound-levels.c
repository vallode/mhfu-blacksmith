/*
 * Sound: the game's own music and sound effect levels, 0 to 7, in the START
 * menu's Whetstone window. The game has them only in the title screen's
 * Options (BGM LEVEL, FX LEVEL). They're set where that screen sets them, the
 * save's option bytes and the sound object, so both screens agree and the
 * game's own save keeps them. See src/patches/sound-levels.ts.
 *
 * A level goes into a volume as it's set (volume * level / 7), so what's
 * already playing keeps the old one: the music's two channels are given
 * theirs again here. A sound effect takes the new level the next time it
 * plays, as after the title's Options; looping ambience does within two
 * seconds.
 *
 * At OFF the sound object's music level is -7, not 0: a negative volume is
 * as silent (the player takes it for 0), but still says what it is without
 * the level, so whatever the game starts or fades meanwhile comes back as it
 * should be. The save's byte stays the game's own 0.
 *
 * A villager's voice has a reverb of its own, which the game adds past the
 * level: turned down, the voice was mostly its echo. So the cue the game looks
 * up for a sound comes back with that reverb at the effects' level too.
 */
#include "rf.h"
#include "rf-util.h"

/* Found per disc (src/patches/sound-levels.ts). */
extern const u8 rf_level_music[];     /* set(sound, level): the music's */
extern const u8 rf_level_effects[];   /* set(sound, level): the sound effects' */
extern const u8 rf_level_volume[];    /* volume(sound, channel, volume): of what plays, at its level */
extern u8 *const rf_level_sound[];    /* the global holding the sound object */
extern u8 *const rf_level_channels[]; /* the global holding the music's channels */
extern const u8 rf_level_cue[];       /* cue(bank, id): a sound's record */
/* The menus' sound (src/patches/menu-pages.ts; weak: without it, a silent change). */
__attribute__((weak)) extern const u8 rf_menu_sound[];
__attribute__((weak)) extern u8 *const rf_menu_sound_object[];

__attribute__((weak)) void rf_add_setting(const struct rf_setting *setting);

/* The game's Options in the save: a byte each, in the title screen's order. */
#define OPTION_MUSIC 0x6adda
#define OPTION_EFFECTS 0x6addb
#define MOST 7
#define FULL 0x7f

/* A channel of the music's: 0 plays at the music's level, 1 at the effects'. */
#define CHANNEL_SIZE 0x18
#define CHANNEL_PLAYER 0x0
#define CHANNEL_TRACK 0x4
#define CHANNEL_VOLUME 0xc /* s16s: now, */
#define CHANNEL_FROM 0x10  /* and a fade's: from, */
#define CHANNEL_TO 0x12    /* to, */
#define CHANNEL_LEFT 0x16  /* and the frames it has left */

static u8 *game; /* the save */

#define EFFECTS_LEVEL 0x5623d0 /* the sound object's, s32s */
#define MUSIC_LEVEL 0x5623d4
#define MUTED (-MOST)

/*
 * Each channel's volumes before their level, as last given: worked back from
 * the channel's they would lose a little each time.
 */
static const u8 fields[] = {CHANNEL_FROM, CHANNEL_TO, CHANNEL_VOLUME};
#define FIELDS 3
#define TO 1
#define VOLUME 2
static struct {
  u32 track, level;
  s16 full[FIELDS], shown[FIELDS];
} kept[2];

static u32 level(u32 option) {
  const u32 l = game ? game[option] : MOST;
  return l <= MOST ? l : MOST;
}

/* The least volume that gives `shown` at level `l`; at OFF the music's is its negative. */
static s32 before_level(s32 shown, u32 l) {
  if (shown < 0) return -shown;
  if (!l) return shown;
  const s32 full = (shown * MOST + (s32)l - 1) / (s32)l;
  return full < FULL ? full : FULL;
}

/* Gives channel `c`, whose level was `old` and is now `now`, its volume again, and any fade its ends. */
static void again(u8 *sound, u32 c, u32 old, u32 now) {
  const u32 was = kept[c].level, was_track = kept[c].track;
  kept[c].level = MOST + 1; /* nothing kept, unless it gets to the end */
  u8 *channels = *rf_level_channels;
  if (!rf_in_ram_words(channels)) return;
  u8 *ch = channels + c * CHANNEL_SIZE;
  if (!*(u32 *)(ch + CHANNEL_PLAYER)) return;
  const u32 track = *(u32 *)(ch + CHANNEL_TRACK);
  const int fading = *(s16 *)(ch + CHANNEL_LEFT) > 0;
  const s16 end = *(s16 *)(ch + CHANNEL_TO);
  const int known = was == old && was_track == track;
  for (u32 k = 0; k < FIELDS; k++) {
    s16 *at = (s16 *)(ch + fields[k]);
    s32 full = known && kept[c].shown[k] == *at ? kept[c].full[k] : before_level(*at, old);
    /* A fade that's over left it at its end, which is known the better. */
    if (k == VOLUME && !fading && *at == end) full = kept[c].full[TO];
    /* The effects' own at OFF is 0 whatever it was. In reach of the menu it only plays at full. */
    if (c && !old && k == VOLUME && !fading) full = FULL;
    *at = (s16)(now ? full * (s32)now / MOST : c ? 0 : -full);
    kept[c].full[k] = (s16)full;
    kept[c].shown[k] = *at;
  }
  kept[c].track = track;
  kept[c].level = now;
  /* To the player too. */
  rf_call8(rf_level_volume, (u32)sound, c, (u32)kept[c].full[VOLUME], 0, 0, 0, 0, 0);
}

static void change(u32 option, const u8 *set, u32 channel, u32 now, s32 given) {
  u8 *sound = *rf_level_sound;
  if (!game || now > MOST || !rf_in_ram_words(sound)) return;
  const u32 old = level(option);
  game[option] = (u8)now;
  rf_call8(set, (u32)sound, (u32)given, 0, 0, 0, 0, 0, 0);
  again(sound, channel, old, now);
}

/* A save loaded with the music OFF, or the title's Options, sets the level to 0. */
static void mute(u8 *arg) {
  (void)arg;
  if (!game || game[OPTION_MUSIC]) return;
  u8 *sound = *rf_level_sound;
  if (!rf_in_ram_words(sound)) return;
  s32 *now = (s32 *)(sound + MUSIC_LEVEL);
  if (!*now) *now = MUTED;
}

#define CUE_WORDS 8
#define CUE_REVERB 0x1e /* s16: added to what the caller of the sound asks for */

/* A sound's cue, its own reverb at the effects' level. The game is done with one before it asks for the next. */
static void cue(u8 *arg) {
  static u32 scaled[CUE_WORDS];
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->handled || call->game != rf_level_cue) return;
  const u8 *sound = *rf_level_sound;
  if (!rf_in_ram_words(sound)) return;
  const s32 now = *(const s32 *)(sound + EFFECTS_LEVEL);
  if (now < 0 || now >= MOST) return;
  const u32 *found = ((const u32 *(*)(u32, u32))rf_level_cue)(call->args[0], call->args[1]);
  call->handled = 1;
  call->result = (s32)found;
  if (!found || !*(const s16 *)((const u8 *)found + CUE_REVERB)) return;
  for (u32 k = 0; k < CUE_WORDS; k++) scaled[k] = found[k];
  s16 *reverb = (s16 *)((u8 *)scaled + CUE_REVERB);
  *reverb = (s16)(*reverb * now / MOST);
  call->result = (s32)scaled;
}

static u32 music(void) { return level(OPTION_MUSIC); }
static void set_music(u32 now) { change(OPTION_MUSIC, rf_level_music, 0, now, now ? (s32)now : MUTED); }

static u32 effects(void) { return level(OPTION_EFFECTS); }
static void set_effects(u32 now) {
  change(OPTION_EFFECTS, rf_level_effects, 1, now, (s32)now);
  /* A sound at the new level, to hear it by. */
  if (rf_menu_sound && rf_menu_sound_object) {
    rf_call9(rf_menu_sound, (u32)*rf_menu_sound_object, 0, SOUND_MENU_MOVE, 0, 0, 0, 0, 0, 0);
  }
}

static const char *const levels[MOST + 1] = {"OFF", "1", "2", "3", "4", "5", "6", "7"};

static const struct rf_setting music_setting = {
    "Music volume",
    "How loud the music is: the\ntitle screen's BGM LEVEL,\nwithout leaving the game.",
    levels,
    MOST + 1,
    music,
    set_music,
    RF_GROUP_SOUND,
};
static const struct rf_setting effects_setting = {
    "Effects volume",
    "How loud everything but the\nmusic is: the title screen's\nFX LEVEL.",
    levels,
    MOST + 1,
    effects,
    set_effects,
    RF_GROUP_SOUND,
};

void rf_sound_levels_init(u32 reason, u8 *save) {
  (void)reason;
  game = save;
  kept[0].level = kept[1].level = MOST + 1;
  rf_on(RF_HOOK_PAD, mute);
  rf_on(RF_HOOK_MENU, cue);
  if (!rf_add_setting) return;
  rf_add_setting(&music_setting);
  rf_add_setting(&effects_setting);
}
