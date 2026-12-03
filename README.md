![Monster hunter freedom unite blacksmith](/apps/blacksmith/public/images/blacksmith-scaled.png)

# MHFU - Blacksmith

Detailed weapon trees, armor lists, and monster information for Monster Hunter Freedom Unite / P2G in the style of the in-game UI!

![Screenshot of the website](/apps/blacksmith/public/images/screenshot.png)

## Credits

Thank you to all the people below, and anyone I missed, for the invaluable help with this project:

- Aino
- Arxx
- Assis
- Athena
- Danzell
- Darkcola
- Emanon
- Hay_AJ
- Hunsterverse contributors
- Ice Cream
- Jely
- kpworthi
- kushala
- lirkas
- Mustard
- rafaellum
- Shiro
- Vid (Firaga)
- WillTheHunter
- Yaas
- Zack

Weapon, armor and item names and stats, and skill trees with their activations, come from the game disc (`packages/mhfu-extract`). Other spellings of item names, other releases' items and the Japanese names were first imported from the MIT-licensed datamines [Daigo829/mhfu-save-viewer](https://github.com/Daigo829/mhfu-save-viewer) and [IncognitoMan/mhp2g-patterns](https://github.com/IncognitoMan/mhp2g-patterns), whose struct layouts the extractor also follows. The first skill table and some other skill spellings came from the MIT-licensed [Kolyn090/mhfu-db](https://github.com/Kolyn090/mhfu-db) (Kolyn090, Gustavo Augustini). The set builder is modelled on Athena's Armor Set Search.

## Repository layout

This is a [pnpm workspace](https://pnpm.io/workspaces):

| Path                    | Package         | What it is                                                                                                              |
| ----------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/blacksmith`       | `blacksmith`    | The MHFU Blacksmith website, a statically exported [Next.js](https://nextjs.org/) app                                   |
| `apps/randomfu`         | `randomfu-web`  | The randomizer as a static web app that runs in the browser, at randomfu.vallode.com                                    |
| `apps/whetstone`        | `whetstone-web` | Whetstone as a static web app that runs in the browser                                                                  |
| `apps/discord-bot`      | `discord-bot`   | A Discord bot (Cloudflare Worker) answering from the site's data, with natural-language set search                      |
| `packages/mhfu-extract` | `mhfu-extract`  | Datamining pipeline: reads a disc image and emits `data/` and the site's 3D models                                      |
| `packages/whetstone`    | `whetstone`     | Whetstone, mods patched into your own disc: camera, HUD, quality of life, monster behaviour; disc patching, code loader |
| `packages/randomfu`     | `randomfu`      | The seeded randomizer behind `apps/randomfu`, built on Whetstone: options, shuffles, spoiler log                        |
| `packages/game-data`    | `game-data`     | The one way into `data/`: `readData` for everything that reads it, `writeData` for writing                              |
| `data`                  |                 | The game data the site is built from (JSON, validated by `data/schemas/`), shared by everything                         |

Packages import each other by name (`import … from "mhfu-extract/src/container/image.js"`),
declared as `workspace:*` dependencies.

## Development

Dependencies:

- [Node.js](https://nodejs.org/) 22+
- [pnpm](https://pnpm.io/) (version pinned in `package.json`; `corepack enable` will pick it up)

From the repository root:

```sh
pnpm install

pnpm dev                    # the site's dev server on http://localhost:3000
pnpm build                  # regenerate the site's data + static export to apps/blacksmith/out/
pnpm lint                   # ESLint
pnpm typecheck              # tsc in every package
pnpm test                   # every package's tests
pnpm format                 # Prettier, for the whole repository
pnpm format:check           # Prettier, check only
pnpm link:cache             # link this worktree to the main checkout's datamining cache
pnpm check:discs            # check a refactor makes the same discs as main, from your own disc images
pnpm clean:discs            # delete disc images left in Claude Code scratchpads (--dry-run lists them)
pnpm screenshots:optimize   # oxipng the docs/screenshots captures and check 960x544
```

Run any package's own scripts with `pnpm --filter <package> <script>`.
More: [the site's workflow](apps/blacksmith/README.md) (data, crafting trees,
3D models), [the game data format](packages/game-data/README.md),
[deployment](docs/deploying.md) (Cloudflare), and [in-game
screenshots](docs/screenshots/README.md) kept as design reference.
