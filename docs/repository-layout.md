# Repository layout

This is a [pnpm workspace](https://pnpm.io/workspaces):

| Path                                                          | Package         | What it is                                                                                                              |
| ------------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [`apps/whetstone`](../apps/whetstone/README.md)               | `whetstone-web` | Whetstone as a static web app that runs in the browser                                                                  |
| [`apps/blacksmith`](../apps/blacksmith/README.md)             | `blacksmith`    | The MHFU Blacksmith website, a statically exported [Next.js](https://nextjs.org/) app                                   |
| [`apps/mossie`](../apps/mossie/README.md)                     | `mossie`        | Mossie, the Discord bot (Cloudflare Worker) for game lookups, online status, hunter linking, and leaderboards           |
| [`apps/adhoc-server`](../apps/adhoc-server/README.md)         | `adhoc-server`  | Whetstone's ad hoc server for online play in PPSSPP (PRO ad hoc server and relay), a Node process on its own machines   |
| [`apps/randomfu`](../apps/randomfu/README.md)                 | `randomfu-web`  | The randomizer as a static web app that runs in the browser (not deployed at the moment)                                |
| [`packages/whetstone`](../packages/whetstone/README.md)       | `whetstone`     | Whetstone, mods patched into your own disc: camera, HUD, quality of life, monster behaviour; disc patching, code loader |
| [`packages/mhfu-extract`](../packages/mhfu-extract/README.md) | `mhfu-extract`  | Datamining pipeline: reads a disc image and emits `data/` and the site's 3D models                                      |
| [`packages/game-data`](../packages/game-data/README.md)       | `game-data`     | The one way into `data/`: `readData` for everything that reads it, `writeData` for writing                              |
| [`packages/randomfu`](../packages/randomfu/README.md)         | `randomfu`      | The seeded randomizer behind `apps/randomfu`, built on Whetstone: options, shuffles, spoiler log                        |
| [`data`](../data)                                             |                 | Shared game data (JSON, validated by `data/schemas/`), consumed across the apps and packages                            |

Packages import each other by name (`import … from "mhfu-extract/src/container/image.js"`),
declared as `workspace:*` dependencies.
