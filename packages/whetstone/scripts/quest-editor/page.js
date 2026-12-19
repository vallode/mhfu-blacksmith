// The event quest editor's page (server.ts serves it). Plain browser
// JavaScript, no build. The form keeps what's typed as text; toSpec turns it
// into the spec `scripts/event-quest.ts` takes (src/event-quest.ts,
// src/quest-compose.ts), which the server builds as you type.

const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

let data; // the server's: the disc's choices, items, the folder
let form = null; // the quest being edited, as typed
let base = null; // a remix's base quest's values
let built = null; // the last build: { ok, bytes, changes, quest } or { ok: false, error }
let lastGood = null; // the last quest that built, for the sheet while an edit doesn't
let dirty = false;

const monsterName = new Map();
const itemById = new Map();
const itemByName = new Map();

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error ?? res.statusText);
  return out;
}

// ---------------------------------------------------------------------------
// The form and the spec.

const blankText = () => Object.fromEntries(data.textFields.map((f) => [f, ""]));

function newForm(kind) {
  const map = data.maps.find((m) => m.ranks.length) ?? data.maps[0];
  return {
    kind,
    name: "",
    was: undefined,
    id: String(data.folder.nextId),
    baseQuest: "",
    map: map?.map,
    rank: map?.ranks[0] ?? "low",
    large: [[{ em: map?.monsters[0]?.em, power: "", area: "", quantity: "1" }], []],
    swarm: "",
    goalsAuto: true,
    goals: [],
    text: blankText(),
    fee: "",
    reward: "",
    penalty: "",
    minutes: "",
    size: "",
    sizeVariation: "",
    statTable: "",
    power: [],
    rewardsOwn: false,
    rewards: [],
  };
}

const num = (v) => (v === "" || v === undefined || v === null ? undefined : Number(v));
const prune = (o) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ""));

function toSpec(f) {
  const text = prune(f.text);
  const monsters = prune({
    size: num(f.size),
    sizeVariation: num(f.sizeVariation),
    statTable: num(f.statTable),
  });
  const spec = {
    id: num(f.id),
    ...prune({
      fee: num(f.fee),
      reward: num(f.reward),
      penalty: num(f.penalty),
      minutes: num(f.minutes),
    }),
  };
  if (Object.keys(text).length || f.kind === "new") spec.text = text;
  if (f.rewardLists) {
    // Written in the spec's JSON; the form keeps them as they are.
    spec.rewardLists = f.rewardLists;
  } else if (f.rewardsOwn) {
    spec.rewards = f.rewards.map((r) => ({
      item: r.item,
      amount: num(r.amount),
      chance: num(r.chance),
    }));
  }
  if (f.kind === "remix") {
    spec.base = { quest: num(f.baseQuest) };
    const power = f.power.map((p) => num(p) ?? null);
    while (power.length && power.at(-1) === null) power.pop();
    if (power.length) monsters.power = power;
  } else {
    spec.map = f.map;
    spec.rank = f.rank;
    spec.large = f.large
      .filter((q) => q.length)
      .map((q) =>
        q.map((m) =>
          prune({
            monster: m.em,
            power: num(m.power),
            area: num(m.area),
            quantity: num(m.quantity) === 1 ? undefined : num(m.quantity),
          }),
        ),
      );
    if (num(f.swarm) !== undefined) spec.swarm = num(f.swarm);
    if (!f.goalsAuto) {
      spec.goals = f.goals.map((g) => prune({ kind: g.kind, monster: g.em, count: num(g.count) }));
    }
  }
  if (Object.keys(monsters).length) spec.monsters = monsters;
  return spec;
}

const str = (v) => (v === undefined || v === null ? "" : String(v));

function fromSpec(name, spec) {
  const f = newForm("base" in spec ? "remix" : "new");
  Object.assign(f, {
    name,
    was: name,
    id: str(spec.id),
    fee: str(spec.fee),
    reward: str(spec.reward),
    penalty: str(spec.penalty),
    minutes: str(spec.minutes),
    size: str(spec.monsters?.size),
    sizeVariation: str(spec.monsters?.sizeVariation),
    statTable: str(spec.monsters?.statTable),
    text: { ...blankText(), ...spec.text },
    rewardLists: Array.isArray(spec.rewardLists) ? spec.rewardLists : undefined,
    rewardsOwn: Array.isArray(spec.rewards),
    rewards: (spec.rewards ?? []).map((r) => ({
      item: r.item,
      amount: str(r.amount),
      chance: str(r.chance),
    })),
  });
  if (f.kind === "remix") {
    f.baseQuest = str(spec.base.quest);
    f.power = (spec.monsters?.power ?? []).map(str);
  } else {
    const map = data.maps.find(
      (m) => m.map === spec.map || m.name.toLowerCase() === String(spec.map).toLowerCase(),
    );
    f.map = map?.map ?? spec.map;
    f.rank = spec.rank;
    f.swarm = str(spec.swarm);
    const em = (m) =>
      typeof m === "number"
        ? m
        : (data.monsters.find((x) => x.name.toLowerCase() === String(m).toLowerCase())?.em ?? m);
    const entry = (e) => (typeof e === "object" ? e : { monster: e });
    f.large = [0, 1].map((q) =>
      (spec.large[q] ?? []).map(entry).map((m) => ({
        em: em(m.monster),
        power: str(m.power),
        area: str(m.area),
        quantity: str(m.quantity ?? 1),
      })),
    );
    f.goalsAuto = !spec.goals;
    f.goals = (spec.goals ?? []).map((g) => ({
      kind: g.kind,
      em: em(g.monster),
      count: str(g.count),
    }));
  }
  return f;
}

// ---------------------------------------------------------------------------
// Drawing the form.

const opts = (list, value) =>
  list
    .map(
      ([v, label]) =>
        `<option value="${esc(v)}"${String(v) === String(value) ? " selected" : ""}>${esc(label)}</option>`,
    )
    .join("");

function itemIcon(id) {
  const it = itemById.get(id);
  if (!it) return `<span class="icon"></span>`;
  const url = `/images/item-${it.icon}.png`;
  return `<span class="icon" style="background-image:url(${url});--mask:url(${url});--tint:${data.items.colors[it.color]}"></span>`;
}

const input = (path, value, attrs = "") =>
  `<input data-k="${path}" value="${esc(value)}" ${attrs} />`;
const numberInput = (path, value, placeholder, attrs = "") =>
  input(path, value, `type="number" placeholder="${esc(placeholder ?? "")}" ${attrs}`);

function textCount(field, value) {
  const { lines, width } = data.textLines[field];
  const rows = value.split("\n");
  const longest = Math.max(...rows.map((r) => r.length));
  const over = rows.length > lines || longest > width;
  return `<span class="count${over ? " over" : ""}" data-count="${field}">${rows.length}/${lines} lines · ${longest}/${width} wide</span>`;
}

function textSection(f) {
  const was = (field) =>
    f.kind === "remix" ? (base?.text?.[field] ?? "") : (lastGood?.text?.[field] ?? "");
  const need = (field) => f.kind === "new" && (field === "title" || field === "details");
  const label = {
    title: "Title",
    goal: "Goal",
    fail: "Failure",
    details: "Details",
    monsters: "Monsters",
    client: "Client",
  };
  const rows = data.textFields.map((field) => {
    const { lines } = data.textLines[field];
    const value = f.text[field] ?? "";
    const holder = need(field) ? "needed" : was(field);
    const box =
      lines === 1
        ? input(
            `text.${field}`,
            value,
            `placeholder="${esc(holder)}" style="width:calc(28ch + 14px);font-family:ui-monospace,Menlo,monospace;font-size:12px"`,
          )
        : `<textarea data-k="text.${field}" rows="${lines}" placeholder="${esc(holder)}">${esc(value)}</textarea>`;
    return `<div class="field"><span>${label[field]}${need(field) ? " *" : ""}</span>${box}${textCount(field, value)}</div>`;
  });
  const hint =
    f.kind === "remix"
      ? "Empty keeps the base quest's text (shown faded)."
      : "Title and details are needed; the goal and monster lines are written from the monsters unless you give them, failure and client from the quest the map comes from.";
  return `<fieldset><legend>Text</legend><p class="hint">${hint} The game's font has plain ASCII only.</p>${rows.join("")}</fieldset>`;
}

function baseSection(f) {
  const list = data.quests
    .map(
      (q) =>
        `<option value="${q.id} ${esc(q.title)}">${esc(q.map)}, ${q.rank} ${q.stars}★: ${esc(q.monsters.map((m) => monsterName.get(m)).join(", "))}</option>`,
    )
    .join("");
  const chosen = data.quests.find((q) => String(q.id) === String(f.baseQuest));
  const shown = chosen ? `${chosen.id} ${chosen.title}` : f.baseQuest;
  return `<fieldset><legend>Base quest</legend>
    <p class="hint">The quest it's made from: its map, monsters, gathering and the rest you don't change. Type an ID, a title or a monster.</p>
    <div class="row"><input id="base-pick" list="disc-quests" value="${esc(shown)}" style="width:100%" placeholder="Pick a quest" /></div>
    <datalist id="disc-quests">${list}</datalist>
    ${chosen ? `<div class="hint">${esc(chosen.map)}, ${chosen.rank} rank ${chosen.stars}★</div>` : ""}
  </fieldset>`;
}

function mapSection(f) {
  const map = data.maps.find((m) => m.map === f.map);
  const offered = map?.monsters ?? [];
  const monsterOpts = (em) =>
    opts(
      [
        ...offered.map((m) => [m.em, monsterName.get(m.em)]),
        ...(offered.some((m) => m.em === em) || em === undefined
          ? []
          : [[em, `${monsterName.get(em) ?? em} (not on this map)`]]),
      ],
      em,
    );
  const areaOpts = (em, area) => {
    const own = offered.find((m) => m.em === em)?.areas ?? [];
    return opts(
      [
        ["", "any of its"],
        ...(map?.areas ?? []).map((a) => [
          a,
          `${map.areaOf[a] === undefined ? `stage ${a}` : `area ${map.areaOf[a]} (stage ${a})`}${own.includes(a) ? "" : ", where others start"}`,
        ]),
      ],
      area,
    );
  };
  const queue = (q) => {
    const rows = f.large[q]
      .map(
        (m, k) => `<tr>
          <td><select data-k="large.${q}.${k}.em" data-num data-re>${monsterOpts(m.em)}</select></td>
          <td><select data-k="large.${q}.${k}.area" data-num>${areaOpts(m.em, m.area)}</select></td>
          <td>${numberInput(`large.${q}.${k}.power`, m.power, "usual", 'min="0" max="31" style="width:64px"')}</td>
          <td>${numberInput(`large.${q}.${k}.quantity`, m.quantity, "1", 'min="1" max="5" style="width:52px"')}</td>
          <td><button class="link" data-act="drop-monster" data-q="${q}" data-k="${k}" title="Remove">✕</button></td>
        </tr>`,
      )
      .join("");
    const can = f.large[q].length < 5 && (q === 0 || f.large[1].length < f.large[0].length);
    return `<div class="queue"><h3>${q === 0 ? "First queue" : "Second queue (out at the same time as the first)"}</h3>
      ${rows ? `<table><tr><th>Monster</th><th>Starts in</th><th>Power</th><th>How many</th><th></th></tr>${rows}</table>` : `<div class="hint">Empty: one monster at a time.</div>`}
      <button data-act="add-monster" data-q="${q}"${can ? "" : " disabled"}>Add a monster</button></div>`;
  };
  const kinds = [...new Set(f.large.flat().map((m) => m.em))];
  const goals = f.goalsAuto
    ? ""
    : f.goals
        .map(
          (g, k) => `<div class="row">
            <select data-k="goals.${k}.kind">${opts(
              [
                ["hunt", "Hunt (kill or capture)"],
                ["slay", "Slay"],
                ["capture", "Capture"],
              ],
              g.kind,
            )}</select>
            <select data-k="goals.${k}.em" data-num>${opts(
              kinds.map((em) => [em, monsterName.get(em)]),
              g.em,
            )}</select>
            ${numberInput(`goals.${k}.count`, g.count, "all", 'min="1" style="width:60px"')}
            <button class="link" data-act="drop-goal" data-k="${k}" title="Remove">✕</button></div>`,
        )
        .join("") +
      `<button data-act="add-goal"${f.goals.length >= 2 ? " disabled" : ""}>Add a goal</button>`;
  return `<fieldset><legend>Map and monsters</legend>
    <div class="row">
      <label>Map <select data-k="map" data-num data-re>${opts(
        data.maps.map((m) => [m.map, m.name]),
        f.map,
      )}</select></label>
      <label>Rank <select data-k="rank" data-re>${opts(
        (map?.ranks ?? []).map((r) => [r, r === "g" ? "G" : r[0].toUpperCase() + r.slice(1)]),
        f.rank,
      )}</select></label>
    </div>
    <p class="hint">A queue's next monster comes once the one before it is gone. Monsters out together must share their code's overlay, or one needs none; the build says when they can't. Power is the stat row (0-31), by default the one the disc gives it at this rank. Areas are numbered as on the map screen; the build's lines name the stage.</p>
    ${queue(0)}${queue(1)}
    <div class="row">
      <label title="More of the first queue's first monster, out at once with the quest's own, in the middle of its area: a map with no small monsters, and the size spread 0">Swarm ${numberInput("swarm", f.swarm, "none", 'min="1" max="18" style="width:60px"')} more at once</label>
    </div>
    <h3 style="font-size:12px;margin:8px 0 4px">Goals</h3>
    <label><input type="checkbox" data-k="goalsAuto" data-re${f.goalsAuto ? " checked" : ""} /> Every kind of monster in the quest (Hunt where the game lets it be captured, else Slay)</label>
    ${goals}
  </fieldset>`;
}

function termsSection(f) {
  const b = f.kind === "remix" ? base : lastGood;
  return `<fieldset><legend>Terms</legend><div class="row">
    <label>Fee ${numberInput("fee", f.fee, b?.fee, 'min="0"')}z</label>
    <label>Reward ${numberInput("reward", f.reward, b?.reward, 'min="0"')}z</label>
    <label>Penalty ${numberInput("penalty", f.penalty, b?.penalty, 'min="0"')}z</label>
    <label>Time ${numberInput("minutes", f.minutes, b?.minutes, 'min="1" max="50" style="width:60px"')} min</label>
  </div>
  <div class="row">
    <label title="The size roll's centre">Size ${numberInput("size", f.size, b?.size, 'min="25" max="250" style="width:64px"')}%</label>
    <label title="How far the roll strays: which crowns can come">Size spread <select data-k="sizeVariation" data-num>${opts([["", b ? `as is (${b.sizeVariation})` : "as is"], ...Array.from({ length: data.sizeVariations }, (_, k) => [k, String(k)])], f.sizeVariation)}</select></label>
    <label title="Which of the three stat tables">Stat table <select data-k="statTable" data-num>${opts(
      [
        ["", b ? `as is (${b.statTable})` : "usual"],
        [0, "0 usual"],
        [1, "1 gentler"],
        [2, "2 hand-set"],
      ],
      f.statTable,
    )}</select></label>
  </div>
  ${
    f.kind === "remix" && base?.large.length
      ? `<table><tr><th>Monster</th><th>Power</th></tr>${base.large
          .map(
            (m, k) =>
              `<tr><td>${esc(monsterName.get(m.em) ?? m.em)}</td><td>${numberInput(`power.${k}`, f.power[k] ?? "", m.power, 'min="0" max="31" style="width:64px"')}</td></tr>`,
          )
          .join("")}</table>`
      : ""
  }</fieldset>`;
}

function rewardListsSection(lists) {
  const kind = {
    main: "Main",
    extra: "Extra (one pick)",
    slay: "Slay bonus (4 picks, 2 chances more)",
  };
  const rows = lists
    .map((l) => {
      const items = (l.items ?? [])
        .map(
          (r) =>
            `${itemIcon(r.item)} ${esc(itemById.get(r.item)?.name ?? r.item)} ×${esc(r.amount)} ${esc(r.chance)}%`,
        )
        .join("<br>");
      return `<tr><td>${esc(kind[l.kind] ?? l.kind)}${l.kind === "main" ? ` ×${esc(l.draws)}` : ""}</td><td>${items}</td></tr>`;
    })
    .join("");
  return `<fieldset><legend>Rewards</legend>
    <p class="hint">This quest's reward lists are written in its <code>.json</code> (<code>rewardLists</code>), rolled in this order into the reward box's 16 quest slots; edit them there.</p>
    <table>${rows}</table></fieldset>`;
}

function rewardsSection(f) {
  if (f.rewardLists) return rewardListsSection(f.rewardLists);
  const from =
    f.kind === "remix"
      ? "the base quest's"
      : "the main list of a quest on the disc that hunts the first goal's monster at this rank";
  const total = f.rewards.reduce((n, r) => n + (Number(r.chance) || 0), 0);
  const rows = f.rewards
    .map(
      (r, k) => `<tr>
        <td>${itemIcon(r.item)}</td>
        <td><input data-item="${k}" list="items" value="${esc(itemById.get(r.item)?.name ?? "")}" placeholder="Item" style="width:200px"${itemById.has(r.item) ? "" : ' class="bad"'} /></td>
        <td>${numberInput(`rewards.${k}.amount`, r.amount, "", 'min="1" max="99" style="width:56px"')}</td>
        <td>${numberInput(`rewards.${k}.chance`, r.chance, "", 'min="1" max="100" style="width:56px"')}%</td>
        <td><button class="link" data-act="drop-reward" data-k="${k}" title="Remove">✕</button></td></tr>`,
    )
    .join("");
  return `<fieldset><legend>Rewards</legend>
    <label><input type="checkbox" data-k="rewardsOwn" data-re${f.rewardsOwn ? " checked" : ""} /> Its own main reward list</label>
    <p class="hint">Otherwise ${from}. Only the main list is kept: a quest made from nothing has no extra or condition lists.</p>
    ${
      f.rewardsOwn
        ? `<table><tr><th></th><th>Item</th><th>Amount</th><th>Chance</th><th></th></tr>${rows}</table>
           <div class="row"><button data-act="add-reward">Add an item</button>
           <span class="count${total === 100 ? "" : " over"}" id="chance-total">Chances add up to ${total}%${total === 100 ? "" : " (needs 100)"}</span></div>`
        : ""
    }</fieldset>`;
}

function renderForm() {
  const el = $("#form");
  if (!form) {
    el.innerHTML = `<div class="empty">Pick a saved quest, or start a new one from a disc quest or from nothing.</div>`;
    renderSide();
    return;
  }
  const f = form;
  const official = data.ids.official;
  el.innerHTML = `
    <fieldset><legend>${f.kind === "remix" ? "From a disc quest" : "From nothing"}</legend>
      <div class="row">
        <label>Name ${input("name", f.name, 'placeholder="weekly-zero" style="width:220px"')}</label>
        <label title="${data.ids.first}-${data.ids.last}, not ${official[0]}-${official[1]} (the game's own)">ID ${numberInput("id", f.id, "", `min="${data.ids.first}" max="${data.ids.last}"`)}</label>
      </div>
      <p class="hint">The name is the file's (<code>&lt;name&gt;.mib</code>); the server lists files by name. Two quests out at once need two IDs; a new version of one keeps its ID.</p>
    </fieldset>
    ${f.kind === "remix" ? baseSection(f) : mapSection(f)}
    ${textSection(f)}
    ${termsSection(f)}
    ${rewardsSection(f)}
    <datalist id="items">${data.items.items.map((i) => `<option value="${esc(i.name)}"></option>`).join("")}</datalist>`;
  renderSide();
}

// ---------------------------------------------------------------------------
// The side: the quest's sheet, the build's result, the folder.

function renderSide() {
  const q = built?.ok ? built.quest : lastGood;
  const t = q?.text ?? {};
  const line = (s) => esc(s ?? "");
  $("#preview").innerHTML = q
    ? `<div class="sheet"${built?.ok ? "" : ' style="opacity:.55"'}>
        <div class="t">${line(t.title)}</div>
        <div class="muted">${"★".repeat(Math.max(0, Math.min(10, q.stars)))} ${esc(q.map)}</div>
        <dl>
          <dt>Goal</dt><dd>${line(t.goal)}</dd>
          <dt>Reward</dt><dd>${q.reward}z</dd>
          <dt>Fee</dt><dd>${q.fee}z</dd>
          <dt>Time</dt><dd>${q.minutes} min</dd>
          <dt>Failure</dt><dd>${line(t.fail)}</dd>
          <dt>Monsters</dt><dd>${line(t.monsters)}</dd>
          <dt>Client</dt><dd>${line(t.client)}</dd>
        </dl>
        <div class="details">${line(t.details)}</div>
      </div>`
    : "";
  const r = built;
  $("#result").innerHTML = !form
    ? ""
    : !r
      ? `<span class="muted">Building…</span>`
      : r.ok
        ? `<div class="ok">Builds: ${r.bytes} of ${data.questMax} bytes</div><ul>${r.changes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`
        : `<div class="error">${esc(r.error)}</div>`;
  $("#save").disabled = !form || !r?.ok || !form.name;
  $("#save").title = !form?.name ? "Give it a name first" : "Write the spec and the .mib (Ctrl+S)";
  $("#remove").disabled = !form?.was;
  renderFolder();
}

function renderFolder() {
  const f = data.folder;
  $("#where").textContent = `${data.disc.split("/").pop()} → ${f.dir}`;
  $("#quests").innerHTML = f.quests.length
    ? f.quests
        .map(
          (
            q,
          ) => `<li data-name="${esc(q.name)}" class="${form?.was === q.name ? "on" : ""}${q.served ? "" : " out"}">
            <div class="title">${esc(q.title || q.name)}</div>
            <div class="muted small">${esc(q.name)} · ${q.id ?? "?"} · ${q.kind === "remix" ? "from a disc quest" : q.kind === "new" ? "from nothing" : "a .mib alone"}${q.bytes ? ` · ${q.bytes} B` : ""}</div>
            ${q.problems.map((p) => `<div class="problem">${esc(p)}</div>`).join("")}
          </li>`,
        )
        .join("")
    : `<li class="muted">Nothing saved yet.</li>`;
}

// ---------------------------------------------------------------------------
// Building as you type.

let buildTimer = 0;
let buildSeq = 0;
function scheduleBuild() {
  clearTimeout(buildTimer);
  buildTimer = setTimeout(async () => {
    if (!form) return;
    const seq = ++buildSeq;
    let out;
    try {
      out = await api("/api/build", { spec: toSpec(form) });
    } catch (e) {
      out = { ok: false, error: e.message };
    }
    if (seq !== buildSeq) return;
    built = out;
    if (out.ok) lastGood = out.quest;
    renderSide();
  }, 250);
}

function edited() {
  dirty = true;
  scheduleBuild();
}

function setPath(path, value) {
  const keys = path.split(".");
  let o = form;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys.at(-1)] = value;
}

async function loadBase() {
  base = null;
  const id = Number(form.baseQuest);
  if (form.kind === "remix" && id) {
    try {
      base = await api(`/api/base?quest=${id}`);
    } catch {
      base = null;
    }
  }
}

$("#form").addEventListener("input", (e) => {
  const el = e.target;
  if (!form) return;
  if (el.id === "base-pick") return;
  if (el.dataset.item !== undefined) {
    const k = Number(el.dataset.item);
    const it = itemByName.get(el.value.trim().toLowerCase());
    form.rewards[k].item = it?.id ?? 0;
    el.classList.toggle("bad", !it);
    el.closest("tr").firstElementChild.innerHTML = itemIcon(it?.id);
    return edited();
  }
  const path = el.dataset.k;
  if (!path) return;
  if (el.type === "checkbox") setPath(path, el.checked);
  else if (el.tagName === "SELECT" && el.dataset.num !== undefined)
    setPath(path, el.value === "" ? "" : Number(el.value));
  else setPath(path, el.value);
  if (path.startsWith("text.")) {
    const field = path.slice(5);
    el.parentElement.querySelector(`[data-count="${field}"]`).outerHTML = textCount(
      field,
      el.value,
    );
  }
  if (path.startsWith("rewards.")) {
    const total = form.rewards.reduce((n, r) => n + (Number(r.chance) || 0), 0);
    const t = $("#chance-total");
    if (t) {
      t.textContent = `Chances add up to ${total}%${total === 100 ? "" : " (needs 100)"}`;
      t.classList.toggle("over", total !== 100);
    }
  }
  if (el.dataset.re !== undefined) {
    if (path === "map") {
      const map = data.maps.find((m) => m.map === form.map);
      if (!map.ranks.includes(form.rank)) form.rank = map.ranks[0];
    }
    if (path === "goalsAuto" && !form.goalsAuto && !form.goals.length) {
      const em = form.large[0][0]?.em;
      form.goals = [{ kind: data.capturable.includes(em) ? "hunt" : "slay", em, count: "" }];
    }
    if (path === "rewardsOwn" && form.rewardsOwn && !form.rewards.length) {
      const from = form.kind === "remix" ? base?.rewards : lastGood?.rewards;
      form.rewards = (from ?? []).map((r) => ({
        ...r,
        amount: String(r.amount),
        chance: String(r.chance),
      }));
    }
    renderForm();
  }
  edited();
});

$("#form").addEventListener("change", async (e) => {
  if (e.target.id !== "base-pick" || !form) return;
  const v = e.target.value.trim();
  const id = /^\d+/.exec(v)?.[0];
  const hit =
    data.quests.find((q) => String(q.id) === id) ??
    data.quests.find((q) => q.title.toLowerCase().includes(v.toLowerCase()));
  form.baseQuest = hit ? String(hit.id) : v;
  form.power = [];
  await loadBase();
  renderForm();
  edited();
});

$("#form").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || !form) return;
  const q = Number(b.dataset.q);
  const k = Number(b.dataset.k);
  switch (b.dataset.act) {
    case "add-monster": {
      const map = data.maps.find((m) => m.map === form.map);
      const last = form.large[q].at(-1) ?? form.large[0].at(-1);
      form.large[q].push({
        em: last?.em ?? map?.monsters[0]?.em,
        power: "",
        area: "",
        quantity: "1",
      });
      break;
    }
    case "drop-monster":
      form.large[q].splice(k, 1);
      if (q === 0 && form.large[1].length > form.large[0].length)
        form.large[1].length = form.large[0].length;
      break;
    case "add-goal":
      form.goals.push({ kind: "slay", em: form.large[0][0]?.em, count: "" });
      break;
    case "drop-goal":
      form.goals.splice(k, 1);
      break;
    case "add-reward":
      form.rewards.push({ item: 0, amount: "1", chance: "" });
      break;
    case "drop-reward":
      form.rewards.splice(k, 1);
      break;
  }
  renderForm();
  edited();
});

// ---------------------------------------------------------------------------
// The folder and the buttons.

const leave = () => !dirty || confirm("Drop the changes to this quest?");

async function start(next) {
  form = next;
  built = null;
  lastGood = null;
  dirty = false;
  await loadBase();
  renderForm();
  scheduleBuild();
}

$("#new-remix").onclick = () => leave() && start(newForm("remix"));
$("#new-compose").onclick = () => leave() && start(newForm("new"));

$("#quests").addEventListener("click", async (e) => {
  const li = e.target.closest("li[data-name]");
  if (!li || !leave()) return;
  try {
    const { name, spec } = await api(`/api/quest?name=${encodeURIComponent(li.dataset.name)}`);
    await start(fromSpec(name, spec));
  } catch (err) {
    alert(`This one has no spec the editor can read: ${err.message}`);
  }
});

async function save() {
  if ($("#save").disabled) return;
  try {
    const out = await api("/api/save", { name: form.name, was: form.was, spec: toSpec(form) });
    data.folder = out.folder;
    form.was = form.name;
    dirty = false;
    $("#saved").textContent =
      `Saved ${form.name}.json and ${form.name}.mib (${out.bytes} bytes) at ${new Date().toLocaleTimeString()}.`;
    renderSide();
  } catch (e) {
    alert(e.message);
  }
}
$("#save").onclick = save;
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "s") {
    e.preventDefault();
    save();
  }
});

$("#remove").onclick = async () => {
  if (!form?.was || !confirm(`Delete ${form.was}.json and ${form.was}.mib?`)) return;
  const out = await api("/api/remove", { name: form.was });
  data.folder = out.folder;
  form = null;
  dirty = false;
  $("#saved").textContent = "";
  renderForm();
};

window.addEventListener("beforeunload", (e) => {
  if (dirty) e.preventDefault();
});

// ---------------------------------------------------------------------------

data = await api("/api/data");
for (const m of data.monsters) monsterName.set(m.em, m.name);
for (const i of data.items.items) {
  itemById.set(i.id, i);
  if (!itemByName.has(i.name.toLowerCase())) itemByName.set(i.name.toLowerCase(), i);
}
renderForm();
