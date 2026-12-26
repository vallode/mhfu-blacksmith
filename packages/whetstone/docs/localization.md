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

- Every C string literal (`"..."`) lands in `.rodata.str1.1` with its own
  symbol (`$.str*`) and zero-addend relocations (`R_MIPS_32`, `R_MIPS_HI16`,
  `R_MIPS_LO16`).
- When `linkBlob` is given a `BlobStrings` callback (`makeBlobStrings` in
  `src/locale.ts`), it inspects `.rodata.str1.1` references (never
  `.rodata.str1.4`, which holds word-aligned strings like `arcade_task.ovl`):
  - Each referenced string literal is looked up by `(objectName, english)`
    (with optional shared fallback in `common`), falling back to English when
    absent or empty.
  - Strings are interned and deduplicated into two pools — one in the resident
    blob (`.rodata` rank) and one in the town bank (for `TOWN_OBJECTS` and
    `.town*` sections).
  - Replaced `.rodata.str1.1` sections are dropped from the linked image, so
    localized discs do not pay for both English and translated strings in
    `BLOB_ROOM` or `townRoom`.
- When `mods.language` is `"en"` (no `strings` callback), `linkBlob` skips
  remapping completely and produces byte-identical discs.

### UTF-8 display widths (`blob/rf-util.h`, `src/locale.ts`)

MHFU's EU font renders UTF-8 strings including Latin-1 accented characters
(`á é í ó ú ñ ü ¡ ¿ Á É Í Ó Ú Ñ Ü`). Because accented UTF-8 characters are 2
bytes long, measuring visual width with `rf_length()` (bytes) shifts centred
labels and risks splitting multi-byte sequences when truncating.

- `rf_columns()` (`blob/rf-util.h`) and its TypeScript mirror
  `displayColumns()` (`src/locale.ts`) count visual columns: `~Cxx` is 0,
  `~Bxx`/`~Ixx` is 2, ASCII and Latin-1 letters are 1, `×`/`÷` and 3-byte
  symbols (`★`, `●`) are 2.
- `rf_utf8_step()` steps whole UTF-8 codepoints when truncating strings (such
  as Bestiary hitzone part names).

### Disc-native & TypeScript-built text

- **Game text getters** (`decoration-names`, `item-list` item/weapon/armor
  names, `weapon-tree`, `wardrobe`) call the game's own message lookup stubs,
  so they automatically follow the disc's in-game language on EU discs.
- **Bestiary (`src/patches/bestiary.ts`) & Hunt stats
  (`src/patches/hunt-stats.ts`)**: on EU discs, official localized monster
  names and Bestiary descriptions are read directly from `DATA.BIN`'s language
  message file (`LOCALE_INFO[locale].euMessageFile`, e.g. file 23 for Spanish),
  falling back to English file 19 / `BESTIARY_TEXT`. Bestiary family names and
  body part names come from `locales/<lang>/quests.json`.
- **Custom quests (`src/patches/endless.ts`, `src/patches/overrun.ts`)**:
  quest card text and labels come from `locales/<lang>/quests.json` (falling
  back field-by-field to English).
- **Alternative goals (`src/patches/alternative-goals.ts`)**: already writes
  all six language slots (`en`, `de`, `fr`, `es`, `it`, `ja`).

## Web builder (`apps/whetstone`)

- `apps/whetstone/build.mjs` merges `packages/whetstone/locales/<lang>/*.json`
  into one compact `dist/locales/<lang>.json` per non-English locale.
- `apps/whetstone/worker.ts` lazily fetches `locales/<lang>.json` only when a
  non-English language is selected, so adding community languages adds zero
  bytes to `app.js` or `worker.js`.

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
     exact column and line limits.
   - `check [locale]` — strictly validates catalog & Crowdin source freshness,
     every English source string's own limit, JSON shape, printf specifier
     safety, `~C`/`~B`/`~I` control codes, font charset, and every per-string
     column/line/byte/runtime-wrap limit (all violations fail with exit code 1).
   - `status [locale]` — prints translation coverage per domain file.
   - `glossary <locale> [out.csv]` — exports official MHFU terminology from
     `data/locales/<locale>.json` as a Crowdin glossary CSV.
   - `crowdin-meta` — pushes per-string `maxLength` and `context` to Crowdin
     via API v2.
3. **CI (`test/l10n.test.ts`)**: verifies catalog and Crowdin source freshness,
   English & translated limit compliance, link-time remapping, and MIPS CPU
   execution on every PR (including Crowdin sync PRs).
