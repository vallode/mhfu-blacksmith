/**
 * `node:fs` for the browser build. The randomizer reads two kinds of
 * vendored files at run time (the DATA.BIN file list and the name table);
 * the build embeds them and this serves them by the end of their path.
 * Binary files of the build (the cover art and Pokke Village's night music)
 * are fetched by the worker and handed over with `provideFile`. Anything else
 * isn't available in the browser.
 */
import filelist from "mhfu-extract/vendor/fuctool/filelist.csv";
import names from "mhfu-extract/src/strings/names-en.json" with { type: "json" };

const FILES: Record<string, string | Buffer> = {
  "fuctool/filelist.csv": filelist,
  "names-en.json": JSON.stringify(names),
};

/** Serves `data` as the file whose path ends in `suffix`. */
export function provideFile(suffix: string, data: Uint8Array): void {
  FILES[suffix] = Buffer.from(data);
}

function embedded(path: string): string | Buffer | undefined {
  const normal = path.replace(/\\/g, "/");
  for (const [suffix, text] of Object.entries(FILES)) if (normal.endsWith(suffix)) return text;
  return undefined;
}

// Typed loosely: text for the embedded files, a Buffer for the provided ones.
export function readFileSync(path: string): Buffer;
export function readFileSync(
  path: string,
  options: BufferEncoding | { encoding: BufferEncoding },
): string;
export function readFileSync(
  path: string,
  _options?: BufferEncoding | { encoding?: BufferEncoding | null },
): string | Buffer {
  const text = embedded(String(path));
  if (text === undefined) throw new Error(`No file system in the browser (${path})`);
  return text;
}

export function existsSync(path: string): boolean {
  return embedded(String(path)) !== undefined;
}

function unavailable(): never {
  throw new Error("No file system in the browser");
}

export const openSync = unavailable;
export const readSync = unavailable;
export const closeSync = unavailable;
export const fstatSync = unavailable;
export default { readFileSync, existsSync };
