/*
 * Whether the smithy lists a create entry, and makes it, as the game's
 * creatable(_, table, entry, 0) (EU 0x0885DFA0) answers, without the game's
 * own counts: the caller says whether the pouch and box hold enough of each
 * material (its own counts, made once for every entry). The game counts the
 * pouch for each material of each entry, about a thousand instructions an
 * entry (and with more pouch slots, each count is a call through hook 8);
 * asked of every entry at once, as the weapon tree and new gear do, that was
 * a lag spike on opening the smithy.
 *
 * What creatable answers (src/patches/weapon-tree.ts checks its code):
 * - 0 if the entry is G rank's (its byte at +1 is 2) and the gate isn't open;
 * - else 2 if there's enough of every material (one with no item or amount is
 *   enough);
 * - else 1 if any material with an item and amount is a key (its byte at
 *   +20 + k) and the hunter has found every key material;
 * - else 1 when its byte at +1 is set (always listed), else 0: an entry
 *   with a key not yet found falls back to that byte too.
 */
#ifndef SMITHY_CHECK_H
#define SMITHY_CHECK_H

extern const u8 rf_tree_found[];      /* found(_, item): 1 once the hunter has found the item */
extern const u8 rf_tree_gate[];       /* gate(save, 14): nonzero once G rank's gear is open */
extern u8 *const rf_tree_gate_save[]; /* what creatable passes the gate */

#define CHECK_LISTED 1
#define CHECK_CAN_MAKE 2
#define RECORD_ALWAYS 1 /* the byte: 1 always listed, 2 that and G rank's */
#define RECORD_G_RANK 2
#define RECORD_MATERIALS 4 /* four of {u16 item, s16 amount} */
#define RECORD_KEYS 20     /* a byte a material: a key */
#define RECORD_SLOTS 4
#define GATE_G_RANK 14
#define FOUND 1

static u32 smithy_check(const u8 *record, u32 enough) {
  if (record[RECORD_ALWAYS] == RECORD_G_RANK &&
      !(rf_call8(rf_tree_gate, (u32)*rf_tree_gate_save, GATE_G_RANK, 0, 0, 0, 0, 0, 0) & 0xff)) {
    return 0;
  }
  if (enough) return CHECK_CAN_MAKE;
  u32 keys = 0, found = 0;
  for (u32 k = 0; k < RECORD_SLOTS; k++) {
    const u16 *m = (const u16 *)(record + RECORD_MATERIALS + k * 4);
    if (!m[0] || !m[1] || !record[RECORD_KEYS + k]) continue;
    keys++;
    if ((rf_call8(rf_tree_found, 0, m[0], 0, 0, 0, 0, 0, 0) & 0xff) == FOUND) found++;
  }
  if (keys && keys == found) return CHECK_LISTED;
  return record[RECORD_ALWAYS] ? CHECK_LISTED : 0;
}

#endif
