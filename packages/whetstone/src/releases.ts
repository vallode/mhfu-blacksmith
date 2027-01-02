/**
 * Whetstone's releases, newest first: its release notes, written for
 * players. The newest one's version is `WHETSTONE_VERSION` (`version.ts`).
 *
 * Don't add releases by hand: a PR adds a one-line note in `changes/`, and
 * `pnpm release:whetstone` turns the notes into a release (README, "Versions
 * and release notes").
 */
import type { ReleaseMeta } from "./release-meta.js";
import type { WhetstoneKey } from "./settings.js";

export type ChangeKind = "feature" | "change" | "fix" | "misc";

export interface Release extends ReleaseMeta {
  /**
   * Optional short intro or context shown at the top of the release's
   * patch notes.
   */
  intro?: string;
  /**
   * What changed, each with its kind. Releases from before change notes have
   * no kind, and name the option a change is about instead.
   */
  changes: readonly { kind?: ChangeKind; option?: WhetstoneKey; text: string }[];
}

export const RELEASES: readonly Release[] = [
  {
    version: "2026.12.31.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Online Gathering Hall: now works over local Wi-Fi with no internet.",
      },
      {
        kind: "change",
        text: "PPSSPP settings: a local ad hoc server you chose is now left as it is while networking is on.",
      },
    ],
  },
  {
    version: "2026.12.31",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "HUD display: the quest HUD can now show each part only as needed, or only while you hold L.",
      },
      {
        kind: "feature",
        text: "Item bar: can now sit in the middle of the screen, clear of touch buttons.",
      },
      {
        kind: "feature",
        text: "Monster shadows: monsters can now cast shadows of their own shape, with two looks.",
      },
      { kind: "feature", text: "Paint Coating: now loads as soon as you pick it." },
      {
        kind: "feature",
        text: "Paint Coating: your earlier coating comes back once the paint hits a large monster.",
      },
      {
        kind: "feature",
        text: "Paint Coating: marks the part it hits for 55 seconds, with a splat.",
      },
      {
        kind: "feature",
        text: "Paint Coating: Poison, Paralysis and Sleep Coatings build 33% more on the marked part.",
      },
      { kind: "feature", text: "Wardrobe: weapons can be dyed" },
      {
        kind: "feature",
        text: "Photo mode: a gear overlay can now show what your hunter wears, with layered armor and dyes",
      },
      {
        kind: "feature",
        text: "Photo mode: Gesture on the Camera page has your hunter repeat a gesture while time stands still.",
      },
      { kind: "feature", text: "Spanish: WIP draft translation." },
      {
        kind: "feature",
        text: "Crabs: Hermitaurs, Ceanataurs, Shen Gaoren and their wounds bleed blue.",
      },
      {
        kind: "feature",
        text: "Peddling Granny: on her sale days, items at half price now show -50% by their price.",
      },
      {
        kind: "feature",
        text: "Online quests: a hunter who loses connection now gets back into the hunt, as long as everyone in the party has this version",
      },
      {
        kind: "change",
        text: "Chef cook-off: chance for a win to find a monster's part reduced from one in four to one in eight.",
      },
      {
        kind: "change",
        text: "Chef cook-off: rarest part is no longer favored over other rare parts.",
      },
      {
        kind: "change",
        text: "Pact: Winded, Exhausted and Bloodthirst now stop as soon as you leave the monster's area.",
      },
      {
        kind: "change",
        text: "Elite monsters: the Quest Board now shows the purple band on a quest another hunter posted.",
      },
      {
        kind: "change",
        text: "Share Hunt Stats: also sends your build, rank, faints and monsters' health.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: your pacts are now part of the hunts Share Hunt Stats sends.",
      },
      { kind: "change", text: "Weapon names: maximum length increased from 12 to 20 characters" },
      { kind: "change", text: "Item Sets: maximum name length increased from 12 to 20 characters" },
      {
        kind: "change",
        text: "Wardrobe: maximum name length of a look increased from 12 to 20 characters",
      },
      {
        kind: "change",
        text: "Rename Felyne Comrades: maximum name length increased from 12 to 16 characters",
      },
      { kind: "change", text: "Layered armor dyes: Teal is now stronger, no longer nearly gray" },
      { kind: "change", text: "Layered armor dyes: Red and Orange are now easier to tell apart" },
      { kind: "change", text: "Link to Discord: takes eight buttons as a code now." },
      {
        kind: "fix",
        text: "Guild perk: Second Comrade: a Felyne Comrade's horn now helps the other Comrade in the same area too.",
      },
      {
        kind: "fix",
        text: "Guild perk: Fortune now doubles a quest's rare rewards with an elite in it too.",
      },
      {
        kind: "fix",
        text: "Guild perk: Rare Scent now finds the rare rewards that Fortune or an elite makes likelier.",
      },
      { kind: "fix", text: "Guild perk: Connections still pays its tenth after a lost jackpot." },
      { kind: "fix", text: "Guild perk: Connections no longer allows a fourth faint." },
      {
        kind: "fix",
        text: "Guild perk: Provoker no longer makes a monster skip its turns and jump about online.",
      },
      {
        kind: "fix",
        text: "Guild perk: Herd Breaker now also works online on a quest another hunter posted.",
      },
      {
        kind: "fix",
        text: "Elite monsters: online, an elite now always starts with all of its health.",
      },
      {
        kind: "fix",
        text: "Elite monsters: one that isn't the quest's target now adds to the reward only when slain or captured.",
      },
      {
        kind: "fix",
        text: "Elite monsters: each one now adds half the quest's zenny to its reward.",
      },
      { kind: "fix", text: "Elite monsters: captured monsters no longer counted twice." },
      {
        kind: "fix",
        text: "Elite monsters: a Plesioth leaping out of the water no longer drifts towards you in the air and gets stuck.",
      },
      {
        kind: "fix",
        text: "Pact: Break a part: online, a monster at full health no longer loses it twice.",
      },
      {
        kind: "fix",
        text: "Pact: Infested no longer comes on a hunt that has an emergency quest's monster waiting. This prevents a crash.",
      },
      {
        kind: "fix",
        text: "Pact: Bloodthirst now heals every hunter online, not only the one whose game runs the monster.",
      },
      {
        kind: "fix",
        text: "Pact: Clean cuts now counts your own bounces online, whichever game runs the monster.",
      },
      {
        kind: "fix",
        text: "Pact: Time limit: a wounded elder dragon now stays until the last 10 seconds.",
      },
      {
        kind: "fix",
        text: "Poogie: a lucky pick now keeps the rarer reward with Fortune or an elite too.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: losing a jackpot no longer gives back a faint's zenny.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: what happens between a hunt and its emergency quest no longer breaks a pact.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: light and medium pacts no longer pay piles of rarely dropped monster parts.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: failing a pact now fails an elder dragon quest too, however wounded the dragon is.",
      },
      {
        kind: "fix",
        text: "Emergency quests: fainting before the second hunt begins now calls it off, and you keep the first hunt's rewards.",
      },
      {
        kind: "fix",
        text: "Emergency quests: no monster comes to a one-area map it can't move around in.",
      },
      {
        kind: "fix",
        text: "Japan's event rewards: 11 quests, such as Go Fish Goldenfish!, now also pay event tickets and shells on EU and US discs.",
      },
      {
        kind: "fix",
        text: "Challenge Quests: the gear, items and points are now the same on JP discs as on the others.",
      },
      {
        kind: "fix",
        text: "Bestiary: monsters and descriptions are in the chosen language on US discs too.",
      },
      {
        kind: "fix",
        text: "Hunt statistics: monster names are in the chosen language on US discs too.",
      },
      {
        kind: "fix",
        text: "FUComplete: the Gathering Hall's Event Quest board no longer crashes the game after you've been back to the title screen.",
      },
      {
        kind: "fix",
        text: "Online Gathering Hall: with more than 64 hunters inside, the list now shows how many are in every hall.",
      },
      { kind: "fix", text: "Hunt Statistics: a faint is no longer counted twice." },
      {
        kind: "fix",
        text: "Hunt Statistics: an elite that falls while you are in another area is counted.",
      },
      { kind: "fix", text: "Hunt statistics: a Comrade's name now shows its accented letters" },
      {
        kind: "fix",
        text: "Weapon Tree: weapons from Japan's event quests, such as Amezari Bowgun G, can now be made on EU and US discs.",
      },
      {
        kind: "fix",
        text: 'Japan\'s event gear: weapons, armor and items have their names on EU and US discs, no longer "dummy".',
      },
      {
        kind: "fix",
        text: "Loading screen: button icons no longer appear on the NOW LOADING picture.",
      },
      {
        kind: "fix",
        text: "Language: Item Sets', the Wardrobe's and the PPSSPP setup window's buttons and text can now be translated.",
      },
      {
        kind: "fix",
        text: "Language: translated text no longer starts with a wrong letter or gets cut short.",
      },
      {
        kind: "fix",
        text: "Guild perks: the Islands list again shows its last islands and buttons.",
      },
      {
        kind: "fix",
        text: "START menu: the menu, its help and Whetstone's settings now sit a little higher.",
      },
      {
        kind: "fix",
        text: "Pokke Village: the game no longer stutters just after you enter a place.",
      },
      {
        kind: "fix",
        text: "Online in the village: hunters now stand and walk as their own gender does, after a save too.",
      },
      {
        kind: "fix",
        text: "Smithy: with Can improve or Can temper on, left and right now turn the pages of a weapon's info.",
      },
      { kind: "fix", text: "Monster wounds: now show on Blangonga, Rajang and all of Congalala." },
      {
        kind: "fix",
        text: "Monster wounds: two wounded monsters in other areas no longer hide one in yours.",
      },
      {
        kind: "fix",
        text: "Flute: it no longer makes a monster jump about online for the hunters whose game isn't running it.",
      },
      {
        kind: "fix",
        text: "Online: losing the connection to other hunters no longer freezes the game.",
      },
      {
        kind: "fix",
        text: "Swap × and ○: the Veggie Elder's text now goes on with ○ too on EU and US discs.",
      },
      {
        kind: "fix",
        text: "Wishlist: the pickup notice no longer covers a Hunting Horn's song list.",
      },
    ],
  },
  {
    version: "2026.12.29",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Auto-connect: new setting that turns Online on by itself as you load your hunter. Off by default.",
      },
      {
        kind: "feature",
        text: "Climbing: auto-climb now has a setting under START → Whetstone → Hunter: off, dash only, or always.",
      },
      { kind: "feature", text: "Combine: now opens on a list of what you can make right now." },
      {
        kind: "feature",
        text: "Emergency quests: a High or G Rank hunt may end with an offer of a second, harder one: win or lose everything.",
      },
      {
        kind: "feature",
        text: "New pact: Empty stomach: lose your meal's stats and Felyne skills. Offline only.",
      },
      {
        kind: "feature",
        text: "Gathering icon: the icon over your head at gathering spots can now be turned off under START → Whetstone → HUD.",
      },
      {
        kind: "feature",
        text: "Online Gathering Hall: the list of halls now has a dot for each hunter.",
      },
      {
        kind: "feature",
        text: "Online Gathering Hall: quests under way now show their stars, monster, map and time limit.",
      },
      {
        kind: "feature",
        text: "Online Gathering Hall: the hunter who posted a quest is now named first, in yellow.",
      },
      { kind: "feature", text: "Online Gathering Hall: SELECT now refreshes the list." },
      {
        kind: "feature",
        text: "Loaded Gunlance: a Gunlance now starts every quest with its shells loaded.",
      },
      {
        kind: "feature",
        text: "Felyne Kitchen: with a meal's ingredients picked, the chefs' bubbles now hint at the skills they might activate.",
      },
      {
        kind: "feature",
        text: "Peddling Granny: now sells the items of all five of her stocks at once, today's first.",
      },
      {
        kind: "feature",
        text: "Peddling Granny: SELECT now shows one kind of item in her Buy lists.",
      },
      { kind: "feature", text: "Shortcuts: in the Swamp, a cave now joins areas 8 and 9." },
      {
        kind: "feature",
        text: "Updating your game: in Chrome and Edge on most computers, the site now updates your game file itself, with no new copy to download.",
      },
      {
        kind: "feature",
        text: "Wardrobe: L now picks a look's armor piece by piece, Blademaster and Gunner mixed.",
      },
      { kind: "feature", text: "Wardrobe: L now also puts a weapon on a look or takes it off." },
      { kind: "change", text: "Online: time to join Pokke Village reduced from 4 seconds to 2." },
      {
        kind: "change",
        text: "Online: Pokke Village now comes back 1 second after leaving a hall, from 7.",
      },
      {
        kind: "change",
        text: "Favorite equipment: a filtered list's pages in Change Equipment now turn with △ and L or R, as the full box's do.",
      },
      {
        kind: "change",
        text: "Online Gathering Hall: the list of halls now opens much faster.",
      },
      {
        kind: "change",
        text: "Online Gathering Hall: time to enter one reduced from 10 seconds to about 1.",
      },
      {
        kind: "change",
        text: "Item List: quest rewards you always get now show 100% and are listed first on their quest board.",
      },
      {
        kind: "change",
        text: "In-game language: languages players have started translating are offered, each with how much is done. Spanish has its first lines: camera, HUD and other settings.",
      },
      {
        kind: "change",
        text: "Peddling Granny: with yellow or black straps, only today's stock is half price, not the rest.",
      },
      {
        kind: "change",
        text: "Item filters: Cricket, Worm, Firefly and Frog are now under Fish & Bugs, not Tools.",
      },
      {
        kind: "change",
        text: "START menu: shows 12 options at once in the village and 10 in a quest.",
      },
      { kind: "change", text: "START menu: help text is now in the bottom left corner." },
      {
        kind: "change",
        text: "START menu: Save game, Wishlist, Hunt Statistics, Requests and Photo mode are now on the first page.",
      },
      {
        kind: "fix",
        text: "Pact: Added monster: now shows in Quest Info on every quest, such as deliveries.",
      },
      {
        kind: "fix",
        text: "Online: after Exit game, a hunter you load is no longer still connected while the setting says OFF.",
      },
      {
        kind: "fix",
        text: "Online: village quests no longer have a second hunter with your name.",
      },
      { kind: "fix", text: "Character select: hunters now show their layered armor and its dyes." },
      {
        kind: "fix",
        text: "Character select: hunters with Hide helmet on no longer show their helmet.",
      },
      {
        kind: "fix",
        text: "Patching your game: phones with little storage can now download the patched game.",
      },
      {
        kind: "fix",
        text: "Elite monsters: online, everyone on a quest now meets the same elites and gets their rewards.",
      },
      {
        kind: "fix",
        text: "Favorite equipment: with a filter on in Change Equipment, L and R turn the stat cards' pages again.",
      },
      {
        kind: "fix",
        text: "Online Gathering Hall: the list of halls now shows who's inside when opened from a hall too.",
      },
      {
        kind: "fix",
        text: "Hunter marks: every hunter's mark now shows in Pokke Village with six or more hunters in view.",
      },
      {
        kind: "fix",
        text: "Hunter marks: a hunter's mark in Pokke Village and the Online Gathering Hall is no longer drawn under the names of hunters behind them.",
      },
      {
        kind: "fix",
        text: "Hunter marks: your own name tag now shows your mark in Pokke Village.",
      },
      { kind: "fix", text: "Monster health: the miner Wyverian no longer gets a gauge." },
      { kind: "fix", text: "Target camera: it no longer turns to the miner Wyverian." },
      {
        kind: "fix",
        text: "Hunt Statistics: hits on the Veggie Elder and the miner Wyverian no longer count.",
      },
      {
        kind: "fix",
        text: "Large monsters scatter small ones: the Veggie Elder no longer takes full damage from large monsters.",
      },
      {
        kind: "fix",
        text: "PPSSPP before 1.20: your graphics and other settings no longer reset for Whetstone.",
      },
      {
        kind: "fix",
        text: "PPSSPP on phones: your on-screen buttons no longer reset for Whetstone.",
      },
      {
        kind: "fix",
        text: 'Quest Board: now opens without the 3 second "Processing..." in an Online Gathering Hall.',
      },
      {
        kind: "fix",
        text: "Signal bars: with these on, quest name plates no longer show hunter marks.",
      },
      {
        kind: "fix",
        text: "Signal bars: with these off, other hunters now still see your connection.",
      },
      {
        kind: "fix",
        text: "PSP and PS Vita: putting the console to sleep in the village or the Gathering Hall no longer crashes the game.",
      },
      {
        kind: "fix",
        text: "Smithy: weapon, armor and decoration lists now open without a freeze.",
      },
      {
        kind: "fix",
        text: "Wardrobe: the smithy and shop no longer preview a look's weapon in place of the selected one.",
      },
      { kind: "fix", text: "60 FPS: Wyvern's Fire no longer flashes the screen white." },
    ],
  },
  {
    version: "2026.12.27",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Climbing: running into a ledge, ivy or a vine now climbs it, without pressing a button.",
      },
      {
        kind: "feature",
        text: "AFK Hunters: a hunter idle for 3 minutes online shows a dimmed name with small z's.",
      },
      { kind: "feature", text: "Change Name: rename your hunter in the house." },
      {
        kind: "feature",
        text: "Smithy and gear shop: weapons and armor previews now show without pressing SELECT.",
      },
      {
        kind: "feature",
        text: "Gathering Hall: now says which quest each party is out on, and for how many minutes.",
      },
      {
        kind: "feature",
        text: "Easier gathering: holding ○ on a carcass now keeps carving until nothing is left, as it does at gathering points.",
      },
      {
        kind: "feature",
        text: "Item Box: SELECT in Take Out, Combine and Sell Item now allows filtering.",
      },
      {
        kind: "feature",
        text: "In-game language: Whetstone now supports community-driven in-game localization baked into the patched disc, starting with Spanish. WIP.",
      },
      { kind: "feature", text: "Gestures: a second page, with a new gesture, Shrug." },
      { kind: "feature", text: "Gestures: now work in Pokke Village." },
      { kind: "feature", text: "Online: other players in the village now see your Gestures." },
      {
        kind: "feature",
        text: "Online: sets PPSSPP up by itself the first time you reach the village, ready from the next start.",
      },
      {
        kind: "feature",
        text: 'Quest Board: "Processing..." is now shorter in an Online Gathering Hall, MUCH shorter for Event Quests.',
      },
      {
        kind: "feature",
        text: "Request Board: the Gathering Hall's quest board posts optional village requests.",
      },
      {
        kind: "feature",
        text: "Wardrobe: Dyes your armor, the body and the trim of each piece in ten colors.",
      },
      {
        kind: "feature",
        text: "Wide Area: also shares Mega Potion, First-Aid Med, Herbal Medicine, Antidote Herb, Immunizer, Cool Drink and Hot Drink, and at +2 Demondrug and Armorskin.",
      },
      {
        kind: "change",
        text: "Item Box: L and R in a filtered list now go round from the last page to the first.",
      },
      {
        kind: "change",
        text: "Improve Weapon: L and R in a filtered list now go round from the last page to the first.",
      },
      { kind: "change", text: "PPSSPP: the game now uses less processor time and battery." },
      {
        kind: "change",
        text: "Online: the START menu's help now counts the hunters in the village and in the Gathering Halls.",
      },
      {
        kind: "change",
        text: "Online: more forgiving with weaker connections, timeout increased from 20 to 60 seconds.",
      },
      {
        kind: "change",
        text: "Pact: Exhausted now reads that it cuts stamina regen, not stamina.",
      },
      {
        kind: "change",
        text: "Pact: Winded now reads that it halves stamina recovery, not stamina.",
      },
      {
        kind: "change",
        text: "Pact: Soullink: a Comrade resting underground no longer heals you.",
      },
      {
        kind: "change",
        text: "Pact: Soullink: a resting Comrade stays away until your shared health is high enough for it to fight.",
      },
      {
        kind: "change",
        text: "Guild perk: Second Comrade now shows both comrades in Comrade Info, side by side.",
      },
      {
        kind: "change",
        text: "Guild perk: Sprint: sprinting on R while no large monster has spotted you is now a Guild Hall starter perk (1,000 GP).",
      },
      {
        kind: "change",
        text: "Weapon Tree: □ now shows the weapon itself first, and SELECT its stats.",
      },
      {
        kind: "fix",
        text: "More pouch slots: Abandon Quest now gives back slots 25 and up as you left with them.",
      },
      {
        kind: "fix",
        text: "More pouch slots: START's Combine no longer crashes the game in the village or a hall with the cursor on slot 25 or past it.",
      },
      {
        kind: "fix",
        text: "More pouch slots: START's Combine shows a full stack in slot 25 or past it as full.",
      },
      {
        kind: "fix",
        text: "More pouch slots: Training School quests no longer show your own items on the last pages.",
      },
      {
        kind: "fix",
        text: "More pouch slots: saving as a Training School or Challenge quest ends now keeps slots 25 and up.",
      },
      {
        kind: "fix",
        text: "Pact: Added monster: Vespoid Queen no longer waits for Vespoids to be slain.",
      },
      {
        kind: "fix",
        text: "Pact: Hunted monsters now set off after you as soon as you leave Base Camp.",
      },
      { kind: "fix", text: "Pact: Hunted monsters now follow you into every area they can reach." },
      {
        kind: "fix",
        text: "Pact: Hunted: a monster on its way out after you turns back when you return to its area.",
      },
      { kind: "fix", text: "Pact: No Flash now fails the quest when a flash bomb is thrown." },
      { kind: "fix", text: "Pact: No Traps now fails the quest when a trap is set." },
      { kind: "fix", text: "Pact: No Flash is no longer offered on horde quests." },
      { kind: "fix", text: "Pact: No Traps is no longer offered on horde quests." },
      { kind: "fix", text: "Pact: Butterfingers now drops finds from anywhere in the pouch." },
      { kind: "fix", text: "Pact: Lost pouch now empties a pouch of one or two stacks too." },
      {
        kind: "fix",
        text: "Pact: Light pack now takes the shots from a pouch of one or two stacks too.",
      },
      {
        kind: "fix",
        text: "Pact: No rapid fire now takes the shots from a pouch of one or two stacks too.",
      },
      {
        kind: "fix",
        text: "Pact: Time limit is no longer cut twice in online quests when a hunter loads in late.",
      },
      {
        kind: "fix",
        text: "Pact: Soullink no longer pays zenny or quest rewards when its connection is lost.",
      },
      {
        kind: "fix",
        text: "Pact: with a pact that pays zenny, the third faint now always takes the last of the reward, so the quest fails.",
      },
      { kind: "fix", text: "Pact: Soullink: running out of health now always makes you faint." },
      {
        kind: "fix",
        text: "Pact: One cart is no longer offered on Training School quests that fail on the first faint.",
      },
      {
        kind: "fix",
        text: "Cook-off: the chef no longer finds Account Items, such as Carapaceon Brains, in the dish.",
      },
      {
        kind: "fix",
        text: "Cook-off: the chef can now find parts of elder dragons and siege monsters you drove off instead of slaying, such as Teostra and Shen Gaoren.",
      },
      {
        kind: "fix",
        text: "Cook-off: a win finds a monster's part one time in four, as intended, instead of every time. The Cook-off row also stays locked until you clear the Village's 3★ urgent quest, as its help says.",
      },
      {
        kind: "fix",
        text: "Cook-off: with 60 FPS on, the picture no longer flickers as the camera cuts between chefs.",
      },
      {
        kind: "fix",
        text: "Cook-off: the loser now grumbles once when a part turns up in the dish.",
      },
      {
        kind: "fix",
        text: "Online quests: a hunter who leaves as the quest departs no longer holds the party on the loading screen for a minute.",
      },
      {
        kind: "fix",
        text: "Elite monsters: in quests where a monster keeps coming back, each one now rolls to be an elite on its own. The quest card's purple band tells of the first one only.",
      },
      {
        kind: "fix",
        text: "Elite monsters: an elite's purple no longer deepens, or stays on the next monster, in quests where a monster keeps coming back.",
      },
      {
        kind: "fix",
        text: "Elite monsters: ones that walk, like Blangonga, now follow you into the next area.",
      },
      {
        kind: "fix",
        text: "Elite monsters: an elite flying or walking off after you turns back when you return to its area.",
      },
      {
        kind: "fix",
        text: "Elite monsters: online, a flying elite now keeps to much the same place on every hunter's screen.",
      },
      { kind: "fix", text: "Elite monsters: Training School quests no longer have elites." },
      { kind: "fix", text: "Endless hunts: every hunter online now meets the same monsters." },
      {
        kind: "fix",
        text: "Endless hunts: the next monster now comes even if the last one's body never lands.",
      },
      {
        kind: "fix",
        text: "Equipment box: improve pips and favorite stars now stay on their weapons with any HUD width.",
      },
      {
        kind: "fix",
        text: "Gathering Hall: hunters who arrive or leave while you browse its smithy now show up and go.",
      },
      {
        kind: "fix",
        text: "Gathering Hall: using its smithy online no longer risks a freeze with another hunter there.",
      },
      {
        kind: "fix",
        text: "Gathering Hall: a hunter arriving while you view a weapon no longer crashes the game.",
      },
      {
        kind: "fix",
        text: "Gathering Hall: a hunter arriving while you view a weapon now holds their own.",
      },
      {
        kind: "fix",
        text: "Create Armor: △ now changes the armor shown when you're on the first row.",
      },
      {
        kind: "fix",
        text: "60 FPS: the picture no longer drops to 30 while Furious Rajang spins.",
      },
      {
        kind: "fix",
        text: "Guild perk: Fortune now doubles a monster's own rarest carves, never an Account Item such as Carapaceon Brains.",
      },
      {
        kind: "fix",
        text: "Guild perk: Guild Insurance no longer pays back zenny a lost pact or jackpot took.",
      },
      {
        kind: "fix",
        text: "Guild perk: Second Comrade now shows the right coloration for each comrade during a quest.",
      },
      {
        kind: "fix",
        text: "Guild perk: Victory Spoils no longer pays Account Items, such as Carapaceon Brains.",
      },
      {
        kind: "fix",
        text: "FUComplete 1.3 and older in English: now saves in WHSTONE_FUC, never over your original save.",
      },
      {
        kind: "fix",
        text: "Online: joining a Gathering Hall on a poor connection no longer shows it empty.",
      },
      {
        kind: "fix",
        text: "Online: a weapon changed in the Gathering Hall is never used as the one before it on a quest, on a poor connection too.",
      },
      { kind: "fix", text: "Online: turning it off while it connects now keeps it off." },
      {
        kind: "fix",
        text: "Online: hunters' names in Pokke Village now get smaller the further away they are.",
      },
      {
        kind: "fix",
        text: "Hide helmet: your face shows again in online quests when a Wardrobe look is worn.",
      },
      {
        kind: "fix",
        text: "Easier gathering: with a full pouch, ○ works right away in the window that asks what to throw away.",
      },
      {
        kind: "fix",
        text: "Favorite equipment: a filter in Sell Equipment now shows its own number of pages.",
      },
      { kind: "fix", text: "Last played: the selected card's highlight no longer covers the tab." },
      {
        kind: "fix",
        text: "Pokke Village at night: HD texture packs no longer turn the scenery back to day.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: online, on quests that open on a cutscene, the vote now starts after it.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: a quest with no pay no longer gives the extra quest rewards either.",
      },
      {
        kind: "fix",
        text: "Harvest all: fertilizer you take back by discarding at the field is no longer remembered.",
      },
      {
        kind: "fix",
        text: "Photo mode: Through walls now follows the photo camera, so walls clear as you fly it.",
      },
      {
        kind: "fix",
        text: "Comrade Info: attack and defense are no longer another hunter's with Village hunters around.",
      },
      {
        kind: "fix",
        text: "Sleeping monsters: a killing hit at the moment one wakes no longer leaves it at 1 health.",
      },
      { kind: "fix", text: "Out-of-reach carves: no longer pay Account Items." },
      { kind: "fix", text: "Item Box: Take Out no longer skips the pouch's first page with room." },
      {
        kind: "fix",
        text: "Shops and gifts: items go to the pouch's first free slot, not one on a later page.",
      },
      {
        kind: "fix",
        text: "Target camera: on TAP, holding L no longer turns the camera to the monster or follows it; only a tap does.",
      },
      {
        kind: "fix",
        text: "Target camera: on TAP, holding L and D-pad left or right no longer turns the camera on past the monster.",
      },
      {
        kind: "fix",
        text: "Village hunters: other hunters in Pokke Village now wear the armor they have on, not other pieces.",
      },
      { kind: "fix", text: "Wishlist: opening it during a quest no longer crashes the game." },
      {
        kind: "fix",
        text: "Monster wounds: online, every hunter's hits now get the bonus damage, whoever's game runs the monster.",
      },
      {
        kind: "misc",
        text: "FUComplete 1.3 and older in English: a hunter from an earlier Whetstone has to be copied to WHSTONE_FUC.",
      },
      { kind: "misc", text: "Online: the server now also hears how each quest goes and ends." },
    ],
  },
  {
    version: "2026.12.24.3",
    savesCarryOver: true,
    changes: [
      {
        kind: "fix",
        text: "FUComplete: the Gathering Hall's Event Quest board lists all of its quests again, not just two.",
      },
      { kind: "fix", text: "Weapon Tree: buttons no longer stop working on opening it" },
    ],
  },
  {
    version: "2026.12.24.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Download bonuses: everything the game's Bonus downloads gave is now unlocked.",
      },
      {
        kind: "feature",
        text: "Village hunters: a new setting under START, Whetstone, Online shows other hunters in Pokke Village as ghosts or as normal, solid hunters",
      },
      {
        kind: "feature",
        text: "Wall transparency: a new Camera setting for how see-through walls are with Through walls on, from 0 to 100%.",
      },
      { kind: "fix", text: "Welcome window: it shows again on a save's first load" },
      {
        kind: "fix",
        text: "New release notice: the window shows again, for a release that comes out while you're online",
      },
      {
        kind: "fix",
        text: "Saving: works again after loading a savestate or when another PPSSPP has saved to the same folder, replacing that hunter's save",
      },
      {
        kind: "fix",
        text: "Monster wounds: shadows, dust and blood no longer turn pixelated while a wounded monster is in view",
      },
    ],
  },
  {
    version: "2026.12.24",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Buff timers: a buff's icon by your name now drains and flashes as it runs out. Holding L shows every buff you have.",
      },
      {
        kind: "feature",
        text: "Download quests: the Event and Challenge Quests are available now.",
      },
      {
        kind: "feature",
        text: "Share Hunt Stats: turn it on under Online to put your hunts on the leaderboards.",
      },
      {
        kind: "feature",
        text: "Weapon tree: SELECT in a weapon's info now shows the weapon render.",
      },
      {
        kind: "feature",
        text: "Wishlist: at the smithy you can now make weapons directly from the wishlist.",
      },
      {
        kind: "change",
        text: "60 FPS: now runs the PSP's clock at 333 MHz instead of 222 while on, for more room in busy fights.",
      },
      {
        kind: "change",
        text: "Guild perks: they now take far less of each frame's time on a quest = more fps.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: online, every hunter now gets the rewards the host's cards show.",
      },
      {
        kind: "change",
        text: "Guild perk: Your Terms online now works only for the host, and changes the card for every hunter.",
      },
      {
        kind: "change",
        text: "Online: many more hunters in Pokke Village are drawn in their own armor at once.",
      },
      { kind: "change", text: "Weapon tree: START's Pin is now named Favorite." },
      {
        kind: "change",
        text: "Wishlist: the list now turns pages, not scrolls.",
      },
      { kind: "change", text: "Wishlist: now asks before removing an entry." },
      {
        kind: "change",
        text: "Wishlist: a weapon to improve is only READY when what it improves from is in the box.",
      },
      {
        kind: "fix",
        text: "60 FPS: the game slows down less in a village full of other hunters.",
      },
      {
        kind: "fix",
        text: "Hall equipment: online, a quest no longer crashes as it loads when a hunter on an older Whetstone release changed weapon in the Gathering Hall.",
      },
      {
        kind: "fix",
        text: "Hunt Statistics: a hunter online on another Whetstone release now has a column.",
      },
      {
        kind: "fix",
        text: "Minimap: shows again on older PPSSPP versions, such as 1.20.4 and earlier.",
      },
      {
        kind: "fix",
        text: "Online: saving in the village or at the bed while Online connects no longer hangs on Saving.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: walking into the Desert's Felyne and Melynx den no longer crashes on quests that could offer an Added monster, whether you took the pact or not.",
      },
      { kind: "fix", text: "Pact: Soullink's faint now happens while you're blocking too." },
      {
        kind: "fix",
        text: "Item pouch: exchanging items between far-apart pages in town no longer moves the wrong item or cancels.",
      },
      {
        kind: "fix",
        text: "Guild perks: Sighting's 10 seconds wait until the Hunter's Pact window closes, even online when the game isn't paused.",
      },
      {
        kind: "fix",
        text: "Swap X and O: back works in Status, Reference and every other menu after switching in game, on PPSSPP 1.20.4 and older.",
      },
      {
        kind: "fix",
        text: "Swap X and O: a character with it off keeps the usual buttons after one with it on is played.",
      },
      {
        kind: "fix",
        text: "Weapon Tree: bowguns no longer show improvements they don't have, which could crash the game.",
      },
      {
        kind: "fix",
        text: "Weapon Tree: a recipe chosen with △ no longer shows on the next weapon when the list changes.",
      },
      {
        kind: "fix",
        text: "Wishlist: a bowgun's levels and parts in Improve Weapon can no longer be pinned, as an entry that could never be ready.",
      },
      {
        kind: "fix",
        text: "Wishlist: holding up or down now goes on through the list from the START menu too.",
      },
      {
        kind: "fix",
        text: "Wishlist: its row is still on the smithy's menu after backing out of Decorations.",
      },
      {
        kind: "fix",
        text: "Create Armor: pinning a piece and then answering No no longer moves the cursor to another piece, or crashes the game.",
      },
      {
        kind: "fix",
        text: "Weapon tree: choosing a weapon to improve now names the weapon it needs, when you have its materials but not that weapon.",
      },
    ],
  },
  {
    version: "2026.12.23.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Online: now offers to set PPSSPP up for you when its settings are what's missing.",
      },
      {
        kind: "fix",
        text: "Other hunters in Pokke Village: the one you stand beside keeps their armor on.",
      },
      {
        kind: "fix",
        text: "Pokke Village: the game no longer freezes when several other hunters are about.",
      },
      { kind: "fix", text: "Poogie: petting it in the Gathering Hall now plays its music." },
      {
        kind: "fix",
        text: "Poogie: walks up to your hand for a pet again when it was lying down.",
      },
      {
        kind: "fix",
        text: "Poogie: after a pet goes wrong in the Gathering Hall, it leaves by the door, and no longer runs on the spot when something is in its way.",
      },
    ],
  },
  {
    version: "2026.12.23",
    savesCarryOver: true,
    changes: [
      { kind: "feature", text: "Hunt Statistics: elite monsters slain or captured are counted." },
      {
        kind: "feature",
        text: "Item List: START → Reference now shows where every item comes from, with drop rates, and what it makes. Early design.",
      },
      {
        kind: "feature",
        text: "Online: the row says NO RELAY when PPSSPP's relay is off or blocked, with how to turn it on. Link to Discord says so too.",
      },
      {
        kind: "feature",
        text: "Poogie follows: Poogie comes along round Pokke Village and into the Gathering Hall.",
      },
      {
        kind: "feature",
        text: "Siege monsters: Lao-Shan Lung and Shen Gaoren now walk up to twice as fast through the Fortress while no hunter is in their area.",
      },
      {
        kind: "feature",
        text: "Sleeping monsters: stray hits no longer wake a monster just put to sleep.",
      },
      {
        kind: "feature",
        text: "Sound volume: the music's and the sound effects' volumes can be changed in game, in the new Sound tab under START → Whetstone.",
      },
      {
        kind: "feature",
        text: "Wishlist: pin up to 32 weapons, armor pieces and decorations with START at the smithy, sort and filter wishlisted gear there, check per-item or combined materials from the smithy or START menu, and see hunt pickup toasts and Quest Reward star marks. Early design.",
      },
      { kind: "change", text: "Pact: the hidden-HUD pact is now called Instinct." },
      {
        kind: "change",
        text: "Pact: the time limit pacts are no longer offered on siege quests (the Fortress, Tower 2, Lao-Shan Lung, Shen Gaoren and Yama Tsukami).",
      },
      {
        kind: "change",
        text: "Online: the help for REFUSED and RETRYING now says to close the game and set PPSSPP's packet relay to Yes.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: jackpots on small monster slaying quests no longer pay equipment, only zenny and items.",
      },
      {
        kind: "change",
        text: "Through walls: what's between the camera and your hunter is now see-through.",
      },
      {
        kind: "change",
        text: "Siege monsters: Lao-Shan Lung and Shen Gaoren can now be slain in any area, no longer only the Fortress's last.",
      },
      { kind: "change", text: "Wardrobe: slots increased from 8 to 32." },
      {
        kind: "fix",
        text: "60 FPS: still screens, such as the Base Camp's before a hunt, no longer drop to 30.",
      },
      {
        kind: "fix",
        text: "60 FPS: the title screen and character select now run at 60, by the character last saved.",
      },
      {
        kind: "fix",
        text: "60 FPS: the Volcano's lava no longer flickers across the floor as the camera turns.",
      },
      {
        kind: "fix",
        text: "FUComplete: smaller Minimap scale no longer draws the map full size and cut off at the screen's edge.",
      },
      {
        kind: "fix",
        text: "Online: a weapon or armor changed at the Gathering Hall's Item Box actually works.",
      },
      {
        kind: "fix",
        text: "Online: PPSSPP can fast-forward on village quests again. Online pauses when you leave on one and joins again back in the village.",
      },
      { kind: "fix", text: "Online: the smithy and shop preview the weapon you picked again." },
      {
        kind: "fix",
        text: "Online: other hunters in the village show again, wearing their equipment, not only their name.",
      },
      {
        kind: "fix",
        text: "START menu: going back from the Whetstone window can no longer crash the game.",
      },
      { kind: "fix", text: "Monster health: its help text fits its window in the Whetstone menu." },
      {
        kind: "fix",
        text: "Monster health: online, the gauge now goes to the monster you hit, whoever hosts.",
      },
      {
        kind: "fix",
        text: "Damage numbers: online, your hits on large monsters now always show, whoever hosts.",
      },
      {
        kind: "fix",
        text: "Hunt Statistics: online, your hits on large monsters now always count, whoever hosts.",
      },
      {
        kind: "fix",
        text: "Saves: loading and saving now work on a PSP and a PS Vita, where they failed with error 80110308. Saves from PPSSPP keep working.",
      },
      {
        kind: "fix",
        text: "Sharpness edge: the blade's white edge no longer peeks past the bar at 50% HUD size.",
      },
      {
        kind: "fix",
        text: "Effects volume: villagers' voices no longer turn to echo when it's turned down. Their reverb goes down with it.",
      },
    ],
  },
  {
    version: "2026.12.22",
    savesCarryOver: true,
    intro:
      "Happy holidays, hunters! This is Whetstone's first beta. Expect rough edges and the odd crash, so save often and back up your save before you update. Thank you for playing, and tell us what breaks!",
    changes: [
      {
        kind: "feature",
        text: "Chef cook-off: your chef can now find a rare item in their food.",
      },
      {
        kind: "feature",
        text: 'Character select: a "Last played" tab now marks the character you last saved with.',
      },
      {
        kind: "feature",
        text: "Skip empty Comrade's items: no items screen for a Comrade who brought nothing back.",
      },
      {
        kind: "feature",
        text: "Wardrobe: you can now layer weapons of the same type as transmog.",
      },
      {
        kind: "change",
        text: "Monster health: now a wider boss bar centred along the bottom edge.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: Brawl only drains your health once the monster has spotted you.",
      },
      { kind: "change", text: "Hunter's Pact: pacts and jackpots pay about a fifth less zenny." },
      { kind: "change", text: "Pact: Glass no longer takes health from heat or hunters' bombs." },
      { kind: "fix", text: "End Quest prompt: now follows HUD size, HUD width and HUD at edges." },
      { kind: "fix", text: "60 FPS: screens with a lot of text or HUD no longer fall back to 30." },
      {
        kind: "fix",
        text: "Hall equipment: entering the Gathering Hall online no longer risks a crash from memory kept aside for changing equipment there.",
      },
      { kind: "fix", text: "Pact: Blind: holding L no longer shows the HUD." },
      {
        kind: "fix",
        text: "Hunter's Pact: extra quest rewards are now marked Pact Reward on the reward screen.",
      },
      {
        kind: "fix",
        text: "Elite monsters: ground and burrowing elites now follow you along the shortest route, no longer walk off mid-fight when you catch up to them, and stay put when you enter areas their species can't reach or while resting wounded in their nest.",
      },
      {
        kind: "fix",
        text: "Hunter's House: a second Item Box no longer blocks the Felyne Kitchen's doorway before you hire a chef.",
      },
      {
        kind: "fix",
        text: "HUD width: the smithy's weapon screens stay centred on wider screens, so the weapon and hunter preview sits in its panel again.",
      },
    ],
  },
  {
    version: "2026.12.20.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Faster climbing: climbing ivy and vines is now faster, and much faster while holding R.",
      },
      {
        kind: "feature",
        text: "Sharpening strokes: each whetstone stroke now sharpens a little, and a sharpening cut short keeps it.",
      },
      {
        kind: "feature",
        text: "New pact: Clean cuts: lose the jackpot if any hit bounces.",
      },
      {
        kind: "feature",
        text: "New pact: Brawl: your health drains while you stay out of a monster's reach.",
      },
      {
        kind: "change",
        text: "End Quest: the prompt after a quest is redesigned",
      },
      {
        kind: "change",
        text: "Attack hitboxes: redesigned, showing ground coverage and hopefully easier to get information from",
      },
      {
        kind: "change",
        text: "Monster health: shows one large monster, the one you hit last, or the nearest one that spotted you if first",
      },
      { kind: "change", text: "Hunter's Pact: Broken blade is gone, replaced by Clean cuts." },
      {
        kind: "change",
        text: "Pact: Exhausted: now 80% less stamina recovery while a monster sees you, instead of none.",
      },
      {
        kind: "fix",
        text: "Harvest all: a field row it empties is no longer replanted at once, so you can sow something else; with the Seed Shed the next quest's restock replants it.",
      },
      {
        kind: "fix",
        text: "Easier gathering: holding the gather button no longer drops a carried item, such as Sootstone Ore, the moment it's picked up.",
      },
      {
        kind: "fix",
        text: "New gear: NEW no longer shows over the armor list's info windows when you press □.",
      },
      {
        kind: "fix",
        text: "Pokke Village at night: the ground round the campfire no longer shows a dark green triangle in the middle of the firelight.",
      },
      { kind: "fix", text: "Online: coming back to the hall from a quest now hitches less." },
      { kind: "fix", text: "Photo mode: hiding the hunter now hides the BBQ Spit's fire too." },
      {
        kind: "fix",
        text: "Guild perk: Remote Detonation: pressing SELECT twice now sets off the Large Barrel-Bombs you have placed.",
      },
      {
        kind: "fix",
        text: "Guild perk: Watchful Eye: the second Comrade now has a health line under its name plate too.",
      },
      {
        kind: "fix",
        text: "Swap X and O: the title menu, Options, Download and Install now follow it from boot, icons included.",
      },
      {
        kind: "fix",
        text: "Monster wounds: water and the ground no longer draw stretched once a monster is wounded.",
      },
    ],
  },
  {
    version: "2026.12.20",
    savesCarryOver: true,
    changes: [
      { kind: "feature", text: "Signal bars: switch them in game, from START, Whetstone, Online." },
      {
        kind: "fix",
        text: "Sprint: no more cartoon running, sprinting while no large monster has spotted you is now faster.",
      },
      {
        kind: "fix",
        text: "Pact: Hunted monsters are now blinded by Flash Bombs in areas they don't usually go to.",
      },
      {
        kind: "fix",
        text: "Elite monsters: an elite that follows you into an area it doesn't usually go to is now blinded by Flash Bombs there.",
      },
      {
        kind: "fix",
        text: "Swap X and O: Change Equipment in the Item Box puts a piece on again, before it backed out of the confirmation instead.",
      },
      {
        kind: "fix",
        text: "Swap X and O: Change Face, Change Gender and Change Voice take O to confirm and X to go back, as the game's menus do while it's on.",
      },
      {
        kind: "fix",
        text: "Swap X and O: switching it on or off in game now changes every menu's buttons on PPSSPP before 2.0 too, instead of leaving some with the old ones (a quest that neither X nor O would accept).",
      },
    ],
  },
  {
    version: "2026.12.19.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Quest: once Sinking Feeling's Tigrex is hunted, the Village Chief offers to count Absolute Power as cleared.",
      },
      {
        kind: "feature",
        text: "Horn songs: hold L in a quest with a Hunting Horn to list its songs, as notes or numbers.",
      },
      {
        kind: "feature",
        text: "Server Quest board: a server quest can now have many large monsters out at once, not only two.",
      },
      {
        kind: "feature",
        text: "Signal bars: in an online quest, three bars in place of each hunter's weapon icon show their connection to the server.",
      },
      { kind: "feature", text: "Sprint: out of a fight in a quest, the hunter now sprints." },
      { kind: "change", text: "60 FPS: each frame in between takes a third less time to make." },
      {
        kind: "change",
        text: "60 FPS: no longer drops to 30 for a while when the device falls behind.",
      },
      {
        kind: "fix",
        text: "End Quest: online, it now goes on to the rewards at once, without you waiting for other hunters.",
      },
      {
        kind: "fix",
        text: "60 FPS: the connecting screen, messages and the keyboard no longer flash.",
      },
      { kind: "fix", text: "60 FPS: the Felyne Kitchen's chicks no longer jump about." },
      {
        kind: "fix",
        text: "Link to Discord: a lost answer from the server no longer leaves the hunter without live roles, marks and leaderboard minutes for the session.",
      },
      {
        kind: "fix",
        text: "Link to Discord: linking now works when the server's answer is slow or lost, and entering the same buttons again no longer costs a try.",
      },
      {
        kind: "fix",
        text: "Online: after a failure to connect it now shows RETRYING and connects again by itself once the server or network is back.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: online, the vote now waits 20 seconds, from 10, for a server that has answered before going without pacts.",
      },
      {
        kind: "fix",
        text: "Damage numbers: they now show all the damage a hit does, with Blast Paws' extra bomb damage on a comrade with its own Bomb Strength Up, Weighted Knives' extra and an open wound's extra; the hunt statistics count them too.",
      },
    ],
  },
  {
    version: "2026.12.19",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Guild perks: a monster's island stays under fog until that monster is first hunted.",
      },
      {
        kind: "feature",
        text: "New pact: Blind: your HUD is hidden.",
      },
      {
        kind: "feature",
        text: "60 FPS: a new camera setting draws a frame between each two of the game's, for 60 frames a second on an emulator.",
      },
      {
        kind: "feature",
        text: "Nighttime: START → Whetstone → Accessibility keeps Pokke Village at night or at day for good.",
      },
      {
        kind: "feature",
        text: "Hunter's Pact: jackpots now sometimes pay a piece of equipment a rarity or two above the quest's, in place of their item.",
      },
      {
        kind: "feature",
        text: 'Pokke Village at night: the village and the Hunter\'s House now have their own night music, "Pokke Night". Thank you Heddy!',
      },
      {
        kind: "change",
        text: "Guild perks: the Field Guides are gone; their Guild Points are given back.",
      },
      {
        kind: "change",
        text: "Guild perks: the Bestiary's keystone is gone; its Guild Points are given back.",
      },
      {
        kind: "change",
        text: "Guild perks: the island list scrolls, a row per discovered island.",
      },
      {
        kind: "change",
        text: "Pact: Bloodthirst heals more, 1/8th instead of 1/10th",
      },
      {
        kind: "change",
        text: "Pact: Quota now pays twice the zenny, a rare item and 3 pact marks.",
      },
      {
        kind: "change",
        text: "Guild perk: Blast Paws now stacks with a comrade's own Bomb Strength Up, from 1.5 to 2.25 times bomb damage.",
      },
      {
        kind: "change",
        text: "Guild perk: Big Barrel now stacks with a comrade's own Large Barrel-Bomb, doubling its chance.",
      },
      { kind: "change", text: "Guild perk: Thick Fur now stacks with a comrade's own Health Up." },
      {
        kind: "change",
        text: "Guild perk: Hyperdrive now stacks with a comrade's own Hyperdrive.",
      },
      {
        kind: "change",
        text: "Guild perk: Sharp Claws now stacks with a comrade's own Affinity Attack, doubling its chance.",
      },
      {
        kind: "change",
        text: "Guild perk: Element Attack Up now stacks with a comrade's own skill of that name.",
      },
      {
        kind: "change",
        text: "Guild perk: Abnormal Status Up now stacks with a comrade's own Abn Status Atk Up.",
      },
      {
        kind: "change",
        text: "Guild perk: Sticky Paws now stacks with a comrade's own Rob 'em Blind, raising steal chances by half.",
      },
      {
        kind: "change",
        text: "Guild perk: Comrade's Bell now stacks with a comrade's own faint recovery skill.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: pacts now offer equipment made from the quest's own materials, and only rarely another piece.",
      },
      {
        kind: "fix",
        text: "Pact: Added monster no longer freezes the game when it comes into your area.",
      },
      {
        kind: "fix",
        text: "Elite monsters: an elite you chase into another area no longer goes back and forth between two areas.",
      },
      {
        kind: "fix",
        text: "Online Gathering Hall: equipment you change in the hall now keeps being sent until every other hunter's game has it, so a lost message can no longer leave them hitting with your old weapon's element.",
      },
      { kind: "fix", text: "Left-handed: weapon hits now land on the side the weapon swings." },
      {
        kind: "fix",
        text: "Left-handed: the weapon stays in the same hand through rolls and evades.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: the game is now paused online while the party votes on its pacts.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: on a slow connection, an online pact vote no longer holds you still for minutes.",
      },
      {
        kind: "fix",
        text: "Photo mode: monsters' attack effects, such as a Plesioth's water beam, now stay in the photo; they had vanished as it started, as they do in the game's own pause.",
      },
    ],
  },
  {
    version: "2026.12.18.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Online: hunter marks get their own art, a scroll for Early Tester, and a second mark, Hall Regular, a tankard for 12 hours in the Online Gathering Halls.",
      },
      {
        kind: "feature",
        text: "Hunter marks: marks now show on other hunters' name tags in Pokke Village too, left of the name.",
      },
      {
        kind: "feature",
        text: "Hunter marks: marks now show on hunters' name plates on the left in an online quest.",
      },
      {
        kind: "feature",
        text: "Hunting Horn rework: FUComplete's rework is now on every disc; notes stay through hits, and swings hit harder.",
      },
      {
        kind: "fix",
        text: "Easier gathering: on a FUComplete disc, holding the button no longer keeps gathering at an empty point; the hunter now gets up, as on the other discs.",
      },
      {
        kind: "fix",
        text: "Hall equipment: changing equipment next to another hunter in an online Gathering Hall no longer freezes or crashes the game.",
      },
      {
        kind: "fix",
        text: "Hide helmet: switching it in an online Gathering Hall no longer freezes the game.",
      },
      {
        kind: "fix",
        text: "Monster health: online, the gauges now go under the other names and icons.",
      },
      {
        kind: "fix",
        text: "Online: the Online row now stays on through a visit to the Gathering Hall or Group Training, and the village's online play comes back by itself afterwards.",
      },
      {
        kind: "fix",
        text: "Photo mode: it starts in town again after a quest, in the village, House, Farm and kitchen; it had started there only until the first quest after loading the save.",
      },
      {
        kind: "misc",
        text: "Guild perks: each perk now keeps its own place in the save, so new perks no longer move owned ones.",
      },
    ],
  },
  {
    version: "2026.12.18",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Smithy: You can now toggle between decoration names being their name or skill they provide with SELECT.",
      },
      {
        kind: "feature",
        text: "Flute: playing the Flute draws every nearby large monster to you for 10 seconds.",
      },
      {
        kind: "feature",
        text: "Hunt Statistics: △ in the village now shows all your hunts together, and by weapon.",
      },
      {
        kind: "feature",
        text: "Hunt Statistics: every hunt is now kept in a file beside your save.",
      },
      {
        kind: "feature",
        text: "Hunt Statistics: a Monsters tab charts how many of each large monster you have hunted.",
      },
      {
        kind: "feature",
        text: "Lost stamina: a dim track past the stamina bar's end now shows how much stamina eating can win back.",
      },
      { kind: "feature", text: "New pact: Time limit: leaves a fifth of the quest's time." },
      {
        kind: "feature",
        text: "Quick item transfers: a quest's Supply Box now hands over the next item without an animation wait.",
      },
      {
        kind: "feature",
        text: "Monsters: a large monster's attack on a small monster now does full damage and usually sends it running.",
      },
      {
        kind: "feature",
        text: "Camera: a new camera setting has the camera go through walls, rock and hills at its usual distance, rather than moving in front of them or rising over them.",
      },
      {
        kind: "change",
        text: "Pact: Bloodthirst now drains health only while a large monster sees you.",
      },
      {
        kind: "change",
        text: "Pact: Time limit: shows the minutes left in its name.",
      },
      { kind: "change", text: "Chef cook-off: now once per quest or sleep in your House's bed." },
      {
        kind: "change",
        text: "Hunt Statistics: no longer opens by itself before the rewards; SELECT on the reward screen opens it.",
      },
      {
        kind: "change",
        text: "Monster health: new style for bar.",
      },
      {
        kind: "change",
        text: "Monster health: the crown now shows only on the largest and smallest monsters, no longer in silver.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: a quest now offers the same pacts until the village moves on, after a quest or a night's sleep.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: equipment made from Fatalis, Akantor or Ukanlos parts now only comes from quests that give those parts.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: quests to slay small monsters now pay equipment of their rank's highest rarity only very rarely.",
      },
      {
        kind: "fix",
        text: "Area exit glow: it now shows on wet sand too, like the crossing between the Jungle's areas 3 and 10 by day.",
      },
      { kind: "fix", text: "Area exit glow: no longer pulses behind the pause." },
      { kind: "fix", text: "Damage numbers: barrel bombs now show the damage they deal." },
      { kind: "fix", text: "Hunt statistics: barrel bombs' damage now counts." },
      {
        kind: "fix",
        text: "Hunt statistics: sleep from Sleep S shots now counts.",
      },
      { kind: "fix", text: "Pact: Cloaked monsters no longer stay visible after a stagger." },
      {
        kind: "fix",
        text: "Pact: Unseen is now also offered on slaying quests it left out, and no longer on Vespoid Queen hunts.",
      },
      {
        kind: "fix",
        text: "Gather cue: a hand point now shows its likeliest item, such as Dung at a dung pile or Stone at a rock, rather than a Herb.",
      },
      {
        kind: "fix",
        text: "Easier gathering: holding ○ with a full pouch now stops gathering at the window that asks what to throw away.",
      },
      {
        kind: "fix",
        text: "Guild perks: a monster with its Vitals owned now shows one health gauge, no longer two over each other.",
      },
      {
        kind: "fix",
        text: "Guild perks: the area Surveys now mark gathering points on the minimap where they are; they had landed off the map.",
      },
      {
        kind: "fix",
        text: "Monster wounds: a wound no longer heals, nor its blood drips, while the game is paused or photo mode has time stopped.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: while the game is paused or in photo mode, Bleeding no longer drains health, a Cloaked monster no longer fades or shimmers, a Hunted monster's chase no longer runs out, and a part break's deadline no longer passes.",
      },
      {
        kind: "fix",
        text: "Snappy Litter!: the pack no longer comes into a paused game or a frozen photo, nor is the quest's goal lowered while it waits.",
      },
      {
        kind: "fix",
        text: "Endless hunts: photo mode after the last hunt no longer lets the Quest Complete banner time out behind it.",
      },
      {
        kind: "fix",
        text: "Photo mode: the night village's fires, stars, mist and fireflies stand still with everything else, and a left-handed hunter is drawn left-handed in a quest's photos.",
      },
      {
        kind: "fix",
        text: "Photo mode's slowed time: the Flute's call, Provoke, Sighting's map icon, the Apothecary's healing and the two Comrades' spacing now go on through the frames it lets run.",
      },
      {
        kind: "fix",
        text: "Status numbers: Sleep S shots now show the sleep they build, as do other hits that take no health but build a status.",
      },
      {
        kind: "fix",
        text: "Status numbers: sleep, paralysis and KO no longer show while the monster is already asleep, paralysed or knocked out, nor any status just as it falls asleep, as the monster takes none of it then.",
      },
      {
        kind: "fix",
        text: "Target camera: a burrowed monster is now let go and can no longer be targeted until it surfaces.",
      },
      {
        kind: "fix",
        text: "Target camera: a captured monster is now let go and can no longer be targeted.",
      },
    ],
  },
  {
    version: "2026.12.16.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Item pouch: Account Items are marked by a cyan tab.",
      },
      {
        kind: "feature",
        text: "Chef cook-off: pit one of your chefs against a rival from the Felyne Kitchen's board for experience.",
      },
      {
        kind: "feature",
        text: "Faster menu D-pad: a held direction in menus now repeats 15 times a second, not 10.",
      },
      {
        kind: "feature",
        text: "Faster loading: quests, areas and the village load sooner, as the game's files are stored without the cipher it spent time undoing.",
      },
      {
        kind: "feature",
        text: "Hunt Statistics: a new page shows everyone's damage, hits, status, health, carves and more, over the reward screen, in the START menu on a quest and back in the village.",
      },
      {
        kind: "feature",
        text: "Mark weapons you can improve: Improve Weapon's box now has Sort, to show only the weapons you can improve or temper.",
      },
      {
        kind: "feature",
        text: "Instant NPC text: what people in town say now shows a whole page at once.",
      },
      {
        kind: "feature",
        text: "Load pacing: quest departures, area changes and trips between the house, farm and Hall load sooner.",
      },
      {
        kind: "feature",
        text: "Put all in Item Box: △ at the house's Item Box puts your whole pouch in the box, or loads your chosen Item Set again.",
      },
      {
        kind: "feature",
        text: 'Quick Put In: putting an item in the Item Box no longer stops on the "Item deposited." page.',
      },
      {
        kind: "feature",
        text: "Online: a window in town now says when a newer Whetstone is out, and where to update the disc.",
      },
      {
        kind: "feature",
        text: "Starting tilt: a new camera setting picks which of the five D-pad steps the camera starts on, as in FUComplete.",
      },
      {
        kind: "change",
        text: "Item pouch: supply items are marked by a yellow tab beside the name instead of a yellow name.",
      },
      {
        kind: "change",
        text: "Pact: Bloodthirst drains health half as fast, a point every two seconds.",
      },
      {
        kind: "change",
        text: "Elemental damage: a Great Sword's charges build up to level 3 (2.5, 3.25 and 4 times its element, where every level carried about 4 times), and a Bow's arrows carry 50% more element again at every charge level.",
      },
      {
        kind: "change",
        text: "Weapon tree: it now opens from Create Weapon; Improve Weapon is the game's box of your weapons again, bowgun parts included.",
      },
      {
        kind: "change",
        text: "Weapon tree: a bowgun you own is made again first when you can; △ goes to its upgrades.",
      },
      {
        kind: "change",
        text: "Weapon names: Temper Weapon's row is gone; press △ on a weapon in Improve Weapon's box.",
      },
      {
        kind: "change",
        text: "Online: more of the village's hunters are now drawn in their own armor.",
      },
      {
        kind: "change",
        text: "Pokke Village Item Box: walking between the village and the House no longer loads the map again by day.",
      },
      {
        kind: "fix",
        text: "Pact: a quest that can draw an Added monster no longer freezes or crashes as you go into an area whose small monsters are large, like the Desert's Cephalos or the Swamp's Conga, whether or not the pact is taken. An Added monster now comes only where every area of the quest has room for it beside the area's small monsters, as the game's own quests do, and Infested isn't offered beside one.",
      },
      {
        kind: "fix",
        text: "Bestiary: Hermitaurs' and Ceanataurs' weakness stars now match their parts.",
      },
      {
        kind: "fix",
        text: "Mark weapons you can improve: the dots show again with the weapon tree on.",
      },
      {
        kind: "fix",
        text: "Monster aggression: Plesioth's and Green Plesioth's beam on land fires its water jet again, where it often came out as only the pose. So do Cephadrome's and Cephalos's sand spit, Khezu's, Red Khezu's and Lavasioth's projectiles, Kushala Daora's breath and Rajang's beam, which could go missing the same way. Those moves, and the moves of Kirin, the Kushala Daoras, Teostra, Lunastra, the Fatalis, Akantor and Ukanlos that hit late, no longer have their recovery sped up.",
      },
      {
        kind: "fix",
        text: "Item pouch: slots past 24 now show and use the right item in quests on PPSSPP for Android.",
      },
    ],
  },
  {
    version: "2026.12.16",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Reward screen: labelled Elite Reward and marked with a gem.",
      },
      {
        kind: "feature",
        text: "Elite monsters: a quest with an elite now has a purple band on its quest card.",
      },
      { kind: "change", text: "Hunter's Pact: its rewards are now crimson on the reward screen." },
      { kind: "change", text: "Elite monsters: pulse is now purple." },
      {
        kind: "change",
        text: "Monster wounds: a slain monster now keeps its wounds.",
      },
      {
        kind: "fix",
        text: "Pact: Added monster: no longer crashses the game into an area with multiple small monsters.",
      },
      {
        kind: "fix",
        text: "Guild perk: Quick Potions: now shortens every flex in a quest, not only the first.",
      },
      {
        kind: "fix",
        text: "Guild perk: Potion Roll: × now rolls out of the flex after every drink.",
      },
      {
        kind: "fix",
        text: "Guild perk: Quick Swig: now shortens every flex in a quest, not only the first.",
      },
      {
        kind: "fix",
        text: "Guild perk: Swig and Roll: × now rolls out of the flex after every drink.",
      },
      {
        kind: "fix",
        text: "Guild perk: Desert Acclimation: Hot and Cool Drinks last twice as long in the Old Desert.",
      },
      {
        kind: "fix",
        text: "Guild perk: Volcano Acclimation: Cool Drinks last twice as long in the Old Volcano.",
      },
      {
        kind: "fix",
        text: "Guild perk: Desert Native: the Desert's heat and cold, the Old Desert's included, no longer drain health or stamina, and a bowgun's clip no longer empties there.",
      },
      {
        kind: "fix",
        text: "Guild perk: Volcano Native: the Volcano's heat, the Old Volcano's included, no longer drains health, and a bowgun's clip no longer empties there.",
      },
      {
        kind: "fix",
        text: "Guild perk: Snowy Mountains Native: the cold no longer lowers your maximum stamina, and a bowgun's clip no longer empties there.",
      },
      { kind: "fix", text: "Guild perk: Comrade's Bell: a fainted Felyne now recovers faster." },
      {
        kind: "fix",
        text: "Guild perk: Watchful Eye shows your comrade's health under its name plate.",
      },
      {
        kind: "fix",
        text: "Guild perk: Master Surveyor now works after a failed or abandoned quest.",
      },
      { kind: "fix", text: "Guild perk: Bone Picker now works after a failed or abandoned quest." },
      { kind: "fix", text: "Guild perk: Honey Hands now works after a failed or abandoned quest." },
      { kind: "fix", text: "Guild perk: Green Thumb now works after a failed or abandoned quest." },
      { kind: "fix", text: "Guild perk: Victory Spoils now counts every wave of an endless hunt." },
      {
        kind: "fix",
        text: "Guild perk: Early Delivery no longer hands out a horde quest's Paw Pass Ticket at the start.",
      },
      { kind: "fix", text: "Guild perk: Provoker now works for every hunter in an online quest." },
      { kind: "fix", text: "Guild perk: Quick Sheathe: the weapon is now put away faster." },
      {
        kind: "fix",
        text: "Guild perk: Sprinter: the hunter's legs now keep pace with the faster dash.",
      },
      { kind: "fix", text: "Guild perk: Snowy Mountains Chart now covers the mountain's peak." },
      {
        kind: "fix",
        text: "Guild perk: Iron Skull: now also covers getting up quickly after a knockdown.",
      },
      {
        kind: "fix",
        text: "Guild perk: Wyvern Skull: now also covers getting up quickly after a knockdown.",
      },
      {
        kind: "fix",
        text: "Guild perk: Light Feet: Runner now also covers the run's stamina drain.",
      },
      {
        kind: "fix",
        text: "Quick Eating: the flex after a drink no longer drags on after the first drink of a quest.",
      },
      {
        kind: "fix",
        text: "Elite monsters: elites now stay and fight until they limp.",
      },
      {
        kind: "fix",
        text: "Guild perks: Sighting and Tracks show the monster in every area, and Sighting works in every quest.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: now offered on the horde quests won by a Paw Pass Ticket, such as Kut-Ku Calamity! and The Meeting of Daimyo.",
      },
      {
        kind: "fix",
        text: "Swap × and ○: × now backs out of Item Sets and the Wardrobe in the Item Box.",
      },
    ],
  },
  {
    version: "2026.12.15",
    savesCarryOver: true,
    changes: [
      {
        kind: "change",
        text: "Pokke Farm: nighttime fireflies improved",
      },
      {
        kind: "change",
        text: "Pact: Winded replaces Weary, stamina comes back at half speed while a large monster sees you.",
      },
      {
        kind: "change",
        text: "Pact: Exhausted, stamina no longer comes back while a large monster sees you, rather than the bar capped at a quarter.",
      },
      {
        kind: "fix",
        text: "Pact: Added monster: no longer comes out on a quest where it wasn't taken.",
      },
      { kind: "fix", text: "Pact: Capture or nothing: no longer offered beside No Traps." },
      {
        kind: "fix",
        text: "Pact: Capture or nothing: only the quest's actual targets count.",
      },
      {
        kind: "fix",
        text: "Pact: Dry: healing items picked up during the quest, such as First-Aid Meds, can no longer be used.",
      },
      { kind: "fix", text: "Pact: Dry: the red health bar now comes back." },
      {
        kind: "fix",
        text: "Pact: Infested: no longer offered against Lao-Shan Lung, Shen Gaoren or Yama Tsukami.",
      },
      { kind: "fix", text: "Pact: No Traps: no longer offered on a capture quest." },
      {
        kind: "fix",
        text: "Pact: rewards and jackpots no longer pay Account Items.",
      },
      { kind: "fix", text: "Pact: Solo: no longer crashes the game." },
      {
        kind: "fix",
        text: "Pact: A third of the time: Quest Info's time spent now counts only the time played.",
      },
      {
        kind: "fix",
        text: "Button icons: menus full of text, such as quest lists and the smithy, no longer slow the game.",
      },
      {
        kind: "fix",
        text: "Guild perks: buying perks no longer keeps elder dragon quests off the board.",
      },
      {
        kind: "fix",
        text: "Elite monsters: an elite that follows you no longer walks off as you come into its area and laps the map.",
      },
      {
        kind: "fix",
        text: "Pokke Farm: by night, the wood of two of its props now darkens with the rest of the Farm.",
      },
      {
        kind: "fix",
        text: "Online: back in PPSSPP after switching apps, the online village rejoins by itself.",
      },
      {
        kind: "fix",
        text: "Online: other hunters in the village now keep their equipment on, instead of the game reloading it from the disc over and over.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: more quest rewards now actually pay on Training School and Challenge quests.",
      },
      { kind: "fix", text: "Hunter's Pact: a pact failing the quest keeps the time spent." },
      {
        kind: "fix",
        text: "Quest counters: a quest's card no longer slows the game while it shows.",
      },
      { kind: "fix", text: "Endless hunts: Quest Info now shows the time spent." },
      { kind: "fix", text: "Endless hunts: Quest Info's time limit is now the monster's." },
      {
        kind: "fix",
        text: "Smithy: opening the smithy and moving between its menus no longer stutters.",
      },
      { kind: "fix", text: "Status numbers: heavy hits now show the extra status they build." },
      {
        kind: "fix",
        text: "Swap × and ○: only menus and talking swap now; fighting, gathering and carving keep their buttons.",
      },
    ],
  },
  {
    version: "2026.12.13",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "New pact: Added monster, another large monster joins the hunt.",
      },
      {
        kind: "feature",
        text: "New pact: Bloodthirst, your health keeps draining but each hit on the monster heals you.",
      },
      {
        kind: "feature",
        text: "New pact: Cloaked, large monsters fade to a faint shimmer.",
      },
      {
        kind: "feature",
        text: "New pact: Infested: small monsters keep respawning and fill areas of the map.",
      },
      {
        kind: "feature",
        text: "New pact: Soullink: you and your Felyne Comrades share one health; online, the whole party does.",
      },
      { kind: "feature", text: "Sinking Feeling: hunting its Tigrex now clears the quest too." },
      {
        kind: "feature",
        text: "New guild perk: Truffle Snout gives mushroom points one more gather by hand.",
      },
      {
        kind: "feature",
        text: "New guild perk: Belt Pouch, Field Satchel, Bottomless Pouch upgrade your item pouch with 8 more slots each.",
      },
      {
        kind: "feature",
        text: "Comrade numbers: your Felyne Comrade's hits pop their damage too, with damage numbers on.",
      },
      {
        kind: "feature",
        text: 'Status numbers: a new option shows the poison, paralysis, sleep and KO each hit builds as "+" amounts after its damage number.',
      },
      {
        kind: "feature",
        text: "Server Quest board: Whetstone can publish daily/weekly challenge quests.",
      },
      {
        kind: "feature",
        text: "Pokke Farm at night: fireflies.",
      },
      {
        kind: "feature",
        text: "Farm upgrades: the Renovate list now sells a Seed Shed (1500 pts) and a Fertilizer Shed (2500 pts).",
      },
      {
        kind: "feature",
        text: "HUD width: on screens wider than 16:9, the HUD and menus can now sit further out, set from the START menu.",
      },
      {
        kind: "feature",
        text: "Hunter marks: a linked hunter's mark, Early Tester first, shows on their name tag in the Online Gathering Hall.",
      },
      {
        kind: "feature",
        text: "Monster wounds: a large monster's part that flinches three times is wounded; hits there do more, and its next flinch bursts the wound for bonus damage.",
      },
      {
        kind: "feature",
        text: "Out-of-reach carves: a large monster that dies where you can't carve it now pays its carves in the quest's rewards.",
      },
      {
        kind: "feature",
        text: "Hunter's Pact: on an online quest the party now votes on one set of pacts, the host deciding.",
      },
      {
        kind: "feature",
        text: "Photo mode: a panel now sets the focal length, roll, frame-by-frame time and filters, vignette, grain and bars.",
      },
      {
        kind: "feature",
        text: "Poogie's luck: a pig snout on the reward screen now marks each reward the luck made rarer.",
      },
      { kind: "feature", text: "Quest Info: now shows the time spent under the time left." },
      {
        kind: "feature",
        text: "Whetstone settings: the window's settings are now organized in tabs (HUD, Numbers, Camera, Hunter, Accessibility, Online).",
      },
      {
        kind: "feature",
        text: "Swap × and ○: a new option trades the two buttons.",
      },
      {
        kind: "change",
        text: "Guild perks: Bulldrome's old seven perks are gone, and their Guild Points are given back.",
      },
      {
        kind: "change",
        text: "Pact: Capture or nothing is no longer a jackpot: it's a weight 2 pact, and a kill means no pay.",
      },
      { kind: "change", text: "Pact: Lost pouch: a bowgunner now keeps their shots." },
      {
        kind: "change",
        text: "Pact: Break: it can now ask for Terra Shogun Ceanataur's shell and Kushala Daora's wings.",
      },
      { kind: "change", text: "Pact: Half the time is now A third of the time." },
      {
        kind: "change",
        text: "Pact: zenny pacts and jackpots pay a set amount for the quest's rank and stars, about what its quests pay, in place of a share of that quest's own reward: a 12z gathering quest's pacts pay as much as a hunt's of the same stars, and a G Rank jackpot no longer reaches several hundred thousand zenny on a quest that pays well.",
      },
      {
        kind: "change",
        text: "Harvest all: replanting now needs the Seed Shed, and refertilizing the Fertilizer Shed.",
      },
      {
        kind: "fix",
        text: "Damage numbers: numbers now round as the game does, and in Split the two numbers add up to the hit's.",
      },
      {
        kind: "fix",
        text: "Monster health: Great Thunderbug no longer gets a gauge, and the target camera no longer locks on to it.",
      },
      {
        kind: "fix",
        text: "Pact: Solo: your Comrade really stays home now: the game takes it out of the quest as it would at the quest's end, so it no longer plays its healing, Demon or Armor horn for you from off the map.",
      },
      {
        kind: "fix",
        text: "Change Equipment in the hall: gear changed in an online Gathering Hall is now the gear taken on the quest, and others see it.",
      },
      {
        kind: "fix",
        text: "Harvest all: the card no longer shows stray characters after its counts and footer.",
      },
      {
        kind: "fix",
        text: "Online: turning it on during a quest, or with one taken, no longer stops you saving: it now joins once you are in the village with no quest taken.",
      },
      {
        kind: "fix",
        text: "Photo mode: now starts in Pokke Village after the START menu has been opened, from its entry or L+R+START.",
      },
      {
        kind: "fix",
        text: 'Faster start: booting to the village with no saved hunter no longer leaves NOW LOADING over the "no Game data" message.',
      },
      {
        kind: "fix",
        text: "Wardrobe: village hunters now show the look worn, not the armour underneath.",
      },
    ],
  },
  {
    version: "2026.12.09.3",
    savesCarryOver: true,
    changes: [
      { kind: "feature", text: "Bestiary: a monster's Overview now shows its Guild Card crowns." },
      {
        kind: "fix",
        text: "Guild perks: meals eaten at the Gathering Hall's table now count toward the perks' Meals eaten.",
      },
      {
        kind: "fix",
        text: "Guild perk: Fast Learners now doubles the chefs' experience from a meal at the Gathering Hall's table too.",
      },
      {
        kind: "fix",
        text: "Website: patching a disc on mobile should be faster.",
      },
      {
        kind: "fix",
        text: "Quests: PPSSPP with Fast Memory no longer crashes as a quest starts.",
      },
    ],
  },
  {
    version: "2026.12.09.2",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Online Gathering Hall: the list now shows who is in each hall and who is out on a quest.",
      },
      {
        kind: "feature",
        text: "Game title: PPSSPP now lists Whetstone as Whetstone...",
      },
      {
        kind: "feature",
        text: "Shared Urgent Quests: an Urgent Quest cleared in another hunter's party now counts for you too.",
      },
      {
        kind: "feature",
        text: "Small monster bodies: every slain small monster can now be carved for at least a minute.",
      },
      { kind: "feature", text: "Item pouch: supply items are marked yellow." },
      {
        kind: "feature",
        text: "Updating: a disc Whetstone made can be updated to a newer release, without the original disc.",
      },
      {
        kind: "feature",
        text: "Wardrobe: layered armor/transmog, 8 named looks, worn over your real armor and seen by other hunters online.",
      },
      {
        kind: "change",
        text: "Gathering cue: now slightly see-through.",
      },
      { kind: "change", text: "Online Gathering Hall: joining a hall is now quicker." },
      {
        kind: "change",
        text: "Elite monsters: Low Rank quests rarely have elites (1%), and the Village's 1★ quests none. High and G Rank keep the usual chance.",
      },
      {
        kind: "change",
        text: "Pokke Village at night: no music plays, only the fires, the wind and the villagers.",
      },
      {
        kind: "change",
        text: "Quick equipment change: the d-pad moves faster when changing.",
      },
      {
        kind: "change",
        text: "Online in Pokke Village: going online is now quicker.",
      },
      { kind: "fix", text: 'FUComplete discs: PPSSPP no longer warns "ISO corrupt" on loading.' },
      {
        kind: "fix",
        text: "Easier gathering: holding ○ now keeps gathering at Stone and Worm spots and other spots that never run out.",
      },
      {
        kind: "fix",
        text: "Easier gathering: holding ○ no longer starts another gather once a spot runs out.",
      },
      { kind: "fix", text: "Hide helmet: other hunters' helmets now stay on." },
      {
        kind: "fix",
        text: "Pokke Village at night: the hunter asleep in bed is no longer too dark to see.",
      },
      {
        kind: "fix",
        text: "Sharpness edge: on a screen ratio other than 16:9, the bar covers the blade's white edge again at high render resolutions.",
      },
    ],
  },
  {
    version: "2026.12.09",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "New guild perks: Uncharted perks have to be spotted first to unlock them.",
      },
      {
        kind: "feature",
        text: "New guild perk: Cat Overboard, makes your hits send your Felyne comrade flying.",
      },
      {
        kind: "feature",
        text: "New guild perk: Message in a Bottle carries more Demondrugs and Armorskins.",
      },
      {
        kind: "feature",
        text: "New guild perk: Smuggler's Cache carries more Max Potions and Lifepowders.",
      },
      {
        kind: "feature",
        text: "Link to Discord: a new row under Online links your hunter to your Discord account.",
      },
      {
        kind: "feature",
        text: "Online: hunters near you in Pokke Village now wear their own armor and weapon.",
      },
      {
        kind: "feature",
        text: "Harvest All: now also fishes at the pier.",
      },
      {
        kind: "feature",
        text: "New pact: Cursed gives you a negative armor skill for the quest; the worse the skill, the better the reward.",
      },
      { kind: "change", text: "Online: the nearest 63 hunters are now the ones you see." },
      { kind: "change", text: "Online: your upload no longer grows with the hunters online." },
      { kind: "change", text: "Welcome window: now mentions online play and the Discord." },
      {
        kind: "change",
        text: "Endless hunts: the reward money is now paid in full from the 3rd monster, a third after one and two thirds after two.",
      },
      { kind: "change", text: "Gather cue: the ○ cue is no longer shown where ○ carves." },
      {
        kind: "change",
        text: "Favorites: SELECT in Change Equipment and Sell Equipment opens on Sort, and the list is Sort, Weapons, Armor and Favorites, with Sort clearing any filter in place of All",
      },
      {
        kind: "change",
        text: "Pokke Village at night: the glow of the fires on the snow is now warmer at the heart and redder at the edge.",
      },
      {
        kind: "fix",
        text: "Damage numbers: hits on a part above or below the screen now show on screen.",
      },
      {
        kind: "fix",
        text: "Elite monsters: they no longer follow you into Base Camp, and give up on you if you stay there.",
      },
      {
        kind: "fix",
        text: "Endless hunts: ending one before the first monster is hunted is now a failure, with no rewards.",
      },
      {
        kind: "fix",
        text: "Endless hunts: Quest Info now shows the monsters hunted and the reward so far, in place of a junk goal and 900,000z.",
      },
      {
        kind: "fix",
        text: "Easier gathering: ○ carves a monster lying at a mining, bug or fishing spot again.",
      },
      {
        kind: "fix",
        text: "Guild perks: the gather cue shows a Bone at a bone pile instead of a Herb.",
      },
      {
        kind: "fix",
        text: "Item Box: opening it at the Farm or Gathering Hall no longer crashes on FUComplete.",
      },
      { kind: "fix", text: "Harvest All: the Casting Machine now takes a Net from the pouch too." },
      {
        kind: "fix",
        text: "Harvest All: the Casting Machine is now used up until the next quest.",
      },
      { kind: "fix", text: "Harvest all: now also sends the farm's Dung to the Item Box." },
      {
        kind: "fix",
        text: "HUD size: the list that opens with L, for a gunner's shots or a Bow's coatings, now shrinks with the item bar.",
      },
    ],
  },
  {
    version: "2026.12.08.3",
    savesCarryOver: true,
    changes: [
      {
        kind: "feature",
        text: "Harvest All: now also casts the casting Machine, spending a Net from the Item Box.",
      },
      {
        kind: "feature",
        text: "Online: the START menu now counts the other hunters online and those with you.",
      },
      {
        kind: "feature",
        text: "Photo mode: now works in town too, from L+R+START or the START menu.",
      },
      {
        kind: "feature",
        text: "Quick equipment change: Change Equipment puts a piece on without asking, and your new look loads almost at once.",
      },
      { kind: "feature", text: "New guild perk: Iron Skull, raises your stun threshold by 10." },
      { kind: "feature", text: "New guild perk: Wyvern Skull, raises your stun threshold by 25." },
      {
        kind: "feature",
        text: "Pokke Village: new option, a 1-in-3 chance of a moonlit village after a quest or rest.",
      },
      {
        kind: "change",
        text: "Aggression: small monsters are no longer more aggressive while a large monster is in their area.",
      },
      {
        kind: "change",
        text: "Liver of Legend!: Cephalos behave as before while a large monster is in the area.",
      },
      {
        kind: "change",
        text: "Pact: Dry: healing items stay in the pouch but can't be used, and nothing heals you, Hunting Horn songs included.",
      },
      {
        kind: "change",
        text: "Pact: Hunted: monsters get to you about 15% quicker after you change area.",
      },
      { kind: "change", text: "Pact: No combines now greys out Combine in the START menu." },
      { kind: "change", text: "Pact: Removed Monsters' health pacts." },
      {
        kind: "change",
        text: "Harvest all: replanted field plots get their last fertilizer from the Item Box.",
      },
      {
        kind: "change",
        text: "Online: other hunters now show in the House and the Felyne Kitchen.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: no longer offered on quests won by turning in a Paw Pass Ticket.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: delivery quests for gathered items no longer offer extra quest rewards.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: Training School quests now pay only their own rewards and zenny, and no equipment.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: Training School jackpots now pay its tickets or Expand Pickaxes.",
      },
      { kind: "change", text: "Patcher: an already patched disc is now refused." },
      { kind: "change", text: "Guild perk: Resilience now comes after Iron Skull." },
      { kind: "fix", text: "Pact: Hunted: monsters no longer get stuck flying up and down." },
      {
        kind: "fix",
        text: "Pact: Break: Khezu's head/back break now needs its head flinched as well as its back, as the game does, so the pact no longer fails a quest where only the head was broken.",
      },
      { kind: "fix", text: "Pact: Solo: quests now end without the game crashing. Oops!" },
      { kind: "fix", text: "Elite monsters: no longer stuck flying up and down after a chase." },
      {
        kind: "fix",
        text: "Saving: a save made with a quest taken keeps its contract fee, where loading it lost the fee.",
      },
      {
        kind: "fix",
        text: "Guild perks: the Field Pouch's bigger stacks no longer grow again each time a save is loaded without restarting the game, and a save without them no longer keeps them.",
      },
      { kind: "fix", text: "Harvest all: field plots take a new seed after each harvest." },
      {
        kind: "fix",
        text: "Hunter's Pact: a jackpot lost to a cart no longer takes the quest's whole reward.",
      },
      { kind: "fix", text: "Save anywhere: confirm no longer talks to villagers while saving." },
      {
        kind: "fix",
        text: "Weapon tree: a bowgun in your box opens the smithy's own Improve list for it, to level it up and fit its parts.",
      },
      {
        kind: "fix",
        text: "Online: characters in Pokke Village are no longer dark while other hunters are around.",
      },
      { kind: "misc", text: "Patching: building the disc is faster, most noticeably on phones." },
    ],
  },
  {
    version: "2026.12.08.2",
    savesCarryOver: true,
    changes: [
      { kind: "fix", text: "Pact: Hunted: monsters no longer walk off as soon as they reach you." },
      { kind: "fix", text: "Online: hunters no longer kick up dust at your feet." },
      { kind: "fix", text: "Online: a walking hunter now walks instead of running." },
    ],
  },
  {
    version: "2026.12.08",
    savesCarryOver: true,
    changes: [
      {
        kind: "change",
        text: "Harvest all: replants each emptied Pokke Farm field plot with its last planted seed from the Item Box.",
      },
      {
        kind: "fix",
        text: "Hunter's Pact: Dry now removes First-Aid Meds, Health Flutes and Herbal Medicine too, and clears healing items from the supply box.",
      },
      { kind: "fix", text: "Equipment Details: you can switch the info card's pages again." },
      {
        kind: "fix",
        text: "Peddling Granny's straps: the Felyne Granny keeps her own; only the Peddling Granny's show a stock.",
      },
      { kind: "fix", text: "Guild perks: the gather cue shows a bug net at bug spots, not a web." },
      { kind: "fix", text: "Guild perks: the gather cue now shows the button that gathers." },
      {
        kind: "fix",
        text: "Hide helmet: shows your own hairstyle now, not another helmet or a mangled one.",
      },
      {
        kind: "fix",
        text: "Left-handed: roll and evade animations are no longer mirrored left to right.",
      },
      { kind: "fix", text: "Save anywhere: Save game works more than once again." },
      { kind: "fix", text: "Save anywhere: the game asks whether to exit after saving." },
      {
        kind: "fix",
        text: "Save anywhere: doors, villagers and START no longer react while saving.",
      },
      {
        kind: "fix",
        text: "Sharpness edge: on an orange or red blade, the bar now has the chipped blade's zigzag points.",
      },
      { kind: "fix", text: "Pact: Hunted: monsters no longer walk off as soon as they reach you." },
      { kind: "fix", text: "Online: hunters no longer kick up dust at your feet." },
      { kind: "fix", text: "Online: a walking hunter now walks instead of running." },
    ],
  },
  {
    version: "2026.12.07",
    savesCarryOver: true,
    intro:
      "Hey Hunters! Thank you for putting up with me while I work on this release, still lots and lots of rough edges but I think we're headed in the right direction. This is still very much in early phases and I plan to polish things off so much more. I appreciate the playtesters who will find bugs, crashes, and inconsistencies. I appreciate all your ideas and inputs.",
    changes: [
      {
        kind: "feature",
        text: "New guild perks: shorten the flex after using items",
      },
      {
        kind: "feature",
        text: "New guild perk: At Ease keeps your stamina full until a large monster spots you.",
      },
      { kind: "feature", text: "New guild perk: Watchful Eye shows your comrade's health." },
      { kind: "feature", text: "New guild perk: Second Comrade brings two comrades on quests." },
      { kind: "feature", text: "New guild perk: Mithridatism grants Poison Negated in the Swamp." },
      {
        kind: "feature",
        text: "New guild perks: Eight cheap perks, from extra supplies to surviving one killing blow.",
      },
      {
        kind: "feature",
        text: "New guild perk: Early Delivery puts late supplies in the box from the start.",
      },
      {
        kind: "feature",
        text: "New guild perk: Victory Spoils rewards the carves left on large monsters when a quest is cleared.",
      },
      {
        kind: "feature",
        text: "Area exit glow: the ground glows where you pass into the next area.",
      },
      {
        kind: "feature",
        text: "Hunter's Pact: Capture or nothing, and Lost pouch on a quest that asks for a capture, add the traps and Tranq Bombs a capture needs to the supply box.",
      },
      {
        kind: "feature",
        text: "Hunter's Pact: Glass, Lost pouch and Exhausted jackpots can turn up on gathering quests.",
      },
      { kind: "feature", text: "New pact: Hunted, large monsters always chase you." },
      { kind: "feature", text: "New pact: Unseen, being noticed fails the quest." },
      { kind: "feature", text: "New pact: Quota, a number of gathers or no pay." },
      { kind: "feature", text: "New pact: Butterfingers, a hit drops one of your finds." },
      { kind: "feature", text: "New pact: No combines, only what's already crafted." },
      {
        kind: "feature",
        text: "New pact: Dry, potions, herbs and lifepowder can't be carried; they go to the item box.",
      },
      {
        kind: "feature",
        text: "New pact: Frenzied, rage comes sooner and lasts half again as long.",
      },
      { kind: "feature", text: "New pact: Frenzied, rage comes at once and lasts twice as long." },
      { kind: "feature", text: "New pact: Jammed, a shot less a clip." },
      { kind: "feature", text: "New pact: Light pack, half the ammo." },
      { kind: "feature", text: "New pact: No Flash, throwing a flash bomb fails the quest." },
      { kind: "feature", text: "New pact: No rapid fire, Crag or Clust." },
      { kind: "feature", text: "New pact: No Traps: setting a trap fails the quest." },
      {
        kind: "feature",
        text: "New pact: Break a part, or fail: kill or capture the monster with the part whole and the quest fails.",
      },
      { kind: "feature", text: "New pact: Solo, your Felyne Comrade stays home." },
      {
        kind: "feature",
        text: "House: stay in bed after saving.",
      },
      { kind: "feature", text: "Hide helmet: hide your helmet." },
      { kind: "feature", text: "Light sensitivity mode: hides flashbang whiteouts." },
      { kind: "feature", text: "Khezu: hunts by scent." },
      {
        kind: "feature",
        text: "HUD size and Minimap size: the quest HUD and minimap can be drawn smaller.",
      },
      { kind: "feature", text: "Reward screen: items are colored by where they came from." },
      { kind: "feature", text: "Damage numbers: bigger, flashier critical hits." },
      { kind: "feature", text: "Gathering: an icon over your head at a gathering spot." },
      { kind: "feature", text: "Gathering: ○ mines, nets and fishes without selecting an item." },
      { kind: "feature", text: "Gathering: hold the gather button to keep gathering." },
      { kind: "feature", text: "Bulk combine: combine many at once at the Item Box." },
      { kind: "feature", text: "Colour-blind mode: palettes for colour-blind players." },
      {
        kind: "feature",
        text: "Saving: resting in your house's bed changes the Peddling Granny's stock and restocks the farm.",
      },
      {
        kind: "feature",
        text: "Button icons: PSP, Xbox, Nintendo, PlayStation and Keyboard icons can now be switched in game from the START menu's Whetstone entry.",
      },
      {
        kind: "feature",
        text: "Chef present bubbles: a Felyne Kitchen chef with a present for you has a speech bubble.",
      },
      {
        kind: "feature",
        text: "Disc icon: WHETSTONE under the Freedom Unite logo and the version in the corner, so a patched disc stands apart from the original game.",
      },
      { kind: "feature", text: "Status: shows how much damage your defense takes off." },
      { kind: "feature", text: "Dung Bombs: most large monsters now affected." },
      {
        kind: "feature",
        text: "Endless hunts: one per rank on the Guild's boards (Wild Turf War, Stampede!!, Apex Gathering), where monsters keep coming until you end the quest.",
      },
      { kind: "feature", text: "Item Box: star your favorite equipment." },
      { kind: "feature", text: "Item Box: equipment in a set is marked with an S." },
      { kind: "feature", text: "Item Box: SELECT shows only weapons, armor or favorites." },
      { kind: "feature", text: "Item Box: starred equipment can't be sold." },
      {
        kind: "feature",
        text: "Felyne Comrades: press SELECT in the Comrade list to name one whose Fondness is full.",
      },
      {
        kind: "feature",
        text: "Guild perks: SELECT now lists the perk islands.",
      },
      {
        kind: "feature",
        text: "Guild perks: zoom the chart with L and R, and move its cursor freely with the analog stick.",
      },
      {
        kind: "feature",
        text: "Gathering Hall: the crate at the front, by the big table, opens the smithy to craft and improve.",
      },
      {
        kind: "feature",
        text: "Felyne Kitchen: previews a meal's stat effects once you pick the first ingredient.",
      },
      {
        kind: "feature",
        text: "Left-handed: change your dominant side.",
      },
      {
        kind: "feature",
        text: "Face, gender and voice: Change Face now shows each face on your hunter as you browse.",
      },
      {
        kind: "feature",
        text: "Merchant sells more gear: the weapon merchant sells Low and High Rank gear, as you progress, for a steep price.",
      },
      {
        kind: "feature",
        text: "Smithy: a yellow NEW on gear it has just listed, and a New Armor list.",
      },
      { kind: "feature", text: "Smithy: a tree of revealed weapons replaces Create and Improve." },
      {
        kind: "feature",
        text: "Online: a new START menu row; other Whetstone players run around Pokke Village as see-through hunters.",
      },
      {
        kind: "feature",
        text: "Online Gathering Hall: open to Whetstone players on adhoc.vallode.com only.",
      },
      { kind: "feature", text: "Online Gathering Hall: a ● marks halls with hunters in them." },
      {
        kind: "feature",
        text: "Snappy Litter!: a Guild 6★ quest with a pack of eight Velocidromes out at once.",
      },
      {
        kind: "feature",
        text: "Peddling Granny's strap colors: her backpack straps are woven mainly white, red, blue, yellow or black for stock 1 to 5, so you can see which stock she has.",
      },
      { kind: "feature", text: "Item pickup: rare monster materials play the egg pickup sound." },
      {
        kind: "feature",
        text: "Save anywhere: Save game is on the village START menu's new third page, saving wherever you stand.",
      },
      {
        kind: "feature",
        text: "Photo mode: it's on the quest START menu's new third page, starting without the button chord.",
      },
      {
        kind: "feature",
        text: "Sharpness edge: the sharpness blade's edge shows how much of your current sharpness color is left.",
      },
      {
        kind: "feature",
        text: "Hunter silhouette: a faint silhouette of you behind monsters, in a color you choose.",
      },
      {
        kind: "feature",
        text: "Guild Points: village quests pay them too, half their Pokke points.",
      },
      {
        kind: "feature",
        text: "True raw and element: weapon raw, element and status show the values the damage uses, switched in the START menu.",
      },
      {
        kind: "feature",
        text: "Weapon names: name a weapon at the smithy's Temper Weapon after ten hunts of its rank.",
      },
      {
        kind: "feature",
        text: "Weapon boons: temper a weapon with its own materials for attack, affinity or element.",
      },
      {
        kind: "feature",
        text: "Welcome window: shown the first time a save is played on Whetstone.",
      },
      { kind: "change", text: "START menu: End Quest ends a finished quest early." },
      {
        kind: "change",
        text: "START menu: Whetstone's settings are split into pages, turned with L and R.",
      },
      { kind: "change", text: "START menu: the Whetstone entry has a description." },
      {
        kind: "change",
        text: "START menu: Hunter hand and Helmet are now Left-handed and Hide helmet.",
      },
      { kind: "change", text: "Saves: each disc saves in its own folder." },
      { kind: "change", text: "Elite monsters: chase you between areas." },
      {
        kind: "change",
        text: "Elite monsters: no longer affect crowns, and siege monsters are never elite.",
      },
      { kind: "change", text: "Harvest all: shows a summary card." },
      {
        kind: "change",
        text: "Hunter's Pact: pays weapons and armor less often, mostly ones tied to the quest.",
      },
      { kind: "change", text: "Hunter's Pact: mostly pays gathered items on gathering quests." },
      { kind: "change", text: "Hunter's Pact: unlocks after your first urgent quest." },
      { kind: "change", text: "Hunter's Pact: favors weapons and armor you don't own." },
      {
        kind: "change",
        text: "Hunter's Pact: up and down move between a card and the lock-in button; only left and right move along the cards.",
      },
      { kind: "change", text: "Hunter's Pact: online quests no longer offer pacts." },
      {
        kind: "change",
        text: "Hunter's Pact: cards now render on the game's quest parchment with weight stars, a gold crown on jackpots, a red paw stamp when taken, and a live payout header.",
      },
      {
        kind: "change",
        text: "Hunter's Pact: No supply box is only offered in Low Rank; later ranks bring their own loadout, so it cost next to nothing.",
      },
      {
        kind: "change",
        text: "Bestiary: redesigned.",
      },
      {
        kind: "change",
        text: "PPSSPP: keeps a Whetstone disc's cheats, savestates and settings apart from the original game's.",
      },
      {
        kind: "change",
        text: "Guild perks: islands now have their own ground, from snow and desert to jungle and volcanic rock.",
      },
      {
        kind: "change",
        text: "Guild perks: the D-pad now keeps to a region, and goes on to the next one off its coast.",
      },
      {
        kind: "change",
        text: "Guild perks: the early perks cost far less, and the first Sightings, Area Charts, Poogie's Pen and the first pact perks open sooner.",
      },
      {
        kind: "change",
        text: "Item sets: selecting a set now plays the item-transfer chime and marks the loaded set in green.",
      },
      { kind: "change", text: "Liver of Legend!: no longer a key quest" },
      { kind: "change", text: "Cephalos: are more aggressive" },
      { kind: "change", text: "Cephalos: have two carves" },
      {
        kind: "change",
        text: "Tigrex: fights as it does in the game again; its new, annoying combos are gone.",
      },
      { kind: "change", text: "Whetstone UI: text now uses American spelling consistently." },
      { kind: "fix", text: "Gathering Hall: eating no longer crashes the game." },
      { kind: "fix", text: "Gallery: monster scenes no longer crash before a save is loaded." },
      { kind: "fix", text: "Straight to Press START: the title screen is no longer silent." },
      { kind: "fix", text: "Field of view: the sky no longer shows through House walls." },
      { kind: "fix", text: "Key quests: options are no longer missing from discs with them on." },
      { kind: "fix", text: "Time out of reach: frog fishing works again." },
      {
        kind: "fix",
        text: "Damage numbers: no longer freeze, and weak point marks are right again.",
      },
      { kind: "fix", text: "Item sets: work with a full Item Box." },
      {
        kind: "fix",
        text: "Item sets: a set is now red when copies stuck in the pouch stop it from filling.",
      },
      {
        kind: "fix",
        text: "Item sets: loading now says some items stay when extra copies can't go to the box.",
      },
      { kind: "fix", text: "Guild perk: Second Look now works on every quest." },
      { kind: "fix", text: "Guild perk: Sighting and Provoker no longer count down while paused." },
      { kind: "fix", text: "Guild perk: Remote Detonation now says to press SELECT twice." },
      { kind: "fix", text: "START menu: confirm and back buttons are right on JP discs." },
      { kind: "fix", text: "Smaller fixes: Bulk combine, the hitbox overlay and the camera." },
      { kind: "misc", text: "Versions: now dates, shown in the START menu." },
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
