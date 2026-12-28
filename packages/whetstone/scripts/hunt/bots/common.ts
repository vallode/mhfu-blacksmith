/** What the bots share: getting into quests and out, fighting and touring. */
import { AT } from "../layout.js";
import { exits, leave } from "../exits.js";
import type { Player } from "../player.js";
import { takeQuest } from "../quest.js";
import { isLarge, type Position, type Unit, type World } from "../world.js";

/** The save's pause byte (EU): set while the Hunter's Pact window holds the game. */
const PAUSE = AT.save + 0x6af1a;

export async function paused(player: Player): Promise<boolean> {
  return (await player.psp.read(PAUSE, 1))[0] !== 0;
}

/** The village's gate, where the savestate starts. */
const GATE = { x: 11088, y: -4, z: 12121 };
/** The area the hunter's House is, and where they come in and square goes out. */
const HOUSE = { area: 66, door: { x: 2300, y: 0, z: 1200 } };

/** Answers the pact window; called only while it's open. */
export type Pacts = (player: Player) => Promise<void>;

/** Its last row: hunt without a pact. */
export const noPact: Pacts = async (player) => {
  await player.press("down");
  await player.press("cross", 1);
};

/**
 * Out of the House, which a press of square by its door goes into. Its map
 * isn't the village's: the Chief's place is in the void there.
 */
export async function outdoors(player: Player): Promise<void> {
  for (let tries = 0; tries < 3 && player.world.hunter?.area === HOUSE.area; tries++) {
    await player.teleport(HOUSE.door);
    await player.wait(1);
    await player.press("square", 1);
    await settle(player);
  }
}

/**
 * One go at whatever holds a quest still. Confirm alone gets no further on an
 * emptied slot of the supply box or the rewards, nor on "Sell remaining
 * items?", which starts on No. Circle closes those, and up goes to another row
 * of the rewards' menu each time, "Send All to Item Box" among them.
 */
async function pastScreen(player: Player): Promise<void> {
  await player.press("circle", 0.6);
  await player.press("up", 0.4);
  await player.press("cross", 1);
}

/**
 * Waits out loading and gets past result screens and menus, until the hunter
 * stands in the village or in a quest.
 */
export async function settle(player: Player): Promise<World> {
  for (let k = 0; ; k++) {
    if (player.world.place === "loading") {
      // An area change loads for a moment too: give it that before pressing.
      await player.wait(1.5);
      while (player.world.place === "loading") await player.press("cross", 0.8);
    }
    if (player.world.place === "quest") {
      // Nothing moving at all: the quest is over and its results wait, or a menu is open.
      if (player.still < 4) return player.world;
      await pastScreen(player);
      continue;
    }
    // The village fades in, and a result may still be on its way.
    await player.wait(3);
    if (player.world.place === "town") return player.world;
    if (k === 20) player.log("still not settled after 20 tries");
  }
}

/**
 * Backs out of whatever holds the hunter still: circle for menus and talk, and
 * START for photo mode, which only that ends.
 */
export async function unstick(player: Player): Promise<void> {
  for (let tries = 0; tries < 4; tries++) {
    for (let k = 0; k < 3; k++) await player.press("circle", 0.5);
    for (const y of [1, -1]) {
      const from = player.world.hunter;
      if (!from) return;
      await player.hold(0.6, [], [0, y]);
      if (player.distance(from) > 20) return;
    }
    await player.press("start", 1);
  }
  player.log("the hunter can't be moved");
}

/**
 * From wherever the bot is, into a quest with the pact window answered.
 * Does nothing in a quest; true when a new one was taken.
 */
export async function depart(player: Player, pacts: Pacts = noPact): Promise<boolean> {
  if ((await settle(player)).place === "quest") return false;
  for (let tries = 1; ; tries++) {
    await outdoors(player);
    // Close whatever dialogue or menu the village was left with.
    // From the gate, walking: after some spots the Chief doesn't answer until
    // the hunter has walked somewhere else.
    await player.teleport(GATE);
    await player.wait(0.5);
    await unstick(player);
    try {
      await takeQuest(player);
      break;
    } catch (error) {
      // Only takeQuest's own giving up: TimeUp and findings go through.
      if (!(error instanceof Error && error.message.startsWith("couldn't leave"))) throw error;
      player.log(`no quest after ${tries} rounds of tries`);
      if (tries === 3) throw new Error("stuck in the village: no quest can be taken");
      await settle(player);
    }
  }
  await awaitHunt(player, pacts);
  return true;
}

/**
 * The first moments of a quest, until the hunter answers the stick. The pact
 * window opens at once, or after a large monster's opening scene, or (a
 * delivery) not at all.
 */
async function awaitHunt(player: Player, pacts: Pacts): Promise<void> {
  while (player.world.place !== "town") {
    if (await paused(player)) return pacts(player);
    const from = player.world.hunter;
    await player.hold(0.5, [], [0, 1]);
    if (from && player.world.hunter && player.distance(from) > 20) break;
  }
  player.log("no pact window");
}

const away = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.z - b.z);

/** The nearest living monster in the hunter's area, at about their height. */
export function nearest({ hunter, monsters }: World): Unit | null {
  if (!hunter) return null;
  const here = monsters.filter(
    (m) => m.area === hunter.area && m.health > 0 && Math.abs(m.y - hunter.y) < 800,
  );
  return here.sort((a, b) => away(a, hunter) - away(b, hunter))[0] ?? null;
}

/** Counts the times a monster's health dropped, and says each in the log. */
export class Hits {
  count = 0;
  private readonly health = new Map<number, { kind: number; health: number }>();

  look(player: Player): void {
    for (const m of player.world.monsters) {
      const was = this.health.get(m.address);
      if (was && was.kind === m.kind && m.health < was.health && was.health > 0) {
        this.count++;
        player.log(`hit ${this.count}: em${m.kind} ${was.health} -> ${m.health} (area ${m.area})`);
      }
      this.health.set(m.address, { kind: m.kind, health: m.health });
    }
  }
}

export class Fight {
  readonly hits = new Hits();
  private closest = Infinity;
  private stalled = 0;

  /** One move at a monster: run in, or swing when in reach. */
  async step(player: Player, at: Unit): Promise<void> {
    const distance = player.distance(at);
    // A large monster's body keeps the hunter far from its middle.
    const reach = at.maxHealth > 500 ? 450 : 200;
    if (distance < this.closest - 40) {
      this.closest = distance;
      this.stalled = 0;
    } else this.stalled++;
    if (distance > reach && this.stalled < 8) {
      // Weapon drawn (action group 1) walks: put it away to run.
      if (distance > 900 && player.world.hunter!.group === 1) await player.press("square", 0.8);
      else await player.toward(at, { seconds: 0.3, buttons: distance > 600 ? ["rtrigger"] : [] });
    } else if (distance > reach * 2.5) {
      // Something's in the way: skip past it.
      const from = player.world.hunter!;
      const by = reach / distance;
      await player.teleport({
        x: at.x + (from.x - at.x) * by,
        y: Math.max(from.y, at.y) + 20,
        z: at.z + (from.z - at.z) * by,
      });
      await player.wait(0.5);
      this.reset();
    } else {
      // Turn to it with the swing.
      const button = player.pick(["triangle", "triangle", "triangle", "circle"] as const);
      await player.toward(at, { seconds: 0.2, buttons: [button] });
      await player.wait(0.3 + 0.5 * player.random());
      this.reset();
    }
    this.hits.look(player);
  }

  private reset(): void {
    this.closest = Infinity;
    this.stalled = 0;
  }

  /**
   * Fights whatever is in the area for `seconds`, or until the quest is left;
   * with nothing there, ambles about and swings now and then.
   */
  async for(player: Player, seconds: number): Promise<void> {
    const end = player.world.time + seconds;
    while (player.world.time < end && player.world.place === "quest") {
      const at = nearest(player.world);
      if (at) await this.step(player, at);
      else if (player.chance(0.25)) {
        await player.press(player.pick(["triangle", "circle", "square"] as const), 0.8);
      } else {
        const angle = player.random() * 2 * Math.PI;
        const from = player.world.hunter!;
        const to = { x: from.x + 1000 * Math.sin(angle), z: from.z + 1000 * Math.cos(angle) };
        for (let k = 0; k < 4; k++) await player.toward(to, { seconds: 0.25 });
      }
    }
  }
}

/** Goes round a quest's areas, always to the one least often visited. */
export class Tour {
  /** Large monsters stood beside so far, by address. */
  private readonly met = new Set<number>();
  private readonly visits = new Map<number, number>();

  /** The next area, making for a large monster not met yet, where most of what goes wrong is. */
  async hunt(player: Player): Promise<void> {
    const { hunter, monsters } = player.world;
    const large = monsters.filter((m) => isLarge(m) && m.health > 0);
    for (const m of large) if (m.area === hunter?.area) this.met.add(m.address);
    await this.next(player, large.find((m) => !this.met.has(m.address))?.area);
  }

  /** Through the exit to the least-visited area, or to `wanted` if one leads there. */
  async next(player: Player, wanted?: number): Promise<void> {
    const { hunter, place } = player.world;
    // Every way out of here passes some time, or a bot's loop could spin.
    if (place !== "quest" || !hunter) return void (await player.wait(0.5));
    if (!this.visits.has(hunter.area)) this.visits.set(hunter.area, 1);
    const ways = await exits(player);
    // Some camps and arenas list no exit: walk about, in case there's a way.
    if (!ways.length) {
      const angle = player.random() * 2 * Math.PI;
      const to = { x: hunter.x + 2000 * Math.sin(angle), z: hunter.z + 2000 * Math.cos(angle) };
      for (let k = 0; k < 6; k++) await player.toward(to, { seconds: 0.3, buttons: ["rtrigger"] });
      return;
    }
    const seen = (to: number) => this.visits.get(to) ?? 0;
    const least = Math.min(...ways.map((w) => seen(w.to)));
    const exit =
      ways.find((w) => w.to === wanted) ?? player.pick(ways.filter((w) => seen(w.to) === least));
    this.visits.set(exit.to, seen(exit.to) + 1);
    const world = await leave(player, exit);
    const now = world.hunter?.area;
    player.log(
      `area ${hunter.area} -> ${exit.to}, now ${now ?? world.place} (visit ${seen(exit.to)})`,
    );
  }
}
