/*
 * The blob's runtime, linked into every feature build: rf_init, and the game
 * hooks' callbacks (see rf.h). Features are linked in when chosen; each has a
 * weak init here, which is 0 when it isn't linked.
 */
#include "rf.h"

/* Callbacks a hook can take: test/blob-link.test.ts checks the features' rf_on calls fit. */
#define PER_HOOK 64

/* Zeroed data comes zeroed from the file, so every load starts empty. */
static rf_hook_fn hooks[RF_HOOKS][PER_HOOK];

void rf_on(u32 hook, rf_hook_fn fn) {
  if (hook >= RF_HOOKS) return;
  for (u32 k = 0; k < PER_HOOK; k++) {
    if (!hooks[hook][k]) {
      hooks[hook][k] = fn;
      return;
    }
  }
}

static void run(u32 hook, u8 *arg) {
  for (u32 k = 0; k < PER_HOOK && hooks[hook][k]; k++) hooks[hook][k](arg);
}

void rf_hook0(u8 *arg) { run(RF_HOOK_QUEST_FRAME, arg); }
void rf_hook1(u8 *arg) { run(RF_HOOK_HUD, arg); }
void rf_hook2(u8 *arg) { run(RF_HOOK_PAD, arg); }
void rf_hook3(u8 *arg) { run(RF_HOOK_QUEST_LOAD, arg); }
void rf_hook4(u8 *arg) { run(RF_HOOK_REWARDS, arg); }
void rf_hook6(u8 *arg) { run(RF_HOOK_QUEST_CARD, arg); }
void rf_hook7(u8 *arg) { run(RF_HOOK_HIT, arg); }
void rf_hook8(u8 *arg) { run(RF_HOOK_MENU, arg); }

__attribute__((weak)) void rf_monster_hp_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_pact_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_pact_vote_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_monsters_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_elite_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_aggression_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_calm_smalls_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_scent_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_dung_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_roam_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_unknown_quests_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_poogie_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_key_quests_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_load_pacing_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_damage_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_menu_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_ratio_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_hitboxes_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_camera_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_send_all_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_reward_colors_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_quest_end_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_photo_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_target_camera_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_improve_pips_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_harvest_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_farm_upgrades_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_combine_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_supply_mark_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_item_sets_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_wardrobe_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_put_all_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_felyne_rename_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_quick_equip_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_face_gender_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_hall_meals_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_hall_smithy_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_hall_equipment_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_stay_in_bed_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_save_anywhere_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_contract_fee_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_shared_urgents_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_chef_bubble_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_peddler_pack_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_merchant_gear_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_perks_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_bestiary_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_light_sensitivity_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_swap_confirm_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_swap_confirm_menu_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_helmet_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_mitigation_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_quest_time_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_sharpness_edge_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_two_comrades_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_felyne_fling_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_colour_blind_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_button_icons_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_silhouette_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_village_night_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_new_gear_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_area_exits_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_wounds_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_pact_hits_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_true_values_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_weapon_tree_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_gather_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_favorites_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_weapon_history_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_weapon_rite_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_weapon_boon_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_intro_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_endless_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_overrun_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_extra_hunter_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_pouch_slots_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_hunter_marks_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_event_quests_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_village_ghosts_init(u32 reason, u8 *save);
__attribute__((weak)) void rf_hall_marks_init(u32 reason, u8 *save);

static struct rf_save_data *save_data;

struct rf_save_data *rf_save_data(void) { return save_data; }

/* rf.h: a menu's mask as the player presses it, × and ○ traded while Swap × and ○ is on. */
u32 rf_swap_mask(u32 mask) {
  if (!rf_swap_confirm_on || !rf_swap_confirm_on()) return mask;
  return (mask & ~(u32)(RF_BUTTON_CIRCLE | RF_BUTTON_CROSS)) | ((mask & RF_BUTTON_CIRCLE) << 1) |
         ((mask & RF_BUTTON_CROSS) >> 1);
}
static struct rf_save_more *save_more;
struct rf_save_more *rf_save_more(void) { return save_more; }

/*
 * Received Guild Cards: 96 slots at save +0x4A58, each with a summary and a
 * table entry the compaction moves with it (src/patches/guild-card-space.ts).
 */
#define CARDS 0x4A58
#define CARD_BYTES 4216
#define CARD_SUMMARIES 0x687D0
#define CARD_SUMMARY_BYTES 40
#define CARD_TABLE 0x6A384
/* Discs from before 2026.12.03.12 kept 3 cards and loaded the blob into the rest, from slot 3. */
#define OLD_KEPT 3
#define OLD_SLOTS_END ((RF_SAVE_DATA - CARDS) / CARD_BYTES)
#define BLOB_MAGIC 0x31554652 /* "RFU1" */
/*
 * The save data slot's last word: "RFC1" once one of those discs has loaded
 * the save (the last of them; the first left only the blob's header).
 */
#define CARDS_LAYOUT (RF_SAVE_DATA + RF_SAVE_DATA_BYTES - 4)
#define CARDS_LAYOUT_MAGIC 0x31434652 /* "RFC1" */
_Static_assert(RF_SAVE_MORE == CARDS + RF_SAVE_MORE_CARD * CARD_BYTES, "the card RF_SAVE_MORE is");
_Static_assert(sizeof(struct rf_save_data) <= RF_SAVE_DATA_BYTES - 4,
               "the save data's last word is the cards layout mark");

static void clear_words(u8 *from, u32 bytes) {
  volatile u32 *word = (volatile u32 *)from;
  for (u32 k = 0; k < bytes / 4; k++) word[k] = 0;
}

/*
 * The game would list the old blob's bytes in a save played on such a disc as
 * cards. The mark says they're there (or, from discs before the mark, the
 * blob's header at slot 3): those slots never held a card then, so they're
 * cleared with their summaries and table entries. A load that failed there
 * leaves the bytes without the header, so the mark is what finds them.
 */
static void clear_old_blob(u8 *save) {
  volatile u32 *mark = (volatile u32 *)(save + CARDS_LAYOUT);
  const struct rf_save_data *data = (const struct rf_save_data *)(save + RF_SAVE_DATA);
  int marked = data->magic == RF_SAVE_DATA_MAGIC && *mark == CARDS_LAYOUT_MAGIC;
  if (!marked && *(volatile u32 *)(save + CARDS + OLD_KEPT * CARD_BYTES) != BLOB_MAGIC) return;
  u32 slots = OLD_SLOTS_END - OLD_KEPT;
  clear_words(save + CARDS + OLD_KEPT * CARD_BYTES, slots * CARD_BYTES);
  clear_words(save + CARD_SUMMARIES + OLD_KEPT * CARD_SUMMARY_BYTES, slots * CARD_SUMMARY_BYTES);
  clear_words(save + CARD_TABLE + OLD_KEPT * 4, slots * 4);
  *mark = 0;
}

void rf_init(u32 reason, u8 *save, u8 *blob) {
  (void)blob;
  /* The game's calls reach the hooks from here on, with nothing registered until a save is loaded. */
  if (reason == RF_BOOT) return;
  for (u32 h = 0; h < RF_HOOKS; h++) {
    for (u32 k = 0; k < PER_HOOK; k++) hooks[h][k] = 0;
  }
  clear_old_blob(save);
  save_data = (struct rf_save_data *)(save + RF_SAVE_DATA);
  if (save_data->magic != RF_SAVE_DATA_MAGIC) {
    volatile u32 *word = (volatile u32 *)save_data;
    for (u32 k = 0; k < RF_SAVE_DATA_BYTES / 4; k++) word[k] = 0;
    save_data->magic = RF_SAVE_DATA_MAGIC;
    /* A save new to Whetstone: the welcome window shows (intro.c). */
    save_data->intro = RF_INTRO_DUE;
  }
  save_more = (struct rf_save_more *)(save + RF_SAVE_MORE);
  if (save_more->magic != RF_SAVE_MORE_MAGIC) {
    /*
     * What the slots held were received cards (the game kept more before): this one and the
     * spare ones before it, each with its summary and table entry.
     */
    const u32 slots = RF_SAVE_MORE_CARD + 1 - RF_SPARE_CARD;
    clear_words(save + CARDS + RF_SPARE_CARD * CARD_BYTES, slots * CARD_BYTES);
    clear_words(save + CARD_SUMMARIES + RF_SPARE_CARD * CARD_SUMMARY_BYTES, slots * CARD_SUMMARY_BYTES);
    clear_words(save + CARD_TABLE + RF_SPARE_CARD * 4, slots * 4);
    save_more->magic = RF_SAVE_MORE_MAGIC;
  }
  /* Its pad callback rewrites the game's code, not the buttons: its place among them doesn't matter. */
  if (rf_swap_confirm_init) rf_swap_confirm_init(reason, save);
  /* Before the menu, whose draw they make the game's call ahead of. */
  if (rf_send_all_init) rf_send_all_init(reason, save);
  if (rf_quest_end_init) rf_quest_end_init(reason, save);
  /* Before perks, whose capture/break picker call it observes without handling. */
  if (rf_reward_colors_init) rf_reward_colors_init(reason, save);
  /* Before the Hunter's Pact and the Guild perks, whose rewards hooks add to what it rolls. */
  if (rf_endless_init) rf_endless_init(reason, save);
  /* After the endless hunts, whose board copy it keeps when testing puts both first on one. */
  if (rf_overrun_init) rf_overrun_init(reason, save);
  /* Before the features, which add their settings to it. */
  if (rf_menu_init) rf_menu_init(reason, save);
  /* Its setting, which the menu's init would have emptied: its pad callback is registered first of all. */
  if (rf_swap_confirm_menu_init) rf_swap_confirm_menu_init(reason, save);
  if (rf_ratio_init) rf_ratio_init(reason, save);
  if (rf_monster_hp_init) rf_monster_hp_init(reason, save);
  if (rf_pact_init) rf_pact_init(reason, save);
  if (rf_pact_vote_init) rf_pact_vote_init(reason, save);
  if (rf_monsters_init) rf_monsters_init(reason, save);
  if (rf_elite_init) rf_elite_init(reason, save);
  if (rf_aggression_init) rf_aggression_init(reason, save);
  if (rf_calm_smalls_init) rf_calm_smalls_init(reason, save);
  if (rf_scent_init) rf_scent_init(reason, save);
  if (rf_dung_init) rf_dung_init(reason, save);
  if (rf_roam_init) rf_roam_init(reason, save);
  if (rf_unknown_quests_init) rf_unknown_quests_init(reason, save);
  if (rf_poogie_init) rf_poogie_init(reason, save);
  if (rf_key_quests_init) rf_key_quests_init(reason, save);
  /* Load pacing takes the load step's call alone, so its place is free. */
  if (rf_load_pacing_init) rf_load_pacing_init(reason, save);
  if (rf_damage_init) rf_damage_init(reason, save);
  if (rf_hitboxes_init) rf_hitboxes_init(reason, save);
  if (rf_camera_init) rf_camera_init(reason, save);
  if (rf_target_camera_init) rf_target_camera_init(reason, save);
  if (rf_photo_init) rf_photo_init(reason, save);
  if (rf_improve_pips_init) rf_improve_pips_init(reason, save);
  if (rf_harvest_init) rf_harvest_init(reason, save);
  if (rf_farm_upgrades_init) rf_farm_upgrades_init(reason, save);
  if (rf_perks_init) rf_perks_init(reason, save);
  /* After send-all and the menu, which make the menus' draw call first. */
  if (rf_combine_init) rf_combine_init(reason, save);
  if (rf_supply_mark_init) rf_supply_mark_init(reason, save);
  if (rf_item_sets_init) rf_item_sets_init(reason, save);
  if (rf_wardrobe_init) rf_wardrobe_init(reason, save);
  if (rf_put_all_init) rf_put_all_init(reason, save);
  if (rf_felyne_rename_init) rf_felyne_rename_init(reason, save);
  if (rf_quick_equip_init) rf_quick_equip_init(reason, save);
  if (rf_face_gender_init) rf_face_gender_init(reason, save);
  if (rf_gather_init) rf_gather_init(reason, save);
  if (rf_hall_meals_init) rf_hall_meals_init(reason, save);
  if (rf_hall_smithy_init) rf_hall_smithy_init(reason, save);
  if (rf_hall_equipment_init) rf_hall_equipment_init(reason, save);
  if (rf_stay_in_bed_init) rf_stay_in_bed_init(reason, save);
  if (rf_save_anywhere_init) rf_save_anywhere_init(reason, save);
  if (rf_contract_fee_init) rf_contract_fee_init(reason, save);
  if (rf_shared_urgents_init) rf_shared_urgents_init(reason, save);
  if (rf_chef_bubble_init) rf_chef_bubble_init(reason, save);
  if (rf_peddler_pack_init) rf_peddler_pack_init(reason, save);
  if (rf_merchant_gear_init) rf_merchant_gear_init(reason, save);
  if (rf_bestiary_init) rf_bestiary_init(reason, save);
  if (rf_light_sensitivity_init) rf_light_sensitivity_init(reason, save);
  if (rf_helmet_init) rf_helmet_init(reason, save);
  if (rf_mitigation_init) rf_mitigation_init(reason, save);
  if (rf_quest_time_init) rf_quest_time_init(reason, save);
  if (rf_two_comrades_init) rf_two_comrades_init(reason, save);
  if (rf_felyne_fling_init) rf_felyne_fling_init(reason, save);
  if (rf_colour_blind_init) rf_colour_blind_init(reason, save);
  if (rf_button_icons_init) rf_button_icons_init(reason, save);
  /* Before the weapon tree, whose callbacks take the smithy's calls. */
  if (rf_new_gear_init) rf_new_gear_init(reason, save);
  /* Before the weapon tree, which takes every call of the smithy's task. */
  if (rf_weapon_rite_init) rf_weapon_rite_init(reason, save);
  if (rf_weapon_tree_init) rf_weapon_tree_init(reason, save);
  if (rf_silhouette_init) rf_silhouette_init(reason, save);
  if (rf_village_night_init) rf_village_night_init(reason, save);
  if (rf_area_exits_init) rf_area_exits_init(reason, save);
  if (rf_wounds_init) rf_wounds_init(reason, save);
  /* After every hit callback that adds to a hit's damage (the Guild perks', monster wounds'), which Bloodthirst counts. */
  if (rf_pact_hits_init) rf_pact_hits_init(reason, save);
  if (rf_true_values_init) rf_true_values_init(reason, save);
  if (rf_sharpness_edge_init) rf_sharpness_edge_init(reason, save);
  /* After the improve pips, which draw the smithy's grid first. */
  if (rf_favorites_init) rf_favorites_init(reason, save);
  /* After favorites, which makes Sort's call first. */
  if (rf_weapon_history_init) rf_weapon_history_init(reason, save);
  if (rf_weapon_boon_init) rf_weapon_boon_init(reason, save);
  if (rf_intro_init) rf_intro_init(reason, save);
  if (rf_extra_hunter_init) rf_extra_hunter_init(reason, save);
  if (rf_pouch_slots_init) rf_pouch_slots_init(reason, save);
  if (rf_village_ghosts_init) rf_village_ghosts_init(reason, save);
  if (rf_hall_marks_init) rf_hall_marks_init(reason, save);
  if (rf_hunter_marks_init) rf_hunter_marks_init(reason, save);
  if (rf_event_quests_init) rf_event_quests_init(reason, save);
}

/* --- A list window, as the game's: box() from a template like its menus'. --- */

__attribute__((weak)) extern const u8 rf_box[]; /* box(hud, list, title, cursor, alpha, names) */

/*
 * What box() reads: window()'s rect, then its rows and their names, and
 * where its title and cursor bar go (EU 0x0882FA24 makes one from a
 * template; colour 5 is the title's, style 3 the START menu's frame).
 */
struct list_window {
  u16 x, y, w, h;
  u8 glyph_w, glyph_h, colour, style;
  s16 text_x, text_y;
  u16 line_height, rows;
  const char *const *names;
  u32 flags;
  u16 bar_x, bar_y, bar_w, bar_h;
  u16 title_x, title_y;
};

void rf_list_window(u8 *hud, u32 x, u32 y, u32 w, u32 tall, u32 rows, const char *const *names,
                    const char *title, u32 cursor) {
  const u16 line = RF_LIST_GLYPH + 2;
  struct list_window l;
  l.x = (u16)x, l.y = (u16)y, l.w = (u16)w;
  l.h = (u16)(line * (tall + 1) + 0x10);
  l.glyph_w = l.glyph_h = RF_LIST_GLYPH;
  l.colour = 5, l.style = 3;
  l.text_x = (s16)(x + 8), l.text_y = (s16)(y + 0x19);
  l.line_height = line, l.rows = (u16)rows;
  l.names = names;
  l.flags = 0x8000c040;
  l.bar_x = (u16)(x + 6), l.bar_y = (u16)(l.text_y - 2), l.bar_w = (u16)(w - 12);
  l.bar_h = (u16)(line + 1);
  l.title_x = (u16)(x + 8), l.title_y = (u16)(y + RF_LIST_TITLE_Y);
  /* 3: the names are string pointers; 0xff opaque. */
  rf_call8(rf_box, (u32)hud, (u32)&l, (u32)title, cursor, 0xff, 3, 0, 0);
}

__attribute__((weak)) extern const u8 rf_print[]; /* print(printer, x, y, format, ...) */

void rf_button_hint(u8 *printer, u32 x, u32 y, const char *icon, u32 text_x, const char *text) {
  printer[PRINTER_GLYPH_W] = 14, printer[PRINTER_GLYPH_H] = 16;
  rf_call8(rf_print, (u32)printer, x, y, (u32)"%s", (u32)icon, 0, 0, 0);
  printer[PRINTER_GLYPH_H] = 14;
  rf_call8(rf_print, (u32)printer, x + text_x, y, (u32)"%s", (u32)text, 0, 0, 0);
}

/*
 * A box grid's cursor after a press, in a list of `last` + 1 cells, 10 a row
 * and 100 a page: → and ← wrap through the list, ↓ and ↑ go a row (to the
 * last cell, or round to the first row's column), L and R a page.
 */
u32 rf_grid_step(u32 view, u32 last, u32 b) {
  const u32 col = view % 10;
  if (b & RF_BUTTON_RIGHT) return view < last ? view + 1u : 0;
  if (b & RF_BUTTON_LEFT) return view ? view - 1u : last;
  if (b & RF_BUTTON_DOWN) {
    if (view + 10 <= last) return view + 10;
    return view / 10 == last / 10 ? col : last;
  }
  if (b & RF_BUTTON_UP) {
    if (view >= 10) return view - 10;
    return last / 10 * 10 + col <= last ? last / 10 * 10 + col : last;
  }
  if (b & RF_BUTTON_L) return view >= 100 ? view - 100 : view;
  if (b & RF_BUTTON_R) {
    if (view + 100 <= last) return view + 100;
    if (view / 100 < last / 100) return last;
  }
  return view;
}

u8 rf_box_page[RF_BOX_PAGE_BYTES];
