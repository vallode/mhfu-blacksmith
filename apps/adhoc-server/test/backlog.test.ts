import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { Backlog } from "../src/server/backlog.js";

class Socket extends EventEmitter {
  writableLength = 0;
  readonly writableHighWaterMark = 10;
  constructor(readonly remoteAddress: string) {
    super();
  }
}

/** Has a socket hold `bytes`, and what's to be cut for it. */
const holds = (backlog: Backlog<Socket>, socket: Socket, bytes: number) => {
  socket.writableLength = bytes;
  return backlog.wrote(socket);
};

test("backlog: an address past its allowance loses the connection that took it there", () => {
  const backlog = new Backlog<Socket>(100, 1000);
  const [a, b, c] = ["1.1.1.1", "1.1.1.1", "2.2.2.2"].map((ip) => new Socket(ip));
  assert.equal(holds(backlog, a!, 60), undefined);
  assert.equal(holds(backlog, c!, 90), undefined);
  assert.equal(holds(backlog, b!, 60), b);
  b!.emit("close");
  assert.equal(backlog.total, 150);
  assert.equal(holds(backlog, a!, 90), undefined);
});

test("backlog: past everyone's, the most crowded address pays, not whoever was written to", () => {
  const backlog = new Backlog<Socket>(100, 200);
  const crowd = [50, 40].map((bytes) => {
    const socket = new Socket("1.1.1.1");
    assert.equal(holds(backlog, socket, bytes), undefined);
    return socket;
  });
  holds(backlog, new Socket("2.2.2.2"), 80);
  assert.equal(holds(backlog, new Socket("3.3.3.3"), 40), crowd[0]);
});

test("backlog: what has been read, or was never much, isn't counted", () => {
  const backlog = new Backlog<Socket>(100, 200);
  const socket = new Socket("1.1.1.1");
  holds(backlog, socket, 9);
  assert.equal(backlog.total, 0);
  holds(backlog, socket, 80);
  assert.equal(backlog.total, 80);
  socket.emit("drain");
  assert.equal(backlog.total, 0);
  holds(backlog, socket, 50);
  holds(backlog, socket, 5);
  assert.equal(backlog.total, 0);
  for (let k = 0; k < 20; k++) {
    holds(backlog, socket, 50);
    socket.emit("drain");
  }
  assert.equal(socket.listenerCount("drain"), 1);
});
