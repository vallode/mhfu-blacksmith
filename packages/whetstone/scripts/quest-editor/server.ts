/**
 * The event quest editor: a local page for making the quests Whetstone's
 * server hands out (`online.eventQuests`, docs/online-hall.md, "Making an
 * event quest"), from a quest on the disc or from nothing. Run it with
 *
 *   pnpm --filter whetstone quest-editor [--disc <iso>] [--dir <folder>] [--port 4320]
 *
 * and open the address it prints. The disc is `--disc`, else `MHFU_DISC`,
 * else the one mhfu-extract's cache was unpacked from. Quests are saved
 * into `--dir` (default `event-quests/` here, which git ignores) as a spec
 * and a `.mib` each (quests.ts); copy the `.mib` files to the server.
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readData } from "game-data";
import { BinaryReader } from "mhfu-extract/src/binary/reader.js";
import { FileSource } from "mhfu-extract/src/container/source.js";
import { readMapGeometry } from "mhfu-extract/src/tables/map-layout.js";
import { OverlaySource, PatchableImage } from "../../src/disc/image.js";
import { loadGame } from "../../src/game/load.js";
import { monsterNames } from "../../src/names.js";
import {
  baseValues,
  build,
  discChoices,
  formSpec,
  listFolder,
  nextFreeId,
  questValues,
  readDisc,
  readSpec,
  removeQuest,
  saveQuest,
  savedSpec,
  type Disc,
  type FormSpec,
} from "./quests.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, "../..");
const ROOT = path.resolve(PKG, "../..");
const IMAGES = path.join(ROOT, "apps/blacksmith/public/images");

const arg = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : undefined;
};
const PORT = Number(arg("port") ?? 4320);
const DIR = path.resolve(arg("dir") ?? path.join(PKG, "event-quests"));

function discPath(): string {
  const given = arg("disc") ?? process.env.MHFU_DISC;
  if (given) return path.resolve(given);
  const manifest = path.join(ROOT, "packages/mhfu-extract/.cache/mhfu/manifest.json");
  if (existsSync(manifest)) {
    const iso = (JSON.parse(readFileSync(manifest, "utf8")) as { isoPath?: string }).isoPath;
    if (iso) return iso;
  }
  throw new Error(
    "no disc: pass --disc <iso>, set MHFU_DISC, or run `pnpm link:cache` so mhfu-extract's manifest names one",
  );
}

async function openDisc(iso: string): Promise<Disc> {
  if (!existsSync(iso)) throw new Error(`the disc ${iso} isn't there`);
  const file = new FileSource(iso);
  try {
    const source = new OverlaySource(file);
    const game = await loadGame(source, new PatchableImage(source).iso);
    let stages: Map<number, number[]> | undefined;
    try {
      const geometry = readMapGeometry(new BinaryReader(game.eboot), game.gameSub.ovl, game.region);
      stages = new Map([...geometry].map(([map, g]) => [map, g.stages]));
    } catch (e) {
      console.log(`Areas go by stage ID: ${(e as Error).message}`);
    }
    return readDisc(iso, game.quests, monsterNames(game), stages);
  } finally {
    file.close();
  }
}

interface ItemDoc {
  colors: string[];
  items: { id: number; icon: number; color: number; name?: { en?: string } | string }[];
}
function items() {
  const doc = readData<ItemDoc>(path.join(ROOT, "data"), "items.json");
  return {
    colors: doc.colors,
    items: doc.items.map((i) => ({
      id: i.id,
      icon: i.icon,
      color: i.color,
      name: typeof i.name === "string" ? i.name : (i.name?.en ?? `Item ${i.id}`),
    })),
  };
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
};
const send = (
  res: ServerResponse,
  status: number,
  body: string | Buffer,
  type = "application/json",
) => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
};
const json = (res: ServerResponse, status: number, value: unknown) =>
  send(res, status, JSON.stringify(value));
const readBody = (req: IncomingMessage) =>
  new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

/**
 * Only this page may use the server: a request must name it as its host (no
 * DNS rebinding), come from its own origin if from any, and a POST must be
 * JSON (a form or another site's no-cors fetch can't send that).
 */
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
function allowed(req: IncomingMessage) {
  if (!HOSTS.has(req.headers.host ?? "")) return false;
  const origin = req.headers.origin;
  if (origin && !HOSTS.has(origin.replace(/^http:\/\//, ""))) return false;
  if (req.method === "POST" && !/^application\/json\b/.test(req.headers["content-type"] ?? ""))
    return false;
  return true;
}

const folder = () => {
  const quests = listFolder(DIR);
  return { dir: DIR, quests, nextId: nextFreeId(quests.map((q) => q.id)) };
};

/** Builds without writing: what the page shows as you type. */
function tryBuild(disc: Disc, spec: FormSpec) {
  try {
    const made = build(disc, spec);
    return {
      ok: true,
      bytes: made.payload.length,
      changes: made.changes,
      quest: questValues(made.payload),
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

async function main() {
  const iso = discPath();
  console.log(`Reading ${iso} …`);
  const disc = await openDisc(iso);
  const choices = discChoices(disc);
  const itemList = items();

  const server = createServer((req, res) => {
    void (async () => {
      try {
        if (!allowed(req)) return json(res, 403, { error: "not this editor's page" });
        const url = new URL(req.url ?? "/", "http://localhost");
        const post = req.method === "POST";
        const body = post ? (JSON.parse(await readBody(req)) as Record<string, unknown>) : {};
        switch (`${req.method} ${url.pathname}`) {
          case "GET /api/data":
            return json(res, 200, { ...choices, items: itemList, folder: folder() });
          case "GET /api/folder":
            return json(res, 200, folder());
          case "GET /api/base":
            return json(res, 200, baseValues(disc, Number(url.searchParams.get("quest"))));
          case "GET /api/quest": {
            const name = url.searchParams.get("name") ?? "";
            return json(res, 200, { name, spec: formSpec(readSpec(DIR, name)) });
          }
          case "POST /api/build":
            return json(res, 200, tryBuild(disc, body.spec as FormSpec));
          case "POST /api/save": {
            const spec = body.spec as FormSpec;
            const made = build(disc, spec);
            saveQuest(
              DIR,
              body.name as string,
              savedSpec(disc, spec),
              made.payload,
              body.was as string | undefined,
            );
            return json(res, 200, { folder: folder(), bytes: made.payload.length });
          }
          case "POST /api/remove":
            removeQuest(DIR, body.name as string);
            return json(res, 200, { folder: folder() });
        }
        const icon = /^\/images\/(item-\d+\.png)$/.exec(url.pathname);
        if (icon) {
          const p = path.join(IMAGES, icon[1]!);
          return existsSync(p)
            ? send(res, 200, readFileSync(p), TYPES[".png"])
            : send(res, 404, "{}");
        }
        const file = url.pathname === "/" ? "page.html" : url.pathname.slice(1);
        if (/^page\.(html|js|css)$/.test(file)) {
          return send(res, 200, readFileSync(path.join(HERE, file)), TYPES[path.extname(file)]);
        }
        json(res, 404, { error: "not found" });
      } catch (e) {
        json(res, 400, { error: e instanceof Error ? e.message : String(e) });
      }
    })();
  });
  // Local only: the page writes files.
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`Event quest editor: http://localhost:${PORT}/`);
    console.log(`Quests are saved in ${DIR}`);
  });
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
