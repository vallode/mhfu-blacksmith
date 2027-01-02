# Localization

Whetstone supports community-driven localization of its in-game text
(`mods.language`, default `en`). Players pick a language in the Whetstone
builder and that language is baked into the patched disc; untranslated strings
fall back cleanly to English.

See [`locales/README.md`](../locales/README.md) for the translator guide and
CLI workflow.

## How it works

### Link-time blob string localization (`src/blob/link.ts`)

Whetstone's C mods (`blob/*.c`) are compiled once with clang to relocatable
MIPS ELF objects (`src/blob/*-object.ts`), and linked per disc in Node or the
browser by `linkBlob` (`src/blob/link.ts`). Translators never need clang or
recompiled objects.

- Every C string literal (`"..."`) lands in `.rodata.str1.1`, or in
  `.rodata.str1.4` if the code reads its first byte itself, with its own
  symbol (`$.str*`) and zero-addend relocations (`R_MIPS_32`, `R_MIPS_HI16`,
  `R_MIPS_LO16`).
- The compiler may not know what a literal says (`compileObject`,
  `blob/compile.mjs`, marks each `externally_initialized` in clang's IR).
  Otherwise it writes the English first letter and length into an inlined copy
  loop (`rf_copy`), and a translation shows as "Yu nombre" or is cut short.
- A translation is copied whole, so a fixed buffer in C needs room for more
  than the English: leave plenty, or give the text a `maxBytes`
  (`src/locale-limits.ts`).
- An array (`static char hints[] = "..."`) isn't a literal and can't be
  translated. Text whose confirm and back icons depend on the disc is a literal
  too, copied with `rf_copy_buttons` (`blob/rf-util.h`).
- A string that isn't words (a file's tag, a name code compares) mustn't be a
  literal there, or translators are asked for it: compare characters.
- When `linkBlob` is given a `BlobStrings` callback (`makeBlobStrings` in
  `src/locale.ts`), it inspects the references to both sections (a string from
  `.rodata.str1.4` stays 4-byte aligned, as the code may count on it):
  - Each referenced string literal is looked up by `(objectName, english)`
    (with optional shared fallback in `common`), falling back to English when
    absent or empty.
  - Strings are interned and deduplicated into two pools — one in the resident
    blob (`.rodata` rank) and one in the town bank (for `TOWN_OBJECTS` and
    `.town*` sections).
  - Replaced string sections are dropped from the linked image, so
    localized discs do not pay for both English and translated strings in
    `BLOB_ROOM` or `townRoom`.
- When `mods.language` is `"en"` (no `strings` callback), `linkBlob` skips
  remapping completely and produces byte-identical discs.

### UTF-8 display widths (`blob/rf-util.h`, `src/locale.ts`)

Every disc's text is UTF-8, drawn with the PSP's own Japanese font (see
[The font](#the-font)). Because accented UTF-8 characters are 2
bytes long, measuring visual width with `rf_length()` (bytes) shifts centred
labels and risks splitting multi-byte sequences when truncating.

- `rf_columns()` (`blob/rf-util.h`) and its TypeScript mirror
  `displayColumns()` (`src/locale.ts`) count visual columns: `~Cxx` is 0,
  `~Bxx`/`~Ixx` is 2, ASCII and Latin letters are 1, `×`/`÷` and 3-byte
  characters (`★`, `●`, kana, kanji) are 2.
- `rf_utf8_step()` steps whole UTF-8 codepoints when truncating strings (such
  as Bestiary hitzone part names).

### The font

The game has no font of its own. Its printer (EU `0x088920A8`, the same code on
the US and JP discs) opens the PSP's with `sceFontFindOptimumFont`, asking for
language 1, Japanese, on every disc (EU `0x08892E7C`, JP `0x0889293C`): that's
`jpn0.pgf`, on every PSP and in PPSSPP. FUComplete changes nothing in this.

- **What it has:** all of Latin-1, `œ`, `Œ`, `Ÿ`, the symbols we use and all of
  JIS X 0208, in Sony's font and in PPSSPP's stand-in. So Japanese can be
  offered on every disc, and so can each Latin language.
- **Widths** (EU `0x08894874`): below U+0250, U+2000–206F and U+20A0–20CF take
  half a glyph, a column; the rest, kana and kanji too, take two. `rf_columns`
  counts `×`, `÷`, `…` and dashes as two where the game draws one, so a line
  with them is a little shorter than counted. (Changing it would change the
  English discs.)
- **Half a character freezes the game:** the printer steps by a character's
  length in bytes (EU `0x08816930`), which is 0 for one cut in two, so it never
  gets past it. Code that draws text a letter at a time, or types it out, steps
  by `rf_utf8_step`. (The cook-off's shouts didn't, and "¡DUELO!" froze every
  Spanish disc.)
- **Line breaks:** the printer breaks a line only at `\n`. Of our own code only
  the pact's cards wrap a translated string, at spaces (`split`,
  `blob/pact-window.c`).
- **Centering:** a few windows count columns their own way, an accented letter as
  two (`pact-window.c`, `perks.c`, `wishlist.c`) or by bytes (`favorites.c`,
  `requests.c`), so their centred or right-aligned lines sit
  a little to the left in other languages.

### Disc-native & TypeScript-built text

- **Game text getters** (`decoration-names`, `item-list` item/weapon/armor
  names, `weapon-tree`, `wardrobe`) call the game's own message lookup stubs,
  so they automatically follow the disc's in-game language on EU and US discs.
- **Bestiary (`src/patches/bestiary.ts`) & Hunt stats
  (`src/patches/hunt-stats.ts`)**: on EU and US discs, official localized monster
  names and Bestiary descriptions are read directly from `DATA.BIN`'s language
  message file (`LOCALE_INFO[locale].messageFile`, e.g. file 23 for Spanish),
  falling back to English file 19 / `BESTIARY_TEXT`. A language those discs
  lack (Portuguese, Japanese) has the English names, on every disc. Bestiary family names and
  body part names come from `locales/<lang>/quests.json`.
- **Custom quests (`src/patches/endless.ts`, `src/patches/overrun.ts`)**:
  quest card text and labels come from `locales/<lang>/quests.json` (falling
  back field-by-field to English).
- **Alternative goals (`src/patches/alternative-goals.ts`)**: already writes
  all six language slots (`en`, `de`, `fr`, `es`, `it`, `ja`).

## Web builder (`apps/whetstone`)

- The builder offers a language once something in it is translated, with how
  much ("Français (12% translated)") up to 95%. `build.mjs` counts it
  (`localeCoverage`) as it builds. With none translated, the choice is hidden.

- `apps/whetstone/build.mjs` merges `packages/whetstone/locales/<lang>/*.json`
  into one compact `dist/locales/<lang>.json` per non-English locale.
- `apps/whetstone/worker-run.ts` lazily fetches `locales/<lang>.json` only when a
  non-English language is selected, so adding community languages adds zero
  bytes to `app.js`, `worker.js` or `worker-run.js`.

## Tooling, Crowdin & CI checks

Every translatable string has an explicit column, line-count, UTF-8 byte, and
wrapping limit defined in `src/locale-limits.ts` (derived directly from the
window rectangles and fixed C buffers in `blob/*.c` and `src/patches/*.ts`).
Limits are enforced in three places:

1. **Crowdin editor (`crowdin.yml`, `locales/crowdin-qa.js`, `l10n crowdin-meta`)**:
   per-string `maxLength` counters, context notes, and a Custom QA Check that
   computes exact MHFU display columns, line counts, UTF-8 bytes, runtime wrap
   fit, printf placeholders and control codes while translators type.
2. **CLI helpers (`pnpm --filter whetstone l10n ...`)**:
   - `extract` — regenerates `locales/en.catalog.json`, Crowdin source files
     `locales/en/*.json`, and `locales/crowdin-context/*.md`.
   - `sync [locale]` — updates `locales/<locale>/*.json` with new English keys
     and removes stale ones; also bootstraps new language directories.
   - `wrap [locale]` — auto-wraps overflowing multi-line prose strings to their
     exact column and line limits (Japanese between characters).
   - `check [locale]` — strictly validates catalog & Crowdin source freshness,
     every English source string's own limit, JSON shape, printf specifier
     safety, `~C`/`~B`/`~I` control codes, font charset, and every per-string
     column/line/byte/runtime-wrap limit (all violations fail with exit code 1).
   - `status [locale]` — prints translation coverage per domain file.
   - `glossary <locale> [out.csv]` — exports official MHFU terminology from
     `data/locales/<locale>.json` as a Crowdin glossary CSV (Japanese item names
     from `data/strings/ja.json`; Portuguese has none).
   - `crowdin-meta` — pushes per-string `maxLength` and `context` to Crowdin
     via API v2.
3. **CI (`test/l10n.test.ts`)**: verifies catalog and Crowdin source freshness,
   English & translated limit compliance, link-time remapping, and MIPS CPU
   execution on every PR (including Crowdin sync PRs).
