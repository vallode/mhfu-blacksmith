import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { decodeObjects, extractObjectStrings, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { SEND_ALL_OBJECTS } from "../src/blob/send-all-object.js";
import { MENU_OBJECTS } from "../src/blob/menu-object.js";
import { HELMET_OBJECTS } from "../src/blob/helmet-object.js";
import { SAVE_PREVIEW_OBJECTS } from "../src/blob/save-preview-object.js";
import { PUT_ALL_OBJECTS } from "../src/blob/put-all-object.js";
import {
  displayColumns,
  isTranslatableString,
  japaneseChars,
  LOCALE_INFO,
  LOCALE_DOMAINS,
  LOCALES,
  makeBlobStrings,
  mergeLocaleDomainFiles,
  validateTranslation,
} from "../src/locale.js";
import { loadLocaleBundle, localeCoverage } from "../src/locale-fs.js";
import {
  crowdinMaxLength,
  limitForBestiaryPart,
  limitForBlobString,
  SWITCH_NAMES,
  limitForQuestField,
  validateLimits,
  wrapJapanese,
  wrapToColumns,
} from "../src/locale-limits.js";
import { TOWN_OBJECTS } from "../src/patches/town-bank.js";
import {
  buildEnglishCatalog,
  buildEnglishSourceFiles,
  buildGlossaryCsv,
  CATALOG_PATH,
  checkEnglishLimits,
  checkLocaleFiles,
  perkNameErrors,
  EN_SOURCE_DIR,
  syncLocale,
  wrapLocaleFiles,
} from "../scripts/l10n.js";
import { BLOB } from "./game.js";
import { tempDir } from "./temp.js";
import { Cpu } from "./mips-cpu.js";

describe("locale validation", () => {
  test("accepts valid Spanish strings with accents, punctuation, colour and button codes", () => {
    assert.deepEqual(
      validateTranslation(
        "~C06Settings~C00  Press ~B06 and choose ~C05Whetstone~C00",
        "~C06Ajustes~C00  Pulsa ~B06 y elige ~C05Whetstone~C00",
      ),
      [],
    );
    assert.deepEqual(
      validateTranslation("Next: ~C05%s~C00 in %d:%02d", "Siguiente: ~C05%s~C00 en %d:%02d"),
      [],
    );
    assert.deepEqual(
      validateTranslation("Welcome!", "¡Bienvenido! ¿Cómo estás? Niño pingüino."),
      [],
    );
  });

  test("rejects reordered, missing or mismatched printf placeholders", () => {
    assert.ok(validateTranslation("%s: %d", "%d: %s").length > 0);
    assert.ok(validateTranslation("%d/%d", "%d").length > 0);
    assert.ok(validateTranslation("Hello", "Hola %s").length > 0);
    // Escaped %% is allowed.
    assert.deepEqual(validateTranslation("100%% ready", "100%% listo"), []);
  });

  test("rejects embedded NULs, unsupported characters and broken control codes", () => {
    assert.ok(validateTranslation("Hello", "Ho\0la").length > 0);
    assert.ok(validateTranslation("Hello", "“Hola”").length > 0);
    assert.ok(validateTranslation("~B01 :Close", ":Cerrar").length > 0);
    assert.ok(validateTranslation("~C05Title~C00", "~C05Título").length > 0);
  });

  test("displayColumns counts UTF-8 Latin accents as 1, symbols/buttons as 2, and ~C codes as 0", () => {
    assert.equal(displayColumns("Numbers"), 7);
    assert.equal(displayColumns("Números"), 7);
    assert.equal(displayColumns("Cámara"), 6);
    assert.equal(displayColumns("¡Bienvenido!"), 12);
    assert.equal(displayColumns("~C05Números~C00"), 7);
    assert.equal(displayColumns("~B01 :Cerrar"), 10); // 2 + 8
    assert.equal(displayColumns("★×"), 4); // 2 + 2
  });

  test("the letters of every language are allowed, and each takes a column", () => {
    const letters = "éèêëàâäáãåçîïíìôöóòõùûüúñßæœÿ";
    for (const text of [letters, letters.replace("ß", "").toUpperCase(), "«¡¿ªº»"]) {
      assert.deepEqual(validateTranslation("Hello", text), []);
      assert.equal(displayColumns(text), text.length, text);
    }
    assert.equal(displayColumns("\u024f"), 1); // where the game's half-width letters end
    assert.equal(displayColumns("\u0250"), 2);
  });

  test("kana and kanji are allowed in Japanese only, at two columns each", () => {
    const text = "「装備」のヘルム、Ａ　①".slice(0, -1);
    assert.deepEqual(validateTranslation("Hello", text, "ja"), []);
    assert.equal(displayColumns(text), text.length * 2);
    assert.ok(validateTranslation("Hello", text, "fr").length > 0);
    assert.ok(validateTranslation("Hello", text).length > 0);
    // Half-width katakana, a kanji and a sign outside JIS X 0208, curly quotes, emoji.
    for (const bad of ["ｶﾀｶﾅ", "鷗", "①", "“”", "😀"]) {
      assert.ok(validateTranslation("Hello", bad, "ja").length > 0, bad);
    }
    assert.equal(japaneseChars().size, 6651);
  });

  test("a language's place on the disc: EU message files and quest slots, or none", () => {
    assert.deepEqual(
      LOCALES.map((l) => [l, LOCALE_INFO[l].messageFile, LOCALE_INFO[l].questSlot]),
      [
        ["en", 19, 1],
        ["es", 23, 4],
        ["fr", 20, 3],
        ["de", 21, 2],
        ["it", 22, 5],
        ["pt", undefined, undefined],
        ["ja", undefined, 0],
      ],
    );
  });

  test("isTranslatableString keeps UI text and filters internal paths, INI keys and pure format strings", () => {
    assert.equal(isTranslatableString("Hide helmet"), true);
    assert.equal(isTranslatableString("Next: ~C05%s~C00 in %d:%02d"), true);
    assert.equal(isTranslatableString("%s"), false);
    assert.equal(isTranslatableString("~C05%s~C00"), false);
    assert.equal(isTranslatableString("disc0:/WHTSTN.BIN"), false);
    assert.equal(isTranslatableString("lobby_task.ovl"), false);
    assert.equal(isTranslatableString("WHST00002"), false);
    assert.equal(isTranslatableString("ROYGBWP"), false);
  });
});

describe("strict line-wrapping and string limits", () => {
  test("rejects lines wider than maxCols and translations with too many lines", () => {
    const helpLimit = limitForBlobString(
      "helmet.o",
      "Show or hide your helmet.\nIt's still worn: defense\nand skills stay. In a\nquest, it changes when\nyou're back in town.",
    );
    assert.equal(helpLimit.maxCols, 28);
    assert.equal(helpLimit.maxLines, 6);
    assert.equal(helpLimit.wrap, true);

    assert.deepEqual(validateLimits("Línea corta\nOtra línea corta", helpLimit), []);
    // 29 columns on line 1 fails strictly.
    assert.ok(validateLimits("12345678901234567890123456789", helpLimit).length > 0);
    // 7 lines fails strictly.
    assert.ok(validateLimits("1\n2\n3\n4\n5\n6\n7", helpLimit).length > 0);
  });

  test("enforces exact column widths on padded Bestiary table headers", () => {
    const fireLimit = limitForBlobString("bestiary.o", " Fir");
    assert.equal(fireLimit.exactCols, 4);
    assert.deepEqual(validateLimits(" Fue", fireLimit), []);
    assert.ok(validateLimits("Fuego", fireLimit).length > 0);
    assert.ok(validateLimits("Fue", fireLimit).length > 0);

    // Beside "Out on a quest" in the list of halls.
    const win = limitForBlobString("emergency.o", "Quest rewards x 2, and");
    assert.equal(win.maxCols, 23, "the emergency card's win line ends at the card's edge");

    const minutes = limitForBlobString("hall-marks.o", " min");
    assert.deepEqual(validateLimits(" Min", minutes), []);
    assert.ok(validateLimits(" minutos", minutes).length > 0);
    const heading = limitForBlobString("hall-marks.o", "Out on a quest");
    assert.ok(heading.maxCols! + 1 + "50/50".length + minutes.maxCols! <= 31);

    const partHdr = limitForBlobString("bestiary.o", "Part       ");
    assert.equal(partHdr.exactCols, 11);
    assert.deepEqual(validateLimits("Parte      ", partHdr), []);
    assert.ok(validateLimits("Parte", partHdr).length > 0);
  });

  test("enforces UTF-8 byte ceilings on fixed C buffers (NAME_ROOM)", () => {
    const settingLimit = limitForBlobString("helmet.o", "Hide helmet");
    assert.equal(settingLimit.maxBytes, 23);
    assert.equal(crowdinMaxLength(settingLimit), 19);
    // 18 accented characters = 18 cols, 36 UTF-8 bytes -> rejected by maxBytes!
    assert.ok(validateLimits("áéíóúáéíóúáéíóúáéí", settingLimit).length > 0);
    assert.deepEqual(validateLimits("Ocultar yelmo", settingLimit), []);

    assert.equal(settingLimit.maxCols, 19, "clear of the arrows");
    assert.equal(limitForBlobString("damage.o", "Comrade numbers").maxCols, 20, "a switch");

    const photoRowLimit = limitForBlobString("photo.o", "Focal length");
    assert.equal(photoRowLimit.maxBytes, 15);
    assert.ok(validateLimits("Distancia focal!", photoRowLimit).length > 0);
  });

  test("enforces runtime word-wrap fit on Hunter's Pact cards", () => {
    const cardLimit = limitForBlobString("pact.o", "No healing items allowed");
    assert.deepEqual(cardLimit.runtimeWrap, { cols: 22, lines: 2 });
    assert.deepEqual(validateLimits("Sin objetos de curación", cardLimit), []);
    // Three words (38 cols total, < 44) that still need 3 lines at 22 cols (13+1+9=23, 9+1+14=24).
    assert.ok(validateLimits("Prohibiciones absolutas recuperaciones", cardLimit).length > 0);
  });

  test("holds the texts the code writes into or beside to their exact room", () => {
    const hunter = limitForBlobString("pact.o", "Hunter 1");
    assert.deepEqual(validateLimits("Cazador1", hunter), []);
    assert.ok(validateLimits("Cazador 1", hunter).length > 0);
    assert.ok(validateLimits("Caza 1", hunter).length > 0);
    assert.ok(validateLimits("Gana:", limitForBlobString("emergency.o", "Win:")).length > 0);
  });

  test("enforces Bestiary part and custom quest card field limits", () => {
    assert.deepEqual(validateLimits("Cabeza", limitForBestiaryPart()), []);
    assert.ok(validateLimits("Cabeza acorazada", limitForBestiaryPart()).length > 0);

    assert.deepEqual(validateLimits("Caza sin fin", limitForQuestField("label")), []);
    assert.ok(validateLimits("Caza infinita especial", limitForQuestField("label")).length > 0);
  });

  test("Languages' value fits its row, and its window's buttons have the window's room", () => {
    const fits = (english: string, text: string) =>
      validateLimits(text, limitForBlobString("languages.o", english)).length === 0;
    assert.ok(fits("Choose", "Elegir"));
    assert.ok(!fits("Choose", "Sélectionner"));
    assert.ok(!fits("Choose", "選んでください"));
    assert.ok(fits("~B01 Tick   ~B00 Back", "~B01 Marcar   ~B00 Volver"));
    assert.ok(fits("~B01 Tick   ~B00 Back", "~B01 選択   ~B00 もどる"));
  });

  test("wrapToColumns reflows prose cleanly and returns null when text cannot fit", () => {
    const wrapped = wrapToColumns(
      "Muestra el resto hasta 150 tras tu barra de resistencia con marcas por ración.",
      28,
      4,
    );
    assert.ok(wrapped !== null);
    for (const line of wrapped.split("\n")) {
      assert.ok(displayColumns(line) <= 28);
    }
    assert.ok(wrapped.split("\n").length <= 4);

    // Preserves paragraph breaks.
    const paras = wrapToColumns("Uno dos tres.\n\nCuatro cinco.", 20, 4);
    assert.equal(paras, "Uno dos tres.\n\nCuatro cinco.");

    // Returns null if a single word exceeds maxCols or total exceeds maxLines.
    assert.equal(wrapToColumns("Supercalifragilisticoespialidoso", 20, 4), null);
    assert.equal(wrapToColumns("uno dos tres cuatro cinco seis", 6, 2), null);
  });
});

describe("Japanese line wrapping", () => {
  test("breaks between characters, with marks kept on their line", () => {
    assert.equal(wrapJapanese("あいうえおかきく", 8, 2), "あいうえ\nおかきく");
    // 。 can't start a line and 「 can't end one: each takes its neighbour along.
    assert.equal(wrapJapanese("あいうえ。お", 8, 2), "あいう\nえ。お");
    assert.equal(wrapJapanese("あいう「えお」", 8, 2), "あいう\n「えお」");
  });

  test("keeps Latin words, placeholders and button codes whole, and colours with their text", () => {
    assert.equal(wrapJapanese("ボタンSELECTで", 8, 3), "ボタン\nSELECTで");
    assert.equal(wrapJapanese("あいう%02dを~B01で", 8, 3), "あいう\n%02dを~B01\nで");
    assert.equal(wrapJapanese("あいう~C05えお~C00か", 6, 3), "あいう\n~C05えお~C00か");
    assert.equal(wrapJapanese("あい SELECT う", 8, 3), "あい\nSELECT\nう");
  });

  test("joins lines wrapped before without a space, and keeps blank lines", () => {
    assert.equal(wrapJapanese("あい\nうえ", 12, 2), "あいうえ");
    assert.equal(wrapJapanese("ab\ncd", 12, 2), "ab cd");
    assert.equal(wrapJapanese("あい\n\nうえ", 12, 3), "あい\n\nうえ");
  });

  test("returns null when a word is too wide or there are too many lines", () => {
    assert.equal(wrapJapanese("あSELECTSTART", 8, 9), null);
    assert.equal(wrapJapanese("あいうえお", 4, 2), null);
  });

  test("the pact's cards break only at spaces, in Japanese too", () => {
    const card = limitForBlobString("pact.o", "No healing items allowed");
    const long = "回復アイテムの使用を禁止する依頼";
    assert.match(validateLimits(long, card).join(), /only at spaces/);
    assert.deepEqual(validateLimits(long.replace("使用", " 使用"), card), []);
  });
});

describe("linkBlob string localization", () => {
  const EXTERNS: Record<string, number> = {
    rf_game_task: 0x09a5f200,
    rf_printer: 0x08a631a8,
    rf_print: 0x088920a8,
    rf_window: 0x0882fc50,
    rf_box: 0x0882f580,
    rf_arrows: 0x0882e6f0,
    rf_fill: 0x0882d000,
    rf_quest_menu_id: 0x78,
    rf_village_menu_id: 0x09b051a0,
    rf_add_to_box: 0x08853abc,
    rf_item_seen: 0x08858f1c,
    rf_can_store: 0x0885c498,
    rf_can_store_object: 0x08a62c50,
    rf_sound: 0x08883988,
    rf_sound_object: 0x08a62d8c,
    rf_reward_names: 0x089b5564,
    rf_comrade_names: 0x089b556c,
    rf_reward_confirm: 0x4000,
    rf_help_rect: 0x0893b16c,
    rf_pad: 0x089d0000,
    rf_helmet_site: 100,
    rf_helmet_models: 1,
    rf_helmet_calls: 2,
    rf_helmet_players: 0x089d0100,
    rf_helmet_reload: 0x08850000,
    rf_helmet_queue: 0x089d0200,
    rf_helmet_mode: 1,
    rf_last_played_select: 0x09a44c60,
    rf_preview_build_site: 0xffff,
    rf_preview_draw_site: 0xffff,
    rf_version: 0x089d0300,
  };

  test("omitting strings keeps output byte-identical, while passing strings replaces .rodata.str1.1 in place", () => {
    const objects = decodeObjects([
      ...RUNTIME_OBJECTS,
      ...MENU_OBJECTS,
      ...HELMET_OBJECTS,
      ...SAVE_PREVIEW_OBJECTS,
      ...SEND_ALL_OBJECTS,
    ]);
    const english = linkBlob(objects, BLOB, EXTERNS);
    const englishAgain = linkBlob(objects, BLOB, EXTERNS, Infinity, {}, undefined, undefined);
    assert.deepEqual(english.image, englishAgain.image);

    const bundle = mergeLocaleDomainFiles("es", [
      {
        blob: {
          "menu.o": { Numbers: "Números", Camera: "Cámara" },
          "helmet.o": { "Hide helmet": "Ocultar yelmo" },
          "send-all.o": { "Send All to Item Box": "Enviar todo a la caja" },
        },
      },
    ]);
    const spanish = linkBlob(
      objects,
      BLOB,
      EXTERNS,
      Infinity,
      {},
      undefined,
      makeBlobStrings(bundle),
    );

    // Spanish strings are in the linked blob, and replaced English literals are dropped.
    assert.ok(spanish.image.includes(Buffer.from("Números\0", "utf8")));
    assert.ok(spanish.image.includes(Buffer.from("Cámara\0", "utf8")));
    assert.ok(spanish.image.includes(Buffer.from("Ocultar yelmo\0", "utf8")));
    assert.ok(spanish.image.includes(Buffer.from("Enviar todo a la caja\0", "utf8")));
    assert.ok(!spanish.image.includes(Buffer.from("Hide helmet\0", "utf8")));
    assert.ok(!spanish.image.includes(Buffer.from("Send All to Item Box\0", "utf8")));
    // Untranslated strings fall back cleanly to English.
    assert.ok(spanish.image.includes(Buffer.from("Accessibility\0", "utf8")));
    // `.rodata.str1.4` (`arcade_task.ovl` in runtime.o) stays untouched and 4-byte aligned.
    const arcadeOff = spanish.image.indexOf(Buffer.from("arcade_task.ovl\0", "utf8"));
    assert.ok(arcadeOff >= 0);
    assert.equal((BLOB + arcadeOff) % 4, 0);
    // Deduplicating strings + dropping replaced .rodata.str1.1 keeps blob size comparable (not 2x).
    assert.ok(spanish.image.length <= english.image.length + 256);
  });

  test("no blob code knows a literal's English: copied text is whole in any language", () => {
    // `rf_copy(p, "~C03Put ")` inlined once wrote its first letter and length into the code.
    const [putAll] = decodeObjects(PUT_ALL_OBJECTS);
    const found = extractObjectStrings(putAll!.name, putAll!.data);
    for (const text of ["~C03Put ", " in the Item Box.~C00", "~C02The pouch is empty.~C00"]) {
      assert.ok(found.includes(text), `${text} can't be translated`);
    }
  });

  test("town-banked objects localize into the town bank, keeping resident memory isolated", () => {
    const objects = decodeObjects([...RUNTIME_OBJECTS, ...PUT_ALL_OBJECTS]);
    const townExts: Record<string, number> = {
      ...EXTERNS,
      rf_town_region: 0x09a5f200,
      rf_overlay_ready: 0x0890dd9c,
      rf_town_lseek: 0x0890e000,
      rf_put_all_prompt_site: 100,
      rf_harvest_site: 101,
      rf_pouch_home: 0,
      rf_town_hud: 0x089cbbec,
      rf_buttons: 0x0884fb6c,
      rf_prompt_prefix: 0x09b04de0,
      rf_prompt_print: 0x08891474,
      rf_prompt_format: 0x0893b224,
      rf_prompt_width: 0x08890e48,
      rf_prompt_banner: 0x08838b08,
      rf_prompt_icon: 0x08838e0c,
      rf_item_bar_hunter: 0x088dcebc,
      rf_item_bar_object: 0x09a4f0c4,
      rf_item_bar: 0x088d893c,
    };
    const bundle = mergeLocaleDomainFiles("es", [
      {
        blob: {
          "put-all.o": { "Put all in Item Box": "Guardar todo en la caja" },
        },
      },
    ]);
    const linked = linkBlob(
      objects,
      BLOB,
      townExts,
      Infinity,
      {},
      { at: 0x09b24000, room: 0x100000, objects: TOWN_OBJECTS },
      makeBlobStrings(bundle),
    );
    assert.ok(linked.town);
    // Translated string lives in the town bank, not the resident image.
    assert.ok(linked.town.stored.includes(Buffer.from("Guardar todo en la caja\0", "utf8")));
    assert.ok(!linked.image.includes(Buffer.from("Guardar todo en la caja\0", "utf8")));
    assert.ok(!linked.town.stored.includes(Buffer.from("Put all in Item Box\0", "utf8")));
  });

  test("linked Spanish blob runs on MIPS CPU and returns translated strings", () => {
    const objects = decodeObjects([
      ...RUNTIME_OBJECTS,
      ...MENU_OBJECTS,
      ...HELMET_OBJECTS,
      ...SAVE_PREVIEW_OBJECTS,
    ]);
    const bundle = mergeLocaleDomainFiles("es", [
      {
        blob: {
          "helmet.o": { "Hide helmet": "Ocultar yelmo", OFF: "NO", ON: "SÍ" },
        },
      },
    ]);
    const linked = linkBlob(
      objects,
      BLOB,
      EXTERNS,
      Infinity,
      {},
      undefined,
      makeBlobStrings(bundle),
    );
    const cpu = new Cpu({ symbols: linked.symbols });
    cpu.write(BLOB, linked.image);
    // Call rf_init(RF_SAVE_LOADED, SAVE, BLOB, 0) — helmet_init registers its setting with menu.c.
    const save = 0x09900000;
    cpu.setU32(save + 0x666e0 + 4, 0x31534652); // RFS1 magic
    cpu.call(linked.symbols.get("rf_init")!, [0, save, BLOB, 0]);
    // Inspect the registered setting struct's name pointer stored inside menu.c's `settings[0]`.
    const expectedAddr = BLOB + linked.image.indexOf(Buffer.from("Ocultar yelmo\0", "utf8"));
    const offAddr = BLOB + linked.image.indexOf(Buffer.from("NO\0", "utf8"));
    const onAddr = BLOB + linked.image.indexOf(Buffer.from("SÍ\0", "utf8"));
    // Verify the relocated pointers to the Spanish strings are present in linked RAM.
    let foundName = false;
    let foundChoices = false;
    for (let off = 0; off < linked.image.length - 8; off += 4) {
      if (linked.image.readUInt32LE(off) === expectedAddr) foundName = true;
      if (
        linked.image.readUInt32LE(off) === offAddr &&
        linked.image.readUInt32LE(off + 4) === onAddr
      ) {
        foundChoices = true;
      }
    }
    assert.ok(foundName, "setting.name relocated to Spanish 'Ocultar yelmo'");
    assert.ok(foundChoices, "setting.choices relocated to Spanish 'NO' / 'SÍ'");
  });

  test("extractObjectStrings finds strings from compiled objects", () => {
    const [obj] = decodeObjects(SEND_ALL_OBJECTS);
    const extracted = extractObjectStrings(obj!.name, obj!.data);
    assert.ok(extracted.includes("Send All to Item Box"));
  });
});

describe("community locale files and catalog", () => {
  const catalog = buildEnglishCatalog();

  test("locales/en.catalog.json matches the compiled blobs and TypeScript tables", () => {
    assert.deepEqual(
      JSON.parse(readFileSync(CATALOG_PATH, "utf8")),
      catalog,
      "locales/en.catalog.json is out of date; run `pnpm --filter whetstone l10n extract`",
    );
  });

  test("every English source string satisfies its own strict UI limit", () => {
    assert.deepEqual(checkEnglishLimits(catalog), []);
  });

  test("Crowdin source files locales/en/*.json are up to date and contain no $comment keys", () => {
    const expected = buildEnglishSourceFiles(catalog);
    for (const domain of LOCALE_DOMAINS) {
      const raw = JSON.parse(readFileSync(path.join(EN_SOURCE_DIR, `${domain}.json`), "utf8"));
      assert.equal("$comment" in raw, false);
      assert.deepEqual(raw, expected[domain]);
    }
  });

  test("buildGlossaryCsv exports official Spanish MHFU terms for Crowdin", () => {
    const csv = buildGlossaryCsv("es");
    const lines = csv.trim().split("\n");
    assert.equal(lines[0], "Term:English,Term:Spanish,Description");
    assert.ok(lines.length > 500);
    assert.ok(lines.some((line) => line.includes("Rathalos")));
  });

  test("buildGlossaryCsv takes Japanese names from the site's string table, by ID", () => {
    const lines = buildGlossaryCsv("ja").trim().split("\n");
    assert.equal(lines[0], "Term:English,Term:Japanese,Description");
    assert.ok(lines.length > 1000);
    assert.ok(lines.includes("Potion,回復薬,Official MHFU item name"));
  });

  test("buildGlossaryCsv says why a language without official names has no glossary", () => {
    assert.throws(
      () => buildGlossaryCsv("pt"),
      /No glossary for Portuguese.*no official game text/,
    );
    assert.throws(() => buildGlossaryCsv("xx"), /No glossary for xx/);
  });

  test("a line still in English, as Crowdin exports it, isn't counted as translated", () => {
    const dir = tempDir();
    for (const domain of LOCALE_DOMAINS) {
      mkdirSync(path.join(dir, "en"), { recursive: true });
      const source = readFileSync(path.join(EN_SOURCE_DIR, `${domain}.json`), "utf8");
      writeFileSync(path.join(dir, "en", `${domain}.json`), source);
    }
    const counts = () => {
      const { coverage, errors } = checkLocaleFiles("fr", catalog, dir);
      assert.deepEqual(errors, []);
      const checked = coverage.reduce((n, c) => n + c.translated, 0);
      const { translated, total } = localeCoverage("fr", dir);
      assert.equal(translated, checked);
      assert.equal(
        total,
        coverage.reduce((n, c) => n + c.total, 0),
      );
      return translated;
    };
    assert.equal(localeCoverage("fr", dir).translated, 0); // no files
    syncLocale("fr", catalog, dir);
    assert.equal(counts(), 0); // empty
    for (const domain of LOCALE_DOMAINS) {
      const source = readFileSync(path.join(dir, "en", `${domain}.json`), "utf8");
      writeFileSync(path.join(dir, "fr", `${domain}.json`), source);
    }
    assert.equal(counts(), 0); // all English
    const file = path.join(dir, "fr", "quests.json");
    const quests = JSON.parse(readFileSync(file, "utf8"));
    quests.bestiary.parts.Head = "Tête";
    quests.bestiary.families[Object.keys(quests.bestiary.families)[0]!] = "Drague";
    quests.quests[Object.keys(quests.quests)[0]!].client = "Un Félyne";
    quests.blob["hunt-stats.o"][Object.keys(quests.blob["hunt-stats.o"])[0]!] = "Œuf";
    writeFileSync(file, JSON.stringify(quests));
    assert.equal(counts(), 4);
  });

  test("a perk keeps the ending the code finds it by, and a name of its own", () => {
    assert.deepEqual(perkNameErrors({}), []);
    const chart = { " Chart": ": mapa", "Desert Chart": "Desierto: mapa" };
    const others = perkNameErrors(chart);
    assert.ok(others.some((e) => e.startsWith('"Swamp Chart" is "Swamp Chart", which must end')));
    assert.ok(!others.some((e) => e.startsWith('"Desert Chart"')));
    assert.match(
      perkNameErrors({ Sprint: "Carrera", Sprinter: "Carrera" }).join(),
      /both "Carrera"/,
    );
    assert.match(perkNameErrors({ Sprint: "Mi Chart" }).join(), /can't end with " Chart"/);
  });

  test("l10n wrap breaks Japanese between characters, and other languages at spaces", () => {
    const dir = tempDir();
    const help =
      "Show or hide your helmet.\nIt's still worn: defense\nand skills stay. In a\nquest, it changes when\nyou're back in town.";
    const wrap = (locale: string, text: string) => {
      mkdirSync(path.join(dir, locale), { recursive: true });
      const file = path.join(dir, locale, "menu.json");
      writeFileSync(file, JSON.stringify({ blob: { "helmet.o": { [help]: text } } }));
      const { failed } = wrapLocaleFiles(locale, catalog, dir);
      return failed.length ? null : JSON.parse(readFileSync(file, "utf8")).blob["helmet.o"][help];
    };
    assert.equal(wrap("ja", "あ".repeat(20)), `${"あ".repeat(14)}\n${"あ".repeat(6)}`);
    assert.equal(wrap("fr", "a".repeat(40)), null);
  });

  test("locales/crowdin-qa.js runs cleanly as a Crowdin function body and enforces limits", () => {
    const qaSrc = readFileSync(path.join(EN_SOURCE_DIR, "..", "crowdin-qa.js"), "utf8");
    const runQa = new Function("crowdin", qaSrc) as (crowdin: {
      source: string;
      translation: string;
      context?: string | { context?: string };
      targetLanguage?: string;
    }) => { success: boolean; message?: string };

    // Valid Spanish help box
    assert.equal(
      runQa({
        source: "Line one\nLine two",
        translation: "Línea uno\nLínea dos",
        context: "START → Whetstone help box (max 28 cols × 6 lines).",
      }).success,
      true,
    );
    // Over-width line rejected
    assert.equal(
      runQa({
        source: "Line one\nLine two",
        translation: "12345678901234567890123456789\nLínea dos",
        context: "START → Whetstone help box (max 28 cols × 6 lines).",
      }).success,
      false,
    );
    // UTF-8 byte ceiling rejected
    assert.equal(
      runQa({
        source: "Hide helmet",
        translation: "áéíóúáéíóúáéíóúáéí",
        context: "START → Whetstone setting label (NAME_BYTES=23: max 20 cols, 23 UTF-8 bytes).",
      }).success,
      false,
    );
    // Exact padded header width enforced
    assert.equal(
      runQa({
        source: " Fir",
        translation: " Fue",
        context: "Bestiary hitzone column header (exact 4 cols including leading spaces).",
      }).success,
      true,
    );
    assert.equal(
      runQa({
        source: " Fir",
        translation: "Fuego",
        context: "Bestiary hitzone column header (exact 4 cols including leading spaces).",
      }).success,
      false,
    );
    // Runtime auto-wrap fit enforced on Hunter's Pact cards
    assert.equal(
      runQa({
        source: "No healing items allowed",
        translation: "Prohibiciones absolutas recuperaciones",
        context: "Hunter's Pact card text (auto-wraps to 2 lines of 22 cols; max 44 cols).",
      }).success,
      false,
    );
  });

  test("locales/crowdin-qa.js reads its limits from Crowdin's context object", () => {
    const qaSrc = readFileSync(path.join(EN_SOURCE_DIR, "..", "crowdin-qa.js"), "utf8");
    const runQa = new Function("crowdin", qaSrc) as (crowdin: object) => { success: boolean };
    const ok = (context: unknown, translation: string) =>
      runQa({ source: "Hide helmet", translation, context, targetLanguage: "fr" }).success;
    const context = "START menu setting (max 20 cols, 23 UTF-8 bytes).";
    // 20 columns, where the limit guessed without a context is 15.
    assert.equal(ok({ context, maxLength: 20 }, "Masquer le heaume ok"), true);
    assert.equal(ok({ context, maxLength: 20 }, "Masquer le heaume non"), false);
    assert.equal(ok(context, "Masquer le heaume ok"), true);
    assert.equal(ok({ maxLength: 20 }, "Masquer le heaume ok"), false);
    assert.equal(ok(undefined, "Masquer"), true);
  });

  test("locales/crowdin-qa.js counts and allows characters as the CI check does", () => {
    const qaSrc = readFileSync(path.join(EN_SOURCE_DIR, "..", "crowdin-qa.js"), "utf8");
    const runQa = new Function("crowdin", qaSrc) as (crowdin: object) => { success: boolean };
    const ok = (translation: string, targetLanguage?: string, cols = 4) =>
      runQa({
        source: "x",
        translation,
        context: { context: `max ${cols} cols` },
        targetLanguage,
      }).success;
    const latin = Array.from({ length: 0x250 - 0xa0 }, (_, k) => String.fromCharCode(0xa0 + k));
    for (const ch of [...latin, ..."★…—“’鷗①ｶ😀", ...japaneseChars()]) {
      for (const lang of ["fr", "ja"]) {
        const allowed = validateTranslation("x", ch, lang).length === 0;
        // Its kanji are a range, so CI alone turns down the few the font may lack.
        if (ch !== "鷗" || lang !== "ja") assert.equal(ok(ch, lang), allowed, `${lang} ${ch}`);
        if (!allowed) continue;
        assert.equal(ok(ch, lang, displayColumns(ch)), true, `${lang} ${ch}`);
        assert.equal(ok(ch, lang, displayColumns(ch) - 1), false, `${lang} ${ch}`);
      }
    }
    assert.equal(ok("あ", undefined), false);
    assert.equal(runQa({ source: "✓", translation: "✓" }).success, true); // left as it is
  });

  for (const locale of LOCALES) {
    if (locale === "en") continue;
    test(`locales/${locale}/ passes all localization checks`, () => {
      const result = checkLocaleFiles(locale, catalog);
      assert.deepEqual(result.errors, []);
    });
    test(`loadLocaleBundle("${locale}") loads merged translations`, () => {
      const bundle = loadLocaleBundle(locale);
      assert.ok(bundle);
      assert.equal(bundle.locale, locale);
      assert.equal(typeof bundle.blob, "object");
    });
  }
});

test("every START menu setting's name is held to its row's room (MENU_SETTING_OBJECTS)", () => {
  const blob = new URL("../blob/", import.meta.url);
  const names = readdirSync(blob)
    .filter((f) => f.endsWith(".c"))
    .flatMap((file) =>
      [
        ...readFileSync(new URL(file, blob), "utf8").matchAll(
          /\bstruct rf_setting \w+ = \{\s*"([^"]+)"/g,
        ),
      ].map((m) => {
        // `perks.c` includes every `perks-*.c`: one object.
        return [file.replace(/^perks-.*(?=\.c$)/, "perks").replace(/\.c$/, ".o"), m[1]!] as const;
      }),
    );
  assert.ok(names.some(([object]) => object === "perks.o"));
  assert.ok(names.length > 30, `found ${names.length}`);
  for (const [object, name] of names) {
    const limit = limitForBlobString(object, name);
    const columns = SWITCH_NAMES.has(name) ? 20 : 19;
    assert.deepEqual([limit.maxCols, limit.maxBytes], [columns, 23], `${object}: ${name}`);
  }
  for (const song of ["No Cold", "Wind Cancel"]) {
    assert.equal(limitForBlobString("horn-songs.o", song).maxCols, 24, `horn-songs.o: ${song}`);
  }
  for (const value of ["Link", "Linked"]) {
    assert.equal(limitForBlobString("link.o", value).maxCols, 9, `link.o: ${value}`);
  }
});

test("every row of photo mode's panel is held to the room its name is copied into", () => {
  const source = readFileSync(new URL("../blob/photo-panel.c", import.meta.url), "utf8");
  const table = /row_names\[ROWS\] = \{([^}]*)\}/.exec(source);
  assert.ok(table, "the panel's row names");
  const names = [...table[1]!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
  assert.ok(names.includes("Gesture") && names.includes("Card border"));
  for (const name of names) assert.equal(limitForBlobString("photo.o", name).maxBytes, 15, name);
});

test("every gesture in photo mode is held to the room between its arrows", () => {
  const source = readFileSync(new URL("../blob/photo-gesture.c", import.meta.url), "utf8");
  const table = /\} gestures\[\] = \{([\s\S]*?)\n\};/.exec(source);
  assert.ok(table, "the panel's gestures");
  const names = [...table[1]!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
  assert.ok(names.includes("Wave") && names.includes("Shrug"));
  for (const name of names) assert.equal(limitForBlobString("photo.o", name).maxCols, 9, name);
});
