import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { transformSync } from "esbuild";

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const script = read("old-browser.js");

/** What shows once the script has run on a page whose app did or didn't start. */
function shown(started: boolean, hasAt = true): string[] {
  const part = (id: string, hidden: boolean) => ({
    id,
    hidden,
    style: { display: "" },
    removeAttribute(name: string) {
      if (name === "hidden") this.hidden = false;
    },
    parentNode: null as unknown,
  });
  const parts = [part("card-head", false), part("old-browser", true), part("nav", false)];
  for (const p of parts) p.parentNode = { children: parts };
  const context = vm.createContext({
    document: {
      documentElement: {
        getAttribute: (name: string) => (name === "data-started" && started ? "true" : null),
      },
      getElementById: (id: string) => parts.find((p) => p.id === id) ?? null,
    },
  });
  if (!hasAt) vm.runInContext("delete Array.prototype.at", context);
  vm.runInContext(script, context);
  return parts.filter((p) => !p.hidden && p.style.display !== "none").map((p) => p.id);
}

test("the old browser notice replaces the builder only where patching can't work", () => {
  assert.deepEqual(shown(true), ["card-head", "nav"]);
  assert.deepEqual(shown(false), ["old-browser"], "app.js didn't start");
  assert.deepEqual(shown(true, false), ["old-browser"], "no Array.prototype.at");
});

test("the old browser notice does nothing when it's missing or detached", () => {
  const run = (notice: unknown) => {
    const context = vm.createContext({
      document: {
        documentElement: { getAttribute: () => null },
        getElementById: (id: string) => (id === "old-browser" ? notice : null),
      },
    });
    vm.runInContext(script, context);
  };
  assert.doesNotThrow(() => run(null));
  const detached = {
    hidden: true,
    style: { display: "" },
    removeAttribute() {},
    parentNode: null,
  };
  assert.doesNotThrow(() => run(detached));
  assert.equal(detached.hidden, true);
  assert.equal(detached.style.display, "");
});

test("the builder page has the notice, and its script after the app's, which says it started", () => {
  const html = read("build.html");
  assert.match(html, /<p [^>]*id="old-browser" hidden>/);
  assert.match(html, /<script src="app\.js"><\/script>\s*<script src="old-browser\.js"><\/script>/);
  assert.match(read("app.ts"), /document\.documentElement\.dataset\.started = "true"/);
});

test("the old browser script is ES5, so the browsers it's for can run it", () => {
  // esbuild refuses or rewrites newer syntax; ES5 comes back as it was.
  const es5 = transformSync(script, { target: "es5" }).code;
  assert.equal(es5, transformSync(script, { target: "esnext" }).code);
});
