/*
 * The Request Board's tables. requests.c includes this for the reward crates,
 * which are resident. requests-board.c defines RF_REQUESTS_BOARD_TABLES first,
 * for what may be posted, which only the town needs. IDs are data/'s.
 */
#ifndef RF_REQUESTS_TABLES_H
#define RF_REQUESTS_TABLES_H

#include "requests.h"

#ifndef RF_REQUESTS_BOARD_TABLES

#define C(client, rank) ((client) | (rank) << 4)
/* { items, zenny in tens, quantities, client and rank } */
const struct rf_req_crate rf_req_crates[] = {
    /* ===== 1. Hunt Crates (5 clients * 4 crate tiers * 3 variants = 60) ===== */
    /* Blacksmith: Early LR, Late LR, HR, GR */
    {{202, 203, 223}, 70, {6, 5, 1}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{204, 223, 0}, 80, {3, 2, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{203, 204, 0}, 75, {6, 2, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{204, 224, 0}, 110, {4, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{205, 203, 223}, 120, {2, 6, 2}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{204, 210, 224}, 130, {3, 1, 1}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{205, 215, 224}, 220, {3, 1, 2}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_HR)},
    {{206, 225, 0}, 250, {3, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_HR)},
    {{205, 206, 224}, 240, {3, 2, 2}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_HR)},
    {{207, 226, 0}, 480, {3, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_GR)},
    {{208, 206, 226}, 500, {3, 3, 1}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_GR)},
    {{207, 209, 226}, 540, {2, 1, 1}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_GR)},
    /* Apothecary: Early LR, Late LR, HR, GR */
    {{8, 161, 0}, 65, {4, 6, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{7, 251, 161}, 70, {6, 4, 4}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{65, 64, 7}, 75, {2, 6, 5}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{8, 161, 13}, 100, {5, 6, 2}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{15, 18, 251}, 110, {2, 2, 5}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{65, 24, 8}, 115, {3, 2, 4}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{31, 37, 161}, 210, {1, 2, 6}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_HR)},
    {{14, 19, 0}, 230, {2, 2, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_HR)},
    {{15, 25, 161}, 220, {2, 3, 6}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_HR)},
    {{31, 37, 0}, 440, {2, 2, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_GR)},
    {{16, 19, 31}, 480, {1, 2, 1}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_GR)},
    {{26, 14, 186}, 460, {2, 2, 2}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_GR)},
    /* Peddling Granny: Early LR, Late LR, HR, GR */
    {{161, 7, 0}, 65, {8, 4, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{186, 187, 161}, 75, {1, 1, 5}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{8, 64, 69}, 70, {3, 5, 4}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{280, 266, 8}, 110, {1, 3, 3}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{186, 187, 161}, 105, {2, 2, 6}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{161, 266, 0}, 100, {10, 3, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{186, 187, 161}, 200, {2, 2, 8}, C(REQ_CLIENT_GRANNY, REQ_RANK_HR)},
    {{31, 161, 266}, 220, {1, 8, 4}, C(REQ_CLIENT_GRANNY, REQ_RANK_HR)},
    {{280, 250, 0}, 230, {2, 3, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_HR)},
    {{32, 37, 186}, 450, {1, 2, 2}, C(REQ_CLIENT_GRANNY, REQ_RANK_GR)},
    {{280, 187, 161}, 440, {2, 3, 8}, C(REQ_CLIENT_GRANNY, REQ_RANK_GR)},
    {{31, 186, 266}, 460, {2, 2, 4}, C(REQ_CLIENT_GRANNY, REQ_RANK_GR)},
    /* Pokke Farm: Early LR, Late LR, HR, GR */
    {{251, 252, 161}, 65, {5, 4, 5}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{253, 254, 76}, 70, {4, 4, 2}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{252, 234, 0}, 75, {5, 4, 0}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{257, 253, 76}, 105, {3, 4, 2}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{254, 250, 161}, 110, {5, 2, 6}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{252, 234, 257}, 115, {5, 5, 2}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{250, 257, 0}, 200, {3, 3, 0}, C(REQ_CLIENT_FARM, REQ_RANK_HR)},
    {{258, 253, 0}, 220, {2, 6, 0}, C(REQ_CLIENT_FARM, REQ_RANK_HR)},
    {{258, 234, 161}, 230, {2, 6, 8}, C(REQ_CLIENT_FARM, REQ_RANK_HR)},
    {{255, 258, 0}, 440, {2, 2, 0}, C(REQ_CLIENT_FARM, REQ_RANK_GR)},
    {{260, 250, 0}, 460, {1, 5, 0}, C(REQ_CLIENT_FARM, REQ_RANK_GR)},
    {{255, 259, 161}, 480, {1, 1, 8}, C(REQ_CLIENT_FARM, REQ_RANK_GR)},
    /* Guild Master: Early LR, Late LR, HR, GR */
    {{64, 66, 223}, 80, {6, 2, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{77, 76, 65}, 85, {2, 2, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{65, 69, 223}, 80, {2, 4, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{79, 65, 224}, 120, {1, 3, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{78, 66, 77}, 125, {1, 3, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{13, 69, 224}, 120, {2, 5, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{79, 65, 224}, 250, {1, 4, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_HR)},
    {{87, 78, 0}, 260, {2, 1, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_HR)},
    {{31, 14, 225}, 280, {1, 2, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_HR)},
    {{226, 87, 65}, 520, {1, 2, 4}, C(REQ_CLIENT_GUILD, REQ_RANK_GR)},
    {{32, 79, 226}, 550, {1, 2, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_GR)},
    {{78, 208, 226}, 540, {2, 2, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_GR)},

    /* ===== 2. Elder Sighting Crates (3 ranks * 2 variants = 6, Guild Master) ===== */
    {{224, 31, 205}, 160, {2, 1, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{79, 87, 224}, 160, {1, 2, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{225, 31, 206}, 340, {2, 1, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_HR)},
    {{225, 87, 37}, 340, {1, 2, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_HR)},
    {{227, 208, 31}, 650, {1, 2, 1}, C(REQ_CLIENT_GUILD, REQ_RANK_GR)},
    {{227, 32, 87}, 650, {1, 1, 2}, C(REQ_CLIENT_GUILD, REQ_RANK_GR)},

    /* ===== 3. Field Stipend Crates (5 clients * 4 crate tiers * 2 variants = 40) ===== */
    /* Blacksmith */
    {{202, 203, 0}, 35, {4, 3, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{204, 223, 0}, 40, {2, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{204, 203, 0}, 55, {3, 4, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{205, 223, 0}, 60, {1, 2, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{205, 224, 0}, 110, {2, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_HR)},
    {{206, 215, 0}, 120, {2, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_HR)},
    {{207, 206, 0}, 240, {2, 2, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_GR)},
    {{208, 225, 0}, 250, {2, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_GR)},
    /* Apothecary */
    {{161, 7, 0}, 35, {4, 4, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{8, 251, 0}, 40, {2, 3, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{8, 161, 0}, 55, {3, 4, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{65, 24, 0}, 60, {2, 2, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_LR)},
    {{161, 37, 0}, 110, {6, 1, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_HR)},
    {{25, 8, 0}, 115, {2, 3, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_HR)},
    {{31, 161, 0}, 220, {1, 6, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_GR)},
    {{26, 37, 0}, 240, {2, 1, 0}, C(REQ_CLIENT_APOTHECARY, REQ_RANK_GR)},
    /* Peddling Granny */
    {{161, 64, 0}, 35, {5, 4, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{7, 69, 0}, 35, {5, 3, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{161, 266, 0}, 55, {6, 2, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{186, 187, 0}, 60, {1, 1, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_LR)},
    {{161, 266, 0}, 105, {6, 3, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_HR)},
    {{280, 186, 0}, 115, {1, 1, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_HR)},
    {{280, 161, 0}, 220, {1, 6, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_GR)},
    {{186, 187, 0}, 230, {2, 2, 0}, C(REQ_CLIENT_GRANNY, REQ_RANK_GR)},
    /* Pokke Farm */
    {{251, 252, 0}, 35, {4, 3, 0}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{253, 254, 0}, 40, {3, 2, 0}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{254, 257, 0}, 55, {3, 2, 0}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{252, 234, 0}, 60, {4, 3, 0}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{250, 257, 0}, 105, {2, 2, 0}, C(REQ_CLIENT_FARM, REQ_RANK_HR)},
    {{258, 253, 0}, 115, {1, 4, 0}, C(REQ_CLIENT_FARM, REQ_RANK_HR)},
    {{255, 258, 0}, 220, {1, 2, 0}, C(REQ_CLIENT_FARM, REQ_RANK_GR)},
    {{250, 253, 0}, 230, {4, 5, 0}, C(REQ_CLIENT_FARM, REQ_RANK_GR)},
    /* Guild Master */
    {{64, 65, 0}, 40, {4, 2, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{77, 76, 0}, 45, {2, 1, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{66, 69, 0}, 60, {2, 4, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{77, 65, 0}, 65, {2, 2, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_LR)},
    {{65, 66, 0}, 120, {3, 3, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_HR)},
    {{79, 69, 0}, 130, {1, 4, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_HR)},
    {{79, 65, 0}, 250, {1, 3, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_GR)},
    {{87, 78, 0}, 260, {1, 1, 0}, C(REQ_CLIENT_GUILD, REQ_RANK_GR)},

    /* ===== 4. Surplus Barter Crates (Blacksmith & Farm * 3 ranks * 2 variants = 12) ===== */
    /* Blacksmith */
    {{204, 203, 0}, 25, {2, 3, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{202, 223, 0}, 30, {5, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_LR)},
    {{205, 224, 0}, 75, {2, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_HR)},
    {{206, 0, 0}, 85, {2, 0, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_HR)},
    {{207, 0, 0}, 160, {2, 0, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_GR)},
    {{208, 225, 0}, 180, {2, 1, 0}, C(REQ_CLIENT_BLACKSMITH, REQ_RANK_GR)},
    /* Pokke Farm */
    {{161, 252, 0}, 25, {5, 3, 0}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{253, 8, 0}, 30, {3, 2, 0}, C(REQ_CLIENT_FARM, REQ_RANK_LR)},
    {{161, 250, 0}, 75, {6, 2, 0}, C(REQ_CLIENT_FARM, REQ_RANK_HR)},
    {{257, 8, 0}, 80, {2, 3, 0}, C(REQ_CLIENT_FARM, REQ_RANK_HR)},
    {{258, 161, 0}, 160, {2, 6, 0}, C(REQ_CLIENT_FARM, REQ_RANK_GR)},
    {{255, 31, 0}, 180, {1, 1, 0}, C(REQ_CLIENT_FARM, REQ_RANK_GR)},
};
#undef C
const u32 rf_req_crate_count = sizeof rf_req_crates / sizeof rf_req_crates[0];
_Static_assert(sizeof rf_req_crates / sizeof rf_req_crates[0] ==
                   REQ_CRATE_BARTER_BASE + REQ_CRATE_BARTER_COUNT,
               "rf_req_crates: every band has its variants");

#else

enum {
  REQ_FAMILY_BIRD,    /* bird wyverns */
  REQ_FAMILY_PISCINE, /* piscine wyverns */
  REQ_FAMILY_CARAPACE,
  REQ_FAMILY_FLYING, /* flying wyverns */
  REQ_FAMILY_FANGED, /* fanged beasts */
  REQ_FAMILY_ELDER
};

/* Large monsters; min_tier and max_tier are REQ_TIER_* (LR1..GR). */
struct rf_req_large {
  u8 em, min_tier, max_tier, family, client, can_capture;
};
static const struct rf_req_large rf_req_larges[] = {
    /* LR1 (Village 1-2* / HR1) */
    {77, REQ_TIER_LR1, REQ_TIER_HR2, REQ_FAMILY_BIRD, REQ_CLIENT_GRANNY, 1},      /* Giadrome */
    {68, REQ_TIER_LR1, REQ_TIER_HR2, REQ_FAMILY_FANGED, REQ_CLIENT_FARM, 1},      /* Bulldrome */
    {27, REQ_TIER_LR1, REQ_TIER_HR2, REQ_FAMILY_BIRD, REQ_CLIENT_GUILD, 1},       /* Velocidrome */
    {6, REQ_TIER_LR1, REQ_TIER_GR, REQ_FAMILY_BIRD, REQ_CLIENT_GRANNY, 1},        /* Yian Kut-Ku */
    /* LR2 (Village 3-4* / HR2) */
    {28, REQ_TIER_LR2, REQ_TIER_HR2, REQ_FAMILY_BIRD, REQ_CLIENT_APOTHECARY, 1},  /* Gendrome */
    {31, REQ_TIER_LR2, REQ_TIER_HR2, REQ_FAMILY_BIRD, REQ_CLIENT_APOTHECARY, 1},  /* Iodrome */
    {8, REQ_TIER_LR2, REQ_TIER_HR2, REQ_FAMILY_PISCINE, REQ_CLIENT_FARM, 1},      /* Cephadrome */
    {52, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_FANGED, REQ_CLIENT_FARM, 1},       /* Congalala */
    {48, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_CARAPACE, REQ_CLIENT_BLACKSMITH, 1}, /* Daimyo Hermitaur */
    {20, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_BIRD, REQ_CLIENT_APOTHECARY, 1},   /* Gypceros */
    {15, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_APOTHECARY, 1}, /* Khezu */
    {51, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_FANGED, REQ_CLIENT_GUILD, 1},      /* Blangonga */
    {21, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_PISCINE, REQ_CLIENT_FARM, 1},      /* Plesioth */
    {22, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_BLACKSMITH, 1}, /* Basarios */
    {67, REQ_TIER_LR2, REQ_TIER_GR, REQ_FAMILY_CARAPACE, REQ_CLIENT_BLACKSMITH, 1}, /* Shogun Ceanataur */
    /* LR3 (Village 5-6* / HR3) */
    {38, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_BIRD, REQ_CLIENT_GRANNY, 1},       /* Blue Yian Kut-Ku */
    {39, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_BIRD, REQ_CLIENT_APOTHECARY, 1},   /* Purple Gypceros */
    {45, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_APOTHECARY, 1}, /* Red Khezu */
    {46, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_PISCINE, REQ_CLIENT_FARM, 1},      /* Green Plesioth */
    {1, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},       /* Rathian */
    {37, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},      /* Pink Rathian */
    {11, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},      /* Rathalos */
    {49, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},      /* Azure Rathalos */
    {17, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_BLACKSMITH, 1}, /* Gravios */
    {47, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_BLACKSMITH, 1}, /* Black Gravios */
    {14, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_BLACKSMITH, 1}, /* Diablos */
    {43, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_BLACKSMITH, 1}, /* Black Diablos */
    {26, REQ_TIER_LR3, REQ_TIER_HR2, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},     /* Monoblos */
    {44, REQ_TIER_LR3, REQ_TIER_HR2, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},     /* White Monoblos */
    {75, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},      /* Tigrex */
    {78, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_BIRD, REQ_CLIENT_GUILD, 1},        /* Yian Garuga */
    {54, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_ELDER, REQ_CLIENT_GUILD, 0},       /* Kushala Daora */
    {59, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_ELDER, REQ_CLIENT_GUILD, 0},       /* Chameleos */
    {65, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_ELDER, REQ_CLIENT_GUILD, 0},       /* Teostra */
    {64, REQ_TIER_LR3, REQ_TIER_HR2, REQ_FAMILY_ELDER, REQ_CLIENT_GUILD, 0},      /* Lunastra */
    {33, REQ_TIER_LR3, REQ_TIER_GR, REQ_FAMILY_ELDER, REQ_CLIENT_GUILD, 0},       /* Kirin */
    /* HR1 (Village 7* / HR4) */
    {82, REQ_TIER_HR1, REQ_TIER_GR, REQ_FAMILY_BIRD, REQ_CLIENT_APOTHECARY, 1},   /* Hypnocatrice */
    /* HR2 (Village 8-9* / HR5-6) */
    {81, REQ_TIER_HR2, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_GUILD, 1},      /* Nargacuga */
    {41, REQ_TIER_HR2, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_BLACKSMITH, 1}, /* Silver Rathalos */
    {42, REQ_TIER_HR2, REQ_TIER_GR, REQ_FAMILY_FLYING, REQ_CLIENT_BLACKSMITH, 1}, /* Gold Rathian */
    {53, REQ_TIER_HR2, REQ_TIER_GR, REQ_FAMILY_FANGED, REQ_CLIENT_GUILD, 1},      /* Rajang */
    /* GR (HR7+ / G*1-3) */
    {83, REQ_TIER_GR, REQ_TIER_GR, REQ_FAMILY_PISCINE, REQ_CLIENT_BLACKSMITH, 1}, /* Lavasioth */
    {84, REQ_TIER_GR, REQ_TIER_GR, REQ_FAMILY_FANGED, REQ_CLIENT_BLACKSMITH, 1},  /* Copper Blangonga */
    {85, REQ_TIER_GR, REQ_TIER_GR, REQ_FAMILY_FANGED, REQ_CLIENT_FARM, 1},        /* Emerald Congalala */
    {86, REQ_TIER_GR, REQ_TIER_GR, REQ_FAMILY_CARAPACE, REQ_CLIENT_BLACKSMITH, 1}, /* Plum D.Hermitaur */
    {87, REQ_TIER_GR, REQ_TIER_GR, REQ_FAMILY_CARAPACE, REQ_CLIENT_BLACKSMITH, 1}, /* Terra S.Ceanataur */
};

/* Small monsters to cull. */
struct rf_req_small {
  u8 em, min_tier, client, goal;
};
static const struct rf_req_small rf_req_smalls[] = {
    {5, REQ_TIER_LR1, REQ_CLIENT_FARM, 8},        /* Bullfango */
    {19, REQ_TIER_LR1, REQ_CLIENT_APOTHECARY, 8}, /* Vespoid */
    {24, REQ_TIER_LR1, REQ_CLIENT_BLACKSMITH, 8}, /* Hornetaur */
    {16, REQ_TIER_LR1, REQ_CLIENT_GUILD, 10},     /* Velociprey */
    {13, REQ_TIER_LR1, REQ_CLIENT_APOTHECARY, 10}, /* Genprey */
    {30, REQ_TIER_LR2, REQ_CLIENT_APOTHECARY, 10}, /* Ioprey */
    {35, REQ_TIER_LR1, REQ_CLIENT_GRANNY, 10},    /* Giaprey */
    {66, REQ_TIER_LR2, REQ_CLIENT_BLACKSMITH, 8}, /* Hermitaur */
    {73, REQ_TIER_LR2, REQ_CLIENT_BLACKSMITH, 8}, /* Ceanataur */
    {63, REQ_TIER_LR3, REQ_CLIENT_GUILD, 6},      /* Remobra */
    {62, REQ_TIER_LR2, REQ_CLIENT_FARM, 8},       /* Conga */
    {61, REQ_TIER_LR2, REQ_CLIENT_GRANNY, 8},     /* Blango */
    {57, REQ_TIER_LR3, REQ_CLIENT_GRANNY, 5},     /* Shakalaka */
    {34, REQ_TIER_LR2, REQ_CLIENT_FARM, 6},       /* Cephalos */
};

/* Fieldwork: gathers at one kind of point (game.h's NODE_*) in an area. */
struct rf_req_gather {
  u8 area, node_kind, min_tier, goal, client;
};
static const struct rf_req_gather rf_req_gathers[] = {
    {REQ_AREA_FOREST, NODE_HAND, REQ_TIER_LR1, 10, REQ_CLIENT_GRANNY},
    {REQ_AREA_FOREST, NODE_BUG, REQ_TIER_LR1, 5, REQ_CLIENT_FARM},
    {REQ_AREA_DESERT, NODE_MINE, REQ_TIER_LR2, 6, REQ_CLIENT_BLACKSMITH},
    {REQ_AREA_DESERT, NODE_HAND, REQ_TIER_LR2, 10, REQ_CLIENT_APOTHECARY},
    {REQ_AREA_SWAMP, NODE_HAND, REQ_TIER_LR2, 10, REQ_CLIENT_APOTHECARY},
    {REQ_AREA_SWAMP, NODE_MINE, REQ_TIER_LR2, 6, REQ_CLIENT_BLACKSMITH},
    {REQ_AREA_VOLCANO, NODE_MINE, REQ_TIER_LR3, 8, REQ_CLIENT_BLACKSMITH},
    {REQ_AREA_VOLCANO, NODE_HAND, REQ_TIER_LR3, 8, REQ_CLIENT_GUILD},
    {REQ_AREA_JUNGLE, NODE_BUG, REQ_TIER_LR1, 5, REQ_CLIENT_FARM},
    {REQ_AREA_JUNGLE, NODE_HAND, REQ_TIER_LR1, 10, REQ_CLIENT_APOTHECARY},
    {REQ_AREA_SNOWY, NODE_MINE, REQ_TIER_LR1, 6, REQ_CLIENT_BLACKSMITH},
    {REQ_AREA_SNOWY, NODE_HAND, REQ_TIER_LR1, 10, REQ_CLIENT_GRANNY},
    {REQ_AREA_GREAT_FOREST, NODE_BUG, REQ_TIER_HR1, 8, REQ_CLIENT_FARM},
    {REQ_AREA_GREAT_FOREST, NODE_HAND, REQ_TIER_HR1, 12, REQ_CLIENT_GUILD},
};

/* Surplus delivery: a common drop, the monster it's from, its rank (REQ_RANK_*) and how many. */
struct rf_req_delivery {
  u16 item;
  u8 em, rank, goal;
};
static const struct rf_req_delivery rf_req_deliveries[] = {
    {520, 1, REQ_RANK_LR, 5},  /* Rathian Scale, Rathian */
    {526, 1, REQ_RANK_LR, 5},  /* Rathian Shell, Rathian */
    {548, 11, REQ_RANK_LR, 5}, /* Rathalos Scale, Rathalos */
    {554, 11, REQ_RANK_LR, 5}, /* Rathalos Shell, Rathalos */
    {385, 6, REQ_RANK_LR, 5},  /* Kut-Ku Shell, Yian Kut-Ku */
    {401, 20, REQ_RANK_LR, 5}, /* Rubbery Hide, Gypceros */
    {470, 21, REQ_RANK_LR, 5}, /* Plesioth Scale, Plesioth */
    {495, 48, REQ_RANK_LR, 5}, /* Hermitaur Shell, Daimyo Hermitaur */
    {432, 51, REQ_RANK_LR, 5}, /* Blangonga Pelt, Blangonga */
    {444, 52, REQ_RANK_LR, 5}, /* Congalala Pelt, Congalala */
    {521, 1, REQ_RANK_HR, 5},  /* Rathian Scale+, Rathian */
    {549, 11, REQ_RANK_HR, 5}, /* Rathalos Scale+, Rathalos */
    {383, 6, REQ_RANK_HR, 5},  /* Kut-Ku Scale+, Yian Kut-Ku */
    {386, 6, REQ_RANK_HR, 5},  /* Kut-Ku Carapace, Yian Kut-Ku */
    {402, 20, REQ_RANK_HR, 5}, /* Rubbery Hide+, Gypceros */
    {471, 21, REQ_RANK_HR, 5}, /* Plesioth Scale+, Plesioth */
    {588, 22, REQ_RANK_HR, 5}, /* Basarios Carpace, Basarios */
    {433, 51, REQ_RANK_HR, 5}, /* Blangonga Pelt+, Blangonga */
    {445, 52, REQ_RANK_HR, 5}, /* Congalala Pelt+, Congalala */
    {612, 81, REQ_RANK_HR, 5}, /* Black Narga Pelt, Nargacuga */
    {522, 1, REQ_RANK_GR, 5},  /* ThckRathianScl, Rathian */
    {550, 11, REQ_RANK_GR, 5}, /* Hrd Rathalos Scl, Rathalos */
    {595, 75, REQ_RANK_GR, 5}, /* ThickTigrexScale, Tigrex */
    {610, 81, REQ_RANK_GR, 5}, /* ThickNargaScale, Nargacuga */
    {488, 83, REQ_RANK_GR, 5}, /* ThckLavasiothScl, Lavasioth */
    {439, 84, REQ_RANK_GR, 5}, /* C.BlangongaPelt+, Copper Blangonga */
    {453, 85, REQ_RANK_GR, 5}, /* E.CongalalaPelt+, Emerald Congalala */
    {501, 86, REQ_RANK_GR, 5}, /* PlumD.HermitrShl, Plum D.Hermitaur */
    {513, 87, REQ_RANK_GR, 5}, /* TerraCeanatrShl, Terra S.Ceanataur */
    {506, 67, REQ_RANK_GR, 5}, /* HvyCeanataurShl, Shogun Ceanataur */
};

#endif
#endif
