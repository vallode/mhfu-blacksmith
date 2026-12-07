/*
 * Weapon history: each quest cleared with a large monster hunted is a notch on
 * the weapon carried, with which monsters and how many. See
 * src/patches/weapon-history.ts, which finds the addresses below on each disc.
 *
 * The records are in the received Guild Card slot before Whetstone's save data
 * (src/patches/guild-card-space.ts). A weapon has no identity but its box slot
 * (favorites.c has the box and how its slots move), so a record is of a slot:
 * it moves with Arrange's swap and the box's Sort, stays when the smithy
 * improves the weapon, and goes when the slot is emptied.
 *
 * The counts are the quest object's own, slain and captured by emID, which the
 * game adds to the save's at the quest's end: the whole party's hunts.
 */
#include "weapon-history.h"

/* Found per disc. */
extern const u8 rf_history_swap[];   /* swap(menu, a, b): Arrange's */
extern const u8 rf_history_sorted[]; /* sorted(menu, kind): Sort's, returning its list */
/* Sort's own call of `sorted`, its preview's the next; absent when favorites has them. */
__attribute__((weak)) extern const u8 rf_history_site[];
/* Bits per emID: the monsters this disc's quests count as large. */
extern const u8 rf_history_large0[], rf_history_large1[], rf_history_large2[];
/* data: a byte per weapon, the Blademasters' then the Gunners' (weapon-history.h). */
extern const u8 rf_boon_weapons[];
extern const u8 rf_boon_melee[]; /* how many of them are Blademasters' */

#define EQUIPPED_WEAPON 0x44c0
#define QUEST_SLAIN 0x29c /* u16 per emID */
#define QUEST_CAPTURED 0x350
#define QUEST_FILE 0x50
#define FILE_RANK 0x44 /* u8: 2 High Rank, 5 G, else Low */
#define FILE_ID 0x64   /* u16 */

#define GONE 8      /* pad reads a slot stays empty before its record goes */

static u8 *save;
static u8 gone[RECORDS];

static weapon_history *data(void) { return (weapon_history *)(save + HISTORY); }
static u8 *box_slot(u32 slot) { return save + BOX + slot * SLOT_BYTES; }

static void clear(void *at, u32 bytes) {
  volatile u8 *b = at;
  for (u32 k = 0; k < bytes; k++) b[k] = 0;
}

static weapon_record *of_slot(u32 slot) {
  for (u32 i = 0; i < RECORDS; i++) {
    if (data()->records[i].slot == slot + 1) return &data()->records[i];
  }
  return 0;
}

/* A free record, else the one with the fewest notches short of NAMEABLE. */
static weapon_record *new_record(void) {
  weapon_record *least = 0;
  for (u32 i = 0; i < RECORDS; i++) {
    weapon_record *r = &data()->records[i];
    if (!r->slot) return r;
    if (r->notches < NAMEABLE && (!least || r->hunts < least->hunts)) least = r;
  }
  return least;
}

static int large(u32 em) {
  const u32 bits[3] = {(u32)rf_history_large0, (u32)rf_history_large1, (u32)rf_history_large2};
  return bits[em >> 5] >> (em & 31) & 1;
}

static void add(weapon_record *r, u32 em, u32 n) {
  u32 at = 0;
  for (u32 k = 0; k < SPECIES; k++) {
    if (r->count[k] && r->em[k] == em) {
      n += r->count[k];
      at = k;
      break;
    }
    if (r->count[k] < r->count[at]) at = k;
  }
  r->em[at] = (u8)em;
  r->count[at] = (u8)(n > 255 ? 255 : n);
}

static u16 capped(u32 n) { return (u16)(n > 0xffff ? 0xffff : n); }

/* Treasure Hunting, the Training School and Challenges, which aren't the weapon's hunts. */
static int set_apart(u32 id) {
  return (id >= 4000 && id < 5000) || (id >= 20000 && id < 23000) || (id >= 61000 && id < 62000);
}

/* RF_HOOK_REWARDS: a cleared quest, with the quest object. */
static void rewards(u8 *quest) {
  if (!quest) return;
  const u8 *file = *(const u8 *const *)(quest + QUEST_FILE);
  if (!file || set_apart(*(const u16 *)(file + FILE_ID))) return;
  const u16 *slain = (const u16 *)(quest + QUEST_SLAIN);
  const u16 *captured = (const u16 *)(quest + QUEST_CAPTURED);
  u32 hunted = 0, caught = 0;
  for (u32 em = 0; em < MONSTERS; em++) {
    if (!large(em)) continue;
    hunted += slain[em] + captured[em];
    caught += captured[em];
  }
  const u32 slot = *(const u16 *)(save + EQUIPPED_WEAPON);
  if (!hunted || slot >= SLOTS) return;
  const u8 *piece = box_slot(slot);
  if (!piece[0] || piece[1] < WEAPON_TYPES) return;
  weapon_record *r = of_slot(slot);
  if (!r) {
    r = new_record();
    if (!r) return;
    clear(r, sizeof(weapon_record));
    r->slot = (u16)(slot + 1);
    r->type = piece[1];
  }
  const u32 id = *(const u16 *)(piece + 2);
  const u32 own = rf_boon_weapons[(piece[1] == WEAPON_TYPES ? 0 : (u32)rf_boon_melee) + id] & 3;
  const u32 rank = file[FILE_RANK] == 5 ? 3 : file[FILE_RANK] == 2 ? 2 : 1;
  const u32 most = own >= 3 ? NOTCHES_3 : own == 2 ? NOTCHES_2 : NAMEABLE;
  if (rank >= own && r->notches < most) r->notches++;
  r->hunts = capped(r->hunts + 1u);
  r->captured = capped(r->captured + caught);
  for (u32 em = 0; em < MONSTERS; em++) {
    if (large(em) && slain[em] + captured[em]) add(r, em, (u32)slain[em] + captured[em]);
  }
}

/* Sold, or replaced by armor: the record is the weapon's, not the slot's next piece's. */
static void pad(u8 *ctrl) {
  (void)ctrl;
  for (u32 i = 0; i < RECORDS; i++) {
    weapon_record *r = &data()->records[i];
    if (!r->slot) continue;
    const u8 *piece = box_slot(r->slot - 1u);
    if (piece[0] && piece[1] == r->type) gone[i] = 0;
    else if (++gone[i] >= GONE) r->slot = 0, gone[i] = 0;
  }
}

/*
 * Sort: each record's number goes along in its slot's used byte, above the
 * bits favorites.c uses there, and is read back where the piece ends up.
 */
void rf_history_tag(void) {
  for (u32 i = 0; i < RECORDS; i++) {
    const u32 slot = data()->records[i].slot;
    if (slot && *box_slot(slot - 1)) *box_slot(slot - 1) |= (u8)((i + 1) << 2);
  }
}

/* `list` is the sorted pieces, which `apply` puts over the box. */
void rf_history_follow(u8 *list, int apply) {
  for (u32 slot = 0; slot < SLOTS; slot++) *box_slot(slot) &= 3;
  for (u32 k = 0; k < SLOTS; k++) {
    u8 *piece = list + k * SLOT_BYTES;
    if (!*piece) break;
    const u32 tag = *piece >> 2;
    *piece &= 3;
    if (apply && tag && tag <= RECORDS) data()->records[tag - 1].slot = (u16)(k + 1);
  }
}

static void menu(u8 *arg) {
  struct rf_menu *call = (struct rf_menu *)arg;
  if (call->game == rf_history_swap) {
    const u32 a = call->args[1] & 0xffff, b = call->args[2] & 0xffff;
    if (a >= SLOTS || b >= SLOTS || a == b) return;
    weapon_record *at_a = of_slot(a), *at_b = of_slot(b);
    if (at_a) at_a->slot = (u16)(b + 1);
    if (at_b) at_b->slot = (u16)(a + 1);
    return;
  }
  /* favorites.c, first, makes Sort's call itself and calls the two above. */
  if (call->game != rf_history_sorted || call->handled || !(call->args[1] & 0xff)) return;
  rf_history_tag();
  call->result = (s32)rf_call8(call->game, call->args[0], call->args[1], call->args[2],
                               call->args[3], 0, 0, 0, 0);
  call->handled = 1;
  rf_history_follow((u8 *)call->result, call->site == (u32)rf_history_site);
}

void rf_weapon_history_init(u32 reason, u8 *s) {
  (void)reason;
  save = s;
  for (u32 i = 0; i < RECORDS; i++) gone[i] = 0;
  if (data()->magic != HISTORY_MAGIC) {
    /* A save new to this: what the slot held was a received card. */
    clear(data(), CARD_BYTES);
    clear(save + CARD_SUMMARY, 40);
    clear(save + CARD_ENTRY, 4);
    data()->magic = HISTORY_MAGIC;
  }
  rf_on(RF_HOOK_REWARDS, rewards);
  rf_on(RF_HOOK_PAD, pad);
  rf_on(RF_HOOK_MENU, menu);
}
