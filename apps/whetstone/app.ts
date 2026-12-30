/**
 * The Whetstone web app's builder page: a step-by-step walk over
 * `PAGE_OPTIONS`, Whetstone's options but the ones switched in game. The steps are the disc, a preset, one step per group
 * of option sections (steps.ts), a review, and the run.
 *
 * Runs happen in a worker. The finished ISO is assembled as a Blob from
 * slices of the user's own file plus the changed bytes (and DATA.BIN off its
 * cipher, as Blobs the worker made a chunk at a time), so a whole disc
 * image is never copied into memory. A disc Whetstone made is updated in the
 * player's own file instead, where the browser can (in-place.ts).
 */
import { track, watchErrors, type Props } from "./analytics/client.js";
import type { DiscOutcome } from "./analytics/events.js";
import { formatOption, type OptionDef } from "whetstone/src/options.js";
import { offeredLanguages } from "./languages.js";
import { LOCALE_INFO, isLocale } from "whetstone/src/locale.js";
import { RELEASE_META } from "whetstone/src/release-meta.js";
import {
  WHETSTONE_OPTIONS,
  SettingsError,
  applyWhetstoneSettings,
  decodeWhetstoneSettings,
  defaultWhetstoneSettings,
  encodeWhetstoneSettings,
  isWhetstoneActive,
  whetstoneSettingsFromJson,
  whetstoneSettingsToJson,
  type WhetstoneKey,
  type WhetstoneSettings,
} from "whetstone/src/settings.js";
import { WHETSTONE_VERSION, formatWhetstoneVersion } from "whetstone/src/version.js";
import {
  UpdateError,
  askToWrite,
  canWriteInPlace,
  updateFailureText,
  updateInPlace,
  type DiscHandle,
} from "./in-place.js";
import { UNREADABLE } from "./check-error.js";
import { clearDiscFiles, holdDiscFile } from "./disc-file.js";
import { NoRoomError } from "./piece-store.js";
import type { Request, Response, Segment } from "./protocol.js";
import {
  checkedMessage,
  discName,
  discOutcome,
  discUsable,
  outputName as discFileName,
  updatesOwnFile,
} from "./update.js";
import {
  EVERYTHING_ON,
  OPTION_STEPS,
  PAGE_OPTIONS,
  PRESETS,
  SECTION_ICONS,
  SHOW_OPTIONS,
  pageSettings,
  presetSettings,
  type Preset,
  type Sprite,
  type Step,
} from "./steps.js";

const STORE = "whetstone.web.v1";
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page is missing #${id}`);
  return node as T;
};

const STEPS: Step[] = [
  { id: "game", title: "Your game", icon: "umd" },
  ...(SHOW_OPTIONS
    ? [
        { id: "start", title: "Preset", icon: "star", tint: "var(--color-gem-yellow)" },
        ...OPTION_STEPS,
      ]
    : []),
  { id: "review", title: "Review", icon: "ticket", tint: "var(--color-parchment)" },
  { id: "run", title: "Patch", icon: "max" },
];

// ---------------------------------------------------------------- state

let settings: WhetstoneSettings = defaultWhetstoneSettings();
let current = "game";
/** Steps the player has been to: the step bar lets them go back to any of these. */
const reached = new Set<string>(["game"]);
/** Steps counted as shown this visit: the first is counted by `builder`. */
const shown = new Set<string>(["game"]);
/** A run has started, so the run step has something to show. */
let ranOnce = false;
let busy = false;
/** What the last run was made from, to tell when its results no longer match. */
let ranWith: { settings: string; iso: File } | null = null;

let iso: File | null = null;
/** The way to write to `iso`, where the browser gives one. */
let isoHandle: DiscHandle | null = null;
/** The last check of the files: null while one is pending or before the first. */
let disc: Extract<Response, { type: "checked" }> | null = null;
let checking = false;
let checkError: string | null = null;

const urls: string[] = [];
/** Lets go of the file the download reads from, if it needs one (disc-file.ts). */
let releaseFile: (() => void) | null = null;

// ---------------------------------------------------------------- the worker

let worker: Worker | null = null;
let pending: ((response: Response) => void) | null = null;
let onLog: (line: string) => void = () => {};
let onProgress: (done: number) => void = () => {};

function failPending(message: string): void {
  const resolve = pending;
  pending = null;
  if (worker) {
    worker.terminate();
    worker = null;
  }
  resolve?.({ type: "error", message });
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker("worker.js");
    worker.onmessage = (event: MessageEvent<Response>) => {
      if (event.data.type === "log") return onLog(event.data.line);
      if (event.data.type === "progress") return onProgress(event.data.done);
      const resolve = pending;
      pending = null;
      resolve?.(event.data);
    };
    worker.onerror = (event: ErrorEvent) => {
      // A script that fails to load gives a plain Event, with no message.
      track("js_error", { error: event.message || "Worker failed to load", detail: "worker" });
      failPending(event.message || "The background worker crashed.");
    };
    worker.onmessageerror = () => {
      failPending("Could not read a message from the background worker.");
    };
  }
  return worker;
}

/** One request at a time: the worker answers in order, so each answer goes to its own request. */
let queue: Promise<unknown> = Promise.resolve();
function ask(request: Request): Promise<Response> {
  const next = queue.then(
    () =>
      new Promise<Response>((resolve) => {
        pending = resolve;
        try {
          getWorker().postMessage(request);
        } catch (error) {
          failPending(error instanceof Error ? error.message : String(error));
        }
      }),
  );
  queue = next.catch(() => {});
  return next;
}

window.addEventListener("pagehide", (event) => {
  // Back can bring the page back as it was, with its downloads.
  if (event.persisted) return;
  for (const url of urls) URL.revokeObjectURL(url);
  urls.length = 0;
});

// ---------------------------------------------------------------- small helpers

function say(target: HTMLElement, text: string, kind?: "ok" | "err" | "busy"): void {
  target.textContent = text;
  target.classList.remove("ok", "err", "busy");
  if (kind) target.classList.add(kind);
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  for (const child of children) if (child !== null) node.append(child);
  return node;
}

function icon(sprite: Sprite): HTMLElement {
  const span = el("span", { class: "icon", "aria-hidden": "true" });
  setIcon(span, sprite);
  return span;
}

function setIcon(span: HTMLElement, sprite: Sprite): void {
  span.style.setProperty("--icon", `url(images/${sprite.icon}.png)`);
  if (sprite.tint) span.style.setProperty("--tint", sprite.tint);
  else span.style.removeProperty("--tint");
}

function arrowButton(next: boolean, label: string): HTMLButtonElement {
  return el(
    "button",
    { type: "button", class: next ? "arrow next" : "arrow", "aria-label": label },
    el("img", { src: "images/arrow.png", alt: "" }),
  );
}

function save(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify({ settings }));
  } catch {
    // Storage unavailable: settings just aren't remembered.
  }
}

const languages = offeredLanguages(LANGUAGE_COVERAGE);

/** The settings the player had last time, or on a first visit the first preset's. */
function restore(): void {
  settings = presetSettings(PRESETS[0]!);
  if (!SHOW_OPTIONS) {
    settings = EVERYTHING_ON;
    try {
      const stored = JSON.parse(localStorage.getItem(STORE) ?? "{}") as {
        settings?: Record<string, unknown>;
      };
      const lang = stored.settings?.["mods.language"];
      if (isLocale(lang) && languages.some((l) => l.code === lang)) {
        settings = applyWhetstoneSettings(settings, { "mods.language": lang });
      }
    } catch {
      // Damaged: keep English.
    }
    return;
  }
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? "{}") as {
      settings?: Record<string, unknown>;
    };
    if (!stored.settings) return;
    // An option missing from them is newer, so it keeps its default; one no longer here is dropped.
    const known = new Set<string>(WHETSTONE_OPTIONS.map((o) => o.key));
    const kept = Object.fromEntries(Object.entries(stored.settings).filter(([k]) => known.has(k)));
    settings = pageSettings(applyWhetstoneSettings(defaultWhetstoneSettings(), kept));
  } catch {
    // Damaged: keep the first preset's.
  }
}

function download(name: string, blob: Blob, label: string): HTMLAnchorElement {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  return el("a", { href: url, download: name, class: "button primary" }, label);
}

function megabytes(file: File): string {
  const mb = file.size / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

// ---------------------------------------------------------------- options

function update(key: WhetstoneKey, value: boolean | number | string): void {
  settings = applyWhetstoneSettings(settings, { [key]: value });
  render();
}

function optionText(option: OptionDef, labelFor: string | null): HTMLElement {
  const title = labelFor
    ? el("label", { class: "option-title", for: labelFor }, option.label, ...badges(option))
    : el("span", { class: "option-title" }, option.label, ...badges(option));
  return el(
    "div",
    { class: "option-text" },
    title,
    el("p", { class: "note" }, option.help),
    option.points ? helpPoints(option.points) : null,
  );
}

/** Badges after an option's name: where it's switched and which discs it works on. */
function badges(option: OptionDef): HTMLElement[] {
  const list: HTMLElement[] = [];
  const badge = (kind: string, text: string, title: string) =>
    list.push(el("span", { class: `badge ${kind}`, title }, text));
  if (option.inGame)
    badge(
      "in-game",
      "In game",
      "Switch it in game from the START menu's Whetstone entry; your save keeps the choice. This picks how the disc starts.",
    );
  if (option.discs) badge("discs", `${option.discs} only`, `Works on ${option.discs} discs only.`);
  return list;
}

function helpPoints(points: readonly string[]): HTMLElement {
  return el("ul", { class: "help-points" }, ...points.map((point) => el("li", {}, point)));
}

function renderOption(option: OptionDef<WhetstoneKey>): HTMLElement {
  const wrap = el("div", { class: "option", "data-key": option.key });
  const id = `opt-${option.key}`;
  const type = option.type;
  if (type.kind === "boolean") {
    const input = el("input", { type: "checkbox", class: "toggle", id });
    input.addEventListener("change", () => update(option.key, input.checked));
    // The checkbox sits invisibly over a face that spells out its state.
    const face = el(
      "span",
      { class: "toggle-face", "aria-hidden": "true" },
      el("span", { class: "toggle-off" }, "Off"),
      el("span", { class: "toggle-on" }, "On"),
    );
    const control = el("label", { class: "toggle-wrap", for: id }, input, face);
    wrap.append(el("div", { class: "option-row" }, optionText(option, id), control));
  } else if (type.kind === "number") {
    const input = el("input", {
      type: "range",
      id,
      min: String(type.min),
      max: String(type.max),
      step: String(type.step),
    });
    const out = el("output", { for: id });
    // While dragging, only the value and the share string follow; the rest on release.
    input.addEventListener("input", () => {
      settings = applyWhetstoneSettings(settings, { [option.key]: Number(input.value) });
      out.textContent = formatOption(option, settings[option.key]);
      $<HTMLSelectElement>("language").value = settings["mods.language"];
      $<HTMLTextAreaElement>("share").value = encodeWhetstoneSettings(settings);
    });
    input.addEventListener("change", () => update(option.key, Number(input.value)));
    const nudge = (by: 1 | -1) => {
      const raw = (settings[option.key] as number) + by * type.step;
      const value = Math.min(type.max, Math.max(type.min, Number(raw.toFixed(4))));
      update(option.key, value);
    };
    const less = arrowButton(false, `Less: ${option.label}`);
    const more = arrowButton(true, `More: ${option.label}`);
    less.addEventListener("click", () => nudge(-1));
    more.addEventListener("click", () => nudge(1));
    wrap.append(
      el(
        "div",
        { class: "option-row" },
        optionText(option, id),
        el("div", { class: "amount" }, less, input, more, out),
      ),
    );
  } else {
    // Choices with only a few words each sit side by side.
    const compact = type.choices.every((c) => c.help.length <= 60);
    const group = el("div", {
      class: compact ? "choices compact" : "choices",
      role: "radiogroup",
      "aria-label": option.label,
    });
    for (const choice of type.choices) {
      const input = el("input", { type: "radio", name: id, value: choice.value });
      input.addEventListener("change", () => update(option.key, choice.value));
      group.append(
        el(
          "label",
          { class: "choice" },
          input,
          el(
            "span",
            { class: "choice-text" },
            el("span", { class: "choice-label" }, choice.label),
            el("span", { class: "note" }, choice.help),
          ),
        ),
      );
    }
    wrap.append(optionText(option, null), group);
  }
  return wrap;
}

function buildOptionPanels(): void {
  for (const step of OPTION_STEPS) {
    const panel = el("section", { class: "panel", "data-step": step.id, hidden: "" });
    if (step.intro) panel.append(el("p", { class: "intro" }, step.intro));
    for (const section of step.sections ?? []) {
      const options = PAGE_OPTIONS.filter((o) => o.section === section);
      if (options.length === 0) continue;
      const block = el("div", { class: "option-section" });
      // A step of one section already has its name as the title.
      if ((step.sections?.length ?? 0) > 1) {
        const sprite = SECTION_ICONS[section];
        block.append(el("h3", { class: "subheading" }, sprite ? icon(sprite) : null, section));
      }
      for (const option of options) block.append(renderOption(option));
      panel.append(block);
    }
    $("option-panels").append(panel);
  }
}

// ---------------------------------------------------------------- presets

function matchesPreset(preset: Preset): boolean {
  const target = presetSettings(preset);
  return WHETSTONE_OPTIONS.every((o) => target[o.key] === settings[o.key]);
}

function buildPresets(): void {
  for (const preset of PRESETS) {
    const input = el("input", { type: "radio", name: "preset", value: preset.name });
    input.addEventListener("change", () => {
      settings = presetSettings(preset);
      render();
      say($("share-status"), "");
    });
    $("presets").append(
      el(
        "label",
        { class: "choice" },
        input,
        el(
          "span",
          { class: "choice-text" },
          el("span", { class: "choice-label" }, preset.name),
          el(
            "ul",
            { class: "preset-points" },
            ...preset.points.map((point) => el("li", {}, point)),
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------- rendering

/** Brings the page in line with `settings`, the files and the current step. */
function render(): void {
  let preset: Preset | undefined;
  if (SHOW_OPTIONS) {
    for (const option of PAGE_OPTIONS) {
      const wrap = document.querySelector<HTMLElement>(`[data-key="${option.key}"]`)!;
      const value = settings[option.key];
      const active = isWhetstoneActive(settings, option);
      if (option.type.kind === "boolean") {
        $<HTMLInputElement>(`opt-${option.key}`).checked = value as boolean;
      } else if (option.type.kind === "number") {
        $<HTMLInputElement>(`opt-${option.key}`).value = String(value);
        wrap.querySelector("output")!.textContent = formatOption(option, value);
        const [less, more] = wrap.querySelectorAll<HTMLButtonElement>(".arrow");
        less!.disabled = !active || (value as number) <= option.type.min;
        more!.disabled = !active || (value as number) >= option.type.max;
      } else {
        for (const radio of wrap.querySelectorAll<HTMLInputElement>("input[type=radio]")) {
          radio.checked = radio.value === value;
        }
      }
      wrap.classList.toggle("off", !active);
      for (const input of wrap.querySelectorAll("input")) input.disabled = !active;
    }

    preset = PRESETS.find(matchesPreset);
    for (const radio of document.querySelectorAll<HTMLInputElement>("input[name=preset]")) {
      radio.checked = radio.value === preset?.name;
    }
    $("preset-note").textContent = preset
      ? "A preset replaces every option. You can change anything in the next steps."
      : "Your settings don't match a preset. Picking one replaces every option.";
  }

  $<HTMLSelectElement>("language").value = settings["mods.language"];
  $<HTMLTextAreaElement>("share").value = encodeWhetstoneSettings(settings);
  renderSteps();
  if (current === "review") {
    renderSummary(preset);
    renderRunButtons();
  }
  if (current === "run") renderStale();
  save();
}

function renderSteps(): void {
  const at = STEPS.findIndex((s) => s.id === current);
  const step = STEPS[at]!;

  // The menu's buttons are made once: new ones would load their sprites afresh,
  // and some browsers paint those blank for a frame.
  const list = $("steps");
  if (list.childElementCount === 0) {
    list.replaceChildren(
      ...STEPS.map((s, i) => {
        const button = el(
          "button",
          { type: "button", class: "step", "data-goto": s.id },
          el("span", { class: "step-number" }, String(i + 1)),
          icon(s),
          el("span", { class: "step-label" }, s.title),
        );
        button.addEventListener("click", () => {
          closeStepMenu();
          go(s.id);
        });
        return el("li", {}, button);
      }),
    );
  }
  STEPS.forEach((s, i) => {
    const button = list.querySelector<HTMLButtonElement>(`[data-goto="${s.id}"]`)!;
    button.disabled = !reached.has(s.id) || (s.id === "run" && !ranOnce);
    button.classList.toggle("done", i < at && reached.has(s.id));
    if (s.id === current) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  });
  $("progress").replaceChildren(
    ...STEPS.map((s, i) =>
      el("span", {
        class: s.id === current ? "current" : i < at && reached.has(s.id) ? "done" : "",
      }),
    ),
  );

  $("step-count").textContent = `Step ${at + 1}/${STEPS.length}`;
  $("step-title").textContent = step.title;
  setIcon($("step-icon"), step);
  for (const panel of document.querySelectorAll<HTMLElement>(".panel")) {
    panel.hidden = panel.dataset.step !== current;
  }

  const back = $<HTMLButtonElement>("back");
  back.classList.toggle("invisible", at === 0);
  const next = $<HTMLButtonElement>("next");
  next.classList.toggle("invisible", current === "review" || current === "run");
  const following = STEPS[at + 1];
  next.querySelector("span")!.textContent = following?.id === "review" ? "Review" : "Next";
}

/** Whether the chosen game is one to update in its own file. */
function inPlace(): boolean {
  return isoHandle !== null && updatesOwnFile(disc, WHETSTONE_VERSION, RELEASE_META);
}

/** The review's buttons: update the player's file or make a copy of it. */
function renderRunButtons(): void {
  const own = inPlace();
  $("review-copy").hidden = own;
  $("review-update").hidden = !own;
  $("run-label").textContent = own ? "Update my game" : "Patch my game";
  $("run-copy").hidden = !own;
}

/** Flags the last run's results once the settings or disc differ from what made them. */
function renderStale(): void {
  $("stale").hidden =
    busy ||
    !ranWith ||
    (ranWith.settings === encodeWhetstoneSettings(settings) && ranWith.iso === iso);
}

function renderSummary(preset: Preset | undefined): void {
  const groups: HTMLElement[] = [];
  const group = (step: Step, lines: { text: string; off?: boolean }[]) => {
    const edit = el("button", { type: "button", class: "summary-edit" }, step.title);
    edit.addEventListener("click", () => go(step.id));
    groups.push(
      el(
        "div",
        { class: "summary-group" },
        el("dt", {}, icon(step), edit),
        ...lines.map((l) => el("dd", l.off ? { class: "off" } : {}, l.text)),
      ),
    );
  };
  const byId = (id: string) => STEPS.find((s) => s.id === id)!;

  group(byId("game"), [
    {
      text: iso ? `${iso.name}${disc ? ` · ${discName(disc)}` : ""}` : "No game chosen yet",
      off: !iso,
    },
    { text: `Language: ${LOCALE_INFO[settings["mods.language"]].nativeName}` },
  ]);
  if (!SHOW_OPTIONS) {
    $("summary").replaceChildren(...groups);
    const all = el(
      "dd",
      {},
      "Every mod is on. You can change the camera, HUD and accessibility settings while you play.",
    );
    $("summary").append(el("div", { class: "summary-group" }, all));
    return;
  }
  group(byId("start"), [{ text: `Preset: ${preset ? preset.name : "none (custom settings)"}` }]);
  for (const step of OPTION_STEPS) {
    const lines: { text: string; off?: boolean }[] = [];
    for (const option of PAGE_OPTIONS.filter((o) => step.sections?.includes(o.section))) {
      if (!isWhetstoneActive(settings, option)) continue;
      const value = settings[option.key];
      lines.push(
        option.type.kind === "boolean"
          ? { text: `${value ? "✓" : "✗"} ${option.label}`, off: !value }
          : { text: `${option.label}: ${formatOption(option, value)}` },
      );
    }
    group(step, lines);
  }
  $("summary").replaceChildren(...groups);
}

// ---------------------------------------------------------------- moving between steps

/** Why the player can't leave a step yet, or null if they can. */
function blocker(step: string): string | null {
  if (step === "game") {
    if (!iso) return "Choose your game first.";
    if (checking) return "Still checking your game…";
    if (checkError) return checkError;
    if (!disc) return "Something went wrong. Choose your game again.";
    if (!discUsable(disc, WHETSTONE_VERSION, RELEASE_META)) {
      return checkedMessage(disc, WHETSTONE_VERSION, RELEASE_META).text;
    }
  }
  return null;
}

function go(id: string): void {
  if (!shown.has(id)) {
    shown.add(id);
    track("step", { detail: id });
  }
  current = id;
  reached.add(id);
  say($("nav-status"), "");
  say($("ask-status"), "");
  render();
  $("step-menu").focus({ preventScroll: true });
  const top = document.querySelector(".frame")!.getBoundingClientRect().top;
  if (top < 0) window.scrollBy({ top: top - 8, behavior: "smooth" });
}

/** The step menu in the card's header: open, close, and close on Escape or a click elsewhere. */
function closeStepMenu(): void {
  $("steps").hidden = true;
  $("step-menu").setAttribute("aria-expanded", "false");
}

function stepMenu(): void {
  const menu = $("step-menu");
  const list = $("steps");
  menu.addEventListener("click", () => {
    const open = list.hidden;
    list.hidden = !open;
    menu.setAttribute("aria-expanded", String(open));
    if (open) list.querySelector<HTMLElement>("[aria-current]")?.focus();
  });
  document.addEventListener("click", (event) => {
    if (!list.hidden && !menu.parentElement!.parentElement!.contains(event.target as Node)) {
      closeStepMenu();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !list.hidden) {
      closeStepMenu();
      menu.focus();
    }
  });
}

function step(by: 1 | -1): void {
  const at = STEPS.findIndex((s) => s.id === current);
  if (by === 1) {
    const reason = blocker(current);
    if (reason) return say($("nav-status"), reason, "err");
  }
  const target = current === "run" && by === -1 ? "review" : STEPS[at + by]?.id;
  if (target) go(target);
}

/** From the preset step straight to the run, stopping at any step that still needs something. */
function downloadNow(): void {
  for (const s of STEPS) {
    if (s.id === "review" || s.id === "run") break;
    reached.add(s.id);
    const reason = blocker(s.id);
    if (reason) {
      go(s.id);
      return say($("nav-status"), reason, "err");
    }
  }
  reached.add("review");
  void run();
}

// ---------------------------------------------------------------- what's counted

/** The checked disc, as the events describe it; nothing else of it is sent. */
function discFacts(): Props {
  return {
    region: disc?.fuc ? "fuc" : (disc?.region ?? ""),
    discId: disc?.discId ?? "",
    from: disc?.previous?.version ?? "",
    sizeMb: iso ? Math.round(iso.size / 1024 / 1024) : 0,
  };
}

// ---------------------------------------------------------------- files

/** Counts the games chosen, so one slow to open doesn't replace one chosen since. */
let picks = 0;
function setFile(file: File | null, handle: DiscHandle | null = null): void {
  picks++;
  iso = file;
  isoHandle = handle;
  $("iso-drop").classList.toggle("chosen", file !== null);
  $("iso-name").textContent = file ? file.name : "Choose your game";
  $("iso-empty").hidden = file !== null;
  $("plain-pick").hidden = true;
  void checkFiles();
}

/**
 * Shows how the disc's check went on its picker: a spinner while it runs, a
 * green tick and Whetstone's cover art once it passes, a red cross if it fails. A failure's reason is
 * spelled out under the picker; a pass's sentence is only read out to screen
 * readers, as the tick says it all, unless it's a `notice` about the save.
 */
function checked(text: string, state?: "ok" | "err" | "busy", notice = false): void {
  $("iso-drop").dataset.state = state ?? "";
  const size = iso ? megabytes(iso) : "";
  $("iso-hint").textContent = state === "ok" && disc ? `${discName(disc)} · ${size}` : size;
  const mark = $("iso-mark");
  mark.className = `drop-mark${state ? ` ${state}` : ""}`;
  mark.textContent = state === "ok" ? "✓" : state === "err" ? "✗" : "";
  mark.title = state === "busy" ? "" : text;
  const status = $("check-status");
  say(status, text, state === "busy" ? undefined : state);
  status.classList.toggle("notice", notice);
  status.classList.toggle("visually-hidden", state !== "err" && !notice);
}

let checkToken = 0;
/** `counted` is off for a disc the page has just updated: the player didn't choose it. */
async function checkFiles(counted = true): Promise<void> {
  const token = ++checkToken;
  if (!iso) {
    disc = null;
    checking = false;
    checkError = null;
    checked("");
    return;
  }
  // An updated disc is still one to update while it's checked again.
  if (counted) disc = null;
  checking = true;
  checkError = null;
  checked("Checking your game…", "busy");
  const sizeMb = Math.round(iso.size / 1024 / 1024);
  const started = performance.now();
  const r = await ask({ type: "check", iso });
  if (token !== checkToken) return;
  const ms = Math.round(performance.now() - started);
  checking = false;
  say($("nav-status"), "");
  if (r.type === "error") {
    disc = null;
    checkError = r.message;
    if (counted) track("disc_error", { error: r.detail ?? r.message, ms, sizeMb });
    checked(r.message, "err");
    return render();
  }
  if (r.type !== "checked") return;
  disc = r;
  const outcome: DiscOutcome = discOutcome(r, WHETSTONE_VERSION, RELEASE_META);
  if (counted) {
    track("disc", {
      ...discFacts(),
      detail: outcome,
      ...(r.undoProblem && { error: r.undoProblem.reason }),
      ok: discUsable(r, WHETSTONE_VERSION, RELEASE_META),
      ms,
    });
  }
  const { text, tone, notice } = checkedMessage(r, WHETSTONE_VERSION, RELEASE_META);
  checked(text, tone, notice);
  render();
}

/** The File System Access API's part of the window and a dropped item, which TypeScript leaves out. */
interface FilePickers {
  showOpenFilePicker?(options: object): Promise<DiscHandle[]>;
}
interface DroppedItem {
  getAsFileSystemHandle?(): Promise<(DiscHandle & { kind: string }) | null>;
}

/** The plain picker, from now on: it opens any file, but the page can't write to it. */
function pickPlain(): void {
  writable = false;
  $<HTMLInputElement>("iso").click();
}

let picking = false;
/** Chooses the game with the browser's own picker, which lets the page write to it if the player agrees. */
async function pickWritable(): Promise<void> {
  // A second picker is refused while one is open: a double click asks for two.
  if (picking) return;
  picking = true;
  let handle: DiscHandle | undefined;
  try {
    [handle] = await (window as FilePickers).showOpenFilePicker!({
      id: "whetstone-game",
      types: [{ description: "Game", accept: { "application/octet-stream": [".iso"] } }],
    });
  } catch (error) {
    // Closed without choosing: the last choice stays. This picker also won't
    // open files in system folders (Program Files, say), which looks the same
    // from here, so the plain one is offered too.
    if ((error as Error).name === "AbortError") $("plain-pick").hidden = false;
    // Switched off, by a policy say.
    else pickPlain();
    return;
  } finally {
    picking = false;
  }
  if (handle) await setHandle(handle, null, ++picks);
}

/** Takes a file by its handle, or `fallback`, the file alone, if the handle can't be read. */
async function setHandle(handle: DiscHandle, fallback: File | null, pick: number): Promise<void> {
  const file = await handle.getFile().catch(() => null);
  if (pick !== picks) return;
  if (file) return setFile(file, handle);
  setFile(fallback);
  if (!fallback) say($("nav-status"), "That file couldn't be opened. Choose it again.", "err");
}

/** Drag and drop onto the disc picker, as well as clicking it. */
function droppable(): void {
  const drop = $("iso-drop");
  const input = $<HTMLInputElement>("iso");
  // Picking the same file again, say one copied afresh, fires no change unless
  // the last pick is cleared first. Cancelling then keeps the game chosen.
  input.addEventListener("click", (event) => {
    input.value = "";
    if (!writable) return;
    event.preventDefault();
    void pickWritable();
  });
  $("plain-pick").addEventListener("click", pickPlain);
  input.addEventListener("change", () => setFile(input.files?.[0] ?? null));
  drop.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("dragging");
  });
  drop.addEventListener("dragleave", (event) => {
    if (!drop.contains(event.relatedTarget as Node | null)) drop.classList.remove("dragging");
  });
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("dragging");
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    // Asked for at once: what was dropped is gone after the event.
    const item = [...event.dataTransfer!.items].find((i) => i.kind === "file") as
      DroppedItem | undefined;
    const asked = writable ? item?.getAsFileSystemHandle?.() : undefined;
    if (!asked) return setFile(file);
    const pick = ++picks;
    void asked
      .catch(() => null)
      .then((handle) => {
        if (handle?.kind === "file") return setHandle(handle, file, pick);
        if (pick === picks) setFile(file);
      });
  });
}

// ---------------------------------------------------------------- runs

/**
 * For testing in game, from the address: `?poogie-test` makes a happy Poogie
 * always give the rarest reward, `?perks-board` opens the Guild perks' design
 * board at the Guild Hall Felyne, and `?pact-test` starts the Hunter's Pact's
 * milestones and Guild Points high. None is for play. `?in-place-test`
 * updates the player's own file on Android too, where stopping halfway could
 * ruin it.
 */
const params = new URLSearchParams(location.search);
/** Whether games are chosen in a way that lets the page write to them. */
let writable = canWriteInPlace({
  picker: "showOpenFilePicker" in window,
  userAgent: navigator.userAgent,
  maxTouchPoints: navigator.maxTouchPoints,
  testing: params.has("in-place-test"),
});
// Patching took an invite code until December 2026: an old link's leaves the
// address bar, so it isn't shared again.
if (params.has("invite")) {
  const url = new URL(location.href);
  url.searchParams.delete("invite");
  history.replaceState(history.state, "", url);
}
const testing = {
  poogieTest: params.has("poogie-test"),
  perksBoard: params.has("perks-board"),
  pactTest: params.has("pact-test"),
};

function outputName(file: File): string {
  return discFileName(file.name);
}

/** The Play online block under a patched disc, with how many are on now. */
function showPlayOnline(): void {
  $("play-online").hidden = false;
  const count = $("online-count");
  count.textContent = "";
  fetch("online.json")
    .then((res) => (res.ok ? (res.json() as Promise<{ hunters: number | null }>) : null))
    .then((online) => {
      const n = online?.hunters;
      if (typeof n === "number" && n > 0)
        count.textContent = ` ${n} ${n === 1 ? "hunter is" : "hunters are"} online now.`;
    })
    .catch(() => {});
}

/** Fills the run's bar to `done`, 0 to 1. */
function showProgress(done: number): void {
  const percent = Math.floor(done * 100);
  $("run-bar").setAttribute("aria-valuenow", String(percent));
  $("run-bar-fill").style.width = `${percent}%`;
  $("run-percent").textContent = `${percent}%`;
}

const DOWNLOAD_KEY = "whetstone.download";
/** How long a download may take, to a slow card or paused. The page can't tell when it has finished. */
const DOWNLOAD_MS = 60 * 60_000;

/** Notes, for this site's other pages too, that a disc partly in a file is being downloaded. */
function downloadStarted(): void {
  try {
    localStorage.setItem(DOWNLOAD_KEY, String(Date.now()));
  } catch {
    // Storage is off, so there's no file to keep either.
  }
}

/** How much longer the last download may take, in milliseconds. */
function downloadingFor(): number {
  try {
    const left = Number(localStorage.getItem(DOWNLOAD_KEY)) + DOWNLOAD_MS - Date.now();
    return Math.min(Math.max(left, 0), DOWNLOAD_MS);
  } catch {
    return 0;
  }
}

/**
 * Whether to patch, which deletes the file of a disc that may still be
 * downloading. Keeping it instead would take the room of a player whose
 * download failed for want of it, and only they know which it is.
 */
function mayPatch(): boolean {
  if (downloadingFor() === 0) return true;
  if (
    !confirm(
      "If your last game is still downloading, patching again will stop it. Patch again anyway?",
    )
  )
    return false;
  try {
    localStorage.removeItem(DOWNLOAD_KEY);
  } catch {
    // Then it wasn't noted either.
  }
  return true;
}

/** Deletes the files of discs from pages since closed, once none can still be downloading. */
function clearOldFiles(): void {
  const left = downloadingFor();
  if (left > 0) setTimeout(clearOldFiles, left);
  else void clearDiscFiles();
}

/** Why the start of a Blob can't be read, or null if it can. */
async function readError(blob: Blob): Promise<string | null> {
  try {
    await blob.slice(0, 1).arrayBuffer();
    return null;
  } catch (error) {
    return String(error);
  }
}

/** The review's main button: updates the player's own file if it can, once they allow it. */
async function patch(): Promise<void> {
  if (busy) return;
  const handle = isoHandle;
  if (!handle || !inPlace()) return run();
  busy = true;
  $<HTMLButtonElement>("run").disabled = true;
  $<HTMLButtonElement>("run-copy").disabled = true;
  try {
    await askToWrite(handle);
  } catch {
    return say(
      $("ask-status"),
      "Your browser didn't let this page change your game. Try again and allow it, or make a new copy instead.",
      "err",
    );
  } finally {
    busy = false;
    $<HTMLButtonElement>("run").disabled = false;
    $<HTMLButtonElement>("run-copy").disabled = false;
  }
  // Another game may have been chosen while the browser asked.
  if (isoHandle !== handle || !inPlace()) return;
  await run(handle);
}

/**
 * Puts the finished disc in the player's file. Returns null once it's there,
 * or why it isn't, for the download to do instead. Throws if there can't be
 * a download either, as it would be made from the same file.
 */
async function saveInPlace(
  handle: DiscHandle,
  file: File,
  segments: Segment[],
  noUndo: string | null,
  facts: Props,
): Promise<string | null> {
  $("run-progress").hidden = true;
  say($("run-status"), "Saving the update to your game… keep this page open.", "busy");
  try {
    const { bytes } = await updateInPlace(handle, file, segments, noUndo);
    $("log").textContent += `Updated ${file.name}: ${(bytes / 1e6).toFixed(1)} MB written.\n`;
    return null;
  } catch (error) {
    if (!(error instanceof UpdateError)) throw error;
    const text = updateFailureText(error.reason, Math.ceil(file.size / 1024 / 1024));
    // The run fails with it, and counts it.
    if (error.reason === "changed") throw new Error(text, { cause: error.detail });
    track("update_error", { ...facts, detail: error.reason, error: error.detail });
    $("log").textContent += `Not updated in place: ${error.detail}\n`;
    return text;
  }
}

/** After an update in place, the game chosen is the file as it is now: `old` can't be read any more. */
async function takeUpdated(handle: DiscHandle, old: File, facts: Props): Promise<void> {
  const file = await handle.getFile().catch(() => null);
  // Another game was chosen meanwhile: that one stays. The same one chosen
  // again has a handle of its own, or none, and was read before the update.
  const pick = picks;
  const same = isoHandle
    ? await handle.isSameEntry(isoHandle).catch(() => false)
    : iso?.name === old.name && iso.size === old.size && iso.lastModified === old.lastModified;
  if (!same || pick !== picks) return;
  if (!file) return setFile(null);
  iso = file;
  if (ranWith) ranWith.iso = iso;
  await checkFiles(false);
  if (pick !== picks || (disc && discUsable(disc, WHETSTONE_VERSION, RELEASE_META))) return;
  const text = $("check-status").textContent;
  track("update_error", { ...facts, detail: "check", error: checkError ?? text });
  say($("run-status"), `Your game was updated, but it doesn't read back right. ${text}`, "err");
}

/** Makes the disc: in the player's own file if `handle` is given, else as a download. */
async function run(handle: DiscHandle | null = null): Promise<void> {
  if (busy) return;
  const reason = blocker("game");
  if (reason || !iso) return say($("nav-status"), reason ?? "Choose your game first.", "err");
  if (!mayPatch()) {
    // Also what a browser told to stop this page's questions comes to.
    return say(
      $("nav-status"),
      "Not patched, as your last game may still be downloading. If it isn't, reload the page and patch again.",
      "err",
    );
  }
  const file = iso;
  ranWith = { settings: encodeWhetstoneSettings(settings), iso: file };
  busy = true;
  ranOnce = true;
  $<HTMLButtonElement>("run").disabled = true;
  $<HTMLButtonElement>("run-copy").disabled = true;
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  releaseFile?.();
  releaseFile = null;
  $("downloads").replaceChildren();
  $("play-online").hidden = true;
  $("log").textContent = "";
  $<HTMLDetailsElement>("log-wrap").open = false;
  $("report-wrap").hidden = true;
  go("run");
  const doing = handle ? "Updating" : "Patching";
  say($("run-status"), `${doing} your game… this takes a moment.`, "busy");
  showProgress(0);
  $("run-progress").hidden = false;
  onProgress = showProgress;
  onLog = (line) => {
    const log = $("log");
    log.textContent += `${line}\n`;
    log.scrollTop = log.scrollHeight;
  };
  const facts = discFacts();
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  track("run_start", { ...facts, ...(handle && { detail: "in-place" }) });
  let why: string | undefined;
  try {
    const r = await ask({
      type: "run",
      iso: file,
      settings,
      options: testing,
      progress: true,
    });
    if (r.type === "error") {
      why = r.why;
      throw new Error(r.message, { cause: r.detail });
    }
    if (r.type !== "done")
      throw new Error("Patching stopped before it finished. Please try again.");
    $("report").textContent = r.report;
    $("report-wrap").hidden = false;
    const links: HTMLElement[] = [];
    const patchMs = ms();
    const failure =
      handle && r.segments ? await saveInPlace(handle, file, r.segments, r.noUndo, facts) : null;
    const updated = handle !== null && r.segments !== null && failure === null;
    if (r.segments && !updated) {
      const parts = r.segments.map((s: Segment) =>
        "blob" in s ? s.blob : file.slice(s.start, s.end),
      );
      const blob = new Blob(parts, { type: "application/octet-stream" });
      // A disc the browser can't read back would only fail as it downloads. The
      // worker checked each piece; one lost since makes the whole Blob unreadable.
      const broken = await readError(blob);
      if (broken) {
        const gone = await readError(file);
        if (gone) throw new Error(UNREADABLE, { cause: gone });
        why = broken;
        throw new NoRoomError({ cause: new Error(broken) });
      }
      const link = download(outputName(file), blob, "Download your game");
      link.prepend(icon({ icon: "max" }));
      link.addEventListener("click", () => track("download", { ...facts, detail: "iso" }));
      if (r.file) {
        releaseFile = await holdDiscFile(r.file);
        // Every way to download it: its menu, a middle click and dragging fire no click.
        for (const type of ["click", "auxclick", "contextmenu", "dragstart"]) {
          link.addEventListener(type, downloadStarted);
        }
      }
      links.push(link);
    }
    const logLink = download(
      `${outputName(file).replace(/\.iso$/, "")} log.txt`,
      new Blob([r.report], { type: "text/plain" }),
      "Download log",
    );
    logLink.className = "button";
    logLink.addEventListener("click", () => track("download", { ...facts, detail: "log" }));
    links.push(logLink);
    $("downloads").replaceChildren(...links);
    if (failure) say($("run-status"), failure, "err");
    else if (updated) say($("run-status"), "Done! Your game is updated. Good hunting.", "ok");
    else say($("run-status"), "Done! Download your game, and good hunting.", "ok");
    track("run_done", {
      ...facts,
      ms: patchMs,
      ok: r.segments !== null,
      ...(updated ? { detail: "in-place" } : r.file && { detail: "overflowed" }),
    });
    if (updated) await takeUpdated(handle!, file, facts);
    if (r.segments) showPlayOnline();
  } catch (error) {
    const { message, cause } = error as Error;
    // Only a file that couldn't be read, or isn't as it was when chosen, has a cause.
    const unread = typeof cause === "string";
    const reason = unread ? cause : (why ?? message);
    track("run_error", { ...facts, ms: ms(), error: reason });
    $("log").textContent += `\nError: ${reason}\n`;
    $<HTMLDetailsElement>("log-wrap").open = true;
    say($("run-status"), message, "err");
    // The game step's tick no longer holds.
    if (unread && iso === file) {
      disc = null;
      checkError = message;
      checked(message, "err");
    }
  } finally {
    $("run-progress").hidden = true;
    busy = false;
    // Without a download to read from it, the worker needn't keep this run's.
    if (releaseFile) clearOldFiles();
    else if (worker) void ask({ type: "release" }).then(clearOldFiles);
    // One that crashed lets go by itself, in a moment.
    else setTimeout(clearOldFiles, 1000);
    $<HTMLButtonElement>("run").disabled = false;
    $<HTMLButtonElement>("run-copy").disabled = false;
    renderSteps();
    renderStale();
  }
}

// ---------------------------------------------------------------- start

function buildLanguagePicker(): void {
  const select = $<HTMLSelectElement>("language");
  select.replaceChildren(
    ...languages.map(({ code, label }) => el("option", { value: code }, label)),
  );
  // Nothing to choose while no language has a line translated.
  $("language-field").hidden = languages.length < 2;
  select.addEventListener("change", () => {
    if (isLocale(select.value)) update("mods.language", select.value);
  });
}

function init(): void {
  watchErrors();
  track("builder");
  clearOldFiles();
  restore();
  if (!SHOW_OPTIONS) $("share-block").hidden = true;
  buildLanguagePicker();
  if (SHOW_OPTIONS) {
    buildOptionPanels();
    buildPresets();
  }
  droppable();
  stepMenu();
  render();

  $("back").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));

  $("apply-paste").addEventListener("click", () => {
    const pasted = $<HTMLInputElement>("paste").value.trim();
    if (pasted.startsWith("RF")) {
      return say(
        $("share-status"),
        "That's a RandomFU settings string, which Whetstone can't load. Whetstone's start with WS.",
        "err",
      );
    }
    try {
      const { settings: decoded, version } = decodeWhetstoneSettings(pasted);
      settings = pageSettings(decoded);
      render();
      say(
        $("share-status"),
        version === WHETSTONE_VERSION
          ? "Loaded the settings string."
          : `Loaded. It was made with Whetstone ${formatWhetstoneVersion(version)} and this is ${WHETSTONE_VERSION}: the options are the same, the patches may differ.`,
        "ok",
      );
    } catch (error) {
      say($("share-status"), (error as Error).message, "err");
    }
  });
  $("import").addEventListener("click", () => $("import-file").click());
  $<HTMLInputElement>("import-file").addEventListener("change", () => {
    void (async () => {
      const input = $<HTMLInputElement>("import-file");
      const file = input.files?.[0];
      if (!file) return;
      try {
        if (file.size > 256 * 1024) {
          throw new SettingsError("That file is too large to be a Whetstone settings JSON file.");
        }
        settings = pageSettings(whetstoneSettingsFromJson(await file.text()));
        render();
        say($("share-status"), `Loaded ${file.name}.`, "ok");
      } catch (error) {
        say(
          $("share-status"),
          error instanceof SettingsError ? error.message : String(error),
          "err",
        );
      } finally {
        input.value = "";
      }
    })();
  });
  $("download").addEventListener("click", downloadNow);
  $("customize").addEventListener("click", () => step(1));

  $("copy").addEventListener("click", () => {
    navigator.clipboard.writeText($<HTMLTextAreaElement>("share").value).then(
      () => say($("copy-status"), "Copied.", "ok"),
      () => {
        $<HTMLTextAreaElement>("share").select();
        say($("copy-status"), "Select and copy the string above.");
      },
    );
  });
  $("export").addEventListener("click", () => {
    const url = URL.createObjectURL(
      new Blob([whetstoneSettingsToJson(settings)], { type: "application/json" }),
    );
    el("a", { href: url, download: "whetstone-settings.json" }).click();
    // Give the browser time to start the download before releasing the blob URL.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  $("run").addEventListener("click", () => void patch());
  $("run-copy").addEventListener("click", () => void run());
  // For old-browser.js, which runs next.
  document.documentElement.dataset.started = "true";
}

init();
