/**
 * The shortcut viewer (docs/moving.md, "Trying variations").
 *
 *   pnpm --filter whetstone shortcuts [--port 4321]        opens the viewer
 *   pnpm --filter whetstone shortcuts page <out.html>      the viewer as one file
 *   pnpm --filter whetstone shortcuts shoot <folder> [--night] [ids]
 *                                                        pictures in the game
 *
 * They read the unpacked disc (`pnpm link:cache`).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { typed } from "../hunt/usage.js";
import { readOptions, saveOption, type Option } from "./options.js";
import { makePage } from "./page.js";
import { shootOptions } from "./shoot.js";

const [command, ...rest] = process.argv.slice(2);

// So that what's to go when this ends goes on Ctrl-C too, which pnpm passes on a second time.
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));

async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return JSON.parse(Buffer.concat(parts).toString()) as unknown;
}

if (command === "page") {
  if (!rest[0]) throw new Error("page <out.html>");
  writeFileSync(typed(rest[0]), await makePage(false));
} else if (command === "shoot") {
  const night = rest.includes("--night");
  const [out, ...ids] = rest.filter((a) => a !== "--night");
  if (!out) throw new Error("shoot <folder> [--night] [ids]");
  const all = readOptions();
  const unknown = ids.filter((id) => !all.some((o) => o.id === id));
  if (unknown.length) throw new Error(`No option ${unknown.join(", ")}.`);
  const options = all.filter((o) => !ids.length || ids.includes(o.id));
  const shots = options.flatMap((option) =>
    ([0, 1] as const).map((end) => ({ option, end, night })),
  );
  for (const { png, walk } of await shootOptions(shots, typed(out)))
    console.log(`${path.basename(png)}  ${walk}`);
} else if (command && command !== "--port") {
  throw new Error(`No command ${command}: page, shoot, or none for the viewer.`);
} else {
  const at = process.argv.indexOf("--port");
  const port = at > 0 ? Number(process.argv[at + 1]) : 4321;
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  createServer((request, response) => {
    const answer = async () => {
      // A site elsewhere can have its own name lead here.
      const { host = "", origin } = request.headers;
      if (!hosts.includes(host) || (origin && !hosts.some((h) => origin === `http://${h}`))) {
        response.writeHead(403).end("not this viewer's page");
        return;
      }
      if (request.method === "GET" && request.url === "/") {
        response.setHeader("content-type", "text/html; charset=utf-8");
        response.end(await makePage(true));
        return;
      }
      // Only the page itself posts here: a site elsewhere can't send JSON without asking first.
      if (request.method !== "POST" || request.headers["content-type"] !== "application/json") {
        response.writeHead(404).end("not found");
        return;
      }
      if (request.url === "/save") {
        saveOption((await bodyOf(request)) as Option);
        response.end("{}");
      } else if (request.url === "/shoot") {
        const { option, night } = (await bodyOf(request)) as { option: Option; night: boolean };
        const out = mkdtempSync(path.join(tmpdir(), "shortcuts-"));
        const shots = ([0, 1] as const).map((end) => ({
          option: { ...option, id: "draft" },
          end,
          night,
        }));
        const made = await shootOptions(shots, out);
        const pictures = made.map(
          ({ png }) => `data:image/png;base64,${readFileSync(png).toString("base64")}`,
        );
        // Kept when something went wrong, for PPSSPP's log.
        rmSync(out, { recursive: true, force: true });
        response.end(JSON.stringify({ pictures, walks: made.map((m) => m.walk) }));
      } else response.writeHead(404).end("not found");
    };
    answer().catch((error: Error) => {
      console.error(error);
      if (!response.headersSent) response.writeHead(500);
      response.end(error.message);
    });
  }).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}/`));
}
