/**
 * The worker's runs: Whetstone's `runWhetstone` over the user's file, which
 * keeps every write in memory, sent back as ranges of that file plus changed
 * sectors. With the mods, the blob and their data this is nearly all of the
 * worker's code, so it's a script of its own (dist/worker-run.js) that
 * worker.ts loads after the check, which has none of it to wait for.
 *
 * It's bundled whole, sharing only `RunPart` (protocol.ts) with worker.js, so
 * after a deploy a page's older worker.js can load a newer one, and refuses
 * a run by one of another release.
 */
import type { Locale, LocaleBundle } from "whetstone/src/locale.js";
import { runWhetstone } from "whetstone/src/run.js";
import { applyWhetstoneSettings, defaultWhetstoneSettings } from "whetstone/src/settings.js";
import { WHETSTONE_VERSION } from "whetstone/src/version.js";
import { clearDiscFiles, openDiscFile, type DiscFile } from "./disc-file.js";
import { reading, type BlobSource } from "./disc-source.js";
import { failure } from "./failure.js";
import { PieceStore } from "./piece-store.js";
import type { Response, RunPart, RunRequest, Segment } from "./protocol.js";
import { toSegments } from "./segments.js";
import { provideFile } from "./shims/fs.js";

/** Fetches a file of the build, for the shared code to read as a file. */
async function fetchAsset(url: string, what: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Couldn't load ${what}. Reload the page and try again.`);
  return new Uint8Array(await response.arrayBuffer());
}

/** The build's cover art and Pokke Village's night music, fetched once between requests. */
let assets: Promise<void> | null = null;

/** Fetches the build's cover art and Pokke Village's night music, together. */
function loadAssets(): Promise<void> {
  assets ??= Promise.all([
    fetchAsset("images/ICON0.PNG", "the cover art").then((icon) =>
      provideFile("assets/ICON0.PNG", icon),
    ),
    fetchAsset("audio/pokke-night.at3", "the night music").then((night) =>
      provideFile("assets/pokke-night.at3", night),
    ),
  ]).then(
    () => {},
    (error: unknown) => {
      // Don't keep a failed load: a later run can try again.
      assets = null;
      throw error;
    },
  );
  return assets;
}

/** Fetches a merged community translation bundle when a non-English language is chosen. */
async function loadLocale(locale: Locale): Promise<LocaleBundle | undefined> {
  if (locale === "en") return undefined;
  const response = await fetch(`locales/${locale}.json`);
  if (!response.ok) {
    throw new Error(`Couldn't load the ${locale} language pack. Reload the page and try again.`);
  }
  return (await response.json()) as LocaleBundle;
}

/** Whether the browser has a Blob's bytes: reading one it dropped, for want of room, fails. */
function kept(blob: Blob): boolean {
  try {
    new FileReaderSync().readAsArrayBuffer(blob.slice(0, 1));
    return true;
  } catch {
    return false;
  }
}

/** The last run's file, if its disc needed one. */
let discFile: DiscFile | null = null;

function releaseDiscFile(): void {
  discFile?.release();
  discFile = null;
}

async function run(
  request: RunRequest,
  source: BlobSource,
  post: (message: Response) => void,
): Promise<Response> {
  // The page let go of it as it asked for this run.
  releaseDiscFile();
  await clearDiscFiles();
  const settings = applyWhetstoneSettings(defaultWhetstoneSettings(), { ...request.settings });
  await loadAssets();
  const localeBundle = await loadLocale(settings["mods.language"]);
  let done = 0;
  const progress = (now: number) => {
    done = now;
    if (request.progress) post({ type: "progress", done });
  };
  const result = await runWhetstone(
    source,
    settings,
    { ...request.options, ...(localeBundle && { localeBundle }) },
    (line) => post({ type: "log", line }),
    progress,
  );
  const { report, noUndo } = result;
  if (!result.segments) {
    return { type: "done", report, segments: null, noUndo, file: null };
  }
  if (result.segments.some((s) => s.kind === "transformed")) {
    post({ type: "log", line: "Writing DATA.BIN without its cipher..." });
  }
  // What the run left of the bar is DATA.BIN's. Drop the read cache's 32 MB before making segments.
  const before = done;
  source.close();
  const store = new PieceStore(kept, async () => (discFile = await openDiscFile()));
  let segments: Segment[];
  try {
    segments = await toSegments(result.segments, source, store, (part) =>
      progress(before + (1 - before) * part),
    );
    // `reading` fails the run for it, even if the shared code got by.
    if (source.failure) throw source.failure;
  } catch (error) {
    await store.discard();
    discFile = null;
    throw error;
  }
  const file = (discFile as DiscFile | null)?.name ?? null;
  if (file) {
    post({
      type: "log",
      line: "The browser's memory for downloads is full: used its storage too.",
    });
  }
  return { type: "done", report, segments, noUndo, file };
}

const part: RunPart = {
  version: WHETSTONE_VERSION,
  run: (request, post) =>
    reading(request.iso, (source) => run(request, source, post)).catch(failure),
  release: releaseDiscFile,
};
(self as unknown as { whetstoneRun?: RunPart }).whetstoneRun = part;
