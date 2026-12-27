# Request Board

`hall.requests`: the Gathering Hall's quest board posts five optional requests
from the village and the Guild, online or off (`blob/requests.c`,
`blob/requests-board.c`, `src/patches/requests.ts`,
`src/patches/requests-board.ts`, `src/request-data.ts`). There's nothing to
accept: all five count on any quest at once. It goes in with the START menu
entry. Its text is English on every disc.

## The board

Offline, the hall's quest board opens the Request Board, which the game's own
board doesn't do offline. Online it first asks: **Join Posted Quest** (the
game's board) or **Request Board**. The cursor starts on Join Posted Quest when
a quest is posted or has members, else on Request Board. Online outside the
hall, the game's own board runs as it always did.

The five slips are on the left; the one under the cursor shows its client, rank,
objective, a few lines from the client and its reward crate. ▲ ▼ ◀ ▶ pick a
slip, the confirm button claims or delivers, □ refreshes and the back button
closes.
In the hall, a badge at the top right counts the rewards waiting
(`Request Board: 2 ready`), and the town shows a notice once after a request is
completed.

The clients are the Pokke Blacksmith, the Village Apothecary, the Peddling
Granny, the Pokke Farm and the Guild Master.

## The five slips

| Slot | Asks for                           | Goal                                      |
| ---- | ---------------------------------- | ----------------------------------------- |
| 1, 2 | A large monster, hunted            | 1; one in five a capture, where it can be |
| 3    | A cull of one small monster        | 5 to 10, by the monster                   |
| 4    | Gathers in an area: hand, ore, bug | 5 to 12, by the area                      |
| 5    | A surplus delivery from the box    | 5 of the item                             |
|      | Else parts to break, any monster   | 2 in Low Rank, else 3                     |

Which monsters, areas and items can be posted, and the slip's rank, follow six
progression tiers from the urgent quests cleared: early Low Rank (1–2★ / HR1),
mid Low Rank (3–4★ / HR2), late Low Rank (5–6★ / HR3), early High Rank (7★ /
HR4), late High Rank (8–9★ / HR5–6) and G Rank (HR7+). Captures start in mid
Low Rank, and elder dragons are never captures.

**Large monsters** are weighted to the ones hunted least: 640 / (times slain and
captured + 2). With Hunt Statistics on the disc, one in the last 5 hunts
(driven off counts, as an elder dragon's quest clears) is weighted 8 times less
and one in the 5 before 3 times less. The second large
slip prefers another family and client than the first. Elder dragons are always
posted by the Guild Master (from late Low Rank once the hunter has 5,000 Guild
Points or has hunted one, at a third of normal weight and at most one per board)
and marked `* Elder sighting`; other species hunted twice or less, or at most
half the eligible pool's average and not in the last 10 hunts, are marked
`* Unchecked threat` for rare apexes and `* Population rising` for common fauna.

**Deliveries** are posted only for a monster drop the Item Box holds 12 or more
of, weighted by how many it holds and how many of that monster have been slain.

## Progress

Progress is counted when a quest is cleared; a failed or abandoned one counts
nothing, nor does a quest that lends its gear (the Arena's and the Training
School's). Every quest-based request requires a quest of the slip's rank or
above.

- A hunt counts monsters slain or captured, a capture only captures. A monster
  the quest was to hunt that was driven off instead (an elder dragon, a siege)
  counts as one hunt once the quest is cleared.
- A cull counts small monsters slain.
- Fieldwork counts this hunter's own gathers of that kind on a quest in that
  area.
- Part breaks count the parts broken on large monsters.
- A delivery needs no quest: once the box holds enough, the slip reads `BOX`,
  and the board takes the items after a Yes.

## Rewards

Crates are scaled to effort across four bands:

- **Hunts and captures:** three crates per client across four crate tiers
  (early Low Rank, late Low Rank, High Rank, G Rank), holding 2–3 workhorse
  ores, bugs or hunt supplies plus a zenny bonus.
- **Elder sightings:** two Guild Master crates per rank with a slightly higher
  payout (and the only source of a Royal Armor Sphere in G Rank).
- **Field stipends (culls, fieldwork and part breaks):** two smaller 2-item
  crates per client and crate tier at roughly half a hunt's zenny.
- **Surplus barter (deliveries):** two compact 1–2 item trades per rank for
  Blacksmith and Farm, exchanging 5 spare drops for everyday staples.

A crate holding something the Wishlist still needs is twice as likely as the
other variants in its band, and the item is starred. Nothing outside the slip's
band, client and rank is added.

Claiming sends the items to the Item Box and pays the zenny. The whole crate
must fit, or nothing is paid and the slip waits.

## Rounds and refresh

A round turns as a quest ends, with the village's restock, and on resting with
[Resting moves the village on](village.md#resting-moves-the-village-on). As it
turns:

- a claimed slip leaves, and the board posts another as the town loads;
- a completed slip holds its slot until claimed, however long that takes;
- a slip with some progress stays;
- a slip with no progress leaves after 3 rounds.

□ refreshes once a round: every unfinished slip with no progress is replaced,
with another target.

## The START menu's page

**Requests**, on the third page of the village's and the quest's START menu,
shows the same five pinned slips and pulled detail note as the Gathering Hall
board (in a quest, adding what the quest has scored so far), read-only. Claims
and deliveries happen at the board.

The save keeps both the total `requests_fulfilled` count and the count of each
kind for future use.

## What it found

EU addresses; US, JP and FUC have the same code elsewhere
(`src/request-data.ts` has the words).

- The hall's interaction points are in `stage085.ovl` at `+0x490`, 24 bytes
  each. The quest board's is the sixth: type 9 at (4546, −20, 4496), radius 200
  (read from the EU disc).
- `lobby_task`'s interaction switch (EU 0x09AAD950) sends type 9 to EU
  0x09AADDF0. The case reads bit 0 of the game's online word (the net state at
  EU 0x08A631A0, plus 0xF7A57C on EU, 0xF7A3BC on JP) and branches past the
  board offline. Online it calls `open(town)` (EU 0x09A7B8D8).
- The EBOOT's prompt for the board checks the same word (EU 0x08836D00) and
  hides the prompt offline (`bne`, EU 0x08836D20).

The patch NOPs both `bne`s, and the blob reads the word itself to tell online
from off. It takes the case's call of `open(town)` on hook 8. A disc whose two
gates don't read the same word is left alone and the log says why.

## How it's built

`blob/requests.c` stays in the blob, as it runs in quests: progress, the turn
of the round, the town's notice, the START menu's page and the reward crates.
`blob/requests-board.c` is in [the town bank](code-loader.md#the-town-bank):
what may be posted, posting, the board's window and paying out. The board and
the page draw on the town HUD's layer-11 call, which the welcome window shares.

The slips are in `struct rf_save_more` (`blob/rf.h`), so they're saved with the
character: `request_round`, `request_rerolls` (refreshes left),
`request_toast` (notices not yet shown), `requests_fulfilled`,
`requests_by_kind` and `requests`, five `struct rf_request` of 12 bytes each.

`rf_req_disc_table` is made from each disc: 90 entries of 8 bytes by monster ID
(the name's offset, then the icon's cell on the Bestiary's texture), then the
English names, about 1.8 KB.
