# Whetstone web app

Whetstone's front end: the overhaul (`packages/whetstone`) as a static web
app that runs entirely in the browser. Its pages: an about page
(`index.html`), a FAQ (`faq.html`), every pact (`pacts.html`) and Guild
perk (`perks.html`), read from the blob's tables as the site builds, the
patch notes (`patch-notes.html`), the roadmap (`roadmap.html`) and the
builder (`build.html`). The
builder goes step by step: pick your ISO, review, and download the patched
ISO and its log. Nothing is uploaded. For now there are no option toggles:
`SHOW_OPTIONS` in `steps.ts` is false and every disc gets `EVERYTHING_ON`
(the Recommended preset plus `house.bedCycle`); set it to true to bring back
the preset step, the option steps and shared settings.

The option steps and presets are in `steps.ts`: each step lists
`OptionDef.section`s of `PAGE_OPTIONS`, and a section no step lists
gets a step of its own, so new options always show up. `PAGE_OPTIONS` is
`WHETSTONE_OPTIONS` but the Camera and HUD sections (`IN_GAME_SECTIONS`):
those are switched in game from the START menu's Whetstone entry, so the
page leaves them at their defaults, also in settings it loads. The presets only
pick option values; the defaults stay in the library, since randomfu's
settings strings depend on them.

A settings string carries the Whetstone version it was made with: the day
of its release (`2026.12.01`, see "Versions and release notes" in
`packages/whetstone/README.md`). One from another release still loads,
with a note that the options are the same but the patches may differ. The
patched disc shows its version on the title bar of the START menu's
Whetstone window.

The pages are styled after the MHFU Blacksmith site: `build.mjs` reads the
site's design tokens and in-game frames from
`apps/blacksmith/src/app/globals.css` and copies its font and sprites from
`apps/blacksmith/public/`, and `style.css` uses them. The patch notes page's
releases are written in at build time by `patch-notes.ts`, from Whetstone's
`RELEASES`: only those made from change notes, so it begins with the first
release after they came in. Every page starts its
`<head>` with `head.html` and its body with `masthead.html` (the wordmark
and the links between the pages), which `build.mjs` puts in place of
`<!--HEAD-->` and `<!--MASTHEAD-->`.

```bash
# from apps/whetstone, or `pnpm --filter whetstone-web <script>` from the root
pnpm build          # builds dist/: the four pages, app.js, worker.js, worker-run.js
pnpm test           # unit tests (steps and presets, the browser shims)
pnpm social-card    # builds, then redraws social-card.png and release-card.jpg (needs Chromium)
```

Links to the app unfurl into a card (Discord, Bluesky, Slack, …) from the
Open Graph tags in each page: its title, description and address
(`head.html` has the rest), the site green along Discord's edge, and
`social-card.png`, a 1200×630 picture of Pokke Village at night
(`social-card-night.webp`) that the built page draws with its own font and
colours. Redraw it with `pnpm social-card` after changing the look or the
card's wording, and commit it. The patch notes have a picture per release
instead, and the list of releases shows the newest's: `build.mjs` writes the
release's version, its day and how many notes it has of each kind
(`release-card.ts`) over `release-card.jpg`, which `pnpm social-card` also
draws. The tags need absolute URLs, so `build.mjs` fills in `%SITE_URL%`: the
`SITE_URL` environment variable if
set (for a build served elsewhere, such as a preview),
`https://whetstone.vallode.com` otherwise.

`.claude/launch.json`'s `whetstone` entry builds and serves `dist/` on
port 3460 (static, no Worker); `whetstone-worker` runs the Cloudflare
Worker on port 3461. `dist/` is a plain static site: host it anywhere. On
Cloudflare, it's deployed as a Worker configured by `wrangler.jsonc` here
(see `docs/deploying.md` for how deploys run). Every page and script is
a free static asset; the Worker script (`cloudflare/worker.ts`) only runs for
who's online (`/online.json`: the ad hoc server's hunter count, and its
`village`, `halls`, `training`, `pingMs` and `hours` for widgets), the
builder's events (`/e`) and addresses no asset answers.
Response headers for static assets are in `_headers`, which `build.mjs`
copies into `dist/`. `head.html` sets every page's Content-Security-Policy:
a page loads only the site's own scripts, styles and images. The one
exception on every page is Cloudflare Web Analytics, whose beacon Cloudflare
injects as it serves the page: the policy lets it load and report,
and nothing else.

## Analytics

Cloudflare Web Analytics counts page views. How patching goes is counted by
the app itself: the builder sends events (disc checked, patching started,
finished or failed, downloads, errors) to `/e`. The Worker
writes them to the `whetstone_events` [Workers
Analytics Engine](https://developers.cloudflare.com/analytics/analytics-engine/)
dataset, which keeps them for three months. `analytics/events.ts` lists the
events and their columns. No cookies, file names or IP addresses
are kept. Read them back with a token that has Account Analytics:
Read:

```sh
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… pnpm --filter whetstone-web analytics --days 7
```

## How it works

- Whetstone runs in a worker, which reads the ISO with `FileReaderSync`
  (`disc-source.ts`), so the shared code's synchronous reads work unchanged.
  `worker.ts` has only the check of the disc, some 60 KB, so a chosen game is
  named at once. It then loads `worker-run.js` (`worker-run.ts`), which
  has the rest, the mods and their data (4.7 MB), and hands the disc to
  Whetstone's `runWhetstone` (`src/run.ts`). An import in `worker.ts` that brings
  the mods along undoes that: a test keeps it small.
- Writes go to an `OverlaySource` (`whetstone/src/disc/image.ts`). The
  finished ISO is a Blob of slices of the user's own file plus the changed
  sectors, so the disc is never copied into memory.
- Chrome keeps only so many Blobs (on Android, 6% of the device's storage) and
  drops the rest without an error, which stops the download with "network
  error". So each piece is read back as it's made (`piece-store.ts`), and once
  one is dropped the rest go in a file in the site's own storage
  (`disc-file.ts`).
- A disc Whetstone made is updated in the player's own file where the browser
  can write to it (`in-place.ts`: the File System Access API, so Chrome, Edge
  and the like on a computer). Only the sectors that differ are written, a few
  megabytes, and the file is the one the download would have been, byte for
  byte. The browser works on a copy until the end, so stopping halfway changes
  nothing; Android's may not, so it's off there unless the address has
  `?in-place-test`. An original is never written to. If it can't be done the
  player gets the download.
- The Node-only modules the shared code imports are swapped for browser
  versions at build time (`shims/`): SHA-1/SHA-256 (tested against Node's),
  the vendored file list and name tables (embedded), and `Buffer`.
- For testing in game, three address options change a run: `?poogie-test`
  makes a happy Poogie always give the rarest reward, `?perks-board` opens
  the Guild perks' design board at the Guild Hall Felyne, and `?pact-test`
  starts the Hunter's Pact's milestones and Guild Points high. None is for
  play.

It's licensed GPL-3.0-or-later like the rest of Whetstone; the build ships
`LICENSE.txt`, and its source maps carry the full source.
