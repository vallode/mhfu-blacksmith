# Linking hunters to Discord: plan

Status: plan, nothing built. Written 2026-12-08.

A Whetstone hunter (a save) is linked to a Discord account once: Discord
shows the player a short sequence of PSP buttons, and they press it in game.
After that the ad hoc server knows who each linked player is every time they
go online, with nothing to do. That identity is what invites, friend pings,
names in `/online`, Guild Cards on Discord and bans by account build on.

Linking is optional. Online play works exactly as it does now without it.

## The flow

1. The player turns **Online** on in the START menu's Whetstone window, as
   they already do.
2. In Discord they press **Link my hunter**, a button on the `#online` status
   message, or run `/link`. Only they see the reply:

   > In Whetstone, open **Link to Discord** and press on the d-pad:
   > **↑ → → ↓ ↑ ←**
   > -# Lasts 10 minutes.

3. In game they pick the **Link to Discord** row in the Whetstone window. A
   window shows eight empty slots that fill as they press buttons. START cancels
   and SELECT takes back the last press.
4. After the sixth press, the game shows _"Linked to @name ✔. Save your game
   to keep the link."_ and the server edits the Discord message to _"Linked
   **Alpha** ✔"_.

No one chooses a hunter or an account, so there is nobody to impersonate: the
sequence is shown only to the Discord account that asked for it, and the
game that enters it is the one linked. Nothing is typed, copied or pasted,
and the only language involved is a button glyph.

Later, each time the hunter goes online, the game proves it holds the key the
link gave it. Nothing is shown.

If the player doesn't save after linking, the key is lost with the unsaved
game and they link again. When the same Discord account links a hunter with
the same save name, the new link replaces the old one rather than leaving an
orphan.

A hunter that is already linked can enter a new sequence: that moves it to the
new account.

`whetstone.vallode.com/link` redirects to the Discord invite. That URL ends up
printed in shipped discs, so it must never break. It can later become a page
of its own (what linking gives you) without any disc changing.

## The sequence

- **Buttons:** △ ○ □ × and the d-pad's ↑ ↓ ← →: 8 buttons, 6 presses,
  262,144 sequences. The analog stick, START and SELECT aren't used, so START
  and SELECT can cancel and undo. ○ is the ○ button on every disc, whatever
  JP and FUC use it for in menus.
- **Unique:** the server never hands out a sequence that is already waiting,
  so two people linking at once can't collide. An entry matches one waiting
  request or none.
- **Short-lived:** a sequence lasts 10 minutes and is kept in memory only. A
  restart drops it and the player asks again. One per Discord account at a
  time: asking again replaces it.
- **D-pad only:** a sequence is eight directions, so it looks the same in
  Discord as in game, with PSP or Xbox button icons alike. (The first build
  used the face buttons too; Discord drew △ ○ × □ as thin outlines beside
  heavy arrows, and needed a second line for Xbox icons.) The game's window
  still takes every button; a face button is just a wrong entry.
- **Guessing:** 4⁸ = 65,536 sequences (4096 for a disc from before eight, which enters the first six; those
  tries are counted apart, so using them up locks out old discs only). Wrong entries are limited to 5 per
  player (MAC) and 5 per address (an IPv6 address's /64) every 10 minutes,
  but players pick their MAC and addresses are cheap, so what bounds a
  guesser is the server-wide limit: 50 wrong entries every 10 minutes from
  everyone together, after which every entry gets WRONG, right or not, until
  the window ends. With 2 sequences waiting, a guesser who uses all 50 has
  about a 1 in 40 chance every 10 minutes (about 1 in 7 an hour), and while
  they do, nobody else can link. What a lucky guess wins is linking the
  guesser's own hunter to someone else's account, which that person sees in
  their edited reply and undoes with `/unlink`. At most 512 sequences wait at
  once; past that `/link` says to try again later. Eight presses (65,536)
  would need a new disc.

## Pieces

### 1. Making people aware (ships on its own, before linking)

Nothing here needs the linking work, so this can go out first.

- **Redirect:** add `apps/whetstone/_redirects` with
  `/link https://discord.gg/jqZZsDK4mz 302`. Copy it into `dist/` in
  `build.mjs` beside `_headers` (line 270). `/link` isn't in
  `run_worker_first`, so the static assets serve it without the Worker
  running. Don't use `/invite`: old builder links go there.
- **Whetstone site:** a "Play online" section on the patcher page after the
  download step: PPSSPP's relay setup (from `apps/adhoc-server/README.md`),
  the Discord link, and a live "N hunters online now" from `/status`. `/status`
  is plain HTTP on port 27314, so the HTTPS page can't fetch it directly
  without mixed-content errors: proxy it through the Whetstone Worker (a new
  `run_worker_first` route, `/online.json`, cached for 30 s), or let the bot's
  Worker serve it, since it already fetches the counts every minute.
- **FAQ and docs:** point `apps/whetstone/faq.html` and
  `packages/whetstone/docs/online-play.md` at `whetstone.vallode.com/link`.
- **Blacksmith:** keep the header's Discord link (`AppShell.tsx:101`); the
  online count beside it is optional.
- **In game, welcome window** (`blob/intro.c`): one line, "Play online with
  others: whetstone.vallode.com/link". Only new saves see it, which is fine:
  everyone else meets the Online row.
- **In game, Online row help** (`blob/village-ghosts.c`, `help_off` and
  `help_on`): add the URL. Today's help lines run to 25 characters and
  `whetstone.vallode.com/link` is 26, so check headless that it fits on a
  line of its own. Check `help_on`'s count offsets (`ONLINE_AT`, `HERE_AT`)
  after changing it.
- **Server welcome chat:** the server sends one chat line from its own name to
  each player who logs in with a `WHST` product: "Welcome! Discord:
  whetstone.vallode.com/link". This reaches discs built before any blob change.
  First check how PPSSPP shows chat on screen (desktop and Android), so it
  isn't louder than intended.

### 2. Server (`apps/adhoc-server`)

**Service packets.** The blob talks to the server through PDP datagrams
addressed to the beacon's MAC (`BEACON_BSSID`, 3e:5d:1a:be:7b:d8) on the
ghosts' port 20100. Today `Hub.pdp` drops them, since no player has that MAC.
Instead it hands them to a new `link.ts` and never relays them. Replies are
written into the player's PDP stream with the beacon's MAC as the sender: a
`deliver` that takes a raw MAC rather than a `Conn`.

Messages, each with a 4-byte magic (`LNK1`) and a type byte, little endian:

| From   | Type      | Body                                                  |
| ------ | --------- | ----------------------------------------------------- |
| game   | HELLO     | hunter ID (16 bytes, zero if none), save name         |
| server | CHALLENGE | nonce (16 bytes)                                      |
| game   | PROOF     | SipHash-2-4(key, nonce ‖ own MAC), 8 bytes            |
| server | KNOWN     | Discord display name (UTF-16, 32 characters)          |
| game   | ENTER     | the sequence (6 bytes, one per button), save name     |
| server | LINKED    | hunter ID, key (16 bytes each), Discord display name  |
| server | WRONG     | tries left before the 10-minute wait (0 means locked) |
| game   | ACK       | hunter ID: the key is stored                          |

HELLO goes out when Online reaches ON. A save with no key gets no answer and
nothing is shown: the game only asks to link when the player opens the row.

SipHash-2-4 is a keyed hash designed for short messages, about 100 lines of C
and of TypeScript. It means the key itself never crosses the network after
linking, and a captured proof can't be replayed because the nonce changes. The
key does cross once, in LINKED, in the clear: the relay is plain TCP. That's
accepted: the worst a thief gets is impersonating someone in Discord pings,
and `/unlink` revokes it.

**Waiting requests**, in memory: sequence → Discord user ID, display name,
interaction token, expiry. On a matching ENTER the server stores the link,
sends LINKED, and edits the Discord reply itself:
`PATCH https://discord.com/api/v10/webhooks/<application ID>/<interaction
token>/messages/@original`. That needs only the token from the button press
(valid 15 minutes, longer than a sequence lasts), not the bot token, so the
bot's Worker never holds a request open.

**Storage.** `node:sqlite` (built into Node 26, no dependency) in
`/var/lib/adhoc-server/links.db`, outside the release directories so deploys
keep it. Add the directory to `deploy/setup.sh` and the systemd unit's
`StateDirectory=`, and a nightly copy to off-machine storage.

```
hunters(id BLOB PRIMARY KEY, key BLOB, discord_id TEXT, save_name TEXT,
        linked_at INTEGER, last_seen INTEGER)
```

No MACs, addresses or nicknames are stored. `last_seen` is a day, not a
timestamp.

**Sessions.** A proven hunter is attached to its control connection for that
session (`Conn.hunter`). When a second connection on the same MAC proves a
_different_ hunter, the server tells both by chat that their PPSSPPs share a
MAC. That's the "can't see anyone" bug from 2026-12-08, caught.

**HTTP API for the bot.** `/status` stays as it is. Add, on the same port:

- `POST /link`: Discord user ID, display name, interaction token → the
  sequence (and replaces that user's waiting one).
- `POST /unlink`: Discord user ID, hunter ID.
- `GET /hunters?discord=<id>`: that account's hunters, for `/unlink`.
- `GET /online`: linked hunters online and where, for the features below.

The bot's requests are signed: HMAC-SHA256 over method, path, body and a
timestamp, in a header, with a shared secret, refused if more than 60 s off.
The secret never crosses the wire, so this works over plain HTTP. Putting TLS
in front of the server (Dokku's nginx with a certificate, or a Cloudflare
Tunnel) is the alternative if the payloads should be private too. I'd start
signed and add TLS when names start flowing out of `/online`.

**Tests**, in the style of `test/hub.test.ts`:

- `/link` returns a sequence; the same user asking again replaces it.
- Two users' waiting sequences are never equal.
- ENTER with a waiting sequence sends LINKED to that connection, stores the
  row and edits the Discord message (a fake fetch).
- ENTER with a wrong, expired or already used sequence gets WRONG; the sixth
  wrong entry in 10 minutes from a player (MAC), and from an address, gets WRONG 0
  and no match even with a right sequence.
- HELLO with a stored key gets CHALLENGE; a right PROOF gets KNOWN, a wrong
  one nothing; HELLO with no key gets nothing.
- Relinking the same save name from the same account replaces the row;
  entering a sequence on a linked hunter moves it.
- Two hunters proven on one MAC are both warned.
- Service packets are never relayed to other players.
- The API refuses unsigned, wrongly signed and stale requests.

`differential` needs nothing new: service packets only exist for `WHST`
products.

### 3. Mossie, the Discord bot (`apps/mossie`)

- **Link my hunter** button on the status message (`src/adhoc-status.ts`
  already posts and edits it), and **`/link`**, which does the same. Both call
  `POST /link` with the interaction's token and answer only the caller with
  the sequence, as arrows. Rate limited per user, 5 a minute
  (`LINK_LIMITER`).
- **`/unlink`** lists your linked hunters as a select menu; picking one
  deletes its row and key.
- Secrets: `ADHOC_API_SECRET` with `wrangler secret put`, and the API's URL
  beside `ADHOC_STATUS_URL` in `wrangler.jsonc`.
- The button glyphs as custom emoji, uploaded to the server, their IDs in the
  bot's code.
- Add the commands to the README's command table and `docs/mossie.md`.

### 4. Whetstone blob (`packages/whetstone`)

- **Save:** add to `struct rf_save_data` (`blob/rf.h`): hunter ID (16) and
  key (16), all zero when not linked. 32 bytes. The `_Static_assert` against
  `RF_SAVE_DATA_BYTES` (4216) says whether there is room; check before
  anything else.
- **Packets:** a new `blob/link.c` that sends HELLO when Online reaches ON,
  answers CHALLENGE, sends ENTER and handles LINKED and WRONG. It shares the
  ghosts' PDP socket: the receive loop in `village-ghosts.c` (around line 516) hands any packet from the beacon's MAC with the `LNK1` magic to
  `link.c` instead of dropping it at the ghost magic check (line 448).
- **SipHash** in `link.c`.
- **Link to Discord row** in the Whetstone settings window, below Online.
  Its value reads "Link", or "Linked" once KNOWN or LINKED names the account,
  with the Discord name in its help. With Online off, its help says to turn
  Online on first and the row does nothing.
- **Entry window**, drawn with `rf_window` as `intro.c` does: eight slots that
  fill with each press's glyph, in the disc's own icons. It takes the pad
  while open: △○□× and the d-pad fill slots, SELECT undoes, START cancels.
  The sixth press sends ENTER; the window then shows "Linked to @name ✔. Save
  your game to keep the link.", or "Not that one, N tries left" and empties
  the slots, or "Too many tries. Wait 10 minutes."
- **Option:** part of `online.play`, no option of its own.
- **Docs:** a "Linking to Discord" section in `docs/multiplayer.md` and a
  `changes/` note.
- **Checks:** headless on EU and FUC against a local server, each with and
  without Xbox icons: `POST /link` by hand (curl with the signature) → open
  the row → press the sequence → LINKED → save → reload the savestate →
  KNOWN, row reads "Linked". A wrong sequence → WRONG and the count. Two
  instances sharing a MAC to see the warning. `pnpm check:discs --fit` at the
  end.

### Built so far

Steps 2 to 4 are on `agent/discord-linking`, seen working on EU headless
against a local server. What changed from the plan while building:

- PPSSPP sends a datagram only to a MAC it has been told of, so the server
  announces the beacon as a peer when a Whetstone disc joins the village
  ghosts' group. Broadcasts reach it too; it ignores them.
- On the relay the port carries PPSSPP's port offset (20100 + 10000 by
  default), so the server takes link packets on any port and answers on it.
- The entry window is a panel over the Whetstone window (`rf_menu_panel` in
  `blob/menu.c`), not a window over the town: the START menu stays open
  under it.
- `/hunters` is a signed `POST`, like the others. So is `/online`, built
  for live roles with `/linked` and `/presence` (`apps/adhoc-server/src/live.ts`).
- ACK isn't sent: a link that isn't saved is replaced the next time the same
  account links the same save name.
- Sequences are d-pad directions only (see "D-pad only" above), after the
  first live test showed the mixed glyphs.

## What it enables

Each of these is its own PR once linking ships.

- **Friend pings:** `/notify @user` DMs you when their hunter goes online, at
  most once per few hours per friend.
- **Live roles** (built, `apps/mossie/src/live-roles.ts`): Linked
  Hunter for every linked account, and Online: In-game unless they turn it
  off with `/liveroles`, added and removed by the status cron. Roles by
  place can follow (see `docs/mossie.md`).
- **Names in `/online`** and the status message, opt-in per account.
- **Invites:** `/invite @friend` makes a window open in their game ("Bravo
  invites you to Hall 03"), and an Invite row in game pings them on Discord.
  Needs another service packet type, from the server to the game.
- **`/card @user`:** the hunter's Guild Card drawn as an image, from data the
  blob uploads at HELLO (HR, weapon use, quest counts).
- **`/bug` with context:** disc region, Whetstone version, and the reporter's
  last session on the server (connects, drops, MAC clashes).
- **Bans by hunter or Discord account** instead of MAC.
- **Leaderboards** (`/leaderboard`, `/stats`): time online, halls, hunters
  played with, and hunts the game reports. See [leaderboards](leaderboards.md).
- **A ✔ on linked ghosts' name tags**, if the player wants it shown.

## Privacy

- The server stores a random hunter ID, its key, a Discord user ID, the save's
  hunter name and the day it was last seen. Nothing else.
- `/unlink` deletes the row. Unlinking the last hunter forgets the account,
  its live roles choice included. Hourly backups, on the server and in the
  project's own Cloudflare storage, keep the row for up to 30 days more
  ([docs](adhoc-recovery.md#whats-backed-up)).
- Linking gives the account a visible Linked Hunter role in the Discord
  server; it names no hunter and says nothing about when they play.
- Nothing named leaves the server unless the player turned that feature on,
  except those backups, which only whoever runs the server can read, and Online: In-game, which is on by default for now: a linked
  player is shown online until they turn it off with `/liveroles show:off`.
- The `/link` page, once it's a page, says all of this.

## Order

1. Awareness (piece 1): redirect, site section, welcome line, help text,
   server welcome chat. Ships alone.
2. Server and bot (pieces 2 and 3) together, deployable before any disc
   speaks the protocol: nothing changes for players yet.
3. Blob (piece 4), released with a Whetstone version.
4. The features, one at a time, friend pings and names in `/online` first.

## Open questions

- Should names show by default once linked, or only per feature? The plan
  assumes per feature.
- Should the server welcome chat go out on every login or only the first per
  MAC per day?
