import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { parseShot, pick, readPage, slug, toHtml, writeBook } from "../scripts/hunt/tour/book.js";
import { changeBetween } from "../scripts/hunt/tour/compare.js";
import { SCENES } from "../scripts/hunt/tour/scenes.js";
import { parseSteps } from "../scripts/hunt/tour/steps.js";
import { chosen, route } from "../scripts/hunt/tour/tour.js";
import { tempDir } from "./temp.js";

test("a line of steps", () => {
  const none = [0, 0];
  assert.deepEqual(parseSteps(" cross  down*3:0.2 ltrigger+cross:2"), [
    { do: "press", buttons: ["cross"], times: 1, after: 0.5 },
    { do: "press", buttons: ["down"], times: 3, after: 0.2 },
    { do: "press", buttons: ["ltrigger", "cross"], times: 1, after: 2 },
  ]);
  assert.deepEqual(parseSteps("wait:2 hold:rtrigger:1 walk:0,-1:0.5"), [
    { do: "hold", buttons: [], stick: none, seconds: 2 },
    { do: "hold", buttons: ["rtrigger"], stick: none, seconds: 1 },
    { do: "hold", buttons: [], stick: [0, -1], seconds: 0.5 },
  ]);
  assert.deepEqual(parseSteps("tp:1,-2,3 tp:1,2,3,90 save:13=03ff area:111 monster:300"), [
    { do: "tp", x: 1, y: -2, z: 3, degrees: null },
    { do: "tp", x: 1, y: 2, z: 3, degrees: 90 },
    { do: "save", at: 13, data: Buffer.from([3, 0xff]) },
    { do: "area", to: 111 },
    { do: "monster", away: 300 },
  ]);
  assert.deepEqual(parseSteps("strike weaken until:quest"), [
    { do: "strike" },
    { do: "weaken" },
    { do: "until", place: "quest" },
  ]);
  assert.deepEqual(parseSteps(""), []);
});

test("a slip in a step is said, not played", () => {
  const slips = [
    ...["crss", "cross+", "cross*0", "cross:x", "cross:1:2", "cross:1:2:3", "wait", "wait:"],
    ...["hold:x:1", "hold:cross", "walk:1:1", "walk:0,1", "tp:1,2", "tp:1,2,3,4,5", "area:"],
    ...["save:13", "save:13=3", "save:x=03", "monster", "weaken:1", "strike:1", "until:hall"],
  ];
  for (const slip of slips) assert.throws(() => parseSteps(slip), /isn't a step/, slip);
});

test("every scene can be played", () => {
  const seen = new Set<string>();
  for (const { name, from, steps } of SCENES) {
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(!seen.has(name), `two scenes are called ${name}`);
    assert.ok(!from || SCENES.some((s) => s.name === from), `${name} is from no scene`);
    assert.doesNotThrow(() => parseSteps(steps), name);
    assert.ok(chosen([name]).length <= 20, `${name} never gets to the village`);
    seen.add(name);
  }
});

const FEW = [
  { name: "gate", steps: "wait:1" },
  { name: "smithy", from: "gate", steps: "cross" },
  { name: "smithy-armor", from: "smithy", steps: "down" },
  { name: "smithyard", steps: "up" },
];

test("scenes are chosen with those they go on from", () => {
  const names = (...asked: string[]) => chosen(asked, FEW).map((s) => s.name);
  assert.deepEqual(names(), ["gate", "smithy", "smithy-armor", "smithyard"]);
  assert.deepEqual(names("smithy"), ["gate", "smithy"]);
  assert.deepEqual(names("smithy-"), ["gate", "smithy", "smithy-armor"]);
  assert.throws(() => names("smith"), /no scene called smith/);
});

test("a scene's route changes with any step on the way", () => {
  assert.equal(route(FEW[2]!, FEW), "wait:1\ncross\ndown\n");
});

test("what changed between two pictures", async () => {
  const dir = tempDir();
  const picture = async (name: string, colour: number, left: number) => {
    const file = path.join(dir, name);
    const patch = { create: { width: 48, height: 27, channels: 3 as const, background: "" } };
    patch.create.background = `rgb(${colour},${colour},${colour})`;
    await sharp({ create: { width: 480, height: 272, channels: 3, background: "#000" } })
      .composite([{ input: patch, left, top: 20 }])
      .png()
      .toFile(file);
    return file;
  };
  const plain = await picture("plain.png", 0, 0);
  const faint = await picture("faint.png", 24, 100);
  const bright = await picture("bright.png", 25, 100);
  assert.deepEqual(await changeBetween(plain, plain), { share: 0, box: null });
  assert.equal((await changeBetween(plain, faint)).share, 0, "too faint to see");
  assert.deepEqual(await changeBetween(plain, bright), {
    share: (48 * 27) / (480 * 272),
    box: { left: 100, top: 20, width: 48, height: 27 },
  });
});

test("the UI book's pictures are of scenes there are, and its links of its own sections", () => {
  const all = readPage();
  const names = new Set(SCENES.map((s) => s.name));
  for (const { title, shots } of all)
    for (const { scene } of shots) assert.ok(names.has(scene), `${title}: no scene ${scene}`);
  assert.ok(all.some((s) => s.shots.length));
  const titles = new Set(all.map((s) => slug(s.title)));
  for (const { lines } of all)
    for (const [, to] of lines.join("\n").matchAll(/\]\(#([^)]+)\)/g))
      assert.ok(titles.has(to!), `no section #${to}`);
  assert.deepEqual(
    pick(all, ["list window"]).map((s) => s.title),
    ["List window"],
  );
  assert.throws(
    () => pick(all, ["no such thing"]),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /No section of docs\/ui\.md has "no such thing" in its title\./);
      for (const { title } of all) assert.ok(err.message.includes(title), `missing ${title}`);
      return true;
    },
  );
});

test("a shot past the screen's edge, or misspelt, is said", () => {
  assert.deepEqual(parseShot("<!-- shot: start 10,20,30,40: **A.** One -->"), {
    scene: "start",
    left: 10,
    top: 20,
    width: 30,
    height: 40,
    caption: "**A.** One",
  });
  assert.equal(parseShot("text"), null);
  assert.throws(() => parseShot("<!-- shot: start 300,0,200,40 -->"), /Past the edge/);
  assert.throws(() => parseShot("<!-- shot start -->"), /Not a shot/);
});

test("the UI book's markdown as a page", () => {
  const html = toHtml(
    [
      "A `<b>` **c**",
      "",
      "<!-- shot: start 0,0,8,8: Its caption -->",
      "",
      "- one",
      "  more",
      "- two",
    ],
    ({ scene }) => `[${scene}]`,
  );
  assert.equal(
    html,
    "<p>A <code>&lt;b&gt;</code> <b>c</b></p>\n" +
      "<figure>[start]<figcaption>Its caption</figcaption></figure>\n" +
      "<ul><li>one more</li><li>two</li></ul>",
  );
});

test("writeBook labels the browser overview separately from the png crops", async () => {
  const dir = tempDir();
  const scene = path.join(dir, "start.png");
  await sharp({ create: { width: 480, height: 272, channels: 3, background: "#000" } })
    .png()
    .toFile(scene);

  const out = path.join(dir, "out");
  const lines: string[] = [];
  const html = await writeBook(
    [
      {
        title: "List window",
        lines: ["<!-- shot: start 0,0,10,10: Example -->"],
        shots: [{ scene: "start", left: 0, top: 0, width: 10, height: 10, caption: "Example" }],
      },
    ],
    () => scene,
    out,
    (line) => lines.push(line),
  );
  assert.equal(html, path.join(out, "book.html"));
  assert.ok(existsSync(html));
  assert.ok(existsSync(path.join(out, "list-window-1.png")));
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /List window: Example \(start\)\n {2}.*list-window-1\.png$/);
  assert.match(lines[1]!, /Browser overview .*base64 PNGs.*\.png crops.*\n {2}.*book\.html$/);

  const emptyLines: string[] = [];
  await writeBook(
    [{ title: "Notice", lines: ["No picture yet."], shots: [] }],
    () => scene,
    path.join(dir, "empty"),
    (line) => emptyLines.push(line),
  );
  assert.equal(emptyLines.length, 1);
  assert.match(emptyLines[0]!, /Browser overview .*no \.png crops.*\n {2}.*book\.html$/);
});
