/**
 * Every Whetstone option, described once. The web apps' pages, settings
 * files and the shareable settings string all work from `WHETSTONE_OPTIONS`;
 * randomfu shows them beside its own and keeps their keys in its strings.
 *
 * A Whetstone settings string is "WS" plus base64url JSON of the version and
 * every option that isn't its default (`options.ts`).
 */
import { DEFAULT_LOCALE, LOCALE_INFO, LOCALES } from "./locale.js";
import {
  coerceOption,
  decodePayload,
  encodePayload,
  formatOption,
  optionActive,
  optionDefaults,
  parseSettingsJson,
  SettingsError,
  type OptionDef,
  type SettingsOf,
} from "./options.js";
import { WHETSTONE_VERSION } from "./version.js";

export { SettingsError };

const OPTIONS = [
  {
    key: "weapons.elementMotion",
    section: "Weapons",
    label: "Heavy hits carry more element",
    help: "A Blademaster hit's element grows on a curve with how hard the move hits, capped at 4×, so a slow weapon with the element its target is weak to pulls ahead of a raw one on every swing: at the default strength, a Great Sword's side slash carries 1.6 times its element and its draw slash 2.5 times, while quick hits (Dual Blades, Sword and Shield, light pokes) stay as they are. A Great Sword's charges build up to the last level: 2.5 times at level 1, 3.25 times at level 2 and 4 times at level 3. A Bow's arrows carry half as much element again at every charge level. Status grows in step with the hit. Critical hits don't change either, as in the game. Weapon screens show the usual values.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "weapons.elementMotionFrom",
    section: "Weapons",
    label: "Element boost starts at",
    help: "The motion value above which a hit's element and status grow. Lower is stronger: at 26, a hit with motion value 52 carries 2.8 times its element (twice the motion value, to the power 1.5) and twice its status. Hits at or below it stay as they are: Dual Blades hits are 6 to 25, Great Sword hits 36 to 110.",
    type: { kind: "number", min: 10, max: 40, step: 1 },
    default: 26,
    enabledBy: "weapons.elementMotion",
  },
  {
    key: "weapons.huntingHorn",
    section: "Weapons",
    label: "Hunting Horn rework",
    help: "FUComplete's Hunting Horn rework, on every disc: the notes you've played stay through hits, and the swings and pokes hit as FUComplete has them.",
    points: [
      "Notes are lost only to a fall, a KO, sleep, paralysis, a snowman, a cart or putting the Horn away",
      "The swings hit harder: motion value 31 from 27, KO 18 from 15",
      "The pokes count towards a tail cut rather than KO and exhaust",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "weapons.sharpenStrokes",
    section: "Weapons",
    label: "Sharpening strokes",
    help: "Each stroke of the whetstone sharpens a little: the first a fifth of the sharpness your blade is missing, the next two a tenth each, and the finish the rest, so a full sharpening gives as much as ever. Knocked out of it by a hit or a roar, you keep what the strokes gave.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "weapons.loadedGunlance",
    section: "Weapons",
    label: "Loaded Gunlance",
    help: "A Gunlance starts every quest with its shells loaded, as many as it holds: 5 with Normal shelling, 3 with Spread, 2 with Long, and one more with Capacity Up.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "weapons.paintPrimer",
    section: "Weapons",
    label: "Paint Coating primer",
    help: "A Bow's Paint Coating sets up its status coatings. It loads the moment you choose it, and a painted arrow or slash marks the part of a large monster it hits with a splat. For 55 seconds, every Poison, Paralysis or Sleep Coating to land on that part, yours or a friend's, builds 33% more. The splat fades as the time runs out.",
    points: [
      "Once your paint has marked a monster, the coating you had loaded before goes back in by itself",
      "A monster carries one mark at a time; painting it again moves the mark and starts its time over",
      "Monster wounds draws the splat: with that off, the mark works but can't be seen",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.aggression",
    section: "Monster stats",
    label: "Aggression",
    help: "Wherever a large monster's AI picks at random between attacking and something else (walking, turning, waiting, roaring), attacks get likelier, and it stands idle between moves for less time and recovers and turns faster, so it spends less time between attacks. Which attacks it has and when it chooses don't change, and every move stays possible. Small monsters that share a large monster's AI (Cephalos, Vespoids, Hornetaurs, Blangos, Congas and Shakalakas) attack more too, except while a large monster is in their area; the other small monsters, siege monsters (Lao-Shan Lung and Shen Gaoren), Elder Dragon auras and the light hit a large monster deals just by walking into you are left alone.",
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Unchanged", help: "Monsters attack as often as they always did." },
        {
          value: "more",
          label: "More aggressive",
          help: "Each attack is twice as likely as before against the other moves, and a large monster stands idle at most a second between moves, recovers from its moves 50% faster and turns 25% faster.",
        },
        {
          value: "relentless",
          label: "Relentless",
          help: "Each attack is four times as likely as before against the other moves, and a large monster stands idle at most a third of a second between moves, recovers from its moves twice as fast and turns 50% faster.",
        },
      ],
    },
    default: "more",
  },
  {
    key: "monsterAi.reach",
    section: "Monster stats",
    label: "Time out of reach",
    help: "Large monsters spend less of the fight where you can't hit them. Rathian and Rathalos and their kin, Yian Kut-Ku and Gypceros, Fatalis and Chameleos take off less often, Diablos and Monoblos dig in less often, and every large monster fights in each area for longer before it leaves mid-fight, and keeps after a hunter it lost sight of for longer before it gives up and wanders off. A flight or a burrow, once started, lasts as long as before, and every move stays possible.",
    type: {
      kind: "choice",
      choices: [
        {
          value: "off",
          label: "Unchanged",
          help: "Monsters fly, dig and leave as often as they always did.",
        },
        {
          value: "less",
          label: "Less",
          help: "Taking off and digging in are a third as likely as before against the other moves, and a monster fights in each area twice as long before it leaves (10 minutes instead of 5 for most) and keeps after a hunter it can't see twice as long.",
        },
        {
          value: "rarely",
          label: "Rarely",
          help: "Taking off and digging in are an eighth as likely as before against the other moves, and a monster fights in each area four times as long before it leaves (up to about a quarter of an hour) and keeps after a hunter it can't see four times as long.",
        },
      ],
    },
    default: "less",
  },
  {
    key: "monsterAi.scent",
    section: "Monster stats",
    label: "Khezu hunts by scent",
    help: "Khezu and Red Khezu have no eyes, so they smell you instead.",
    points: [
      "They notice you in range from any side, even from behind",
      "Smoke Bombs do nothing to them",
      "A Dung Bomb that bursts near one takes its nose away, even mid-fight: it finishes its move, then searches for you for 10 seconds. Hitting it gives you away",
      "Each Dung Bomb after that works half as long, down to 2.5 seconds",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.dung",
    section: "Monster stats",
    label: "Dung Bombs drive monsters off",
    help: "A Dung Bomb sends a large monster running, whether or not it has noticed you.",
    points: [
      "It loses track of you and leaves the area, even mid-fight",
      "Works on nearly every large monster that moves between areas",
      "Hitting it gets its attention again",
      "Nothing in arenas, or against Fatalis, Lao-Shan Lung, Shen Gaoren, Yama Tsukami, Akantor and Ukanlos",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.flute",
    section: "Monster stats",
    label: "The Flute calls monsters",
    help: "Playing the Flute draws every large monster in your area to you.",
    points: [
      "It notices you if it hadn't yet, and goes for you for 10 seconds, whoever hits it",
      "Pulls a monster off a friend or a Felyne Comrade in trouble",
      "The Flute still breaks 1 time in 5",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.roam",
    section: "Monster stats",
    label: "Monsters roam any map",
    help: "A large monster an event quest puts on a map it never appears on moves between that map's areas.",
    points: [
      "Without it, one stands in a single spot once its time in an area is up, or flies off and never lands",
      "Monsters on maps the game's own quests use them on behave as in the game",
      "Not Lao-Shan Lung, Shen Gaoren or Yama Tsukami",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.smallBodies",
    section: "Monster stats",
    label: "Small monster bodies stay longer",
    help: "A slain small monster can be carved for at least a minute.",
    points: [
      "Velociprey, Genprey, Ioprey, Giaprey, Hermitaur, Ceanataur and Remobra: a minute instead of 10 seconds",
      "Cephalos, Vespoids, Hornetaurs and Bullfango: a minute instead of 30 seconds",
      "Blangos and Congas: a minute instead of 45 seconds",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.wounds",
    section: "Monster stats",
    label: "Monster wounds",
    help: "Hitting one part of a large monster pays off: flinch it three times and it's wounded, its hide scored or its shell cracked on the side you hit it from. Hits there do more, and the next flinch bursts the wound for bonus damage. Neither ever flinches or trips the monster again, so fights don't turn into a stagger-lock.",
    points: [
      "A large monster's part that flinches three times is wounded: claw rakes score its hide, or its shell cracks, on the side the hit came from, and it bleeds a little",
      "While it's open, your hits on that part do 15% more",
      "Its next flinch there bursts the wound for as much again as that flinch took, and adds no flinch of its own",
      "One wound on a monster at a time; one left alone heals after a minute, longer on a part slow to flinch",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.blueCrabBlood",
    section: "Monster stats",
    label: "Blue crab blood",
    help: "Crabs bleed a deep blue when hit: Hermitaurs, Ceanataurs, their Daimyo and Shogun kin and Shen Gaoren. Everyone else bleeds as before.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.smallHits",
    section: "Monster stats",
    label: "Large monsters scatter small ones",
    help: "A large monster's attack lands on a small monster with its full weight, and sends it running.",
    points: [
      "Its hits on small monsters do their full damage, four times what they did",
      "A small monster it hits runs for another area, where its kind can",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.sleepGrace",
    section: "Monster stats",
    label: "Sleep holds through a few hits",
    help: "Putting a monster to sleep no longer goes to waste on a hit that was already coming. It sleeps through the stray ones, and once everyone stops, the next hit wakes it for triple damage as ever.",
    points: [
      "A monster you put to sleep sleeps through hits worth up to a tenth of its health, where one hit used to wake it",
      "Those hits do their normal damage, not triple",
      "Four seconds after the last hit, the next one wakes it and does triple damage",
      "Traps and tranquilizers still work on it, once it has been asleep for a second",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterAi.siegeMarch",
    section: "Monster stats",
    label: "Siege monsters march faster",
    help: "Lao-Shan Lung and Shen Gaoren walk through the Fortress twice as fast while no hunter is in their area.",
    points: [
      "Their pace is as before while a hunter is in their area, and in the Fortress's last area",
      "They can be there up to 10 minutes sooner, so leave them alone and the Fortress can fall before time runs out",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "mods.language",
    section: "Language",
    label: "In-game language",
    help: "The language baked into Whetstone's menus, windows and custom quests on the patched disc. Untranslated strings fall back to English. On an EU disc, Spanish, French, German and Italian also read the game's own monster names and Bestiary notes in that language.",
    type: {
      kind: "choice",
      choices: LOCALES.map((code) => ({
        value: code,
        label: LOCALE_INFO[code].nativeName,
        help:
          code === "en"
            ? "English text on every disc."
            : `${LOCALE_INFO[code].englishName} community translation (untranslated lines fall back to English).`,
      })),
    },
    default: DEFAULT_LOCALE,
  },
  {
    key: "mods.buttonIcons",
    section: "Buttons",
    label: "Button icons",
    help: "The buttons the game draws in its text and HUD, for playing with a controller in PPSSPP.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "psp", label: "PSP", help: "The game's own: ○ × △ □, L, R, START and SELECT." },
        {
          value: "xbox",
          label: "Xbox",
          help: "A B X Y in their colors, LB, RB, Menu and View.",
        },
        {
          value: "nintendo",
          label: "Nintendo",
          help: "A B X Y as a Switch has them (B below, A right), L, R, + and −.",
        },
        {
          value: "playstation",
          label: "PlayStation",
          help: "Colored × ○ □ △, L1, R1, Options and the touchpad.",
        },
        {
          value: "keyboard",
          label: "Keyboard",
          help: "Keys for PPSSPP's defaults: Z X A S, Q, W, Space and Enter.",
        },
      ],
    },
    default: "psp",
  },
  {
    key: "camera.aspect",
    section: "Camera",
    label: "Screen ratio",
    help: "Draws the game for a screen that isn't 16:9, for emulators and handhelds. Set the emulator to stretch the picture to fill the screen.",
    points: [
      "Narrower screens see more up and down, wider ones more to the sides",
      "The HUD and menus keep their shape; the title screens stretch",
      "On a phone held sideways, pick its screen's ratio; if the emulator keeps clear of the camera cut-out, one step narrower: 20:9 to 19.5:9, 19.5:9 to 18:9, 18:9 to 16:9",
    ],
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "16:9", label: "16:9", help: "The game's own, as on a PSP." },
        { value: "16:10", label: "16:10", help: "Steam Deck and many laptops." },
        { value: "3:2", label: "3:2", help: "Many handhelds and tablets." },
        { value: "4:3", label: "4:3", help: "Older screens, and many retro handhelds." },
        { value: "18:9", label: "18:9", help: "Phones from around 2018 (2160 × 1080)." },
        { value: "19.5:9", label: "19.5:9", help: "iPhones since the iPhone X (2532 × 1170)." },
        { value: "20:9", label: "20:9", help: "Most Android phones since 2020 (2400 × 1080)." },
        { value: "21:9", label: "21:9", help: "Ultrawide monitors (3440 × 1440)." },
        { value: "32:9", label: "32:9", help: "Super ultrawide monitors." },
      ],
    },
    default: "16:9",
  },
  {
    key: "camera.hudEdges",
    section: "Camera",
    label: "HUD at the edges",
    help: "On a screen narrower than 16:9, keeps the quest HUD at the top and bottom of the screen. Off, the whole HUD stays in a 16:9 area in the middle, as it does on wider screens.",
    points: [
      "The hunter's panel and the minimap go to the top, the item bar to the bottom",
      "Menus and messages stay in the middle",
    ],
    inGame: true,
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "camera.hudWidth",
    section: "Camera",
    label: "HUD width",
    help: "On a screen wider than 16:9, how far out the HUD and menus sit: at 0% they stay within 16:9's sides, at 100% they reach the screen's. In game, the START menu's HUD width row shows where it will sit while D-pad left and right move it.",
    points: [
      "The hunter's panel goes towards the left, the minimap and the item bar towards the right",
      "Each menu window goes towards the side it's on; ones across the middle stay there",
    ],
    inGame: true,
    type: { kind: "number", min: 0, max: 100, step: 10, chance: true },
    default: 0,
  },
  {
    key: "camera.fov",
    section: "Camera",
    label: "Field of view",
    help: "How wide the camera sees. The edges stretch a little the wider it gets.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "normal", label: "Normal", help: "The game's own: 50° high, 79° across." },
        { value: "wide", label: "Wide", help: "×1.15: 57.5° high, 88° across." },
        {
          value: "wider",
          label: "Wider",
          help: "×1.25: 62.5° high, 94° across.",
        },
        { value: "widest", label: "Widest", help: "×1.4: 70° high, 102° across." },
      ],
    },
    default: "normal",
  },
  {
    key: "camera.distance",
    section: "Camera",
    label: "Camera distance",
    help: "How far behind your hunter the camera sits. Further shows more, but passes through walls more often in caves.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "normal", label: "Normal", help: "The game's own distance." },
        { value: "far", label: "Far", help: "×1.15 as far back." },
        { value: "farther", label: "Farther", help: "×1.3 as far back." },
        { value: "farthest", label: "Farthest", help: "×1.5 as far back." },
      ],
    },
    default: "normal",
  },
  {
    key: "camera.tilt",
    section: "Camera",
    label: "Camera tilt",
    help: "How D-pad up and down tilt the camera: the game's five steps, or smoothly to any angle while you hold it.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "steps", label: "Steps", help: "The game's own five steps." },
        { value: "slow", label: "Slow", help: "Smooth, 30° a second." },
        { value: "smooth", label: "Smooth", help: "Smooth, 50° a second." },
        { value: "fast", label: "Fast", help: "Smooth, 80° a second." },
      ],
    },
    default: "steps",
  },
  {
    key: "camera.startTilt",
    section: "Camera",
    label: "Starting tilt",
    help: "Which of the five D-pad up and down steps the camera starts on in a quest, like FUComplete's vertical camera setting.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        {
          value: "overhead",
          label: "Overhead",
          help: "The highest step: close, looking well down.",
        },
        { value: "high", label: "High", help: "Close behind, looking down." },
        { value: "raised", label: "Raised", help: "A little above, looking slightly down." },
        { value: "level", label: "Level", help: "The game's own: about level with your hunter." },
        { value: "low", label: "Low", help: "The lowest step: looking up." },
      ],
    },
    default: "level",
  },
  {
    key: "camera.throughWalls",
    section: "Camera",
    label: "Through walls",
    help: "The camera stays as far back as anywhere else and goes through walls, rock, hills and cave ceilings, rather than moving in close to your hunter, rising over them or turning away from them. Rock between you turns see-through.",
    points: [
      "In a quest, the hunter silhouette shows your hunter through what hides them",
      "Off, the camera keeps out of walls as the game's own does",
    ],
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    // No `enabledBy`: Through walls can be switched on in game, and the disc's choice counts then.
    key: "camera.wallTransparency",
    section: "Camera",
    label: "Wall transparency",
    help: "With Through walls on, how see-through what stands between the camera and your hunter is: at 0% it's solid, at 100% it isn't drawn over anything behind it.",
    inGame: true,
    type: { kind: "number", min: 0, max: 100, step: 10, chance: true },
    default: 70,
  },
  {
    key: "camera.frames60",
    section: "Camera",
    label: "60 FPS",
    help: "Draws a frame between each two of the game's, so hunters, monsters and the camera move at 60 frames a second. The game itself still runs 30 times a second, so nothing gets faster and online play is as it was. For emulators only: a real PSP can't draw that many frames, and can show a frame half drawn when it tries.",
    points: [
      "The HUD, particles and other flat effects still move 30 times a second",
      "A cut of the camera has no frame in between",
      "In PPSSPP, leave Frameskipping, Auto frameskip and Skip buffer effects off: the frames in between need all three off",
    ],
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "camera.photoMode",
    section: "Camera",
    label: "Photo mode",
    help: "In a quest or in town, hold L and R and press START: the game freezes, the HUD goes and the camera is yours. START again to play on.",
    points: [
      "Stick moves it, △ × up and down, □ ○ nearer and further",
      "Anchor keeps it on you or a large monster: the stick then turns it round them",
      "A panel sets focal length, roll and time, frame by frame",
      "Filters, exposure, vignette, grain and letterbox bars",
      "A gear card lists what you wear, layered armor and dyes too",
      "SELECT hides the panel: the D-pad turns, L and R zoom",
    ],
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "camera.target",
    section: "Camera",
    label: "Target camera",
    help: "L turns the camera to face a large monster in your area, like the newer games' target camera.",
    points: [
      "Hold L and press D-pad left or right for the next monster",
      "Press L twice for the game's own L",
      "Target mark in the START menu picks the reticle: brackets, ticks, a dot, or a bracket at the monster's feet",
    ],
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "L is the game's own: behind your hunter." },
        {
          value: "tap",
          label: "Tap",
          help: "A tap of L turns the camera to the monster once; then it stays where it is. Holding L leaves the camera alone.",
        },
        {
          value: "follow",
          label: "Follow",
          help: "L keeps the monster in view until you press L twice, turn the camera with the D-pad, or the monster leaves or falls.",
        },
      ],
    },
    default: "tap",
  },
  {
    key: "hud.monsterHp",
    section: "HUD",
    label: "Monster health",
    help: "A health gauge for the large monster you hit last, centred along the bottom edge.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "No monster gauges." },
        {
          value: "painted",
          label: "On the map",
          help: "While it shows on the map: from a Paintball hit.",
        },
        {
          value: "always",
          label: "Always",
          help: "Every large monster in your area shows its gauge.",
        },
      ],
    },
    default: "off",
  },
  {
    key: "hud.damageNumbers",
    section: "HUD",
    label: "Damage numbers",
    help: 'Each hit pops the damage it dealt at the part it struck: white, or orange on a weak point. A critical hit slams in with a "!" and sparks ("!!" for 100 or more); a negative one sinks away in gray.',
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "No damage numbers." },
        { value: "total", label: "Total", help: "One number a hit: raw and element together." },
        {
          value: "split",
          label: "Split element",
          help: "The element's share as a second number in its color.",
        },
      ],
    },
    default: "off",
  },
  {
    key: "hud.statusNumbers",
    section: "HUD",
    label: "Status numbers",
    help: 'With damage numbers on, each hit also shows the poison, paralysis, sleep and KO it builds, as "+" amounts after its number in their colors. A monster immune to one shows none.',
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "hud.comradeNumbers",
    section: "HUD",
    label: "Comrade numbers",
    help: "With damage numbers on, your Felyne Comrade's hits pop their damage too, smaller and in green.",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "hud.attackHitboxes",
    section: "HUD",
    label: "Attack hitboxes",
    help: "Marks every monster attack that can hit you right now in red: a ring on the ground under it, fading behind it as it sweeps, and a bubble round one in the air, fireballs too, on a stem down to the ground. A few attacks aren't drawn.",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "hud.areaExits",
    section: "HUD",
    label: "Area exit glow",
    help: "In a quest, the ground glows where you pass into the next area, so you don't leave by accident.",
    inGame: true,
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hud.monsterShadows",
    section: "HUD",
    label: "Shadows",
    help: "In a quest, the shadows of monsters and hunters are their own shape and move as they do, wings, weapon and all, and lean away from the light. The original lays the same round one under every monster, and a small one under each of a hunter's feet.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "The game's round ones." },
        { value: "on", label: "On", help: "Their own shape, with a sharp edge." },
        {
          value: "soft",
          label: "Soft",
          help: "Their own shape, with softer edges. More work for the PSP: a crowded fight may slow down.",
        },
      ],
    },
    default: "on",
  },
  {
    key: "hud.silhouette",
    section: "HUD",
    label: "Hunter silhouette",
    help: "In a quest, your hunter shows faintly through whatever hides them, most often a monster, in the color chosen.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "Hidden is hidden, as in the original." },
        { value: "white", label: "White", help: "Neutral, and the faintest on snow." },
        { value: "blue", label: "Blue", help: "Cool; stands out on desert and lava." },
        { value: "green", label: "Green", help: "Stands out on snow and rock." },
        { value: "gold", label: "Gold", help: "Warm; stands out on dark monsters and caves." },
        { value: "red", label: "Red", help: "Stands out on green and blue." },
      ],
    },
    default: "white",
  },
  {
    key: "hud.sharpnessEdge",
    section: "HUD",
    label: "Sharpness edge",
    help: "The cutting edge of the quest's blade shows how much of the current sharpness color is left. It drains from the tip as you hit, and starts full again in the color below.",
    inGame: true,
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hud.lostStamina",
    section: "HUD",
    label: "Lost stamina",
    help: "In a quest, a dim track runs on past your stamina bar's end to the most it can be, notched at each Ration's worth, so you can tell when eating won't go to waste. The health bar shows the same back to its most this quest.",
    inGame: true,
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hud.buffTimers",
    section: "HUD",
    label: "Buff timers",
    help: "By your name in a quest, each buff's icon drains as its time runs out, and flashes in its last 10 seconds. They take turns in one spot; hold L to see them all at once.",
    points: ["Demondrug, Armorskin and others that don't run out stay lit"],
    inGame: true,
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hud.gatherIcon",
    section: "HUD",
    label: "Gathering icon",
    help: "In a quest, an icon over your head shows what you can gather, mine, catch or fish where you stand, and the button that does it.",
    enabledBy: "guild.perks",
    inGame: true,
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hud.hornSongs",
    section: "HUD",
    label: "Horn songs",
    help: "In a quest with a Hunting Horn, hold L to list the songs it can play, as in MHP3rd.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "No list." },
        {
          value: "notes",
          label: "Notes",
          help: "Each song's notes as the HUD's staff draws them, in their colors.",
        },
        {
          value: "numbers",
          label: "Numbers",
          help: "Each note as its number on the horn, in its color: 1 is its white or purple note.",
        },
      ],
    },
    default: "notes",
  },
  {
    key: "hud.size",
    section: "HUD",
    label: "HUD size",
    help: "How big the hunter's health, sharpness and name, and the item bar, are drawn in a quest. Each keeps its own place.",
    points: [
      "Monster health and the other gauges under your name shrink with it",
      "The minimap has its own size",
      "Menus, messages and damage numbers keep theirs",
    ],
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "100", label: "100%", help: "The game's own size." },
        { value: "75", label: "75%", help: "Three quarters as wide and as high." },
        {
          value: "50",
          label: "50%",
          help: "Half as wide and as high. Hard to read at the PSP's own resolution.",
        },
      ],
    },
    default: "100",
  },
  {
    key: "hud.minimapSize",
    section: "HUD",
    label: "Minimap size",
    help: "How big the quest's minimap is drawn. It stays in the top right corner.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "100", label: "100%", help: "The game's own size." },
        { value: "75", label: "75%", help: "Three quarters as wide and as high." },
        { value: "50", label: "50%", help: "Half as wide and as high." },
      ],
    },
    default: "100",
  },
  {
    key: "hud.show",
    section: "HUD",
    label: "HUD display",
    help: "When the quest HUD shows. Hidden parts slide off the screen, and holding L shows them all.",
    points: ["Each part can be set on its own in game"],
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "always", label: "Always", help: "As in the game." },
        {
          value: "auto",
          label: "Auto",
          help: "Each part as it's needed: health while it isn't full, the map as you enter an area.",
        },
        { value: "held", label: "Hold L", help: "Only while you hold L." },
      ],
    },
    default: "always",
  },
  {
    key: "hud.itemBarPlace",
    section: "HUD",
    label: "Item bar position",
    help: "Where the quest's item bar sits along the bottom of the screen.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "right", label: "Right", help: "The bottom right corner, as in the game." },
        { value: "middle", label: "Middle", help: "Clear of a phone's touch buttons." },
      ],
    },
    default: "right",
  },
  {
    key: "elites.enabled",
    section: "Dire monsters",
    label: "Dire monsters",
    help: "Now and then a large monster is a Dire one, with a very faint purple sheen. Dire Diablos, Khezu and Tigrex have scars of their own. Its quest has a faint purple band on the quest card.",
    points: [
      "+50% health, +30% damage, +10% speed, longer rages",
      "Shorter pauses between moves, quicker turns and recoveries",
      "An extra reward draw, +50% zenny and rarer rewards for hunting it",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "elites.chance",
    section: "Dire monsters",
    label: "Dire chance",
    help: "Each large monster's chance of being Dire in High and G Rank. Low Rank's is 1%, and none in the Village's 1★ or the Training School.",
    type: { kind: "number", min: 1, max: 100, step: 1, chance: true },
    default: 12,
    enabledBy: "elites.enabled",
  },
  {
    key: "pact.enabled",
    section: "Hunter's Pact",
    label: "Hunter's Pact",
    help: "At the start of each quest, base camp offers three random pacts: a penalty for a reward. Take any, or none. Starts once you clear your first urgent quest (Hunter Rank 2, or Village 2★).",
    points: [
      "Penalties like tougher monsters, a shorter time limit, one cart or no supplies",
      "Rewards you with more zenny, items or gear: harder penalties pay more and rarer rewards",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.keyLabel",
    section: "Key quests",
    label: "Mark key quests",
    help: "A yellow ★ on the Village Chief's quest cards marks the key quests that unlock the Urgent Quest.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.endless",
    section: "Endless hunts",
    label: "Endless hunts",
    help: "A quest for each rank on the Guild's boards where monsters keep coming until you end it: Wild Turf War (5★), Stampede!! (8★) and Apex Gathering (G★3). Each hunt adds to the rewards, paid at the end in one pile; the clock gets shorter and supplies run out.",
    points: [
      "A two-minute break after each kill, with supplies early on",
      "End Quest between hunts keeps it all; three faints, Time Over or leaving mid-fight keep a third",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.emergency",
    section: "Emergency quests",
    label: "Emergency quests",
    help: "A High or G Rank hunt may end with an offer of a second, for its rewards.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.liverOfLegend",
    section: "Key quests",
    label: "Easier Liver of Legend!",
    help: "The Village 2★ delivery of Piscine Livers stops being a chore.",
    points: [
      "It's no longer a key quest: the 2★ Urgent Quest needs the other three",
      "Cephalos come at you from any distance instead of swimming off to other sand, on every quest, unless a large monster is in the area",
      "Cephalos carve twice",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.alternativeGoals",
    section: "Key quests",
    label: "Alternative goals",
    help: "Some quests clear by either of two goals: Sinking Feeling (Village 1★) clears when you hunt its Tigrex as well as when you deliver the Popo Tongues.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.sharedUrgents",
    section: "Key quests",
    label: "Shared Urgent Quests",
    help: "A Guild Urgent Quest you clear in another hunter's party counts toward your own board and Hunter Rank too, once it's on your own board.",
    points: [
      "Only once your own Hunter Rank and key quests have reached it: no rank is skipped",
      "Your Hunter Rank rises with it, as it does for the hunter who posted it",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.earlyTigrex",
    section: "Key quests",
    label: "Early Tigrex",
    help: "Hunt Sinking Feeling's Tigrex (Village 1★) and, once Absolute Power (Village 5★) is posted, the Village Chief offers to count it as cleared.",
    points: [
      "Yes opens Village 6★; Absolute Power stays on the board to hunt whenever you like",
      "She asks once, whichever you answer",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.overrun",
    section: "Challenge quests",
    label: "Snappy Litter!",
    help: "A High Rank quest on the Guild's 6★ board: a pack of eight Velocidromes out at once, all of them to hunt.",
    points: ["The pack moves from area to area together"],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.huntStats",
    section: "Reward screen",
    label: "Hunt statistics",
    help: "SELECT on the reward screen opens a page of statistics, with a column for each hunter and Comrade: damage and its share, criticals, weak points, status, damage taken, carves, distance and more.",
    points: [
      "The START menu has it too: in a quest for the hunt so far, in the village and the Gathering Hall for the last one",
      "Online, it has everyone on the quest who plays with it",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "rewards.sendAll",
    section: "Reward screen",
    label: "Send All to Item Box",
    help: "The reward screen gets a Send All to Item Box row: every reward that fits, the comrade's too, in one go.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "rewards.skipEmptyComrade",
    section: "Reward screen",
    label: "Skip empty Comrade's items",
    help: "A Felyne Comrade who brought nothing back from a quest has no items screen.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "rewards.carveRescue",
    section: "Reward screen",
    label: "Out-of-reach carves",
    help: "Carves left on a large monster you never got close enough to carve, such as one that died past an area's edge, in lava or water or out of bounds, are added to the rewards when the quest is cleared.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "farm.harvestAll",
    section: "Pokke Farm",
    label: "Harvest all",
    help: "At the farm's Item Box, △ sends everything the farm holds (field, Mining Points, Insect Thickets, Mushroom Tree, Bee Hive) to the Item Box. An emptied field row is left bare, to sow with something else; with Farm upgrades on, the farm's restock after each quest resows it, with its Seed Shed, with its last seed from the Item Box, and puts on the fertilizer last used there with its Fertilizer Shed. With Farm upgrades off, △ resows each emptied row itself and fertilizes it as it last was.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "farm.upgrades",
    section: "Pokke Farm",
    label: "Farm upgrades",
    help: "The farm's Renovate list gets two upgrades bought with Pokke Points. The Seed Shed (1500 pts): The farm's restock after each quest resows each emptied field row with its last seed from the Item Box (a row you sow yourself keeps its crop). The Fertilizer Shed (2500 pts): each resown row gets the fertilizer last used there from the box; it can be bought once the Seed Shed is built. Needs Harvest all.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "pouch.bulkCombine",
    section: "Item pouch",
    label: "Bulk combine",
    help: "The item pouch's Combine and the Item Box's ask how many at \"Combine?\": left and right pick up to what the ingredients and the pouch or box allow, and × (○ on JP/FUC) on Yes combines them all at once.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "pouch.combineList",
    section: "Item pouch",
    label: "Combine by result",
    help: "The item pouch's Combine and the Item Box's open on a list of everything that can be made right now, with its materials, chance and amount, so one press picks both ingredients. △ goes to picking the ingredients yourself, as in the game, and back; the one used last opens next time. A combination not made yet has its chance, amount and description unknown, as in the Combo List.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "pouch.itemSets",
    section: "Item pouch",
    label: "Item sets",
    help: "The Item Box gets an Item Sets row: 16 pouch loadouts. Register the pouch as a set, name it, then load it in one press: the pouch goes to the box and the set's items come back out.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "pouch.putAll",
    section: "Item pouch",
    label: "Put all in Item Box",
    help: "At your house's Item Box, △ puts everything in your item pouch in the box. With an Item Set chosen (the one you last loaded or registered), it loads that set again instead: the rest goes in the box and the set's items are topped up. What doesn't fit stays in the pouch.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "pouch.supplyMark",
    section: "Item pouch",
    label: "Mark supply and Account Items",
    help: "In the item pouch, items the quest takes back when it ends (the supply box's First-Aid Meds, Rations, Mini Whetstones and so on) are marked by a yellow tab, and Account Items the Guild takes for Pokke Points (Mountain Herbs, Special Mushrooms and so on) by a cyan one.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "pouch.rareSound",
    section: "Item pouch",
    label: "Rare item sound",
    help: "Carving or picking up a rare monster material, like a plate, a ruby or a Monoblos Heart, plays the sound an egg does. Ruststones keep their own.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "house.look",
    section: "Hair & Clothes",
    label: "Change face, gender, voice and name",
    help: "The house's Hair & Clothes gets Change Face, Change Gender, Change Voice and Change Name rows, so the face, gender, voice and name picked at the start can be changed later. Armor only the other gender can wear goes back to the Item Box.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hunter.autoClimb",
    section: "Moving around",
    label: "Climb by running",
    help: "Running or dashing into a ledge, ivy or a vine with the weapon away climbs it, without pressing ○. Keep holding that way to go up ivy.",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "The game's own: ○ climbs." },
        { value: "dash", label: "Dash", help: "A dash climbs; a plain run doesn't." },
        { value: "run", label: "Always", help: "A run climbs too." },
      ],
    },
    default: "run",
    wasSwitch: "run",
  },
  {
    key: "hunter.gestures",
    section: "Moving around",
    label: "New gestures",
    help: "Gestures in the START menu has a second page, turned to with L and R or by going past the first's edge, with a new gesture: Shrug. Online, hunters whose disc has no Shrug see you stand still.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hunter.climbSpeed",
    section: "Moving around",
    label: "Faster climbing",
    help: "Climbing ivy and vines is 1.5 times as fast. Holding R, the game's quick climb, is twice as fast as it was, about three times the plain climb, and uses the same stamina for the height climbed.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hunter.shortcuts",
    section: "Moving around",
    label: "Shortcuts",
    help: "New ways between areas that touch but had none. In the Swamp, by day and night, a cave joins areas 8 and 9.",
    points: ["Monsters don't take them: a shortcut is yours alone"],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "pouch.easyGathering",
    section: "Item pouch",
    label: "Easier gathering",
    help: "○ mines and nets without putting the tool in hand, using the best one you carry (Mega, then Iron, Old, Fish), and casts at a fishing spot with your best bait (never a Frog); to use another, select it and press □ as before. Hold the button to keep gathering until the point runs out or your last tool breaks. Points that never run out keep giving while you hold it. Holding ○ on a carcass keeps carving until nothing is left.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "box.favorites",
    section: "Item Box",
    label: "Favorite equipment",
    help: "△ on a weapon or armor piece in the Item Box (Change Equipment, Arrange or Sell) marks it as a favorite: it gets a star, Sort puts favorites first and Sell won't sell them. SELECT in Change Equipment and Sell shows only weapons, armor or favorites. Pieces in an Equipment Set show an S. Both marks show in the smithy too.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "box.itemFilters",
    section: "Item Box",
    label: "Item filters",
    help: "SELECT in the Item Box's Take Out Item, Combine Items (while you pick the materials) and Sell Item opens a list: Sort, as before, or show only consumables, tools, ammo and coatings, plants, ores and spheres, fish and bugs, monster parts, jewels, coins and tickets, or everything else.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "box.quickEquip",
    section: "Item Box",
    label: "Quick equipment change",
    help: "Change Equipment puts a piece on without asking first (taking one off, or a weapon that takes your armor off, still asks), and your hunter's new look loads in a moment in town, after Equipment Sets and Hair & Clothes too.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "box.quickItems",
    section: "Item Box",
    label: "Quick item transfers",
    help: "Putting an item in the Item Box goes straight back to your pouch, without stopping on the \"Item deposited.\" page, so each item takes one press (a full box still stops to say so). A quest's Supply Box hands over the next item straight after the last, without a second's wait, as on FUComplete.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "box.wardrobe",
    section: "Item Box",
    label: "Wardrobe",
    help: "The Item Box gets a Wardrobe row: 32 looks of layered armor. Register the armor you wear and the weapon you hold as a look and name it, then wear it whenever you like: your hunter is drawn in the look while your real equipment stays on, with its defense, attack and skills. The look's weapon shows over a weapon of the same type. L changes one piece of a look for any you own, Blademaster and Gunner mixed, or its weapon, which you can take off to show your own. R dyes a look: ten colors for the body and the trim of each piece, and for the weapon's trim. Other hunters see your look when you join their Gathering Hall.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hunter.hideHelmet",
    section: "Hair & Clothes",
    label: "Hide helmet",
    help: "Your hunter shows their hair instead of their helmet. The helmet is still worn, with its defense and skills; only how it looks changes.",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "hunter.leftHanded",
    section: "Hair & Clothes",
    label: "Left-handed",
    help: "Your hunter is mirrored, in town and in a quest, holding their weapon in the other hand: its swings and their hits are on the other side. The controls are as before.",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "hunter.trueValues",
    section: "Smithy menus",
    label: "True raw and element",
    help: "Weapon raw, element and status show the values the damage uses, not the game's multiplied ones: a Great Sword's raw is a fifth of what the menus say (288 shows as 60), and an element or status is a tenth (240 shows as 24). In Status, the smithy, the Item Box and the shop, and the weapon tree.",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "house.onQuest",
    section: "House",
    label: "Enter house on a quest",
    help: "After taking a village quest, the hunter can still walk into their house (and the Felyne Kitchen) and back out to Pokke Village, to change equipment, grab items or eat without canceling the quest.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "house.stayInBed",
    section: "House",
    label: "Stay in bed",
    help: "After resting in your house's bed, your hunter stays lying with the house's music playing, until you press △, ○, × or □ to get up.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "poogie.follow",
    section: "Pokke Village",
    label: "Poogie follows",
    help: "Once you've met, Poogie follows you around Pokke Village and into the Gathering Hall, where you can pet it for its luck as at home. After it knocks you over, it stays away until your next hunt.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "house.bedCycle",
    section: "House",
    label: "Resting moves the village on",
    help: "Resting in your house's bed moves the village on as clearing a quest does: the Peddling Granny's stock, who is about in town and the farm's spots are restocked, so you needn't take a gathering quest and turn in its ticket.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "village.saveAnywhere",
    section: "Pokke Village",
    label: "Save anywhere",
    help: "Adds Save game to the village's START menu. It saves your game wherever you stand, with the game's own save window and its Exit game question after it, so you needn't walk to your house's bed.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "house.chefBubbles",
    section: "House",
    label: "Chef present bubbles",
    help: "A Felyne Kitchen chef with a present for you has a speech bubble over them, as people in the village do when they have something for you.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "house.chefDuel",
    section: "House",
    label: "Chef cook-off",
    help: "Adds a Cook-off row to the Felyne Kitchen's board, once the Village's 3★ urgent quest is cleared and two chefs are hired. One of your chefs takes on a rival chef, three whisks each: beat the rival's dish with a stronger ingredient, pair one with it for a real Attack or Defense meal (Order up!), or call out a bad recipe (Nya-bjection!). Your chef earns experience, more for a win, and up to one win in eight finds a rare part from a recent hunt that your Item Box is short of in the dish; each hunt counts for one win only. One cook-off until you sleep in your house's bed or finish a quest.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "house.renameComrades",
    section: "House",
    label: "Rename Felyne Comrades",
    help: "A Felyne Comrade whose Fondness is full can be renamed: press SELECT on it in the Comrade list. Clearing the name gives its own back.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "village.chest",
    section: "Pokke Village",
    label: "Item Box in Pokke Village",
    help: "Places a full Item Box in Pokke Village square opposite the Gathering Hall (between the Village Chief and Peddling Granny), so you can manage items and change equipment right after taking a quest without walking back to the house.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "village.night",
    section: "Pokke Village",
    label: "Pokke Village at night",
    help: "Gives Pokke Village a 1-in-3 chance to appear at night after saving in bed or finishing a quest, under a moonlit midnight sky with dark fog, cool moonlight, and warm glowing campfires. Pokke Farm, the Felyne Kitchen, the Gathering Hall and the Training School are in the same night.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "village.bird",
    section: "Pokke Village",
    label: "Vallode, the bird",
    help: "A small bird sits on a fence post in Pokke Village. It's Vallode, who makes Whetstone. It talks to anyone who stands beside it, in the game's own message window, as the village's NPCs do.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "village.downloadBonuses",
    section: "Pokke Village",
    label: "Download bonuses",
    help: "Everything the game once offered as Bonus downloads is unlocked, for every hunter, with nothing to download.",
    points: [
      "The Peddling Granny's special items: her stock 1, with white straps",
      "Felyne Samurai armor and a Dragon Element skill for Felyne Comrades",
      "Wandering Felyne Chefs, with coats no other chef has",
      "14 Guild Card titles and more outfits for Poogie",
      "Trenya's Boat can be built on the farm from the start, and 3,000 Pokke Points, once",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "village.peddlerStock",
    section: "Pokke Village",
    label: "Peddler sells everything",
    help: "The Peddling Granny sells the items of all five of her stocks at once, today's first. Yellow and black straps mean a sale: today's stock is half price. SELECT in her Buy lists shows one kind of item, such as plants or monster parts.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "village.peddlerStraps",
    section: "Pokke Village",
    label: "Peddler's strap colors",
    help: "The straps of the Peddling Granny's backpack are woven in a different pattern of colors for each of her five stocks. Their main color is white for stock 1, red for 2, blue for 3, yellow for 4 and black for 5, which stay apart with color blindness too. Yellow and black are her half-price days.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "guild.perks",
    section: "Guild perks",
    label: "Guild perks",
    help: "The Guild Hall Felyne keeps a tree of perks Guild Points buy for good, opened by hunting each monster, questing in each area and more.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hall.meals",
    section: "Guild Hall",
    label: "Hall meals",
    help: "Sitting down at the Gathering Hall's big table opens the Felyne Kitchen's meal menu: the kitchen's ingredients and price, by the chefs hired. The hunter drinks while the meal takes hold. One meal a quest, as in the kitchen. The menu (here and in the kitchen) shows each ingredient's type as an icon and previews the meal's stat effects once the first ingredient is picked, and the chefs' bubbles hint at the skills it might bring.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hall.equipment",
    section: "Guild Hall",
    label: "Change Equipment in the hall",
    help: "The Gathering Hall's Item Box gets the house's Change Equipment, so weapon and armor can be changed without going home.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hall.smithy",
    section: "Guild Hall",
    label: "Smithy in the hall",
    help: "The crate at the front of the Gathering Hall, by the big table, opens the smithy's menu (Weaponcraft, Armorcraft, Decorations) so you can craft and improve without going to the village. Its button prompt reads as the Item Box's. The hall's Item Box is as it was.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "hall.requests",
    section: "Guild Hall",
    label: "Request Board",
    help: "The Gathering Hall's quest board posts five optional village and Guild requests — under-hunted large monsters, small monster culls, map fieldwork and surplus Item Box deliveries — paying Zenny and crates of ores, bugs and hunt supplies. Progress tracks passively on any cleared quest and can be read from the START menu; completed slips hold their slot until claimed at the Gathering Hall board, then refill on the next round.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "smithy.weaponTree",
    section: "Smithy menus",
    label: "Weapon tree",
    help: "The smithy's Create Weapon opens a weapon tree, like the Blacksmith site's, with the weapons the game has revealed to you: each under the one it improves from, its stats, sharpness and materials, and which you own or can make now. Press × (○ on JP/FUC) to create or improve a weapon from it, △ to change how it's made when there's more than one way, and □ to see the weapon itself, then SELECT for its full info and the materials by name. Ancient and Rusted shards are at the end of their class. Improve Weapon is still the game's box of your weapons, where bowguns get their parts.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "smithy.merchantGear",
    section: "Smithy menus",
    label: "Merchant sells more gear",
    help: "The weapon merchant also sells Low and High Rank gear from monsters well behind you, for four times its list price. More arrives as you clear urgent quests. Nothing from the toughest monsters, tickets or coins, and no G Rank.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "smithy.wishlist",
    section: "Smithy menus",
    label: "Wishlist",
    help: "Add up to 32 weapons, armor pieces and decorations with START at the smithy, sort and filter wishlisted gear in its lists, make a piece straight from the list, and check per-item or combined materials from the smithy or the START menu. On a hunt, picking up a needed material shows a brief toast and the Quest Reward screen marks needed drops with a gold star.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "smithy.newGear",
    section: "Smithy menus",
    label: "New gear",
    help: "A yellow NEW on what the smithy lists that you haven't looked at yet: Armorcraft, Create Armor, each armor part and piece, and with Weapon tree on, Weaponcraft and each new weapon and its class in the tree. Armorcraft's parts end with New Armor, a list of only the new pieces; in the weapon tree SELECT shows only the new weapons. The game lists gear once you've found its key materials, so new materials bring new gear.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "smithy.decorationNames",
    section: "Smithy menus",
    label: "Decoration names",
    help: "SELECT in the smithy's decoration lists (Create, Attach and Remove Decoration) shows each decoration by the skill it gives, such as Attack +1, rather than its name, and SELECT again goes back to the names, as in P3rd. The choice is kept in your save.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "smithy.weaponNames",
    section: "Smithy menus",
    label: "Weapon names",
    help: "A weapon you've taken on ten hunts of large monsters, of its rank or higher, can be named at the smithy: press △ on it in Improve Weapon's box. Its info card then shows the name. It can also take boons: a material it's made from and zenny for a little more attack, affinity or element. The name and boons stay when you improve the weapon.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "smithy.improvePips",
    section: "Smithy menus",
    label: "Mark weapons you can improve",
    help: "Shows a small orange dot in the smithy's Improve on each weapon you have the materials and zenny to improve. SELECT's Sort there can show only those, or only the weapons you can temper.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.play",
    section: "Online",
    label: "Online",
    help: "An Online row in the START menu's Whetstone window: on, the other Whetstone players online run around Pokke Village. The Online Gathering Hall opens too, and marks each hall with hunters in it. Village hunters and the full hall roster work on Whetstone's ad hoc server, adhoc.vallode.com; the Online Gathering Hall also works offline on a local network (a LAN IP or localhost, such as PPSSPP's built-in ad hoc server, with packet relay No for everyone). Public servers are refused, so you only meet Whetstone players. Unless ppsspp.ini has networking on with a local server, the game sets PPSSPP up for adhoc.vallode.com the first time you reach the village: save, close the game and start it again. Once the game has its own Game Settings in PPSSPP, change the server and packet relay there. Every disc, EU, US, JP or FUC, plays with every other.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.autoConnect",
    section: "Online",
    label: "Auto-connect",
    help: "Online turns on by itself each time you load your hunter. Turn Online off in the START menu and it stays off until you close the game. Switch it in game: START, Whetstone, Online. PPSSPP can't fast-forward while you're online.",
    enabledBy: "online.play",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "online.villageHunters",
    section: "Online",
    label: "Village hunters",
    help: "How the other hunters online look in Pokke Village, on your screen only. Switch it in game: START, Whetstone, Online.",
    enabledBy: "online.play",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        {
          value: "ghosts",
          label: "Ghosts",
          help: "See-through, so you can tell them from the villagers.",
        },
        { value: "normal", label: "Normal", help: "Solid, as your own hunter is." },
      ],
    },
    default: "ghosts",
  },
  {
    key: "hunter.wideArea",
    section: "Online",
    label: "Wide Area shares more items",
    help: "The Wide Area skill shares more of what you use with the hunters in your area, not only Potions, Herbs, Antidotes and the Power and Armor Seeds.",
    points: [
      "Mega Potion, First-Aid Med and Herbal Medicine: half the health at +1, all of it at +2",
      "Cool Drink, Hot Drink and Immunizer: half the time at +1, all of it at +2",
      "Antidote Herb and Herbal Medicine cure the others' poison too",
      "Demondrug, Armorskin and their Mega ones at +2 only",
      "Each hunter gets a share only if their own disc has this",
    ],
    enabledBy: "online.play",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.marks",
    section: "Online",
    label: "Hunter marks",
    help: "In the Online Gathering Hall, a hunter whose Discord account has earned a mark, such as Early Tester, shows it on their name tag in place of the weapon icon, and on their name plate on the left in a quest while Signal bars is off; online in Pokke Village, your own tag shows it in place of the weapon icon too, and the others' left of the name. Marks come from Whetstone's server and need a hunter linked to Discord; /mark in Discord picks which one shows, or none. Only with Online on.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.signal",
    section: "Online",
    label: "Signal bars",
    help: "In an online quest, three bars in place of the weapon icon on each hunter's name plate show their connection to Whetstone's server: three green under 100 ms there and back, two green under 180, one yellow under 300, one red past that, and none lit when nothing came back for 5 seconds. Your own come from your game timing its round trip each second; the others' from theirs, so a hunter on an older Whetstone keeps the weapon icon. While they're on, name plates show no hunter marks. Switch it in game: START, Whetstone, Online. Off only hides them on your screen: the others still see yours. Only with Online on.",
    inGame: true,
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.away",
    section: "Online",
    label: "Away hunters",
    help: "In Pokke Village and the Online Gathering Hall, a hunter whose player has pressed nothing for 3 minutes shows a dimmed name with small z's after it, until they press something. A hunter on an older Whetstone never shows as away. Only with Online on.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.languages",
    section: "Online",
    label: "Languages",
    help: "Tick the languages you speak, in game: START, Whetstone, Online, or □ on the Online Gathering Hall's list of halls. Hunters who have ticked any show them as short codes, such as EN or ES, over their name in Pokke Village and the hall, and the list of halls shows those spoken in each: two after its dots, and up to seven beside the one under the cursor. The ones you speak too are first, in yellow. Nothing shows for you until you tick one, and Language tags, in the same menu, hides the codes over names on your screen. A hunter on an older Whetstone shows none. Only with Online on.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.hallMoves",
    section: "Online",
    label: "Hall hunters on time",
    help: "In the Online Gathering Hall, other hunters are seen starting, walking and stopping about when they do, not two thirds of a second later. A hunter on an older Whetstone still shows late. Only with Online on.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.huntRejoin",
    section: "Online",
    label: "Back into a hunt",
    help: "An online quest goes on when a hunter loses connection, and they get back into it by themselves once they're reachable again: the monsters, the clock and the pacts are put together from both sides, and nobody is asked. Their place in the Online Gathering Hall is kept for 5 minutes. Everyone in the party needs a Whetstone that has it. Only with Online on.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "quests.downloads",
    section: "Challenge quests",
    label: "Download quests",
    help: "The quests the game once offered as downloads are on the disc: 38 Event Quests on the Gathering Hall's Event Quest board and 14 Challenge Quests at the Training School. FUComplete discs have them already.",
    points: [
      "The Japan-only ones too, with English text",
      "Ones your save downloaded are still listed",
    ],
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.eventQuests",
    section: "Online",
    label: "Event quests from the server",
    help: "The Event Quest board in the Gathering Hall also lists the quests Whetstone's server hands out, such as weekly challenges. They come while you're in the Online Gathering Hall and stay until the game is turned off; they're never written to the save. They take the board's empty slots first, then the last ones; on FUComplete they come after its own 38.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.hallEntry",
    section: "Online",
    label: "Faster hall entry",
    help: "The list of Online Gathering Halls opens almost at once, and entering one takes under a second on a good connection, where the game takes about ten: it joins the hall straight from the list, loads it meanwhile, and lets you in before it has met the others, who appear a moment later. Only you need it.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "online.questBoard",
    section: "Online",
    label: "Faster Quest Board",
    help: "In an Online Gathering Hall, the Quest Board says Processing... for less time as you open it, which no longer always takes 3 seconds, and once you pick a posted quest, most of all an Event Quest: its file comes from the hunter who posted it many parts at a time, not one by one. Only you need it, not the hunter who posted the quest.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterList.bestiary",
    section: "Monster List",
    label: "Bestiary",
    help: "The Monster List (START, Reference) becomes a Bestiary: a monster book with each monster's description, hunts and weaknesses, a cutaway of its body colored by how well each kind of damage goes in, its hitzone table and its status tolerances. Opens in quests and in the village.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "monsterList.items",
    section: "Monster List",
    label: "Item List",
    help: "Reference (START) has a fourth row, Item List: a book of every item, with where it comes from and how likely each way is (monster drops, quest rewards, gathering points, shops, gifts, trades and combinations), what it makes, and how many you have. Opens in quests and in the village.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "boot.skip",
    section: "Boot",
    label: "Faster start",
    help: "Skip the language choice, logos and intro movie from power-on.",
    type: {
      kind: "choice",
      choices: [
        {
          value: "normal",
          label: "Normal",
          help: "The game's own: language, notice, logos and the intro movie.",
        },
        {
          value: "title",
          label: "Title screen",
          help: "Straight to Press START.",
        },
        {
          value: "village",
          label: "Village",
          help: "Straight into the village with your last save. Hold START from power-on to pick another.",
        },
      ],
    },
    default: "title",
  },
  {
    key: "boot.lastPlayed",
    section: "Boot",
    label: "Last played",
    help: "The character select screen marks the character you last saved with.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "boot.loadPacing",
    section: "Boot",
    label: "Load pacing",
    help: "Quest departures, area changes and trips between the village, the house, the farm and the Gathering Hall wait fewer frames between the files they read.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "boot.fastLoads",
    section: "Boot",
    label: "Faster loading",
    help: "Quests, areas and the village load sooner: the game's files are stored without the cipher the game spends time undoing as each one loads, as FUComplete does. A data install on the memory stick isn't used.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "mods.swapConfirm",
    section: "Buttons",
    label: "Swap × and ○",
    help: "Trades confirm and back between × and ○ in menus, prompts and talking to people. Fighting, gathering and carving keep their buttons. The button icons in its text and HUD follow. It starts at boot with the build's choice, then follows the save's.",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "mods.fastRepeat",
    section: "Buttons",
    label: "Faster held D-pad",
    help: "Holding a direction in a menu starts moving after a quarter of a second, not nearly half, and then moves 15 times a second, not 10: long lists and shop quantities scroll faster.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "mods.instantText",
    section: "Buttons",
    label: "Instant NPC text",
    help: "What people in the village and the Gathering Hall say shows a whole page at once, not a letter at a time, so one press turns each page.",
    type: { kind: "boolean" },
    default: true,
  },
  {
    key: "mods.lightSensitivity",
    section: "Accessibility",
    label: "Light sensitivity mode",
    help: "Hides full-screen whiteout flashes such as Flash Bombs and Gypceros's head-crest flash, while leaving their gameplay effects unchanged.",
    inGame: true,
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "mods.colourBlind",
    section: "Accessibility",
    label: "Color-blind mode",
    help: "Sharpness, item and equipment icons, damage numbers, rarities and reward categories in colors that are easier to tell apart, and in a quest a letter beside the blade for its sharpness (R, O, Y, G, B, W or P).",
    inGame: true,
    type: {
      kind: "choice",
      choices: [
        { value: "off", label: "Off", help: "The game's own colors." },
        {
          value: "redGreen",
          label: "Red-green",
          help: "For trouble telling red from green (protanopia and deuteranopia), the most common kind.",
        },
        {
          value: "blueYellow",
          label: "Blue-yellow",
          help: "For trouble telling blue from green and yellow from pink (tritanopia).",
        },
      ],
    },
    default: "off",
  },
] as const satisfies readonly OptionDef[];

/** Every option's value, by its key. */
export type WhetstoneSettings = SettingsOf<typeof OPTIONS>;

export type WhetstoneKey = keyof WhetstoneSettings;

export const WHETSTONE_OPTIONS: readonly OptionDef<WhetstoneKey>[] = OPTIONS;

/**
 * Mods Whetstone's own discs don't offer as options: gathering nodes on the
 * map and paint that stays are Guild perks there (`guild.perks`), and
 * Poogie's luck is always in. randomfu still offers them, from these
 * (`applyMods` reads them as `ExtraModSettings`).
 */
export interface ExtraModSettings {
  "mods.nodeMap": boolean;
  "paint.stays": boolean;
  "poogie.enabled": boolean;
}

export const EXTRA_MOD_OPTIONS: readonly OptionDef<keyof ExtraModSettings>[] = [
  {
    key: "mods.nodeMap",
    section: "Area map",
    label: "Gathering nodes on the area map",
    help: "The map screen marks every gathering (green), mining (orange) and bug catching (yellow) point on the map. In Color-blind mode they have their own colors, which follow the choice made here: switching the mode in game doesn't change them.",
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "paint.stays",
    section: "Area map",
    label: "Paint never wears off",
    help: "A monster hit by a Paintball stays on the area map for the rest of the quest, instead of for ten minutes. Each painted monster keeps its own mark.",
    type: { kind: "boolean" },
    default: false,
  },
  {
    key: "poogie.enabled",
    section: "Poogie",
    label: "Poogie's luck",
    help: "Pet Poogie before a hunt and luck might be in your favor!",
    type: { kind: "boolean" },
    default: true,
  },
];

/**
 * Options that were Whetstone's, dropped from older settings (randomfu's
 * too): `monsterList.slainCaptured`, whose counts the Bestiary
 * (`monsterList.bestiary`) shows, `quest.endWait`, as every disc lets the
 * player end a quest (`patches/quest-end.ts`), `monsterAi.combos`,
 * Tigrex's combos, taken out after play, `box.quickPutIn`, now part of
 * Quick item transfers (`box.quickItems`), and `hunter.sprint`, now a
 * Guild perk (`guild.perks`).
 */
export const RETIRED_OPTIONS: readonly string[] = [
  "monsterList.slainCaptured",
  "quest.endWait",
  "monsterAi.combos",
  "box.quickPutIn",
  "hunter.sprint",
];

/**
 * Keys older Whetstone settings strings and files carry, dropped: those of
 * `EXTRA_MOD_OPTIONS`, and `RETIRED_OPTIONS`.
 */
const RETIRED: ReadonlySet<string> = new Set([
  ...EXTRA_MOD_OPTIONS.map((o) => o.key),
  ...RETIRED_OPTIONS,
]);

const BY_KEY: ReadonlyMap<string, OptionDef> = new Map(WHETSTONE_OPTIONS.map((o) => [o.key, o]));

export function defaultWhetstoneSettings(): WhetstoneSettings {
  return optionDefaults(WHETSTONE_OPTIONS) as unknown as WhetstoneSettings;
}

/** `base` with every key in `changes` applied and checked. */
export function applyWhetstoneSettings(
  base: WhetstoneSettings,
  changes: Record<string, unknown>,
): WhetstoneSettings {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(changes)) {
    if (RETIRED.has(key)) continue;
    out[key] = coerceOption(BY_KEY.get(key), key, value);
  }
  return out as unknown as WhetstoneSettings;
}

/** True if the option is in effect (`optionActive`). */
export function isWhetstoneActive(settings: WhetstoneSettings, option: OptionDef): boolean {
  return optionActive(BY_KEY, settings as unknown as Record<string, unknown>, option);
}

export function encodeWhetstoneSettings(settings: WhetstoneSettings): string {
  const payload: Record<string, unknown> = { v: WHETSTONE_VERSION };
  for (const option of WHETSTONE_OPTIONS) {
    if (settings[option.key] !== option.default) payload[option.key] = settings[option.key];
  }
  return encodePayload("WS", payload);
}

/**
 * Decodes a settings string. `version` is the Whetstone version it was made
 * with: a date, or a number for strings made before the dates
 * (`formatWhetstoneVersion`).
 */
export function decodeWhetstoneSettings(value: string): {
  settings: WhetstoneSettings;
  version: string | number;
} {
  const { v, ...options } = decodePayload("WS", value);
  if (typeof v !== "number" && typeof v !== "string") {
    throw new SettingsError("That settings string is damaged");
  }
  return { settings: applyWhetstoneSettings(defaultWhetstoneSettings(), options), version: v };
}

/** Settings from a JSON file's contents: any subset of options. */
export function whetstoneSettingsFromJson(text: string): WhetstoneSettings {
  return applyWhetstoneSettings(defaultWhetstoneSettings(), parseSettingsJson(text));
}

/** The settings as a JSON file: every option, so it documents itself. */
export function whetstoneSettingsToJson(settings: WhetstoneSettings): string {
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/** One line per option in effect, for the log and the console. */
export function describeWhetstoneSettings(settings: WhetstoneSettings): string[] {
  return WHETSTONE_OPTIONS.filter((o) => isWhetstoneActive(settings, o)).map(
    (o) => `${o.section} / ${o.label}: ${formatOption(o, settings[o.key])}`,
  );
}
