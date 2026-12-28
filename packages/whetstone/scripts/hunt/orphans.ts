/** Emulators and servers that end with the hunt that started them, however it ends. */
import { type ChildProcess, spawn } from "node:child_process";
import type { Socket } from "node:net";

/**
 * Has `child` killed once this process is gone. One that's killed outright
 * runs no code to do it, and a PPSSPP left alone plays on for ever. A shell
 * waits on a pipe from this process, which the system closes at its end; in a
 * group of its own, or what's sent to this one's would end it too.
 */
export function endWithUs(child: ChildProcess): void {
  if (!child.pid) return;
  const watcher = spawn("/bin/sh", ["-c", `read -r _; kill -9 ${child.pid}`], {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
  });
  // Neither keeps this process from ending by itself.
  watcher.unref();
  (watcher.stdin as Socket).unref();
  watcher.stdin!.on("error", () => {});
  child.once("exit", () => watcher.kill("SIGKILL"));
}
