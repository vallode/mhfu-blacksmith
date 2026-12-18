/**
 * Shortcuts: moderators make /adhoc-style commands with /shortcut or Save
 * as shortcut; anyone runs them. Discord's API is a stub that records what
 * the bot asks of it, and the Durable Object is a real StatusMessage on a Map.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StatusMessage, type StatusNamespace } from "../src/adhoc-status.js";
import { COMMANDS } from "../src/commands.js";
import {
  CommandType,
  EPHEMERAL,
  InteractionType,
  ResponseType,
  type CommandOption,
  type Interaction,
  type InteractionResponse,
  type MessageData,
  type ModalData,
} from "../src/discord.js";
import {
  badName,
  canModerate,
  MAX_SHORTCUTS,
  SAVE_SHORTCUT,
  shortcutStore,
  type Shortcut,
} from "../src/shortcuts.js";
import { call, context, interaction } from "./helpers.js";

const GUILD = "100";
const MOD = String(1n << 13n);
const ADMIN = String(1n << 3n);
const BUILT_IN = new Set<string>(COMMANDS.map((c) => c.name));

function store(): StatusNamespace {
  const objects = new Map<unknown, StatusMessage>();
  return {
    idFromName: (name) => name,
    get: (id) => {
      let o = objects.get(id);
      if (!o) {
        const values = new Map<string, unknown>();
        o = new StatusMessage({
          storage: {
            get: async <T>(key: string) => values.get(key) as T | undefined,
            put: async (key, value) => void values.set(key, value),
          },
        });
        objects.set(id, o);
      }
      const object = o;
      return { fetch: (url, init) => object.fetch(new Request(url, init)) };
    },
  };
}

interface Api {
  /** The status of command POSTs and DELETEs, and Discord's error code. */
  post?: number;
  del?: number;
  code?: number;
}

function discord(api: Api = {}) {
  const sent: string[] = [];
  const edits: MessageData[] = [];
  const bodies: unknown[] = [];
  let next = 500;
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).replace("https://discord.com/api/v10", "");
    if (path.startsWith("/webhooks/")) {
      edits.push(JSON.parse(String(init?.body)) as MessageData);
      return Response.json({});
    }
    assert.equal(new Headers(init?.headers).get("authorization"), "Bot secret");
    sent.push(`${init?.method} ${path}`);
    if (init?.body) bodies.push(JSON.parse(String(init.body)));
    const status = init?.method === "DELETE" ? (api.del ?? 204) : (api.post ?? 200);
    if (status >= 400) return Response.json({ code: api.code, message: "no" }, { status });
    if (status === 204) return new Response(null, { status });
    return Response.json({ id: String(next++) });
  }) as typeof fetch;
  return { sent, edits, bodies, fetcher };
}

function as(body: Interaction, permissions: string | undefined = MOD, guild = GUILD): Interaction {
  return {
    ...body,
    ...(guild ? { guild_id: guild } : {}),
    member: { user: { id: "42", username: "mod" }, ...(permissions ? { permissions } : {}) },
  };
}

const sub = (name: string, options: CommandOption[] = []): CommandOption[] => [
  { name, type: 1, options },
];

const shortcut = (name: string, options: CommandOption[] = [], permissions?: string) =>
  as(interaction(InteractionType.ApplicationCommand, "shortcut", sub(name, options)), permissions);

function form(
  fields: Partial<Record<"name" | "description" | "title" | "answer", string>>,
  was = "",
  permissions?: string,
): Interaction {
  const row = (custom_id: string) => ({
    type: 1,
    components: [{ type: 4, custom_id, value: fields[custom_id as keyof typeof fields] ?? "" }],
  });
  return as(
    {
      ...interaction(InteractionType.ModalSubmit, ""),
      data: {
        custom_id: `shortcut:${was}`,
        components: ["name", "description", "title", "answer"].map(row),
      },
    },
    permissions,
  );
}

const ADHOC = {
  name: "adhoc",
  description: "How to play online",
  title: "Online",
  answer: "Set the ad hoc server to **adhoc.vallode.com**.",
};

async function run(
  body: Interaction,
  env: { s?: StatusNamespace; token?: string } = {},
  api?: Api,
) {
  const d = discord(api);
  const ctx = context();
  const res = await call(
    body,
    {
      ...(env.token === "" ? {} : { DISCORD_BOT_TOKEN: env.token ?? "secret" }),
      ...(env.s ? { STATUS_MESSAGE: env.s } : {}),
    },
    { fetcher: d.fetcher },
    ctx,
  );
  await ctx.done();
  return { res, ...d };
}

const content = (r: InteractionResponse) =>
  r.type === ResponseType.ChannelMessage ? (r.data.content ?? "") : "";
const modal = (r: InteractionResponse): ModalData => {
  assert.equal(r.type, ResponseType.Modal);
  return (r as { data: ModalData }).data;
};
const filled = (m: ModalData) =>
  Object.fromEntries(
    m.components.flatMap((row) =>
      "components" in row
        ? row.components.map((c) => [c.custom_id, "value" in c ? c.value : undefined])
        : [],
    ),
  );

async function saved(s: StatusNamespace): Promise<Record<string, Shortcut>> {
  return shortcutStore(s, GUILD).load();
}

describe("who can moderate", () => {
  it("needs Manage Messages or Administrator", () => {
    const with_ = (p?: string) => canModerate(as(interaction(2, "x"), p));
    assert.equal(with_(MOD), true);
    assert.equal(with_(ADMIN), true);
    assert.equal(with_(String((1n << 13n) | (1n << 40n))), true);
    assert.equal(with_("1024"), false);
    assert.equal(with_(""), false);
    assert.equal(with_("abc"), false);
  });
});

describe("a shortcut's name", () => {
  it("is lowercase letters, numbers, - and _, up to 32", () => {
    assert.equal(badName("adhoc", BUILT_IN), undefined);
    assert.equal(badName("pact-list_2", BUILT_IN), undefined);
    assert.match(badName("", BUILT_IN)!, /1 to 32/);
    assert.match(badName("two words", BUILT_IN)!, /1 to 32/);
    assert.match(badName("Adhoc", BUILT_IN)!, /1 to 32/);
    assert.match(badName("x".repeat(33), BUILT_IN)!, /1 to 32/);
  });
  it("can't be one of the bot's own commands", () => {
    assert.match(badName("monster", BUILT_IN)!, /bot's own/);
    assert.match(badName("shortcut", BUILT_IN)!, /bot's own/);
  });
});

describe("the commands", () => {
  it("are listed only for moderators, in servers", () => {
    for (const name of ["shortcut", SAVE_SHORTCUT]) {
      const c = COMMANDS.find((x) => x.name === name)! as {
        default_member_permissions?: string;
        contexts?: readonly number[];
      };
      assert.equal(c.default_member_permissions, MOD, name);
      assert.deepEqual(c.contexts, [0], name);
    }
  });
});

describe("/shortcut set", () => {
  it("opens an empty form with the name filled in", async () => {
    const { res } = await run(shortcut("set", [{ name: "name", type: 3, value: "/AdHoc" }]), {
      s: store(),
    });
    const m = modal(res);
    assert.equal(m.custom_id, "shortcut:");
    assert.deepEqual(filled(m), {
      name: "adhoc",
      description: undefined,
      title: undefined,
      answer: undefined,
    });
  });

  it("opens the form filled in for a shortcut that exists, to change it", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { res } = await run(shortcut("set", [{ name: "name", type: 3, value: "adhoc" }]), { s });
    const m = modal(res);
    assert.equal(m.custom_id, "shortcut:adhoc");
    assert.equal(m.title, "Change /adhoc");
    assert.deepEqual(filled(m), ADHOC);
  });

  it("refuses a bad name before the form", async () => {
    const { res } = await run(shortcut("set", [{ name: "name", type: 3, value: "monster" }]), {
      s: store(),
    });
    assert.match(content(res), /bot's own/);
  });
});

describe("who and where", () => {
  it("refuses anyone without Manage Messages", async () => {
    const { res, sent } = await run(shortcut("list", [], "1024"), { s: store() });
    assert.match(content(res), /Only moderators/);
    assert.deepEqual(sent, []);
  });
  it("refuses outside a server", async () => {
    const body = as(
      interaction(InteractionType.ApplicationCommand, "shortcut", sub("list")),
      MOD,
      "",
    );
    const { res } = await run(body, { s: store() });
    assert.match(content(res), /in a server/);
  });
  it("says so when the token or the store isn't set up", async () => {
    assert.match(content((await run(shortcut("list"), { s: store(), token: "" })).res), /set up/);
    assert.match(content((await run(shortcut("list"), {})).res), /set up/);
  });
  it("refuses a form sent by someone who isn't a moderator", async () => {
    const s = store();
    const { res, sent } = await run(form(ADHOC, "", "1024"), { s });
    assert.match(content(res), /Only moderators/);
    assert.deepEqual(sent, []);
    assert.deepEqual(await saved(s), {});
  });
});

describe("saving the form", () => {
  it("registers the guild command and keeps its answer", async () => {
    const s = store();
    const { res, sent, bodies, edits } = await run(form({ ...ADHOC, name: " /AdHoc " }), { s });
    assert.deepEqual(res, {
      type: ResponseType.DeferredChannelMessage,
      data: { flags: EPHEMERAL },
    });
    assert.deepEqual(sent, ["POST /applications/app/guilds/100/commands"]);
    const cmd = bodies[0] as {
      name: string;
      description: string;
      options: { name: string; type: number }[];
    };
    assert.equal(cmd.name, "adhoc");
    assert.equal(cmd.description, ADHOC.description);
    assert.deepEqual(
      cmd.options.map((o) => [o.name, o.type]),
      [["for", 6]],
    );
    const all = await saved(s);
    assert.equal(all.adhoc!.commandId, "500");
    assert.equal(all.adhoc!.answer, ADHOC.answer);
    assert.equal(all.adhoc!.by, "42");
    assert.match(edits[0]!.content!, /^Made \/adhoc/);
    assert.equal(edits[0]!.embeds![0]!.description, ADHOC.answer);
  });

  it("says Changed when the shortcut already exists", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { edits } = await run(form({ ...ADHOC, answer: "new" }, "adhoc"), { s });
    assert.match(edits[0]!.content!, /^Changed \/adhoc/);
    assert.equal((await saved(s)).adhoc!.answer, "new");
  });

  it("renames: the new command in, the old one deleted", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { sent, edits } = await run(form({ ...ADHOC, name: "net" }, "adhoc"), { s });
    assert.deepEqual(sent, [
      "POST /applications/app/guilds/100/commands",
      "DELETE /applications/app/guilds/100/commands/500",
    ]);
    assert.deepEqual(Object.keys(await saved(s)), ["net"]);
    assert.match(edits[0]!.content!, /^Renamed \/adhoc to \/net/);
  });

  it("keeps the old name if Discord won't delete it", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    await run(form({ ...ADHOC, name: "net" }, "adhoc"), { s }, { del: 500 });
    assert.deepEqual(Object.keys(await saved(s)).sort(), ["adhoc", "net"]);
  });

  it("refuses a bad name or a missing answer, saving nothing", async () => {
    const s = store();
    assert.match(
      content((await run(form({ ...ADHOC, name: "what?" }), { s })).res),
      /Nothing was saved/,
    );
    assert.match(
      content((await run(form({ ...ADHOC, answer: "  " }), { s })).res),
      /needs a description and an answer/,
    );
    assert.match(
      content((await run(form({ ...ADHOC, description: "" }), { s })).res),
      /needs a description and an answer/,
    );
    assert.deepEqual(await saved(s), {});
  });

  it("says why Discord refused, and keeps nothing", async () => {
    const s = store();
    const full = await run(form(ADHOC), { s }, { post: 400, code: 30032 });
    assert.match(full.edits[0]!.content!, /as many commands as Discord allows/);
    const noScope = await run(form(ADHOC), { s }, { post: 403, code: 50001 });
    assert.match(noScope.edits[0]!.content!, /applications\.commands/);
    const other = await run(form(ADHOC), { s }, { post: 500 });
    assert.match(other.edits[0]!.content!, /Discord answered 500: no/);
    assert.deepEqual(await saved(s), {});
  });

  it(`stops at ${MAX_SHORTCUTS} shortcuts, but still changes or renames one`, async () => {
    const s = store();
    const all: Record<string, Shortcut> = {};
    for (let i = 0; i < MAX_SHORTCUTS; i++)
      all[`s${i}`] = { ...ADHOC, name: `s${i}`, commandId: String(i), by: "", at: 0 };
    await shortcutStore(s, GUILD).save(all);
    const added = await run(form(ADHOC), { s });
    assert.match(added.edits[0]!.content!, /already 50 shortcuts/);
    assert.deepEqual(added.sent, []);
    const changed = await run(form({ ...ADHOC, name: "s1" }, "s1"), { s });
    assert.match(changed.edits[0]!.content!, /^Changed \/s1/);
    const renamed = await run(form({ ...ADHOC, name: "fresh" }, "s2"), { s });
    assert.match(renamed.edits[0]!.content!, /^Renamed \/s2 to \/fresh/);
  });
});

describe("Save as shortcut", () => {
  const onMessage = (msg: { content?: string; embeds?: { description?: string }[] }) =>
    as({
      ...interaction(InteractionType.ApplicationCommand, SAVE_SHORTCUT),
      data: {
        name: SAVE_SHORTCUT,
        type: CommandType.Message,
        target_id: "9",
        resolved: { messages: { "9": { id: "9", ...msg } } },
      },
    });

  it("opens the form with the message's text and embeds as the answer", async () => {
    const { res } = await run(
      onMessage({ content: "Use adhoc.vallode.com", embeds: [{ description: "More" }] }),
      { s: store() },
    );
    const m = modal(res);
    assert.equal(m.custom_id, "shortcut:");
    assert.equal(filled(m).answer, "Use adhoc.vallode.com\n\nMore");
    assert.equal(filled(m).name, undefined);
  });

  it("cuts a long message to what the form holds", async () => {
    const { res } = await run(onMessage({ content: "x".repeat(5000) }), { s: store() });
    assert.equal(String(filled(modal(res)).answer).length, 4000);
  });

  it("says so for a message with no text", async () => {
    const { res } = await run(onMessage({ content: "" }), { s: store() });
    assert.match(content(res), /no text/);
  });
});

describe("/shortcut remove and list", () => {
  it("removes the command and the answer", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { sent, edits } = await run(
      shortcut("remove", [{ name: "name", type: 3, value: "adhoc" }]),
      { s },
    );
    assert.deepEqual(sent, ["DELETE /applications/app/guilds/100/commands/500"]);
    assert.equal(edits[0]!.content, "Removed /adhoc.");
    assert.deepEqual(await saved(s), {});
  });

  it("removes one Discord has already lost", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    await run(shortcut("remove", [{ name: "name", type: 3, value: "adhoc" }]), { s }, { del: 404 });
    assert.deepEqual(await saved(s), {});
  });

  it("keeps it if Discord refuses", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { edits } = await run(
      shortcut("remove", [{ name: "name", type: 3, value: "adhoc" }]),
      { s },
      { del: 500 },
    );
    assert.match(edits[0]!.content!, /Couldn't remove/);
    assert.ok((await saved(s)).adhoc);
  });

  it("says there's none by that name", async () => {
    const { edits, sent } = await run(
      shortcut("remove", [{ name: "name", type: 3, value: "nope" }]),
      { s: store() },
    );
    assert.match(edits[0]!.content!, /no shortcut called \/nope/);
    assert.deepEqual(sent, []);
  });

  it("lists them by name, only to the moderator", async () => {
    const s = store();
    assert.match(content((await run(shortcut("list"), { s })).res), /No shortcuts yet/);
    await run(form({ ...ADHOC, name: "pacts", description: "What pacts are" }), { s });
    await run(form(ADHOC), { s });
    const { res } = await run(shortcut("list"), { s });
    assert.equal(res.type === ResponseType.ChannelMessage && res.data.flags, EPHEMERAL);
    const lines = content(res).split("\n");
    assert.match(lines[0]!, /^\*\*\/adhoc\*\*: How to play online \(<@42>, <t:\d+:R>\)$/);
    assert.match(lines[1]!, /^\*\*\/pacts\*\*/);
  });
});

describe("autocomplete", () => {
  const typing = (value: string, permissions = MOD) =>
    as(
      interaction(
        InteractionType.Autocomplete,
        "shortcut",
        sub("remove", [{ name: "name", type: 3, value, focused: true }]),
      ),
      permissions,
    );

  it("lists the shortcuts matching what's typed", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    await run(form({ ...ADHOC, name: "pacts" }), { s });
    const { res } = await run(typing("/PA"), { s });
    assert.deepEqual(res, {
      type: ResponseType.AutocompleteResult,
      data: { choices: [{ name: "/pacts", value: "pacts" }] },
    });
  });

  it("lists nothing for anyone else", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { res } = await run(typing("", "1024"), { s });
    assert.deepEqual(res, { type: ResponseType.AutocompleteResult, data: { choices: [] } });
  });
});

describe("running a shortcut", () => {
  const ask = (name: string, options: CommandOption[] = []) =>
    as(interaction(InteractionType.ApplicationCommand, name, options), undefined);

  it("answers anyone in the channel with the saved embed", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { res } = await run(ask("adhoc"), { s });
    assert.deepEqual(res, {
      type: ResponseType.ChannelMessage,
      data: {
        embeds: [
          {
            description: ADHOC.answer,
            color: (res as { data: MessageData }).data.embeds![0]!.color,
            title: "Online",
          },
        ],
        allowed_mentions: { parse: [] },
      },
    });
  });

  it("leaves the title off when there's none", async () => {
    const s = store();
    await run(form({ ...ADHOC, title: "" }), { s });
    const { res } = await run(ask("adhoc"), { s });
    assert.equal((res as { data: MessageData }).data.embeds![0]!.title, undefined);
  });

  it("mentions only the member it's for", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    const { res } = await run(ask("adhoc", [{ name: "for", type: 6, value: "77" }]), { s });
    const data = (res as { data: MessageData }).data;
    assert.equal(data.content, "<@77>");
    assert.deepEqual(data.allowed_mentions, { parse: [], users: ["77"] });
  });

  it("doesn't know a name no one saved, nor one in another server", async () => {
    const s = store();
    await run(form(ADHOC), { s });
    assert.match(content((await run(ask("pacts"), { s })).res), /don't know that one/);
    const elsewhere = { ...ask("adhoc"), guild_id: "200" };
    assert.match(content((await run(elsewhere, { s })).res), /don't know that one/);
  });
});
