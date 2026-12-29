/**
 * `node:fs` for the browser build. The randomizer reads two kinds of
 * vendored files at run time (the DATA.BIN file list and the name table);
 * the build embeds them and this serves them by the end of their path.
 * Binary files of the build (the cover art) are fetched by the worker and
 * handed over with `provideFile`. Anything else isn't available in the browser.
 */
import filelist from "mhfu-extract/vendor/fuctool/filelist.csv";
import names from "mhfu-extract/src/strings/names-en.json" with { type: "json" };

/** An embedded file's text, or a function that makes it only when it's first read. */
type Embedded = string | Buffer | (() => string);

const FILES: Record<string, Embedded> = {
  "fuctool/filelist.csv": filelist,
  // The name table is large; keep it as an object until a run reads it.
  "names-en.json": () => JSON.stringify(names),
};

/** Serves `data` as the file whose path ends in `suffix`, without copying it. */
export function provideFile(suffix: string, data: Uint8Array): void {
  FILES[suffix] = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function match(path: string): [string, Embedded] | undefined {
  const normal = path.replace(/\\/g, "/");
  for (const entry of Object.entries(FILES)) if (normal.endsWith(entry[0])) return entry;
  return undefined;
}

function embedded(path: string): string | Buffer | undefined {
  const found = match(path);
  if (!found) return undefined;
  const [suffix, content] = found;
  if (typeof content === "function") {
    const text = content();
    FILES[suffix] = text;
    return text;
  }
  return content;
}

export function readFileSync(path: string): Buffer;
export function readFileSync(path: string, encoding: BufferEncoding): string;
export function readFileSync(path: string, encoding?: BufferEncoding): Buffer | string {
  const content = embedded(String(path));
  if (content === undefined) throw new Error(`No file system in the browser (${path})`);
  if (typeof content === "string") {
    if (encoding === undefined) return Buffer.from(content, "utf8");
    if (encoding === "utf8" || encoding === "utf-8") return content;
    return Buffer.from(content, "utf8").toString(encoding);
  }
  return encoding === undefined ? content : content.toString(encoding);
}

export function existsSync(path: string): boolean {
  return match(String(path)) !== undefined;
}

function unavailable(): never {
  throw new Error("No file system in the browser");
}

export const openSync = unavailable;
export const readSync = unavailable;
export const closeSync = unavailable;
export const fstatSync = unavailable;
export default { readFileSync, existsSync };
