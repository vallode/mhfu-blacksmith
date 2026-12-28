# Pictures of the game's screens

`scripts/hunt/tour/` has a tour of the game: about 120 screens, each a line of
steps from the one before it, and for each a picture and a savestate. Its
second use is showing what a change looks like, before and after. A person
judges the pictures; nothing here passes or fails on them.

    pnpm --filter whetstone hunt compare smithy- whetstone-numbers
    pnpm --filter whetstone hunt compare smithy-armor --steps "down*2 cross:1.5" --name armor-polish
    pnpm --filter whetstone hunt shot smithy-armor "down*2 cross:1.5"
    pnpm --filter whetstone hunt tour
    pnpm --filter whetstone hunt scenes

It needs what the bots need ([Hunting bugs](hunting-bugs.md)). The first run on
a build makes its disc (about 20 seconds). A scene takes about 3 seconds after
that and is kept, and up to eight are taken at once, fewer while other hunts run.

## Before and after

`compare` takes the same scenes on this checkout, uncommitted changes and all,
and on the commit it left main at (`--against <ref>` for another), and writes
both side by side. Without a name it takes the whole tour. `smithy-` is the
smithy and all under it.

- `CHANGED`, `SLIGHT` (under 0.5% of the picture) or `SAME`, how much and
  where. The village's clouds and people are often `SLIGHT`; so is one new
  icon, which the size and place tell apart.
- `--steps` goes on from a scene, for a state the tour doesn't have.
- **Steps are presses, not places.** A new menu row moves the ones after it, so
  scenes past it land on another row on one of the builds. Look at both halves
  before calling it a change; `shot` with other steps finds the right row.
- Change C in `blob/` and it's only on the disc after
  `pnpm --filter whetstone blob`.

`compare` can only show a feature that's on with the defaults, or that steps
switch on: `save:13=03` writes to Whetstone's part of the save, where the
START menu's choices are (`rf_save_data`, `blob/rf.h`; a choice is stored plus
one).

## A new scene

Find the steps with `hunt shot <nearest scene> "<steps>"`; `--every` takes a
picture after each one. The words are at the top of `tour/steps.ts`. Then add
the line to `tour/scenes.ts`, under a name that starts with its parent's. Give
a screen a second or two to open (`cross:1.5`), or the picture is of it fading in.

## Safe states

Each scene's `.ppst` in `~/.config/mhfu/tour/builds/<build>/scenes/` loads in PPSSPP
2.0 or `PPSSPPHeadless --state=`, with the `whetstone.iso` one folder up:
a way into a screen without asking the user for a savestate. They carry
that build's blob.

## What it keeps

`~/.config/mhfu/tour/` holds the last four builds (`builds/`, about 0.9 GB each,
and 1.3 with the whole tour), one checkout that "before" is built from
(`builds/checkout`), and `compare/` and `shot/`, with a folder for each worktree.
All of it can be deleted while no hunt runs; `git worktree prune` afterwards
forgets the checkout. Runs from several worktrees go at once
([Side by side](hunting-bugs.md#side-by-side)); only two that want pictures of the
same build take turns.

**The pictures are the game's, and the save's own hunter is in them.** Show them
in the thread only: the repo and everything on GitHub is public.

## What it can't show

Movement, sound, online play, a disc other than EU, a real PSP, or PPSSPP's own
graphics settings: it's PPSSPP's software renderer at the PSP's own size, which
draws the same on every machine.
