# Loading

## Load pacing

`boot.loadPacing` (on by default): quest departures, area changes, the end of
a quest and the trips between the house, the farm and the Gathering Hall wait
fewer frames between the files they read. Nothing else changes: every step of
a load is the game's own, in its order, on its thread. Only the waiting between
steps gets shorter.

Measured in PPSSPP headless on EU (2026-12-16), from the first file read to
the load's last. "Instant" is PPSSPP's default IO timing; "UMD" is its
realistic-UMD timing:

| Load                                             | Instant: before → after | UMD: before → after |
| ------------------------------------------------ | ----------------------- | ------------------- |
| Quest departure                                  | 3.98 → 3.28 s           | 7.89 → 7.39 s       |
| Departure, Whetstone disc with its defaults      | 3.66 → 2.83 s           |                     |
| Power-on to the village (`boot.skip: village`)   | 6.62 → 6.13 s           |                     |
| Quest end to the village                         | 2.53 → 2.26 s           | 4.56 → 4.33 s       |
| House to Pokke Farm                              | 1.46 → 1.16 s           | 2.22 → 1.96 s       |
| House to the Gathering Hall                      | 0.85 → 0.78 s           | 1.31 → 1.28 s       |
| Area change in a quest (the cached area's steps) | 0.30 → 0.13 s           | 0.17 s less         |

The "Whetstone disc" and "Power-on" rows are from a built EU disc with and
without the option. The other rows come from the same code injected into
the vanilla savestates (`eu-quest-accepted`, `eu-rewards`, `eu-house`,
`eu-quest`). JP and FUComplete find the same code by
signature (`test/load-pacing.test.ts` checks every disc's addresses). One
FUComplete area change was run headless with the code injected.

### What the game does

EU addresses; JP and FUComplete in brackets; US is EU's code with its data
0x120 later.

- The loader is the NOW LOADING display's object (`*0x089CC434` [`*0x089C7504`],
  US `*0x089CC554`). A loader thread reads DATA.BIN 128 KB at a time into one
  buffer, then waits for a worker thread to decrypt that piece before it reads
  the next. Its vtable's `+0x34` queues a file, `+0x38` says whether it's busy
  with any, and `+0x40` (with 2) whether it's busy with the kind stages 1 and
  6 wait for. The 128-entry queue's index is at `+0x1008`.
- Both threads run only while the main thread blocks. The main thread blocks
  once a frame, in its wait for the next frame (EU 0x0885914C,
  `sceKernelSleepThreadCB`, woken by a VTimer at 30 fps). On a loading screen
  the main thread's own work takes well under a millisecond of each 33 ms
  frame. The rest of the frame goes to the loader, or is idle.
- Loads that place one file by another go through a state machine on an object
  of the main loop's. Its stage is at `+0x8B94` (0 when nothing loads, else 1
  to 6) and the stage's step at `+0x8B98`. Stages 2 to 5
  (0x08881A30, 0x08881CE0, 0x08882014, 0x088823B0) take two or three files
  each, stage 1 (0x088825FC) one, and stage 6 (0x08882750) a list together. A step queues a
  file or two, or copies them from the resident cache (0x088DE014, copy
  0x088DDD9C), or reads what the last step's files hold to place the next
  (0x0887FFE0). The last step sets the stage to 0 (0x08881824 [0x08881528]).
- The main loop (0x0888FD4C) calls 0x08880708 [0x0888040C] once a frame,
  after the scene's draw. That calls the dispatch 0x08881840 [0x08881544]
  from `+0x20`. The dispatch runs one step: stage 1's or 6's while `+0x40`
  says idle, else stage 2's to 5's while `+0x38` does.
- So every step costs a frame, however quick its file was. A file queued in
  one frame is read during that frame's wait, and the step that uses it runs
  in the next frame. A one-file request costs two frames, and a cached file
  still costs one. A task that starts a load waits for the stage to be 0
  (0x08881970 [0x08881674]) and starts the next load the frame after.

### What the option does

The call at `+0x20` goes through hook 8 to `blob/load-pacing.c`, which makes
the game's call and then:

- steps again while a step changes the stage or its step;
- while the loader is busy (the same test the dispatch makes), lets its
  threads run with `sceKernelDelayThread(500)` until it's done. It gives up
  16 ms after the frame's start, which the pad hook (hook 2, right after the
  frame's wait) records, and the next frame goes on as the game's would;
- stops when the stage is 0, so the task that asked for the load sees it
  finished in the next frame, as before; or when a step changes nothing; or
  after 256 turns.

Before the pad hook has run once it never waits. A frame whose own work
already took 16 ms (in a quest, say) doesn't wait either, so the frame rate
during play is never lowered. Waiting is the most a busy frame can lose.
Measured in PPSSPP, a 16 ms wait gains as much as 25 ms does, and 8 ms gains
less.

### Where the rest of a load's time goes

Traced on a departure (EU, instant IO: 4.75 s from the press to the quest).
About 1.6 s of it is what the option can't reach:

- **Fades:** the village fades out over 0.6 s before anything is read, and
  the quest fades in over 0.5 s.
- **Decryption:** `game_task.ovl` (1.7 MB) takes 0.67 s, one 128 KB piece
  each 48 ms. The worker's decryption sets that pace, not the frames.
  FUComplete's DATA.BIN is stored decrypted and its EBOOT skips both decrypt
  calls (0x0884D868, 0x0884E93C). EU with a decrypted DATA.BIN and the call
  at 0x0884E9F8 skipped ran fine headless and saved 0.4 to 0.5 s a departure.
  That is a separate change (a decrypted DATA.BIN, branch
  `whetstone-plain-databin`), not this option.
- **The hunters' equipment:** `game_task`'s departure (0x09A62878, its state
  at `+0x44`) calls 0x088DBEE0 once a frame. That goes through the four hunter
  slots of `*0x089CC438`, one at a time, and each slot through up to 8 states
  (0x088DBBBC), one a frame, empty slots too: 11 frames (0.37 s) with nothing
  read.
- **One request a frame:** the tasks start a load only in the frame after the
  last one finished. Thirteen files that a departure reads one at a time take
  a frame each, and so do 6 that come from the resident cache.
- About 0.2 s after `game_task.ovl` arrives, while it sets up.

The option could take the last three further by running the tasks' own
steps more than once a frame. That's a bigger change to the game's flow and
isn't done.
