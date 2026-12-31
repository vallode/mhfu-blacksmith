/*
 * The weapons' records, which weapon-history.c keeps and weapon-rite.c shows
 * and names. They're in the received Guild Card slot before Whetstone's save
 * data (src/patches/guild-card-space.ts).
 */
#ifndef RF_WEAPON_HISTORY_H
#define RF_WEAPON_HISTORY_H
#include "rf.h"

#define WEAPON_TYPES 5 /* and up: 5 melee, 6 ranged */

/* The slot, its summary and table entry. */
#define CARD_BYTES 4216
#define HISTORY (RF_SAVE_DATA - CARD_BYTES)
#define CARD_SUMMARY (0x687d0 + 94 * 40)
#define CARD_ENTRY (0x6a384 + 94 * 4)
#define HISTORY_MAGIC 0x31485752 /* "RWH1" */

#define RECORDS 50
/* A boon is an offered material's, for good (weapon-rite.c), applied by weapon-boon.c. */
#define BOONS 3
#define BOON_ATTACK 1   /* +4% */
#define BOON_AFFINITY 2 /* +15% */
#define BOON_ELEMENT 3  /* element or status +15% */
/* In a weapon's byte of rf_boon_weapons: its rank 1 to 3, which is its boons, and: */
#define WEAPON_ELEMENT 4
#define SPECIES 24
#define NAMEABLE 10    /* notches: a weapon can be named, and its record is kept */
#define NOTCHES_2 30   /* the second boon's */
#define NOTCHES_3 60   /* and the third's */
#define NAME_CHARS 20  /* a given name's most, as the game's own longest names, which its windows fit */
#define WEAPON_NAME 25 /* its UTF-8, then 0: accented letters take 2 bytes, so over 4 of them leave room for fewer */

typedef struct {
  u16 slot; /* the box slot + 1, 0 for a free record */
  u8 type;  /* the weapon's, 5 or 6 */
  u8 notches; /* hunts of the weapon's rank or above, no more than its boons need */
  u16 hunts, captured; /* every hunt it was on */
  char name[WEAPON_NAME]; /* empty: the game's own */
  u8 boons[BOONS];        /* BOON_*, 0 for none yet */
  u8 em[SPECIES];         /* the monsters hunted most with it */
  u8 count[SPECIES];      /* and how many of each, up to 255; 0 for an unused entry */
} weapon_record;

typedef struct {
  u32 empty; /* always 0: an empty Guild Card slot to the game */
  u32 magic;
  weapon_record records[RECORDS];
  u8 told; /* the smith has said what ten notches are for */
} weapon_history;

_Static_assert(sizeof(weapon_record) == 84, "a record's size is in saves");
_Static_assert(sizeof(weapon_history) <= CARD_BYTES, "the history is one Guild Card slot");

#endif
