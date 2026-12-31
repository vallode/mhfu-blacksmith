/**
 * Whether the players' ports answer, for the alerts: the server connects to each as a player would,
 * says CHECK_BYTE and waits for it back (Hub.data). That takes the port listening, the connection
 * accepted and what it says read, however many players are on. What it can't see is the event loop
 * stuck for good, which stops this too: Mossie sees that, by /status. Nor the way to these ports from
 * outside, which nothing looks at.
 */
import net from "node:net";
import { CHECK_BYTE } from "../protocol.js";

export const CHECK_EVERY_MS = 30_000;

/** Whether each of the players' ports answers, by name. */
export type PortStates = Record<string, boolean>;

/** What came of the checks. A port is what it was twice running: a pause of the machine fails one. */
export class PortChecks {
  /** Only those known yet. */
  readonly states: PortStates = {};
  private readonly last = new Map<string, boolean>();

  add(name: string, answered: boolean): void {
    if (this.last.get(name) === answered) this.states[name] = answered;
    this.last.set(name, answered);
  }
}

/** Whether `server` answers within `ms`. */
export function answers(server: net.Server, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const at = server.address() as net.AddressInfo | null;
    if (!at) return resolve(false);
    const everywhere = at.address === "::" || at.address === "0.0.0.0";
    const socket = net.connect(at.port, everywhere ? "127.0.0.1" : at.address);
    const done = (answered: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answered);
    };
    const timer = setTimeout(() => done(false), ms);
    timer.unref();
    socket.unref();
    socket.once("connect", () => socket.write(Uint8Array.of(CHECK_BYTE)));
    socket.once("data", (data) => done(data[0] === CHECK_BYTE));
    // Closed without a word.
    socket.once("close", () => done(false));
    socket.on("error", () => done(false));
  });
}
