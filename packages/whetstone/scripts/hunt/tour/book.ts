/**
 * The UI book (docs/ui.md) with its pictures: the page's `shot` comments each
 * name a scene and a crop of it, cut from this checkout's build.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { OWN } from "./builds.js";

const WIDTH = 480;
const HEIGHT = 272;
export const PAGE = path.join(OWN, "docs/ui.md");

export interface Shot {
  scene: string;
  left: number;
  top: number;
  width: number;
  height: number;
  caption: string;
}
export interface Section {
  title: string;
  /** The section's markdown, a shot's comment on a line of its own. */
  lines: string[];
  shots: Shot[];
}

const SHOT = /^<!-- shot: (\S+) (\d+),(\d+),(\d+),(\d+)(?:: (.+))? -->$/;

export function parseShot(line: string): Shot | null {
  if (!line.startsWith("<!-- shot")) return null;
  const found = SHOT.exec(line);
  if (!found) throw new Error(`Not a shot, as in <!-- shot: start 0,0,480,272 -->: ${line}`);
  const [left, top, width, height] = found.slice(2, 6).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  if (!width || !height || left + width > WIDTH || top + height > HEIGHT) {
    throw new Error(`Past the edge of the ${WIDTH} by ${HEIGHT} screen: ${line}`);
  }
  return { scene: found[1]!, left, top, width, height, caption: found[6] ?? "" };
}

/** The page's `##` sections; what's before the first is under its `#` title. */
export function sections(markdown: string): Section[] {
  const all: Section[] = [];
  for (const line of markdown.split("\n")) {
    const title = /^##? (.+)$/.exec(line)?.[1];
    if (title) {
      all.push({ title, lines: [], shots: [] });
      continue;
    }
    const section = all.at(-1);
    if (!section) continue;
    section.lines.push(line);
    const shot = parseShot(line);
    if (shot) section.shots.push(shot);
  }
  return all;
}

/** The sections with one of `words` in their titles; all of them for none. */
export function pick(all: Section[], words: string[]): Section[] {
  if (!words.length) return all;
  for (const word of words) {
    if (!all.some((s) => s.title.toLowerCase().includes(word.toLowerCase()))) {
      const titles = all.map((s) => s.title).join(", ");
      throw new Error(
        `No section of docs/ui.md has "${word}" in its title.${titles ? ` Sections: ${titles}.` : ""}`,
      );
    }
  }
  return all.filter((s) => words.some((w) => s.title.toLowerCase().includes(w.toLowerCase())));
}

export const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, "")
    .replaceAll(" ", "-");

const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function inline(text: string): string {
  return text
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.startsWith("`") && part.length > 1
        ? `<code>${escape(part.slice(1, -1))}</code>`
        : escape(part)
            .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
            // A link to another page goes nowhere from here: its words stay.
            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, words: string, to: string) =>
              to.startsWith("#") ? `<a href="${to}">${words}</a>` : words,
            ),
    )
    .join("");
}

/** The little markdown docs/ui.md uses. `picture` gives a shot's HTML. */
export function toHtml(lines: string[], picture: (shot: Shot) => string): string {
  const out: string[] = [];
  let k = 0;
  const run = (test: (line: string) => boolean) => {
    const from = k;
    while (k < lines.length && test(lines[k]!)) k++;
    return lines.slice(from, k);
  };
  const plain = (line: string) => !!line.trim() && !/^(<!-- shot| {4}|\||- )/.test(line);
  while (k < lines.length) {
    const line = lines[k]!;
    const shot = parseShot(line);
    if (shot) {
      k++;
      out.push(`<figure>${picture(shot)}<figcaption>${inline(shot.caption)}</figcaption></figure>`);
    } else if (line.startsWith("|")) {
      const [head, , ...rows] = run((l) => l.startsWith("|")).map((l) =>
        l
          .slice(1, l.lastIndexOf("|"))
          .split("|")
          .map((c) => inline(c.trim())),
      );
      const row = (cells: string[], tag: string) =>
        `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join("")}</tr>`;
      out.push(
        `<div class="wide"><table>${row(head!, "th")}${rows.map((r) => row(r, "td")).join("")}</table></div>`,
      );
    } else if (line.startsWith("- ")) {
      const items: string[] = [];
      for (const l of run((l) => l.startsWith("- ") || l.startsWith("  "))) {
        if (l.startsWith("- ")) items.push(l.slice(2));
        else items[items.length - 1] += ` ${l.trim()}`;
      }
      out.push(`<ul>${items.map((i) => `<li>${inline(i)}</li>`).join("")}</ul>`);
    } else if (line.startsWith("    ")) {
      const code = run((l) => l.startsWith("    ")).map((l) => l.slice(4));
      out.push(`<pre>${escape(code.join("\n"))}</pre>`);
    } else if (plain(line)) out.push(`<p>${inline(run(plain).join(" "))}</p>`);
    else k++;
  }
  return out.join("\n");
}

const STYLE = `
:root { color-scheme: dark }
body { margin: 0; background: #12181a; color: #e8e6dc; font: 15px/1.55 ui-sans-serif, system-ui, sans-serif }
main { max-width: 1000px; margin: 0 auto; padding: 32px 20px 80px }
h1, h2 { color: #ffff52; font-weight: 600; text-wrap: balance }
h2 { margin: 48px 0 12px; padding: 5px 10px; background: #3a4450; border-top: 2px solid #2f6b6b; border-bottom: 2px solid #2f6b6b; font-size: 19px }
p, ul { max-width: 72ch } a { color: #7fd0c8 }
nav { display: flex; flex-wrap: wrap; gap: 4px 16px }
code, pre { font: 13px/1.5 ui-monospace, monospace; color: #ffa563 }
pre { padding: 12px; background: #1c2426; overflow-x: auto }
.wide { overflow-x: auto } table { border-collapse: collapse }
th, td { padding: 5px 14px 5px 0; border-bottom: 1px solid #37423f; text-align: left; vertical-align: top }
th { color: #ffff52; font-weight: 500 }
figure { display: inline-block; margin: 8px 16px 12px 0; vertical-align: top; max-width: 100% }
figure img { display: block; max-width: 100%; height: auto; image-rendering: pixelated; outline: 1px solid #37423f }
figcaption { margin-top: 5px; color: #b9bdb0; font-size: 14px }
`;

/** Cuts the sections' pictures into `out` and writes the page of them; says where each is. */
export async function writeBook(
  chosen: Section[],
  sceneFile: (scene: string) => string,
  out: string,
  log: (line: string) => void = console.log,
): Promise<string> {
  mkdirSync(out, { recursive: true });
  /** By what the shot says: the page is read again as it becomes HTML. */
  const cuts = new Map<string, string>();
  for (const { title, shots } of chosen) {
    for (const [k, shot] of shots.entries()) {
      const { scene, caption, ...crop } = shot;
      const file = path.join(out, `${slug(title)}-${k + 1}.png`);
      // Twice the size: the game's text is too small to judge at its own.
      const cut = await sharp(sceneFile(scene)).extract(crop).png().toBuffer();
      const big = await sharp(cut)
        .resize(crop.width * 2, crop.height * 2, { kernel: "nearest" })
        .png()
        .toBuffer();
      writeFileSync(file, big);
      cuts.set(JSON.stringify(shot), big.toString("base64"));
      log(`${title}${caption && `: ${caption}`} (${scene})\n  ${file}`);
    }
  }
  const picture = (shot: Shot) =>
    `<img alt="${escape(shot.scene)}" title="${escape(shot.scene)}" width="${shot.width * 2}" height="${shot.height * 2}" src="data:image/png;base64,${cuts.get(JSON.stringify(shot))}">`;
  const body = chosen.map(({ title, lines }, k) => {
    const tag = !k && title === "The UI book" ? "h1" : "h2";
    return `<${tag} id="${slug(title)}">${escape(title)}</${tag}>\n${toHtml(lines, picture)}`;
  });
  const links = chosen.map(({ title }) => `<a href="#${slug(title)}">${escape(title)}</a>`);
  const html = path.join(out, "book.html");
  rmSync(html, { force: true });
  writeFileSync(
    html,
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The UI book</title><style>${STYLE}</style><main><nav>${links.join("")}</nav>${body.join("\n")}</main></html>`,
  );
  log(
    cuts.size
      ? `Browser overview (for a browser, embeds base64 PNGs; inspect the .png crops above instead)\n  ${html}`
      : `Browser overview (for a browser; no .png crops in these sections)\n  ${html}`,
  );
  return html;
}

export const readPage = () => sections(readFileSync(PAGE, "utf8"));
