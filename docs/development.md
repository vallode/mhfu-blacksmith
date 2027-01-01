# Development

Dependencies:

- [Node.js](https://nodejs.org/) 22+, or 26 for `apps/adhoc-server`, which its servers run and CI tests it on
- [pnpm](https://pnpm.io/) (version pinned in `package.json`; `corepack enable` will pick it up)

From the repository root:

```sh
pnpm install

pnpm dev                    # the site's dev server on http://localhost:3000
pnpm build                  # regenerate the site's data + static export to apps/blacksmith/out/
pnpm lint                   # ESLint
pnpm typecheck              # tsc in every package
pnpm test                   # every package's tests
pnpm test:randomfu          # randomfu's tests alone
pnpm format                 # Prettier, for the whole repository
pnpm format:check           # Prettier, check only
pnpm link:cache             # link this worktree to the main checkout's datamining cache
pnpm check:discs            # check a refactor makes the same discs as main, from your own disc images (Whetstone's defaults; --all for every setting and randomfu)
pnpm check:discs --fit      # check a feature still fits on every disc, without comparing
pnpm play                   # build this checkout's Whetstone disc and open it in PPSSPP (macOS; eu or jp for another game than FUComplete)
pnpm screenshots:optimize   # oxipng the docs/screenshots captures and check 960x544
```

Run any package's own scripts with `pnpm --filter <package> <script>`.
More: [the repository layout](repository-layout.md),
[Whetstone mods & docs](../packages/whetstone/README.md),
[Whetstone web app](../apps/whetstone/README.md),
[Blacksmith workflow](../apps/blacksmith/README.md) (data, crafting trees, 3D models),
[Mossie Discord bot](../apps/mossie/README.md),
[ad hoc server](../apps/adhoc-server/README.md),
[datamining pipeline](../packages/mhfu-extract/README.md),
[game data format](../packages/game-data/README.md),
[deployment](deploying.md) (Cloudflare), and
[in-game screenshots](screenshots/README.md) kept as design reference.
