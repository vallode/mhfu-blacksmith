/**
 * The randomfu web app's page: a step-by-step builder over the
 * `OPTIONS` and `PRESETS` in randomfu's settings. The steps are the disc, the seed and
 * a preset, one step per group of option sections, a review, and the run.
 *
 * Runs happen in a worker. The finished ISO is assembled as a Blob from
 * slices of the user's own file plus the changed bytes, so a whole disc
 * image is never copied into memory.
 */
import { randomSeed } from "randomfu/src/rng.js";
import {
  OPTIONS,
  PRESETS,
  actionsOf,
  SettingsError,
  applySettings,
  decodeSettings,
  defaultSettings,
  encodeSettings,
  formatOption,
  isActive,
  settingsFromJson,
  settingsToJson,
  withOlderDefaults,
  type Action,
  type OptionDef,
  type OptionKey,
  type Preset,
  type Settings,
} from "randomfu/src/settings.js";
import { LOGIC_VERSION } from "randomfu/src/version.js";
import { track, type Props } from "./analytics/client.js";
import type { Request, Response, Segment } from "./protocol.js";

const STORE = "randomfu.web.v1";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------------------------------------------------------- the steps

/** A game sprite from images/ (copied in by build.mjs), and its tint (a site colour token). */
interface Sprite {
  icon: string;
  tint?: string;
}

interface Step extends Sprite {
  id: string;
  title: string;
  /** For option steps: the `OptionDef.section`s it shows, and a line above them. */
  sections?: string[];
  intro?: string;
  /** Left out of the steps unless this is true. */
  when?: () => boolean;
}

const OPTION_STEPS: Step[] = [
  {
    id: "rewards",
    title: "Rewards",
    icon: "claw",
    tint: "var(--color-gem-red)",
    sections: ["Quest rewards", "Monster rewards"],
    intro: "What quests and monsters give you.",
  },
  {
    id: "gathering",
    title: "Gathering",
    icon: "ore",
    tint: "var(--color-gem-blue)",
    sections: ["Gathering", "Veggie Elder"],
    intro:
      "What mining, gathering and bug catching points give you, and what the Veggie Elder trades.",
  },
  {
    id: "quests",
    title: "Quests",
    icon: "herb",
    tint: "var(--color-gem-green)",
    sections: ["Supplies", "Quest terms", "Deliveries", "Quest goals", "Quest maps"],
    intro:
      "What quests hand you, what they pay and how long they last, what delivery quests ask for, and which maps they're on.",
  },
  {
    id: "monsters",
    title: "Monsters",
    icon: "part",
    tint: "var(--color-gem-orange)",
    sections: ["Quest monsters", "Monster stats", "Weaknesses"],
    intro: "Which monsters quests have, how tough they are and where they're weak.",
  },
  {
    id: "smithy",
    title: "Smithy",
    icon: "hammer",
    sections: ["Crafting", "Costs", "Weapons", "Armor"],
    intro: "What the smithy makes and what it asks for.",
  },
  {
    id: "shops",
    title: "Shops",
    icon: "coin",
    tint: "var(--color-gem-yellow)",
    sections: ["Shop stock", "Shop prices"],
    intro: "What the village, Guild Hall and peddling granny sell, and for how much.",
  },
  {
    id: "gameplay",
    title: "Gameplay",
    icon: "dragon",
    sections: ["Poogie", "Hunter's Pact", "Elite monsters", "Unknown Monster?! quests"],
    intro:
      "New rules for the game, from new code. Those marked In game can be switched any time from the START menu's randomfu entry.",
  },
  {
    id: "interface",
    title: "Interface",
    icon: "fluid",
    tint: "var(--color-gem-red)",
    sections: ["HUD", "Key quests", "Smithy menus", "Buttons"],
    intro: "Extra information on screen, and the look of the buttons.",
  },
  {
    id: "camera",
    title: "Camera",
    icon: "binoculars",
    tint: "var(--color-gem-cyan)",
    sections: ["Camera"],
    intro: "How the camera sees the hunt.",
  },
  {
    id: "comfort",
    title: "Quality of life",
    icon: "ticket",
    tint: "var(--color-gem-green)",
    sections: [
      "Reward screen",
      "Pokke Village",
      "Pokke Farm",
      "Item pouch",
      "Item Box",
      "House",
      "Hair & Clothes",
      "Area map",
      "Monster List",
      "Boot",
      "Accessibility",
    ],
    intro: "Less waiting, fewer menus, and what the game knows but doesn't show.",
  },
  {
    id: "extras",
    title: "Extras",
    icon: "deco",
    sections: ["Extras"],
    intro: "Text, guides and maps that show you what the other steps did.",
  },
];

// A section no step claims still gets a step, so a new option always shows up.
const claimed = new Set(OPTION_STEPS.flatMap((s) => s.sections ?? []));
const unclaimed = [...new Set(OPTIONS.map((o) => o.section))].filter((s) => !claimed.has(s));
if (unclaimed.length > 0) {
  OPTION_STEPS.push({ id: "more", title: "More", icon: "deco", sections: unclaimed });
}

/** The sprite beside each option section's heading, in steps of more than one section. */
const SECTION_ICONS: Record<string, Sprite> = {
  Gathering: { icon: "ore", tint: "var(--color-gem-blue)" },
  "Veggie Elder": { icon: "herb", tint: "var(--color-gem-green)" },
  "Quest rewards": { icon: "heavenly", tint: "var(--color-gem-yellow)" },
  "Monster rewards": { icon: "scale", tint: "var(--color-gem-red)" },
  Supplies: { icon: "fluid", tint: "var(--color-gem-green)" },
  "Quest terms": { icon: "ticket", tint: "var(--color-gem-orange)" },
  Deliveries: { icon: "egg", tint: "var(--color-parchment)" },
  "Quest goals": { icon: "scroll", tint: "var(--color-gem-orange)" },
  "Quest maps": { icon: "binoculars" },
  "Area map": { icon: "binoculars" },
  "Monster List": { icon: "scroll", tint: "var(--color-gem-orange)" },
  Buttons: { icon: "ticket", tint: "var(--color-gem-yellow)" },
  Accessibility: { icon: "binoculars", tint: "var(--color-gem-cyan)" },
  Camera: { icon: "binoculars", tint: "var(--color-gem-cyan)" },
  "Pokke Village": { icon: "sac", tint: "var(--color-gem-yellow)" },
  "Pokke Farm": { icon: "ore", tint: "var(--color-gem-blue)" },
  "Item pouch": { icon: "fluid", tint: "var(--color-gem-green)" },
  "Item Box": { icon: "star", tint: "var(--color-gem-yellow)" },
  House: { icon: "sac", tint: "var(--color-gem-yellow)" },
  "Hair & Clothes": { icon: "helmet", tint: "var(--color-gem-pink)" },
  "Hunter's Pact": { icon: "ko", tint: "var(--color-gem-red)" },
  Poogie: { icon: "meat", tint: "var(--color-gem-pink)" },
  "Quest monsters": { icon: "monsters/flying-wyvern", tint: "var(--color-gem-orange)" },
  "Monster stats": { icon: "ko" },
  "Elite monsters": { icon: "monsters/elder-dragon", tint: "var(--color-gem-slate)" },
  "Unknown Monster?! quests": { icon: "ukwn", tint: "var(--color-gem-cyan)" },
  "Key quests": { icon: "ticket", tint: "var(--color-gem-yellow)" },
  "Smithy menus": { icon: "great-sword", tint: "var(--color-gem-orange)" },
  Weaknesses: { icon: "fire" },
  Hints: { icon: "ukwn", tint: "var(--color-gem-cyan)" },
  HUD: { icon: "fluid", tint: "var(--color-gem-red)" },
  Crafting: { icon: "bone", tint: "var(--color-parchment)" },
  Costs: { icon: "coin", tint: "var(--color-gem-yellow)" },
  Weapons: { icon: "great-sword" },
  Armor: { icon: "helmet" },
  "Shop stock": { icon: "sac", tint: "var(--color-gem-orange)" },
  "Shop prices": { icon: "coin", tint: "var(--color-gem-yellow)" },
};

const STEPS: Step[] = [
  { id: "game", title: "Your game", icon: "binoculars" },
  { id: "start", title: "Seed & preset", icon: "seed", tint: "var(--color-gem-green)" },
  ...OPTION_STEPS,
  { id: "review", title: "Review", icon: "ticket", tint: "var(--color-parchment)" },
  { id: "run", title: "Randomize", icon: "max" },
];

// ---------------------------------------------------------------- state

let settings: Settings = defaultSettings(randomSeed());
let current = "game";
/** Steps the player has been to: the step bar lets them go back to any of these. */
const reached = new Set<string>(["game"]);
/** A run (or preview) has started, so the run step has something to show. */
let ranOnce = false;
let busy = false;
/** What the last run was made from, to tell when its results no longer match. */
let ranWith: { settings: string; iso: File } | null = null;

let iso: File | null = null;
/** The last check of the files: null while one is pending or before the first. */
let disc: Extract<Response, { type: "checked" }> | null = null;
let checking = false;
let checkError: string | null = null;

let spoilerLines: string[] = [];
const urls: string[] = [];

const visibleSteps = () => STEPS.filter((s) => !s.when || s.when());
const discOk = () => disc?.supported === true && !disc.patched;

const PATCHED_DISC =
  "That disc is already patched. Choose your original, unpatched disc image instead.";

// ---------------------------------------------------------------- analytics

/** The last preset picked, which a run's changed options are counted from; null for the defaults. */
let basePreset: Preset | null = null;
/** Steps already counted as shown this visit. */
const shown = new Set<string>();

/** The disc's size in MB, to one decimal. */
const sizeMb = (file: File) => Math.round((file.size / 1024 / 1024) * 10) / 10;

/** What a run's events say about the disc and the settings. */
function runFacts(): Props {
  const base = basePreset ? presetSettings(basePreset) : defaultSettings(settings.seed);
  const changed = OPTIONS.filter((o) => isActive(settings, o) && settings[o.key] !== base[o.key]);
  const groups = OPTION_STEPS.filter((s) => changed.some((o) => s.sections?.includes(o.section)));
  return {
    region: disc?.region ?? "",
    discId: disc?.discId ?? "",
    ...(iso ? { sizeMb: sizeMb(iso) } : {}),
    preset: PRESETS.find(matchesPreset)?.name ?? "custom",
    base: basePreset?.name ?? "defaults",
    changedGroups: groups.map((s) => s.id).join(","),
    changedKeys: changed.map((o) => o.key).join(","),
    changedCount: changed.length,
    settings: encodeSettings(settings),
  };
}

// ---------------------------------------------------------------- the worker

const worker = new Worker("worker.js");
let pending: ((response: Response) => void) | null = null;
let onLog: (line: string) => void = () => {};
worker.onerror = (event) => track("js_error", { error: event.message, detail: "worker" });
worker.onmessage = (event: MessageEvent<Response>) => {
  if (event.data.type === "log") return onLog(event.data.line);
  const resolve = pending;
  pending = null;
  resolve?.(event.data);
};

/** One request at a time: the worker answers in order, so each answer goes to its own request. */
let queue: Promise<unknown> = Promise.resolve();
function ask(request: Request): Promise<Response> {
  const next = queue.then(
    () =>
      new Promise<Response>((resolve) => {
        pending = resolve;
        worker.postMessage(request);
      }),
  );
  queue = next.catch(() => {});
  return next;
}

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

function restore(): void {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? "{}") as { settings?: Settings };
    // Stored settings have every option, so a missing one is newer than them.
    if (stored.settings)
      settings = applySettings(
        defaultSettings(settings.seed),
        withOlderDefaults({ ...stored.settings }),
      );
  } catch {
    // Missing, or from an older version: keep the defaults.
  }
}

function download(
  name: string,
  blob: Blob,
  label: string,
  kind: "iso" | "spoiler" | "settings",
): HTMLAnchorElement {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  const link = el("a", { href: url, download: name, class: "button primary" }, label);
  link.addEventListener("click", () => track("download", { detail: kind }));
  return link;
}

function megabytes(file: File): string {
  const mb = file.size / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

// ---------------------------------------------------------------- options

function update(key: OptionKey, value: boolean | number | string): void {
  settings = applySettings(settings, { [key]: value });
  render();
}

/** A Shuffle or Randomize badge: shuffles move what's in the game, randomizers roll new values. */
function tag(action: Action | undefined): HTMLElement | null {
  if (!action) return null;
  return el(
    "span",
    { class: `tag ${action}` },
    el("span", { class: "icon", "aria-hidden": "true" }),
    action === "shuffle" ? "Shuffle" : "Randomize",
  );
}

function optionText(option: OptionDef, labelFor: string | null): HTMLElement {
  const title = labelFor
    ? el(
        "label",
        { class: "option-title", for: labelFor },
        option.label,
        tag(option.action),
        ...badges(option),
      )
    : el("span", { class: "option-title" }, option.label, tag(option.action), ...badges(option));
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
      "Switch it in game from the START menu's randomfu entry; your save keeps the choice. This picks how the disc starts.",
    );
  if (option.discs) badge("discs", `${option.discs} only`, `Works on ${option.discs} discs only.`);
  return list;
}

function helpPoints(points: readonly string[]): HTMLElement {
  return el("ul", { class: "help-points" }, ...points.map((point) => el("li", {}, point)));
}

function renderOption(option: OptionDef): HTMLElement {
  const wrap = el("div", { class: "option", "data-key": option.key });
  const id = `opt-${option.key}`;
  const type = option.type;
  if (type.kind === "boolean") {
    const input = el("input", { type: "checkbox", class: "toggle", id });
    input.addEventListener("change", () => update(option.key, input.checked));
    wrap.append(el("div", { class: "option-row" }, optionText(option, id), input));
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
      settings = applySettings(settings, { [option.key]: Number(input.value) });
      out.textContent = formatOption(option, settings[option.key]);
      $<HTMLTextAreaElement>("share").value = encodeSettings(settings);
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
            el("span", { class: "choice-label" }, choice.label, tag(choice.action)),
            el("span", { class: "note" }, choice.help),
          ),
        ),
      );
    }
    wrap.append(optionText(option, null), group);
  }
  if (option.key === "mods.nodeMap") wrap.append(nodeMapPreview());
  return wrap;
}

/**
 * The map screen's picture as "Gathering nodes on the area map" leaves it,
 * for the Great Forest: the site's copy of its texture, at its 160x160
 * pixels, with a marker on each node as randomfu's patch draws them.
 */
function nodeMapPreview(): HTMLElement {
  const { texture, size, marker, onArtAlpha, colors, points } = NODE_MAP_PREVIEW;
  const canvas = el("canvas", {
    class: "node-map",
    width: String(size),
    height: String(size),
    role: "img",
    "aria-label": "The Great Forest's map with its gathering nodes marked",
  });
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const picture = new Image();
  picture.src = `images/area-maps/${texture}.png`;
  picture
    .decode()
    .then(() => {
      context.drawImage(picture, 0, 0, size, size);
      // As the patch does: a node off the art (where the game draws nothing) gets no marker.
      const art = context.getImageData(0, 0, size, size).data;
      const half = (marker - 1) / 2;
      for (const [kind, x, y] of points) {
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        if (art[(y * size + x) * 4 + 3]! <= onArtAlpha) continue;
        context.fillStyle = `rgb(${colors[kind].join(" ")})`;
        context.fillRect(x - half, y - half, marker, marker);
      }
    })
    .catch(() => {
      // The picture didn't load: the preview stays empty.
    });
  return canvas;
}

function buildOptionPanels(): void {
  for (const step of OPTION_STEPS) {
    const panel = el("section", { class: "panel", "data-step": step.id, hidden: "" });
    if (step.intro) panel.append(el("p", { class: "intro" }, step.intro));
    for (const section of step.sections ?? []) {
      const options = OPTIONS.filter((o) => o.section === section);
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

function presetSettings(preset: Preset): Settings {
  return applySettings(defaultSettings(settings.seed), preset.changes);
}

function matchesPreset(preset: Preset): boolean {
  const target = presetSettings(preset);
  return OPTIONS.every((o) => target[o.key] === settings[o.key]);
}

function buildPresets(): void {
  for (const preset of PRESETS) {
    const input = el("input", { type: "radio", name: "preset", value: preset.name });
    input.addEventListener("change", () => {
      settings = presetSettings(preset);
      basePreset = preset;
      track("preset", { preset: preset.name });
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
          el(
            "span",
            { class: "choice-label" },
            preset.name,
            ...(["shuffle", "randomize"] as const).map((action) =>
              [...actionsOf(presetSettings(preset)).values()].includes(action) ? tag(action) : null,
            ),
          ),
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
  const seedInput = $<HTMLInputElement>("seed");
  if (document.activeElement !== seedInput) seedInput.value = settings.seed;

  for (const option of OPTIONS) {
    const wrap = document.querySelector<HTMLElement>(`[data-key="${option.key}"]`)!;
    const value = settings[option.key];
    const active = isActive(settings, option);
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

  const preset = PRESETS.find(matchesPreset);
  for (const radio of document.querySelectorAll<HTMLInputElement>("input[name=preset]")) {
    radio.checked = radio.value === preset?.name;
  }
  $("preset-note").textContent = preset
    ? "A preset replaces every option but keeps your seed. You can change anything in the next steps."
    : "Your settings don't match a preset. Picking one replaces every option but keeps your seed.";

  $<HTMLTextAreaElement>("share").value = encodeSettings(settings);
  renderSteps();
  if (current === "review") renderSummary(preset);
  if (current === "run") renderStale();
  save();
}

function renderSteps(): void {
  const steps = visibleSteps();
  const at = steps.findIndex((s) => s.id === current);
  const step = steps[at]!;

  // The menu's buttons are made again only when the steps themselves change: new ones would
  // load their sprites afresh, and some browsers paint those blank for a frame.
  const list = $("steps");
  const ids = steps.map((s) => s.id).join(" ");
  if (list.dataset.steps !== ids) {
    list.dataset.steps = ids;
    list.replaceChildren(
      ...steps.map((s, i) => {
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
  steps.forEach((s, i) => {
    const button = list.querySelector<HTMLButtonElement>(`[data-goto="${s.id}"]`)!;
    button.disabled = !reached.has(s.id) || (s.id === "run" && !ranOnce);
    button.classList.toggle("done", i < at && reached.has(s.id));
    if (s.id === current) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  });
  $("progress").replaceChildren(
    ...steps.map((s, i) =>
      el("span", {
        class: s.id === current ? "current" : i < at && reached.has(s.id) ? "done" : "",
      }),
    ),
  );

  $("step-count").textContent = `Step ${at + 1}/${steps.length}`;
  $("step-title").textContent = step.title;
  setIcon($("step-icon"), step);
  for (const panel of document.querySelectorAll<HTMLElement>(".panel")) {
    panel.hidden = panel.dataset.step !== current;
  }

  const back = $<HTMLButtonElement>("back");
  back.classList.toggle("invisible", at === 0);
  const next = $<HTMLButtonElement>("next");
  next.classList.toggle("invisible", current === "review" || current === "run");
  const following = steps[at + 1];
  next.querySelector("span")!.textContent = following?.id === "review" ? "Review" : "Next";
}

/** Flags the last run's results once the settings or disc differ from what made them. */
function renderStale(): void {
  $("stale").hidden =
    busy || !ranWith || (ranWith.settings === encodeSettings(settings) && ranWith.iso === iso);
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
      text: iso
        ? `${iso.name}${disc?.discId ? ` · ${disc.discId} (${disc.region?.toUpperCase()})` : ""}`
        : "No disc image yet",
      off: !iso,
    },
  ]);
  group(byId("start"), [
    { text: `Seed: ${settings.seed}` },
    { text: `Preset: ${preset ? preset.name : "none (custom settings)"}` },
  ]);
  for (const step of OPTION_STEPS) {
    const lines: { text: string; off?: boolean }[] = [];
    for (const option of OPTIONS.filter((o) => step.sections?.includes(o.section))) {
      if (!isActive(settings, option)) continue;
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
    if (!iso) return "Choose your disc image first.";
    if (checking) return "Still checking your disc…";
    if (checkError) return checkError;
    if (disc?.patched) return PATCHED_DISC;
    if (!discOk()) return "That disc isn't supported: use the EU or JP disc.";
  }
  if (step === "start" && !$<HTMLInputElement>("seed").value.trim()) return "Enter a seed.";
  return null;
}

function go(id: string): void {
  current = id;
  reached.add(id);
  countShown(id);
  say($("nav-status"), "");
  render();
  $("step-menu").focus({ preventScroll: true });
  const top = document.querySelector(".frame")!.getBoundingClientRect().top;
  if (top < 0) window.scrollBy({ top: top - 8, behavior: "smooth" });
}

function countShown(id: string): void {
  if (shown.has(id)) return;
  shown.add(id);
  track("step", { detail: id, stepIndex: visibleSteps().findIndex((s) => s.id === id) });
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
  const steps = visibleSteps();
  const at = steps.findIndex((s) => s.id === current);
  if (by === 1) {
    const reason = blocker(current);
    if (reason) return say($("nav-status"), reason, "err");
  }
  const target = current === "run" && by === -1 ? "review" : steps[at + by]?.id;
  if (target) go(target);
}

/** From the start step straight to the run, stopping at any step that still needs something. */
function downloadNow(): void {
  for (const s of visibleSteps()) {
    if (s.id === "review" || s.id === "run") break;
    reached.add(s.id);
    if (blocker(s.id)) return go(s.id);
  }
  reached.add("review");
  void run(false, "quick");
}

// ---------------------------------------------------------------- files

function setFile(file: File | null): void {
  iso = file;
  $("iso-drop").classList.toggle("chosen", file !== null);
  $("iso-name").textContent = file
    ? `${file.name} (${megabytes(file)})`
    : "Choose your disc image (.iso)";
  void checkFiles();
}

/**
 * Shows how the disc's check went on its picker: a spinner while it runs, a
 * green tick once it passes, a red cross if it fails. A failure's reason is
 * spelled out under the picker; a pass's sentence is only read out to screen
 * readers, as the tick says it all.
 */
function checked(text: string, state?: "ok" | "err" | "busy"): void {
  const mark = $("iso-mark");
  mark.className = `drop-mark${state ? ` ${state}` : ""}`;
  mark.textContent = state === "ok" ? "✓" : state === "err" ? "✗" : "";
  mark.title = state === "busy" ? "" : text;
  const status = $("check-status");
  say(status, text, state === "busy" ? undefined : state);
  status.classList.toggle("visually-hidden", state === "ok" || state === "busy");
}

let checkToken = 0;
async function checkFiles(): Promise<void> {
  const token = ++checkToken;
  if (!iso) {
    disc = null;
    checking = false;
    checkError = null;
    checked("");
    return;
  }
  checking = true;
  checkError = null;
  checked("Checking your disc…", "busy");
  const started = performance.now();
  const r = await ask({ type: "check", iso });
  if (token !== checkToken) return;
  const timing = { ms: Math.round(performance.now() - started), sizeMb: sizeMb(iso) };
  checking = false;
  say($("nav-status"), "");
  if (r.type === "error") {
    disc = null;
    checkError = r.message;
    track("disc_error", { error: r.message, ...timing });
    checked(r.message, "err");
    return render();
  }
  if (r.type !== "checked") return;
  disc = r;
  track("disc", {
    region: r.region ?? "",
    discId: r.discId ?? "",
    ok: discOk(),
    ...timing,
  });
  const region = r.region ? ` (${r.region.toUpperCase()})` : "";
  if (r.patched) checked(PATCHED_DISC, "err");
  else if (r.supported) checked(`${r.discId}${region} is supported. Ready when you are!`, "ok");
  else {
    const name = `${r.discId ?? "This disc"}${region}`;
    checked(`${name} isn't supported yet (the EU and JP discs are).`, "err");
  }
  render();
}

/** Drag and drop onto the disc picker, as well as clicking it. */
function droppable(): void {
  const drop = $("iso-drop");
  const input = $<HTMLInputElement>("iso");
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
    if (file) setFile(file);
  });
}

// ---------------------------------------------------------------- runs

/**
 * For testing in game, from the address: `?poogie-test` makes a happy Poogie
 * always give the rarest reward and `?pact-test` starts the Hunter's Pact's
 * milestones and Guild Points high (neither for play), and `?debug` adds
 * research detail to the spoiler log.
 */
const params = new URLSearchParams(location.search);
const testing = {
  poogieTest: params.has("poogie-test"),
  pactTest: params.has("pact-test"),
  debug: params.has("debug"),
};

function outputName(file: File, seed: string): string {
  return `${file.name.replace(/\.iso$/i, "")} (RandomFU ${seed}).iso`;
}

/** How a run was started: the start step's Download now, the review's buttons, or after a preview. */
type RunVia = "quick" | "review" | "preview";

async function run(dryRun: boolean, via: RunVia): Promise<void> {
  if (busy) return;
  const reason = blocker("game");
  if (reason || !iso) return say($("nav-status"), reason ?? "Choose your disc image first.", "err");
  const file = iso;
  const seed = settings.seed;
  ranWith = { settings: encodeSettings(settings), iso: file };
  busy = true;
  ranOnce = true;
  for (const id of ["run", "dry-run"]) $<HTMLButtonElement>(id).disabled = true;
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  $("downloads").replaceChildren();
  $("log").textContent = "";
  $<HTMLDetailsElement>("log-wrap").open = true;
  $("spoiler-wrap").hidden = true;
  go("run");
  say($("run-status"), dryRun ? "Reading the disc…" : "Randomizing… this takes a moment.", "busy");
  onLog = (line) => {
    const log = $("log");
    log.textContent += `${line}\n`;
    log.scrollTop = log.scrollHeight;
  };
  const facts = { ...runFacts(), dryRun };
  track("run_start", { ...facts, detail: via });
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  try {
    const r = await ask({
      type: "run",
      iso: file,
      settings,
      options: { ...testing, dryRun },
    });
    if (r.type === "error") throw new Error(r.message);
    if (r.type !== "done") throw new Error("The run stopped without finishing.");
    showSpoiler(r.spoiler);
    const spoilerName = `${outputName(file, seed).replace(/\.iso$/, "")} spoiler.txt`;
    const links: HTMLElement[] = [];
    if (r.segments) {
      const parts = r.segments.map((s: Segment) =>
        "data" in s ? s.data : file.slice(s.start, s.end),
      );
      const blob = new Blob(parts as BlobPart[], { type: "application/octet-stream" });
      const link = download(outputName(file, seed), blob, "Download randomized ISO", "iso");
      link.prepend(icon({ icon: "max" }));
      links.push(link);
    } else {
      const now = el(
        "button",
        { type: "button", class: "button primary", id: "run-now" },
        icon({ icon: "max" }),
        "Randomize!",
      );
      now.addEventListener("click", () => void run(false, "preview"));
      links.push(now);
    }
    const spoilerLink = download(
      spoilerName,
      new Blob([r.spoiler], { type: "text/plain" }),
      "Download spoiler log",
      "spoiler",
    );
    spoilerLink.className = "button";
    spoilerLink.prepend(icon({ icon: "binoculars" }));
    links.push(spoilerLink);
    $("downloads").replaceChildren(...links);
    $<HTMLDetailsElement>("log-wrap").open = false;
    const warn =
      r.problems.length > 0
        ? ` ${r.problems.length} recipe warnings; see the top of the spoiler log.`
        : "";
    say(
      $("run-status"),
      (dryRun ? "Preview ready. Happy with it?" : "Done! Download your ISO and good hunting.") +
        warn,
      warn ? "err" : "ok",
    );
    track("run_done", { ...facts, detail: via, ms: ms(), problems: r.problems.length });
  } catch (error) {
    track("run_error", {
      error: (error as Error).message,
      dryRun,
      ms: ms(),
      region: facts.region ?? "",
      discId: facts.discId ?? "",
      settings: facts.settings ?? "",
    });
    $("log").textContent += `\nError: ${(error as Error).message}\n`;
    say($("run-status"), (error as Error).message, "err");
  } finally {
    busy = false;
    for (const id of ["run", "dry-run"]) $<HTMLButtonElement>(id).disabled = false;
    renderSteps();
    renderStale();
  }
}

function showSpoiler(text: string): void {
  spoilerLines = text.split("\n");
  $("spoiler-wrap").hidden = false;
  filterSpoiler();
}

function filterSpoiler(): void {
  const q = $<HTMLInputElement>("filter").value.trim().toLowerCase();
  if (!q) {
    $("spoiler").textContent = spoilerLines.join("\n");
    return;
  }
  // Blocks are a heading and its indented lines. A matching heading keeps
  // its whole block; otherwise only matching lines, under their heading.
  const out: string[] = [];
  let heading: string | null = null;
  let block: string[] = [];
  const flush = () => {
    if (heading === null) return;
    const all = heading.toLowerCase().includes(q);
    const kept = all ? block : block.filter((l) => l.toLowerCase().includes(q));
    if (kept.length > 0 || all) out.push(heading, ...kept);
  };
  for (const line of spoilerLines) {
    if (line.startsWith(" ")) block.push(line);
    else if (line) {
      flush();
      heading = line;
      block = [];
    }
  }
  flush();
  $("spoiler").textContent = out.length > 0 ? out.join("\n") : "No lines match.";
}

// ---------------------------------------------------------------- loading shared settings

function loaded(message: string, kind: "ok" | "err"): void {
  basePreset = PRESETS.find(matchesPreset) ?? null;
  render();
  say($("share-status"), message, kind);
}

// ---------------------------------------------------------------- start

function init(): void {
  restore();
  basePreset = PRESETS.find(matchesPreset) ?? null;
  buildOptionPanels();
  buildPresets();
  droppable();
  stepMenu();
  render();
  countShown(current);

  $("back").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));

  $<HTMLInputElement>("seed").addEventListener("input", () => {
    const seed = $<HTMLInputElement>("seed").value.trim();
    if (!seed) return;
    settings = { ...settings, seed };
    $<HTMLTextAreaElement>("share").value = encodeSettings(settings);
  });
  $<HTMLInputElement>("seed").addEventListener("change", () => render());
  $("new-seed").addEventListener("click", () => {
    settings = { ...settings, seed: randomSeed() };
    render();
  });

  $("apply-paste").addEventListener("click", () => {
    try {
      const { settings: decoded, version } = decodeSettings($<HTMLInputElement>("paste").value);
      settings = decoded;
      track("settings_load", {
        detail: version === LOGIC_VERSION ? "string" : `string (logic v${version})`,
        ok: true,
      });
      loaded(
        version === LOGIC_VERSION
          ? "Loaded the settings string."
          : `Loaded, but it was made with logic v${version} and this is v${LOGIC_VERSION}, so the same seed gives a different game.`,
        version === LOGIC_VERSION ? "ok" : "err",
      );
    } catch (error) {
      track("settings_load", { detail: "string", ok: false, error: (error as Error).message });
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
        settings = settingsFromJson(await file.text(), settings.seed);
        track("settings_load", { detail: "file", ok: true });
        loaded(`Loaded ${file.name}.`, "ok");
      } catch (error) {
        const message = error instanceof SettingsError ? error.message : String(error);
        // Never JSON.parse's own message, which quotes the file's text.
        const reason =
          error instanceof SettingsError
            ? message.startsWith("Settings file isn't valid JSON")
              ? "invalid JSON"
              : message
            : error instanceof Error
              ? error.name
              : "unknown";
        track("settings_load", { detail: "file", ok: false, error: reason });
        say($("share-status"), message, "err");
      } finally {
        input.value = "";
      }
    })();
  });
  $("download").addEventListener("click", downloadNow);
  $("customize").addEventListener("click", () => step(1));

  $("copy").addEventListener("click", () => {
    navigator.clipboard.writeText($<HTMLTextAreaElement>("share").value).then(
      () => {
        track("share", { detail: "copy" });
        say($("copy-status"), "Copied.", "ok");
      },
      () => {
        $<HTMLTextAreaElement>("share").select();
        say($("copy-status"), "Select and copy the string above.");
      },
    );
  });
  $("export").addEventListener("click", () => {
    download(
      `randomfu-${settings.seed}.json`,
      new Blob([settingsToJson(settings)], { type: "application/json" }),
      "",
      "settings",
    ).click();
  });

  $("filter").addEventListener("input", filterSpoiler);
  $("run").addEventListener("click", () => void run(false, "review"));
  $("dry-run").addEventListener("click", () => void run(true, "review"));
}

init();
