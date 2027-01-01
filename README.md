# Vallode's MHFU Mods and Tools

Monster Hunter Freedom Unite / Portable 2nd G overhaul mod, database website, Discord bot, ad hoc multiplayer server, and datamining tools. The repository keeps its original `mhfu-blacksmith` name, while housing all of the projects below.

- **[MHFU Whetstone](https://whetstone.vallode.com/)** — An overhaul mod for Monster Hunter Freedom Unite / Portable 2nd G (EU, US, JP, and FUComplete), patched into your own disc in the browser: camera, HUD, quality of life, monster behavior, Guild perks, Hunter's Pacts, and online play.
  - [Patch your game](https://whetstone.vallode.com/build) · [FAQ](https://whetstone.vallode.com/faq) · [Patch notes](https://whetstone.vallode.com/patch-notes) · [Pacts](https://whetstone.vallode.com/pacts) · [Perks](https://whetstone.vallode.com/perks) · [Roadmap](https://whetstone.vallode.com/roadmap) · [Mod docs](packages/whetstone/README.md)
- **[MHFU Blacksmith](https://mhfu.vallode.com/)** — Detailed weapon trees, armor lists, quests, 3D models, set builder, and monster information in the style of the in-game UI. ([Source](apps/blacksmith/README.md))
- **[Discord](https://whetstone.vallode.com/link)** — Find hunting parties, report bugs, follow releases, and use **[Mossie](apps/mossie/README.md)**, the Discord bot for game lookups, online status, hunter linking, and leaderboards.
- **[Ad hoc multiplayer server](apps/adhoc-server/README.md)** (`adhoc.vallode.com`) — PRO ad hoc server and `aemu_postoffice` relay for Whetstone online play in PPSSPP 1.20+.
- **[Datamining pipeline](packages/mhfu-extract/README.md)** (`packages/mhfu-extract`) — Extracts game data and 3D models directly from a PSP disc image into [`data/`](data).

This project makes heavy use of AI/LLMs, if you want more information feel free to ask me, if that is not your thing that's perfectly fine!

## Credits

Thank you to all the people below, and anyone I missed, for the invaluable help with this project:

- Aino
- Aly
- AndroidMuleto
- Arxx
- Assis
- Athena
- Auhan
- BrianNazziTV
- creberust
- Danzell
- Darkcola
- ellis
- Emanon
- endurance_2.0
- FUC contributors
- Garussy
- Gehrman Sparrow
- Hay_AJ
- HeadHunter
- HenryChess
- Hunsterverse contributors
- Ice Cream
- Jely
- kpworthi
- Kusha
- kushala
- Light Freeze
- lirkas
- Luminox
- Mag
- ManuelV
- Marsh
- Maya
- MillerWhite
- mogeko
- Moon
- Mustard
- R4YZX
- rafaellum
- Rage Burner
- RareHotDog
- Rishabh4453
- sarissa
- Shiro
- Speer
- TrebReal
- V
- Vid (Firaga)
- wargod_susanoo
- WillTheHunter
- Yaas
- Zack

Weapon, armor and item names and stats, and skill trees with their activations, come from the game disc (`packages/mhfu-extract`). Other spellings of item names, other releases' items and the Japanese names were first imported from the MIT-licensed datamines [Daigo829/mhfu-save-viewer](https://github.com/Daigo829/mhfu-save-viewer) and [IncognitoMan/mhp2g-patterns](https://github.com/IncognitoMan/mhp2g-patterns), whose struct layouts the extractor also follows. The first skill table and some other skill spellings came from the MIT-licensed [Kolyn090/mhfu-db](https://github.com/Kolyn090/mhfu-db) (Kolyn090, Gustavo Augustini). The set builder is modelled on Athena's Armor Set Search.

## Repository layout

This is a [pnpm workspace](https://pnpm.io/workspaces):

| Path                                                       | Package         | What it is                                                                                                              |
| ---------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [`apps/whetstone`](apps/whetstone/README.md)               | `whetstone-web` | Whetstone as a static web app that runs in the browser                                                                  |
| [`apps/blacksmith`](apps/blacksmith/README.md)             | `blacksmith`    | The MHFU Blacksmith website, a statically exported [Next.js](https://nextjs.org/) app                                   |
| [`apps/mossie`](apps/mossie/README.md)                     | `mossie`        | Mossie, the Discord bot (Cloudflare Worker) for game lookups, online status, hunter linking, and leaderboards           |
| [`apps/adhoc-server`](apps/adhoc-server/README.md)         | `adhoc-server`  | Whetstone's ad hoc server for online play in PPSSPP (PRO ad hoc server and relay), a Node process on its own machines   |
| [`apps/randomfu`](apps/randomfu/README.md)                 | `randomfu-web`  | The randomizer as a static web app that runs in the browser (not deployed at the moment)                                |
| [`packages/whetstone`](packages/whetstone/README.md)       | `whetstone`     | Whetstone, mods patched into your own disc: camera, HUD, quality of life, monster behaviour; disc patching, code loader |
| [`packages/mhfu-extract`](packages/mhfu-extract/README.md) | `mhfu-extract`  | Datamining pipeline: reads a disc image and emits `data/` and the site's 3D models                                      |
| [`packages/game-data`](packages/game-data/README.md)       | `game-data`     | The one way into `data/`: `readData` for everything that reads it, `writeData` for writing                              |
| [`packages/randomfu`](packages/randomfu/README.md)         | `randomfu`      | The seeded randomizer behind `apps/randomfu`, built on Whetstone: options, shuffles, spoiler log                        |
| [`data`](data)                                             |                 | Shared game data (JSON, validated by `data/schemas/`), consumed across the apps and packages                            |

Packages import each other by name (`import … from "mhfu-extract/src/container/image.js"`),
declared as `workspace:*` dependencies.

## Development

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
pnpm check:discs            # check a refactor makes the same discs as main, from your own disc images (Whetstone's defaults, which is all a change needs; --all, for every setting and randomfu, only when asked)
pnpm check:discs --fit      # check a feature still fits on every disc, without comparing
pnpm play                   # build this checkout's Whetstone disc and open it in PPSSPP (macOS; eu or jp for another game than FUComplete)
pnpm clean:discs            # delete disc images left in Claude Code scratchpads (--dry-run lists them)
pnpm screenshots:optimize   # oxipng the docs/screenshots captures and check 960x544
```

Run any package's own scripts with `pnpm --filter <package> <script>`.
More: [Whetstone mods & docs](packages/whetstone/README.md),
[Whetstone web app](apps/whetstone/README.md),
[Blacksmith workflow](apps/blacksmith/README.md) (data, crafting trees, 3D models),
[Mossie Discord bot](apps/mossie/README.md),
[ad hoc server](apps/adhoc-server/README.md),
[datamining pipeline](packages/mhfu-extract/README.md),
[game data format](packages/game-data/README.md),
[deployment](docs/deploying.md) (Cloudflare), and
[in-game screenshots](docs/screenshots/README.md) kept as design reference.
