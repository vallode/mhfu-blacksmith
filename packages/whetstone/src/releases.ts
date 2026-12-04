/**
 * Whetstone's releases, newest first: its release notes, written for
 * players. The newest one's version is `WHETSTONE_VERSION` (`version.ts`).
 *
 * Don't add releases by hand: a PR adds a one-line note in `changes/`, and
 * `pnpm release:whetstone` turns the notes into a release (README, "Versions
 * and release notes").
 */
import type { WhetstoneKey } from "./settings.js";

export type ChangeKind = "feature" | "change" | "fix" | "misc";

export interface Release {
  /**
   * The day it came out, as "2026.12.01". A second release the same day is
   * "2026.12.01.2", a third ".3".
   */
  version: string;
  /**
   * Whether a save from the release before keeps working: false when
   * Whetstone's save data moved, so the player should start a fresh one.
   */
  savesCarryOver: boolean;
  /**
   * What changed, each with its kind. Releases from before change notes have
   * no kind, and name the option a change is about instead.
   */
  changes: readonly { kind?: ChangeKind; option?: WhetstoneKey; text: string }[];
}

export const RELEASES: readonly Release[] = [
  {
    version: "2026.12.03.15",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "Pacts pay weapons and armor much less often, as a piece is worth several hunts' materials: about one hard pact in five, and hardly ever a lighter one, with no more than one piece a quest. Where a quest has no materials left rare enough for a pact, it pays a bigger stack of something less rare.",
      },
      {
        option: "guild.perks",
        text: "Armory makes pacts pay weapons and armor a little more often, instead of opening every medium pact to them. Master's Due no longer makes them more common, and Your Terms no longer turns a reward into one.",
      },
      {
        option: "pact.enabled",
        text: "Weapons and armor from pacts are now mostly ones made from what the quest gives, the hunted monster's own parts first: when a High Rank Rathalos hunt offers equipment, it's mostly made from Rathalos parts. Now and then a card still offers any piece that fits the quest's stars. Equipment you don't own still comes up far more than what you do.",
      },
      {
        option: "pact.enabled",
        text: "On gathering quests, pacts mostly pay what you can gather there (ores, bugs, mushrooms) and equipment made from it, not the parts and equipment of a large monster that happens to be about. Hard pacts there can pay a pile of what you gather, such as 10 Mellanje Ore.",
      },
    ],
  },
  {
    version: "2026.12.03.14",
    savesCarryOver: true,
    changes: [
      {
        option: "hud.size",
        text: "The quest HUD can be drawn smaller, at 75% or 50% of its size: your health, sharpness and name in the top left corner, and the item bar in the bottom right. Switch it in game with HUD size in the START menu's Whetstone entry. Monster health gauges under your name shrink with it. The minimap keeps its own setting.",
      },
      {
        option: "hud.minimapSize",
        text: "The smaller minimap is drawn more exactly on an emulator that renders at a higher resolution: its icons stay where they belong on the map, without stray lines at their edges.",
      },
    ],
  },
  {
    version: "2026.12.03.13",
    savesCarryOver: true,
    changes: [
      {
        text: "The Gallery's monster scenes play from the title screen again: starting one before you loaded a save could crash the game.",
      },
    ],
  },
  {
    version: "2026.12.03.12",
    savesCarryOver: true,
    changes: [
      {
        text: "Your Guild Cards are safe: the game keeps 95 received cards, where it used to keep 3 and lose the rest. Cards an earlier version already dropped don't come back. Don't go back to an earlier version with this save: it drops all but 3 again.",
      },
    ],
  },
  {
    version: "2026.12.03.11",
    savesCarryOver: true,
    changes: [
      {
        text: "End a quest when you like: once it's over you have two minutes to carve, mine and gather, and holding SELECT goes straight to the rewards. A prompt in the top right corner shows the time left. It's on every disc and replaces the After a quest setting and its Normal, Short and Instant. A tap of SELECT still kicks.",
      },
    ],
  },
  {
    version: "2026.12.03.10",
    savesCarryOver: true,
    changes: [
      {
        option: "pouch.bulkCombine",
        text: "Combine Items at the Item Box asks how many too: left and right pick up to what the ingredients and the box allow, and the result says how many failed.",
      },
    ],
  },
  {
    version: "2026.12.03.9",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "The game is paused while you choose your pacts, so a monster near where you start no longer attacks you behind the cards.",
      },
      {
        option: "guild.perks",
        text: "Sighting's 10 seconds and Provoker's wait before a rage stand still while the game is paused, so they don't run out while you choose your pacts.",
      },
    ],
  },
  {
    version: "2026.12.03.8",
    savesCarryOver: true,
    changes: [
      {
        option: "farm.harvestAll",
        text: "Harvest all now shows a card of the items sent to the Item Box, instead of a line for each in the message log. × closes the card.",
      },
    ],
  },
  {
    version: "2026.12.03.7",
    savesCarryOver: true,
    changes: [
      {
        option: "hud.minimapSize",
        text: "The quest's minimap can be drawn smaller, at 75% or 50% of its size, in the top right corner where it was. Switch it in game with Minimap size in the START menu's Whetstone entry.",
      },
    ],
  },
  {
    version: "2026.12.03.6",
    savesCarryOver: true,
    changes: [
      {
        option: "monsterAi.scent",
        text: "New: Khezu hunts by scent. Khezu and Red Khezu notice you from any side, and Smoke Bombs do nothing to them. A Dung Bomb takes their nose away: they finish their move, then search for you for 10 seconds, unless you hit them. Each one after that works for less time.",
      },
    ],
  },
  {
    version: "2026.12.03.5",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "New pact, Hunted: every large monster in the quest knows where you are, follows you from area to area and stays with you. Only your Base Camp is safe.",
      },
      {
        option: "pact.enabled",
        text: "New pact, Unseen: on a delivery or small-monster quest with a large monster about, the quest fails if it ever notices you.",
      },
    ],
  },
  {
    version: "2026.12.03.4",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "No supply box empties long supply boxes whole, where half of one could stay, but leaves the quest's key items (Paw Passes, Ballista and Cannon shot, and items the quest's objectives ask for). It isn't offered on gathering quests, in Treasure Hunting or where the box holds only key items.",
      },
      {
        option: "pact.enabled",
        text: "The Lost pouch jackpot now really empties the pouch you hunt with; it isn't offered with an empty pouch.",
      },
      {
        option: "guild.perks",
        text: "Second Look draws a pact card a new reward where no other penalty fits the quest, as on a gunner's gathering quests, where it did nothing.",
      },
    ],
  },
  {
    version: "2026.12.03.3",
    savesCarryOver: true,
    changes: [
      {
        option: "guild.perks",
        text: "The Felyne island's comrade route has a new perk, Watchful Eye (comrade level 10, 20,000 Guild Points): a thin line under your comrade's name plate, as wide as the plate at full health. It behaves like your own health bar: green, sliding as health changes, with the health just lost in red. Monster health gauges move down a little to make room.",
      },
    ],
  },
  {
    version: "2026.12.03.2",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "Hunter's Pact: Deliver 50% more and Deliver twice as many now really ask for more. The quest isn't complete until you've delivered the new number, and its goal line shows that number.",
      },
    ],
  },
  {
    version: "2026.12.03",
    savesCarryOver: true,
    changes: [
      {
        option: "guild.perks",
        text: "While your hunter is on a gathering, mining, bug or fishing spot with their weapon sheathed and free to act, a small icon for it and the □ button show above their head.",
      },
    ],
  },
  {
    version: "2026.12.02.4",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "The Hunter's Pact favors weapons and armor you don't own yet: a piece you already have comes up far less often.",
      },
    ],
  },
  {
    version: "2026.12.02.3",
    savesCarryOver: true,
    changes: [
      {
        option: "hud.damageNumbers",
        text: 'Critical hits land with a bang: the number slams in bigger with a "!", strobing red and yellow as it squashes and bounces, hops up and throws off sparks. One for 100 or more gets a "!!" and a few more sparks. A negative critical sinks away in grey. In Light sensitivity mode, nothing strobes.',
      },
    ],
  },
  {
    version: "2026.12.02.2",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "The Hunter's Pact waits until you clear your first urgent quest, Hunter Rank 2 in the Guild or 2★ in the Village, whichever comes first.",
      },
    ],
  },
  {
    version: "2026.12.02",
    savesCarryOver: true,
    changes: [
      {
        option: "hunter.hideHelmet",
        text: "New: Hide helmet. Your hunter shows their hair instead of their helmet, which is still worn, defense and skills and all. Switch it in game under START → Whetstone → Helmet: in town the hunter changes at once, in a quest once you're back in town.",
      },
    ],
  },
  {
    version: "2026.12.01.17",
    savesCarryOver: true,
    changes: [
      {
        option: "mods.lightSensitivity",
        text: "Light sensitivity mode hides full-screen whiteout flashes such as Flash Bombs and Gypceros's head-crest flash, while leaving their gameplay effects unchanged, and can be switched in game from the START menu's Whetstone entry.",
      },
    ],
  },
  {
    version: "2026.12.01.16",
    savesCarryOver: true,
    changes: [
      {
        option: "elites.enabled",
        text: "An elite that's after you follows you into the next area straight away, and quicker, where other monsters walk off on their own, and it doesn't lose track of you while you're apart.",
      },
    ],
  },
  {
    version: "2026.12.01.15",
    savesCarryOver: true,
    changes: [
      {
        text: "The quest reward screen tints each item's cell by where it came from (blue Quest, gold Bonus, green Capture, orange Break, purple Pact) and shows a matching source label above the reward box for the hovered item.",
      },
    ],
  },
  {
    version: "2026.12.01.14",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "The No supply box pact now empties the supply box: the quest's supplies no longer turn up in it.",
      },
    ],
  },
  {
    version: "2026.12.01.13",
    savesCarryOver: true,
    changes: [
      {
        option: "hall.meals",
        text: "Eating at the Gathering Hall's table no longer crashes the game once the hunter puts the drink down. The hall can't show the kitchen's own messages, so the meal's stats, the kitchen skill and a chef's new level now show as short lines of Whetstone's own, in English.",
      },
    ],
  },
  {
    version: "2026.12.01.12",
    savesCarryOver: true,
    changes: [
      {
        option: "boot.skip",
        text: "Straight to Press START has the title's music and sounds again: skipping the notice and logos also skipped loading them, so the title menu was silent.",
      },
    ],
  },
  {
    version: "2026.12.01.11",
    savesCarryOver: true,
    changes: [
      {
        option: "monsterList.bestiary",
        text: "The Overview and Status pages no longer list the Damage button, which only changes the Hitzones page.",
      },
    ],
  },
  {
    version: "2026.12.01.10",
    savesCarryOver: false,
    changes: [
      {
        text: "Each disc saves in a folder of its own, SAVEDATA/WHSTONE_EU, WHSTONE_US, WHSTONE_JP or WHSTONE_FUC, not the folder the unmodified game uses, so a Whetstone disc never reads or overwrites a vanilla save. It starts with a new save; to carry a hunter over, copy the files in the old folder (ULES01213, ULUS10391 or ULJM05500) into the new one.",
      },
    ],
  },
  {
    version: "2026.12.01.9",
    savesCarryOver: true,
    changes: [
      {
        option: "village.chest",
        text: "The House keeps its own Item Box, walls and textures after you walk in from Pokke Village, where the village's Item Box took them. Walking between the village and the House takes a moment longer, as the Gathering Hall door does.",
      },
    ],
  },
  {
    version: "2026.12.01.8",
    savesCarryOver: true,
    changes: [
      {
        option: "camera.fov",
        text: "Your House keeps the game's own field of view, so a wider one no longer shows the sky past its walls. The village, the Gathering Hall, the Felyne Kitchen and quests keep the one you chose.",
      },
    ],
  },
  {
    version: "2026.12.01.7",
    savesCarryOver: true,
    changes: [
      {
        option: "camera.target",
        text: "Target mark in the START menu picks the target's reticle: the corner brackets as before, four ticks, a dot, or a bracket on the ground under the monster. A save with the mark on keeps the brackets.",
      },
    ],
  },
  {
    version: "2026.12.01.6",
    savesCarryOver: true,
    changes: [
      {
        text: "Whetstone's START menu entry and the options that go in with it (Send All to Item Box, Item sets, Hall meals, Guild perks, the Bestiary and more) fit on the disc again with Key quests or any other option that adds to the code loader on, where they were left out.",
      },
    ],
  },
  {
    version: "2026.12.01.5",
    savesCarryOver: true,
    changes: [
      {
        option: "monsterList.bestiary",
        text: "On a JP disc, FUComplete included, the Bestiary names monsters as the English game does, so a few change, such as Plum D.Hermitaur and Scarred Yian Garuga.",
      },
    ],
  },
  {
    version: "2026.12.01.4",
    savesCarryOver: true,
    changes: [
      {
        option: "monsterList.bestiary",
        text: "Slain and captured, the option that put both counts on the Monster List's card, is gone: the Bestiary shows them. Settings strings that turned it on still load, without it.",
      },
    ],
  },
  {
    version: "2026.12.01.3",
    savesCarryOver: true,
    changes: [
      {
        option: "monsterList.bestiary",
        text: "The Monster List (START, Reference) is now a Bestiary: a monster book by family, with each monster's description, how many you've slain and captured, what it's weak to, a cutaway of its body coloured by how well each kind of damage goes in, its hitzone table and its status tolerances. L and R turn the pages, △ and □ change the kind of damage. On by default.",
      },
    ],
  },
  {
    version: "2026.12.01.2",
    savesCarryOver: true,
    changes: [
      {
        option: "pact.enabled",
        text: "The Hunter's Pact, until now RandomFU's alone, is a Whetstone option: at the start of each quest, base camp offers three pacts, each a penalty for a reward. With Guild perks on, the Guild chart's Pact island comes with it.",
      },
    ],
  },
  {
    version: "2026.12.01",
    savesCarryOver: true,
    changes: [
      {
        text: "Versions are named by the day they came out. The Whetstone window in the START menu shows the disc's version on its title bar.",
      },
    ],
  },
];
