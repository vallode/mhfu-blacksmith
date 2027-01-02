/**
 * The tour: every screen it knows how to reach. A scene goes on from another's
 * savestate, or from the village's gate, with a line of steps (steps.ts), so
 * a screen three menus deep costs one press.
 *
 * To add one, try its steps out from the nearest scene with `hunt shot`, then
 * put the line here. Keep a scene's name: comparisons go by it.
 */
export interface Scene {
  name: string;
  /** The scene it goes on from; none for the village as `prepare` leaves it. */
  from?: string;
  steps: string;
}

/** Name, the scene it's from ("" for the village's gate), steps. */
type Row = [name: string, from: string, steps: string];

/** Stands before one of the village's people and talks: they answer when faced. */
const talk = (at: string) => `tp:${at} cross:1.5`;
/** Out of the village with the quest on the card, to where its Base Camp fades in. */
const DEPART = "tp:11088,-4,12121 wait:1 square:1 until:quest";
/** Everything a hunt can show on: numbers, gauges, hitboxes (rf_save_data in blob/rf.h). */
const HUD_ON = "save:13=03 save:14=03 save:15=02 save:3664=02 save:3665=02";

const VILLAGE: Row[] = [
  // Day or night is a roll: the tour's village is always the same one.
  ["village", "", "save:3712=03 wait:1"],
  [
    "village-night",
    "",
    "save:3712=02 tp:10270,-200,11420 square:5 until:town wait:1 square:5 until:town tp:11088,-4,12121,180 wait:2",
  ],
  ["village-square", "village", "tp:10120,-704,9300,200 wait:2"],
  ["village-item-shop", "village", talk("10813,-703,9541,180") + " cross:1.5"],
  ["village-item-shop-buy", "village-item-shop", "cross:1.5"],
  ["village-item-shop-sell", "village-item-shop", "down cross:1.5"],
  ["village-item-shop-buy-to-box", "village-item-shop", "down*2 cross:1.5"],
  ["village-gear-shop", "village", talk("11411,-590,9993,180") + " cross:1.5"],
  ["village-gear-shop-kinds", "village-gear-shop", "cross:1.5"],
  ["village-gear-shop-weapons", "village-gear-shop-kinds", "cross:1.5"],
  ["village-peddler", "village", talk("9439,-688,8903,237") + " cross:1.5"],
  ["village-peddler-buy", "village-peddler", "cross:1.5"],
  ["village-peddler-filters", "village-peddler-buy", "select:0.5"],
  ["village-peddler-filtered", "village-peddler-filters", "down*4 cross:0.5"],
  // With her fourth stock (the save's byte +0x44BD), which is half price.
  [
    "village-peddler-sale",
    "village",
    "save:-401955=03 " + talk("9439,-688,8903,237") + " cross:1.5 cross:1.5",
  ],
  ["village-comrades", "village", talk("11000,-3,11811,180") + " cross:1.5"],
  ["village-comrades-hire", "village-comrades", "cross:1.5"],
];

/**
 * Fourteen entries in the wishlist (rf_save_more's arrays, blob/rf.h): two weapons to improve
 * that can be made, one whose parent isn't in the box, one short of materials, one to create,
 * then armor, decorations and more weapons on to a second page.
 */
const WISHES =
  "save:-7272=0102010101030403030304010201 " +
  "save:-7240=0000000001010201010101010000 " +
  "save:-7208=ba003c010600a501730137012d04040005000600dd0301003b011203 " +
  "save:-7144=00000000000000003600070001000400080009000000140000000000";

const SMITHY: Row[] = [
  ["smithy", "village", talk("11277,-688,9821,170") + " cross:1.5"],
  ["smithy-weapons", "smithy", "cross:1.5"],
  ["smithy-weapon-tree", "smithy-weapons", "cross:1.5"],
  ["smithy-weapon-tree-bow", "smithy-weapon-tree", "ltrigger:1"],
  ["smithy-weapon-make", "smithy-weapon-tree", "down*2 cross:1.5"],
  ["smithy-weapon-info", "smithy-weapon-tree", "square:3"],
  ["smithy-weapon-info-stats", "smithy-weapon-info", "select:1.5"],
  ["smithy-weapon-improve", "smithy-weapons", "down cross:1.5"],
  ["smithy-weapon-improve-pick", "smithy-weapon-improve", "right*7:0.2 cross:1.5"],
  ["smithy-armor", "smithy", "down cross:1.5"],
  ["smithy-armor-create", "smithy-armor", "cross:1.5"],
  ["smithy-armor-create-list", "smithy-armor-create", "cross:1.5"],
  ["smithy-armor-improve", "smithy-armor", "down cross:1.5"],
  ["smithy-decorations", "smithy", "down*2 cross:1.5"],
  ["smithy-decorations-create", "smithy-decorations", "cross:1.5"],
  ["smithy-decorations-attach", "smithy-decorations", "down cross:1.5"],
  ["smithy-wishlist", "smithy", WISHES + " down*3 cross:1.5"],
  ["smithy-wishlist-make", "smithy-wishlist", "cross:1.5"],
  ["smithy-wishlist-remove", "smithy-wishlist", "select:0.7"],
  ["smithy-wishlist-needs", "smithy-wishlist", "down*2 cross:0.7"],
  ["smithy-wishlist-page-2", "smithy-wishlist", "right:0.7"],
  ["smithy-wishlist-materials", "smithy-wishlist", "rtrigger:0.7"],
];

const START_MENU: Row[] = [
  ["start", "village", "start:1"],
  ["start-items", "start", "cross:1"],
  ["start-combine", "start", "down cross:1"],
  ["start-combine-ask", "start-combine", "down cross:1"],
  ["start-combine-materials", "start-combine", "triangle:0.7"],
  ["start-gestures", "start", "down*3 cross:1"],
  ["start-gestures-2", "start-gestures", "rtrigger:0.5"],
  ["start-guild-card-window", "start", "down*5 cross:1"],
  ["start-guild-card", "start", "down*5 cross:1 cross:1.5"],
  ["start-page-2", "start", "right:0.7"],
  ["start-status", "start-page-2", "cross:1.5"],
  ["start-status-2", "start-status", "right:1"],
  ["start-status-3", "start-status-2", "right:1"],
  ["start-equipment", "start-page-2", "down cross:1.5"],
  ["start-reference", "start-page-2", "down*2 cross:1.5"],
  ["start-combo-list", "start-reference", "cross:1.5"],
  ["start-monster-list", "start-reference", "down cross:1.5"],
  ["start-monster-hitzones", "start-monster-list", "rtrigger:1.5"],
  ["start-monster-status", "start-monster-hitzones", "rtrigger:1.5"],
  // Second Comrade owned, with the Active Roster's first two coming along.
  [
    "start-comrade-info",
    "start-reference",
    "save:2063=04 save:13580=03 save:13692=03 down*2 cross:1.5",
  ],
  ["start-item-list", "start-reference", "down*3 cross:1.5"],
  ["start-options", "start-page-2", "down*3 cross:1.5"],
  ["start-added", "start", "up:0.7"],
  ["start-wishlist", "start-added", "up*3 cross:1.5"],
  ["start-hunt-statistics", "start-added", "up*2 cross:1.5"],
  ["start-hunt-statistics-monsters", "start-hunt-statistics", "ltrigger:1"],
  ["start-hunt-statistics-quest", "start-hunt-statistics-monsters", "ltrigger:1"],
  ["start-requests", "start-added", "up cross:1.5"],
  ["start-photo-mode", "start-added", "cross:2"],
  ["start-photo-mode-gear", "start-photo-mode", "ltrigger:0.5 down right:0.5"],
  ["start-photo-mode-gesture", "start-photo-mode", "rtrigger:0.5 down*3 right:0.5"],
  ["start-photo-mode-anchor", "start-photo-mode", "down*3 right:0.5"],
  ["whetstone-hud", "start-page-2", "down*6 cross:1.5"],
  ["whetstone-hud-display", "whetstone-hud", "rtrigger:0.7"],
  ["whetstone-numbers", "whetstone-hud-display", "rtrigger:0.7"],
  ["whetstone-camera", "whetstone-numbers", "rtrigger:0.7"],
  ["whetstone-graphics", "whetstone-camera", "rtrigger:0.7"],
  ["whetstone-hunter", "whetstone-graphics", "rtrigger:0.7"],
  ["whetstone-sound", "whetstone-hunter", "rtrigger:0.7"],
  ["whetstone-accessibility", "whetstone-sound", "rtrigger:0.7"],
  ["whetstone-online", "whetstone-accessibility", "rtrigger:0.7"],
  ["whetstone-online-setup", "whetstone-online", "cross:1.5"],
];

const BOX: Row[] = [
  ["box", "village", "tp:10120,-704,9100,90 square:1.5"],
  ["box-put", "box", "cross:1"],
  ["box-take", "box", "down cross:1"],
  ["box-take-filters", "box-take", "select:1"],
  ["box-take-plants", "box-take-filters", "down*4 cross:1"],
  ["box-combine", "box", "down*2 cross:1.5"],
  ["box-combine-page-2", "box-combine", "right:0.7"],
  ["box-combine-ask", "box-combine", "cross:1"],
  ["box-combine-materials", "box-combine", "triangle:0.7"],
  ["box-combine-plants", "box-combine-materials", "select:1 down*4 cross:1"],
  ["box-sell-parts", "box", "down*5 cross:1.5 cross:1 select:1 down*7 cross:1"],
  ["box-equipment", "box", "down*3 cross:1.5"],
  ["box-change-equipment", "box-equipment", "cross:1.5"],
  ["box-skill-info", "box-change-equipment", "square:1.5"],
  ["box-equipment-sets", "box-equipment", "down cross:1.5"],
  ["box-sort", "box-change-equipment", "select:1.5"],
  ["box-item-sets", "box", "down*6 cross:1"],
  ["box-item-sets-ask", "box-item-sets", "down cross:1"],
  ["box-layered-armor", "box", "down*7 cross:1.5"],
  ["box-layered-armor-pieces", "box-layered-armor", "ltrigger:0.7"],
  ["box-layered-armor-chest", "box-layered-armor-pieces", "select:0.5 down*3 cross:0.7"],
  ["box-layered-armor-weapon", "box-layered-armor-pieces", "select:0.5 down cross:0.7"],
  // A Tigrex look, dyed blue with yellow trim, its weapon's too, the hunter turned to face the camera.
  [
    "box-layered-armor-dyes",
    "box-layered-armor",
    "save:3064=0d011d010f010a010801 rtrigger:4 rtrigger*3:0.4 save:-5752=3636363636 save:-5591=30 wait:0.5",
  ],
];

const HOUSE: Row[] = [
  ["house", "village", "tp:10270,-200,11420 square:5 until:town wait:2"],
  ["house-bed", "house", "tp:2340,0,640 square:2"],
  ["house-box", "house", "tp:2150,0,1300,300 square:1.5"],
  ["house-bookshelf", "house", "tp:1900,0,800 wait:0.5 square:2"],
  ["house-hair-clothes", "house-bookshelf", "down:0.7 cross:3"],
  ["house-change-name", "house-hair-clothes", "up:0.7 cross:2.5"],
  ["kitchen", "house", "tp:1790,0,965 square:5 until:town wait:2"],
  ["kitchen-order", "kitchen", "tp:5038,0,5274,180 square:2 cross:1.5"],
  ["kitchen-order-second", "kitchen-order", "cross:1.5"],
  ["kitchen-board", "kitchen", "tp:5450,0,5725 square:2"],
  ["kitchen-board-skills", "kitchen-board", "down cross:1.5 cross:1.5"],
  ["kitchen-board-active", "kitchen-board", "down*2 cross:1.5 cross:1.5"],
  ["kitchen-board-armor", "kitchen-board", "down*3 cross:1.5"],
];

const HALL: Row[] = [
  ["hall", "village", "tp:9126,-700,9130 square:5 until:town wait:2"],
  ["hall-low-rank", "hall", talk("4110,4,5555,270") + " cross:2"],
  ["hall-low-rank-board", "hall-low-rank", "cross:1.5 cross:2"],
  ["hall-high-rank", "hall", talk("4130,4,5400,270") + " cross:2"],
  ["hall-shop", "hall", talk("4902,4,4619,180") + " cross:1.5"],
  ["hall-poogie", "hall", "walk:0,1:1 walk:1,0:1.5 wait:5"],
  ["hall-perks", "hall", talk("5378,4,5322,180") + " cross:3"],
  ["hall-perks-zoomed-out", "hall-perks", "ltrigger:1.5"],
  ["hall-perks-islands", "hall-perks", "select:3"],
  ["hall-requests", "hall", "tp:4546,-20,4496 wait:0.5 square:1.5"],
  ["hall-requests-deliver", "hall-requests", "down*2 wait:0.5"],
  ["hall-requests-done", "hall-requests", "save:-5809=05 save:-5805=01 wait:0.5"],
  ["hall-requests-claimed", "hall-requests-done", "cross:1.5"],
];

/** The Training School, and one of its quests: arcade_task's menus, then game_task with gear and a pouch it lends. */
const SCHOOL: Row[] = [
  ["school", "village", "tp:8314,-700,9748 square:5 wait:3"],
  ["school-solo", "school", "cross:2"],
  ["school-battle", "school-solo", "cross:2"],
  ["school-equipment", "school-battle", "cross:4"],
  ["school-equipment-ask", "school-equipment", "cross:1"],
  ["school-pact", "school-equipment-ask", "left cross:1 until:quest wait:8"],
  ["school-camp", "school-pact", "down cross:8"],
  ["school-start", "school-camp", "start:1"],
  ["school-start-page-2", "school-start", "right:0.7"],
  ["school-start-added", "school-start", "up:0.7"],
  ["school-wishlist-empty", "school-start-added", "up*2 cross:1.5"],
  ["school-wishlist", "school-start-added", `${WISHES} up*2 cross:1.5`],
  ["school-wishlist-page-2", "school-wishlist", "right:0.7"],
  ["school-wishlist-materials", "school-wishlist", "rtrigger:0.7"],
];

const FARM: Row[] = [
  ["farm", "village", "tp:12283,-110,11787 square:6 until:town wait:2"],
  ["farm-field", "farm", "tp:11568,60,9061,192 wait:1.5"],
  ["farm-fishing", "farm", "tp:7803,113,9465,320 wait:1.5"],
  ["farm-box", "farm", "tp:11790,-20,7482 square:1.5"],
];

const QUEST: Row[] = [
  ["chief", "village", "tp:10540,-781,8577 cross:1.5 cross:2"],
  ["chief-quest", "chief", "up*3 cross:2 cross:2 right*7"],
  ["chief-quest-details", "chief-quest", "down:1"],
  ["nekoht", "village", talk("10220,-735,8465,180") + " cross:2"],
  ["nekoht-urgent", "nekoht", "cross:1.5 cross:2"],
  // A Swarm of Hermitaurs: a Base Camp, large and small monsters, a pact.
  ["pact", "chief-quest", `cross:1.5 cross:2 cross:1.5 ${HUD_ON} ${DEPART} wait:4`],
  ["pact-picked", "pact", "cross:1"],
  ["pact-seal", "pact-picked", "down:1"],
  ["quest-camp", "pact-picked", "down cross:8"],
  ["quest-start", "quest-camp", "start:1"],
  ["quest-start-page-2", "quest-start", "right:0.7"],
  ["quest-start-added", "quest-start", "up:0.7"],
  // The town's overlay is away here: a routine that calls into it crashes in these.
  ["quest-wishlist-empty", "quest-start-added", "up*2 cross:1.5"],
  ["quest-wishlist", "quest-start-added", `${WISHES} up*2 cross:1.5`],
  ["quest-wishlist-page-2", "quest-wishlist", "right:0.7"],
  ["quest-wishlist-remove", "quest-wishlist", "select:0.7"],
  ["quest-wishlist-materials", "quest-wishlist", "rtrigger:0.7"],
  ["quest-requests", "quest-start-added", "cross:1.5"],
  ["quest-info", "quest-start", "down*2 cross:1.5"],
  ["quest-area", "quest-camp", "area:111 wait:1"],
  // Akantor's one arena: a large monster at once.
  ["fight-intro", "nekoht-urgent", `cross:1.5 cross:2 cross:1.5 ${HUD_ON} ${DEPART} wait:12`],
  ["fight-pact", "fight-intro", "wait:20"],
  ["fight", "fight-pact", "down cross:4"],
  ["fight-hit", "fight", "triangle:0.5 strike wait:0.2"],
  // Attack and defense from seeds, a Cool Drink, stamina juice in its last seconds and an attack song.
  [
    "fight-buffs",
    "fight",
    "hunter:980=0a00181528001815 hunter:1572=100e0000100e hunter:1698=100e wait:0.3 hunter:982=a80c hunter:986=4605 hunter:1572=8c0a0000b400 hunter:1698=0807 wait:0.3",
  ],
  ["fight-end", "fight", "triangle:0.5 weaken strike wait:4"],
  ["fight-carving", "fight-end", "wait:12"],
  ["quest-end", "fight-carving", "start:1"],
  ["quest-end-ask", "quest-end", "cross:1"],
  ["quest-end-wishlist", "fight-carving", `${WISHES} start:1 right:0.7 down*3 cross:1.5`],
  // An emergency quest: settled as the hunt is departed on, and due at the tenth without one (emergency_waits).
  [
    "emergency-offer",
    "nekoht-urgent",
    `save:3775=09 cross:1.5 cross:2 cross:1.5 ${HUD_ON} ${DEPART} wait:32 down cross:4 triangle:0.5 weaken strike wait:16 start:1 cross:1 left cross:3`,
  ],
  ["emergency-offer-rewards", "emergency-offer", "right*2 up:0.5"],
  ["results", "quest-end-ask", "left cross:20"],
  ["results-rewards", "results", "cross:1"],
  ["results-statistics", "results", "select:1.5"],
  ["results-statistics-quest", "results-statistics", "ltrigger:1"],
  ["results-sent", "results", "down*2 cross:1.5"],
];

export const SCENES: Scene[] = [VILLAGE, SMITHY, START_MENU, BOX, HOUSE, HALL, SCHOOL, FARM, QUEST]
  .flat()
  .map(([name, from, steps]) => ({ name, steps, ...(from ? { from } : {}) }));
