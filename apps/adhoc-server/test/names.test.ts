import assert from "node:assert/strict";
import { test } from "node:test";
import { ghostPacket, identityPacket, statePacket } from "../src/ghost.js";
import { foldName, Names, untagged, vouched } from "../src/names.js";

const names = new Names([
  { name: "Vallode", discordId: "1" },
  { name: "Arxx", discordId: "2" },
  { name: "Arxx", discordId: "3" },
  { name: "Kusha", discordId: "5" },
  { discordId: "4" },
]);

test("a protected name is its accounts' alone, in any case and spacing and with lookalikes", () => {
  for (const name of [
    "Vallode",
    "VALLODE",
    "V a l l o d e",
    "[Vallode].",
    "VaIlode",
    "Va11ode",
    "Vall0de",
    "Vаllоde", // Cyrillic а and о
    "Ｖａｌｌｏｄｅ", // full width
    "Vållodé",
  ]) {
    assert.equal(names.allows(name, undefined), false, name);
    assert.equal(names.allows(name, "2"), false, name);
    assert.equal(names.allows(name, "1"), true, name);
  }
  assert.equal(names.allows("Λrxx", undefined), false);
  assert.equal(names.allows("Arxx", "2"), true, "a name may have two accounts");
  assert.equal(names.allows("Arxx", "3"), true);
  assert.equal(names.allows("Arxx", "4"), false, "an account with no name protects none");
});

test("other names are anyone's: ones that only hold a protected one, and ones of no letters", () => {
  for (const name of ["Val", "Vallodes", "Kushala", "Mark", "Arx", "", "!?", "ハンター", "Hunter"])
    assert.equal(names.allows(name, undefined), true, name);
  assert.equal(foldName("ハンター").length > 0, true, "other scripts keep their letters");
});

test("foldName: an ASCII name folds as it does with a character of another script beside it", () => {
  // "é", which folds to "e", takes the whole name the long way round.
  for (let a = 0; a < 0x80; a++) {
    const name = `${String.fromCharCode(a)}x${String.fromCharCode(0x7f - a)}`;
    assert.equal(`${foldName(name)}e`, foldName(`${name}é`), JSON.stringify(name));
  }
  assert.equal(foldName("V@11 0-D3!|$ 269"), "vallodells269");
});

test("the server's own names are nobody's, with a team or without", () => {
  for (const n of [names, new Names()]) {
    assert.equal(n.allows("Server", "1"), false);
    assert.equal(n.allows("whetstone", undefined), false);
    assert.equal(n.allows("Mossie", undefined), false);
    assert.equal(n.allows("Pokke", undefined), false);
    assert.equal(n.allows("Guild", undefined), false);
  }
});

const text = (p: Uint8Array, at: number, chars: number) =>
  Buffer.from(p.subarray(at, at + chars * 2))
    .toString("utf16le")
    .replace(/\0+$/, "");

test("vouched: a village packet's name is replaced in a copy, the rest kept", () => {
  for (const [packet, at] of [
    [identityPacket("Vallode", new Uint8Array(72).fill(7)), 4],
    [ghostPacket(9, 1, 2, 3, 4, "Vallode"), 36],
  ] as const) {
    const before = packet.slice();
    // As the hub has it: a view into a bigger Buffer.
    const inBuffer = Buffer.concat([Buffer.from([1, 2, 3]), packet]).subarray(3);
    const out = vouched(inBuffer, () => false);
    assert.equal(text(out, at, 10), "Hunter");
    assert.deepEqual(new Uint8Array(inBuffer), before, "the packet itself is untouched");
    out.set(before.subarray(at, at + 20), at);
    assert.deepEqual(new Uint8Array(out), before, "only the name changed");
    assert.equal(
      vouched(packet, () => true),
      packet,
    );
  }
  // The languages its player speaks, after the name's end (village-ghosts.c, LANGUAGES_WORD).
  const speaking = identityPacket("Vallode");
  speaking[4 + 18] = 5;
  assert.equal(vouched(speaking, () => false)[4 + 18], 5);
  // A disc shows 8 characters, so what comes after them doesn't make it another name.
  const longer = identityPacket("Vallodesx");
  assert.equal(text(vouched(longer, (n) => n !== "Vallodes"), 4, 8), "Hunter"); // prettier-ignore
  const cut = identityPacket("Vallode\x01");
  assert.equal(text(vouched(cut, (n) => n !== "Vallode"), 4, 8), "Hunter"); // prettier-ignore
  const state = statePacket(1, 1, 1, 0, 0);
  assert.equal(
    vouched(state, () => false),
    state,
    "no name in it",
  );
  const nameless = identityPacket("");
  assert.equal(
    vouched(nameless, (n) => names.allows(n, undefined)),
    nameless,
  );
});

/** A quest's record packet (0x66, 0x67): `body` after the header, each record a MAC, 00 00 00 12 and a name. */
function records(type: number, before: string, ...hunters: [mac: string, name: string][]) {
  const parts = hunters.map(([mac, name]) => {
    const bytes = Buffer.alloc(19); // the EU disc's: what follows starts here
    bytes.write(name, "utf16le");
    return Buffer.concat([
      Buffer.from(`${mac}00000012`, "hex"),
      bytes,
      Buffer.from("a00101031f", "hex"),
    ]);
  });
  const body = Buffer.concat([Buffer.from(before, "hex"), ...parts]);
  const head = Buffer.alloc(24);
  head.set([1, 0x10, type], 4);
  head.writeUInt16BE(body.length, 8);
  return new Uint8Array(Buffer.concat([head, body]));
}

test("vouched: a quest's records are each their own hunter's, by MAC, or the sender's with none", () => {
  const asked: [string, string | undefined][] = [];
  const only = (bad: string) => (name: string, mac?: string) => (
    asked.push([name, mac]),
    mac !== bad
  );
  const list = records(0x67, "01030008", ["02aaaaaaaaaa", "Vallode"], ["02bbbbbbbbbb", "Vallode"]);
  const out = vouched(list, only("02bbbbbbbbbb"));
  assert.deepEqual(asked, [
    ["Vallode", "02aaaaaaaaaa"],
    ["Vallode", "02bbbbbbbbbb"],
  ]);
  assert.equal(text(out, 38, 8), "Vallode");
  assert.equal(text(out, 38 + 34, 8), "Hunter");
  assert.equal(out.length, list.length);

  asked.length = 0;
  const own = records(0x66, "0001001200000000000000000000", ["000000000000", "Vallode"]);
  assert.equal(
    text(
      vouched(own, () => false),
      48,
      8,
    ),
    "Hunter",
    "where the EU disc has it",
  );
  vouched(own, only(""));
  assert.deepEqual(asked, [["Vallode", undefined]]);
  assert.equal(
    vouched(records(0x61, "01030008", ["02aaaaaaaaaa", "Vallode"]), () => false)[38],
    0x56,
  );
});

test("vouched: a quest's packets sent until they're answered are read too, and no others", () => {
  const list = records(0x66, "010008", ["02aaaaaaaaaa", "Vallode"]);
  for (const [mark, name] of [
    [0x01, "Hunter"],
    [0x02, "Hunter"],
    [0x10, "Hunter"],
    [0x03, "Vallode"],
  ] as const) {
    list[5] = mark;
    assert.equal(
      text(
        vouched(list, () => false),
        37,
        8,
      ),
      name,
      String(mark),
    );
  }
});

test("vouched: nothing but the name changes in a record the EU disc sent", () => {
  // The start of a 0x66 of the host's own record, as PPSSPP relayed it, its length made to fit.
  const sent = new Uint8Array(
    Buffer.from(
      "0000115f010266050025006400000002020202020500ffff010008123456789abc00000012" +
        "4d006f0073007300690065000000000000000000a00101031f",
      "hex",
    ).subarray(0, 61),
  );
  const out = vouched(sent, () => false);
  assert.equal(text(out, 37, 8), "Hunter");
  assert.deepEqual(out.subarray(0, 37), sent.subarray(0, 37));
  assert.deepEqual(out.subarray(53), sent.subarray(53));
});

test("vouched: the hunt statistics' name, in either version", () => {
  for (const [magic, size] of [
    ["HST1", 164],
    ["HST2", 168],
  ] as const) {
    const p = new Uint8Array(size);
    p.set(Buffer.from(magic));
    p.set(Buffer.from("Vallode", "utf16le"), 16);
    p.fill(9, 40);
    const out = vouched(p, () => false);
    assert.equal(text(out, 16, 8), "Hunter");
    assert.deepEqual(out.subarray(40), p.subarray(40));
  }
});

test("untagged: a bracket that opens the line is a round one, others stay", () => {
  const say = (s: string) => new TextDecoder().decode(untagged(new TextEncoder().encode(s)));
  assert.equal(say("[Vallode] hi"), "(Vallode) hi");
  assert.equal(say("  [Vallode] [x]"), "  (Vallode) [x]");
  assert.equal(say("[Vallode"), "(Vallode");
  assert.equal(say("hi [Vallode]"), "hi [Vallode]");
  assert.equal(say(""), "");
});
