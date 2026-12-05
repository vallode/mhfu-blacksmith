# Whetstone

The mods, the disc code and the code loader that randomfu builds on.
`docs/` documents every option and what it found in the game files, a page
per area; the table in `README.md` ("Options") links each option to its
section. Read the section for the option you're changing.
`docs/code-loader.md` has the loader's design.

A new option gets a row in that table, linked to a section of its own on the
page for its area in `docs/`, not in `README.md`. If no page fits, or the
page would pass about 600 lines, start a new one and add it to the README's
list of pages. Link to sections on other pages
(`[Monster health](hud.md#monster-health)`).

## Releases

A PR that players will notice, or that makes the same settings give a
different disc, adds `changes/<name>.md` with a line per change:
`feature|change|fix|misc: note`, with a `!` before the colon only if saves don't
carry over. The note is for players, and goes into the release as written, to
be posted on Discord: keep it to one short line (`fix: Silent title screen
with Straight to Press START.`), without the how or why. CI fails a PR that changes `src/` or
`blob/` without a note; one players won't notice (a refactor) gets the
`no-note` label instead. Don't edit either
`releases.ts` or pick a version: `pnpm release:whetstone` does that, when the
user asks for a release (README, "Versions and release notes").

## HUD text in the blob

The blob (`blob/*.c`: damage numbers, the START menu's window, photo mode's
help, bulk combine's count) prints with the HUD's own routines and writes
its own `~C` colour codes. These aren't the bookshelf rules in
`packages/randomfu/CLAUDE.md`, which are for the books' pages:

- Colour codes are the ones listed in randomfu's
  `packages/randomfu/src/hints/style.ts` (seen to render on the EU disc in
  PPSSPP); end a coloured run with `~C00`.
- Damage numbers' black drop shadow (`~C01`, which the game doesn't use on
  the HUD) is deliberate, as are their colours: white, orange (`~C11`) on a
  weak point, and the element colours red fire, blue water, yellow thunder,
  cyan ice, magenta dragon (`docs/hud.md`, "Damage numbers"). A critical strobes
  bright yellow (`~C18`) and red (`~C19`); a negative one is light grey
  (`~C09`).
- The START menu window is drawn like the game's Options: its title on the
  light bar, each value in `~C05`, the setting's help left of the list
  (`docs/start-menu.md`, "The START menu entry").
- Only the code-reading print (`window`'s, `rf_print`) reads `~C` colours and
  `~B` button icons; the plain one doesn't.
- Text the blob writes is English on every disc.
- Keep the blob's `rf_` names and `rf.h`: they're from before the split.
  The disc file is `WHTSTN.BIN`.
