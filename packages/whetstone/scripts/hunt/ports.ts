/**
 * An ad hoc server's ports for each hunt. PPSSPP has 27312 and 27313 built in
 * and macOS has one loopback address without sudo, so two hunts' servers can't
 * both be where PPSSPP looks. `ports.c`, loaded into it as it starts, sends it
 * to the hunt's own ports; the PPSSPP on disk stays as it is.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { TOURS } from "./room.js";

export interface AdhocPorts {
  /** Log in, join a group: PPSSPP's 27312. */
  ctl: number;
  /** The packets' relay: PPSSPP's 27313. */
  relay: number;
}

const SOURCE = path.join(import.meta.dirname, "ports.c");

/** `ports.c` compiled, once for each version of it. */
export function portsLibrary(home = TOURS): string {
  if (process.platform !== "darwin") throw new Error("Hunts online need a Mac (ports.c).");
  const key = createHash("sha256").update(readFileSync(SOURCE)).digest("hex").slice(0, 12);
  const library = path.join(home, "ports", `${key}.dylib`);
  if (existsSync(library)) return library;
  mkdirSync(path.dirname(library), { recursive: true });
  // Under a name of its own first: another hunt may be making it too.
  const fresh = `${library}.${process.pid}`;
  execFileSync("/usr/bin/cc", ["-dynamiclib", "-O1", "-Wall", "-Werror", "-o", fresh, SOURCE]);
  renameSync(fresh, library);
  return library;
}

/** In a game's folder: while it's there, the game can't connect to its ad hoc server, or with "relay" in it, to the relay. */
export const networkDown = (dir: string) => path.join(dir, "network-down");

/** What goes before the command line of a program run in `dir` for its ad hoc server to be on `ports`. */
export function through(ports: AdhocPorts, dir: string, home = TOURS): string[] {
  return [
    // Set here and not on the sandbox before it, which macOS strips it from.
    "/usr/bin/env",
    `DYLD_INSERT_LIBRARIES=${portsLibrary(home)}`,
    `HUNT_PORTS=${ports.ctl},${ports.relay}`,
    `HUNT_DOWN=${networkDown(dir)}`,
  ];
}

/** Whether a log says the program it's of goes to `ports`. */
export const goesTo = (log: string, { ctl, relay }: AdhocPorts) =>
  log.includes(`Ad hoc ports: ${ctl},${relay}\n`);
