/**
 * The text `blob/ppsspp-setup.c` writes to set PPSSPP up for Online
 * (`docs/online-play.md`, "The disc's own setup"), as one table for the town
 * bank: each string and its zero, in the order of the C's enum. What it shows
 * is `blob/ppsspp-text.c`'s, which can be translated.
 */
import { WHETSTONE_DISC_ID } from "./disc-id.js";

const SYSTEM = "ms0:/PSP/SYSTEM";
/** Whetstone's server, as PPSSPP's settings name it. */
const SERVER = "adhoc.vallode.com";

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
  // Lowercase keys and host matched case-insensitively in ppsspp-setup.c.
  "localhost",
  "proadhocserver",
  "network",
  "adhocserverrelaymode",
  "relayadhocserverlist",
];

export const ppssppSetupTable = () =>
  Buffer.from(PPSSPP_SETUP_TEXT.map((s) => `${s}\0`).join(""), "latin1");
