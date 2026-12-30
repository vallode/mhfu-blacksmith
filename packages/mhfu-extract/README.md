# mhfu-extract

Datamining pipeline that reads weapon, armor, item, decoration, crafting,
upgrade, hitzone, reward, and quest data directly out of a **Monster Hunter
Freedom Unite / Monster Hunter Portable 2nd G** PSP disc image, and emits it
in the JSON shape consumed by `data/` at the repository root.

This tool is licensed **GPL-3.0** (see `LICENSE`/`NOTICE.md`) — different
from the rest of the (MIT) repository — because it ports cipher and unpacking
code from GPL-3.0 prior art. It never ships in the website build; it is a
dev-time tool run manually (or in a data-refresh CI job) against a disc image
you supply yourself.

**Never commit a game ISO to this repository.** `.gitignore` at the repo
root excludes common disc image extensions; double check before committing.

## Where the disc and cache live

The commands default to this package's `.cache/` directory
(`packages/mhfu-extract/.cache`, gitignored, a few GB):

| Path                       | What                                                       |
| -------------------------- | ---------------------------------------------------------- |
| `.cache/mhfu/`             | `unpack` output: `data-bin/`, `eboot.bin`, `manifest.json` |
| `.cache/mhfu/extracted/`   | `extract` output: `quests/`, `raw/`, `EXTRACTION.json`     |
| `.cache/dlc/ULES01213.ini` | downloadable quests, for `extract --dlc`                   |

`manifest.json` records the region, disc ID, file list version and the exact
ISO an unpack came from. Read it (and `extracted/`) instead of searching the
filesystem for datamining inputs.

A worktree does not get the cache. Link it once to the main checkout's copy:

```bash
pnpm link:cache
```

Writes through the link land in the main checkout's cache; pass `--out` when
you need a separate copy.

Or point `MHFU_CACHE` at another `.cache` directory; every path default
follows it. `MHFU_DISC` supplies `unpack --iso`:

```bash
export MHFU_CACHE=/path/to/another/checkout/packages/mhfu-extract/.cache
export MHFU_DISC=/path/to/mhfu.iso
pnpm --filter mhfu-extract unpack
pnpm --filter mhfu-extract extract --dlc "$MHFU_CACHE/dlc/ULES01213.ini"
```

The disc image is not tracked. `manifest.json`'s `isoPath` records the one an
unpack used (with its region and disc ID), and `unpack --iso` takes
`MHFU_DISC`; read either rather than searching for a disc.

## Why this works

Nearly all equipment data (weapons, armor, items, decorations, crafting
recipes, the entire weapon upgrade tree, and item combinations) is stored as static, fixed-size
arrays inside the game's main executable (`EBOOT.BIN`). Quests are
individual `.mib` files inside `DATA.BIN`. See `NOTICE.md` for the
reverse-engineering sources this is built on.

Monster hitzones, status tolerances and carve/capture/break rewards live in
the `game_task.ovl` and `game_sub.ovl` overlays, also in `DATA.BIN` (see
"Monster overlays" below).

**Not extractable this way:** flavor text and a few cosmetic groupings.
Equipment-side gaps of this kind
come from hand-authored files under `src/overlay/` — see "Overlay data".

## Usage

Most path flags default to the cache described above (`--unpacked`,
`--extracted`, `--out` for `unpack`/`extract`, `--data`, `--quests`), so the
examples spell out paths they could leave out. From a worktree, run
`pnpm link:cache` first, or set `MHFU_CACHE`.

```bash
# from the repo root
pnpm --filter mhfu-extract unpack  --iso /path/to/mhfu.iso --out .cache/mhfu
pnpm --filter mhfu-extract extract --unpacked .cache/mhfu --out .cache/mhfu/extracted --dlc .cache/dlc/ULES01213.ini
pnpm --filter mhfu-extract diff    --extracted .cache/mhfu/extracted --data ../../data
pnpm --filter mhfu-extract compare --extracted .cache/mhfu/extracted --data ../../data
pnpm --filter mhfu-extract build-data --extracted .cache/mhfu/extracted --data ../../data --markdown .cache/mhfu/changes.md
pnpm --filter mhfu-extract item-icons --unpacked .cache/mhfu
pnpm --filter mhfu-extract area-maps --unpacked .cache/mhfu
pnpm --filter mhfu-extract quest-flags --unpacked .cache/mhfu
pnpm --filter mhfu-extract locales --unpacked .cache/mhfu --data ../../data --dlc .cache/dlc/ULES01213.ini
pnpm --filter mhfu-extract quest-probe --quests .cache/mhfu/extracted/raw/quests.json --tsv .cache/mhfu/quest-size.tsv
pnpm --filter mhfu-extract quest-text-scan --unpacked .cache/mhfu --quest 10109
pnpm --filter mhfu-extract messages --unpacked .cache/mhfu --file 4781 --grep Velocidrome
```

- `unpack` reads the ISO, decrypts `EBOOT.BIN` and `DATA.BIN`,
  and writes plain files to `--out` (an EBOOT dump, `data-bin/<index>` files
  named via `vendor/fuctool/filelist.csv`, and detected game and region
  info). It also takes MHF1 and MHF2 discs; see "Other games". `--game`
  and `--region` (both or neither) override what the disc ID says, for a
  reissue or patched disc with an ID it doesn't know.
- `extract` reads the unpacked directory and produces `data/*.json`-shaped
  output plus `EXTRACTION.json` provenance manifest. `--raw` also writes
  numbers-only dumps to `raw/` (sharpness, weapons, gunner, armor, and
  `quests.json`: each quest's header words, raw `RewardTBL` entries,
  script packets, whole monster records, and its text layout as offsets
  and lengths). It also writes `melodies.json`: candidate hunting horn
  note-set tables, found by searching the EBOOT and both overlays for a
  table whose entry `NoteGLType` holds each horn's committed notes, plus
  the blocks densest in the committed melody note sequences and the bytes
  around both (`src/emit/melody-raw.ts`).
- `diff` compares extracted output against the repo's committed `data/`
  directory field-by-field and classifies mismatches.
- `compare` reports per-file, per-field agreement between the two, pairing
  items by game ID and ignoring order and spelling. See "Building `data/`
  from the disc".
- `build-data` rewrites committed `data/` from the extracted output. See
  "Building `data/` from the disc".
- `item-icons` slices the item icons out of the UI atlas into the site's
  `public/images/`. See "Items".
- `area-maps` writes the area map textures the cockpit has (including maps
  with no gathering points) to the site's `public/images/area-maps/`. See
  "Area maps".
- `quest-probe` summarises `extract --raw`'s `raw/quests.json` for the
  open quest questions (`src/emit/quest-probe.ts`): the values the monster
  size candidates take, the header's two objective slots, each script
  opcode and how often its arguments equal the quest's `TargetID` or a
  large monster, and how quest text is
  laid out. `--tsv` also writes every large monster record's candidate
  bytes, one row per record. Numbers only. See "Monster size", "Quest
  text" and "Quest script".
- `quest-text-scan` searches every unpacked file but the quests for one
  quest's own strings, and reports where they're found, the `.pac` entry,
  and the pointers to them, plus the headers of the likely message files
  (`src/quests/text-scan.ts`). It also counts single words of the quest's
  text (monster names and the like) in every file as UTF-8 and UTF-16LE,
  and shows 64 bytes of each likely message file's string data. The
  report names whole strings only by language and field. See "Quest
  text".
- `messages` reads one message file (`src/strings/messages.ts`) and prints
  its tables, the strings containing `--grep`, or a run of strings
  (`--table`, `--from`, `--count`), with control bytes as `\xNN`. It prints
  game text, so keep the output out of the repository.
- `quest-flags` searches the unpacked EBOOT and overlays for the table
  that maps quest IDs to their "cleared" bit in a save, and writes
  `quest-flags.json` (or `--out`). See "Save quest flags".
- `locales` writes `data/locales/<code>.json`: quest, award and kitchen text
  and names in every language. See "Localized text".

### Region support: JP and EU equipment both fully wired into `extract`

`unpack`'s `DATA.BIN`/`PARAM.SFO` layer can detect all three known discs
(`jp` `ULJM05500`, `us` `ULUS10391`, `eu` `ULES01213`), and **`extract` now
runs its full equipment pipeline (weapons/armor/decorations/recipes) for
both JP and EU** — the table-address lookup underneath it is no longer a
JP-only hardcoded assumption. It goes through a pluggable
**table address resolution strategy** (`src/tables/resolver.ts`) and a
**game profile** (`src/tables/profile.ts` + `src/games/mhp2g.ts`), so a
region/game can supply either a static offset table (the JP fast path) or a
signature-based resolver (the mechanism EU needs), and a future game could
supply its own profile entirely. This section describes that architecture,
exactly what's validated and wired for EU today, and what's left.

#### Why a static offset table doesn't work for EU

We validated the JP and EU EBOOTs against real disc dumps and found that a
single constant "region rebase" (the originally planned design — one fixed
offset shift applied to every table for a given region) does not hold:
localized string data inserted at different points in the EU binary shifts
different tables by _different_ amounts (confirmed by locating the same
region-independent weapon-stat bytes at different real shifts per table:
`0x2ab8` for `weaponClassModifiers` vs. `0x2b04` for `weaponsBlademaster`/
`weaponsGunner`/`decorationSkills`/`sharpnessTable`/`bowgunShotTable`/
`bowChargeTable`/`dualAttributeWeapons`/`equipmentCreate`/
`equipmentUpgrade`/`modelToWeaponType` vs. `0x2f60` for `itemTable`/
`decorationValues`, all in the same EU EBOOT). English names come from the
built-in table (see "Built-in names"), not the disc being read, so table
coverage for a region doesn't block English output either way.

#### Architecture: `TableAddressResolver` + `GameProfile`

- **`TableAddressResolver`** (`src/tables/resolver.ts`) is the abstraction a
  table reader ultimately resolves an address through: `resolve(table, buf?)
-> fileOffset`. Two implementations exist:
  - **`StaticOffsetResolver`** — the pre-existing JP mechanism, generalized:
    a fixed `baseAddress` plus a `table -> virtual address` map, computed
    without needing the buffer at all. `offsets.ts`'s `JP_BASE_ADDRESS`/
    `JP_TABLE_ADDRESSES` are unchanged data; `tableOffset()` (still the
    function every `tables/*.ts` reader calls, with its original zero-buffer
    signature) now internally builds a `StaticOffsetResolver` and delegates
    to it — confirmed byte-for-byte identical before/after this refactor
    (pinned in `test/game-profile.test.ts`).
  - **`SignatureResolver`** — the new mechanism, for regions where addresses
    shift unpredictably per table. Given a `table -> { signature bytes,
signatureOffset }` map, it searches the target buffer for each table's
    signature and requires _exactly one_ match (zero or multiple matches
    both fail loudly, naming the table, rather than silently resolving to a
    wrong address). A signature's bytes must be region-independent — i.e.
    raw gameplay values (stats, prices, item IDs), never pointers or
    localized strings, since those are exactly the things that _do_ change
    between regions/localizations.
  - **`extractSignature()`** is a small dev-tool helper for deriving a new
    `TableSignature` from a known-good buffer via an existing resolver
    (typically JP's `StaticOffsetResolver`) — this is how
    `eu-signatures.ts`'s entries were produced, and is the reusable
    building block for adding a region table-by-table instead of hand-rolling `buf.subarray()` in a throwaway script
    each time.
- **`GameProfile`** (`src/tables/profile.ts`) bundles one game's table
  knowledge — a declarative `tables: TableDescriptor[]` list (entry
  size/count, where known) plus `resolverForRegion(region) ->
TableAddressResolver | null`. `null` means "no support at all for this
  region yet"; a non-null resolver that throws per-table (like
  `SignatureResolver` does for anything outside `EU_ALL_SIGNATURES`) means
  "partial support — some tables work, ask for one you haven't validated
  and you'll get a clear error, not a wrong answer."
- **`src/games/mhp2g.ts`** is the one real profile today: `MHP2G_PROFILE`.
  `resolverForRegion("jp")` returns a `StaticOffsetResolver` built from
  `JP_BASE_ADDRESS`/`JP_TABLE_ADDRESSES` (identical behavior to before this
  work); `resolverForRegion("eu")` returns a `SignatureResolver` built from
  `src/tables/eu-signatures.ts`'s `EU_ALL_SIGNATURES`; `resolverForRegion("us")`
  returns `null`. `MHP2G_EMIT_TABLES` lists exactly the tables `emit/*.ts`
  needs — `cli/extract.ts` checks a region's resolver covers all of them
  (`verifyResolverCoverage()`, `resolver.ts`) before trusting it for real
  output.
- This intentionally mirrors the existing "region-aware but game-agnostic"
  pattern already proven by `DataCipher`/`QuestCipher`
  (`container/databin.ts`, `quests/mib.ts`): a plain `Region` parameter into
  otherwise-stateless logic, not a heavier class hierarchy or plugin
  registry.
- **Directory layout**: existing `src/tables/*.ts` struct readers
  (`weapons.ts`, `armor.ts`, `sharpness.ts`, `decorations.ts`, `items.ts`,
  `recipes.ts`) each take an optional trailing `resolver?: TableAddressResolver`
  parameter now. Omitted (the default everywhere in the codebase that
  doesn't explicitly pass one, e.g. every existing test), a reader
  reproduces its exact original JP-only behavior byte-for-byte (still via
  `tableOffset()`); passed (e.g. `MHP2G_EU_RESOLVER`), it reads the same
  struct layout from wherever that resolver locates the table instead. This
  is MHP2G's struct-reading code, just not namespaced as such yet (there's
  only ever been one game). The `src/games/` directory is where a second
  game's profile would live (e.g. a hypothetical `src/games/mh1.ts`)
  without needing `resolver.ts` or `profile.ts` to change shape.

#### EU status

Every table `emit/*.ts` needs resolves for EU, either by a direct signature
or, for the two pointer tables (`armorValuePointers`, `bowgunModTable`), by
signature-matching the pointed-to data directly. Each table's full contents
were diffed against JP and came back byte-identical, and a real EU `extract`
run produces equipment output identical to JP's. `eu-signatures.ts`'s module
comment has the methodology and per-table offsets; every signature is pinned
in `test/game-profile.test.ts`.

Open:

- **US**: `resolverForRegion("us")` is EU's signature resolver: every
  signature resolves once on the US EBOOT, each table 0x120 bytes after
  EU's. The US DATA.BIN's table of contents is EU's, entry for entry, so
  `loadFileList("us")` is EU's; only the code overlays' contents differ
  (game_sub loads 0x100 higher). `extract` itself is still only run on JP
  and EU.
- **EU quests**: all 551 parse
  ([#36](https://github.com/vallode/mhfu-blacksmith/issues/36)). An earlier run
  skipped 32 because its unpack named EU files with JP indices: EU quest
  files sit 32 entries later, so 32 non-quest entries were named
  `m00001`-`m01013` and the last 32 real quests (`m30070` onwards) got
  non-quest names. A region-aware unpack (see "`DATA.BIN`") fixes it.
- `diff` compares stats, not text: names come from the built-in table for
  every region (see "Built-in names"), except monster, item and skill names
  read from the EU disc; `diff` renames the extract by ID first
  ("Matching"). Committed skill names are
  rewritten to the extractor's spelling before comparing (see "Overlay
  data").

### Other games: MHF1 and MHF2

`unpack` recognises every retail disc of the three PSP games by its
`DISC_ID` (`KNOWN_DISCS`, `src/container/sfo.ts`, from mhef's `psp.py`):

| Game                         | `game`  | JP          | US          | EU          |
| ---------------------------- | ------- | ----------- | ----------- | ----------- |
| Monster Hunter Freedom       | `mhp`   | `ULJM05066` | `ULUS10084` | `ULES00318` |
| Monster Hunter Freedom 2     | `mhp2`  | `ULJM05156` | `ULUS10266` | `ULES00851` |
| Monster Hunter Freedom Unite | `mhp2g` | `ULJM05500` | `ULUS10391` | `ULES01213` |

and records it as `game` in `manifest.json` (a manifest without one is
MHFU). For MHF1 and MHF2 it writes:

- `eboot.bin`, decrypted the same way as MHFU's (see "EBOOT decryption").
- `data-bin/_unindexed/<index>.bin`, one per `DATA.BIN` entry, read through
  a **plain** table of contents. The cipher in `src/container/databin.ts`
  is MHP2G's: mhef's `DataCipher` names only 2nd G and 3rd, and mhff's
  `psp/data.py` reads the TOC as plain u32s. Nothing names the entries yet,
  as `filelist.csv` does for MHFU.
- `usrdir/`, every other file under `PSP_GAME/USRDIR` as it is, and
  `DATA.BIN` itself when it has no plain TOC (`dataBinUnpacked: false`).

Both EU discs have been through it: MHF1 (ULES00318) gave 5,874 entries
and MHF2 (ULES00851) unpacked too, each with an in-process-decrypted EBOOT.
None of what reads MHFU after `unpack` holds for them as is: the EBOOT
table addresses and some struct layouts, the quest format and
`QuestCipher` (mhef has it for 2nd G and 3rd only), the overlays, and the
file names. `export-site`, `quest-flags` and `quest-text-scan` refuse an
MHF1 or MHF2 unpack (`assertMhfuUnpack`) rather than misread it, as
`extract` does an MHF1 one; `messages` reads either, by index. `randomfu`
still takes MHFU discs only (`detectRegion` returns no region for the
others).

**MHF2 equipment (EU only).** `extract` on an EU MHF2 unpack reads its
equipment tables (`src/games/mhp2.ts`) and writes them as numbers-only JSON,
one file per table: blademaster and gunner weapons (with weapon types),
armor per slot, sharpness, items, and decoration values and skills, plus
`EXTRACTION.json` with each table's offset and count and the checks. The
offsets and the three changed layouts (gunner weapons, armor, sharpness)
were found with `table-probe`; the module comment has the field-by-field
evidence. The checks: the EBOOT is the EU MHF2 one (by size); MHF2's own
armor pointers are spaced exactly as the armor tables, which were found by
content; every blademaster sharpness ID is in the sharpness table; every
weapon's model has a type of its kind (a blade for blademaster weapons, a
bowgun or bow for gunner ones; the model map runs on into padding that reads
as great sword, so a type alone proves nothing); sharpness thresholds never
decrease; and armor rarity stays at 10 or under. `build-data`, `diff` and
`compare` refuse this output (its `EXTRACTION.json` says `"game": "mhp2"`),
as `extract` refuses MHFU-only flags (`--raw`, `--dlc`) on an MHF2 unpack. Names and descriptions come from MHF2's
own message files (`src/games/mhp2-text.ts`): `message-probe` found DATA.BIN
3-7, one file per language, whose tables pair up (names, descriptions) with
the equipment tables by size. The English file is picked as the one with the
fewest non-ASCII bytes in its weapon names, and each name table's count is
checked against its entries. Entry 0 of each is a placeholder ("Nothing
equipped."), and unused slots at the end of a table repeat it; legs have
one such name more than entries, which the check allows. Each output row
carries `placeholder` for those, so the site can leave them out. The item table holds all 960 item
IDs, like MHFU's 1,261: 713 regular items, the decorations, then 123 more.
Decoration d is item 713 + d, as it is 948 + d in MHFU. Not
read yet: bow charge levels, bowgun ammo, dual-element weapons, crafting
recipes and skills.

Getting data out of them takes a disc of each, then, per game:

1. `unpack` it, and check `DATA.BIN` came apart (`dataBinUnpacked`,
   `fileCount`) and `eboot.bin` is an ELF.
2. Find the equipment tables in `eboot.bin`. MHF2 is MHFU's base game, so
   most of MHFU's structs should carry over with fewer entries. `table-probe`
   searches the target EBOOT for every entry of every fixed-size MHFU table
   (weapons, armor, items, decorations, sharpness, …) and reports where each
   table would start, how many entries agree, and where inserted or removed
   entries split it. For a table it finds, it shows which bytes of an entry
   the target game changed. For one whose entries changed size, it looks up
   every 8-byte run of every entry instead: runs found once vote for the
   spacing between entries (the target's entry size) and for where each
   MHFU field sits in a target entry. When that size differs from MHFU's,
   it also lines up each MHFU byte with the target entry and prints its
   shift, which shows the fields dropped or added (`src/tables/probe.ts`;
   offsets and counts only):

   ```bash
   pnpm --filter mhfu-extract table-probe --reference .cache/mhfu --target .cache/mhf2
   ```

   MHF1 is further from MHFU; expect few matches and readers written from
   scratch.

3. Write down the offsets and changed layouts in `src/games/<game>.ts`, with
   the checks that tie them together, and have `extract` read them, as
   `src/games/mhp2.ts` and `src/cli/extract-mhp2.ts` do for EU MHF2. MHF1
   (`mhp.ts`) is still to do.
4. Name things from the game's own message files. `message-probe` lists
   every message file in an unpack (`.pac` entries included) with each
   table's string count, and marks the tables whose count matches an
   equipment table's, give or take a dummy entry: a name table has one
   string per entry (`src/strings/message-probe.ts`; counts only). Then
   `messages` reads a table it points at.
5. Write the game's output to its own `data/<game>/` for the site, which
   serves it under `/<game>/` beside MHFU's pages.

### EBOOT decryption

`EBOOT.BIN` on the disc is KIRK-encrypted. `unpack` tries, in order
(`src/cli/eboot.ts`; steps 2 and 3 are the shared `decryptEboot` in
`src/container/eboot.ts`, which Whetstone and randomfu use too):

1. A `--eboot <path>` flag pointing at a pre-decrypted dump (e.g. from
   PPSSPP's `Debug → Dump Decrypted EBOOT.BIN`).
2. Passthrough, if the file already starts with the ELF magic (i.e. you
   already have a decrypted dump).
3. In-process decryption (`src/container/prx.ts`, below).
4. An external `pspdecrypt` binary on `PATH`, if present.

If you only need `DATA.BIN`'s files (models, textures, quests), pass
`--skip-eboot` to skip this step entirely. The manifest then records
`"eboot": false`, and `extract` refuses to run on that output since it reads
equipment tables from the EBOOT.

In-process decryption (`src/container/prx.ts`, with AES in `aes.ts`) is a
port of the schemes game EBOOTs use, PPSSPP's PRX decryption
(Core/ELF/PrxDecrypter.cpp and libkirk, GPL-2.0+), with the keys published
there: "type 0" and "type 1" for tag `0xC0CB167C` (firmware 2.xx EBOOTs,
which is what a real MHFU/MHP2G disc's EBOOT turned out to use), and
"type 2" for the later game tags (`0xD916xxF0`, `0x8004FD03`). It's pure
TypeScript, so it also runs in randomfu's web app; a compressed EBOOT is
unzipped after. KIRK 1's CMAC isn't checked, but the header's SHA-1, the
ELF magic and the table signatures `extract` resolves all are. It's tested
against Node's AES and FIPS-197, and on EBOOTs built by running its steps
backwards (`test/prx-fixture.ts`); **it hasn't yet been run on a real
disc's EBOOT.** A module it can't open falls through to path 4.

Path 4 (external `pspdecrypt`, GPL-3.0, built from
https://github.com/John-K/pspdecrypt) has been validated against both real
JP and EU EBOOTs: `pspdecrypt -o out.elf EBOOT.BIN` produces a valid ELF.

### `DATA.BIN`

`DATA.BIN` uses a documented substitution+XOR cipher (`src/container/databin.ts`,
ported from `mhef`) and is decrypted fully in-process; no external tool
needed.

FUComplete (a patched JP disc, still `ULJM05500`) stores `DATA.BIN` without
the cipher. `unpack` reads the table of contents both ways and uses the one
that is valid, so it takes either disc; `manifest.json` records which in
`dataBinEncrypted`, and the disc's `TITLE`. FUComplete's `EBOOT.BIN` is
already decrypted and keeps every equipment table at its JP address, and its
overlays keep the monster tables at theirs. A v1.4.0 disc extracts in full
(6,602 entries, all 551 quests).

`unpack` names each entry from `vendor/fuctool/filelist.csv`, which indexes
the **JP** disc's 6,602 entries. The EU disc has 6,657: 57 EU-only entries
(mostly localized text and UI) and two JP modules it lacks, which shift
everything after them by up to 55. `src/container/filelist-eu.json` maps EU
indices back to JP ones. It was derived by aligning a real EU dump against
`filelist.csv` by file type (model/texture/container magics and the
`.phd`/`.bd` sound-bank pairing), with every mapped entry's type matching.
EU-only entries keep the `_unindexed/<index>.bin` name. US has no alignment
yet and falls back to JP indices.

### Quests (`.mib`)

Every quest file under `mission_jpn/*.mib` needs a **second** decryption
pass after `DataCipher`: mhef's `QuestCipher` (`src/quests/mib.ts`), which
mhef documents as being for DLC-downloaded quests only. Empirically, on-disc
retail quests are wrapped in it too — confirmed against a real JP disc quest
(filelist.csv index 4759, `mission_jpn/m00001.mib`): after `DataCipher`
alone the bytes are indistinguishable from noise, but decrypting with
`QuestCipher` (JP salt) yields a matching SHA1 header, the exact
`quest.hexpat` magic, and a plausible `questHeader` (rank 0, 1-star, fee
100z, reward 1200z, quest ID 1 — sensible for the first quest file).

Once decrypted, `src/quests/parser.ts` reads the struct layout itself
(header, supplies, rewards, large/small monster spawn tables, and quest
text). Two things worth flagging for anyone extending it:

- Every pointer field in a `.mib` is **file-relative**, unlike EBOOT.BIN/
  `.ovl` virtual addresses — no base-address rebase needed.
- Quest text is **UTF-8**, even on the JP disc — not Shift-JIS, which would
  have been the safer assumption. Confirmed by decoding a real quest's
  strings into coherent Japanese (title "強敵、ドスギアノス現る！",
  goal "Hunt 1 Giadrome", client "An energetic young boy"), which also
  cross-validates against the same quest's monster/reward/supply data (all
  about hunting a Giadrome and its Giaprey pack).

`src/quests/document.ts` reads a quest a second way, for editing: every
byte into a document with no offsets in it (`parseQuest`), and back
(`serializeQuest`), laid out again from nothing in the disc's order and
padding so lists can grow and shrink. All 551 EU quests rebuild byte for
byte (`checkQuest`). It's shared by the quest editor and randomfu, which
rebuilds quests it moves to another map; `parser.ts` stays the read-only
view the emitters use.

Gathering points and arena sets are read too (see "Gathering points" and
"Arena sets" below). `QuestScript` is decoded (see "Quest script" below)
but not emitted: every quest runs one of six scripts. The quest-wide
monster size is decoded; its spread isn't (see "Monster size" below).

### Monster overlays: hitzones, tolerances and rewards

`game_task.ovl` and `game_sub.ovl` use the `MWo3` container
(`src/container/ovl.ts`): a 0x80-byte header (magic, `loadBase`/`loadEnd`,
name), then the image. The header is loaded too, so `loadBase` is the vaddr
of file offset 0. (An earlier version mapped it to offset 0x80, which put
every pointer 0x80 bytes past its target; that is why the first
investigation, [#35](https://github.com/vallode/mhfu-blacksmith/issues/35),
found no pointer to the rows it located.) With that fixed, the vendored
`game_task.hexpat`/`game_sub.hexpat` layouts hold, with the corrections in
the module comments:

- **Chunks** (`src/monsters/hitzones.ts`): `MonChunk[90]`, 0x1D0 bytes each,
  indexed by emID. `+0x10C` is one pointer to a `HitzoneTbl` list (u32
  pointers up to the first non-pointer), each to 10-byte rows ending in a
  zero u16: a lead byte (100, 90, 80, …; meaning unknown), then cut, bash,
  shot, fire, water, **ice, thunder**, dragon, KO. Every table has 7 rows;
  small monsters use row 0. Gravios, Basarios, Congalala, the elder dragons
  and others have a second table for a broken or enraged state, the
  Hermitaurs a third. `+0x110` holds the tolerances: paralysis, KO, sleep,
  an unknown status (5 u16: initial, recovery time, recovery, duration,
  increase) and poison (7 u16).
- **Rewards** (`src/monsters/rewards.ts`): `bodytailshiny[89]` (entry `i`
  is emID `i + 1`) and `capbreakindex[]` (carrying its own emID and a type,
  128 = capture, else a break part number). Each holds a u16 index per rank
  slot (unranked, low, high, treasure, training, G, misc) into a pointer
  table directly before it, leading to `{chance, item}` (carves) or
  `{chance, item, amount}` (captures, breaks) lists ending in `0xFFFF`.
  `locateRewardTables` finds the pointer tables as runs of exactly 1088 and
  924 pointers (the JP counts).
- **Carves only code picks** (`readUnindexedCarves`): no `bodytailshiny`
  index goes past carve pointer 1000. Pointers 1001 to 1087 lead to lists
  that code chooses by the quest's rank slot instead. A monster's
  `emXX.ovl` loads the pointer number as an immediate: `em20.ovl` gives
  Gypceros's live carves 1066 in G, 1042 in training, 1083 in misc and 1028
  in every other slot (Purple Gypceros 1067, 1050, 1084, 1048); `em02.ovl`
  gives the Fatalis trio's body carves (high rank 1007–1009, G 1055–1057);
  `em07.ovl` does Lao-Shan Lung's and Ashen Lao-Shan Lung's, `em55.ovl`
  Shen Gaoren's and `em58.ovl` Yama Tsukami's. Congalala's tail-stagger
  drops are data: `game_task.ovl` (EU file offset `0x170970`) lists u32
  pointer numbers, three per rank slot (bone, mushroom, mineral stone) in
  slot order, then Emerald Congalala's. `raw/monsters.json` has every such
  list as `unindexedCarves`, by pointer number.
- **EU** (ULES01213): the overlays load at other bases
  (`0x09a5f200`/`0x09c19000`), the chunk array sits 0x110 bytes past its JP
  file offset and both reward table pairs 0x310 past theirs. The chunk
  array is found by scoring shifts (`locateMonsterChunks`), the reward
  tables by their pointer runs.

- **Base HP and quest multipliers** (`src/monsters/multipliers.ts`): the
  chunk's `+0x100` is the base HP (Felyne 40, Yian Kut-Ku 1600, Rathian
  4000, Lao-Shan Lung 26666). Quests scale it, and attack, defense and
  flinch thresholds, by a row of four floats in a 32-row table. The tables
  follow the hitzone pool in sets of three, reached from a master list of
  four sets (EU: master list at file offset `0x168c80`). `game_task` picks
  the row as `master[set][table][power]` (EU `0x09AC9020` HP,
  `0x09AC9180` attack, `0x09AC9218` defense):
  - the set is the monster's own, the s8 at its chunk's `+0x14F`: 0 small
    monsters, 1 large monsters, 2 the Fatalis trio, 3 Lao-Shan Lung,
    Ashen Lao-Shan Lung, Shen Gaoren, Yama Tsukami, Akantor and Ukanlos.
    Sets 2 and 3 repeat one table three times.
  - the table is the quest header's u8 at `0x49` (`Unkn6` in the hexpat,
    `statTable` here), which the EBOOT's quest loader (EU `0x08869DEC`)
    copies into the quest state. 0 is the usual table, 1 one with lower
    HP, 2 one with hand-set rows (Training School, Treasure Hunting and a
    few Guild quests).
  - the row is the large monster's `power` byte (0-31).

  HP is `trunc(base HP * hp)`. Furious Rajang's attack and defense are
  multiplied again by a value set at run time. `extract` writes each
  large monster's row to `data/quests` as `multipliers`, and with `--raw`
  the tables to `raw/monsters.json`.

- **Base scale**: the chunk's `+0x40` (f32) is the size the game draws
  the monster's model at, against the model's own units (Rathian 1.0,
  Yian Kut-Ku 0.8, Gravios 1.5, Lao-Shan Lung 1.0); randomfu's size
  option rewrites it. `extract` writes it as `base_scale`, and the site's
  3D viewer sizes a hunter against it (at size 100, the hunter's model at
  scale 1).

The per-monster `emXX.ovl` files aren't needed: every chunk's hitzones are
in `game_task.ovl`.

`extract` emits `monsters/<type>.json` from these (`src/emit/monsters.ts`)
and, with `--raw`, the decoded tables as `raw/monsters.json`. The disc has
part and break numbers, not names, and no drop-group labels, so
`src/overlay/monsters.json` maps each committed hitzone part to a (table,
row) and each committed drop group to a slot (`"body/low"`,
`"break:2/high"`, or `"carve:1007"` for a list only code picks), plus the
site name and file. It was generated by matching the committed data
against the EU disc, then reviewed:

- **Hitzone parts:** by value, one row per part within each monster. 389
  of 400 parts match a row exactly; the other 11 take the one row left over
  (1–4 values off, listed in the PR) and are site errors.
- **Drop groups:** by label. A "1-2 star…" rank is the unranked slot,
  "low"/"high"/"g" ranks their slots, and the group's first word its kind.
  Break part numbers come from votes of exact list matches across ranks.
  All 732 groups are mapped. 30 take a carve pointer: the elder dragons'
  and Lao-Shan Lung's body carves, the live carves, Yama Tsukami's shiny
  drop and Congalala's and Emerald Congalala's tail-stagger drops, by the
  code above. 4 take the one break no other group has: Terra Shogun
  Ceanataur "shell" (break 1, where the site had Gravios Skull Shell for
  Black Gravios Skull), Lao-Shan Lung "right shoulder" (4, as 3 is the
  left and both lists are the same), Akantor "chest" (2) and Ukanlos
  "claws" (0). Fatalis's two horns have the same lists too, and the break
  table tells them apart (see the overlay's `$comment`). Nargacuga's high-rank "body carves (x1)" was
  its tail carve and is now labelled so, and Emerald Congalala's one
  tail-stagger group is three, as Congalala's. The disc corrected the
  Gypceros and Purple Gypceros high-rank live carves, Crimson Fatalis's G
  body carves, Yama Tsukami's live carve, Akantor's chest (Firecell Stone
  x2) and Ukanlos's claw amounts.
- **Not on the site yet:** the site has no groups for some lists the code
  picks: Lao-Shan Lung's high-rank body and live carves (pointers 1003,
  1004), Ashen Lao-Shan Lung's (1005 and 1006, 1053 and 1054 in G), Shen
  Gaoren's (1010, 1011, 1030, 1031, 1058, 1059) and the Fatalis trio's low
  rank slot (Dark Piece and Dark Stone, 1072–1074).

Emitted monsters carry their emID, which pairs them with `data/`'s.
`base_hp` is written to `data/monsters` and shown on the monster page.
`small` marks the game's small monsters (multiplier set 0 above), so the
Guild Card can keep their hunts apart from large monsters'.
`tolerances` is written to `data/monsters` too (`siteTolerances`):
paralysis, sleep, KO and poison in snake_case keys, `null` where `initial`
is 0xFFFF (immune). The fourth status is left out until it is identified
(`initial` 100 or 160 or immune, the rest the same on every monster), and
poison's `damagePerSecond` is written as `damage_interval`: it is 150 on
every monster, so it is likely the ticks between hits.

### Monster hitboxes

Each monster's hitboxes are capsules on its skeleton joints, and each
capsule takes its values from one hitzone row. Worked out on Rathian and
Kelbi (EU disc) by drawing them over the models: the wing capsules trace
the membranes, the legs the legs, and the rows match the parts
`overlay/monsters.json` maps them to.

The part names came from the site's old data, matched to rows by value, so
a name can sit on a row whose capsules are somewhere else. Every monster's
rows were drawn this way and checked against their names. Six monsters
(three families) were renamed to where their capsules are: Nargacuga's
"back" row is the wing blades and tail tip (`blade-tailtip`) and its "neck"
row runs on along the back (`neck-back`); the Fatalis trio's "face", "head"
and "neck" rows are the head, the neck and the chest, and the row the site
called "chest" has no capsules, so it is left out; and on the two Lao-Shan
Lungs the "shoulder" row
is the tail and the shoulders share the back's row, where the back and
shoulder breaks are (the two rows' values are the same).

- **Collision table** (`src/monsters/collision.ts`): the chunk's
  `CollisionPTR` (`+0x50`) points into `game_task.ovl` (Kelbi) or the
  monster's own `overlay/emNN.ovl` (Rathian). Monsters without an overlay
  of their own (variants such as Pink Rathian, and species such as
  Rathalos) point into another monster's: the overlays share load
  addresses, so `export-site` tries those of monsters with the same pointer
  first, then all of them, and takes the one table that fits the monster's
  skeleton (every joint exists, sane sizes). It logs where each borrowed
  table came from, and gives up when several different tables fit.
  0x28-byte records, ending at
  joint 0xFFFF: u16 joint, u16 unknown flag, u16 hitzone row, u16 body part
  (left and right separate), u32 flags, f32 radius, f32[3] start and end
  relative to the joint.
- **Skeleton**: the `.ahi` before the model's PMO (`src/models/ahi.ts`, see
  "Severable tails"), in the same space as the converted mesh. Each bone's
  translation is in its parent's frame, so it is scaled by the parent's
  scale, and scales multiply down the chain; a capsule's offsets are scaled
  by its joint's (its radius isn't). Gravios's and Basarios's neck base
  scales to 0.77 along z: only with the scale carried down do the eye and
  jaw joints land inside the head (ignored, they'd sit past the snout).
  Rotations aren't handled, so capsules below a rotated bone are skipped
  and logged; on the EU disc no capsule is (Yama Tsukami's bones that
  first looked rotated are only scaled). Joints of a detached severed-tail
  chain move with the tail tip.
- **Site file** (`src/monsters/hitboxes.ts`): `export-site` writes
  `public/models/monsters/emNN.hitboxes.json` next to each monster's model:
  each capsule's ends and radius in model space, its row, and the site's
  hitzone parts on that row. The monster page draws them over the 3D model.

Open questions:

- Every monster exported has one or two spheres on its root joint (flags 5
  and 0x300, on joint 1 or 2) around the body's centre, on a row that
  doesn't fit the place (Rathian's on her head's row). They are probably
  body collision, so `hitboxes.ts` skips records with bit 0x4 or 0x200, and
  logs each skip; no other record seen has either bit. Bit 0x20000 marks
  what are probably attack areas, also on row 0 and skipped: a sphere of
  radius 350 around Kushala Daora's and Teostra's (and their variants')
  bodies, their wind and fire aura, and four at Congalala's hips, likely
  its fart. The other flag bits (0x1, 0x2, 0x100, 0x40000, 0x8000000, ...)
  appear on whole bodies.
- The second u16 (0 or 1) and the rest of the flags are unknown.
- The `.ahi` rotation format, which capsules on rotated chains would need,
  and whether the game scales a capsule's radius with its joint.

`extract --raw` still dumps the bytes these came from
(`src/emit/collision-raw.ts`), for checking the format on more monsters:

- `raw/collision.json`: each `MonChunk` as hex, every u32 in it that holds a
  user-memory address (and whether it points into `game_task.ovl`, the
  monster's own `overlay/emNN.ovl` or elsewhere), and the target of
  `CollisionPTR`: 0x800 bytes as hex and f32s, plus 0x200 bytes at each
  pointer if the target starts with a pointer list.
- `raw/parts.json`: for working out breakable parts, each `MonChunk`'s
  `emPTRChunk` (the 28 u32s at `+0x158`; the hexpat names the 24th, `+0x1B4`,
  `PartDurabilityPTR`) and 0x200 bytes at each pointer's target, plus
  0x100 bytes at each pointer if the target starts with a pointer list.
  The 24th leads to one 0x18-byte record per monster: nine u16 values,
  one per body part as the hitbox capsules number them (`0xFFFF` unused),
  a u16 part count and a zero u32. Every part has one, unbreakable ones
  too, so they look like flinch damage rather than break data.
- `raw/break-code.json`: every MIPS `lui` + low-half pair in the EBOOT and
  each overlay that builds an address inside `game_sub.ovl`'s reward tables
  (`capbreakindex`, the cap/break pointers, `bodytailshiny`, the carve
  pointers), with 0x200 bytes of code either side, for finding the code
  that links break numbers to body parts. `raw/overlays/` has every overlay
  from `data-bin/overlay/`, copied as is.
- `raw/emmodel.json`: each `emmodel/emNN.pac`'s entries (size, magic, first
  0x40 bytes) and its PMO header, mesh records and vertex-group records,
  with each group's vertex count, weights per vertex and position bounds.
- `raw/emmodel/emNN.<index>.bin`: package entries that are neither PMO nor
  TMH, whole: index 0 is the skeleton, index 3 the motion bank (`motion.ts`).

These dumps come from the disc, so they stay in `.cache/` like the rest of
the extracted output.

### Monster attacks

A monster's attacks are objects its class's per-frame spawner makes while
a motion plays, each with a row (timing, power, reaction, stun) and a list
of shapes in the hitbox records' layout (`packages/whetstone/docs/monster-ai.md`,
"Attack objects", has the format). The spawners branch every which way, and
some change the row after making the object, so `src/monsters/attacks.ts`
runs them rather than reading them, on a small Allegrex interpreter
(`src/monsters/mips.ts`; VFPU instructions do nothing, unmapped memory
reads 0):

- **Sweep**: the class's vtable comes from the spawn switch's case for the
  emID, and its overlay from which `emNN.ovl` its methods start functions
  in. For each motion slot, a made-up monster plays it at frame 0, then at
  every frame the spawner asked `FRAME_AT` about, until it asks about no new
  one; every object the attack factories make is initialised and read back.
  The EU disc's addresses are pinned, so only that disc gets attacks. The
  whole sweep takes about 6 seconds.
- **Site file**: `export-site` writes `public/models/monsters/emNN.attacks.json`:
  per attack, its motion slot, the frames (60 fps) it can hit in
  (`frame + 2·delay` up to `frame + 2·(delay + duration)`, delay and duration
  being 30 Hz ticks), power, reaction, stun, guard knockback, element, statuses with their
  buildup and capsules on their joints in the bind pose. The 3D viewer shows
  them while the motion playing is in that window, and the monster page's
  Attacks tab lists each motion's hits.
- **Element**: row byte 9 (object +0x25) holds element bits: 0x04 fire,
  0x10 water, 0x40 thunder, 0x20 dragon, 0x80 ice. The hunter damage
  function (EU game_sub 0x09C42F00) takes the first of them set, in that
  order, and scales the damage by `(100 − resistance) / 100`; no bit set is a
  physical hit, and the file leaves `element` out. Bit 0x01, on nearly every
  row, isn't tested there. Dragon is also on hits that look physical
  (Tigrex's charges, the Rath family's bites, the elder dragons), and the
  code cuts those by dragon resistance too.
- **Guard and statuses** (`docs/monster-attacks.md`): row byte 0x08 is the
  guard knockback; 0x0C and 0x0D hold status bits (`STATUS_BITS`: 0x0C 1
  sleep, 2 poison, 4 paralysis; 0x0D 2 snowman, 4 soiled, 0x10 defense down)
  with the buildup in 0x0E. They were named by matching the rows' numbers to
  the Monster Hunter Wiki's per-attack figures (vallode/mhfu-blacksmith#122).
- **Stun**: the row's stun byte is the hunter's dizzy build-up, not the
  monster's KO value. The hunter dizzies when the gauge reaches 50; the
  150-tick value is the delay before the gauge drains, and the Faint skill
  works on the gauge (`docs/dizzy.md`). Roars are `power: 0` rows in the
  same files; most have stun 0, but the Blos roar and Rajang's motion 52
  carry 10.

- **Action code** (`src/monsters/action-attacks.ts`): many attacks aren't
  made by the spawner but by the action the monster is running, a function
  it calls every tick with its progress in a step byte (+0x1D5): step 0
  plays a motion, a later step waits on its frame (`FRAME_AT`, or
  `FRAME_PAST` 0x08864408) and calls a factory. The raptors' bites and
  pounces and most of Conga's and Congalala's attacks are made this way. The
  functions calling a factory are found by walking the class's code (as
  roars are, below), and each is run in the sandbox from step 0 with the
  arguments its callers pass, the motion play calls hooked to start the
  motion they ask for. After each tick the next goes on at every frame the
  code asked about, or with the motion over, up to 16 ticks; the attacks
  made join the spawner's.

Gaps, logged by `export-site`: shapes on joints 0x7D-0x7F are placed by code
(a sweep between two frames, or the object's own position) and are skipped;
attacks in motions the monster's own bank doesn't have are left out (a family
shares its spawner and attack table, so a Gold Rathian's sweep also makes
the attacks of Rathalos motions, and Basarios's makes Gravios's beam); an
action branching on state from outside it (the hunter's place, a random
draw) is followed only down the side the sandbox's state takes, so attacks
on its other sides are missed; and Mosswine, Bullfango, Felynes, Melynxes,
Great Thunderbugs and Remobras make none either way.

### Unused monster motions

A monster's motion bank holds motions nothing in the game plays.
`src/monsters/motion-use.ts` finds the ones its code can play, without
running it:

- **Players**: monster code plays a motion only through `0x09AC5228` and
  `0x09AC8EE0` (EU), each taking an index into the emID's table of 8-byte
  motion records (`0x09BD3780[emID]`, byte 0 the motion's slot). The
  tables are near enough the identity, so what's used is decided by the
  indices the code hands them.
- **Walk**: from every method in the class's vtable, the code is followed
  both ways at every branch and through jump tables, with the set of
  values each register can hold (constants, arguments including `t0`-`t3`,
  what they point at, the stack, a call's result). Functions are
  summarised in terms of their arguments, so an index passed down through
  helpers or read from a table handed to one (the movement helpers) comes
  out as constants. A tail call (`j`) to a player is a play too. Where the
  walk can't be sure it saw everything (recursion, a call depth of 24, a
  pointer to the stack handed to a call, a branch out of the code), it
  says so rather than guess. A play on another object (an effect, an
  attack object) still counts its constant records as used, in case it is
  the monster, but an index there it can't follow is let go. Every call to
  the two players on the disc, tail calls included, is reached from some
  class's vtable. About half a second a monster.
- **Site file**: `export-site` writes
  `public/models/monsters/emNN.unused-motions.json`, `{ "unused": [slot, …] }`,
  for a monster with any, and removes an old one otherwise (always, for
  a disc other than EU). The 3D viewer greys their numbers out.

Species sharing a class (Rathian and Rathalos and their variants) aren't
told apart: a motion one plays counts as used for all. A monster with an
index the walk can't follow to a constant (from its state: Tigrex's
family and Bulldrome) gets no file; the log says where. Lao-Shan
Lung's records 20-31 can switch it to a shared table (record byte 3,
`0x09BD38F0`) whose records are its alternates of walking motions 1-10;
what allows the switch wasn't found, so those slots are never called
unused.

Checks it passed on the EU disc: every motion the Giadrome played in a
PPSSPP log (1, 2, 6-9, 20-22, 25, 26, 30, 51) is used, and the unused
lists didn't change when constant loads from game data were turned off.

### Monster breaks

Each monster's `breaks` (`data/monsters/*.json`) lists the body parts
behind each of its break rewards. A body part is a hitbox capsule's `part`
number, and each has a flinch counter (`monster + 0x582 + part * 8`).
Worked out on the EU disc (vallode/mhfu-blacksmith#121) from the code that
gives break rewards:

- The EBOOT's reward code gives a `capbreakindex` reward for each bit set
  in the quest's per-monster byte (`+0x5C2 + emID`). One function in
  `game_task.ovl` sets those bits (EU `0x09AD7F48`, `setBroken(monster,
type)`).
- **The break table** (`monsters/breaks.ts`), in `game_task.ovl` right after
  the part durability records (`emChunk` `+0x1B4`), has 0x20-byte records:
  emID, body part, flinch count, a broken-hitzones flag, the effect's
  joint, and the break type (0xFFFF for a visual break with no reward). A
  routine (EU `0x09AD4940`) calls `setBroken` for each record whose part
  has just reached its flinch count. It covers 21 species on the EU disc.
- **Species**: the record's emID is compared to the monster's through an
  EBOOT table of 90 pointers to records whose first byte is the species,
  so subspecies use their base species' records. `readSpeciesTable` finds
  the table by its shape.
- **Code-set breaks** (`overlay/breaks.json`): the rest call `setBroken`,
  or queue a break in `+0x776`, from each species' own code in
  `game_task.ovl` or its `emNN.ovl`. Some of these also need HP under a
  fraction of the maximum, or a damage type on the part (`+0x3B0 + part`:
  2 cut, 4 fire, 0x20 dragon). They were read by hand, and each entry
  cites its call.

Each monster's `flinch_thresholds` are the part durability records
themselves (`hitzones.ts` `readFlinchThresholds`): per body part, the damage
it takes before the monster flinches. Read from the EU disc's `game_task`
and checked against savestates:

- **Damage, not a separate value.** Each frame the monster's update
  (EU `0x09AC79F0`) takes each part's damage for the frame (`+0x3B8`, an
  s16 per part, raw plus element) times its defense multiplier (`+0x384`)
  off that part's counter (`+0x580 + part * 8`), at least 1 for a hit that
  did any damage: the same number its HP loses. At 0 or below the monster
  flinches, the part's flinch count (`+0x582`, at most 15) goes up and the
  counter is refilled from the record (EU `0x09AD3B10`).
- **No decay.** Nothing else writes the counter but the spawn (EU
  `0x09AC90C0`) and the multiplayer sync (EU `0x09ACE0D8`/`0x09ACE1E8`),
  so damage carries over however long it is since the last flinch.
- **The record's last u16 is a mode** (`+0x4C2`), which is how many values
  `flinch_thresholds` has: 1 is one counter for the whole body, which every
  part's damage goes into; 8 is one per part; 9 adds part 8, which has no
  hitboxes and, run out, calls the species' own code instead of flinching
  (likely the tail cut).
- **Quest scaling.** The refill and the spawn multiply the record by the
  quest's fourth stat multiplier (EU `0x09AD3B88`, `multipliers.ts`: 1.0 to
  2.5) only in quests with `scales_flinch` (`emit/quests.ts`
  `FLINCH_SCALING_FLAG`), or for the parts a species' own code marks in the
  monster's `+0x572` (EU `0x09AD3108`; Blangonga's parts 0-2, Congalala's
  2-3, others not mapped).

### Monster roars, wind and tremors

Each monster's `roar` (`small`, `large`), `wind` (`weak`, `strong`,
`dragon`) and `tremor` (`data/monsters/*.json`) are the strongest of each
it makes, read from the EU disc by `monsters/effects.ts`. They are attack
objects with no power, and the hunter's hit code (`game_task` EU
`0x09A6B030`) switches on the row's reaction byte:

| Reaction      | Effect      | Stopped by                                                |
| ------------- | ----------- | --------------------------------------------------------- |
| 6             | weak wind   | Low Wind Res (activation 130) and up                      |
| 5             | strong wind | High Wind Res (131) and up                                |
| 7             | dragon wind | Dragon Wind Breaker (132) only                            |
| `0x13`-`0x14` | tremor      | Quake Resistance (181)                                    |
| `0x16`-`0x19` | small roar  | Earplug (90) and up                                       |
| `0x1A`-`0x1E` | large roar  | High Grade Earplug (91) only (`game_sub` EU `0x09C450E0`) |

The rows come from the motion sweep (`sweepMonsterAttacks`) and from the
class's code: `motion-use.ts`'s walker follows it to every call into an
attack factory, and each call is run in the attack sandbox with the
arguments the code gives it. The spawner (vtable `+0x80`) switches on the
motion playing, so it is walked once per motion, knowing which.

Species share classes (Blangonga, Congalala, Rajang, Blango and Conga are
one; so are the Hermitaurs), so the walk follows one species at a time: a
branch or switch on what is worked out from the species byte (`+0x1E8`),
directly or through a function that tests it (one of the class's own
methods among them: its `+0x54` is "is a Blango or a Conga", which skips
the adults' tremor), takes only that species' side, while branches on
anything else are followed both ways. Only rows with no power count, from
either source. A motion counts only if the species' own motion bank
(`emmodel/emNN.pac`) has it: a Hermitaur's has no slot 11, where a Daimyo
Hermitaur roars. What the walk can't follow is reported as a warning, not
taken as "none". With no roar, wind or tremor the fields are `null` in the
extractor's output, and `build-data` removes a committed value.
Kushala Daora's wind aura is code with no row and isn't counted.

### Traps, bombs and meat

Each monster's `item_effects` (`data/monsters/*.json`) says how long a
Pitfall Trap or a Shock Trap holds it and a Flash Bomb blinds it, in ticks (30 a second), or
`null` where it is immune; whether a Sonic Bomb affects it; and whether it
eats meat (`null` where it doesn't). `monsters/item-effects.ts` reads them
from the EU disc:

- **Pitfall Trap.** The trap's hit (EU attack row `0x09C03830`) does no
  damage and carries reaction 8, which only lands on hurtbox records whose
  byte `+8` has bit 1 (`game_sub` EU `0x09C429B0`). The classifier makes it
  result 4 unless the monster is in a trap already (`+0x5F0`), and each
  family's code for that calls `game_task` EU `0x09AD85A8` for the hold time
  (`+0x77A`): Tigrex and Nargacuga 624, Rajang 520 and Furious Rajang 312,
  every other species 520, or 832 if it hadn't noticed a hunter (`+0x4B9`
  before the hit) and 312 if enraged (`+0x638` bit `0x20`). That function
  runs in the MIPS sandbox for each species in each state (`duration`,
  `unnoticed`, `enraged`). What a family does with result 4 is
  `PITFALL_REACTIONS` in `item-effects.ts`, checked against the records:
  `escapes` (Yian Garuga while enraged, Nargacuga and Rajang unless
  enraged, Furious Rajang while enraged; each is held after all while it is
  asleep, paralysed, knocked out or tranquilised: `+0x521` holds the
  ailment, 2, 4, 5 or 1), `stumbles` (Kushala Daora, Teostra and Lunastra trip and fly out),
  or `null` (the Fatalis trio, both Lao-Shan Lungs and Shen Gaoren take
  the hit but ignore it). The countdown stops while the monster is
  paralysed or knocked out in the pit, and the fall and climb-out motions
  come on top.
- **Shock Trap.** The `emChunk` byte `+0x14C` (s8) picks one of four hold
  times from a `game_task` table (EU `0x09BCF168`: 240, 300, 450, 600);
  `-1` is immune. The trap's hit carries reaction 9, which the monster's
  reaction classifier (EU `0x09AC7908`) turns into the shocked state only
  where the byte isn't `-1`.
- **Flash Bomb.** Each frame `game_task` EU `0x09AD3DF8` flags the monster
  as flashed (`+0x638` bit `0x1000`) when it is in the flash's area, in
  range and facing it, unless its species is on a list there (the Fatalis
  trio, Lao-Shan Lung, Khezu, Gypceros, Plesioth, Kirin, the Hermitaurs,
  Lavasioth, among others) or it is Diablos, Monoblos or Ukanlos under
  ground (mode `+0x280` 4: `except_burrowed`). The classifier then calls the
  class's flash method (vtable `+0xE4`), which blinds it for the `emChunk`
  `+0x154` (s16) ticks; some classes' method is an empty `jr $ra`
  (Bulldrome, Remobra, Great Thunderbug), so they are never blinded. The
  check runs in the MIPS sandbox once per species, on the ground and under
  it, with the flash placed so that range and facing always pass.
- **Sonic Bomb.** The item (66) is thrown as kind 9 (EU pair table
  `0x09BB7788`); 16 frames on it bursts into blast `0xD`, whose attack row
  (EU `0x09C026E0` row `0x0E`) does no damage and carries reaction `0x1E`.
  A hit with reaction `0x16`–`0x1E` only lands on the species' hurtbox
  records (`emChunk` `+0x50`, `0x28` bytes each) whose byte `+8` has bit 2
  (`game_sub` EU `0x09C42A80`), so most species are never touched. The
  classifier makes it result `0x0F`, and each family's state machine
  decides what that does in its own code; `SONIC_REACTIONS` in
  `item-effects.ts` writes those cases down (`only`: burrowed, swimming,
  invisible, flying, or during a short window of some Daimyo moves), and the
  extractor checks it against the records on the disc. Shogun Ceanataur's
  hurtboxes take the hit, but its family's code ignores it. `duration` is
  the Diablos family's stuck time once forced out (em14 EU `0x09D24040`:
  208 ticks).
- **Meat.** A placed meat joins the monster manager's list (`+0x88`) with
  its kind. Only the species on a list of emID compares in the monster's
  think step (EU `0x09AC5D34`) look for it, and once a monster has noticed a
  hunter (`+0x4B9`) only those on a second list (EU `0x09AC5E70`: Tigrex,
  Nargacuga and both Congalala; `in_combat`) still do. The search also
  waits until the monster's stamina is down to its `emChunk` `+0x14D` row's
  threshold (60% of its most, for every species that eats). Eating adds a
  buildup from a `game_sub` table (EU `0x09CE9D30`: 200 for each of
  Poisoned, Drugged and Tainted Meat; `buildup`) to poison, sleep or
  paralysis.

Pitfall Traps, Shock Traps, Flash Bombs and Sonic Bombs match the item effect tables on mhp2g.com's monster pages, but for a
few flash times there (Ukanlos and Vespoid Queen 5 s, where the disc has 7
and 8), and its pitfall time of 20 s for most species, where the disc's hold
is 17 s before the fall and climb-out motions. Its meat column leaves out four species the disc lets eat:
Nargacuga, Blangonga, Gypceros and Cephadrome.

### Combinations

The Combination List is in `EBOOT.BIN` too, as four tables that
`eboot.hexpat` doesn't describe. They were decoded from the EU disc by
following the game's combine code (EBOOT `0x59b6c`-`0x5a6ec` there), and
`src/tables/combinations.ts` finds them by their shape, not an address.
EU file offsets:

| Offset     | Table                                                                                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x1a2d84` | 172 recipes of 10 bytes, sorted by lower-ID ingredient: `u16` other ingredient, `u16` result, `u8` rate class, `u8` quantity class, `u8` own index, `u8` flags, `u8` an older list number (255 on most G-rank-only recipes), `u8` 0 |
| `0x1a343c` | Per item ID, `u8` count and `u8` first recipe of the recipes whose lower-ID ingredient it is: how the game looks a pair up                                                                                                          |
| `0x1a3e18` | The Combination List: both ingredients of each recipe as `u16` pairs in the in-game order (Potion first), ended by `0xffffffff`                                                                                                     |
| `0x1a40cc` | The tables below, one after another                                                                                                                                                                                                 |

After the list: one quantity roll per quantity class (a `u8` first amount,
then the percent chance of that amount and each one after it, summing to
100), pointers to the 7 rolls, the largest amount per class, the success
rate per rate class (100, 95, 90, 85, 75, 65, 55), the Books of Combos
1-5's item IDs, and the rate bonus for owning the first 0-5 of them (0, 5,
10, 20, 30, 50).

The game's success rate is the rate class's, plus the bonus for the books
owned in order from Book 1, plus Combination's 15, 25 or 45 (or minus 5,
10 or 15), at most 100. Flag `0x02` recipes (bombs) always succeed with
Bomber, flag `0x10` recipes (traps and drugged meats) with Trap Master.
Flag `0x01` recipes need the Alchemy skill or the Alchemy Guide. The
Bullet Limit skill makes every combine give the largest amount. Flags
`0x04` and `0x08` are only read by the combine menu's drawing code. The
skill numbers are activation IDs (see "Skills"): 69 Bomber,
153-158 Combine Success, 159 Bullet Limit, 160 Alchemy, 194 Trap Master.

`extract` writes `combinations.json` in list order, and `build-data`
(target `combinations`) writes `data/combinations.json` with each item
under its `data/items.json` name. `success_rate` is the rate class's,
before books and skills.

## 3D models (experimental)

```bash
# any .pac file or directory of them -> .glb files, for inspection
pnpm --filter mhfu-extract models --in .cache/mhfu/data-bin --out .cache/mhfu/glb

# the models the website shows -> ../../apps/blacksmith/public/models/ + manifest.json
pnpm --filter mhfu-extract export-site --unpacked .cache/mhfu
```

`models` converts `.pac` model packages (a PMO 1.0 mesh plus a `.TMH`
texture set) into `.glb` files. The source lives in `src/models/`: `pac.ts`
is the container, `pmo.ts` the mesh tables, `ge.ts` the PSP GE display lists
that hold the geometry, `tmh.ts` the textures, `ahi.ts` the skeleton,
`attach.ts` puts severable tails together, `motion.ts` reads monster motions and `animation.ts` makes clips of them, `rig.ts` puts a monster together, `hunter.ts` an armor set on the player's skeleton, `gltf.ts`/`texture.ts`/`png.ts`
the output. Two corrections to mhff's description of PMO 1.0, both
confirmed on real files: mesh records are 0x18 bytes, and materials go
through a per-slot byte map at header offset 0x28.

A monster's PMO holds every look it can take (broken heads and wings, the
caps over a cut tail's stump, rage layers), and the game picks which
(mesh, material) pairs to draw. `export-site` shows each monster as it
spawns, leaving out the pairs `spawn-parts.ts` lists as hidden then (from
`vendor/mhfu-monster-viewer`, see NOTICE.md); `models` keeps them all.

### Output size

`gltf.ts` makes the files as small as it can (measured on the 567 weapon,
monster and armor models converted so far: 15.56 MB as plain float glTF
with RGBA PNGs):

| Step                                                                                                                  | Total    | Kind                      |
| --------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------- |
| Source integers instead of floats (`KHR_mesh_quantization`, `KHR_texture_transform` for the UV scale)                 | 10.35 MB | lossless                  |
| One interleaved vertex buffer and one index buffer per model, duplicate vertices merged, primitives merged by texture | 9.26 MB  | lossless                  |
| meshopt compression (`EXT_meshopt_compression`) after reordering for the vertex cache                                 | 7.21 MB  | lossless                  |
| Lossless WebP (`EXT_texture_webp`) or palette PNG, whichever is smaller                                               | 6.80 MB  | lossless (visible pixels) |
| `export-site` defaults: textures re-quantized to libimagequant quality 80, 12-bit positions, 11-bit UVs               | 6.56 MB  | lossy, visually identical |

Notes:

- The model's per-axis scale moves onto the glTF node, so normals are
  stored pre-multiplied by it (renderers undo it with the inverse-transpose).
  That re-rounds them to 8 bits, within 0.8 degrees of the source.
- Lossless WebP via sharp doesn't keep the colour under fully transparent
  pixels. That removes the purple fringe the source palettes put around
  alpha cut-outs under texture filtering.
- Re-quantizing at quality 80 stays above 40 dB PSNR on every texture;
  12-bit positions move a vertex by at most 1/4096 of the model's extent;
  11-bit UVs move texture coordinates by at most 1/32 of a 64px texel.
- `export-site --lossless` skips the lossy step; `models` is lossless.
- Loaders need the meshopt decoder: three.js's `GLTFLoader` with
  `setMeshoptDecoder(MeshoptDecoder)` (`three/examples/jsm/libs/`), as
  `src/components/ModelViewer.tsx` does.

Status:

- On an EU disc, all 553 `weapon/*.pac` and every `emmodel/*.pac` tried so
  far (em01-em05: Rathian, Fatalis, Kelbi, Mosswine, Bullfango) convert, and
  renders of a spread of them are correct: textured, assembled, right UVs.
  Armor pieces (`player/**`) convert the same way.
- Weapons and armor are the static bind pose: mesh pieces are already in
  model space, so no skeleton is needed to assemble them. Monsters are
  skinned (`src/models/rig.ts` gathers the skeleton, mesh and motions of a
  package): bone nodes `bone_<id>`, four weights a vertex (u8, summing to
  255), the model's scale in the inverse bind matrices instead of on the
  mesh node. `models` writes their clips into the `.glb` (below).
- **Severable tails.** A monster package is `[.ahi skeleton, PMO, .TMH,
motion bank, .ahi, PMO, .TMH]`. In the first skeleton each bone has a part
  byte (0x50 in its record): 1 the head chain, 2 the tail chain, 3 a
  parentless copy of the tail's last bones. Where the tail can be cut, the
  body's tail ends at the cut (closed by a flesh cap), and the tail tip is
  skinned to that copy and modelled around the origin, i.e. inside the
  body, so the game can drop it once cut. `attach.ts` moves the copy onto
  the bones it copies (matched by the leaf's offset from its parent, e.g.
  Cephalos's 46 -> 47 and 43 -> 44 are both +73.07 along z) and the tip's
  vertices with it, through each vertex group's bone palette (`pmo.ts`).
  Only the bones the offset sums need to be unrotated and unscaled (within
  0.01 rad / 1%): Yian Garuga's crest and Basarios's neck don't count, and
  Gravios's ~0.001 rad of authoring noise is ignored. Renders checked for
  all 32 monsters it changes; Lavasioth's copy is already in place, and
  small monsters have none. Skinned, the tip's vertices move from the copy
  to the main bones it lands on (`detachedBoneCounterparts`: 45 and 46 ->
  43, 47 -> 44 on every severable tail), so the tip follows the tail when
  the monster moves, as in the game while the tail is on.
- **Motions.** Entry 3 of a monster package is its motion bank
  (`src/models/motion.ts` has the byte layout). It holds two tables of
  motions per skeleton part: tables 2p and 2p + 1 animate the bones of part
  p, numbered 0-99 and 100 on, and each motion has one record per bone of
  that part, in skeleton order. So a body motion (part 0) plays together
  with the head (1) and tail (2) motions in the same slot, which last as
  long; the tail-tip copy (part 3) has no motions. A bone record holds up to
  nine channels (scale, rotation, translation x/y/z; a missing one keeps the
  bind value) of cubic Hermite keys: s16 value, u16 frame, s16 tangents in
  and out. Scale and translation are 1/16 fixed point, rotation 0x2000 = pi (0x2000 keeps a stance's feet level and Kelbi's lowest bone at exactly 0).
  On an EU disc all 89 banks (em01-em89) parse, 9,995 motions, and in all
  but 3 (em82's, which split its body and head 32/8 bones, not 29/11) every
  motion's bone count is its part's. Driving skinned meshes with them in a
  three.js probe, Kelbi stands with its hooves on the ground at frame 0
  (hip 1411/16 = 88 units up), and Rathian and Cephalos hold natural poses
  mid-motion (Rathian rearing, Cephalos lunging). Open: the Euler order (no order distorts the meshes less
  than another: most vertices follow a single bone), which tangent is which
  (they're equal on most keys). The player's motions are under "Hunter" below. Frames are 1/60 s: the game runs at 30 fps and
  steps motions two frames at a time, so 9,972 of the 9,995 motions last an
  even number of frames (played at 30 a second, they look half speed).
- **Clips.** `animation.ts` turns each slot into one clip over the whole
  skeleton: it samples every frame, converts rotations to quaternions, and
  keeps only the keys glTF interpolation (slerp for rotations) needs within a tolerance (by
  default 0.002 rad, 0.02 units, 0.001 scale); a track that never leaves
  the bind pose is dropped. A part's motion whose bone count isn't the
  part's is left out of its clip. Clips can carry the monster far from the
  origin (Rathian's charge goes ~1,800 units forward).
- A package's second PMO isn't converted: it's effect geometry (a shadow
  quad on the Raths, Cephalos's sand spray, Tigrex's roar ring, Lavasioth's
  lava).
- Names come from the region-aware file list (see "`DATA.BIN`"), so an EU
  dump unpacked before that existed has wrong names (e.g. its
  `weapon/we000.pac` is male waist armor); unpack it again.

`export-site` writes the models the site shows into `apps/blacksmith/public/models/` and
lists them in a manifest split by category, so a page fetches only its own
list (at most ~4 KB): `public/models/manifest/monsters.json`,
`.../weapons/<type>.json` and `.../armor/<slot>.json`. Keys are the site's
own names; values are model IDs, from which `src/lib/models.ts` rebuilds the
file paths:

- **Monsters** map by game ID: `emmodel/emNN.pac` is the monster whose
  `data/monsters` record has ID NN, under its `data/strings` name. IDs
  without a monster page
  (Veggie Elder, Poogie, ...) are skipped. Each monster also gets
  `monsters/emNN.hitboxes.json` (see "Monster hitboxes"), which needs
  `overlay/game_task.ovl` and the `emNN.ovl` files in the unpacked
  directory; the log names any monster without one, and why. From the EU
  disc, with `eboot.bin` and `overlay/game_sub.ovl` too, each also gets
  `monsters/emNN.attacks.json` (see "Monster attacks") and, if it has any,
  `monsters/emNN.unused-motions.json` (see "Unused monster motions").
- **Weapons** need `eboot.bin`: each blademaster/gunner table entry, indexed
  by the game ID the site's weapon record carries, holds the model
  ID of its `weapon/weNNN.pac`. Verified on an EU EBOOT: all 1,500 weapons
  with a page get a model whose `modelToWeaponType` matches the page's type,
  and renders match the site's weapon images.
- **Armor** needs `eboot.bin` too: each armor entry holds a male and a female
  model ID into `player/{m,f}/<folder>/`, read from the same per-slot
  arrays as `src/tables/armor.ts` (see `src/tables/armor-models.ts`). Each
  slot's highest model IDs are exactly the last files in its folder.

Monster motions go next to the models as `monsters/emNN.motions.bin`
(`src/models/motion-pack.ts` has the layout): gzip of the clips as
delta-coded s16 keys, at a looser tolerance (0.5 degrees, 0.1 units), since
glTF's per-track JSON outweighed the key data (about five times the size as
glTF animations; 22.7 MB for all monsters like this). Monsters that share a bank share a
file: the `.glb` names its own in `asset.extras.motions`. Skinning grew the
83 monster models from 6.0 to 7.0 MB. The site's viewer
(`apps/blacksmith/src/lib/motions.ts`, `ModelViewer.tsx`) plays them in
place (the hips keep their horizontal bind position), loops a looping
motion from its loop start as the game does (1,847 of the 3,334 looping
motions have a lead-in before it), and holds the bind pose while hitboxes
show, since those are placed in bind-pose space. A model waits up to 1.5 s
for its motions so it first shows posed, and shows still if they're slower.

Each run replaces the categories it could export and keeps the rest of the
previous manifest, so a run without `eboot.bin` keeps weapons and armor.

### Hunter

`export-site` writes a hunter for the weapon and armor pages' viewer to
`public/models/hunter/` (1.5 MB in all, 245 two-piece weapon models grew by
63 KB). Needs only `player/` and `motion/` from the
unpacked directory; the log says `no hunter: ...` if it can't.

| File                      | Size      | Holds                                                            |
| ------------------------- | --------- | ---------------------------------------------------------------- |
| `hunter.glb`              | 57 KB     | Male Battle armor set and face, skinned to the player skeleton   |
| `hunter-bare.glb`         | 48 KB     | Male hunter in the clothes under armor, with face and hairstyle  |
| `hunter-bare-female.glb`  | 45 KB     | The same for the female hunter, on the female skeleton           |
| `common.motions.bin`      | 0.9 KB    | The sheathed standing motion, from `plcom_tbl.bin`               |
| `wNN.motions.bin`         | 92-196 KB | Every motion of weapon class NN                                  |
| `look/<s>_faceNNN.glb`    | 1 MB all  | Each face and hairstyle (`<s>_headNNN.glb`), for the look picker |
| `skin/<s>_<tone>_<k>.png` | 64 KB all | Each skin tone's images                                          |
| `look.json`               | 2 KB      | What the look picker offers, by sex (`SiteLook`)                 |

- **Skeleton.** 21 bones (`src/models/hunter.ts` lists them), T-pose, origin
  at the hips, left +X, facing +Z. Bones 0-8 are part 0 and 9-20 part 1.
- **Motions.** `motion/plcom_tbl.bin` and `motion/wNN_tbl.bin` are the same
  bank format as a monster's (`motion.ts`), but their tables pair by motion
  group: table 2g moves the 9 lower bones and 2g + 1 the 12 upper bones of
  group g. Weapon files have 3 groups, `plcom` 5. `buildPlayerClips` numbers a
  clip's slot group x 1000 + slot, in the same `MHM1` pack as monsters. Files
  run in the game's weapon class order: 00 great sword, 01 heavy bowgun, 02
  hammer, 03 lance, 04 sword and shield, 05 light bowgun, 06 dual blades, 07
  long sword, 08 hunting horn, 09 gunlance, 10 bow. Slot 1 of group 0 is the
  drawn stance in a weapon file and standing with the weapon away in `plcom`.
  The disc has no names for the rest: the site calls groups 0-1 "Move" and the
  others "Attack", which is a guess from what they look like.
- **Armor.** Each piece has a partial skeleton and sits in that skeleton's
  bind pose; helmets are in `player/<m|f>/hair/`, then `body`, `arm`, `wst`,
  `reg`. `composeHunter` moves each vertex by the distance between its bones'
  places in the piece and in the player, and remaps the palette to player
  joints through `ARMOR_JOINT_MAPS`, copied from `MODEL_JOINT_MAP` in
  tclamb/mhp2g-decomp (`player_manager.joint_map.cpp`).
- **Weapons.** A weapon's `.ahi` has one root per piece the game moves apart:
  the main weapon, then a shield, second blade, quiver or scabbard. `export-site`
  groups the mesh by root, and a weapon with more than one gets a `part_<n>`
  node per piece.
- **Open.** Where the game puts a weapon isn't decoded. In hand, weapons sit in the fist (the middle of the gauntlets' hand vertices), gripped along the wrist joint's Z axis. The great sword, long sword, hammer and hunting horn are the right hand's (it draws and sheathes them alone), but while both hands hold one the right fist stays on the left fist's Z axis at a set distance (53, 62, 79 and 42) in most frames, turning about it, while the left fist wanders in the right's frame. So the viewer moves these to the left fist, along that axis, whenever the right fist is on it, and back to the right fist (in the place they share in the drawn stance) when it isn't. The fists don't say how far round its length a weapon is turned: these take the roll the right fist's own frame gives them, as one-handed weapons do, which matches the game for the Ravager Blade. Bowguns are in the right fist, turned so the stock reaches the left fist in most frames. All of this is a fit to the motions, not read from the game; at the end of a sheathe the weapon is still in the hand, since when the game moves it to the back isn't known. On the
  back they're placed by eye (`WEAPON_MOUNTS` in the site's `src/lib/hunter.ts`),
  so a sheathed weapon is only roughly where the game has it. Weapons are
  shown on the male hunter only.
- **Skin.** Some armor materials index past the end of their package's
  own `.TMH` images: the parts that show skin (thighs, hips, a neck). The
  disc keeps four skin tones per sex outside every armor package,
  `player/<m|f>/skin/<m|f>_skin000-003.tmh`, so `export-site` puts the first
  tone's images after each piece's own (`src/models/skin.ts`), for armor and
  the hunters alike, and marks each material drawn with one with its index
  (material `extras.skin`), for the site to swap in another tone. That index mapping is inferred from the file layout,
  not read from game code: the export lists any armor model whose materials
  it still can't texture. (`composeHunter` also used to let such an index
  fall onto the next piece's textures; each piece's textures are now mapped
  one by one.) The `models` subcommand doesn't add skin.
- **Face and hair** (`src/models/look.ts`). Faces are
  `player/<m|f>/face/`, a two-bone skeleton (root, head) drawn on the head
  joint; hairstyles are `player/<m|f>/head/`, built like helmets (helmet
  model 0 is hairstyle 0), and the game draws one when no helmet is worn.
  Hair textures are grey, tinted by the player's hair colour; the hunters
  use face 0, hairstyle 0 and a dark brown on the hair's material 0 (every
  hairstyle on the disc has its hair there, and at most a small tie or
  ornament on material 1; which materials the game tints isn't decoded).
  Some helmets hide all of the face, or its material 0, where it would show
  through: a table by helmet model in the EBOOT, copied from
  `BODY_MODEL_MATERIAL_MASKS` in tclamb/mhp2g-decomp
  (`player_manager.material_masks.cpp`) as `FACE_MASKS`. Each hunter's own
  helmet's mask is applied at export, and the table is written into
  `look.json` for the helmets the site puts on.
- **Look** (`exportLook`). A save's hunter has a face, hairstyle, hair
  colour and clothes (`UserData` in tclamb/mhp2g-decomp's `game_sys.hpp`;
  the site's save worker reads them). Each face has a skin tone
  (`FACE_SKIN_TONES`), and the clothes are armor models picked by clothing
  and tone (`CLOTHING_MODELS`, from `player_manager.skin.cpp`): the same
  clothes in four models, the skin drawn into each one's own texture.
  Clothing 2 at tone 0 is model 0, the bare hunter's. `export-site` writes
  every face and hairstyle placed on the player skeleton like armor, tagged
  by part (a face's `FACE_PART` + material, a hairstyle's hair
  `HAIR_PART`, 7, undyed), every clothing model with the armor, the skin
  tones as PNGs and `look.json`, so the armor viewer can dress its hunter
  as a player picks or as a loaded save's hunter looks.
- **Bare hunter.** Each armor slot's model 0 (`m_body000.pac` and so on) is
  what the hunter wears under armor; female-only pieces use it as their male
  model. `hunter-bare*.glb` are those, with the face and the hairstyle in
  the helmet's place.
- **Wearing armor.** The armor pages' viewer puts a piece, or its full set,
  on the bare hunter of its sex in place of the pieces of their slots (the
  site's `src/lib/hunter-armor.ts`), and hides the face as the helmet's mask
  says. Each primitive of the hunters names its slot (`extras.part`, the
  index in `HUNTER_ARMOR`), or for the face, `FACE_PART` (5) plus its
  material, or for the hair `HAIR_PART`; a piece with several textures has
  a primitive for each.
  Every armor piece has its own partial skeleton, and pieces of a slot don't
  all sit alike in theirs (the Giaprey Helm is modelled 12 units higher than
  the Battle Helm). So `export-site` places each armor model on its sex's
  player skeleton (the default leggings'), as `composeHunter` places the
  hunter's pieces (`armorToGlb`), and stores each vertex's player joints and
  weights as `_JOINTS_0` and `_WEIGHTS_0` (`jointWeights` in `gltf.ts`;
  renderers ignore them). The site skins those to the hunter as they are. A
  bone past the slot's joint map (a helmet's hair) rides with its nearest
  mapped ancestor; a piece that still can't be placed is logged and left in
  its own skeleton's place, where the site can only guess. The female hunter
  plays the motions built on the male skeleton.
- **Posed weapon bones** (`models/weapon-pose.ts`). Some weapons skin
  pieces to extra bones that the game moves at run time, and no motion file
  animates them: the Ravager Blade's (`we012`) claws are weighted 0.87/0.13
  to bones 1 and 3 and lie inside the blade in the bind pose. Skinning
  (EU 0x088641C0, 0x08860648, drawWeight 0x088646F0) is chain · inverse of
  the AHI bind, so a bone left alone skins to the identity; the player's
  per-frame code sets some binds by weapon class first. The eboot's copy
  (vtable slot 8, 0x088D3F68) runs in town, where weapons are always away:
  great swords and long swords get bone 2 = diag(1, 1, 0.73) and bone 3 at
  rest. The quest copy is in `game_task.ovl` (EU 0x9A932C0, great sword and
  long sword case 0x9A93F0C) and reads whether the weapon is drawn (player
  flag 0x410 bit 3): drawn, bone 2 is at rest and bone 3 = diag(2.6, 1, 2.5)
  at its own translation, which throws the claws out of the spine. Draw and
  sheathe motions animate between the two with keyframe tracks in the
  eboot's data (bone 3's x goes 1, 3.15, 2.6 while drawing). A JP save state
  with the Ravager Blade drawn has exactly that bind on bone 3 and bone 2 at
  rest. The export bakes the drawn pose into great swords' and long swords'
  meshes (11 great sword models have pieces on bone 3: the Ravager,
  Lacerator and Tactical Blades' claws, the Serpentblades' fins, the Tigrex
  swords' spikes, the Ceanataur blades' claw) and writes the sheathed pose
  as a morph target named `sheathed` (float offsets, `extras.targetNames`),
  unrotated bones only. The site's hunter viewer turns the target on for
  sheathed motions; a weapon shown alone stays drawn. Other classes
  aren't posed: the lance's drawn bone 2 and the hammer's bone 3 (outside a
  charge) are at rest, while the gunlance, bow and bowguns turn bones in
  ways not decoded yet. The per-model joint interpreter (0x088CF2C8, records
  keyed by model id at 0x089B07B4) animates other models and isn't applied.

## Emit layer

`src/emit/*.ts` maps the raw structs from `src/tables/` onto the exact
`data/*.json` schema shapes (`data/schemas/*.json`). `emit/index.ts`'s
`emitAll(reader)` runs every module and returns a `{ "<path relative to
data/>": <schema-shaped content> }` map; `writeEmitOutput(outDir, output)`
persists that to disk. `src/cli.ts`'s `extract` subcommand runs this (plus
`emit/quests.ts`, see "Quests" above) end-to-end — see "Usage".

Derived-value rules confirmed against a real decrypted JP EBOOT + the
committed `data/` files (see `src/emit/common.ts` and each module's own
derivation notes for specifics):

- Display rarity = raw rarity + 1; low/high/g-rank buckets at rarity 5/8.
- Create/improve cost = raw sell price ÷ 2 (rounded), only set when a real
  `EquipCreate`/`EquipUpgrade` recipe exists for that item.
- `EquipCreate.equipId` (not the entry's own array position) is the item's
  true index — recipes are grouped by `equipId` before lookup; a second entry
  for the same `equipId` is an alternative recipe.
- Weapon attack = raw attack × that weapon class's modifier ÷ 100; element/
  status values are raw × 10.
- The 15 dual-element dual blades (Twin Nails, Ultimus Celestials, …) have
  no element in their own struct. Both elements come from `WepDualAttr`
  (`src/tables/dual-attributes.ts`), keyed by `WepBMID`. Its element type
  is the `EleBitFlag` bit flag (Fire `0x10`, Ice `0x80`, Poison `0x02`, …),
  not the struct's single-element enum. Elements are emitted in stored
  order. All 15 match the site's values; the site listed 5 of them the
  other way round (Firestorm, Volcanic Storm, Twin Nails, Twin Nails+, Fire
  and Ice), and `build-data` now writes the disc's order.
- Material `type`/`color` (e.g. "ore"/"gray") aren't derivable from the
  disc at all — they're presentation metadata, supplied by the
  `src/overlay/materials.json` overlay (generated once from the committed
  `data/` files; see git history).
- Decorations are emitted in the game's crafting list order: the order of
  their first recipe in the `EquipmentCreate` decoration section.

Known gaps and approximations, tracked in
[#38](https://github.com/vallode/mhfu-blacksmith/issues/38):

- **Armor `sex`/`hunter_type`** come from `ArmorValue.HunterType`, a bit
  field (1 male, 2 female, 4 Blademaster, 8 Gunner). Matched by game ID on
  the EU disc, it agrees with all 2080 committed values of each. An earlier
  check that found no correlation predates
  [#61](https://github.com/vallode/mhfu-blacksmith/pull/61), when every slot
  read the next slot's array.
- **Armor max defence** (`max_defence`, `max_defence_pre_ukanlos`,
  [#10](https://github.com/vallode/mhfu-blacksmith/issues/10)):
  `ArmorSphereCaps` is seven cumulative max levels, one per upgrade tier
  (Armor Sphere, +, Hard, Heavy, Royal, True, True after Ukanlos; the
  armor sphere `EquipUpgrade` entries use the True Armor Sphere for the
  last two). Defence = base + 2 per level above 1. The +2 isn't in a table
  near the armor or upgrade tables; it's the community figure, checked
  against the Hunter's S (Blademaster) set (190 → 540), the Ukanlos
  Blademaster series (LV2 102 → LV9 116) and the Kirin (Blade) set (LV12
  66). See `src/emit/armor.ts`. `extract --raw` writes every armor struct
  (bytes and decoded fields) to `raw/armor.json`.
- **`hr`/`elder`** armor unlock requirements aren't in `ArmorValue` and no
  unlock table was found; both stay as committed and are optional in the
  schema. What the smithy lists goes by key materials instead: each
  `EquipCreate` entry has a byte per craft slot (+20), and the game lists
  the entry once the hunter has found every key (creatable, EU
  0x0885DFA0; Whetstone's `blob/smithy-check.h` has the whole check).
  Armor's `create_mats` carry them as `"key": true`. On the EU disc 2,036
  armor recipes key their first material, 75 their first two, and 45 have
  none (the ones the smithy always lists).
- **Sharpness** uses a reach-threshold model over `SharpnessTable`. Each
  weapon class has its own run of 8 entries, found through the table's
  `PTR[11]` (one pointer per `WepTypeID`): great sword and long sword start
  at entry 0, hammer and hunting horn at 8, lance and gunlance at 16, sword
  and shield at 24, dual blades at 32. `sharpnessId` indexes from there
  ([#31](https://github.com/vallode/mhfu-blacksmith/issues/31)). `extract
--raw` writes the table, pointers and per-weapon sharpness fields to
  `raw/sharpness.json` (numbers only).
  It also writes every weapon value struct (bytes and decoded fields, with
  the weapon's name and type) to `raw/weapons.json`.
- **Gunner details** ([#32](https://github.com/vallode/mhfu-blacksmith/issues/32),
  `src/emit/gunner.ts`, `src/tables/gunner.ts`):
  - Bowgun ammo: `BulletCharge` picks the `BGShotTable` row, whose 32
    capacities follow `ShotCoat` bit order. An ammo type whose
    `ShotCoatings` bit is clear shows 0.
  - `Reload` 0–4 is VerySlow, Slow, Normal, Fast, VeryFast. On bowguns
    `RecoilCharge` 2–5 is Moderate, Light, Weak, VeryWeak (only these
    occur).
  - `max_attack` adds the gun's last power barrel level
    (`BGModLevel.Attack_Inc` of mod type `RangedPhysxTbl`, 50 for all four
    types) before the class modifier. `BGModTable` is four pointers to
    five levels each, not the 4 × 5 pointers the vendored pattern declares.
  - Rapid fire is a table the vendored pattern doesn't have:
    `{ u32 WepGunID, u32 flags }` pairs ending at 999, 0x40 bytes after
    `BGModTable`. Its 22 flag bits have their own layout
    (`RAPID_FIRE_BITS`). Four pairs of bits are variants of the same ammo
    that the site doesn't distinguish. `rapid_fire` is a list of
    `{ name, level }`, named as the gun's ammo lists name the ammo
    (`Flame S`, `ThunderS`, `RecovS`, `PoisnS`), with `level` only for ammo
    that has several.
  - Bows: `BulletCharge` picks the `BowChargeTable` row and
    `RecoilCharge + 1` (at most 4) is the number of charges shown.
    `ShotCoatings` bits 1–6 are the coatings and bits 7–9 the poison,
    paralysis and sleep coating bonuses, which the site writes as
    `elements` (`{ "name": "Poison", "attack": "Add" }`).
  - Bowguns get no `coatings` field. The ammo lists already show which ammo
    a gun can load.
  - `extract --raw` writes these tables and every `WepGunValue` field to
    `raw/gunner.json`.
- **`bonus`** on every weapon is the struct's `Defense` byte (the defense it
  adds), written `"+N"`, or `"N"` for bowguns as the committed files do
  ([#32](https://github.com/vallode/mhfu-blacksmith/issues/32)).
- **Gunlance `shelling`** is `NoteGLType`: type `n % 3` (Normal, Spread,
  Long) and level `n / 3 + 1`.
- **Hunting horn `notes`** are `NoteGLType` as an index into a 20-entry
  table of three-note sets in the EBOOT. Each byte is a note colour:
  1 `w`, 2 `p`, 3 `b`, 4 `y`, 5 `r`, 6 `g`, 7 `a`. The table isn't in the
  hexpats. It was found with `extract --raw`'s `raw/melodies.json` (EU file
  offset `0x1b63cc`) and is located by its shape (`src/tables/horn.ts`).
- **Hunting horn `melodies`** come from a song table in `game_task.ovl` (EU
  file offset `0x1aca38`, also located by shape): 4 bytes per song, notes
  last-played first and zero-padded, then one effect ID byte per song. A
  horn's melodies are the songs that use only its three colours, in table
  order. Three songs (w-w, p-p, y-y-y) store one extra note flagged `0x80`.
  It is dropped, which gives the site's combo for all three. **Effect
  names, descriptions and durations are not read from the disc.** They are
  a hand-made overlay keyed by effect ID (`src/overlay/melody-effects.json`),
  carried over from the old site's melody file, whose source wasn't
  recorded. Each of the 42 effect IDs matched exactly one site effect name.
- **Affinity** for blademaster weapons is `WepBMValues.Affinity` plus a
  bonus for sharpness: +5 when `sharpnessAmount` is 4 and +10 when it is 5
  or 6, on positive affinity only (`blademasterAffinity()` in
  `src/emit/weapons.ts`, [#33](https://github.com/vallode/mhfu-blacksmith/issues/33)).
  The rule comes from correlating every raw struct with the committed
  values, not from the game's code. Gunner affinity is the raw value.

## Quests

`src/quests/discovery.ts`'s `readAllQuests(dataBinFiles, region)` decrypts
and parses every real quest file (`listQuestFiles()` filters `DATA.BIN`'s
564 `mission_jpn/*.mib` entries down to the 551 real `m#####.mib` quests,
excluding the 13 `level*.mib` files, which are the quest board, not
quests: see "Quest text"). `src/emit/quests.ts`'s `emitQuestsFile(parsedQuests)` then maps
them onto `data/quests/{village,guild,training-school,treasure-hunting}.json`
(and the downloadable quests onto `event.json`/`challenge.json`: see
"Downloadable quests")
(schema: `data/schemas/quest.schema.json`) — the first `data/` category this
pipeline designed from scratch, since (unlike weapons/armor/monsters/
decorations) no such schema existed before this. All 551 real quests parse
on both the JP and EU discs. Unused slots, whose every text field is one
placeholder literal, are dropped: `"**********"` on JP (`m50001`-`m50003`,
0 zenny fee, 1 zenny reward) and `"none"` on EU (those 3, plus
`m40001`-`m40008`: 0 zenny fee with real monsters and rewards, but no text
in any language). The EU disc leaves 540 emitted: village 148, guild 338,
training-school 47, treasure-hunting 7.

**The `hub` comes from the quest ID** (`questHub`). The disc numbers quests
in blocks, one per board and star level: `1`-`10` and `101`-`109` Guild Low
Rank ★1 and ★2, `1xxx`/`2xxx`/`3xxx` Guild Low (★3-★5) / High (★6-★8) / G
Rank, `4xxx` Treasure Hunting (client always "Treshi"), `10xxx`/`11xxx`
Village (★1-★6, then ★7-★9; many from the "Pokke Village Chief"),
`20xxx`-`22xxx` Training School (client always "Instructor": Basic
Training, weapon Mastery, then Subjugation Training), and `30001`-`30090`
the 90 identical "Gathering - Snowy Mountains" copies, kept on Guild Low
Rank. The Monster Hunter Wiki's Guild Hall list has all 19 of the Guild's
★1/★2 quests with the disc's fee, reward, locale and client. Many share a
title and client with a Village quest (`2` and `10105` are both "Reckless
Bulldrome Hunter" for the "Troubled Father"), but pay 12x their fee like
every Guild quest, where the Village pays 6x. Their header rank is 0, so
they are emitted as `low-rank`, the board they're on. Some appear once a
prerequisite is cleared (`109` "Attack of the Rathian", 250z / 3000z in the
Jungle (Day), after `10203` "Shadow in the Snow"). The disc doesn't say
what unlocks a quest, so the prerequisites we know are hand-entered in
`src/tables/quest-prerequisites.ts` and emitted as `requires` (the quest ID
to clear first, else null).

**`scales_flinch`** is the header quest type's `0x20000000` flag: with it
the game scales flinch thresholds by the large monsters' `multipliers.status`
(see "Monster breaks"). It is on the Guild's G-rank quests and some of the
Village's and Training School's, not on the Guild's high-rank quests.

**`urgent`** marks the 22 Urgent Quests, which unlock the next star level.
They are hand-entered in `src/tables/urgent-quests.ts` from the Monster
Hunter Wiki's "MHFU Urgent Quests" category, matched to quest IDs by title,
fee and reward; the disc's own flag, bit 25 of the header's quest type, marks
the same 22.

**`key`** marks the key quests (77 on the EU disc), bit 26 of the header's
quest type: the ones the quest counter's card marks, and that a star needs
cleared before its Urgent Quest shows. Left out on other quests.

**The `rank` is `questHeader.Rank`'s tier**: 1/2/5 are low/high/G rank,
and 0, 3 and 4 have none (except the Guild's rank-0 ★1/★2 quests, emitted
as low rank). It is not the board: an earlier version read the hub from it
and filed the Village's `10xxx`/`11xxx` quests (rank 1/2, like the Guild's)
under Guild, and `1`-`109` plus the Basic Training and Mastery quests
(rank 0) under Village. `map` is resolved through a small hand-transcribed
table (`src/tables/quest-maps.ts`) sourced from `quest.hexpat`'s own inline
comments — the only place any vendored source names these IDs.

**Quest board text follows the disc.** The JP disc points every language
slot at the Japanese text, so a JP run gives Japanese `title`/`goal`/
`fail`/`details`/`client`. The committed `data/quests/` comes from the EU
disc, whose text is English. Every other quest field is in English,
named by ID as equipment is.

### Downloadable quests

The Event Quests (`60xxx`) and Challenge Quests (`61xxx`) were never on a
disc: not the EU or JP retail `DATA.BIN`, nor FUComplete's. Capcom handed
them out online, and the game kept each download in one of six slots in
the save (`MHP2NDG.BIN`, game layer decrypted: `0x142300` onwards, `0x6810`
bytes a slot, each wrapped in `QuestCipher` with the quest's file name,
`m60035.mib`, after it). `extract --dlc <source>` and `locales --dlc
<source>` add them, emitted as `data/quests/event.json` and
`challenge.json` (`hub` `event` and `challenge`). Without `--dlc`,
neither file is written, so `build-data` leaves the committed ones alone.

`<source>` (`src/quests/dlc.ts`) is either a directory of `.mib` files,
plain or `QuestCipher`-wrapped, or a CWCheat file that writes them into
memory. The committed data comes from `Event-via-Code/ULES01213.ini` in
[viciousShadow/MH-PSP-DLC](https://github.com/viciousShadow/MH-PSP-DLC),
an archive of the PSP games' DLC: every MHFU quest (28 Event Quests, 14
Challenge Quests) under `_C0 <DLC MHFU=<id>>` headings, and every MHP2G one
(38 and 14, Japanese) under `<DLC MHP2G=<id>>`, as runs of 32-bit writes.
A run is the plain `.mib`, except that every Event Quest carries ID 60038:
the cheat swaps a quest into Twin Terrors' download slot. With the
heading's ID put back, the six Event Quests in a 2010 EU save match the
cheat's byte for byte. A JP run reads the MHP2G sections.

Ten Event Quests came out only in Japan (`60001`-`60009`, `60036`), most of
them magazine tie-ins that give the Famitsu, Dengeki, Pirate J and Magazine
Tickets. `extract --dlc` with a cheat file adds them to an EU or US run too
(`readJapanOnlyQuests`), marked `japan_only`. They have no official English
text, so theirs is translated by hand in `src/overlay/japan-only-quests.json`.

Event Quests number their stars like the Guild (★9-★11 are G★1-G★3) and
use its rank tiers. Challenge Quests are rank 0, 3 or 4, like Subjugation
Training, with Training School loadouts (`arena_sets`).

### Clear points

The header's u32 at `0x3c` (the hexpat's `HRPSuccess`) is the points a
clear earns, emitted raw as `clear_points` on every quest. On the EU disc
it grows with the stars (120 for quest 1, 3000 for `3233` "Absolute Zero")
and is 0 on every gathering quest and the Basic Training quests. On the
Guild's boards they are Guild Points (MHP2G's HRP): the result-screen
strings in `_unindexed/4776.bin` run "<Quest Exp Points>", "Bonus Points",
"Lost Points" and then "Current Guild Points:". The Village's result screen
converts the reward into Pokke Points instead ("Reward Ttl/Pnt Convert",
"Current Pokke Points:"), and the Training School has its own ("Training
School Points Earned"), which is also where the Challenge Quests come from
(client "Instructor" on 10 of the 14). So the site shows `clear_points` as
Guild Points only on the Guild and Event boards. What the Village and
Training School values do in game isn't confirmed.

The u32 at `0x40` (`HRPFailure`) is 15 on every quest with clear points
and 0 on the rest (but the unused `m50001`-`m50003`, 0 and 15). It may be the points a faint costs ("Lost Points" sits
next to "<Fainted:%1dTime(s)>"), but that isn't confirmed, so it isn't
emitted.

### Reward tables

Each quest has a `RewardTBL[]`: 8-byte entries of `Unkn1` (u16), `Unkn2`
(u16) and a pointer to that table's items. Every table's chances sum to
100%. `emit/quests.ts`'s `classifyRewardTable()` turns the two raw fields
into `kind`, `draws` and `condition`. The evidence is all 837 tables of the
551 EU quests, from `extract --raw`'s `raw/quests.json`:

| `Unkn1`         | Tables | Where                                                                                                                                                 | Emitted as                                |
| --------------- | -----: | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `0x8000`        |    544 | Once per quest and always first, on every quest except Treasure Hunting                                                                               | `kind: "main"`, `draws: Unkn2 >> 8`       |
| `0x8001`        |    101 | After the main table: one per large monster on multi-monster hunts, holding that monster's material ×2-3; Commendations on Fortress and Rajang quests | `kind: "extra"`, `draws: 1`               |
| `1`             |     38 | Elder dragon "Slay" quests (Kushala Daora, Teostra, Chameleos, Fatalis, …)                                                                            | `kind: "conditional"`, `condition: 1`     |
| `0x28`-`0x32`   |      6 | Training School "Exercises" quests (40/43/45/50, rising with stars)                                                                                   | `kind: "conditional"`, `condition: <raw>` |
| `0xf9`-`0x101`  |     50 | "Survive until Time Over or Deliver the Paw Pass Ticket" quests, 5 tables each (`0x101`, `0xff`, `0xfd`, `0xfb`, `0xf9`)                              | `kind: "conditional"`, `condition: <raw>` |
| `0x10c`-`0x119` |     98 | Treasure Hunting, 14 tables each (`0x119` down to `0x10c`), in place of a main table                                                                  | `kind: "conditional"`, `condition: <raw>` |

What's known and what isn't:

- `Unkn2` is 0 on every table except main tables, where it is `N << 8` with
  N = 4 (187 tables), 5 (253), 6 (89), 7 (3; a download has 8), or 0 (one, Hypnocatrice
  Training). N tends to rise with the quest's stars. It's emitted as the
  main pool's `draws`, the draws that always happen (see the reward roll
  below).
- `draws: 1` for extra tables follows from each one being a single
  100% pool tied to one monster (or one Commendation reward).
- What triggers a conditional table is in the game's reward roll, EU EBOOT
  `0x0886F894` (read from its code, not played). It walks the tables in order
  and stops at 16 items:
  - `1`: at least one of the quest's large monster slain. Four items, then a
    fifth and a sixth at 22/32 each, the sixth only after the fifth.
  - `0x24`-`0x35`: cleared in under so many minutes, time limit less time
    left: 1 to 15 for `0x24`-`0x32`, then 20, 25 and 30 (`0x089A822C`). Only
    the first of these that is met pays. One item.
  - `0xf8`-`0x10b`: at least `value - 0xf7` slain, so 2, 4, 6, 8 and 10 on
    the Paw Pass quests. One item for every tier met.
  - `0x10c`-`0x119`: at least so many Treasure Hunting points, both hunters'
    together, from a row of 14 per quest (`0x089A7D1C`, quests 4001-4007).
    One item for every tier met.
  - Any other value isn't checked: its table always gives one item. No quest
    has one.
- The downloadable challenge quests (`61001`-`61014`) have clear times too,
  `0x25`-`0x34`; the table above is the disc's quests only.
- "Slain" is the quest object's count at `+0x29C`, summed over the first
  large monster's species group (`0x0884FC94`: a Kut-Ku and its Blue one
  count together). Captures have a count of their own (`+0x350`), which this
  doesn't read, and a repelled elder dragon is in neither.
- These values are kept raw in `condition`, and `draws` is null. The site
  names them (`rewardCondition` in `apps/blacksmith/src/lib/quests.ts`).
- The same roll draws the main table `N` times, then again up to ten times in
  all while a chance holds: 22/32, or 26 with Good Luck's skill (`0x90`), 29
  (`0x91`), 16 (`0x92`) and 8 (`0x93`). Two of the Felyne Kitchen's skills
  (19 and 20) can add one sure draw. The first draw is always the table's
  first item. Quests with arena sets (Training School and challenge quests)
  draw it four times, whatever `N` is, and no more.
- MHFU has no subquests, and the header has no subquest fields. No
  community documentation of this layout was found (`quest.hexpat` names
  the fields `Unkn1`/`Unkn2`).

**Other derivations:** `time_limit_minutes = timeLimit / 1800` (confirmed
exact — no remainder — against every real sample checked, e.g. quest ID 1's
raw `90000` -> 50 minutes). `target` is null when there's no single hunt/
capture objective (`targetNum === 0`, or `targetId` doesn't resolve to a
real monster — e.g. Treasure Hunting quests reuse this field for something
else entirely, with real values like 928 far outside `emID`'s 90-entry
range). `small_monsters` is one row per species: `max_quantity` is the most in any
single zone, `total_quantity` the sum over the quest's zones. `SmallMonIndex`
frequently points several entries at the same records (confirmed on real
data), so a table at an address already seen for that zone is counted once. A spawn with quantity 99 (554 records; the rest top out at 20) is not counted and sets `endless`; `large_monsters`
is deduplicated the same way for exact-duplicate `(monster, quantity, power)`
rows. Each large monster's `multipliers` are its stat multiplier row (see
"Monster overlays").

Both lists also carry `spawns` when `src/tables/map-layout.ts` can place
them (EU): each spawn record's `area` and pixel on the quest's area map.
Large monster records have a stage ID (`+8`) and position (`+32`, `+40`);
small monster records get their stage from their `SmallMonTable` and have
the same position fields. Points the map doesn't draw (the Tower's maps,
off-art areas) are left out, so a monster can have no `spawns` even though
it spawns in the quest. The site's Map tab draws them as markers.

Training School quests also carry `arena_sets`, the loadouts the hunter
picks from (see "Arena sets" below). `QuestScript` isn't emitted (see
"Quest script" below).

### Gathering points

`src/quests/gathering.ts` reads a quest's mining, gathering and bug
catching points, and `src/emit/gathering.ts` writes them, with the
fishing points below, to `data/gathering.json` (schema:
`data/schemas/gathering.schema.json`). randomfu's `gathering` shuffle edits
the same tables.

- **Layout** (`quest.hexpat`): the header's `GatheringLocTblPTR` (`+28`)
  points at one u32 per area of the map (the count depends on the map,
  `MAP_AREAS`), each to that area's 24-byte nodes (`f32 x, y, z, f32;
u16 table, u16 most gathers, u16 type, u16 fewest gathers`), ending at
  an x of -1.0f. `GatheringItemsPTR` (`+36`) points at the item tables:
  `{ u16 chance, u16 item }` pairs ending at `0xFFFF`. Every used table's
  chances add up to 100; item 0 is a draw that gives nothing, and isn't
  written.
- **Node type** (`+20`), from the items each type gives on the EU disc: 3
  holds the ores (mining), 4 the bugs, and 0 everything else (plants,
  mushrooms, bones, honey, eggs, ammo and barrel piles). No other value
  occurs.
- **Gather counts**: on all 19,130 EU nodes the u16 at `+18` is at least
  the one at `+22`, and both are 255 on the points that never run out, so
  they're read as the most and fewest gathers. Written as `most_gathers`
  and `gathers`, null for 255.
- **Areas**: index 0 is the Base Camp, then the map's numbered areas. Index
  0 has no points on most maps, and the numbered areas match the maps'
  (Forest and Hills has 12, its list 13). Some lists have a spare slot
  after the last area (Snowy Mountains, Desert).
- **Shared sets**: quests on one map and rank almost always have the same
  points, so `data/gathering.json` holds each distinct set once with the
  quests that use it: 87 sets for the 540 emitted EU quests. Most maps
  have one per rank, plus one for each Treasure Hunting or Training School
  quest there and a few gathering quests' own (Great Ore Discovery, A
  Mushroom Goldrush!, Mountain Herb Picking). Within an area, identical
  points are one entry with a `count`.

### Fishing points

`src/quests/fishing.ts` reads each stage's fishing tables from its
`overlay/stageNNN.ovl`, and `emit/gathering.ts` adds them as `fish` nodes
under the area whose stage the map's stage list names.

- **Layout**: six tables of `{ s8 weight, u8 fish }` pairs end at weight
  -1, and the stage's pointer list points at each in `MissionRankId` order:
  EASY, LOW, HIGH, TREASURE, TRAINING, G. Fish weights add up to 100, so
  they're the chance per catch. `FishId` maps to the item IDs in
  `data/items.json`; fish 0 (nothing) isn't written.
- **Finding it**: the pointer list moves between stages, so it's found by
  shape: six pointers into the overlay, then a zero word, each to a table
  whose weights add up to 100. A stage with no fishing has no such list.
- **Areas**: the stage ID list `readMapGeometry` reads is the map's area
  order, so the same fishing spot is listed on every quest on that map and
  rank, as part of their shared points. Fishing points are always unlimited
  (`gathers` and `most_gathers` null).
- **Maps**: fishing interactables' positions aren't decoded, so fish nodes
  have no `positions` and don't draw on the area maps. Their item pages
  still list the map, area, rank and chance.
- **Pokke Farm**: the farm stage (`stage046.ovl`) has the same six-table
  pointer list, but its first three are the Fishing Pier's levels. The
  Casting Machine is a 19-row `{ u16 item, u8 chance, u8 amount }` table
  in `game_sub.ovl`, found by its shape and 100 total. `emit/farm.ts`
  writes both to `data/farm.json` as `fishing` points; their per-restock
  counts aren't known, so those are null.

### Area maps

`src/tables/map-layout.ts` works out where a gathering point or monster
spawn sits on the map, and `emit/gathering.ts` writes it as `positions` (one
pixel per point) and the layout's `texture`; `emit/quests.ts` writes the
monsters into each quest's `spawns`. The formula is the one the map screen
draws the player's arrow with (EU EBOOT, around `0x8843358`), for x and z
separately:

```
pixel = (local + stageOrigin) * zoom / size * 150 + (1 - zoom) * 76
```

| Table                                     | Where    | EU           | JP           | Layout                                  |
| ----------------------------------------- | -------- | ------------ | ------------ | --------------------------------------- |
| Map size, by quest map ID                 | EBOOT    | `0x0893887c` | `0x08935dc4` | `{ f32 width, f32 depth }`              |
| Zoom (1.0 or 0.9), by quest map ID        | EBOOT    | `0x08938a7c` | `0x08935fc4` | `f32`                                   |
| Stages, by quest map ID                   | game_sub | `0x09ce4708` | `0x09cdf678` | `{ u32 count, u32 pointer to u16 IDs }` |
| `Gamestage::stage_world_tbl`, by stage ID | game_sub | `0x09cdef40` | `0x09cd9eb0` | 32 bytes, starting `f32 x, f32 z`       |

- **Areas**: a gathering point's area index is its place in the map's stage
  list, so index 0 is the Base Camp. Stage IDs aren't in area order.
- **Textures**: `data-bin/cockpit/map<N>.tmh`, 160x160, named by quest map
  ID. Night maps reuse the day map's (16 uses 2, 18 uses 4, 21 uses 11, 31
  uses 30). `area-maps` writes every map texture the cockpit has, including
  the maps with no gathering points (the small arena, the Tower's floors),
  to `public/images/area-maps/`, so run it after `build-data`.
- **Not placed**: the Tower's maps (14 and 15) draw their floors on separate
  pages this formula doesn't reach. A few areas aren't drawn on their map
  at all (the Desert's 11th), so an area with no point on opaque art loses
  its `positions`.
- **Regions**: the JP addresses were found by searching the FUC disc's
  files for the EU tables' contents (`readMapGeometry` takes the region;
  Whetstone's node map uses both). `extract` still only places points for EU. On an EU disc it stops if the tables aren't where they
  should be or a texture can't be read, rather than write data without
  positions.

### Items

`src/emit/items.ts` writes each item's name, rarity, carry limit, price, icon
and colour to `items.json`, and `build-data` writes them into
`data/items.json` and `data/strings/en.json` by ID (`src/build/items.ts`),
adding any item the files lack and keeping a renamed one's old name as an
alias. The stats are from the EBOOT's item table (`src/tables/items.ts`).
`item-icons` writes the icons themselves (see below).

- **Names** (EU): table 1 of message file 19, indexed by ItemID
  (`src/strings/skill-item-names.ts`). 15 IDs are `dummy` on the EU disc
  (other releases' event tickets and items, 91–939): their committed names
  stay, as do `regions`, aliases and the Japanese names. On other regions
  `extract` takes the built-in names, which `build-data` ignores.

- **Layout**: 24 bytes per ItemID, the same layout as the decorations'
  table, which is entries 948–1116 of this one. The table runs on through
  the last ItemID, 1260 (treasure, Felyne and arena items); entry 1261 is
  unrelated data.
- **Rarity** (`+2`, u8) is 0-based like the equipment tables'. Before the
  disc, `data/items.json` had rarity from community lists on 1017 items: the
  disc agrees on 1016. The other is DragonslyrJewel (lists 5, disc 4, as in
  `data/decorations.json`).
- **Carry limit** (`+3`, u8): Potion 10, Whetstone 20, Pierce S Lv1 60, most
  materials 99. Normal S Lv1, which is unlimited, has 255.
- **Price** (`+12`, u32): the shops' buy price (see "Shops"). The u32 at
  `+16` is a tenth of it on items that can be sold (Herb 2z, Rathalos Ruby
  9700z) and 0 on the rest, likely the sell price; not checked on screen, so
  not written.
- **Icon** (`+5`, u8) is the item's shape: potions and drinks are 24,
  ores 27, jewels 43, shots 26. **Colour** (`+6`, u8) is its tint: Dragonite
  Ore is 2 (green), Eltalite Ore 1 (red). The byte at `+4` has flags (cooked
  meat and fish 1, charms 32) with no known meaning, so isn't written. Weapon
  records have no icon or colour field, and armor's `colorSeries` (0–3) is
  not this palette, so equipment keeps the site's own icons.
- **Palette**: 11 u32s (R, G, B, 1) by colour index: white, red, green, blue,
  yellow, purple, cyan, orange, pink, an empty slot no item uses, gray.
  Written as `colors` in `data/items.json`, and kept as the site's
  `--color-item-*` tokens (`scripts/validate.ts` checks they match).
- **Sprites**: the game looks an icon up in two u16 lists of 56 (24x24, then
  16x16; game code at vaddr `0x088303b8`), which index the UI sprite table
  (12 bytes: u16 x, y, width, height, two flags). The atlas is
  `cockpit/cock.tmh`'s first image, in grays the game tints with the colour.
  Shapes 0–38 are consecutive; 39 and up jump around, and shapes no item uses
  point at shape 33's "?". The addresses are EU's; `src/tables/item-icons.ts`
  has them, and JP's aren't known.
- `item-icons` writes each shape's 16x16 icon to
  `apps/blacksmith/public/images/item-<icon>.png`, skipping the shapes that
  fall back to the "?". The site draws them like its other sprites, tinted
  with the item's colour.
- The three placeholder IDs (`placeholder` in `data/items.json`) get no
  stats.

### Skills

`src/emit/skills.ts` writes `skills.json` (EU only), and `build-data`'s
`skills` target writes it into `data/skills.json` and the `skill` and
`skill_activation` strings by `SkillID` (`src/build/skills.ts`).

- **Names**: table 0 of message file 19. A tree's is at 806 + its `SkillID`,
  an activation's at 906 + its ID.
- **Activation table** (EU `0x089B7B60`, found by its first bytes): 7 bytes
  per tree, Paralysis (2) to Auto-Reload (99), ending in `0xFF`: the tree,
  then the activation at −20, −15, −10, +10, +15 and +20 points (0 for
  none). Each activation is written once, at the fewest points that give it.
- **Torso Up** (tree 1) has no row, as the code handles it; it is written
  with one skill, its own name, at 10 points.
- Trees keep the order of `data/skills.json`. Skills have no aliases, so
  `apps/blacksmith`'s `currentSkillName` (`src/lib/search-link.ts`) reads
  the spellings older links and saved forms used.

### Equipment names

`extract` writes `equipment-names.json` (EU only): every weapon's and armor
piece's name by ID, from tables 3 (melee), 5 (ranged), 7, 9, 11, 13 and 15
(helmet to leggings) of message file 19. The US disc's names are the same.
`build-data`'s `equipment-names` target renames the strings in
`data/strings/en.json` to them, keeping each old name as an alias
(`src/build/equipment-names.ts`); slots the disc calls `dummy` keep their
committed names. The other files `extract` writes name equipment from the
built-in table; `build-data` goes by their IDs.

A rename moves the piece's page on the site: `generate-data` redirects the
old address and the site reads saved picks under the new one
(`apps/blacksmith/scripts/lib/renamed-gear.ts`; commit the
`src/lib/renamed-gear.json` it rewrites). After a rename, also rerun
`locales` (it keys translations by English name, and keeps the old keys
until they're deleted) and check the model manifests
(`apps/blacksmith/public/models/manifest/`), which are keyed by name too.

### Built-in names

`src/strings/names-en.json` names every item, weapon, armor piece, skill
tree, monster and bow charge by ID, for code that has an ID and no name:
`extract`'s emitters, and Whetstone's and randomfu's hints and spoiler logs,
including on discs with no English (JP, FUComplete). `src/strings/names.ts`
reads it, in the browser builds through their `node:fs` shim.

`names` writes it from an unpacked EU disc (message file 19 and the EBOOT's
monster name table). Where the disc calls a slot `dummy` (other releases'
gear and items), `data/strings/en.json`'s name stands in, so rerun it after
renaming something there:

```sh
pnpm --filter mhfu-extract names
```

### Shops

`src/shops/shops.ts` finds the shops' stock in `overlay/lobby_task.ovl`,
and `src/emit/shops.ts` writes it to `data/shops.json` (schema:
`data/schemas/shop.schema.json`). Research scans in randomfu
(since removed) found the layout, and its `shops` shuffle edits it.

- **Layout**: each shop has a table of u32 pointers (ending in a 0 word),
  one per stage of the game, each to a list of u16 item IDs ending in
  `0xFFFF` or 0. Tables can share lists. `findShops` finds the table
  whose first list starts with the general store's opening items (Herb,
  Potion, Antidote, Whetstone), then the tables right before and after it.
- **Names**: the disc doesn't name the shops, so each table is named from
  what it sells: the village general store (opens with Herb), the Guild
  Hall store (opens with Potion), the Point Exchange (Armor Spheres,
  jewels and Pokke Tickets, bought with Pokke Points) and the peddler,
  whose lists are smaller pools of plants, bugs, fish and monster parts.
  On the EU disc each has 9 lists. The general store's and the Point
  Exchange's last lists are empty;
  the peddler's 6th and 7th are empty and its 8th and 9th are the Guild
  Hall store's last two.
- **Stages**: written as each item's list numbers (1-based, in disc
  order). The general store, Guild Hall store and Point Exchange only add
  items from one list to the next. What moves a shop to its next list
  isn't on the disc that we know of; it's presumably story progress.
- **Prices**: the item table's u32 at `+12` (`tables/items.ts`), which
  holds the general store's prices as the game's shop screen shows them
  (Herb 20z, Potion 66z, Whetstone 80z; randomfu's `KNOWN_PRICES`). Only
  those were checked on screen. The Point Exchange's Pokke Point prices
  haven't been found, so its prices are null.
- **The smithy's store** (`src/shops/equipment.ts`): the weapons and
  armor it sells outright, right after the item shops' tables (EU: lists
  at `0xa7e48`, table at `0xa86a8`). Each list is pairs of u16
  (category, ID) ending in a `0xFFFF` word, padded to 4 bytes; category 5
  is a Blademaster weapon (`WepBMID`), 6 a Gunner weapon (`WepGunID`),
  0-4 armor. The table has 18 u32 pointers and no 0 word after them:
  6 weapon lists (all the same 15 rarity-1 weapons), then two runs of
  6 armor lists. `findEquipmentStore` takes the first run of pointers to
  such lists that has an all-weapon list; every ID must be below its
  category's table size, so other tables of small numbers don't match. The armor categories are in
  the order of the EBOOT's armor arrays (leg, head, chest, arm, waist,
  `ARMOR_CATEGORY`): every list opens with the Mafumofu set, one piece of
  each. randomfu's `weapons` and `armor` shuffles edit the entries; the
  store isn't in `data/shops.json` yet.

### Gifts

`tables/gifts.ts` reads the items people hand over in town and
`emit/gifts.ts` writes `gifts.json`. All addresses are the EU disc's, and
other regions get no file.

**For clearing quests.** `lobby_task.ovl` (`0x09A5F200`) sends each person's
greeting on to that person's check by their ID (`[npc+0x480]`, jump table
`0x09B0EC28`). A check is a list of condition, save flag and action
(`0x09A95FB8`); the action's case (`0x09B0ECD0`) calls the give routine
`0x09A9F888(this, item, amount)` and sets the flag if the items fit, so each
gift is given once. The conditions are `game_sub.ovl`'s story step
`0x09C19080(n)` and switch `0x09C19580(n)`, which ask EBOOT `0x0884FE80`
whether a quest is cleared. The extractor reads item, amount and flag from the
code and runs each condition in the MIPS interpreter to see which quests it
wants.

| Person (ID)        | Check        | Gives                                                                                                   |
| ------------------ | ------------ | ------------------------------------------------------------------------------------------------------- |
| Village Chief (0)  | `0x09A98568` | Pokke Ticket ×1, ×2, ×4, ×8; Pokke Ticket+ ×2; Elder Thank You                                          |
| Smithy (3)         | `0x09A995A0` | Armor Spheres, from Armor Sphere to Tru Armor Sphere; Suiko, Akito, Battlefield and Lapis Lazuli Jewels |
| Peddler (4)        | `0x09A9ACA0` | Alchemy Guide; Hero of Kkto Bio; Hero of JumboBio                                                       |
| Guild Manager (14) | `0x09A9BBA8` | Pokke Ticket ×10; Pokke Ticket+ ×1, ×2, ×5; Elder Thank You and +; Commendations G and S                |
| Nekoht (31)        | `0x09A9E510` | Commendation ×3; Commendation G ×1, ×3                                                                  |

The IDs' names come from their own dialogue (`npc_04_02.pac` for the village,
`npc_02.pac` for the hall). Left out: the Guild Manager's gifts for hunting
with friends (Veggie Elder tickets) and for clearing every Guild or G Rank
quest (armor spheres).

Three of the smithy's gifts (Hrd Armor Sphere, LapisLazuliJewel, Hvy Armor
Sphere) have a Guild quest and one of Nekoht's secret requests as two routes.
The first gift comes once either quest is cleared. Its action also sets a
second flag (`0x1C6` to `0x1C8`) if the secret request was cleared by then,
and the follow-up gift wants the other route as well, so it comes once both
are cleared. The extractor plays the check through with neither, one and both
quests cleared to see this.

Two of the Peddler's gifts aren't for a quest. The Alchemy Guide wants all 18
combinations that need Alchemy known (`0x09C1ABE0`: EBOOT `0x0885B048` with 3
counts them, and combining sets the bit at `0x0885C0F0`, before
it comes out as the item or as Garbage). Hero of JumboBio
wants a Lunastra slain or captured (EBOOT `0x08850044(save, 64, 1)`). Their lines
in `npc_04_02.pac` say the same.

**Comrade Ticket (918).** Your own Felyne Comrade gives it once you have the
Guild Card of a hunter who has raised a copy of that Comrade.

- A Comrade's save record (`+0x69BEC`, 13 of `0x70` bytes) counts the quests
  it has gone on at `+0x4A`: EBOOT `0x08879F60` adds 1 at the end of a quest,
  and the copy sent to another hunter starts at 0 (`0x0889DD8C`). Guild
  Cards carry the count (`game_sub` `0x09C26698`).
- Storing a card (EBOOT `0x0885128C`) looks for a Comrade on it whose ID
  starts with your hunter's ID and matches one of your own Comrades. At 5,
  15, 30 and 50 quests it marks 1, 2, 2 and 3 tickets as waiting, the highest
  not yet given; `lobby_task` `0x09A98078` hands them over.
- The numbers are constants in the code, so they are written out in
  `COMRADE_TICKET` and compared with the disc on each run.

**Normal Ticket (909), Hard Ticket (910), DemonKingTicket (936).** These only
come from a Monster Hunter Freedom 2 save. Starting a hunter from one
(`edit_task.ovl` `0x09A63568`) copies its 24 pouch slots and 800 Item Box
slots, amounts unchanged, through a table of this game's item IDs by Freedom 2
ID (`0x09A66DE8`, 960 u16s): 681 becomes 909, 682 becomes 910 and 704 becomes 936. The transfer makes no tickets from gear. Nothing else gives them: they
are in no quest's rewards, monster's rewards, shop, gathering or farm table,
combination or Veggie Elder trade, and no code in the EBOOT or the town, quest
and transfer overlays passes them to a give routine (`MHF2_ONLY`).

### Monster size

**`MonSizeModifier` (u32 at `0x38`) is the quest's monster size in
percent.** Its values suggested it (`quest-probe` over all 551 EU
quests), and an in-game test confirmed that it sets the size: a randomfu
image with `questMonsters.size` (spread 50%) gave a Giadrome quest a visibly
tiny Giadrome in PPSSPP. The size code (below) confirms it's a percent.
The evidence:

- Only its low byte is ever set (the game reads it as an s16). It's 100
  in 273 quests and 50-174 in the rest (31 values; 105, 110, 102 and 104
  most often after 100).
- Training and other rank 0, 3 and 4 quests are almost all 100. High Rank
  (2) and G Rank (5) quests use the wider spread, and fewer than half of
  them are 100.
- Monster Hunter Frontier's quest editor (`Paxlord/PaxMHFZQuestEditor`,
  `src/Utils/QuestParams/monsters_utils.js`) reads the same kind of field
  from its own header: a u16 labelled "Size (in %)" at `0x44`, then an
  unlabelled u16 and a difficulty. Its 60-byte large monster record has no
  size field. Frontier's layout isn't MHP2G's, so this supports the reading
  rather than proving it.

It applies to the whole quest. randomfu's `questMonsters.size` edits it.

**Each monster rolls its size around it** (`monsters/sizes.ts`; EU EBOOT
addresses). When a quest sets up its large monsters (`0x0886DB0C`), each
one that can vary calls `0x0886D524`:

```
tier = TIER_PICK[rand() & 31]          // u8[32] at 0x089A8164, tiers 0-6
roll = TIERS[tier][rand() & 31]        // u8*[7] at 0x089A8148, 75-125
roll = clamp(roll, VARIATION[v])       // v: the header's u8 at 0x4a (Unkn7)
size = MonSizeModifier * roll / 100    // integer divide
```

- `TIER_PICK` is weighted toward tier 3 (95-105, 19 of 32 slots). Tiers 0
  and 6 (75-79 and 121-125) take one slot each, so a roll of 121+ or 79-
  is 1 in 32.
- `VARIATION` (`{u8 min, u8 max}[5]` at `0x089A7EA4`, copied to
  `0x08A62C80` at boot) is 0: [100, 100], 1: [100, 105], 2: [100, 115],
  3: [95, 114], 4: [85, 125]. So `Unkn7` is the quest's size variation:
  0 fixes every monster at `MonSizeModifier`, 1 and 2 only grow them, 4
  allows the whole range. EU quests: 0 in 191, 1 in 38, 2 in 71, 3 in 134,
  4 in 117. The parser calls it `sizeVariation`.
- The size is kept in the monster's quest record (`+0x30`) and is what
  the Guild Card records.
- A monster is fixed at 100 (and `MonSizeModifier` is ignored) when:
  - its emID isn't in the switch at `0x0886D644`. The list is exactly the
    49 monsters with crowns.
  - bit `0x10` of a global flag word (`+0x7af14`) is set. What sets it is
    unknown.
  - the quest is in the table at `0x089A8624` (`{u16 flag, u16 index,
u16 questId}[38]`, read at `0x08874124`) and save flag `flag`
    (bitfield at save `+0x508`) isn't set. Likely the quest's first
    clear; not confirmed. Flag 356 (quest 3106) is treated as always set.

**Crowns** come from the Guild Card's check at `0x08853F84`, which compares
a record with its monster's entry in the crown table (`0x08930BDC`, 62
entries of 14 bytes: `u8` index, two `u8`s, `u8` emID, then `s16` silver,
gold and mini, in percent). A record at most `mini` is a mini crown, at
least `gold` a gold crown, at least `silver` a silver one. 31 entries have
thresholds; the rest are zero.

- Subspecies share their base monster's entry: `u8*` by emID at
  `0x0899BF40` lists the emIDs (ending `0xff`) whose records count
  together, and the card takes the largest and smallest across them.
- The card shows sizes as the percent times the monster's base size
  (`f32` by emID at `0x0899C760`), over 100. Monsters without crowns have
  a base size of 0, except Akantor and Ukanlos (3049.97) and Shen Gaoren
  (1000).
- Records are u16 percents in the save, at the character's `+0x40e0`
  (largest) and `+0x4194` (smallest).

`extract` writes `base_size` and `crowns` into `data/monsters/`, each
quest's roll range as `monster_size` (`modifier`, `min`, `max`, and
`fixed_until_flag` for the story quests above), and each crowned large
monster's chance of a mini, silver or gold crown size in that quest as its
spawn's `crown_chances` (`crownChances`, from all 1024 outcomes of the
roll).

Checked against what players report:

- mhp2ndgwiki's silver and gold sizes match 26 of 27 monsters. The odd
  one, Yian Garuga's gold at 1351.5, is likely a typo.
- mhcrown's MHP2G largest and smallest possible sizes match 57 of 62.
  The five that don't (larger Diablos, Tigrex, Kushala Daora and Teostra,
  smaller Rajang, and larger "規格外" Lavasioth and Bulldrome) likely come
  from download or event quests, which aren't on the disc.
- mhcrown's Rajang mini crowns (912, 960 and 1008) are all at most
  105 percent.

Before this, randomfu could only scale size per species
(`emChunk +0x40`); that option stays.

**Monster names come from the EBOOT** (`strings/monster-names.ts`). A
`u16[90]` by emID at `0x089AC710` gives each monster's name as an index
into English message file 19's table 0; `0x089AC65C` just before it gives
its species' name instead (Pink Rathian is "Rathian"). `extract` names
monsters with it everywhere, and writes the names to `monster-names.json`,
which `build-data` copies into `data/strings` by ID. The game abbreviates
three ("Ash Lao-Shan Lung", "Plum D.Hermitaur", "Terra S.Ceanataur"), as
its quest text does, and calls five subspecies by their base monster's
name (Crimson and White Fatalis, Scarred Yian Garuga, Rusted Kushala
Daora, Furious Rajang). `overlay/monster-names.json` names those five and
Rocks, which the game doesn't name; `extract` fails if an entry no longer
matches the disc or two monsters would share a name. Other regions take the
built-in names.

**The crown table is also the game's monster list.** Its 62 entries are
the monsters the game describes, in the order of the English message file
(DATA.BIN 19) table 17, which holds one description per entry. Entries
without thresholds still point at their emID group, so the groups give
every monster a description: subspecies take their base monster's, as
they do its crowns. The groups cover 84 emIDs, each once; the six left out
(0, 10, 18, 29, 32, 74) aren't monsters. `extract` writes the text as each
monster's `description` (`monsters/bestiary.ts`), with the game's line
breaks, which only fit its text box, turned into spaces.

Other sources checked:

- MHFU-ModKit's `MHFU_ENT_SIZE_SCALE` is the live entity's scale, not a
  quest field.
- The MHP2G decomp (`tclamb/mhp2g-decomp`) has no quest loader yet. Its
  `Quest` singleton keeps a pointer at `+0x4c` to what looks like the
  quest header: `Evdemo::map_demo_chk` reads the s8 at `+0x45` (the
  hexpat's `Spawn`) and skips the map intro when it's non-zero.

### Quest text

- **Language slots.** `LangPTRs`' seven slots follow the game's
  `LanguageId` (decomp `include/data_manager.hpp`: Japanese, English,
  German, French, Spanish, Italian, Korean), so the hexpat's "Eng1", "Eng2"
  and "Eng3" are the Japanese, English and Korean slots. The EU disc fills
  Japanese and Korean with English text; the JP disc points all seven at
  one Japanese block.
- **Layout.** `readStringLayout` (`src/quests/parser.ts`) gives each
  block's six string offsets and lengths, and `raw/quests.json` has it
  per quest (`strings`), with `entrySize`, the DATA.BIN entry including its
  sector padding.
- **On the EU disc** (`quest-probe`, 551 quests):
  - In every quest, the Japanese, English and Korean slots point at one
    block, and the other four languages each have their own.
  - No two pointers share a string, and no strings overlap.
  - Each language's strings are packed back to back, each starting on a
    4-byte boundary and followed by 1-4 zero bytes after its NUL (never
    0, about evenly), so each takes its length plus two, rounded up to 4.
  - Each language's pointer block follows its strings (the 25-28 byte
    gaps).
  - Each language's monster list splits into names with randomfu's
    `splitNames`.
  - Sector padding after the payload is 0-2044 bytes.
- **The game shows other text.** On the EU disc, rewriting a quest's own
  strings doesn't change its Quest Details screen. randomfu renamed 13 of
  quest 10109's strings, among them the English monster list and goal, and
  the screen still showed "Main Monsters: Velocidrome" (its title was
  left alone as too wide).
  The quest file's own text was rewritten and read back, and the swapped
  monster was in the quest, so the screen reads its text from somewhere
  else. `quest-text-scan --quest <id>` finds where a quest's strings are
  stored on the disc and which table points at them.
- **The quest board: `mission_jpn/level*.mib`.**
  - These 13 files aren't quest-encrypted (which is why they fail the quest
    cipher's checks) and hold the board. Quest 10109's title and goal are
    in `level2.mib` and `level3.mib`, with pointers to them.
  - Layout: u32 record offsets (as many as the first offset / 4). Each
    record starts with a 0x34-byte copy of the quest header's display
    section (quest file `0x4c`-`0x7f`), for example in `level1.mib`'s first
    record quest type 4, fee 100, reward 1200, quest 1, map 11 and
    `TargetID` 77 (Giadrome). Its `+0x14` is a file offset to its own
    `LangPTRs`. Then come the record's strings, `StringPTRs` blocks and
    `LangPTRs`, laid out as in a quest file, with offsets from the start of
    the board file.
  - Whetstone reads them in `packages/whetstone/src/game/board.ts`.
- **EU message files** (`quest-text-scan`, quest 10109).
  - None of the quest's whole strings is stored anywhere else as UTF-8.
  - The likely message files come in groups of five, one per language, with
    the same layout:
    - 19-23: 23 tables, about 445 KB each (`str_tbl`);
    - 4776-4780: 2 tables, about 85 KB each;
    - 4781-4785: 4 tables, about 300 KB each;
    - 4786-4790: 1 table, about 38 KB each.
  - The file list's names for 4788-4790 (`quest_str`, `lobby_str`,
    `arcade_str`) come from matching JP indexes, so by content they're
    three languages of one kind.
  - Each file starts with a table count, then increasing offsets, and none
    is a `.pac`.
  - **Layout** (`src/strings/messages.ts`): u32 table count, u32 8, a u32
    file offset per table, then each table's u32 string offsets (from the
    table's start) ending in `0xFFFFFFFF`, then NUL-terminated UTF-8
    strings.
  - **Languages:** each group is English, French, German, Italian,
    Spanish, from the training text that starts 4786-4790. The file list's
    JP names for 4788-4790 therefore don't match their content on EU.
  - **Not the quest board:** 4781's tables are in-game messages (table 0,
    "%d Velocidrome hunted down."), two small tables, and tips (table 3).
    No quest goal is in it. The board is in `mission_jpn/level*.mib`
    (above).
- **Where else names live.** FUComplete's English text for the P2G disc
  (`FUComplete/Patch`, `data/str_tbl/`) has the monster names in
  `str_tbl.pac`'s first string table, and the JP file list has
  `message_jpn/str_tbl.pac` (file 15) plus `quest_str.pac`, `lobby_str.pac`
  and `arcade_str.pac` (4756-4758). The EU disc has 20 more files than the
  JP one, several of them just before those (`filelist-eu.json`'s
  unmatched entries), which fits one set of message files per language,
  but which EU file is which language isn't known. randomfu doesn't read
  them: it learns names from the quests' own text instead.

### Quest script

`QuestScript` packets are an s16 opcode and three s16 arguments, from
`header.questScriptPtr` up to the supplies. The script decides how a quest
ends: what success, failure and Time Over do. The goals themselves aren't
in it (see the goal slots below), which is why no packet names a
monster.

**The interpreter** is the EU EBOOT's function at `0x0886E9F4`, a chain of
`if`s on the opcode. Found from a PPSSPP savestate taken mid-quest: the
quest manager is the object at the global `0x08A62C7C`, and its `+0x54`
holds the script's address (`+0x50` the quest file's, `+0x58` the text
table's). The manager runs the script from a packet index, carried on from
packet to packet in the same frame or kept for the next one ("waits"
below). Labels are found by scanning from the start. The script's state
is the manager's: a wait counter at `+0xc`, the time left in ticks at
`+0x10`, and the two goals at `+0x728`, 8 bytes each (flags, emID or
item, a count that goes down), set from the header's goal slots at `0x6c`
and `0x74` (by `0x0886E27C`; see below). The
quest's state is a byte at `+0x2e` of the object the global `0x089CC438`
points to (3 cleared, 5 ended, 6 leaving).

| opcode               | does                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `-1`                 | **Quest cleared**: state 3, posts event 2 (also the jump target when the goals are met).                                           |
| `-2`                 | **Quest failed**: state 5, posts event 4 (also the jump target when a goal is flagged failed).                                     |
| `37`                 | **Time Over failure**: state 5, a message, event 10.                                                                               |
| `38`                 | Like `-1`, posting event 11. Unused.                                                                                               |
| `26 n`               | Label `n`. Skipped when run.                                                                                                       |
| `27 n`               | Start of every script: Time Over jumps to label `n`; shows a message with a time in minutes.                                       |
| `47 n`               | Time Over jumps to label `n`, without the message. Unused.                                                                         |
| `35 n`, `44 n`       | Two more event labels. `44 1` sends a fort event (the manager's `+0x11c`, probably the breach) to label 1. `35` is unused.         |
| `28 n`               | Jump to label `n`. Unused.                                                                                                         |
| `3`                  | Wait until the goals are met or one fails (and jump to `-1` or `-2`).                                                              |
| `57`                 | Wait until the goals are met, or no large monster is left.                                                                         |
| `45`                 | Wait until every hunter is flagged in the manager's `+0x110` (`-1` flags them).                                                    |
| `30`, `31`           | Stop the script (`31` after the "returning to the village" message). `39`, `51` and any opcode not listed stop it too.             |
| `9 n`, `10`          | Wait `n` ticks: `9` sets the counter, `10` counts it down.                                                                         |
| `11 n`               | Show message `n` (a table at `0x089AC5A0`).                                                                                        |
| `6`…`7`              | If the goals are met, else skip past `7`. Unused.                                                                                  |
| `53 n`…`54`          | If the Treasure Hunting points (the manager's `+0x5b0` plus `+0x5b4`) are at least `n`, else skip past `54`.                       |
| `55 n`…`56`          | If the manager's byte `+0x12d` is `n`, else skip past `56`.                                                                        |
| `42`…`43`            | If a check in `game_task.ovl` (`0x09AC88F0`) passes, call `0x0886E0D8` with 0x200 (probably marking a repel), else skip past `43`. |
| `40 n`…`41`          | Compares a monster's `+0x2e4` with the manager's `+0x114` minus `n`, skipping past `41` on one side. Unused.                       |
| `36 s n`             | Wait until objective slot `s` is down to `n`. Unused.                                                                              |
| `48 id n l`          | If the objective for `id` is down to `n`, jump to label `l`. Unused.                                                               |
| `4 n`                | Add `n` ticks to the time left. Unused.                                                                                            |
| `1 n`                | Which goals clear the quest (1 the first, 2 both). Unused.                                                                         |
| `2`, `5`, `49`, `50` | Nothing.                                                                                                                           |

`12`, `24`, `32`, `33` and `52` call game code not followed yet; none is on
the EU disc.

**The EU disc's 551 quests use six scripts:**

- **Hunts** (409): `27 0`, wait for the goals (`3`); cleared (`-1`, `45`,
  `30`); failed (`-2`, a 150-tick wait, `31`); Time Over (`26 0`, `37`,
  the wait, `31`).
- **Gathering** (115): the same, but Time Over goes to label 0 and on to
  the cleared block: running out of time clears the quest.
- **Treasure Hunting** (7): at Time Over, `53 2000` clears the quest with
  2000 points or more and fails it otherwise.
- **"Survive until Time Over"** (10): cleared when the goals are met or
  every large monster is dead (`57`); at Time Over, cleared if `+0x12d` is
  0 (`55 0`), failed otherwise.
- **Forts** (7 on map 1 with `11 14`, 3 on map 12 with `11 15`): `44 1`
  sends the fort event to label 1, the failure (with message 14 or 15);
  cleared shows message 13; at Time Over, `42`…`43` decides between the
  cleared block and the failure.

The goals live in the header instead:

- **Two goal slots** at `0x6c` and `0x74`, each
  `{ u32 flags, u16 id, u16 count }`, and how many of them must be met, the
  byte at `0x6a` (1, the first; 2, both). The first slot's id and count are
  `TargetID`/`TargetNum` (u16 at `0x70`/`0x72`); the hexpat leaves the
  rest unnamed (`Unkn9` to `Unkn14`). Found in the EU EBOOT: the goal setup
  (`0x0886E27C`) copies them to the manager's `+0x728`; a kill
  (`0x0886AF2C`) counts down a goal with flag 1 for that emID and fails the
  quest if the goal also has 0x100 (a capture goal, which no quest on the
  disc has); a capture (`0x0886E5BC`) counts down any monster goal; a
  delivery (flag 2) counts the item. The disc gives flag 1 ("Hunt") only to
  large monsters that can be captured, 0x201 ("Slay") to small monsters and
  the rest, 0x18004 to elder dragons (cleared by a repel), 2 to deliveries.
  Whetstone's `src/game/goals.ts` has the details.
- **Two objective slots** at `0x28` and `0x30`, each
  `{ u32 kind, u16 id, u8 count, u8 slot }`. These are the hexpat's
  unnamed `UnknPTR3`, `Unkn1`, `Unkn2` and `Unkn3`, worked out on the EU
  disc by comparing quests (randomfu `OBJECTIVE_OFFSETS`):
  - `kind` 1 means `id` is a monster (emID);
  - `kind` 2 means `id` is an item, as in a delivery quest;
  - `kind` 0 means the slot is unused.

  `raw/quests.json` decodes them as `objectives`, and `quest-probe` tabulates
  their kinds and whether a monster objective is the quest's `TargetID` or
  one of its large monsters. The goal setup doesn't read them (a quest to
  slay 15 Blangos has `{ 1, Blango, 9 }` there), and what does isn't known.

These fit the decomp's two `QuestTarget`s (an `emId` and a count each,
`include/quest.hpp`). randomfu's swaps update both goals and every
monster-kind objective, and need nothing in the script.

For MH1/MHG, a community write-up (gist
`2Tie/15606613e5a5e6036a93858c297b6523`, `g1scripting.txt`) has the same
8-byte packet shape; its opcode numbers don't match MHP2G's.

### Arena sets

Training School quests (`20xxx`-`22xxx`, 47 on the EU disc) carry the
loadouts the hunter picks from, at `header.arenaPtr` (`0x7c`, 0 on every
other quest): 1 set on the Basic Training and Mastery quests, 5 on the
Subjugation Training ones. Nothing counts them; they run up to the quest
script. `parser.ts`'s `readArenaSets` reads them, and `emit/quests.ts`
writes them as `arena_sets`. Each set is 154 bytes:

- `players` (u8): on the first set, how many hunters the quest is for (1
  solo, 2 or 4 on the `22xxx` quests); 0 on the other sets.
- `pointMultiplier` (u8, the hexpat's name): 85-120. What it scales isn't
  confirmed.
- Six equipment entries of 12 bytes, the weapon then legs, head, chest,
  arms and waist: `{ u8 0, u8 type, u16 id, u16 level, u16 decorations[3] }`,
  the shape of an equipment box slot. `type` is 0 legs, 1 head, 2 chest, 3
  arms, 4 waist, 5 blademaster weapon, 6 gunner weapon; `id` indexes that
  slot's table, and 0 is an empty slot. `level` is an armor piece's
  upgrade level (0-15) and a bowgun's attachment bits (0x04 on every
  bowgun past Mastery, 0x20 on most, 0x80 and 0x10 on a few; which part
  each is isn't known). It's 0 on melee weapons and bows.
- Twenty `{ u16 item, u16 amount }` items (shot as well as supplies).

Every ID is a real piece of equipment. Eleven are training-only, with no
record in `data/`: Rookie Knife (melee 464) and the ten Piercings (helmets
240-249, Silence Piercing to Echo Piercing: rarity 1, defense 10, price
0). Their names come from the disc into
`data/strings/en.json` with the quest file (game-data's `writeData`).

### Save quest flags

A hunter's cleared quests are a 512-bit field (64 bytes) at offset `0x3f88`
of each hunter's block in the decrypted `MHP2NDG.BIN`, between the item
pouch and the play time (`0x3fc8`). Bit `n` is byte `n >> 3`, mask
`1 << (n & 7)`. The location is confirmed three ways: the EU "All quests
clear" CWCheat writes the first 14 u32 words (its address sits at the same
distance from the Zenny, Guild Points and Pokke Points codes as `0x3f88`
does from their save offsets); a fresh hunter's only cleared quest set one
bit; and clearing one more quest set one more. The cheat's 448 bits stop
short of the Training School, which starts at bit 450.

**The game's table** is an array with one u16 quest ID per bit: on the EU
disc it is at EBOOT `0x19a65c` (bit 0 = quest 1), 504 entries followed by
the value 60000. In bit order it holds quests 1-10 and 101-109, the Guild
(1001-3233), Treasure Hunting (4001-4007, bits 272-278), the Village
(10001-11226, from bit 279) and the Training School (20001 from bit 450,
21001 from 468, the Exercises 22001-22006 at 498-503). Each star level has
a fixed number of slots, filled after its last quest with reserved IDs no
quest uses (2014-2015, 2128-2130, 2237-2240, …). `src/tables/quest-flags.ts`
holds it as 24 runs of consecutive IDs (`QUEST_FLAG_RUNS`): a quest's bit
is its position.

Saves agree with every bit of it:

- **Anchors** (quests cleared on purpose in an unedited save): `10001`
  Mountain Herb Picking is bit 279, `1001` Gathering - Snowy Mountains is
  bit 19, and a third hunter's three bits are `1004`, `1005` and `1020`.
  The scan uses these to find the table.
- **A heavily played (possibly edited) hunter**: its cleared bits are runs
  exactly as long as each star level, every Urgent Quest is set, and its
  Treasure Hunting and Training School bits fall on those quests.

The hidden Guild quests (30001-30090) and 40001-40008 / 50001-50003 have
no bit.

`quest-flags` searches the EBOOT and every `*_task.ovl`/`*_sub.ovl`
overlay (`src/quests/flag-scan.ts`) for it:

- **Quest ID lists**: u16/u32 arrays of disc quest IDs (one field every
  2-32 bytes), with 0 or all-ones entries allowed for unused slots. Each
  list is placed by the anchors (`bitOfFirstEntry` = anchor bit minus its
  index) and compared with `QUEST_FLAG_RUNS` (`vsSaves`).
- **The table** (`table` in the report): the lists are pieces of one table
  split up by the entries that aren't quest IDs, so the bit-0 position most
  lists point to is read whole. `bits` maps every quest ID to its bit,
  `otherEntries` keeps the values between groups, and `entries` has all
  512 raw values.
- **Ordered values**: strided runs, in order, of each star level's first
  quest ID, first bit, quest count or slot count, as u8/u16/u32, in case a
  disc keeps the layout as a table of ranges instead.

Neither search reads MIPS code, so a mapping computed only in code
(e.g. `base + id - first` with immediates) wouldn't be found.

## Localized text

The site shows game text in other languages from `data/locales/<code>.json`
(schema `data/schemas/locale.schema.json`, read by the site's
`src/lib/i18n/game-text.ts`): names keyed by the site's English name per
kind (`weapon`, `armor`, `item`, `monster`, `skill`, `decoration`, `map`),
quest board text (`title`, `goal`, `fail`, `details`, `client`) keyed by
quest ID, and the Guild Card awards' `name` and `description` keyed by award
index (EU disc only; `docs/awards.md`), and the Felyne Kitchen's text under
`kitchen` (`skill`, `skill_description`, `ingredient`, `category`, `taste`,
`chef_name`), keyed by the record's id in `data/kitchen.json` (EU disc only;
`src/strings/kitchen.ts`). Only text that differs from English is written.
`pnpm generate-data` drops entries
whose English key isn't in `data/`. The EU disc (ULES01213) has German, French, Spanish and Italian
besides English; the JP disc (ULJM05500) has Japanese.

```bash
pnpm --filter mhfu-extract locales --unpacked .cache/mhfu --data ../../data [--report <path>] [--dry-run]
```

`locales` writes one file per language it found, with `source` set to the
disc and date (`"EU disc ULES01213, extracted 2026-11-09"`). It merges entry
by entry: names and quests it produced replace the same keys, and every other
entry of an existing file stays (hand-checked names survive). Keys are sorted, quest IDs
numerically, so reruns diff cleanly. Each file is checked against the schema
before it is written (`src/locales/file.ts`; `pnpm validate-schema` checks
it again). `--dry-run` writes nothing.

### Quest text

Every quest's `LangPTRs` has 7 slots, which quest.hexpat names `Eng1`,
`Eng2`, `Ger`, `Fre`, `Spa`, `Ita`, `Eng3`. The parser now keeps all of them
(`ParsedQuest.languages`); `extract` still uses the first. `locales`
(`src/locales/quests.ts`) writes `ger` as `de`, `fre` as `fr`, `spa` as `es`
and `ita` as `it`, for the quests `extract` emits. A field is left out (so
the site falls back to English) when it equals the English text, is a
placeholder (`none`, `**********`, empty), or isn't valid UTF-8. On the JP
disc every slot points at the same Japanese text, which becomes `ja`.

What's confirmed and what isn't:

- Confirmed: the first slot is English on the EU disc (it is the committed
  `data/quests/` text), all slots alias one Japanese text on the JP disc,
  and quest text is UTF-8 on both.
- Confirmed by the first EU run (2026-11-10): the slots hold English,
  English, German, French, Spanish, Italian and English, as quest.hexpat
  names them. Each of the four translated slots read as its language
  (confidence 0.34 for Italian to 0.80 for French), with all 540 emitted
  quests translated.
- `locales` still guesses each slot's language from all
  its text (`src/strings/language.ts`: letters such as `ñ`/`¿` for Spanish,
  `ä`/`ö`/`ü`/`ß` for German, `ç`/`œ` for French, `ì`/`ò` for Italian, common
  short words, and typical letter sequences) and prints it per slot. A slot
  that reads clearly as another language (confidence 0.3 or more) is skipped
  with a message; if the guesses show the slots in another order, map them
  by hand with `--slots ger=de,fre=fr,spa=es,ita=it` (slot=locale). A slot
  that reads as another language with low confidence is written with a
  warning.

### Names

The names are in the message files described under "EU message files" above
(layout in `src/strings/messages.ts`). DATA.BIN 19-23 hold them in English,
French, German, Italian and Spanish, 23 tables each, unpacked as
`_unindexed/19.bin` to `22.bin` and, for 23, under the JP file list's name
`message_jpn/str_tbl.pac`. The same table and index holds the same string in
every language, so `locales` reads each language's names straight from its
file (`src/strings/translations.ts`): items from table 1, weapons and armor
from tables 3 to 15, skill trees from table 0 (see "Items", "Equipment
names" and "Skills"). It warns and leaves a language out if one of those
tables has a different number of strings from English's.

A name is written when it differs from English, and not for slots the disc
calls `dummy` in English. Game IDs map to the site's names through the repo's
own tables (`src/locales/names.ts`): the weapon and armor records,
`data/items.json` (name and aliases) for items, decorations through their
item ID, and `data/skills.json` plus `overlay/skill-name-aliases.json` for
skills. Monster and map names aren't written. The JP disc's names aren't
read; its quest text becomes `ja`.

## Building `data/` from the disc

`data/armor/*.json`, `data/weapons/*.json`, `data/decorations.json`,
`data/items.json`, `data/skills.json`, `data/quests/*.json`, `data/gathering.json`, `data/shops.json`,
`data/combinations.json` and the hitzones and drops in `data/monsters/*.json`
are generated from an EU (ULES01213) disc with `build-data`. The disc is the source of truth for every field it holds.
Every field it doesn't hold is kept from the committed files.

**The files' shape.** Records in `data/` carry their game IDs and refer to
each other by ID; names and quest text are in `data/strings/en.json` (see
`packages/game-data`). `build-data` works on the named view game-data's
`readData` gives, which spells every reference out in English as the
files did before, and writes with `writeData`, which turns the names back
into IDs and puts new text (a quest's title, goal, ...) into the string
table. So the steps below talk about names; on disk they are IDs.
`writeData` only writes a file whose content changed, and a reference to
a name the string tables don't have is an error. `src/build/legacy-data.ts`
holds the IDs the old named layout lacked (skill trees from `SkillID`
through `overlay/skill-name-aliases.json`, monsters from
`overlay/monsters.json` and `emID`, maps from `MAP_NAMES`): game-data's
`importLegacy` moved `data/` to IDs with them, and the tests write their
fixtures from named data with `writeNamedData`.

**Matching (`src/build/ids.ts`).** Items are paired by game ID, not by
name. `extract` writes each record's `id`, and an ID beside every name it
refers by (`itemId`, `monsterId`, `skillId`, `improveFromIds`, …).
`src/build/name-extract.ts` renames the extract as `data/` names those IDs
and drops them, so `compare`, `diff` and `build-data` never turn a disc name
back into an ID: how `extract` spells a name doesn't matter to them. A site
item's ID is on its record (armor, weapons, listed per slot by game-data's
`equipment-ids.json` view) or comes from `data/items.json` (decorations,
materials). On the EU disc every committed armor piece, weapon and
decoration pairs.

**Comparing (`src/build/fields.ts`).** Each field has a kind. Skills are
compared as sets after `overlay/skill-name-aliases.json`; materials as
multisets of (item ID, amount); upgrade-tree references as sets of game
IDs. Run `compare` to see the agreement tables; `--out` writes every
disagreement as JSON.

**Merging (`src/build/merge.ts`).** For each paired item, `build-data`
writes the disc value of each field in that category's `take` list
(`src/build/categories.ts`), in the site's vocabulary: site equipment
names, the site's skill spelling (the tree's `SkillID` name, which is
what `data/` now uses everywhere; armor used to spell 26 trees otherwise,
`Defence`, `Load`) and the site's icon style for each material. Lists (skills, materials, elements,
upgrade-tree references) are written in the disc's order, even when they
already agree as a set; a scalar that agrees is left byte-identical. Item
order, key order and file layout don't change, and a second run is a no-op. Disc items the site doesn't list (the 10 unused
Piercings, Pink Metal Boots, Rookie Knife, Swordfish Bow G) aren't added.
`overlay/keep-site-values.json` lists reviewed disagreements where the site
is right, by file, game ID and field (with the record's name beside it,
checked), currently the 10 Ruststone weapons, which have no `EquipCreate`
recipe on the disc. Quests, gathering points and shops are copied
through (see "Material names").

**Material names.** Materials, drops and quest supply and reward items are
item IDs on disk, so they always show the game's own item name (`data/items.json` `name`),
never the spelling the committed files used: "Fire Stone"
is written "Firestone", "Elder Drgn Bone" "Eldr Dragon Bone". The game
caps item names at 16 characters, so many are abbreviated, and the site
pads them to that width when it renders them. `build-data` renames every
material in the files it writes, including fields it doesn't take (weapon
`alternative_create_mats`) and items with no disc match. Quests, gathering
points and shops are copied through with each item under that name (by the ID `extract` writes beside it), then
written as item IDs. Old site spellings stay in `data/strings/en.json` as
item `aliases`, so they still resolve to an item. This replaced an earlier table that respelled
the disc's names to match the committed files, which spelled about 240
items differently in armor and weapon recipes.

**Material icon styles (`src/build/material-styles.ts`).** `type`/`color`
aren't on the disc's recipes, and the committed files gave the same item
different styles, mostly a placeholder `bone`/`white` (in armor recipes for
210 items that weapon/decoration recipes style properly). `build-data`
writes one style per item ID to every material: a hand-picked style from
`overlay/material-styles.json` if there is one, else the most common style
in weapon/decoration recipes, then armor recipes, ignoring `bone`/`white`
whenever the item has any other style. The overlay covers the items whose
only committed style was the placeholder (tickets, potions, herbs; `ukwn`
for tools, ammo and books, which have no icon mask) and the Lobstershells.

**Taken fields**, decided from `compare` against the committed data
(agreement before the first build):

| category    | taken                                                                                                                                  | agreement                                                                             | not taken                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| armor       | rarity, rank, slots, defence, resistances, sex, hunter_type, max_defence, max_defence_pre_ukanlos, create_cost, skills, create_mats    | 97.5–100%                                                                             | `hr`, `elder` (not on the disc), `alternative_create_mats` (not emitted)                    |
| weapons     | attack, affinity, slots, rarity, elements, sharpness, sharpness_plus, create_cost, create_mats, improve_mats, improve_from, improve_to | 95.5–99.7% (sharpness 40–100%, affinity 99.5%, elements 100% outside bows, see below) | `improve_cost` (derivation unconfirmed), `alternative_create_mats` (ticket recipes missing) |
| decorations | rarity, slots, create_cost, skills, create_mats, alternative_create_mats                                                               | 91.7–100%                                                                             | `color`, `category` (overlays)                                                              |
| monsters    | description, base_hp, tolerances, hitzones, drops (the parts and groups `overlay/monsters.json` maps)                                  | base_hp, tolerances new; per part 97.3%, per drop group 86.5% (see below)             | `icon` (not on the disc)                                                                    |

Affinity was taken later (#33). Before, it agreed on 86.8% (198
disagreements): heavy bowgun wrote zero as `"0"` (82, now compared by
number and written `"0%"` like every other file), 114 blademaster
weapons (108 of them positive-affinity weapons showing the sharpness bonus
the emitter didn't add) and 2 bows. With both fixed it agrees on 99.5%;
the 8 left are single values in both directions (e.g. Bone Axe `0%` vs the
disc's `5%`), taken from the disc.

Elements were taken later, once the dual-element dual blades were read
from `WepDualAttr`. Before, those 15 had no elements on the disc side. Now
`elements` agrees on 100% of every melee and bowgun file, and on 101 of 116
bows (87.1%). Bow `elements` was at first kept as committed: the 15 bow
disagreements are mostly coating bonuses the site lists as elements
("Sleep/Poison/Paralysis Add"). Taking it changed no values, only the
order of the 5 dual-element weapons above.

Lists were later written in the disc's order rather than the site's. That
reordered 1,911 lists that already agreed as sets: armor skills 1,879,
weapon `improve_mats` 10, `improve_to` 9, `improve_from` 7, `elements` 5
and decoration `create_mats` 1. Rewriting agreeing lists also put them in
the site's own conventions: 172 single-source `improve_from` lists became
bare strings, like the other 750, and 4 malformed decoration skill strings
were fixed (`NormalS Up+1` → `NormalS Up +1`, and an empty `""` entry on
StrongShot Jewel+ and Pierce Jewel+).

Gunner fields were taken later (#32). Agreement before the build:

| field                             | light bowgun | heavy bowgun | bow       |
| --------------------------------- | ------------ | ------------ | --------- |
| `ammo`                            | 99.2% (1)    | 98.1% (2)    | –         |
| `status_ammo`                     | 98.5% (2)    | 100%         | –         |
| `element_ammo`                    | 97.0% (4)    | 100%         | –         |
| `misc_ammo`                       | 94.0% (8)    | 98.1% (2)    | –         |
| `reload`                          | 97.0% (4)    | 100%         | –         |
| `recoil`, `max_attack`            | 100%         | 100%         | –         |
| `rapid_fire`                      | 94.7% (7)    | 100%         | –         |
| `shots`                           | –            | –            | 98.3% (2) |
| `coatings`                        | –            | –            | 92.2% (9) |
| `elements` (with coating bonuses) | –            | –            | 96.6% (4) |

The ammo disagreements are single capacities (Felyne Ragdoll `Flame S` 5 vs
the disc's 6) except Black Belt Bowgun, whose whole site list differs from
the disc. `reload` is trailing spaces (`"Normal "`). `rapid_fire` is
spelling (`Posion S`, `Flaming`, `Flame S`) and Maelstrom/Maelstrom+, which
the site lists without rapid fire. The coatings are whole bow families
(Blue Blade Bow, Dragonhead Harp) with one raw value each. Once the gunner
emitter added the coating bonuses, bow `elements` was taken too. It adds
Poison Add to Wolf Bow and Crow Bow, which have the same bonus bit as
Queen Blaster. It also fixes Abominable Bow II (Ice 140 → 200) and Kut-Ku
Stave G (`fire` → `Fire`).

`bonus`, `notes`, `shelling` and `melodies` were taken last (#32, #14).
Agreement before the build: `notes` 100% (95 horns); `bonus` 99.8% of
1,500 weapons, all 3 disagreements weapons the site lists without one
(Crater Maker +14, Sanctioned Gunlance and Sanctioned Gunlance G +20);
`shelling` 97.7% of 87 gunlances, with Scissor Gunlance (site Normal 3,
disc Normal 2) and Scissor Cannon G (Normal 4, disc Normal 3) the 2 left.
`melodies` had no committed field. Against the old site melody file, the
lists of all 20 note sets agree except one song each in two sets: Attack Up
[Hi] on p-b-r (site p-p-r, disc p-r-r, as on every other purple/red horn)
and Hear Protect [Hi] on p-g-a (site a-a-g-a, disc a-a-g-p).

Sharpness was taken later (#31), after reading it per weapon class.
`sharpness` agreement with the site was then: great sword 97.7%, long sword
93.4%, hammer 97.4%, hunting horn and lance 100%, sword and shield 79.5%,
dual blades 77.9%, gunlance 40.2%. These are not offset errors. Lance shares
gunlance's 8 entries and agrees 100%. Of the 133 site bars that disagree, 85
can't be produced by any table entry at any length, and 23 are the disc's
bar with a trailing `0`. Most of the remaining 25 are a block of G-rank
sword-and-shield rows whose bars are shuffled between weapons on the site.

The disagreements behind each decision were isolated, single-value
differences on items that otherwise matched exactly (a duplicated skill
row, `-2` vs `-3`, a recipe amount, `Commendation G` vs `S`), which is what
site transcription errors look like, rather than a pattern that points at
a wrong offset or derivation. Two exceptions were fixed elsewhere instead:
skill spellings missing from the alias overlay, and the Guild Knight
Coat/Kilt waist IDs, which the MHP2G enum swaps (once a hand-checked
alias for the old `generate-equipment-ids` script; the IDs are on the
records now).

Monsters were added later (#35). `compare` counts them per monster: of
83, hitzones agreed on 73 and drops on 30 of the 75 with mapped drops.
Per part, 389 of 400 mapped hitzone parts agreed. The 11 that didn't (10
monsters, 18 values) are one-to-one row matches 1–4 values off, e.g.
Fatalis chest cut 30 vs 10 (a row with no capsules, since left out, see
"Monster hitboxes"); the site's Bullfango row is the disc's Bulldrome row. Per group, 601 of 695 mapped drop groups agreed. Of the 94
that didn't, 7 differ only in an amount, 24 only in chances and 63 in
items. On the disc every mapped list sums to 100; 26 of the 94 site lists
don't, others miss an entry (Hypnocatrice's high-rank capture lacks its 6%
Hypno Bezoar) or carry 0% placeholders (Hermitaur G-rank carves), and 10
are another rank's disc list pasted in (Black Diablos's high-rank groups
are its low-rank ones). All 94 are taken. A changed group keeps its
committed entry order and spellings; new items are appended.

To refresh after an extractor fix: rerun `extract`, `compare`, then
`build-data`, and review its `--markdown` change list. Add a field to
`take` only after reviewing its disagreements. Weapon and armor IDs are
on the records, so renaming one doesn't change its ID.

## Overlay data

`src/overlay/*.json` holds fields that cannot be derived from the disc at
all. Currently: `materials.json` (crafting-material `type`/`color` by
ItemID, e.g. Iron Ore's `{ type: "ore", color: "gray" }`) and
`decoration-categories.json` (the presentation-only decoration grouping,
e.g. "Attack Jewel" -> "Attack up"), both generated once from the committed
`data/` files (see git history) and consumed by `src/emit/*.ts`.

`skill-name-aliases.json` is the one overlay that goes the other way: it
maps the site's old skill spellings (`"Defence"`, `"Load"`,
`"Fast Chrge"`, ...) to the extractor's `SkillID` names. `diff` and
`compare` use it so the same skill under a different spelling isn't
reported as a mismatch, and `build-data` uses it to write disc skills back
in the site's spelling. `data/` now names every skill tree by its
`SkillID` name, so on committed data it changes nothing; the old
spellings stay as skill aliases in `data/strings/en.json`. `extract` output is unchanged. See the module doc
comment for how each entry was chosen.

`material-styles.json` holds hand-picked material icon styles by item ID
(see "Building `data/` from the disc").

`keep-site-values.json` lists reviewed disagreements where the committed
value is right and the disc reading is wrong; `build-data` keeps those
values (see "Building `data/` from the disc").

`monsters.json` holds the presentation for disc monsters: site name, file,
and the disc slot behind each committed hitzone part and drop group (see
"Monster overlays"). Flavor text and category grouping stay as
committed.

## Tests

```bash
pnpm --filter mhfu-extract test
```

Tests exercise the binary readers, cipher, EBOOT decryption strategy chain,
struct decoders, and the `emit/` layer against small hand-built fixture
buffers (no game files needed/included) — the `emit/*.test.ts` fixtures in
particular reproduce exact real byte values from a decrypted JP EBOOT
(e.g. the real "Carbalite Sword"/"Leather Helm"/"Paralysis Jewel" entries;
`test/emit-armor.test.ts` checks the first real piece of every armor slot
against `data/armor/` through both the JP and EU paths),
so they double as a regression check that those disc values keep producing
the same output. Every table reader's byte offsets have additionally been
validated by hand against a real decrypted JP EBOOT (not part of this repo,
not automated in CI) — see git history for the specific findings, notably:

- `ArmorValuePTR` is five _single_ pointers to per-slot arrays, not one
  pointer per armor piece as the ImHex syntax might suggest at a glance.
- Those five pointers are in leg, head, chest, arm, waist order, not the
  head, chest, arm, waist, leg that `eboot.hexpat` declares: each one holds
  the next slot's armor (`ARMOR_POINTER_INDEX` in `src/tables/armor.ts`).
  The arrays sit back to back in true slot order, 436/420/411/409 entries
  apart, and entry 1 of each is that slot's starter piece with the site's
  exact stats. Reading them in the declared order was the "armor name
  alignment" drift of [#30](https://github.com/vallode/mhfu-blacksmith/issues/30): a helmet name on a leggings stat block,
  hidden by set pieces sharing defense, resistances and price. With the
  right order, plain index naming is correct and the fingerprint-derived
  armor index/slots correction overlays are gone.
- `EquipmentCreateTable`/`EquipUpgradeTable`'s section counts (transcribed
  from `eboot.hexpat`) are correct: the computed end-of-table byte offset for
  each matches the real gap to the next declared table's address exactly.

`test/translations.test.ts` reads synthetic message files by table and
index, and `test/locales.test.ts` runs `locales` end to end on a synthetic
unpacked EU disc (encrypted quest files with all 7 slots, message files, an
existing `es.json`).

`test/resolver.test.ts` and `test/game-profile.test.ts` cover the table
address resolution architecture (see "Region support" above):
`StaticOffsetResolver`/`SignatureResolver`/`verifyResolverCoverage()`
behavior against synthetic fixtures, and `MHP2G_PROFILE`'s JP path staying
identical to the pre-existing `tableOffset()` plus its EU path resolving
every one of `EU_ALL_SIGNATURES`' real, disc-validated signatures at their
real found offsets — same "embed the real bytes in a small synthetic
buffer" pattern as `test/ovl.test.ts`'s known-real-bytes tests, so no real
EBOOT dump needs to ship with the repo. `test/armor.test.ts` additionally
covers `readArmorValues(reader, resolver)`'s direct-array EU path (bypassing
`armorValuePointers`' pointer indirection entirely) against a synthetic
fixture.
