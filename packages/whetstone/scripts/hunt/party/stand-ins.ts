/**
 * Hunters with no game: each logs in to the ad hoc server as a Whetstone disc
 * would, joins a hall and stays, so the halls fill up past what this machine
 * could run. They send no hall packets, so they go by their PPSSPP nickname,
 * and a real hunter can't meet them: keep them out of a hall one goes in.
 */
import { connect, type Socket } from "node:net";
import { WHETSTONE_PRODUCT } from "../../../src/patches/online.js";

/** The start of their names, which `Party.strangers` knows them by. */
export const STAND_IN = "Extra ";
/** PPSSPP's own is 2 s; the server drops one silent for a minute in a hall. */
const PING_MS = 5000;

const [PING, LOGIN, CONNECT] = [0, 1, 2];

function hello(n: number, hall: number): Buffer {
  const login = Buffer.alloc(144);
  login[0] = LOGIN;
  Buffer.of(0x02, 0xee, 0, 0, n >> 8, n & 0xff).copy(login, 1);
  login.write(`${STAND_IN}${n}`, 7, "latin1");
  login.write(WHETSTONE_PRODUCT, 135, "latin1");
  const join = Buffer.alloc(9);
  join[0] = CONNECT;
  join.write(`MHP2Q0${String(hall).padStart(2, "0")}`, 1, "latin1");
  return Buffer.concat([login, join]);
}

export class StandIns {
  private readonly sockets: Socket[] = [];
  private readonly pings = setInterval(() => {
    for (const s of this.sockets) if (s.writable) s.write(Buffer.of(PING));
  }, PING_MS);

  /** `hunters[h]` of them in hall `h`, from 0, of the server whose login port is `port`. */
  constructor(port: number, hunters: readonly number[]) {
    for (const [hall, some] of hunters.entries()) {
      for (let k = 0; k < some; k++) {
        const socket = connect(port, "127.0.0.1");
        this.sockets.push(socket);
        socket.on("error", () => undefined); // the test sees who's missing
        socket.resume();
        socket.write(hello(this.sockets.length, hall));
      }
    }
  }

  close(): void {
    clearInterval(this.pings);
    for (const s of this.sockets) s.destroy();
  }
}
