# Hunter mark icons

The 16x16 icons drawn on hunters' name tags in place of the weapon icon.
`scripts/mark-icons.mjs` adds their outline and puts them on the sprite sheet
in `blob/mark-icons.h`. An icon has 14 colours at most (a few more if some are
nearly the same).

Each icon's source and license is listed here.

| File               | Mark             | Source                                                                                          | License                                                  |
| ------------------ | ---------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `early-tester.png` | Early Tester (1) | Commissioned for Whetstone, cut from its 32x16 sheet                                            | Owned by the project, free to use and distribute with it |
| `hall-regular.png` | Hall Regular (2) | Commissioned for Whetstone, cut from its 32x16 sheet                                            | Owned by the project, free to use and distribute with it |
| `team.png`         | Team (3)         | The site's logomark (`apps/whetstone/whetstone-icon.png`), without its outer outline and shadow | The game's Whetstone item sprite, recoloured             |
| `bug-hunter.png`   | Bug Hunter (4)   | Drawn for Whetstone                                                                             | Owned by the project, free to use and distribute with it |

`bug-hunter-colors/` has the Bug Hunter beetle in the other colours it was
tried in, for a mark to come; nothing reads them. `bug-hunter.png` is its
`green.png`. All but `deep-blue.png`, the first draft, have the shell in one of
the game's item icon colours.
