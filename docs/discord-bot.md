# The Discord bot: design and model choice

The bot (`apps/discord-bot`) answers questions in chat from the Blacksmith's
data, and turns plain-English set requests into set builder searches. This
is why it's built the way it is.

## Recommendation

- **Model: DeepSeek V4.1 Flash, through OpenCode.** One chat completion per
  `/sets` request, on OpenCode's pay-as-you-go API, in JSON mode, with the
  JSON schema in the prompt. The schema's enums list every skill activation,
  armor word and large monster from `data/`, and the bot checks every name
  in the answer again, so a search never names gear that doesn't exist. In the eval it got the most requests fully right, at
  about a twentieth of Opus's cost (see _How the models compare_).
  `NL_MODEL` can name a `claude-*` model instead, which runs with
  structured outputs.
- **Not Jev, for this.** Jev is good at a single choice or a yes/no question.
  A set request is a list of skills, armor to leave out, a slot count and a
  rank, and Jev can't return a list.
- **Architecture: a Worker on Discord's HTTP interactions endpoint.** There's
  no gateway process. Every request is checked against the application's
  Ed25519 public key. Lookups are answered at once from a bundled index;
  `/sets` defers and edits its reply in once the model answers.
- **The search runs on the site.** The bot replies with a set builder link
  that fills in the search and runs it in the visitor's browser.

## What Jev is

[Jev](https://developers.cloudflare.com/ai/models/typesafe/jev/) is TypeSafe
AI's "decision model", released in September 2026. It takes a state (text or
JSON) and typed questions, and returns probabilities instead of text.

| Question type | Returns                                      |
| ------------- | -------------------------------------------- |
| `noul`        | A yes/no probability                         |
| `choice`      | One of the options you list, with confidence |
| `score`       | A point on a scale you describe              |

- **Hosting:** Workers AI hosts it as `typesafe/jev` (1.13) and
  `typesafe/jev-1.14.0`, called with `env.AI.run(…)` from a Worker binding,
  with no API key to keep.
- **Price:** $0.042 per million input tokens, with output free.
- **Context:** 32,000 tokens.

Sources: [Cloudflare's model page](https://developers.cloudflare.com/ai/models/typesafe/jev/),
[Simon Willison's notes](https://simonwillison.net/2026/Sep/21/jev/), and a
[September 2026 paper](https://arxiv.org/pdf/2610.06625) that found its
speed and cost claims not yet independently checked.

### For this task

A request like "G rank gunner set with Evasion +2 and Auto-Reload for Rajang,
no Fatalis gear" needs:

- the rank, hunter type and monster: one `choice` each, which Jev fits well;
- the skills: any number of 148 activations. Jev has no multi-select, so
  this takes a `noul` question per skill ("Does the player want Evade +2?").
  Each is judged on its own, with a threshold to pick;
- the armor to leave out or lock: another `noul` per armor word (241 of them),
  per slot for locks;
- the weapon slots: a number. Willison reports it is "not great with numbers".

That is about 400 questions per request. They fit the context window and cost
about $0.0004, but nothing published says how well Jev holds up over that
many independent judgements on game vocabulary. A local name matcher could
cut the questions down to a handful of candidates. That matcher, though, is
the part that has to know "Evasion +2" means Evade +2.

Jev would fit a single-choice job well, such as routing a free-text question
to the right command.

## The translation

**MHFU vocabulary.** The prompt gives the model the names it must answer in:

- each skill tree with its activations, and the data's other spellings
  ("Defence");
- the community's monster nicknames (`src/nicknames.ts`);
- the JSON schema, whose enums are the skills, armor words and monsters.

The models already know Monster Hunter's community terms and Japanese names.
The point is to map the player's words onto the data's names:

- "Evasion +2" becomes Evade +2 (the EU name);
- "Auto-Reload" becomes Auto Reload;
- "Raja" becomes Rajang;
- "LR/HR/G" become the ranks.

Armor is named by the words in piece names rather than by set, because the
game truncates names (`Wht Fatalis Mail`, `RdGuildGuardTricorne`). "No
Fatalis gear" becomes `never: ["Fatalis"]`, which the set builder expands to
every Fatalis and White Fatalis piece the hunter can wear.

**Hosting.** It's an HTTPS call from the Worker to OpenCode's pay-as-you-go
API, which serves DeepSeek V4.1 Flash with an OpenAI-compatible endpoint
(`src/deepseek.ts`). It costs less there than on DeepSeek's own API. The key
is a Worker secret (`OPENCODE_API_KEY`), paid from the account's credits; an
OpenCode Go key only works from opencode. `NL_API_URL` can point the call at
another host serving the same model, such as DeepSeek's
(`https://api.deepseek.com`, model `deepseek-flash`). A blank, cut-off or
broken answer becomes a short "try again" reply with the set builder's link.

## How the models compare

`apps/discord-bot/eval/` runs 36 requests through each model and grades what
the set builder would get: skills, rank, hunter type, slots, the pieces left
out and locked, and the monster. The requests cover other names for skills,
Japanese, nicknames, armor named differently from its monster (Nargacuga's is
Narga), cut-short names, locks and slots. One run of each, November
2026:

| Model                         | All correct | Cost per request | Median time |
| ----------------------------- | ----------- | ---------------- | ----------- |
| DeepSeek V4.1 Flash           | 97%         | $0.0006          | 3.3 s       |
| `claude-opus-5-5`, low effort | 94%         | $0.012           | 1.6 s       |
| GPT-6 Luna                    | 94%         | $0.0007          | 2.6 s       |
| GLM 5.3 Flash                 | 92%         | $0.0006          | 2.8 s       |
| MiMo v2.6 Flash               | 91%         | $0.0002          | 5.2 s       |
| Qwen 3.8 Flash                | 75%         | $0.0006          | 5.9 s       |
| `claude-haiku-5-5`            | 69%         | $0.0003          | 1.6 s       |
| Keyword matching (no model)   | 17%         | free             | instant     |

The models other than Claude ran through opencode, whose start-up is in
their times. The top four are a case or two apart, within what one run can
tell apart. Haiku was cheap but often added skills nobody asked for.

The bot's own call (`src/deepseek.ts`, through OpenCode's pay-as-you-go
API) got 97% and 94% in two runs, with a median of 2.1 s.

## Costs

OpenCode's pay-as-you-go price for DeepSeek V4.1 Flash is $0.12 per million
input tokens, $0.0024 per million cached and $0.48 per million output. Each
request sends about 5,500 tokens, all but about 110 of them cached after the
first, and gets about 270 back: about $0.00015 a request, or $0.15 for 1,000
(measured in the eval). A request after the cache has expired costs about
$0.0008. The other models' figures above are OpenCode Go's list prices.

Cloudflare costs:

- **Lookups and autocomplete** run in the bot's own Worker with no model.
  Each autocomplete keystroke is one Worker request taking about 2 ms of CPU,
  inside the free plan's 10 ms.
- **The script** is about 240 KB gzipped, against a 3 MB limit on the free
  plan.
- **The `/sets` rate limit** (four per user a minute, per Cloudflare
  location) caps what one user can spend. The OpenCode account's credits are
  the hard cap: the API is prepaid.
- **The `/color` limit** (three new colors per user an hour) is a Durable
  Object per user, since the rate limiting binding counts over a minute at
  most. A new color is one request to it, which stores the time and sets an
  alarm; a change that fails is a second request, to give it back. The alarm
  deletes what's stored an hour after the last one. Durable Objects that store
  in SQLite, as this does, are on the free plan, with 100,000 requests a day.

## Why the search runs on the site

The set builder's solver (`apps/blacksmith/src/lib/set-search.ts`) is too
heavy for a Worker's CPU limits:

- it is exact, and runs in rounds for up to 20 seconds;
- it is split across several web workers in the browser;
- it needs every armor and decoration bundle.

A Worker on the free plan gets 10 ms of CPU per request. Paid gets 30 s by
default, which would still mean long, uneven waits.

So `/sets` replies with a search link: `/set-builder/?skill=Evade+%2B2&…`
(`apps/blacksmith/src/lib/search-link.ts`). On load, the set builder:

1. fills the form in from the link, keeping the visitor's sex and owned-armor
   settings;
2. expands `never` words to pieces;
3. runs the search;
4. takes the parameters off the address.

The same link format would let the site have a natural-language search box of
its own, using the same translation step.

A later step could run a short, capped search in the Worker and reply with
the best set's share link, which already unfurls into a set card.

## Live roles

Roles for players who link a hunter, given by the cron (`src/liveroles.ts`;
setup and role IDs in the bot's README): Linked Hunter for every linked
account, First Hunters for those who linked before a date, and, for those
who turn them on with `/liveroles`, Online, In Pokke Village and In the
Gathering Hall while they play.

- **Reconciled, not sent as events.** The server holds no bot token, so it
  can't give a role when a link is made. Instead the cron asks it every
  minute who should have which role and compares that with what it gave
  last time: a missed minute, a failed request or a permission fixed later
  all catch up on their own, and nothing goes to Discord while nothing
  changes.
- **The opt-in lives on the server**, beside the links, not in the bot.
  Where someone is never leaves the server unless they turned it on, as
  `docs/account-linking.md`'s Privacy section asks; the bot couldn't keep
  that promise if it had to be told everyone's place to filter it.
- **No role per hall.** 24 "In Hall 03" roles would crowd the server's role
  list and member sidebar, and every move between halls would be two more
  role changes. The status message already counts each hall; one "In the
  Gathering Hall" role says enough. `/online` returns the hall numbers, so
  per-hall roles, or names per hall in the status message, can come later
  with no server change.

## License

The bot bundles randomfu's settings module for `/settings`, so it's
GPL-3.0-or-later like randomfu.
