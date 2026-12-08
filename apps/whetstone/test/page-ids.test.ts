import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

// A missing element is only found out in the browser, where it stops the builder.
test("every element the builder looks up by name is on its page", () => {
  const app = read("app.ts");
  const page = read("build.html") + read("masthead.html");
  const ids = [...app.matchAll(/\$(?:<\w+>)?\("([\w-]+)"\)/g)].map((m) => m[1]!);
  assert.ok(ids.includes("run"), "found no lookups in app.ts");
  assert.deepEqual(
    [...new Set(ids)].filter((id) => !page.includes(`id="${id}"`)),
    [],
  );
});
