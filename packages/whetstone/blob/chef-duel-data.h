/*
 * The Felyne Kitchen's tables for the chef duel (chef-duel.c), written by
 * scripts/chef-duel-data.ts from data/kitchen.json, data/strings/en.json and
 * data/monsters/: don't edit. The game's English names; the blob's text is English on every disc.
 */
#ifndef CHEF_DUEL_DATA_H
#define CHEF_DUEL_DATA_H

#define DUEL_CHEF_NAMES 192
#define DUEL_INGREDIENTS 80
#define DUEL_CHEF_TYPES 32
#define DUEL_CATEGORIES 7
#define DUEL_TIERS 5
#define DUEL_PAIRS 28

/* Chef names by the save's name byte. */
static const char duel_chef_names_text[] =
    "Arthur\0Arnold\0Almond\0Ashley\0Apple\0Annie\0Alan\0Emmanuelle\0Gary\0Khan\0Kid\0Gilbert\0"
    "Graham\0Crystal\0Kei\0Kain\0Cocoa\0Conan\0Shiva\0Jim\0Shoe\0Sammy\0Shot\0Silvia\0Scorpion\0"
    "Scott\0Sarah\0Diana\0Dan\0Rob\0Chibi\0Charles\0David\0Timothy\0Telly\0Drew\0Thomas\0Donald\0"
    "Toni\0Tom\0Dora\0Natalie\0Pai\0Patricia\0Hank\0Pete\0Pia\0Shelly\0Fay\0Blake\0Helga\0Boyd\0"
    "Brandon\0Mack\0Marco\0Mai\0Micha\0Milo\0Musashi\0Yoshitsune\0Rafael\0Rey\0Leon\0Laura\0"
    "Oscar\0Oliver\0Ken\0Bucky\0Kojiro\0Simon\0Ludovic\0Jessica\0Jesper\0Jasmine\0Jack\0"
    "Gianluigi\0Ginger\0Enric\0Spike\0Sebastian\0Sofie\0Charlie\0Tracy\0Hanzo\0Benkei\0Holly\0"
    "Maggie\0Masamune\0Misty\0Janet\0Molly\0Florian\0Ryu\0Lilly\0Laurie\0Rocky\0Akira\0Adrian\0"
    "Allen\0Ibuki\0Udon\0Edge\0Edgar\0Alexis\0Erin\0Origami\0Brian\0Gatcha\0Gal\0Kartia\0Karen\0"
    "Gearoid\0Gingham\0Chrissy\0Kuu\0Andore\0Amar\0Calamari\0Hart\0Kotaro\0Kaori\0Comma\0Cole\0"
    "Siren\0Zak\0Satin\0Salsa\0Sanchez\0Samba\0Jet\0Jon\0Sugar\0Cureton\0Jiraiya\0James\0Stefan\0"
    "Steve\0Smashy\0Daigo\0Dyne\0Tap\0Ricciardi\0Tango\0Chyme\0Epperson\0Texas\0Stevenson\0Tofu\0"
    "Tornado\0Summer\0Nell\0BokChoy\0Puzzle\0Patton\0Honey\0Hannah\0Hayato\0Barbara\0Peter\0"
    "Nico\0Hinata\0Hyoushi\0Petunia\0Franco\0Bruce\0Bell\0Velvet\0Feroa\0Boogie\0Polka\0Pulpa\0"
    "Lauren\0BonBon\0Bond\0Mike\0Miguel\0Miko\0Melchor\0Mossberg\0Peach\0Rain\0Rakka\0Rush\0"
    "Latte\0Route\0Rin\0Wanamaker\0Remy\0Rock\0Robo\0Baker\0Watson\0";
static const u16 duel_chef_names[] = {0, 7, 14, 21, 28, 34, 40, 45, 56, 61, 66, 70, 78, 85, 93, 97, 102, 108, 114, 120, 124, 129, 135, 140, 147, 156, 162, 168, 174, 178, 182, 188, 196, 202, 210, 216, 221, 228, 235, 240, 244, 249, 257, 261, 270, 275, 280, 284, 291, 295, 301, 307, 312, 320, 325, 331, 335, 341, 346, 354, 365, 372, 376, 381, 387, 393, 400, 404, 410, 417, 423, 431, 439, 446, 454, 459, 469, 476, 482, 488, 498, 504, 512, 518, 524, 531, 537, 544, 553, 559, 565, 571, 579, 583, 589, 596, 602, 608, 615, 621, 627, 632, 637, 643, 650, 655, 663, 669, 676, 680, 687, 693, 701, 709, 717, 721, 728, 733, 742, 747, 754, 760, 766, 771, 777, 781, 787, 793, 801, 807, 811, 815, 821, 829, 837, 843, 850, 856, 863, 869, 874, 878, 888, 894, 900, 909, 915, 925, 930, 938, 945, 950, 958, 965, 972, 978, 985, 992, 1000, 1006, 1011, 1018, 1026, 1034, 1041, 1047, 1052, 1059, 1065, 1072, 1078, 1084, 1091, 1098, 1103, 1108, 1115, 1120, 1128, 1137, 1143, 1148, 1154, 1159, 1165, 1171, 1175, 1185, 1190, 1195, 1200, 1206};

/* Ingredient names by ID; an ID's tier is the chefs it needs, less one (ID / 16). */
static const char duel_ingredient_names_text[] =
    "Meat Scraps\0Tough Meat\0Rubbery Jerky\0Pumpkin\0Twinshroom\0Jungle Onion\0Clamchip\0"
    "Scalefish\0Bone Taco\0Chunky Rice\0Furahiya Wheat\0Mixed Beans\0Oily Raisins\0Sticky Cream\0"
    "Powdered Cheese\0Hopi\0Cubesteak\0Spicy Sausage\0Wild Bacon\0Spotted Onion\0Young Potato\0"
    "Mild Herb\0Sliced Cactus\0Snake Salmon\0Tuna Head\0Hardtack\0Snowy Rice\0Fruity Jam\0"
    "Northern Orange\0Carefree Yogurt\0Aged Cheese\0Furahiya Cola\0Juicy Rib Roast\0Meatwagon\0"
    "Great Mutton\0Cudgel Onion\0Western Parsley\0Spicy Carrots\0Horseshoe Crab\0Curved Shrimp\0"
    "Spiky Blowfish\0Warwheat\0Kut Beans\0Tasty Rice\0Frozen Apples\0Buffalo Butter\0"
    "Chili Cheese\0Panish\0Princess Pork\0Gator Ribmeat\0Dragon Foot\0Cannon Lettuce\0"
    "Rare Onion\0Scented Celery\0King Squid\0Queen Shrimp\0Pink Caviar\0Megabagel\0"
    "Ancient Beans\0Kokoto Rice\0Burning Mango\0Lifejam\0Royale Cheese\0Blessed Wine\0"
    "Dragon Tail\0Bigmeat\0Dragon Head\0King Turkey\0King Truffle\0Fatty Tomato\0Demonshroom\0"
    "1000-Year Crab\0Hairy Tuna\0Crimson Seabream\0Heaven Bread\0Gold Rice\0Soul Beans\0"
    "Emerald Durian\0Kirin Cheese\0Goldenfish Brew\0";
static const u16 duel_ingredient_names[] = {0, 12, 23, 37, 45, 56, 69, 78, 88, 98, 110, 125, 137, 150, 163, 179, 184, 194, 208, 219, 233, 246, 256, 270, 283, 293, 302, 313, 324, 340, 356, 368, 382, 398, 408, 421, 434, 450, 464, 479, 493, 508, 517, 527, 538, 552, 567, 580, 587, 601, 615, 627, 642, 653, 668, 679, 692, 704, 714, 728, 740, 754, 762, 776, 789, 801, 809, 821, 833, 846, 859, 871, 886, 897, 914, 927, 937, 948, 963, 976};
static const u8 duel_ingredient_category[] = {0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 5, 5, 6, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 5, 5, 6, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 5, 6, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 5, 6};

/* Each chef type's speciality in each category, 0 to 3 (the save's chef record +6). */
static const u8 duel_affinity[DUEL_CHEF_TYPES][DUEL_CATEGORIES] = {
    {3, 0, 0, 0, 0, 0, 0},
    {0, 3, 0, 0, 0, 0, 0},
    {0, 0, 3, 0, 0, 0, 0},
    {0, 0, 0, 3, 0, 0, 0},
    {2, 0, 0, 0, 0, 2, 0},
    {0, 0, 0, 0, 1, 0, 1},
    {0, 0, 0, 0, 0, 2, 0},
    {0, 0, 0, 0, 0, 0, 2},
    {0, 0, 0, 0, 2, 0, 0},
    {0, 0, 0, 0, 0, 1, 0},
    {1, 0, 0, 1, 0, 0, 0},
    {0, 1, 0, 1, 0, 0, 0},
    {1, 0, 1, 0, 0, 0, 0},
    {0, 1, 0, 0, 0, 0, 0},
    {1, 0, 0, 0, 1, 0, 0},
    {0, 1, 0, 0, 0, 1, 0},
    {0, 0, 1, 0, 0, 0, 1},
    {0, 0, 2, 0, 2, 0, 0},
    {0, 0, 0, 2, 0, 2, 0},
    {2, 0, 0, 0, 0, 0, 2},
    {0, 0, 0, 0, 0, 1, 0},
    {0, 0, 0, 3, 0, 0, 2},
    {0, 3, 0, 0, 2, 0, 0},
    {0, 0, 3, 0, 0, 2, 0},
    {0, 0, 1, 2, 0, 0, 0},
    {1, 0, 2, 0, 0, 0, 0},
    {0, 2, 0, 1, 0, 0, 0},
    {2, 1, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 3, 0, 0},
    {0, 0, 0, 0, 0, 3, 0},
    {0, 0, 0, 0, 0, 0, 3},
    {0, 0, 0, 0, 3, 0, 3}};

/*
 * The meal two categories make, by tier (chefs hired, less one) and pair: one with a drawback (a bad
 * pair), one whose best boost is Attack or Defense, or any other, none included.
 */
enum { MEAL_OTHER, MEAL_STAT, MEAL_BAD };
static const u8 duel_meals[DUEL_TIERS][DUEL_PAIRS] = {
    {0, 0, 2, 0, 0, 0, 1, 1, 0, 2, 0, 0, 0, 1, 0, 2, 0, 1, 0, 0, 0, 2, 0, 0, 2, 0, 2, 0},
    {0, 2, 0, 1, 0, 2, 0, 1, 0, 1, 1, 2, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 1, 0, 2, 1, 2, 0, 2, 1, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0, 2, 1, 0, 0, 0},
    {0, 0, 0, 2, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 2, 1, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0},
    {0, 0, 0, 0, 2, 0, 0, 1, 1, 0, 0, 0, 2, 1, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0}};

/*
 * What's this? The parts a win can find in the dish: each large monster's own (dropped by at most
 * 4 species, never gathered, sold or combined, nor an Account Item), its 4 rarest,
 * rarest first, by rank (low, high, G; a rank without any has the nearest one's), 0 after the last.
 * Each list once, in duel_find_rows (the first empty), and each monster's by rank as its place there.
 */
#define DUEL_FIND_MONSTERS 60
#define DUEL_FIND_RANKS 3
#define DUEL_FIND_PICKS 4
static const u8 duel_find_monsters[DUEL_FIND_MONSTERS] = {1, 2, 6, 7, 8, 11, 14, 15, 17, 20, 21, 22, 26, 27, 28, 31, 33, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 58, 59, 60, 64, 65, 67, 68, 71, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89};
static const u16 duel_find_rows[135][DUEL_FIND_PICKS] = {
    {0, 0, 0, 0},
    {523, 529, 545, 520},
    {524, 529, 530, 523},
    {525, 524, 530, 531},
    {780, 778, 776, 782},
    {780, 776, 782, 781},
    {391, 393, 385, 388},
    {392, 391, 393, 389},
    {392, 390, 394, 384},
    {691, 693, 698, 692},
    {468, 482, 484, 0},
    {468, 486, 487, 483},
    {551, 560, 545, 559},
    {552, 560, 551, 559},
    {553, 552, 561, 558},
    {635, 640, 645, 643},
    {637, 641, 635, 645},
    {638, 645, 642, 636},
    {581, 276, 578, 0},
    {578, 582, 581, 277},
    {579, 583, 582, 278},
    {627, 271, 623, 0},
    {627, 628, 271, 623},
    {626, 628, 624, 272},
    {404, 267, 401, 0},
    {404, 401, 267, 268},
    {405, 402, 404, 268},
    {515, 470, 473, 0},
    {470, 473, 516, 515},
    {471, 474, 517, 516},
    {590, 267, 587, 0},
    {592, 590, 588, 268},
    {591, 592, 589, 269},
    {675, 645, 673, 671},
    {675, 671, 645, 674},
    {356, 349, 354, 353},
    {356, 353, 350, 352},
    {364, 358, 270, 362},
    {362, 364, 359, 363},
    {371, 366, 267, 370},
    {371, 370, 367, 268},
    {683, 682, 688, 686},
    {686, 682, 683, 690},
    {684, 690, 685, 689},
    {780, 778, 790, 788},
    {781, 779, 776, 786},
    {523, 529, 545, 532},
    {524, 523, 529, 530},
    {525, 524, 530, 523},
    {391, 393, 398, 388},
    {392, 390, 394, 397},
    {404, 267, 406, 0},
    {404, 406, 267, 268},
    {405, 404, 407, 268},
    {409, 412, 415, 417},
    {410, 413, 411, 414},
    {559, 552, 551, 577},
    {553, 552, 561, 576},
    {525, 524, 530, 542},
    {651, 635, 634, 645},
    {648, 652, 645, 635},
    {649, 645, 653, 635},
    {675, 645, 680, 678},
    {675, 678, 645, 681},
    {581, 276, 584, 0},
    {584, 582, 581, 277},
    {585, 583, 582, 278},
    {515, 468, 476, 479},
    {476, 479, 516, 515},
    {477, 480, 517, 516},
    {633, 271, 629, 0},
    {628, 633, 271, 629},
    {628, 632, 630, 272},
    {493, 669, 495, 498},
    {493, 495, 675, 498},
    {493, 675, 496, 199},
    {551, 570, 545, 559},
    {552, 551, 570, 559},
    {553, 552, 551, 561},
    {696, 694, 699, 702},
    {697, 696, 702, 699},
    {294, 435, 427, 437},
    {432, 429, 296, 435},
    {433, 437, 430, 297},
    {427, 294, 447, 451},
    {444, 448, 296, 451},
    {445, 449, 297, 452},
    {466, 462, 460, 458},
    {467, 458, 462, 466},
    {726, 714, 717, 724},
    {728, 714, 727, 720},
    {302, 727, 728, 715},
    {711, 692, 698, 712},
    {711, 692, 699, 712},
    {707, 712, 695, 700},
    {768, 769, 765, 766},
    {735, 736, 729, 738},
    {740, 730, 732, 736},
    {302, 740, 730, 733},
    {752, 741, 744, 750},
    {748, 752, 746, 750},
    {759, 741, 744, 756},
    {748, 759, 757, 746},
    {302, 748, 757, 288},
    {509, 507, 504, 627},
    {504, 510, 509, 507},
    {505, 511, 199, 509},
    {323, 324, 325, 0},
    {323, 324, 296, 326},
    {780, 778, 797, 795},
    {781, 776, 779, 792},
    {608, 593, 597, 605},
    {593, 597, 608, 605},
    {596, 594, 598, 608},
    {804, 803, 805, 806},
    {347, 340, 344, 345},
    {347, 344, 341, 343},
    {409, 415, 417, 419},
    {409, 416, 418, 412},
    {410, 417, 424, 414},
    {862, 903, 861, 0},
    {861, 904, 862, 338},
    {26, 656, 0, 0},
    {656, 27, 657, 0},
    {622, 612, 609, 618},
    {614, 620, 611, 618},
    {376, 271, 372, 380},
    {377, 271, 374, 378},
    {489, 488, 490, 491},
    {297, 436, 439, 440},
    {296, 297, 452, 455},
    {493, 199, 635, 501},
    {493, 199, 509, 508},
    {815, 809, 814, 810},
    {456, 466, 467, 463}};
static const u8 duel_finds[DUEL_FIND_MONSTERS][DUEL_FIND_RANKS] = {
    {1, 2, 3},
    {4, 4, 5},
    {6, 7, 8},
    {9, 9, 9},
    {10, 11, 11},
    {12, 13, 14},
    {15, 16, 17},
    {18, 19, 20},
    {21, 22, 23},
    {24, 25, 26},
    {27, 28, 29},
    {30, 31, 32},
    {33, 34, 34},
    {35, 36, 36},
    {37, 38, 38},
    {39, 40, 40},
    {41, 42, 43},
    {44, 44, 45},
    {46, 47, 48},
    {49, 7, 50},
    {51, 52, 53},
    {54, 54, 55},
    {56, 56, 57},
    {47, 47, 58},
    {59, 60, 61},
    {62, 63, 63},
    {64, 65, 66},
    {67, 68, 69},
    {70, 71, 72},
    {73, 74, 75},
    {76, 77, 78},
    {79, 79, 80},
    {81, 82, 83},
    {84, 85, 86},
    {87, 87, 88},
    {89, 90, 91},
    {92, 93, 94},
    {95, 95, 95},
    {96, 97, 98},
    {89, 90, 90},
    {99, 100, 100},
    {101, 102, 103},
    {104, 105, 106},
    {107, 108, 108},
    {109, 109, 110},
    {111, 112, 113},
    {114, 114, 114},
    {115, 116, 116},
    {117, 118, 119},
    {120, 120, 121},
    {122, 122, 123},
    {124, 124, 125},
    {126, 126, 127},
    {128, 128, 128},
    {129, 129, 129},
    {130, 130, 130},
    {131, 131, 131},
    {132, 132, 132},
    {133, 133, 133},
    {134, 134, 134}};

#endif
