# Mossie, the Discord bot: design

Mossie (`apps/mossie`) answers questions in chat from the Blacksmith's
data. This is why it's built the way it is.

## Architecture

A Worker on Discord's HTTP interactions endpoint: there's no gateway
process. Every request is checked against the application's Ed25519 public
key. Lookups are answered at once from a bundled index; commands that need
Discord's or the ad hoc server's API defer and edit their reply in.

## Costs

Everything runs on Cloudflare:

- **Lookups and autocomplete** run in the bot's own Worker.
  Each autocomplete keystroke is one Worker request taking about 2 ms of CPU,
  inside the free plan's 10 ms.
- **The script** is about 290 KB gzipped, against a 3 MB limit on the free
  plan.
- **The `/color` limit** (three new colors per user an hour) is a Durable
  Object per user, since the rate limiting binding counts over a minute at
  most. A new color is one request to it, which stores the time and sets an
  alarm; a change that fails is a second request, to give it back. The alarm
  deletes what's stored an hour after the last one. Durable Objects that store
  in SQLite, as this does, are on the free plan, with 100,000 requests a day.

## Live roles

Roles for players who link a hunter, given by the cron (`src/live-roles.ts`;
setup and role IDs in the bot's README): Linked Hunter for every linked
account, and Online: In-game while they play, unless they turn it off
with `/liveroles show:off` (on by default for now).

- **Reconciled, not sent as events.** The server holds no bot token, so it
  can't give a role when a link is made. Instead the cron asks it every
  minute who should have which role and compares that with what it gave
  last time: a missed minute, a failed request or a permission fixed later
  all catch up on their own, and nothing goes to Discord while nothing
  changes.
- **The opt-out lives on the server**, beside the links, not in the bot.
  An account that turned it off never leaves the server; the bot couldn't
  keep that promise if it had to be told everyone's place to filter it.
- **One presence role for now.** `/online` already returns whether each
  account shown is in Pokke Village and which halls, so roles by place
  (or names per hall in the status message) can come later with no server
  change. Per-hall roles would be 24 roles and two role changes per move,
  so a single "In the Gathering Hall" role is the likelier next step.

## License

The bot bundles randomfu's settings module for `/settings`, so it's
GPL-3.0-or-later like randomfu.
