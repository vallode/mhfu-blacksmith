import type { Bot } from "../types.js";
import { carter } from "./carter.js";
import { fighter } from "./fighter.js";
import { menus } from "./menus.js";
import { pactTaker } from "./pactTaker.js";
import { tourist } from "./tourist.js";

/** Every bot, by the name the command line and the reports use. */
export const BOTS: Bot[] = [fighter, tourist, pactTaker, menus, carter];
