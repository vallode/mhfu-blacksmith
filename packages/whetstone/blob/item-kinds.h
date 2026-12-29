/*
 * The kinds of items a list can be filtered by, and their names: the Item
 * List's categories (scripts/item-reference-data.ts) with the small ones
 * together, and the live bait (Cricket, Worm, Firefly, Frog) with the bugs, not
 * the tools. For item-filters.c and peddler-stock.c.
 */
#ifndef RF_ITEM_KINDS_H
#define RF_ITEM_KINDS_H
#include "rf.h"

/* KIND_ALL is no filter, whose row each list names for itself; Other is what no range has. */
enum {
  KIND_ALL,
  KIND_CONSUMABLES,
  KIND_TOOLS,
  KIND_AMMO,
  KIND_PLANTS,
  KIND_ORES,
  KIND_FISH,
  KIND_MONSTERS,
  KIND_JEWELS,
  KIND_COINS,
  KIND_OTHER,
  ITEM_KINDS
};
static const char *const item_kind_names[ITEM_KINDS] = {
    0,        "Consumables",   "Tools",  "Ammo & Coatings", "Plants", "Ores & Spheres", "Fish & Bugs",
    "Monster Parts", "Jewels", "Coins & Tickets", "Other"};

static inline u32 item_kind(u32 item) {
  static const struct {
    u16 first, last;
    u8 kind;
  } ranges[] = {
      {7, 56, KIND_CONSUMABLES}, {57, 92, KIND_TOOLS},    {93, 135, KIND_AMMO},
      {136, 139, KIND_FISH},     {140, 160, KIND_TOOLS},    {161, 196, KIND_PLANTS},
      {197, 228, KIND_ORES},     {229, 265, KIND_FISH},     {266, 815, KIND_MONSTERS},
      {884, 943, KIND_COINS},    {944, 1115, KIND_JEWELS},
  };
  for (u32 k = 0; k < sizeof ranges / sizeof *ranges; k++) {
    if (item >= ranges[k].first && item <= ranges[k].last) return ranges[k].kind;
  }
  return KIND_OTHER;
}

#endif
