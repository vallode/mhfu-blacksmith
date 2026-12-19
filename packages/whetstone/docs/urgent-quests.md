# Urgent Quests

The Village's and the Guild's Urgent Quests, beyond what
[Quests and rewards](quests.md) covers
([Shared Urgent Quests](quests.md#shared-urgent-quests),
[Alternative goals](quests.md#alternative-goals)).

## Early Tigrex

`quests.earlyTigrex` (on by default; off in randomfu): once Sinking Feeling
(Village 1★, quest 10004) has been cleared with its Tigrex slain or captured
(which [Alternative goals](quests.md#alternative-goals) makes a way to clear
it), the Village Chief mentions it when Absolute Power (Village 5★, quest
10401, the Tigrex Urgent Quest) is posted. She asks whether to tell the
Guild it's taken care of: Yes counts Absolute Power as cleared, opening
Village 6★; No leaves it as it was. She asks once, whichever you answer, and
Absolute Power stays on the board to hunt either way
(`src/patches/early-tigrex.ts`, `blob/early-tigrex.c`).

- **The hunt** is noted as the quest's rewards are paid (`RF_HOOK_REWARDS`):
  the quest file's ID (`+0x64`) is 10004 and the Tigrex's (emID 75) slain or
  captured count is above 0. It's kept in the save
  (`rf_save_data.early_tigrex`: 1 hunted, 2 asked), so a hunt from before the
  option was on doesn't count.
- **A clear** keeps only its bit in the save's cleared list
  (`set_cleared(save, id)`, EU `0x0884FE10`: the ID's place in the quest
  flag list at `0x0899C0A8`, a bit of `save+0x4428`). The Village's level is
  the highest Urgent Quest cleared (lobby_task EU `0x09A87680`: 10302 is
  level 3, 5★; 10401 level 4, 6★), and the elder dragons' quests ask for
  10401 cleared. The clear also sets a first-clear notice bit (bit 6 of
  `save+0x696E4` for 10401) that only the quest end's notice reads. So Yes
  is the game's own `set_cleared(save, 10401)`, nothing more.
- **The quest counter** is the town's object (`*0x09B22D70`, also its talk)
  `+0x9E5C`. As the talk begins it builds the boards: the Village's (EU
  `0x09A89498`, the counter's kinds 0 and 1, 0 being the Chief) puts the
  level's Urgent Quest at `+0x8C8` once its key quests are cleared. Yes
  builds them again, so 6★ is on the list she shows next.
- **Her greeting** (EU `0x09A87508`, called once a frame from one place, EU
  `0x09A86594`) shows the talk's page and returns 1 once it's answered; its
  step at `+0x67` is 0 on its first frame. The talk shows page `+0x3C` of its
  message (`+0x2C`, a header whose second word is the pages, `{kind,
offset}` from the bank at `+0x12D8C`), `+0x3E` pages long, `+0x34`
  characters of it so far. Kind 2 has a page after it; kind 1 is a question,
  drawn with Yes and No (left and right choose), answered at `+0x38` (0 Yes).
- The blob takes that call (hook 8). On its first frame, for the Chief, with
  the hunt noted and Absolute Power posted and not cleared, the message is
  pointed at six pages of its own (three, the question, and a reply to
  each answer), as the smith's greeting is for [Weapon names](smithy.md#weapon-names).
  The game's routine shows each. After the reply her own greeting goes back,
  on the page it was on, and the talk goes on as it would have.
- The finder checks every offset above in the greeting's words, the page
  count in its page text routine and the bank in its page getter, finds the
  Village's builder by the `li 10401` among the two that share its start,
  and `set_cleared` and `quest_cleared` in the EBOOT. Seen to match on the
  EU, US, JP and FUComplete discs.

Tested in PPSSPP on the EU disc, a save at Village level 3 with Absolute
Power posted: Yes opens 6★ and rebuilds the list; No keeps it at 5★; ○ on
the question moves to No first, as the game's own questions do.
