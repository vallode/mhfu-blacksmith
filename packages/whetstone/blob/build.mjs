// Compiles the blob's C sources to relocatable MIPS objects and writes them,
// base64, into src/blob/*-object.ts, so Whetstone (and randomfu, which links
// its own objects with them) links them per disc in Node and the browser
// without a compiler. Needs the clang compile.mjs pins, with the Mips target
// (Homebrew's llvm has it):
//
//   CLANG=/path/to/clang node blob/build.mjs [--check]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBlobs } from "./compile.mjs";

// name: [sources, where the object's TS goes, extra flags]
const BLOBS = {
  runtime: [["runtime.c"], "src/blob"],
  monsterHp: [["monster-hp.c"], "src/blob"],
  // A chased monster is slid back over the floor with the FPU.
  monsters: [["monsters.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  elite: [["elite.c"], "src/blob"],
  aggression: [["aggression.c"], "src/blob"],
  calmSmalls: [["calm-smalls.c"], "src/blob"],
  scent: [["scent.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  dung: [["dung.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  roam: [["roam.c"], "src/blob"],
  felyneFling: [["felyne-fling.c"], "src/blob"],
  poogie: [["poogie.c"], "src/blob"],
  keyQuests: [["key-quests.c"], "src/blob"],
  damage: [["damage.c"], "src/blob"],
  menu: [["menu.c"], "src/blob"],
  sendAll: [["send-all.c"], "src/blob"],
  rewardColors: [["reward-colors.c"], "src/blob"],
  improvePips: [["improve-pips.c"], "src/blob"],
  favorites: [["favorites.c"], "src/blob"],
  weaponHistory: [["weapon-history.c", "weapon-rite.c", "weapon-boon.c"], "src/blob"],
  harvest: [["harvest.c"], "src/blob"],
  // The Seed Shed and Fertilizer Shed in the farm's Renovate list.
  farmUpgrades: [["farm-upgrades.c"], "src/blob"],
  perks: [["perks.c"], "src/blob"],
  combine: [["combine.c"], "src/blob"],
  supplyMark: [["supply-mark.c"], "src/blob"],
  wardrobe: [["wardrobe.c"], "src/blob"],
  putAll: [["put-all.c"], "src/blob"],
  itemSets: [["item-sets.c"], "src/blob"],
  felyneRename: [["felyne-rename.c"], "src/blob"],
  quickEquip: [["quick-equip.c"], "src/blob"],
  faceGender: [["face-gender.c"], "src/blob"],
  helmet: [["helmet.c"], "src/blob"],
  mitigation: [["mitigation.c"], "src/blob"],
  questTime: [["quest-time.c"], "src/blob"],
  trueValues: [["true-values.c"], "src/blob"],
  intro: [["intro.c"], "src/blob"],
  gather: [["gather.c"], "src/blob"],
  sharpnessEdge: [["sharpness-edge.c"], "src/blob"],
  hallMeals: [["hall-meals.c"], "src/blob"],
  // The smithy at the Gathering Hall's front crate.
  hallSmithy: [["hall-smithy.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  // Change Equipment at the Gathering Hall's Item Box.
  hallEquipment: [["hall-equipment.c"], "src/blob"],
  stayInBed: [["stay-in-bed.c"], "src/blob"],
  // A Save game row in the START menu, in the village.
  saveAnywhere: [["save-anywhere.c"], "src/blob"],
  // The contract fee kept in a save made with a quest taken.
  contractFee: [["contract-fee.c"], "src/blob"],
  // A guest's clear of a Guild Urgent Quest counts.
  sharedUrgents: [["shared-urgents.c"], "src/blob"],
  // A speech bubble on a Felyne Kitchen chef with a present.
  chefBubble: [["chef-bubble.c"], "src/blob"],
  // The Peddling Granny's backpack in her stock's color.
  peddlerPack: [["peddler-pack.c"], "src/blob"],
  // More weapons and armor at the weapon merchant.
  merchantGear: [["merchant-gear.c"], "src/blob"],
  // The monster book that replaces the Monster List.
  bestiary: [["bestiary.c"], "src/blob"],
  // The smithy's weapon tree.
  weaponTree: [["weapon-tree.c"], "src/blob"],
  // NEW badges and New Armor in the smithy.
  newGear: [["new-gear.c"], "src/blob"],
  // The Hunter's Pact: its window, pacts and jackpots.
  pact: [["pact.c"], "src/blob"],
  // The pact's vote on an online quest, with online play.
  pactVote: [["pact-vote.c"], "src/blob"],
  // Projects 3D shapes: Allegrex's FPU, single precision only.
  hitboxes: [["hitboxes.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  camera: [["camera.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  ratio: [["ratio.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  targetCamera: [["target-camera.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  questEnd: [["quest-end.c"], "src/blob"],
  endless: [["endless.c"], "src/blob"],
  // The pack's ring of start points takes floats.
  overrun: [["overrun.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  photo: [["photo.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  lightSensitivity: [["light-sensitivity.c"], "src/blob"],
  loadPacing: [["load-pacing.c"], "src/blob"],
  twoComrades: [["two-comrades.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  colourBlind: [["colour-blind.c"], "src/blob"],
  buttonIcons: [["button-icons.c"], "src/blob"],
  swapConfirm: [["swap-confirm.c"], "src/blob"],
  areaExits: [["area-exits.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  wounds: [["wounds.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  silhouette: [["silhouette.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  villageNight: [["village-night.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  // For testing in game: a fifth hunter on a quest.
  extraHunter: [["extra-hunter.c"], "src/blob", ["-mhard-float", "-msingle-float"]],
  // More pouch slots: the Guild perks' (linked with guild.perks), or ModsOptions.pouchSlots for testing.
  pouchSlots: [["pouch-slots.c"], "src/blob"],
  villageGhosts: [
    ["village-ghosts.c", "link.c", "release-notice.c", "ghost-gear.c"],
    "src/blob",
    ["-mhard-float", "-msingle-float"],
  ],
  hallMarks: [["hall-marks.c"], "src/blob"],
  // For testing in game: a mark on the hall's name tags.
  hunterMarks: [["hunter-marks.c"], "src/blob"],
  eventQuests: [["event-quests.c"], "src/blob"],
  linkTest: [["link-test.c"], "test"],
  // release-notice.c alone, which the village ghosts' object links in, for test/intro.test.ts.
  releaseNoticeTest: [["release-notice.c"], "test"],
  demo: [["test/demo.c"], "test"],
  siphashTest: [["test/siphash.c"], "test"],
  commonTest: [["test/common-a.c", "test/common-b.c"], "test", ["-fcommon"]],
};

await buildBlobs(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), BLOBS);
