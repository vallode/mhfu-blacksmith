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

Weapon, armor and item names and stats, and skill trees with their activations, come from the game disc (`packages/mhfu-extract`). Other spellings of item names, other releases' items and the Japanese names were first imported from the MIT-licensed datamines [Daigo829/mhfu-save-viewer](https://github.com/Daigo829/mhfu-save-viewer) and [IncognitoMan/mhp2g-patterns](https://github.com/IncognitoMan/mhp2g-patterns), whose struct layouts the extractor also follows. The first skill table and some other skill spellings came from the MIT-licensed [Kolyn090/mhfu-db](https://github.com/Kolyn090/mhfu-db) (Kolyn090, Gustavo Augustini).

## Contributing

See the [repository layout](docs/repository-layout.md) and
[development guide](docs/development.md) for workspace packages, setup, and
scripts.
