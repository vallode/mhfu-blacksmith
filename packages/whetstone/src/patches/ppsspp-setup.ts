/**
 * The text `blob/ppsspp-setup.c` writes and shows to set PPSSPP up for
 * Online (`docs/online-play.md`, "The disc's own setup"), as one
 * table for the town bank: each string and its zero, in the order of the C's
 * enum.
 */
import { WHETSTONE_DISC_ID } from "./disc-id.js";

const SYSTEM = "ms0:/PSP/SYSTEM";
/** Whetstone's server, as PPSSPP's settings name it. */
const SERVER = "adhoc.vallode.com";

/** The window: up to 49 columns, and 8 lines over the buttons'. */
const written = `~C06PPSSPP is set up for online play.~C00

Save, close the game and start it again from the
list in PPSSPP 1.20 or later. Then go online.

Whetstone now has PPSSPP settings of its own:
change them in its Game Settings.

`;
const notWritten = `~C11The settings couldn't be written.~C00

Close the game, then in PPSSPP's Networking
settings turn networking on, set the ad hoc
server to ${SERVER}, and set packet
relay to Yes. That needs PPSSPP 1.20 or later.


`;
/** The Online row's help: 6 lines of 26 columns. */
const help = `PPSSPP is set up. Save,
close the game and start
it again from the list in
PPSSPP 1.20 or later.`;

export const PPSSPP_SETUP_TEXT = [
  `${SYSTEM}/ppsspp.ini`,
  `${SYSTEM}/controls.ini`,
  `${SYSTEM}/${WHETSTONE_DISC_ID}_ppsspp.ini`,
  `${SYSTEM}/${WHETSTONE_DISC_ID}_ppsspp.new`,
  `[Network]\nEnableWlan = True\nproAdhocServer = ${SERVER}\nAdhocServerRelayMode = 1\n`,
  // Empty, but there: PPSSPP 1.20 and later reset the on-screen buttons without theirs, and
  // would read the others from [Graphics] and [General], which may have an older PPSSPP's.
  "\n[TouchControls.Landscape]\n[TouchControls.Portrait]\n[DisplayLayout.Landscape]\n" +
    "[DisplayLayout.Portrait]\n[GestureControls.Left]\n[GestureControls.Right]\n\n",
  // What ppsspp.ini has when nothing's missing: lines' starts, then the server's name alone.
  "EnableWlan = True",
  `proAdhocServer = ${SERVER}`,
  "AdhocServerRelayMode = 1",
  "AdhocServerRelayMode = 0",
  "RelayAdhocServerList",
  SERVER,
  // Its line whatever it says: one that PPSSPP before 1.20 saved has none.
  "AdhocServerRelayMode = ",
  "[PostShaderSetting]",
  "[PostShaderList]",
  // The rest with settings of a game's own, copied where that line is missing.
  "[General]",
  "[CPU]",
  "[Graphics]",
  "[Sound]",
  "[Control]",
  "[VR]",
  "[Achievements]",
  "[Network]",
  "[SystemParam]",
  // Which the file has its own of.
  "EnableWlan ",
  "proAdhocServer ",
  "NickName ",
  "[ControlMapping]",
  // The nickname: its line's start, the line where it's PPSSPP's own, and the hunter's before their name.
  "NickName = ",
  "NickName = PPSSPP",
  "[SystemParam]\nNickName = ",
  written,
  notWritten,
  // The buttons' line: × confirming, then ○.
  "~B01 Close",
  "~B00 Close",
  help,
];

export const ppssppSetupTable = () =>
  Buffer.from(PPSSPP_SETUP_TEXT.map((s) => `${s}\0`).join(""), "latin1");
