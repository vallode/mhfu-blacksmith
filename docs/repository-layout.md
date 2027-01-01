# Repository layout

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
