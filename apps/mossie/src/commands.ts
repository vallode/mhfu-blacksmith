/**
 * The bot's slash commands, as Discord's API takes them. The Worker answers
 * them (bot.ts) and scripts/register-commands.ts sends this list to Discord.
 * Descriptions are what Discord shows under each command.
 */
import { ONLINE_COMMAND } from "./adhoc-status.js";
import { BUG_COMMAND } from "./bug-report.js";
import { CommandType, OptionType } from "./discord.js";
import {
  LEADERBOARD_COMMAND,
  LEADERBOARD_OPTIONS,
  STATS_COMMAND,
  STATS_OPTIONS,
} from "./leaderboard.js";
import { LINK_COMMAND, UNLINK_COMMAND } from "./link.js";
import { LIVE_ROLES_COMMAND } from "./live-roles.js";
import { MARK_COMMAND, MARK_OPTIONS } from "./marks.js";
import { MESSAGE_LOOKUP } from "./message-lookup.js";
import { PING_COMMAND } from "./ping.js";
import { CLOSE_COMMANDS } from "./close-thread.js";
import { SHORTCUT_COMMANDS } from "./shortcuts.js";
import { COLOR_COMMAND, COLOR_ROLES, PLAYTEST_COMMAND } from "./roles.js";

const nameOption = (description: string) => ({
  type: OptionType.String,
  name: "name",
  description,
  required: true,
  autocomplete: true,
});

/** Not shown in DMs, nor to people who added the bot to their own account. */
const IN_SERVERS = { contexts: [0], integration_types: [0] } as const;

export const COMMANDS = [
  {
    name: "monster",
    description:
      "A monster's weaknesses, breakable parts and crowns, with its page on the Blacksmith",
    options: [nameOption("Monster name or nickname")],
  },
  {
    name: "item",
    description: "An item's rarity and price, with its page on the Blacksmith",
    options: [nameOption("Item name (English or Japanese)")],
  },
  {
    name: "weapon",
    description: "A weapon's attack, element and slots, with its page on the Blacksmith",
    options: [nameOption("Weapon name")],
  },
  {
    name: "quest",
    description: "A quest's goal, monsters, rewards and unlock, with its page on the Blacksmith",
    options: [nameOption("Quest name, or a monster hunted in it")],
  },
  {
    name: "settings",
    description: "What a RandomFU settings string turns on: its seed and options",
    options: [
      {
        type: OptionType.String,
        name: "string",
        description: "The settings string (starts with RF)",
        required: true,
      },
    ],
  },
  {
    name: "sets",
    description: "Describe the armor set you want, and get a set builder search for it",
    options: [
      {
        type: OptionType.String,
        name: "request",
        description: "e.g. G rank gunner set with Evade +2 and Auto-Reload, no Fatalis gear",
        required: true,
        max_length: 500,
      },
    ],
  },
  {
    name: ONLINE_COMMAND,
    description: "Who's on Whetstone's online server right now",
  },
  {
    name: PLAYTEST_COMMAND,
    description: "Join the playtest queue, or leave it",
    ...IN_SERVERS,
  },
  {
    name: COLOR_COMMAND,
    description: "Give your name a color, or take it off by picking the one you have",
    ...IN_SERVERS,
    options: [
      {
        type: OptionType.String,
        name: "color",
        description: "Your name's color",
        required: true,
        choices: [...COLOR_ROLES.keys()].map((color) => ({ name: color, value: color })),
      },
    ],
  },
  {
    name: LINK_COMMAND,
    description:
      "Link your Whetstone hunter to your Discord account, with buttons to press in game",
  },
  {
    name: UNLINK_COMMAND,
    description: "Unlink one of your Whetstone hunters from your Discord account",
  },
  {
    name: PING_COMMAND,
    description:
      "Your round trip to Whetstone's online server, measured on your linked hunter's PPSSPP",
  },
  {
    name: LIVE_ROLES_COMMAND,
    description: "Turn off (or back on) the Online: In-game role shown while you play",
    options: [
      {
        type: OptionType.String,
        name: "show",
        description: "Turn it on or off; leave out to see whether it is on",
        choices: [
          { name: "on", value: "on" },
          { name: "off", value: "off" },
        ],
      },
    ],
  },
  {
    name: MARK_COMMAND,
    description: "Your marks, and which one your hunters show in the Online Gathering Hall",
    options: MARK_OPTIONS,
  },
  {
    name: LEADERBOARD_COMMAND,
    description: "Whetstone's linked hunters ranked by time online, hunts and more",
    options: LEADERBOARD_OPTIONS,
  },
  {
    name: STATS_COMMAND,
    description: "Your linked hunters' numbers online, or someone else's unless they hid theirs",
    options: STATS_OPTIONS,
  },
  {
    name: BUG_COMMAND,
    description: "Report a Whetstone bug",
    ...IN_SERVERS,
  },
  {
    // Right-click a message > Apps: what it names, looked up (message-lookup.ts).
    type: CommandType.Message,
    name: MESSAGE_LOOKUP,
    description: "",
  },
  // /shortcut and Save as shortcut, for moderators (shortcuts.ts).
  ...SHORTCUT_COMMANDS,
  // /close, for moderators in bug report and suggestion threads (close-thread.ts).
  ...CLOSE_COMMANDS,
] as const;
