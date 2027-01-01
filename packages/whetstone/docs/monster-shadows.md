# Shadows

`hud.monsterShadows` (on; `src/patches/monster-shadows.ts`,
`blob/monster-shadows.c`; OFF, ON or SOFT under "Shadows" in the START menu): in a quest, the
shadow of a monster or a hunter is its own shape, wings, weapon and all, and moves as it does.
It lies under the monster, leaning away from the area's light, and is fainter the higher
the monster flies. The original lays one soft, round disc under every monster,
and a small one under each of a hunter's feet. Small monsters and every hunter in
the party have them; a hunter hidden in photo mode has none. Comrades keep the game's, and so does Kirin, whose "shadow"
is a glow on the ground.

## What the game does

A unit's shadow is an effect with an object in the scene's layer 6, after the
ground and the solid things. Its draw lays a flat mesh of 208 vertices under
the unit, level whatever the ground is, at a size and an alpha the unit gives.
A hunter's lays a small one at each foot instead, from the one object.
The addresses are in `src/patches/monster-shadows.ts`.

## How it draws

- **In the disc's place.** Before the scene is drawn (hook 8), the monsters' and
  hunters' shadows are taken out of layer 6 and one object of ours goes in. It's after the layer's
  ground (the stage's second model, as a wet beach), up to the nearest one's
  bucket, which would cover it; and before the layer's effects, as dust and smoke
  are over the ground. Ours has each
  of them drawn once more and rewrites the commands that makes, in place in
  the frame's list: only what places and draws the mesh stays, so it's always in the unit's
  pose. That's a hunter's way, and a monster's while its [shadow mesh](#shadow-meshes) can't be used.
- **Flattened.** Each world matrix is projected onto the ground along the
  area's first light, which is among the monster's own commands. A low light's
  shadow leans no more than `SLANT`, so it stays by the monster.
- **Straight under it.** From the air too a shadow lies where the game's disc does, under the unit's own place: players go by it
  for where a monster will land. The light only leans the shape (`under`).
- **The ground** is a plane through the stage's floor (`blob/floor.h`) round
  where the shadow falls. A bump is eased into over a few frames (a hunter's only in its slope); a step of
  more than `STEP`, as off a ledge, is another floor and is there at once. The
  shadow is drawn a little nearer the camera than it is, so uneven ground
  doesn't cut it: 40 units for a monster; 12 for a hunter, whose shadow starts at their own feet and would cover them.
  A hunter's plane is the very piece of floor
  there, so stairs and steep hillsides are right too; a steep piece
  that doesn't go on, as a kerb's or one past the edge they were thrown from, isn't: then it's the slope from one side of them to the other (`BESIDE`). On ground that turns from the light the
  shadow leans less (`SQUAREST`), or it would be drawn out far down the slope.
- **Each pixel once.** The stencil (the framebuffer alpha's top bit, as
  [monster wounds](monsters.md#monster-wounds) use it) keeps overlapping limbs
  and overlapping monsters from darkening the ground twice. It's cleared
  after. The [hunter silhouette](hud.md#hunter-silhouette)'s marks keep a
  shadow off your hunter, but not a soft one's later passes: the stencil is one
  bit, so clearing it for them takes those off too. [Attack
  hitboxes](hud.md#attack-hitboxes), drawn after, lie over their feet for the
  same reason.
- **Never on one that lies there.** A monster that's dead, captured, put to sleep or knocked out lies in its own shadow, which those 40 units
  would put over its side. So it's drawn once more first, where it is and into the stencil alone (`mark`): no shadow goes over
  its marks. Not its glows, nor one that's seen through. That takes some 13 KB of the display list, so it isn't done where a shadow would
  be the disc for it: then its own is as little nearer as a hunter's. A soft one's passes may be fewer for it. One that rests by itself or
  trips isn't told from one on its feet, and Kirin, whose glow isn't ours, isn't marked.
- **Soft.** The same drawn three times, each a third as dark, with the light
  moved a little each time (`SPREAD`): the edge blurs more the higher the part
  that casts it. The stencil is cleared between them. When the list hasn't room
  for all three, as with a pack of small monsters, it's drawn twice or once.
- **In the ground.** A Basarios waiting as a rock has its wings and legs under
  it, and flattened they'd lie round the rock. With under half its joints over
  the ground a monster has no shadow, the game's disc neither. As it comes out
  its shadow comes back, hardly at all until its last wing is out.
- **[Cloaked](pact-monsters.md#cloaked)** monsters' shadows are as faint as they are, and they have no
  disc where a shadow can't be.
- **With [60 FPS](frame-rate.md#60-fps)** a shadow's place and the camera go
  halfway in the added frames, but not its pose: its copies of a monster's bones
  would fill what's kept of a list (2,136 matrices of 1,536 with soft shadows
  and a pack), and then nothing would.

The game's own disc is drawn where that can't be: no floor, a monster whose
own place is in the ground (as swimmers'), ground seen from below, or a display list
over `ROOM` (176 KB of its 256), which only a crowd of large monsters gets near: then the darkest have shadows,
and the nearest of those as dark.

## Shadow meshes

Laid flat, a body covers most of its shadow twice or more. So a monster's shadow is drawn from a mesh of
its own: its model's triangles less those that never show, and with nothing but places and bones
(`src/patches/shadow-mesh.ts`). Every monster has one but the Rocks (em29, a model with every
kind in it and one shown), Kirin (the game's glow) and the Great Thunderbug (136 triangles, all of which show). Hunters have none.

- **Which triangles** is worked out ahead: `scripts/shadow-mesh.ts` poses each model by
  120 moments of its own motions, lays each flat along light from another side, and drops a triangle when
  all it covers in every one is covered by others. It then holds what's left to 240
  other poses, each part drawn apart too, and starts over with twice as many if one has under 98% of its shadow. Only a bit a triangle is
  committed (`src/shadow-mesh-data.ts`); the mesh is built from the model on the player's disc, and left out if
  that's another shape. A monster's other colours share its mesh.
- **Joined up.** With no textures to tell them apart, a model's pieces are fewer draws: 31 a monster on average, where the
  models have about 150. The GE works a vertex out over every bone of its draw, needed or not, so two draws are joined only where
  that costs less than another draw and its bones would (`DRAW_COST`, `BONE_COST`). On as many bones as fit (8) there'd be
  about 12 a monster, but 2.4 times the work on vertices.
- **The pose** is the game's own: a joint's matrix at `+0x50` is what the game gives the GE for it, and the
  unit's world matrix is at `+0x10`. So the monster's draw needn't be run again (only the game's `skin`, EU `0x088641C0`, its first step, which
  works the joints' `+0x50` out from the pose: the game runs the draw only for a monster in view), but for
  the light: that's kept as the world has it, and read anew every 4 frames (`LIT_FOR`), in turns: it changes as a monster goes about a cave.
- **A part that's gone.** A monster's draw skips a mesh whose byte at `+0x2FF` is 0, or that its
  table's `+0x70` turns down. The game does it to a severed tail's tip, one of two looks of em18, and
  Nargacuga's first mesh. Those are drawn apart from the rest, and nothing is dropped for being behind them. With any
  other mesh skipped, the shadow is made from the whole draw.
- **A material that's hidden.** Before each mesh the draw calls its table's `+0x6C`, a routine of the monster's own on most,
  which sets the materials' alphas (`*(unit + 0x58)`, 16 bytes each, at `+3`) by the state it's in; those at 0 are left out. Most large
  monsters have a whole and a broken horn, wing or claw as two materials, and Nargacuga's spikes come and go so.
  `scripts/shadow-materials.ts` runs those routines over 4,000 states to find which are hidden, and which always at once:
  each of those is a part, drawn by itself, less what's always behind the rest. A few have a material in two meshes
  and show it in one (Plesioth, Yian Garuga), so each is looked at right after its own mesh's call. The blob calls the routines each frame and draws
  the parts that are shown; if some of one is hidden and not all, or some of what's always there, the whole draw makes the shadow.
- **On the disc.** The meshes are 2 MB, 5 to 58 KB each, and stay
  [on the disc](code-loader.md#tables-read-from-the-disc). A kind's is read as one comes into view, 8 KB a frame (`PIECE`), into a
  pool of 80 KB (`POOL`), where it takes the place of what was last in view longest ago, and never of
  one seen in the last 150 frames. One that's another build's, or past the file's end, three times in a row isn't asked for again. Until it's read, if it can't
  be, or with no room for it, the shadow is made from the whole draw, which looks the same.
- **The pool's room** is the [attack hitboxes](hud.md#attack-hitboxes)' buffer (`blob/quest-room.c`), as the blob hasn't 80 KB more. While
  that setting is on (it's off at first) every shadow is made from the whole draw. Either has the room only once the other has
  let it be for two frames, as the GE may be a frame behind.

Over the 78 shapes the meshes draw 28% fewer vertices than the models, and give the GE 19% less to work out over their
bones; on ten small monsters that's up to 18% more, for a fifth of the draws. In poses they weren't fitted to they have 98% of
the shadow at least, 99.98% on average.
What all the shadows in view add to the display list's cost (EU, 2026-12-31, the same frames with and without them, by
PPSSPP's count, which leaves the bones out; not timed on a PSP):

| Fight                |        Less |
| -------------------- | ----------: |
| Khezu                |         28% |
| Lao-Shan Lung        |         23% |
| Rathalos             | 21% and 17% |
| Yian Garuga          |         16% |
| Kushala Daora        |         18% |
| Rusted Kushala Daora |         18% |
| Silver Rathalos      |         17% |
| Daimyo Hermitaur     |         16% |
| Nargacuga            |          9% |

## Limits

- The GE leaves out a triangle that reaches too far past the camera. In a shadow mesh there's no other behind it, so a
  shadow right under the camera can lack a bit at the screen's edge.
- Where the layer has ground close by, dust and smoke farther off are drawn before
  it, and so before the shadows, which darken them a little.
- The shadow is flat, so it doesn't climb a wall or bend over a ledge: past an
  edge it carries on at the ledge's height.
- A monster's lies over the feet of hunters and monsters standing in it, a little, and
  doesn't darken the rest of them.
- Fur and manes made of flat sheets cast the whole sheet, so a Rajang's shadow
  has straight edges there.

## Cost

A monster's vertices go through the GE once more, or up to three times more
for a soft shadow. In fights on 2026-12-31 (PPSSPP's estimate,
`scripts/hunt/profile-ge.ts`) the frame's list took this much longer than
with the game's discs, and the game stayed at 30 frames a second at 222 MHz:

| Fight                                      | On        | Soft      |
| ------------------------------------------ | --------- | --------- |
| One large monster                          | 11 to 15% | 34 to 48% |
| One with a pack of small monsters round it | 27%       | 71%       |

One that lies there is drawn whole once more for its marks, and three times for a soft shadow: 10 to 14% more of the list, and 22 to
31% soft (a Blango, a Blangonga and a Rathalos, 2027-01-01, counted the same way), 2.9 million cycles at most.

The hunter's adds about as much as a large monster's: 10 to 12% on, 30 to 37%
soft, for each hunter in view. Four of them and a large monster, all soft, would be
some 2.6 million cycles a frame, of the 7.4 million there are at 222 MHz (added up,
not played).

On the CPU, going through a monster's commands is most of it: thousands of words a frame, so
each is looked up in a table (`becomes`), in one pass; only the few before the first mesh are
read before that too, for the light. In a fight of four
online (2026-12-31, EU, a Tigrex, 222 MHz) the feature's own code took 6.9% of the CPU
before that and 2.5% since, of the 33 to 39% a fight keeps busy. The game's work to draw the
monster again comes on top of both, and all of it was before hunters
had shadows of their own. It tells on a phone that can't keep up, most of all in a party.
