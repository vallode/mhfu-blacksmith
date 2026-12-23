/**
 * The text `blob/ppsspp-setup.c` writes and shows when Online needs PPSSPP's
 * settings changed (`docs/online-play.md`, "The disc's own setup"), as one
 * table for the town bank: each string and its zero, in the order of the C's
 * enum.
 */
import { WHETSTONE_DISC_ID } from "./disc-id.js";

const SYSTEM = "ms0:/PSP/SYSTEM";
/** Whetstone's server, as PPSSPP's settings name it. */
const SERVER = "adhoc.vallode.com";

/** The window: up to 49 columns, and 8 lines over the buttons'. */
const asking = `~C05Set up PPSSPP for online play?~C00

This turns on networking and packet relay, and
picks Whetstone's server.

Whetstone then has PPSSPP settings of its own:
change them in its Game Settings from now on.

`;
const written = `~C06PPSSPP is set up.~C00

Save your game, close it, and start it again
from PPSSPP's game list.

Then turn Online on here.


`;
const notWritten = `~C11The settings couldn't be written.~C00

Close the game, then in PPSSPP's Networking
settings turn networking on, set the ad hoc
server to ${SERVER}, and set packet
relay to Yes.


`;
/** The Online row's help: 6 lines of 26 columns. */
const help = `PPSSPP is set up. Save,
close the game and start
it again from PPSSPP's
game list.`;

export const PPSSPP_SETUP_TEXT = [
  `${SYSTEM}/ppsspp.ini`,
  `${SYSTEM}/controls.ini`,
  `${SYSTEM}/${WHETSTONE_DISC_ID}_ppsspp.ini`,
  `${SYSTEM}/${WHETSTONE_DISC_ID}_ppsspp.new`,
  `[Network]\nEnableWlan = True\nproAdhocServer = ${SERVER}\nAdhocServerRelayMode = 1\n\n`,
  // What ppsspp.ini has when nothing's missing: lines' starts, then the server's name alone.
  "EnableWlan = True",
  `proAdhocServer = ${SERVER}`,
  "AdhocServerRelayMode = 1",
  "AdhocServerRelayMode = 0",
  "RelayAdhocServerList",
  SERVER,
  "[PostShaderSetting]",
  "[PostShaderList]",
  "[ControlMapping]",
  asking,
  written,
  notWritten,
  // The buttons' line: × confirming, then ○.
  "~B01 Set it up   ~B00 Not now",
  "~B00 Set it up   ~B01 Not now",
  "~B01 Close",
  "~B00 Close",
  help,
];

export const ppssppSetupTable = () =>
  Buffer.from(PPSSPP_SETUP_TEXT.map((s) => `${s}\0`).join(""), "latin1");
