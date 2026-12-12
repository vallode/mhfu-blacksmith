# Hunter's Pact: the monster pacts

The [Hunter's Pact](pact.md) penalties that change the quest's large
monsters: Hunted, Frenzied, Unseen, Cloaked and Added monster. Their weights
are in the pact page's table. An online quest's pacts are voted on: see
[Online quests](pact-online.md).

## Hunted

Hunted keeps every large monster in the quest after the hunter: it knows of
them without seeing them, comes to their area, quicker on the way, and stays
while they're there. Base Camp is safe, from elites that follow too. A
monster that hasn't reached them in a minute and a half (an area it can't get
into) leaves off until they change area. It isn't offered on a map that's only
a camp and one area, nor against the fortress siege monsters.

While it's after the hunter, the game's calls for a monster to move on to
another area are held off: its call priority (`+0x53D`) is kept at 0xFF,
above the game's highest (0x90), so the check before its AI (EU 0x09AD0CF8)
makes none, and a standing call (`+0x544`, reason `+0x545`) is cleared. The
species' scripts answer a call by walking off (op `1b 00 01`, then a jump to
an area). Without this, Bulldrome, which fights only in three areas of its
own (`emChunk` `+0x1A8`: stages 0x60, 0x74, 0x9F) and is called away from
any other once it limps, or any monster another calls away, walked off as
soon as it reached the hunter, was sent back, and walked off again. So a
Hunted monster doesn't limp off to rest while the hunter is about. The
priority is given back once Hunted leaves the monster be (the hunter in Base
Camp, after it gave up, the monster down, or the quest over), and kept while
the hunter is between areas.

## Frenzied

Frenzied makes every large monster that enrages do so sooner and stay enraged
longer, as an elite's rage does (`monsters.md`, "Elite monsters"): its rage
meter needs half (2) or a quarter (3) of its usual threshold, and the rage
lasts half again (2) or twice (3) as long. Monsters that don't enrage are
unchanged, and it's only offered where one is in the quest. With an elite, the
lower threshold stands and the rage lengths multiply. No window holds two
Frenzied.

## Unseen

Unseen fails the quest, as time over does, the moment a large monster knows
of the hunter, by sight or a hit. It's only offered where the quest is won
without one: a delivery or a slaying of other
monsters, with a large monster about, starting in Base Camp, on a map of
more than a camp and one area. No window holds it with Hunted, monsters'
attack, or Capture or nothing.

## Cloaked

Cloaked fades every large monster of the quest to a faint shimmer, as
Chameleos turns invisible, for the whole quest: over about a second to an
eighth of its opacity, with a slow two-second shimmer over that. It shows
again, fading back in, while it's down: asleep, knocked out, held by a trap
(a shock trap's or a capture's hold, `+0x414`, or a pitfall's, `+0x77A`),
dead or captured. A cloaked monster isn't on the map, painted or not (nor
for the Bestiary's Sighting and Tracks), has no gauge or crown under
[Monster health](hud.md#monster-health), and the
[Target camera](camera.md#target-camera) can't turn to it. It's offered on
any quest with a large monster, at the weight of its hardest one, so a harder
monster pays more: 1 for the dromes, Yian Kut-Ku, Bulldrome, King
Shakalaka, Vespoid Queen, Daimyo Hermitaur, Gypceros, Hypnocatrice,
Congalala and Blangonga; 3 for Rajang (and Furious), Tigrex, Nargacuga,
Akantor, Ukanlos, Yian Garuga (and Scarred), Gold Rathian, Silver Rathalos,
Black Diablos, White Monoblos and the elder dragons; 2 for the rest
(`cloak_weight` in `blob/pact-quest.c`, by emID).

Chameleos's own cloak can't be lent: it's in its model. Some of its meshes
carry a draw callback (the EBOOT's per-mesh dispatcher, EU 0x088C7B68,
calls its vtable `+0x68`, em59 0x09D26788), which scrolls their texture
(GE `TEXOFFSETU`) by a fade counter (`+0x7EC`, 0 to 32 frames; `+0x794` is
its cloaked flag, which motion events set and clear). So Cloaked draws its
own fade (`blob/pact-cloak.c`). It takes the scene's draw (hook 8, as the
[Hunter silhouette](hud.md#hunter-silhouette) does): each cloaked monster in
the solid layer is drawn by an object of the pact's in its place, which has
it draw itself and then rewrites the GE commands it made. Each mesh's
material alpha (GE `0x58`, the model material's diffuse alpha, which every
mesh sends) is scaled to the cloak's, blending is turned on by the game's
alpha blend for meshes drawn without, and the alpha test's reference is
scaled with it, so fur keeps its shape. The blend, its mode and the alpha
test are put back as the monster left them. It writes no depth while faded
(GE `0xE7`), so what's drawn after it and behind it still shows through
rather than leaving a hole of its shape; the monster's own meshes aren't
sorted against each other then, which at a shimmer doesn't show. After it,
the blend, its mode and depth writes are put back as the monster left them,
or as the game usually has them (blending off, the alpha blend, depth
written) where it set none. Commands it can't rewrite (a jump, a branch or
a list's end among them, or more than 0x4000 words) are drawn as they are.
The map hides it through its per-monster test (EU 0x08844578), whose
three calls the pact takes, as Sighting does.

## Added monster

Added monster ("Added monster: Rathalos") puts another large monster in the
quest, out from the start beside the quest's own, and the quest then needs
it hunted (slain or captured) too: it's the quest's second goal, and both
must be met. At weight 2 it's of the quest's tier, the tiers Cloaked weighs
by (its hardest monster's: easy, middling or hard); at weight 3, of the tier
above. A window offers one of the two, never both.

It's only a monster the disc's own quests put on that map at that rank,
with a start of its own there (not one drawn from the quest's list), so it
knows its way about; it starts where that quest starts it, at the quest's
own level. It's never the quest's own species, nor Fatalis or a siege
monster (Lao-Shan Lung, Ashen, Shen Gaoren, Yama Tsukami). It isn't offered
on a Training School, Challenge, Treasure or Subjugation quest, online, nor
where the quest's second goal is taken or a monster is already out beside
the first (a quest of two at once). No window holds it with Break (whose goal
it takes) or Unseen, nor with Capture or nothing where it can't be captured.

The game runs a quest's large monsters as two tracks (quest `+0x768` and
`+0x794`, 44 bytes each): each table of the file's large monsters (a wave)
gives its first record to track 0 and its second to track 1. As the quest
starts (EU 0x08869904, after the departing load), the tracks are cleared and
filled from the tables (0x0886DB0C); the memory for each track's models and
sounds is set aside, sized for its largest (0x08870D40, 0x08871DCC); and the
overlay that the first wave's preload list names is loaded (0x08871444).
Every frame (0x0886A648, called from 0x0886B2F4), a track whose unit slot is
empty and whose current wave isn't loaded yet (its "load requested" byte,
`+0x25` + the wave, still 0) has that wave's species loaded and spawned: both
tracks' first monsters come out that way.

So the monster has to be in the file before the quest starts, which is
before the window opens. It's picked when the quest is departed on (the
quest load hook), and goes on track 1 of a quest whose tables never use it:
the file's tables point at a copy whose first wave has a second record (the
offsets wrap round to the blob's memory, as the details' do), and its
preload list names it too. Until the pact is sealed it's held: the per-frame
call comes through hook 8, which keeps track 1's "load requested" byte set.
Sealed with the pact, the byte is cleared, and the game loads and spawns it
as it would any second monster, in under a second. Without the pact, or on a
quest whose window doesn't open, the track is emptied. The pact's own
readings of the quest's monsters (Cloaked's weight, the rewards, Capture or
nothing) leave it out until it's out.

What the game can hold at once comes from the disc's own quests
(`src/patches/pact-added.ts`). Two monsters out together need the same
`emNN.ovl`, or one of them none (`OVERLAY_GROUPS`); beside a quest whose
first track changes overlays from monster to monster, only one that needs
none comes. And the two tracks' largest models (DATA.BIN `emmodel/emNN.pac`)
and second sound files are no larger than the largest of that map's quests
with both tracks in use take; a map with no such quest (the arenas) takes no
Added monster. The finder and the tables work on EU, US, JP and FUC.
