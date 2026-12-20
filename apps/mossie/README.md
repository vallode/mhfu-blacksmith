# Mossie

Mossie, the Discord bot, answers from the MHFU Blacksmith's data. It's a
Cloudflare Worker set as the application's **Interactions Endpoint URL**:
Discord POSTs each slash command and autocomplete keystroke to it and takes
the response as the reply, so there's no gateway process to keep running.

| Command               | Reply                                                                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/monster name:`      | The monster page's card, with Hitzones, Drops and Quests buttons and the page link                                                                                            |
| `/item name:`         | The item's card: the best monster drops and quest rewards with their chances                                                                                                  |
| `/weapon name:`       | The weapon's card: stats, sharpness, upgrades and materials; links to its page and tree                                                                                       |
| `/quest name:`        | The quest's goal, map, time, zenny, monsters with their HP there, main rewards, unlock                                                                                        |
| `/settings string:`   | A RandomFU settings string's seed, preset and every option it changes                                                                                                         |
| `/sets request:`      | A plain-English request as a set builder search: a link that opens with it filled in                                                                                          |
| `/playtest`           | Gives you the playtest queue role, or takes it back                                                                                                                           |
| `/color color:`       | Gives your name a color, in place of the one it has, or takes it back                                                                                                         |
| `/online`             | How many hunters are on Whetstone's online server, in the village and each hall                                                                                               |
| `/ping`               | Your linked hunter's round trip to Whetstone's online server while it's online, as the server measures it on your PPSSPP's connection (only to you)                           |
| `/liveroles show:`    | Turns your Online: In-game role on or off; with no choice, says whether it's on                                                                                               |
| `/mark [show:]`       | Your hunter marks, the icons your linked hunters show in the Online Gathering Hall; `show` picks which one, or none (only to you)                                             |
| `/leaderboard stat:`  | Linked hunters' top 10 by time online, in halls, hunts and more, over 7 days, 30 days or all time ([docs](../../docs/leaderboards.md))                                        |
| `/stats [user:]`      | Your linked hunters' numbers (only to you), with a button to hide your name on leaderboards; someone else's unless they hid theirs                                            |
| `/bug`                | Opens a bug report form (Whetstone, randomfu, website or bot; sets the forum tag) and posts it to the bug channel and/or GitHub Issues                                        |
| `/shortcut`           | Moderators: make (`set`), remove or `list` the server's shortcut commands, like `/adhoc` and `/pacts`; see [Shortcuts](#shortcuts)                                            |
| Save as shortcut      | Moderators, on any message (right-click › Apps): opens `/shortcut set`'s form with that message's text as the answer                                                          |
| `/close as:`          | Moderators, in a bug report or suggestion thread: tags it resolved or rejected, locks it, and closes its GitHub issue; posts nothing; see [Closing threads](#closing-threads) |
| Look up in Blacksmith | On any message (right-click › Apps): the monsters, items, weapons and quests it names                                                                                         |

Each reply is an embed with the site's card as its image, the game icon in
its author line and the bar in the rarity's colour. A monster's buttons swap
the card for its drops (one card per rank, picked from a menu, High Rank
first) or its quests by board. Buttons edit the reply for whoever asked and
send anyone else a copy only they see.

**Look up in Blacksmith** answers someone's question without retyping it.
It finds up to five names in the message, loosely spelled ("where do i farm
rath plates?? still running bone g" finds Rathian Plate and Bone G):
nicknames, plurals, words typed short and names run together count, the
longer of two overlapping names wins, and everyday words that are also items
("map", "stone") count only when nothing else is named. Quest titles are
everyday words ("Absolute Power"), so they take every word in full, and
don't use up the words they share with a monster: "slay the great kut-ku"
finds the quest and Yian Kut-Ku (past five names, such monsters go first).
A short title naming no monster ("Monster Hunter", "Two Queens") counts
only in a message that says "quest", or that is nothing but the title. A
title on several boards is one row, its first board's quest, which says
where another board's quest asks for something else. Only you see the
answer: a row for each, linked to its page, with an item's best source, a
weapon's type, attack and rarity, a monster's type and weakness, or a
quest's board, goal and other boards. Its buttons post that
entry's usual `/monster`, `/item`, `/weapon` or `/quest` reply in the channel, under a
link to the message it answers, or all of them in one. Discord sends the
message's text with the command, so the bot needs no message content intent.
It's `src/message-lookup.ts`.

**/playtest** and **/color** change the roles of whoever runs them, and only
they see the answer. Running the same one again takes the role off, and a new
color replaces the old one. Each user gets three `/color` changes an hour;
taking a color off doesn't count, nor does a change that fails. The role IDs
are in `src/roles.ts` and belong to one server: in any other, the commands
give nothing. Keep those roles free of moderator permissions, since anyone can
take them; the bot won't give one that has any.

`name` autocompletes: by name, the data's other spellings and the community's
nicknames (`src/nicknames.ts`: "Raja", "Kush", "Fatty"). Large monsters come
before small ones that match as well. `/quest` also matches the
large monsters in a quest, after the quests whose titles match: "rajang"
lists the quests named for it, then the rest it's in, by board and stars.

## Shortcuts

For the questions that come up again and again, moderators make commands of
their own, with no deploy: `/adhoc`, `/pacts`, `/install`. There are two
ways in, both opening the same form (name, the line Discord shows under the
command, an optional title, and the answer, in Discord markdown):

- **Right-click a good answer › Apps › Save as shortcut.** Its text is in
  the form already; give it a name and save. This is the copy and paste.
- **`/shortcut set name:adhoc`**, and paste the answer in. A name that's
  already a shortcut opens with its answer filled in, to change it; changing
  the name renames the command.

`/shortcut remove name:` takes one away and `/shortcut list` shows them all
with who saved each last. Saving registers `/<name>` as a command of the
server's own, so it's in everyone's command list at once. Anyone can run it,
and its `for:` option mentions the member who asked. The answer is an embed
in the channel.

Only members who can Manage Messages see `/shortcut` and Save as shortcut
(server admins can change that under Server Settings › Integrations), and
the bot checks the permission again itself. A shortcut can't take a name
the bot's own commands have, and a server keeps at most 50. The answers are
kept in the `STATUS_MESSAGE` Durable Object, one per server, so it needs
that binding and `DISCORD_BOT_TOKEN`. It's `src/shortcuts.ts`.

`pnpm register` with `DISCORD_GUILD_ID` keeps a server's shortcuts when it
replaces the bot's commands there.

## Closing threads

`/close as:resolved` or `as:rejected`, run in a bug report or suggestion
thread, closes it in one go. It posts nothing: say what you want to in the
thread yourself, before or after.

1. In a forum, the forum's tag for it, found by name (Resolved, Fixed, Done,
   Implemented, Added; or Rejected, Won't fix, Declined, Not planned, Not a
   bug), in place of the thread's status tags (those and Open, In progress,
   Planned, Pending, Needs info…). Other tags stay. A forum with no such tag
   just gets none, and the moderator is told.
2. The thread locked and archived, so only moderators can reopen it.
3. For a `/bug` report that opened a GitHub issue, that issue closed as
   completed or not planned (needs `GITHUB_TOKEN`).

Only members who can Manage Threads see it, and the bot checks again. The
bot needs Manage Threads in those forums; what it did, or couldn't, is told
only to the moderator. It's `src/close-thread.ts`.

## The server status

`/online` and a status message read the ad hoc server's counts from
`ADHOC_STATUS_URL` ([`apps/adhoc-server`](../adhoc-server/README.md)). For the
message, which a cron edits every minute, make a channel, let the bot View
Channel, Send Messages and Embed Links there, give the Worker the bot token
(step 5 below) and the channel's ID:

```sh
pnpx wrangler@4.152.0 secret put STATUS_CHANNEL_ID
```

The bot posts the message on the next minute, and posts a new one if it's
deleted. It's `src/adhoc-status.ts`.

## How it works

- `scripts/index-data.ts` builds the search index from `data/` with
  game-data's `readData`, and the site's own slug functions, so every link is
  a page's address. It's generated (`pnpm index`) and bundled into the
  Worker; the whole script is about 375 KB gzipped.
- The cards are the site's. Monster cards are drawn at build time
  (`generate-embeds`); weapon, item and drops cards are drawn on request by
  the site's Worker from data the build writes (`src/lib/detail-card.ts` in
  `apps/blacksmith`) and cached. The index stores each card's path with a
  version taken from what it shows, so Discord fetches it again only when it
  changes.
- `src/bot.ts` checks each request's Ed25519 signature against the
  application's public key, then answers it. `/settings` decodes with
  randomfu's own settings module.
- `/sets` defers its reply and translates the request with a model: by
  default DeepSeek V4.1 Flash through OpenCode's API (`src/deepseek.ts`), or Claude (`src/claude.ts`)
  when `NL_MODEL` names one. The prompt lists the skills, armor words and
  monsters from `data/` (`src/set-request.ts`), and the bot checks every name
  in the answer again, so a search never names gear that doesn't exist. It
  replies with a search link (`apps/blacksmith/src/lib/search-link.ts`). The
  set builder reads it, fills in the search and runs it in the visitor's
  browser, as it always does. Without the model's key, `/sets` matches names
  as written (`keywordTranslator`). `eval/` compares the models on 36
  requests.
- Each Discord user gets four `/sets` a minute (`SET_LIMITER` in
  `wrangler.jsonc`). Their `/color` changes are counted in a Durable Object per
  user (`src/color-limit.ts`), since that limiter's longest period is a minute.

See [docs/mossie.md](../../docs/mossie.md) for why it's built this
way, the model choice and what it costs.

## Linking hunters

`/link`, the status message's **Link my hunter** button and `/unlink` link a
Whetstone player's hunter to their Discord account (`src/link.ts`; the plan
is the repository's `docs/account-linking.md`). `/link` asks the ad hoc
server's API (`ADHOC_API_URL`) for six d-pad directions and shows them only
to the caller, as arrows; the player presses them in the game's
**Link to Discord** row, and the server edits the reply to say it's linked.
`/unlink` lists the caller's hunters in a menu. Calls are signed with a
secret the server shares (its `LINK_SECRET`); without it these say linking
isn't set up and the button isn't shown:

```sh
pnpx wrangler@4.152.0 secret put ADHOC_API_SECRET
```

`LINK_LIMITER` allows each user 5 of these a minute.

## Live roles

The cron gives linked players roles (`src/live-roles.ts`), both optional:

| Variable         | Role            | Who has it                                                                    |
| ---------------- | --------------- | ----------------------------------------------------------------------------- |
| `LINKED_ROLE_ID` | Linked Hunter   | Every account with a linked hunter                                            |
| `ONLINE_ROLE_ID` | Online: In-game | While a linked hunter is online, unless the account ran `/liveroles show:off` |

Every minute the cron asks the ad hoc server, through its signed API, which
accounts are linked (`POST /linked`) and which of those that turned live
roles on are online (`POST /online`), and changes only what
differs from what it gave last time, which it keeps in the `STATUS_MESSAGE`
Durable Object. At most 20 changes go out a run, and a run stops after 40 s
so the next minute's never overlaps it; the rest wait for the next minute.
A change Discord refuses isn't remembered as made, so it's tried again the
next minute: the roles catch up on their own once a permission or the role
order is fixed. A missing permission, a role above the bot's, a bad token or
a rate limit ends the run there and logs why. Someone who links before
joining the Discord server isn't given a role then; it's tried again an hour
later, and every hour until they've joined. When the server doesn't answer
for 10 minutes, Online: In-game comes off. Whether an account turned live
roles off is kept on the server, so it never tells the bot about that
account; unlinking the account's last hunter forgets it, and a relink keeps
it.

The cron doesn't watch the roles for changes made by hand: a moderator who
takes one off isn't overruled until the player's state changes, and a player
who leaves the server and comes back gets their roles back at their next
change.

To set them up:

1. In Server Settings > Roles, make the roles you want (neither needs any
   permission; give them a colour, or tick "Display role members separately"
   for Online: In-game, to taste). Copy each one's ID (Developer Mode on, right-click >
   Copy Role ID).
2. Move the bot's own role above all of them, and make sure it has Manage
   Roles (the same as for `/playtest` and `/color`).
3. Set the IDs in `wrangler.jsonc`'s `vars`, beside `LIVE_ROLES_GUILD_ID`
   (the server's ID), or leave out a role you don't want. The bot token
   (`DISCORD_BOT_TOKEN`) and `ADHOC_API_SECRET` must be set.
4. Deploy, and register the commands again for `/liveroles`.

## Setting it up

1. In the [Discord Developer Portal](https://discord.com/developers/applications),
   make an application with a bot. Note its application ID and public key
   (General Information) and the bot token (Bot).
2. Add credits and make an API key in the OpenCode console
   (https://opencode.ai/console), for its pay-as-you-go models; an OpenCode
   Go key doesn't work outside opencode. Deploy the Worker (Actions > Deploy
   to Cloudflare > Run workflow on main, with `discord-bot` and **Register
   Mossie's commands** unticked, since it can't answer them yet; or
   `pnpx wrangler@4.152.0 deploy` from this directory) and give it its secrets:

   ```sh
   pnpx wrangler@4.152.0 secret put DISCORD_PUBLIC_KEY
   pnpx wrangler@4.152.0 secret put OPENCODE_API_KEY
   ```

3. Set the Worker's URL (`https://mhfu-discord-bot.<account>.workers.dev/`)
   as the application's Interactions Endpoint URL. Discord checks it with a
   signed ping before saving.
4. Register the commands, in one server first (they show up at once there;
   global ones can take an hour):

   ```sh
   DISCORD_APPLICATION_ID=… DISCORD_BOT_TOKEN=… DISCORD_GUILD_ID=… pnpm --filter mossie register
   ```

5. Invite the bot with the `applications.commands` scope (OAuth2 > URL
   Generator). For `/playtest` and `/color`, invite it with the `bot` scope
   and the Manage Roles permission too, move its role above the ones it gives
   out (Server Settings > Roles), and give the Worker the bot token. Without
   the token, everything but those two, the status message and live roles
   works:

   ```sh
   pnpx wrangler@4.152.0 secret put DISCORD_BOT_TOKEN
   ```

6. For the workflow to register the commands after each deploy, add the
   application ID as the repository variable `DISCORD_APPLICATION_ID`
   (Settings > Secrets and variables > Actions), and the bot token as the
   secret `DISCORD_BOT_TOKEN` of the `discord-bot` environment (Settings >
   Environments), with its deployment branches limited to `main`. Keep the
   token out of the repository's own secrets, which every branch's runs can
   read. It registers them globally.

After that, Deploy to Cloudflare deploys the bot from main and registers its
commands: on its own (`discord-bot`), or after the site with `all`, which
keeps the bot's card links on the cards the site has.

Cloudflare's Workers Builds also deploys the bot on each push to main that
touches it, set up in the dashboard (the Worker's Settings > Build): root
directory `/`, no build command, deploy command
`pnpx wrangler@4.152.0 deploy --cwd apps/mossie`, preview builds off, and watch
paths for the bot, `apps/blacksmith/src/lib`, `data`, `packages/game-data`,
`packages/randomfu/src`, `packages/whetstone/src` and `pnpm-lock.yaml`. It
doesn't register commands, so run the workflow when they change.

`pnpm --filter mossie register --dry-run` prints the commands without
sending them, and `pnpm --filter mossie bundle-size` bundles the Worker
and prints its gzipped size.

## Testing on your own server

Run the Worker locally behind a tunnel and point a test application's
Interactions Endpoint URL at the tunnel. Secrets go in `.dev.vars`
(`DISCORD_PUBLIC_KEY=…`, `OPENCODE_API_KEY=…`, and `DISCORD_BOT_TOKEN=…` for
`/playtest` and `/color`). `pnpm --filter blacksmith
generate-embeds` draws the embed images into the site's `public/`. The Worker
serves them itself, so `ASSET_URL` takes icons and monster cards from the
tunnel and links still go to the live site. The weapon, item and drops cards
come from the site's Worker, not from `public/`, so they only show once the
site is deployed with the same data (point `ASSET_URL` at the live site to
see them):

```sh
cloudflared tunnel --url http://localhost:8787
pnpx wrangler@4.152.0 dev --assets ../blacksmith/public --var ASSET_URL:https://<tunnel>.trycloudflare.com
```

Wrangler reloads on code changes. Rerun `pnpm index` after changing
`scripts/index-data.ts`.
