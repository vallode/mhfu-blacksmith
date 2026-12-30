/** The process: starts the server, reports its crashes, and hands over or closes when asked. */
import { writeFileSync } from "node:fs";
import {
  Successor,
  askReload,
  isHeir,
  listenForReload,
  sayRunning,
  writePidFile,
  type ReloadReply,
} from "../handover.js";
import type { Level } from "../logbook.js";
import { fromEnv, systemdDir } from "./env.js";
import { startServer } from "./start.js";

export async function main(): Promise<void> {
  const dir = systemdDir("RUNTIME");
  if (process.argv[2] === "reload") {
    if (!dir) throw new Error("reload needs RUNTIME_DIRECTORY, the running server's");
    const { ok, message } = await askReload(dir);
    console.log(message);
    process.exitCode = ok ? 0 : 1;
    return;
  }

  const heir = isHeir();
  const options = {
    ...fromEnv(),
    log: (line: string, level?: Level) => (level ? console.error(line) : console.log(line)),
  };
  // Left for the next start to report (alerts.ts), then the crash as Node would have it.
  process.on("uncaughtException", (error) => {
    if (options.crashFile) {
      try {
        writeFileSync(
          options.crashFile,
          `${new Date().toISOString()} ${error?.stack ?? String(error)}`,
        );
      } catch {
        // Nowhere to say it but the journal.
      }
    }
    console.error(error);
    process.exit(1);
  });
  const server = await startServer(options, heir);
  console.log(
    `ad hoc server on ${options.host}: control ${server.ctlPort}, relay ${server.poPort}` +
      (server.statsPort ? `; stats on http://${options.statsHost}:${server.statsPort}/stats` : "") +
      (server.statusPort ? `; status on port ${server.statusPort}` : ""),
  );

  let leaving = false;
  const leave = (code: number) => {
    leaving = true;
    // Not before the asking process has its answer and has ended, or systemd calls the reload
    // failed; time for a closed connection's last bytes, too.
    setTimeout(() => process.exit(code), 1000);
  };
  let reloading = false;
  const reload = async (env: NodeJS.ProcessEnv): Promise<ReloadReply> => {
    if (reloading) return { ok: false, message: "already handing over" };
    reloading = true;
    let next: Successor;
    try {
      next = await Successor.start(process.argv[1]!, env);
    } catch (error) {
      reloading = false;
      const message = `still running ${options.release}: the next server failed, ${(error as Error).message}`;
      console.error(message);
      return { ok: false, message };
    }
    // Its path is the next server's from here on, whichever way that one starts.
    control?.close();
    const restart = (why: string): ReloadReply => {
      const message = `restarting: ${why}`;
      console.error(message);
      next.stop();
      leave(1); // systemd starts it
      return { ok: true, message };
    };
    if (!next.compatible) {
      await server.close();
      return restart("this release can't take over from the last");
    }
    try {
      await server.handOver(next);
    } catch (error) {
      return restart(`the handover failed, ${(error as Error).message}`);
    }
    next.release();
    leave(0);
    return { ok: true, message: "handed over" };
  };
  const control = dir ? listenForReload(dir, reload) : undefined;
  if (dir) writePidFile(dir);
  if (heir) sayRunning();

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (leaving) process.exit();
      void server.close().then(() => process.exit(0));
    });
  }
}
