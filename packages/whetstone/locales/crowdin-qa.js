/*
 * Crowdin Custom QA Check for Whetstone's PSP HUD constraints.
 *
 * Paste into Crowdin -> Organization/Project Settings -> QA Checks -> Custom QA Check.
 * Reads the exact column/line/byte limits from each string's Crowdin context
 * (pushed by `pnpm --filter whetstone l10n crowdin-meta`), and mirrors the CI
 * validator (`src/locale.ts` + `src/locale-limits.ts`):
 *   - Per-line MHFU display column width (ignoring ~Cxx, counting ~Bxx/~Ixx as 2, accents as 1)
 *   - Maximum line count (and exact column count for padded table headers)
 *   - Exact printf placeholder types and order (%s, %d, %u, %02d, ...)
 *   - Preserved ~Bxx/~Ixx icons and closed ~C00 colour runs
 *   - MHFU EU PSP font character set (no smart quotes or emoji)
 */
/* global crowdin */

function displayColumns(text) {
  let cols = 0;
  for (let i = 0; i < text.length; ) {
    if (text[i] === "~" && i + 3 < text.length) {
      const kind = text[i + 1];
      if (kind === "C") {
        i += 4;
        continue;
      }
      if (kind === "B" || kind === "I") {
        cols += 2;
        i += 4;
        continue;
      }
    }
    const cp = text.codePointAt(i);
    i += cp > 0xffff ? 2 : 1;
    if (cp === 0x0a) continue;
    if (cp < 0x80) cols += 1;
    else if (cp === 0xd7 || cp === 0xf7) cols += 2;
    else if (cp <= 0xff) cols += 1;
    else cols += 2;
  }
  return cols;
}

function printfSpecs(text) {
  const specs = [];
  const re = /%(%|[-+0 #]*\d*(?:\.\d+)?[hlL]*[diuoxXfFeEgGaAcspn])/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1] !== "%") specs.push(m[0]);
  }
  return specs;
}

function controlCodes(text) {
  const colors = [];
  const buttons = [];
  const icons = [];
  const re = /~([CBI])([0-9A-Za-z]{2})/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1] === "C") colors.push(m[0]);
    else if (m[1] === "B") buttons.push(m[0]);
    else icons.push(m[0]);
  }
  return { colors, buttons, icons };
}

function utf8ByteLength(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i);
    i += cp > 0xffff ? 2 : 1;
    if (cp <= 0x7f) bytes += 1;
    else if (cp <= 0x7ff) bytes += 2;
    else if (cp <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

function fitsRuntimeWrap(text, maxCols, maxLines) {
  const paragraphs = text.split(/\n\n+/);
  let lines = 0;
  for (let p = 0; p < paragraphs.length; p++) {
    if (p > 0) lines += 1;
    const words = paragraphs[p].trim().split(/\s+/).filter(Boolean);
    let current = "";
    for (const word of words) {
      if (displayColumns(word) > maxCols) return false;
      const candidate = current ? `${current} ${word}` : word;
      if (displayColumns(candidate) <= maxCols) {
        current = candidate;
      } else {
        if (current) lines += 1;
        current = word;
      }
    }
    if (current) lines += 1;
  }
  return lines <= maxLines;
}

const ALLOWED_EXTRA = new Set(["\n", "★", "☆", "●", "○", "△", "□", "…", "—", "–", "−", "▶", "◀", "™"]);

function checkWhetstone() {
  const source = crowdin.source || "";
  const translation = crowdin.translation || "";
  const context = crowdin.context || "";
  if (!translation) return { success: true };

  // 1. Printf placeholders (order & types)
  const enSpecs = printfSpecs(source);
  const trSpecs = printfSpecs(translation);
  if (enSpecs.length !== trSpecs.length || enSpecs.some((s, i) => s !== trSpecs[i])) {
    return {
      success: false,
      message: `Printf placeholders must match English order and types: expected [${enSpecs.join(", ")}], got [${trSpecs.join(", ")}].`,
    };
  }

  // 2. Control codes
  const enCodes = controlCodes(source);
  const trCodes = controlCodes(translation);
  const sort = (a) => a.slice().sort().join(",");
  if (sort(enCodes.buttons) !== sort(trCodes.buttons)) {
    return {
      success: false,
      message: `Keep all button icon codes: expected [${enCodes.buttons.join(", ")}].`,
    };
  }
  if (sort(enCodes.icons) !== sort(trCodes.icons)) {
    return {
      success: false,
      message: `Keep all item icon codes: expected [${enCodes.icons.join(", ")}].`,
    };
  }
  if (
    trCodes.colors.some((c) => c !== "~C00") &&
    enCodes.colors.includes("~C00") &&
    !trCodes.colors.includes("~C00")
  ) {
    return { success: false, message: "Opened a ~C colour code without closing with ~C00." };
  }

  // 3. Supported PSP font characters
  for (const ch of translation) {
    const cp = ch.codePointAt(0);
    const ok = (cp >= 0x20 && cp <= 0x7e) || (cp >= 0x00a0 && cp <= 0x00ff) || ALLOWED_EXTRA.has(ch);
    if (!ok) {
      return {
        success: false,
        message: `Unsupported PSP font character ${JSON.stringify(ch)}. Use straight quotes and standard Latin letters.`,
      };
    }
  }

  // 4. Line count & per-line column limits from context note (or fallback to source dimensions)
  const trLines = translation.split(/\r?\n/);
  const exactMatch = /exact (\d+) cols/.exec(context);
  if (exactMatch) {
    const exact = Number(exactMatch[1]);
    if (trLines.length !== 1 || displayColumns(trLines[0]) !== exact) {
      return {
        success: false,
        message: `Must be 1 line of exactly ${exact} columns (got ${displayColumns(trLines[0])}).`,
      };
    }
  } else {
    const multi = /max (\d+) cols × (\d+) lines/.exec(context);
    const single = /max (\d+) cols/.exec(context);
    const enLines = source.split(/\r?\n/);
    const maxCols = multi
      ? Number(multi[1])
      : single
        ? Number(single[1])
        : Math.max(...enLines.map(displayColumns)) + 4;
    const maxLines = multi ? Number(multi[2]) : enLines.length;

    if (trLines.length > maxLines) {
      return {
        success: false,
        message: `Too many lines: ${trLines.length} lines (max ${maxLines}).`,
      };
    }
    for (let i = 0; i < trLines.length; i++) {
      const cols = displayColumns(trLines[i]);
      if (cols > maxCols) {
        return {
          success: false,
          message: `Line ${i + 1} is ${cols} columns (max ${maxCols}): "${trLines[i]}". Wrap earlier or shorten.`,
        };
      }
    }
  }

  // 5. UTF-8 byte ceiling (when present in context note, e.g. NAME_ROOM)
  const byteMatch = /(\d+) UTF-8 bytes/.exec(context);
  if (byteMatch) {
    const maxBytes = Number(byteMatch[1]);
    const bytes = utf8ByteLength(translation);
    if (bytes > maxBytes) {
      return {
        success: false,
        message: `Exceeds fixed buffer size: ${bytes} UTF-8 bytes (max ${maxBytes}).`,
      };
    }
  }

  // 6. Runtime auto-wrap fit (e.g. Hunter's Pact cards: 2 lines of 22 cols)
  const runtimeWrapMatch = /auto-wraps to (\d+) lines of (\d+) cols/.exec(context);
  if (runtimeWrapMatch) {
    const wrapLines = Number(runtimeWrapMatch[1]);
    const wrapCols = Number(runtimeWrapMatch[2]);
    if (!fitsRuntimeWrap(translation, wrapCols, wrapLines)) {
      return {
        success: false,
        message: `Does not wrap within ${wrapLines} lines of ${wrapCols} columns. Shorten slightly.`,
      };
    }
  }

  return { success: true };
}

return checkWhetstone();
