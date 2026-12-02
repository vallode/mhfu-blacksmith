/**
 * The bot's slash commands, as Discord's API takes them. The Worker answers
 * them (bot.ts) and scripts/register-commands.ts sends this list to Discord.
 * Descriptions are what Discord shows under each command.
 */
import { CommandType, OptionType } from "./discord.js";
import { MESSAGE_LOOKUP } from "./message-lookup.js";
import { MANAGE_ROLES, ROLE_OPTIONS, ROLES_COMMAND } from "./roles.js";

const nameOption = (description: string) => ({
  type: OptionType.String,
  name: "name",
  description,
  required: true,
  autocomplete: true,
});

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
    name: ROLES_COMMAND,
    description: "Post a message with buttons that give people a role, or take it back",
    // Only shown to members with Manage Roles, and only in servers.
    default_member_permissions: String(MANAGE_ROLES),
    contexts: [0],
    integration_types: [0],
    options: [
      ...ROLE_OPTIONS.map((name, i) => ({
        type: OptionType.Role,
        name,
        description: i === 0 ? "A role to give out" : "Another role to give out",
        required: i === 0,
      })),
      {
        type: OptionType.String,
        name: "message",
        description: "What the message says above the buttons",
        max_length: 1000,
      },
    ],
  },
  {
    // Right-click a message > Apps: what it names, looked up (message-lookup.ts).
    type: CommandType.Message,
    name: MESSAGE_LOOKUP,
    description: "",
  },
] as const;
