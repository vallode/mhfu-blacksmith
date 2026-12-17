/**
 * The Worker end to end: signed requests in, interaction responses out.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  defaultSettings,
  encodeSettings,
  OPTIONS,
  PRESETS,
  type Settings,
} from "randomfu/src/settings.js";
import { createBot, setsMessage } from "../src/bot.js";
import {
  clip,
  InteractionType,
  LIMITS,
  ResponseType,
  type InteractionResponse,
  type MessageData,
} from "../src/discord.js";
import { lookupReply } from "../src/lookup.js";
import { resolveSetRequest, type SetRequest } from "../src/set-request.js";
import { call, context, index, interaction, publicKey, signed } from "./helpers.js";

const command = (name: string, option: string, value: string) =>
  interaction(InteractionType.ApplicationCommand, name, [{ name: option, type: 3, value }]);

function messageOf(r: InteractionResponse): MessageData {
  assert.equal(r.type, ResponseType.ChannelMessage);
  return (r as { data: MessageData }).data;
}

describe("requests", () => {
  it("answers Discord's ping", async () => {
    assert.deepEqual(await call(interaction(InteractionType.Ping, "")), {
      type: ResponseType.Pong,
    });
  });

  it("turns away a bad signature", async () => {
    const bot = createBot(index);
    const req = await signed(JSON.stringify(interaction(InteractionType.Ping, "")));
    const forged = new Request(req.url, {
      method: "POST",
      headers: { "x-signature-ed25519": "00".repeat(64), "x-signature-timestamp": "1764000000" },
      body: await req.text(),
    });
    const res = await bot.fetch(forged, { DISCORD_PUBLIC_KEY: publicKey }, context());
    assert.equal(res.status, 401);
  });

  it("turns away a signed request from long ago (a replay)", async () => {
    const bot = createBot(index);
    const old = String(Math.floor(Date.now() / 1000) - 3600);
    const req = await signed(JSON.stringify(interaction(InteractionType.Ping, "")), old);
    const res = await bot.fetch(req, { DISCORD_PUBLIC_KEY: publicKey }, context());
    assert.equal(res.status, 401);
  });

  it("turns away a body that isn't the one signed", async () => {
    const bot = createBot(index);
    const req = await signed(JSON.stringify(interaction(InteractionType.Ping, "")));
    const tampered = new Request(req.url, {
      method: "POST",
      headers: req.headers,
      body: '{"type":2}',
    });
    const res = await bot.fetch(tampered, { DISCORD_PUBLIC_KEY: publicKey }, context());
    assert.equal(res.status, 401);
  });
});

describe("autocomplete", () => {
  const choices = async (name: string, typed: string) => {
    const r = await call(
      interaction(InteractionType.Autocomplete, name, [
        { name: "name", type: 3, value: typed, focused: true },
      ]),
    );
    assert.equal(r.type, ResponseType.AutocompleteResult);
    return (r as { data: { choices: { name: string; value: string }[] } }).data.choices;
  };

  it("finds monsters by name, spelling and nickname", async () => {
    assert.equal((await choices("monster", "raja"))[0]?.name, "Rajang");
    assert.equal((await choices("monster", "kutku"))[0]?.name, "Yian Kut-Ku");
    assert.equal((await choices("monster", "fatty"))[0]?.name, "Fatalis");
    assert.equal((await choices("monster", "One-Ear"))[0]?.name, "Scarred Yian Garuga");
  });

  it("lists large monsters before small ones that match as well", async () => {
    const names = (await choices("monster", "veloci")).map((c) => c.name);
    assert.deepEqual(names.slice(0, 2), ["Velocidrome", "Velociprey"]);
    assert.ok(names.every((n) => !n.includes("(")));
  });

  it("offers at most 25 choices, short enough for Discord", async () => {
    const all = await choices("weapon", "");
    assert.equal(all.length, 25);
    assert.ok(all.every((c) => c.name.length <= 100 && c.value.length <= 100));
  });
});

describe("/monster, /item, /weapon", () => {
  it("puts the monster's card in its embed, with its tabs", async () => {
    const m = messageOf(await call(command("monster", "name", "rath")));
    assert.equal(m.content, undefined);
    const embed = m.embeds?.[0];
    assert.equal(embed?.title, "Rathalos");
    assert.equal(embed?.url, "https://mhfu.vallode.com/monsters/flying-wyvern/rathalos/");
    assert.match(
      embed?.image?.url ?? "",
      /^https:\/\/mhfu\.vallode\.com\/embed\/cards\/monsters\/rathalos\.png\?v=/,
    );
    assert.deepEqual(embed?.author, {
      name: "Flying Wyvern · Large monster",
      icon_url: "https://mhfu.vallode.com/embed/icons/monster-rathalos.png",
    });
    // The card says what the fields used to.
    assert.equal(embed?.fields, undefined);
    const buttons = m.components?.[0]?.components ?? [];
    assert.deepEqual(
      buttons.map((b) => [b.type === 2 && b.label, b.type === 2 && !!b.disabled]),
      [
        ["Hitzones", true],
        ["Drops", false],
        ["Quests", false],
        ["Page", false],
      ],
    );
  });

  it("leads an item's embed with its card, its rarity and price above the title", async () => {
    const m = messageOf(await call(command("item", "name", "Rathalos Scale")));
    const embed = m.embeds?.[0];
    assert.deepEqual(embed?.author, {
      name: "Rarity 4 · Sells for 4,900z",
      icon_url: "https://mhfu.vallode.com/embed/icons/item-23-1.png",
    });
    assert.equal(embed?.color, 0x52f152);
    assert.match(
      embed?.image?.url ?? "",
      /^https:\/\/mhfu\.vallode\.com\/embed\/cards\/items\/rathalos-scale\.png\?v=\d+\.\w+$/,
    );
  });

  it("takes the images from ASSET_URL, the links still from the site", async () => {
    const env = { ASSET_URL: "https://test.example" };
    const embed = messageOf(await call(command("item", "name", "Rathalos Scale"), env)).embeds?.[0];
    assert.match(embed?.image?.url ?? "", /^https:\/\/test\.example\/embed\/cards\/items\//);
    assert.equal(embed?.author?.icon_url, "https://test.example/embed/icons/item-23-1.png");
    assert.match(embed?.url ?? "", /^https:\/\/mhfu\.vallode\.com\//);
  });

  it("takes an autocomplete choice's key", async () => {
    const it = messageOf(await call(command("item", "name", "i:1")));
    assert.equal(it.embeds?.[0]?.url, "https://mhfu.vallode.com/items/book-of-combos-1/");
  });

  it("links weapons under their type, the stripe in their rarity's colour", async () => {
    const w = messageOf(await call(command("weapon", "name", "Demon Halberd")));
    const embed = w.embeds?.[0];
    assert.equal(embed?.url, "https://mhfu.vallode.com/blacksmith/long-sword/demon-halberd/");
    assert.equal(embed?.author?.name, "Rarity 7 · Long Sword");
    assert.equal(embed?.color, 0xff9661);
    assert.match(
      embed?.image?.url ?? "",
      /\/embed\/cards\/weapons\/long-sword\/demon-halberd\.png\?v=/,
    );
    const links = w.components?.[0]?.components.map((b) => b.type === 2 && b.url);
    assert.deepEqual(links, [
      "https://mhfu.vallode.com/blacksmith/long-sword/demon-halberd/",
      "https://mhfu.vallode.com/blacksmith/long-sword/",
    ]);
  });

  it("tells only the asker when nothing matches", async () => {
    const m = messageOf(await call(command("monster", "name", "zzzzqqq")));
    assert.equal(m.flags, 1 << 6);
  });
});

describe("/quest", () => {
  it("lists its goal, monsters with their HP, and its main rewards", async () => {
    const m = messageOf(await call(command("quest", "name", "q:g-rank:3219")));
    const embed = m.embeds?.[0];
    assert.equal(embed?.title, "Diamond Dust");
    assert.equal(embed?.url, "https://mhfu.vallode.com/quests/g-rank/3219/");
    assert.equal(embed?.author?.name, "Guild G★3 · Hunting quest");
    assert.match(embed?.description ?? "", /^\*\*Hunt all of the Large Monsters\*\*\n/);
    const field = (name: string) => embed?.fields?.find((f) => f.name === name)?.value;
    assert.equal(field("Zenny"), "Fee 2,500z · Reward 30,000z · 2,300 GP");
    assert.equal(
      field("Monsters"),
      "[Tigrex](https://mhfu.vallode.com/monsters/flying-wyvern/tigrex/) · 4,000 HP\n" +
        "[Rajang](https://mhfu.vallode.com/monsters/pelagus/rajang/) · 3,600 HP",
    );
    assert.match(field("Main rewards") ?? "", /^Hvy Rajang Fang 16%\n/);
    assert.match(
      field("Main rewards") ?? "",
      /\[…and \d+ more\]\(https:\/\/mhfu\.vallode\.com\/quests\/g-rank\/3219\/\)$/,
    );
    const links = m.components?.[0]?.components.map((b) => b.type === 2 && [b.label, b.url]);
    assert.deepEqual(links, [
      ["Page", "https://mhfu.vallode.com/quests/g-rank/3219/"],
      ["Guild G Rank quests", "https://mhfu.vallode.com/quests/g-rank/"],
    ]);
  });

  it("finds quests by title first, then by the monsters in them", async () => {
    const r = await call(
      interaction(InteractionType.Autocomplete, "quest", [
        { name: "name", type: 3, value: "rajang", focused: true },
      ]),
    );
    const names = (r as { data: { choices: { name: string }[] } }).data.choices.map((c) => c.name);
    assert.ok(
      names.slice(0, 5).every((n) => /Rajang/.test(n)),
      names.join(", "),
    );
    assert.ok(names.includes("Diamond Dust (Guild G★3)"));
    // Two Training School quests share a title and star level: their maps tell them apart.
    assert.ok(names.includes("Rajang Training (Training School ★5, Old Volcano)"));
  });

  it("says which quest unlocks it", async () => {
    const q = index.quests.find((e) => e.requires?.path)!;
    const m = messageOf(await call(command("quest", "name", `q:${q.hub}:${q.id}`)));
    const { title, where, path } = q.requires!;
    assert.equal(
      m.embeds?.[0]?.fields?.find((f) => f.name === "Unlocked by")?.value,
      `[${title}](https://mhfu.vallode.com${path}) (${where})`,
    );
  });

  it("gives each spawn of a monster its own HP", async () => {
    const m = messageOf(await call(command("quest", "name", "q:g-rank:3213")));
    const monsters = m.embeds?.[0]?.fields?.find((f) => f.name === "Monsters")?.value;
    assert.match(monsters ?? "", /^\[Rajang\]\([^)]+\) ×2 · [\d,]+ \/ [\d,]+ HP$/);
  });

  it("keeps the game's asterisks out of markdown", async () => {
    const q = index.quests.find((e) => e.title === "The Poison Gas")!;
    const m = messageOf(await call(command("quest", "name", `q:${q.hub}:${q.id}`)));
    assert.match(m.embeds?.[0]?.description ?? "", /\\\*cough\\\* While/);
  });

  it("finds a monster's quests by its nickname", async () => {
    const r = await call(
      interaction(InteractionType.Autocomplete, "quest", [
        { name: "name", type: 3, value: "fatty", focused: true },
      ]),
    );
    const names = (r as { data: { choices: { name: string }[] } }).data.choices.map((c) => c.name);
    assert.ok(names.includes("Legendary Black Dragon (Guild HR ★8)"), names.join(", "));
  });

  it("fits every quest inside Discord's embed limits", () => {
    for (const q of index.quests) {
      const reply = lookupReply(index, "quest", `q:${q.hub}:${q.id}`, "https://mhfu.vallode.com");
      const e = reply!.embeds[0]!;
      const total =
        (e.title?.length ?? 0) +
        (e.description?.length ?? 0) +
        (e.author?.name.length ?? 0) +
        (e.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0);
      assert.ok(total <= LIMITS.embedTotal, q.title);
      assert.ok(
        (e.fields ?? []).every((f) => f.value.length <= LIMITS.fieldValue),
        q.title,
      );
    }
  });
});

describe("a monster's tabs", () => {
  const rathalos = index.monsters.find((m) => m.name === "Rathalos")!;
  const press = (customId: string, by = "42", values?: string[]) => ({
    ...interaction(InteractionType.MessageComponent, ""),
    data: { custom_id: customId, component_type: values ? 3 : 2, ...(values && { values }) },
    member: { user: { id: by, username: "hunter" } },
    message: { id: "9", interaction_metadata: { user: { id: "42", username: "hunter" } } },
  });
  const updated = (r: InteractionResponse): MessageData => {
    assert.equal(r.type, ResponseType.UpdateMessage);
    return (r as { data: MessageData }).data;
  };

  it("opens Drops at High Rank, with a menu of the other ranks", async () => {
    const m = updated(await call(press(`mt:${rathalos.id}:drops`)));
    assert.equal(m.embeds?.[0]?.title, "Rathalos · High Rank drops");
    assert.match(
      m.embeds?.[0]?.image?.url ?? "",
      /\/embed\/cards\/drops\/rathalos\/high-rank\.png\?v=/,
    );
    const menu = m.components?.[1]?.components[0];
    assert.equal(menu?.type, 3);
    assert.deepEqual(
      menu?.type === 3 && menu.options.map((o) => [o.value, !!o.default]),
      rathalos.dropRanks.map((r) => [r.rank, r.rank === "high-rank"]),
    );
  });

  it("shows the rank the menu picks", async () => {
    const m = updated(await call(press(`mr:${rathalos.id}`, "42", ["g-rank"])));
    assert.equal(m.embeds?.[0]?.title, "Rathalos · G Rank drops");
    assert.match(m.embeds?.[0]?.image?.url ?? "", /\/drops\/rathalos\/g-rank\.png/);
  });

  it("lists the quests it's hunted in, by board, linked", async () => {
    const m = updated(await call(press(`mt:${rathalos.id}:quests`)));
    const fields = m.embeds?.[0]?.fields ?? [];
    assert.equal(fields[0]?.name, "Village");
    assert.match(
      fields[0]?.value ?? "",
      /^★\d \[[^\]]+\]\(https:\/\/mhfu\.vallode\.com\/quests\/village\/\d+\/\)/,
    );
    assert.ok(fields.every((f) => f.value.length <= 1024));
  });

  it("goes back to the card", async () => {
    const m = updated(await call(press(`mt:${rathalos.id}:card`)));
    assert.match(m.embeds?.[0]?.image?.url ?? "", /\/embed\/cards\/monsters\/rathalos\.png/);
  });

  it("gives anyone but the asker a copy of their own", async () => {
    const m = messageOf(await call(press(`mt:${rathalos.id}:drops`, "7")));
    assert.equal(m.flags, 1 << 6);
    assert.equal(m.embeds?.[0]?.title, "Rathalos · High Rank drops");
  });

  it("answers a button it doesn't know", async () => {
    const m = messageOf(await call(press("zz:1")));
    assert.equal(m.flags, 1 << 6);
  });
});

describe("/link", () => {
  it("routes /link to the linking code", async () => {
    const m = messageOf(await call(interaction(InteractionType.ApplicationCommand, "link")));
    assert.equal(m.content, "Linking isn't set up yet.");
    assert.equal(m.flags, 1 << 6);
  });
});

describe("/settings", () => {
  it("fits Discord's embed size with every option changed", async () => {
    const settings = defaultSettings("hunt42") as unknown as Record<string, unknown>;
    for (const o of OPTIONS) {
      const t = o.type;
      settings[o.key] =
        t.kind === "boolean"
          ? !o.default
          : t.kind === "number"
            ? t.max
            : (t.choices.find((c) => c.value !== o.default)?.value ?? o.default);
    }
    const m = messageOf(
      await call(command("settings", "string", encodeSettings(settings as unknown as Settings))),
    );
    const e = m.embeds?.[0];
    const total =
      (e?.title?.length ?? 0) +
      (e?.description?.length ?? 0) +
      (e?.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0);
    assert.ok(total <= 6000, `embed is ${total} characters`);
    assert.ok((e?.fields?.length ?? 0) <= 25);
  });

  it("lists the seed, the preset and what it changes", async () => {
    const preset = PRESETS[0]!;
    const settings = { ...defaultSettings("hunt42"), ...preset.changes } as Settings;
    const m = messageOf(await call(command("settings", "string", encodeSettings(settings))));
    const fields = m.embeds?.[0]?.fields ?? [];
    assert.equal(fields.find((f) => f.name === "Seed")?.value, "`hunt42`");
    assert.equal(fields.find((f) => f.name === "Preset")?.value, preset.name);
    assert.ok(fields.length > 2);
  });

  it("says what's wrong with a damaged string, to the asker only", async () => {
    const m = messageOf(await call(command("settings", "string", "RF!!!")));
    assert.equal(m.flags, 1 << 6);
    assert.match(m.content ?? "", /damaged/);
  });
});

describe("/sets", () => {
  async function sets(request: string, env = {}) {
    const edits: MessageData[] = [];
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      edits.push(JSON.parse(String(init?.body)) as MessageData);
      return new Response("{}");
    }) as typeof fetch;
    const ctx = context();
    const r = await call(command("sets", "request", request), env, { fetcher }, ctx);
    await ctx.done();
    return { r, edits };
  }

  it("defers, then edits in a set builder link", async () => {
    const { r, edits } = await sets(
      "G rank gunner set with Evade +2 and Auto Reload for Raja, no Fatalis gear",
    );
    assert.equal(r.type, ResponseType.DeferredChannelMessage);
    const embed = edits[0]?.embeds?.[0];
    const url = new URL(embed?.url ?? "");
    assert.equal(url.pathname, "/set-builder/");
    assert.deepEqual(url.searchParams.getAll("skill"), ["Evade +2", "Auto-Reload"]);
    assert.equal(url.searchParams.get("type"), "gunner");
    assert.equal(url.searchParams.get("rank"), "g-rank");
    assert.deepEqual(url.searchParams.getAll("never"), ["Fatalis"]);
    assert.match(embed?.description ?? "", /\*\*For:\*\* \[Rajang\]/);
  });

  it("keeps a long request's reply inside Discord's limits", async () => {
    const { edits } = await sets("nothing to match here ".repeat(200));
    assert.ok((edits[0]?.content ?? "").length <= 2000);
  });

  it("replaces the thinking message when Discord refuses the reply", async () => {
    const edits: MessageData[] = [];
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      edits.push(JSON.parse(String(init?.body)) as MessageData);
      return new Response("{}", { status: edits.length === 1 ? 400 : 200 });
    }) as typeof fetch;
    const ctx = context();
    await call(command("sets", "request", "Evade +2"), {}, { fetcher }, ctx);
    await ctx.done();
    assert.equal(edits.length, 2);
    assert.match(edits[1]?.content ?? "", /couldn't send that answer/);
  });

  it("asks for a skill when it finds none", async () => {
    const { edits } = await sets("something nice for Rajang");
    assert.match(edits[0]?.content ?? "", /couldn't find a skill/);
  });

  it("echoes a request as code, and mentions no one", async () => {
    const { edits } = await sets("[free zenny](https://example.com) `@everyone`\n# hi");
    assert.ok(
      edits[0]?.content?.includes("in `[free zenny](https://example.com) '@everyone' # hi`"),
      edits[0]?.content,
    );
    assert.deepEqual(edits[0]?.allowed_mentions, { parse: [] });
  });

  it("shows unmatched words as code, with skills or without, and skips blanks", () => {
    const reply = (skills: string[], unmatched: string[]) => {
      const answer = { skills, unmatched } as unknown as SetRequest;
      const m = setsMessage("a set", resolveSetRequest(index, answer), "https://example.com");
      return m.content ?? m.embeds?.[0]?.description ?? "";
    };
    const words = ["[free zenny](https://example.com) `x`"];
    const code = "`[free zenny](https://example.com) 'x'`";
    assert.ok(reply([], words).includes(`(couldn't match: ${code})`));
    assert.ok(reply(["Evade +2"], words).includes(`**Couldn't match:** ${code}`));
    assert.doesNotMatch(reply([], ["", " "]), /couldn't match/);
    assert.doesNotMatch(reply(["Evade +2"], [""]), /Couldn't match/);
  });

  it("clips an emoji at the cut whole", () => {
    assert.equal(clip("ab😀cd", 4), "ab…");
  });

  it("mentions no one in an error reply", async () => {
    const edits: MessageData[] = [];
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      edits.push(JSON.parse(String(init?.body)) as MessageData);
      return new Response("{}", { status: edits.length === 1 ? 400 : 200 });
    }) as typeof fetch;
    const ctx = context();
    await call(command("sets", "request", "Evade +2"), {}, { fetcher }, ctx);
    await ctx.done();
    for (const e of edits) assert.deepEqual(e.allowed_mentions, { parse: [] });
  });

  it("holds back a user over the limit", async () => {
    const { r, edits } = await sets("Evade +2", {
      SET_LIMITER: { limit: async () => ({ success: false }) },
    });
    assert.equal(messageOf(r).flags, 1 << 6);
    assert.equal(edits.length, 0);
  });
});
