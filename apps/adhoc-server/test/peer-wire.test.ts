import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTROL,
  DATAGRAM,
  DELIVER,
  PTP,
  decodeFrame,
  encodeFrame,
  isReliable,
  type PeerFrame,
  type PeerHunter,
  type PeerMessage,
} from "../src/peer-wire.js";

const utf8 = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));

function roundTripMessage(message: PeerMessage): PeerMessage {
  const frame = decodeFrame(encodeFrame({ type: CONTROL, message }));
  assert.equal(frame.type, CONTROL);
  if (frame.type !== CONTROL) throw new Error("not a control frame");
  return frame.message;
}

/** The message with every Uint8Array field replaced by `convert`'s result. */
function mapBytes(value: unknown, convert: (bytes: Uint8Array) => Uint8Array): unknown {
  if (value instanceof Uint8Array) return convert(value);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapBytes(v, convert)]));
  }
  return value;
}

/** The bytes copied into the middle of a larger Buffer, as a view of it. */
function offsetView(bytes: Uint8Array): Buffer {
  const big = Buffer.alloc(bytes.length + 5, 0xee);
  Buffer.from(bytes).copy(big, 3);
  return big.subarray(3, 3 + bytes.length);
}

const hunter: PeerHunter = { id: "aa".repeat(16), discordName: "狩人🎯", account: "alice-日本" };

const messages: PeerMessage[] = [
  {
    t: "login",
    id: 0xffffffff,
    mac: "02:00:00:00:00:01",
    name: utf8("ハンター"),
    product: "MHP2G日本語",
    ip: 0xc0a80101,
    addr: "2001:db8::1",
    stamp: 0xffffffff,
    hunter,
    hallName: utf8("集会所"),
  },
  { t: "logout", id: 7 },
  { t: "join", id: 7, group: "ホール" },
  { t: "join", id: 7, group: "ホール", already: true },
  { t: "leave", id: 7 },
  {
    t: "socket",
    id: 0xffffffff,
    kind: "pdp",
    mac: "02:00:00:00:00:01",
    port: 65535,
    addr: "203.0.113.5",
    stamp: 123456,
    version: 2,
    identity: utf8("id-é"),
  },
  { t: "gone", id: 7 },
  { t: "offset", mac: "02:00:00:00:00:01", offset: 10000 },
  { t: "ghost", id: 7, version: 1, identity: utf8("ghost") },
  {
    t: "hall",
    on: 1,
    id: 7,
    mac: "02:00:00:00:00:01",
    name: utf8("ホール"),
    state: 3,
    taker: "たける",
    outFor: 1500,
  },
  { t: "hunting", on: 1, id: 7, mac: "02:00:00:00:00:01", for: 200 },
  { t: "told", on: 1, id: 7, mac: "02:00:00:00:00:01", ms: 174 },
  { t: "measure", mac: "02:00:00:00:00:01" },
  {
    t: "measured",
    mac: "02:00:00:00:00:01",
    figures: { ms: 30.5, jitterMs: 2, lowMs: 28, resent: 0.01 },
  },
  { t: "hunter", id: 7, hunter },
  { t: "proven", id: 7 },
  { t: "chat", id: 7, text: utf8("こんにちは") },
  { t: "say", id: 7, text: utf8("👋") },
  {
    t: "connect",
    stream: 0xffffffff,
    mac: "02:00:00:00:00:01",
    port: 65535,
    dmac: "ffffffffffff",
    dport: 65535,
    addr: "2001:db8::2",
  },
  { t: "accepted", stream: 0xffffffff, port: 65535 },
  { t: "close", stream: 0xffffffff, ours: true },
];

const minimal: PeerMessage[] = [
  {
    t: "login",
    id: 1,
    mac: "02:00:00:00:00:01",
    name: utf8("A"),
    product: "ULES01213",
    ip: 1,
    stamp: 2,
  },
  { t: "socket", id: 2, kind: "listen", mac: "02:00:00:00:00:01", port: 0, stamp: 3 },
  { t: "offset", mac: "02:00:00:00:00:01" },
  { t: "offset", mac: "02:00:00:00:00:01", offset: 0 },
  { t: "says", id: 3, state: 4, taker: "020000000002", group: "MHP2/MHP2Q000" },
  { t: "ghost", id: 3, version: 1 },
  { t: "hall", on: 1, id: 7, mac: "02:00:00:00:00:01" },
  { t: "hall", on: 1, id: 7, mac: "02:00:00:00:00:01", state: 0 },
  { t: "hunter", id: 4 },
  { t: "proven", id: 4, hunter: { id: "bb".repeat(16) } },
  {
    t: "connect",
    stream: 1,
    mac: "02:00:00:00:00:01",
    port: 1,
    dmac: "000000000000",
    dport: 0,
  },
  { t: "close", stream: 0, ours: false },
];

test("every message variant round trips, byte fields as Uint8Array, Buffer or an offset view", () => {
  for (const message of [...messages, ...minimal]) {
    assert.deepEqual(roundTripMessage(message), message, message.t);
    const asBuffers = mapBytes(message, (b) => Buffer.from(b)) as PeerMessage;
    assert.deepEqual(roundTripMessage(asBuffers), message, `${message.t} as Buffer`);
    const asViews = mapBytes(message, offsetView) as PeerMessage;
    assert.deepEqual(roundTripMessage(asViews), message, `${message.t} as an offset view`);
  }
});

test("optional fields left undefined are absent after a round trip", () => {
  const cases: [PeerMessage, string[]][] = [
    [
      {
        t: "login",
        id: 1,
        mac: "02:00:00:00:00:01",
        name: utf8("A"),
        product: "ULES01213",
        ip: 1,
        stamp: 2,
        addr: undefined,
        hunter: undefined,
        hallName: undefined,
      },
      ["addr", "hunter", "hallName"],
    ],
    [
      {
        t: "socket",
        id: 2,
        kind: "pdp",
        mac: "02:00:00:00:00:01",
        port: 1,
        stamp: 2,
        addr: undefined,
        version: undefined,
        identity: undefined,
      },
      ["addr", "version", "identity"],
    ],
    [{ t: "offset", mac: "02:00:00:00:00:01", offset: undefined }, ["offset"]],
    [{ t: "ghost", id: 3, version: 2, identity: undefined }, ["identity"]],
    [
      {
        t: "hall",
        on: 1,
        id: 7,
        mac: "02:00:00:00:00:01",
        name: undefined,
        state: undefined,
        taker: undefined,
      },
      ["name", "state", "taker"],
    ],
    [{ t: "measured", mac: "02:00:00:00:00:01", figures: undefined }, ["figures"]],
    [{ t: "hunter", id: 4, hunter: undefined }, ["hunter"]],
    [{ t: "proven", id: 4, hunter: undefined }, ["hunter"]],
    [
      {
        t: "connect",
        stream: 1,
        mac: "02:00:00:00:00:01",
        port: 1,
        dmac: "000000000000",
        dport: 0,
        addr: undefined,
      },
      ["addr"],
    ],
  ];
  for (const [message, absent] of cases) {
    const back = roundTripMessage(message);
    for (const key of absent) {
      assert.equal(Object.hasOwn(back, key), false, `${message.t}.${key}`);
    }
  }
  const bare = roundTripMessage({
    t: "hunter",
    id: 1,
    hunter: { id: "cc".repeat(16), discordName: undefined, account: undefined },
  });
  assert.equal(bare.t, "hunter");
  if (bare.t === "hunter") assert.deepEqual(bare.hunter, { id: "cc".repeat(16) });
});

type PtpFrame = Extract<PeerFrame, { type: typeof PTP }>;
type DatagramFrame = Extract<PeerFrame, { type: typeof DATAGRAM }>;
type DeliverFrame = Extract<PeerFrame, { type: typeof DELIVER }>;

test("PTP frames round trip with an empty payload, both ends and the largest stream", () => {
  const frames: PtpFrame[] = [
    { type: PTP, stream: 0, ours: false, data: new Uint8Array() },
    { type: PTP, stream: 0xffffffff, ours: true, data: Uint8Array.of(1, 2, 3) },
    { type: PTP, stream: 0xffffffff, ours: false, data: offsetView(Uint8Array.of(4, 5)) },
  ];
  for (const frame of frames) {
    const back = decodeFrame(encodeFrame(frame));
    assert.equal(back.type, PTP);
    if (back.type !== PTP) throw new Error("not a PTP frame");
    assert.equal(back.stream, frame.stream);
    assert.equal(back.ours, frame.ours);
    assert.deepEqual([...back.data], [...frame.data]);
  }
});

test("datagram frames round trip with an empty payload, the largest values and port", () => {
  const frames: DatagramFrame[] = [
    { type: DATAGRAM, from: 0, dmac: 0, dport: 0, payload: new Uint8Array() },
    {
      type: DATAGRAM,
      from: 0xffffffff,
      dmac: 0xffffffffffff,
      dport: 65535,
      payload: Uint8Array.of(1, 2),
    },
    {
      type: DATAGRAM,
      from: 0xffffffff,
      dmac: 0xffffffffffff,
      dport: 65535,
      payload: offsetView(Uint8Array.of(3, 4)),
    },
  ];
  for (const frame of frames) {
    const back = decodeFrame(encodeFrame(frame));
    assert.equal(back.type, DATAGRAM);
    if (back.type !== DATAGRAM) throw new Error("not a datagram frame");
    assert.equal(back.from, frame.from);
    assert.equal(back.dmac, frame.dmac);
    assert.equal(back.dport, frame.dport);
    assert.deepEqual([...back.payload], [...frame.payload]);
  }
});

test("deliver frames round trip with an empty payload, the largest values and port", () => {
  const frames: DeliverFrame[] = [
    { type: DELIVER, to: 0, mac: new Uint8Array(6), port: 0, payload: new Uint8Array() },
    {
      type: DELIVER,
      to: 0xffffffff,
      mac: Uint8Array.of(2, 0, 0, 0, 0, 1),
      port: 65535,
      payload: Uint8Array.of(9, 8),
    },
    {
      type: DELIVER,
      to: 0xffffffff,
      mac: offsetView(Uint8Array.of(2, 0, 0, 0, 0, 2)),
      port: 65535,
      payload: offsetView(Uint8Array.of(7)),
    },
  ];
  for (const frame of frames) {
    const back = decodeFrame(encodeFrame(frame));
    assert.equal(back.type, DELIVER);
    if (back.type !== DELIVER) throw new Error("not a deliver frame");
    assert.equal(back.to, frame.to);
    assert.deepEqual([...back.mac], [...frame.mac]);
    assert.equal(back.port, frame.port);
    assert.deepEqual([...back.payload], [...frame.payload]);
  }
});

test("isReliable: only CONTROL and PTP have to arrive", () => {
  assert.equal(isReliable(CONTROL), true);
  assert.equal(isReliable(PTP), true);
  assert.equal(isReliable(DATAGRAM), false);
  assert.equal(isReliable(DELIVER), false);
  assert.equal(isReliable(4), false);
  assert.equal(isReliable(255), false);
});

test("decodeFrame throws at a frame cut short of its header", () => {
  for (const [type, header] of [
    [PTP, 6],
    [DATAGRAM, 13],
    [DELIVER, 13],
  ] as const) {
    assert.throws(() => decodeFrame(Uint8Array.of(type)), /cut short/);
    const short = new Uint8Array(header - 1);
    short[0] = type;
    assert.throws(() => decodeFrame(short), /cut short/);
  }
});

test("decodeFrame throws at an unknown frame type, or no frame at all", () => {
  for (const type of [4, 5, 250, 255]) {
    assert.throws(() => decodeFrame(Uint8Array.of(type)), new RegExp(`frame type ${type}`));
  }
  assert.throws(() => decodeFrame(Uint8Array.of(9, 1, 2)), /frame type 9/);
  assert.throws(() => decodeFrame(new Uint8Array()), /frame type/);
});

test("decodeFrame throws at a control frame that isn't JSON or has no message", () => {
  const control = (text: string) => Uint8Array.of(CONTROL, ...utf8(text));
  for (const text of ["{", "not json", '{"t":']) {
    assert.throws(() => decodeFrame(control(text)), SyntaxError);
  }
  assert.throws(() => decodeFrame(Uint8Array.of(CONTROL)), SyntaxError);
  for (const text of ["null", "7", '"x"', "[]", "{}", '{"nope":1}', '{"t":7}', '{"t":null}']) {
    assert.throws(() => decodeFrame(control(text)), /a control frame with no message/);
  }
});

test("a frame decodes from a view with bytes around it, leaving them out of its payload", () => {
  const frames: PeerFrame[] = [
    { type: CONTROL, message: { t: "chat", id: 7, text: utf8("こんにちは") } },
    { type: PTP, stream: 0xffffffff, ours: true, data: Uint8Array.of(1, 2, 3) },
    {
      type: DATAGRAM,
      from: 0xffffffff,
      dmac: 0xffffffffffff,
      dport: 65535,
      payload: Uint8Array.of(4, 5),
    },
    {
      type: DELIVER,
      to: 0xffffffff,
      mac: Uint8Array.of(1, 2, 3, 4, 5, 6),
      port: 65535,
      payload: Uint8Array.of(6),
    },
  ];
  for (const frame of frames) {
    const encoded = encodeFrame(frame);
    const big = new Uint8Array(encoded.length + 10).fill(0xee);
    big.set(encoded, 5);
    const view = big.subarray(5, 5 + encoded.length);
    assert.deepEqual([...encodeFrame(decodeFrame(view))], [...encoded], `${frame.type} view`);
    const fromBuffer = Buffer.from(big).subarray(5, 5 + encoded.length);
    assert.ok(fromBuffer.byteOffset >= 5);
    assert.deepEqual(
      [...encodeFrame(decodeFrame(fromBuffer))],
      [...encoded],
      `${frame.type} Buffer view`,
    );
  }
});

test("decoded payloads and MACs are views of the input, not copies", () => {
  const frames: PeerFrame[] = [
    { type: PTP, stream: 9, ours: true, data: Uint8Array.of(1, 2, 3) },
    {
      type: DATAGRAM,
      from: 9,
      dmac: 0x010203040506,
      dport: 7,
      payload: Uint8Array.of(4, 5),
    },
    {
      type: DELIVER,
      to: 9,
      mac: Uint8Array.of(2, 0, 0, 0, 0, 9),
      port: 7,
      payload: Uint8Array.of(6),
    },
  ];
  for (const frame of frames) {
    const encoded = encodeFrame(frame);
    const big = new Uint8Array(encoded.length + 8).fill(0xaa);
    big.set(encoded, 4);
    const view = big.subarray(4, 4 + encoded.length);
    const back = decodeFrame(view);
    if (back.type === PTP) {
      assert.equal(back.data.buffer, big.buffer);
      assert.equal(back.data.byteOffset, 4 + 6);
      assert.deepEqual([...back.data], [1, 2, 3]);
      big[4 + 6] = 9;
      assert.equal(back.data[0], 9);
    } else if (back.type === DATAGRAM) {
      assert.equal(back.payload.buffer, big.buffer);
      assert.equal(back.payload.byteOffset, 4 + 13);
      assert.deepEqual([...back.payload], [4, 5]);
      big[4 + 13] = 8;
      assert.equal(back.payload[0], 8);
    } else {
      assert.equal(back.type, DELIVER);
      assert.equal(back.mac.buffer, big.buffer);
      assert.equal(back.mac.byteOffset, 4 + 5);
      assert.equal(back.payload.buffer, big.buffer);
      assert.equal(back.payload.byteOffset, 4 + 13);
      big[4 + 5] = 7;
      big[4 + 13] = 9;
      assert.equal(back.mac[0], 7);
      assert.equal(back.payload[0], 9);
    }
  }
});

test("control byte fields unpack from exact offset views, including empty and all byte values", () => {
  const empty = new Uint8Array(0);
  const every = offsetView(Uint8Array.from({ length: 256 }, (_, i) => i));
  const message: PeerMessage = {
    t: "login",
    id: 1,
    mac: "02:00:00:00:00:01",
    name: every,
    product: "ULES01213",
    ip: 1,
    stamp: 2,
    hallName: empty,
  };
  const back = roundTripMessage(message);
  assert.equal(back.t, "login");
  if (back.t !== "login") throw new Error("not a login");
  assert.deepEqual([...back.name], [...every]);
  assert.equal(Buffer.isBuffer(back.name), false);
  assert.equal(back.hallName?.length, 0);
  assert.equal(Buffer.isBuffer(back.hallName), false);
});
