![Monster hunter freedom unite blacksmith](/apps/blacksmith/public/images/blacksmith-scaled.png)

# Vallode's FU Mods and Tools

- [MHFU Blacksmith](https://mhfu.vallode.com/) - Detailed weapon trees, armor lists, and monster information for Monster Hunter Freedom Unite / P2G in the style of the in-game UI!
- [MHFU Whetstone](https://whetstone.vallode.com/) - A overhaul mod for FU.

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

| Path                    | Package         | What it is                                                                                                              |
| ----------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/blacksmith`       | `blacksmith`    | The MHFU Blacksmith website, a statically exported [Next.js](https://nextjs.org/) app                                   |
| `apps/randomfu`         | `randomfu-web`  | The randomizer as a static web app that runs in the browser (not deployed at the moment)                                |
| `apps/whetstone`        | `whetstone-web` | Whetstone as a static web app that runs in the browser                                                                  |
| `apps/mossie`           | `mossie`        | Mossie, the Discord bot (Cloudflare Worker) answering from the site's data                                              |
| `apps/adhoc-server`     | `adhoc-server`  | Whetstone's ad hoc server for online play in PPSSPP (PRO ad hoc server and relay), a Node process on its own machine    |
| `packages/mhfu-extract` | `mhfu-extract`  | Datamining pipeline: reads a disc image and emits `data/` and the site's 3D models                                      |
| `packages/whetstone`    | `whetstone`     | Whetstone, mods patched into your own disc: camera, HUD, quality of life, monster behaviour; disc patching, code loader |
| `packages/randomfu`     | `randomfu`      | The seeded randomizer behind `apps/randomfu`, built on Whetstone: options, shuffles, spoiler log                        |
| `packages/game-data`    | `game-data`     | The one way into `data/`: `readData` for everything that reads it, `writeData` for writing                              |
| `data`                  |                 | The game data the site is built from (JSON, validated by `data/schemas/`), shared by everything                         |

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
pnpm test                   # every package's tests but randomfu's
pnpm test:randomfu          # randomfu's tests (not in pnpm test or CI while it isn't worked on)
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
More: [the site's workflow](apps/blacksmith/README.md) (data, crafting trees,
3D models), [the game data format](packages/game-data/README.md),
[deployment](docs/deploying.md) (Cloudflare), and [in-game
screenshots](docs/screenshots/README.md) kept as design reference.
