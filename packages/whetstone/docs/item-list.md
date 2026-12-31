# Item List

`monsterList.items` adds a fourth row, Item List, to Reference (the START
menu), in quests and in the village. It opens a book of every item, as the
Blacksmith site's item pages have them, in the
[Bestiary](monsters.md#bestiary)'s look (`blob/book.h`). The list on the left
has 23 categories of items; the page on the right is the chosen one's: its
icon, name, description, rarity, carry limit, price and how many the hunter
has in the Item Box and pouch. Under it are the tabs with something in them:

- Monsters: each drop by rank, with its chance and what it takes to get it.
- Quests: the rewards that give it, by board, with the quest's stars, the
  reward table and the chance (100% for the one a main table always gives).
- Gather: the maps by rank, each with its points (their kind, areas, how
  many, how many gathers) and the chance; then the Pokke Farm.
- Shops: who sells it, for how much and from when.
- Gifts: who gives it, and for what.
- Trades: the Veggie Elder's.
- Combo: what it's combined from and what it's combined into, with the chance.
- Uses: the weapons, armor and decorations it's forged into or upgrades, with
  how many each takes.

Up and down pick an item, left and right a category, L and R a tab; a tab
stays chosen from item to item. The confirm button goes to the tab's rows,
where up and down pick one, left and right go a screenful (under Combo, they
pick one of a row's two items) and confirm on an item opens its page. The back
button returns through up to 16 pages, then to the list, then to Reference.

Unlike the Bestiary nothing is hidden until it's bought or found.

## Where it comes from

- `scripts/item-reference-data.ts` writes `src/item-reference-data.ts` from
  `data/` with the site's own modules (`apps/blacksmith/src/lib`), so the two
  agree on sources, order and names, but for
  [Japan's event rewards](quests.md#japans-event-rewards), which the patched
  discs pay and the site's data, the EU disc's, hasn't. Run it when either changes;
  `test/item-reference-data.test.ts` fails until then. The two are checked
  under `tsconfig.site.json`, with the site's compiler settings.
- The table is 92 KB, in English and the same on every disc. An item is a run
  of 6-byte lines; whole items are packed (LZSS) in blocks of up to 8 KB. The
  blocks (74 KB) stay on the disc: as an item's page opens the blob reads the
  one it's in, if it isn't there yet, and unpacks it (`blob/item-list.c`, [Tables
  read from the disc](code-loader.md#tables-read-from-the-disc)). The
  categories, indexes and text are in memory. `encode` describes the layout.
- Names, descriptions, rarity, carry limits, prices and the recipes under
  Uses are read from the game's own tables, in memory in the village and in
  quests, so they're the disc's language. Recipes for what the disc doesn't
  have (it names them "dummy") are left out.

With its code, buffers and what's in memory of the table the option takes about 45 KB of the blob's
room ([Room](code-loader.md#room)).

## What the game does

EU addresses; US, JP and FUC have the same code elsewhere
(`src/patches/item-list.ts`).

- Reference's `run(menu, buttons)` (0x0881E92C) is called by the village's
  START menu (0x08835138) and the quest's (0x088492C8). With no row open
  (the menu's `+0x57E` is 0) it moves its cursor (`+0x57F`) with
  `nav(menu, &cursor, buttons, 3)`, and confirm sets `+0x57E` whatever the
  row. With one open it takes START and back itself and runs the first
  row's list or the second's; past those, nothing. So the patch only
  changes the 3 to a 4.
- Its `draw(menu)` (0x088180CC), called at 0x088347BC and 0x0883FCB0, draws
  its list with `box(hud, template, 0, cursor, 0xff, 0)` (0x0882F9A8). The
  template is 20 bytes: place, glyph size, colour, columns, rows and the rows'
  message IDs. An ID of 0xFFFF ends the rows' names, so the blob passes a
  copy with a fourth row and prints its name itself.
- The help bar shows the message at the menu's `+0x5FC`; 0xFFFF is none. The
  blob sets that on our row and draws its own.

Hook 8 takes those five calls. With our row open, back and START alone reach
the game.
