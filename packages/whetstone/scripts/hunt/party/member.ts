/**
 * One hunter of a party: its game, and what a player does with it, as named
 * steps. A step waits for what it's after to show in the game's memory, and
 * throws `Stuck` naming it when it doesn't come, so a script fails at the step
 * that went wrong.
 */
import { AT, GAME } from "../layout.js";
import type { Button, Psp } from "../psp.js";
import { isPointer } from "../world.js";
import { type Clock, TICK } from "./clock.js";
import * as game from "./game.js";

/** A step whose end never came. */
export class Stuck extends Error {}

export interface Place {
  x: number;
  y: number;
  z: number;
  /** The way to face, in degrees; left as it is without one. */
  facing?: number;
}

/** The way a hunter faces, and the way they turn back to. */
const YAWS = [0x1f4, 0x320];

/** The village's door to the hall, the hall's Item Box and its desks. */
const HALL_DOOR = { x: 9126, y: -700, z: 9130 };
const ITEM_BOX = { x: 5150, y: 5, z: 4620 };
/** The Low Rank desk. */
const DESK = { x: 4110, y: 4, z: 5555, facing: 270 };
const BOARD = { x: 4546, y: 0, z: 4600, facing: 180 };
const GATE = { x: 5380, y: 5, z: 4520 };
/** The crate that is the hall's smithy, and the way back to the village. */
const CRATE = { x: 5276, y: 5, z: 5565 };
const HALL_EXIT = { x: 4340, y: 5, z: 5760 };
const HALL = 0x55;
const NOWHERE = 0xffff;

/** The town object's state: what has the hunter's attention. */
const WALKING = 0;
const AT_BOARD = 1;
const AT_DESK = 2;
/**
 * The row the desk's list is on: from 0 at 1★ to 4 at 5★, Urgent Quest and
 * Event Quest. It has them all from the start, greyed until they're reached.
 */
const DESK_LEVEL = 0x9ebe;
const EVENT_QUEST = 6;
const HALL_LIST = 38;
/** Select Destination, and the list of halls opened from it in a hall. */
const DESTINATIONS = 56;
const AT_SMITHY = 11;
/** The smithy's object in it (blob/game.h): its step, its menus' rows, and its viewer's state. */
const SMITHY = 0x40;
const SMITHY_STEP = SMITHY + 0x21;
const SMITHY_MENU1 = SMITHY + 0x24;
const SMITHY_VIEWER = SMITHY + 0x2b;
const STEP = { menu1: 1, menu2: 2, parts: 3, list: 6 } as const;
/** The Item Box menu's object in it: its row, whether one is open, that row's step, the grid's cell. */
const MENU = 0xa888;
const MENU_ROW = MENU + 0x36;
const MENU_OPEN = MENU + 0x38;
const MENU_CELL = MENU + 0x42;
const CHANGE_EQUIPMENT = 3;
const LAYERED_ARMOR = 7;
const GRID_WIDTH = 10;
/** The Wardrobe's views (blob/wardrobe.c): its list, and asking before a look is replaced. */
const VIEW_LIST = 0;
const LOOKS_A_PAGE = 8;

/** A piece of equipment: its box type (5 melee, 6 ranged, 0-4 legs to waist) and ID. */
export type Item = readonly [kind: number, id: number];

/** The save's round its pacts are dealt from (quest.ts). */
const PACT_ROUND_AT = game.SAVE + 0x666e0 + 3688;
const ELITE_ROUND_AT = game.SAVE + 0x666e0 + 3676;
/** pact.c's OPEN, and the size of its rf_offer. */
const PACT_OPEN = 3;
const OFFER_BYTES = 12;
/** `cards` in struct rf_vote: after its head, 8 votes and 8 names of 8 UTF-16 units. */
const VOTE_CARDS = 16 + 8 + 8 * 8 * 2;

/** `left` in it, in frames. */
const VOTE_LEFT = 6;
/** The cutscene playing, in the quest's cutscene object; 0 for none. */
const CUTSCENE_PLAYING = 0x88;

/**
 * Where a quest is in the desk's lists: its level, named as the desk opens at
 * the one the save last looked at, and the presses left from that level's
 * first quest (0), round to its last. Or the first Event Quest.
 */
export type Posted =
  { stars: number; left?: number } | { event: true; right?: number; left?: number };

/**
 * The hunt posted when a test names none: Tigrex on EU, and on FUComplete's
 * save, which JP borrows and which has no 5★ yet, 3★'s last. Not a level's
 * first by itself: most start with a gathering run, which has no pacts and is
 * cleared, two minutes later, when its time runs out.
 */
const HUNT: Posted = GAME === "eu" ? { stars: 5 } : { stars: 3, left: 1 };

/** A pact card, as a game has it. */
export interface Pact {
  penalty: number;
  reward: number;
  value: number;
  /** It pays what the host's disc said, `amount` and `zenny`, not what this hunter's own would. */
  hosts: boolean;
  amount: number;
  zenny: number;
}

/** What a card pays as the discs send it: `struct rf_vote_card` (blob/rf.h). */
export interface DealtPact {
  penalty: number;
  reward: number;
  type: number;
  amount: number;
  id: number;
  zenny: number;
}

export class Member {
  constructor(
    readonly psp: Psp,
    readonly index: number,
    readonly name: string,
    private readonly clock: Clock,
    private readonly note: (line: string) => void,
    /** The blob's variables by name, "wardrobe.c cursor". */
    private readonly variables: ReadonlyMap<string, number>,
  ) {}

  log(line: string): void {
    this.note(`${this.name}: ${line}`);
  }

  wait(seconds: number): Promise<void> {
    return this.clock.wait(seconds);
  }

  /** Waits for `test`, a look a tick; throws `Stuck` with `what` after `seconds`. */
  async until(what: string, test: () => Promise<boolean>, seconds = 10): Promise<void> {
    const end = this.clock.now + seconds;
    while (!(await test())) {
      if (this.clock.now >= end) throw new Stuck(`${this.name}: no ${what} in ${seconds} s`);
      await this.wait(TICK);
    }
  }

  async press(button: Button, after = 0.2): Promise<void> {
    await this.psp.hold(button);
    await this.wait(TICK);
    await this.psp.hold();
    await this.wait(after);
  }

  /** Presses `button` until `test` holds: for a press the game may not be ready to take. */
  async pressUntil(
    button: Button,
    what: string,
    test: () => Promise<boolean>,
    { seconds = 15, every = 1 } = {},
  ): Promise<void> {
    const end = this.clock.now + seconds;
    while (!(await test())) {
      if (this.clock.now >= end) {
        throw new Stuck(`${this.name}: no ${what} after ${seconds} s of ${button}`);
      }
      await this.press(button, 0);
      const next = this.clock.now + every;
      while (this.clock.now < next && !(await test())) await this.wait(TICK);
    }
  }

  async stick(x: number, y: number, seconds: number): Promise<void> {
    await this.psp.stick(x, y);
    await this.wait(seconds);
    await this.psp.stick(0, 0);
  }

  async byte(at: number): Promise<number> {
    return (await this.psp.read(at, 1))[0]!;
  }

  /** A variable of the blob's, by its file and name: "wardrobe.c cursor". */
  variable(name: string): number {
    const at = this.variables.get(name);
    if (at === undefined) throw new Error(`The blob on this disc has no ${name}.`);
    return at;
  }

  view(): Promise<game.GameView> {
    return game.viewOf(this.psp, this.name);
  }

  async area(): Promise<number> {
    const unit = await game.ownUnit(this.psp);
    return unit ? (await this.psp.read(unit + 0x29a, 2)).readUInt16LE(0) : 0xffff;
  }

  /** Puts the hunter somewhere in its area. */
  async stand({ x, y, z, facing }: Place): Promise<void> {
    const unit = await game.ownUnit(this.psp);
    if (!unit) throw new Stuck(`${this.name}: no hunter to move`);
    const place = Buffer.alloc(12);
    [x, y, z].forEach((v, k) => place.writeFloatLE(v, 4 * k));
    for (const at of [0x40, 0x200, 0x210]) await this.psp.write(unit + at, place);
    if (facing !== undefined) {
      const yaw = Buffer.alloc(2);
      yaw.writeUInt16LE(Math.round((facing / 360) * 0x10000) & 0xffff);
      for (const at of YAWS) await this.psp.write(unit + at, yaw);
    }
    await this.wait(0.3);
  }

  // --- The town. ---

  private async town(offset = 0): Promise<number> {
    const town = await game.townObject(this.psp);
    return town ? this.byte(town + offset) : -1;
  }

  async walking(): Promise<boolean> {
    return (await this.town()) === WALKING && !!(await game.ownUnit(this.psp));
  }

  async inHall(): Promise<boolean> {
    return (await this.area()) === HALL;
  }

  /** From the village to the list of halls. It opens before the net is up. */
  async openHalls(): Promise<void> {
    await this.stand(HALL_DOOR);
    await this.pressUntil("circle", "list of halls", async () => (await this.town()) === HALL_LIST);
  }

  /** From the village to the list of halls with the halls in it, as a rule with the network still at its scan: the seconds from the press. */
  async listsHalls(): Promise<number> {
    await this.openHalls();
    const began = this.now;
    // hall-entry.c counts down what's left of the scan as it lists them.
    const left = this.variable("hall-entry.c scan_left");
    let scanning = false;
    await this.until(
      "halls to pick",
      async () => {
        if ((await this.psp.u32(left)) > 0) return true;
        const was = scanning;
        scanning = await game.scanningHalls(this.psp);
        return was && !scanning; // the game's own way, for a list that came late
      },
      10,
    );
    return this.now - began;
  }

  /** From the list of halls back to the village. */
  async closesHalls(): Promise<void> {
    await this.pressUntil("circle", "village", async () => (await this.town()) !== HALL_LIST, {
      every: 3,
    });
    await this.until("walk in the village", () => this.walking(), 10);
  }

  /** From the village into the first online Gathering Hall. */
  async joinHall(): Promise<void> {
    await this.openHalls();
    // The list opens before the net is up, and takes no press until it is.
    await this.pressUntil(
      "cross",
      "hall",
      async () => (await this.area()) === HALL && (await this.walking()),
      { seconds: 40, every: 5 },
    );
    this.log("in the hall");
  }

  /** From the list of halls into the first: the seconds from the press that picks it. */
  async entersHall(): Promise<number> {
    await this.pressUntil("cross", "hall picked", () => game.connectingToHall(this.psp), {
      seconds: 40,
      every: 0.5,
    });
    const began = this.now;
    await this.until(
      "the hall",
      async () => (await this.area()) === HALL && (await this.walking()),
      40,
    );
    this.log("in the hall");
    return this.now - began;
  }

  /** Waits until this game has loaded everyone. */
  async seesAll(hunters: number, seconds = 40): Promise<void> {
    await this.until(
      `sight of all ${hunters}`,
      async () => {
        const { hunters: seen } = await this.view();
        return seen.length === hunters && seen.every((h) => h.unit && h.files.every((f) => f));
      },
      seconds,
    );
  }

  // --- The Item Box. ---

  /** Puts equipment in the box, slot by slot from the first. */
  async give(items: readonly Item[]): Promise<void> {
    const box = Buffer.alloc(items.length * game.SLOT);
    items.forEach(([kind, id], k) => {
      box[k * game.SLOT] = 1;
      box[k * game.SLOT + 1] = kind;
      box.writeUInt16LE(id, k * game.SLOT + 2);
    });
    await this.psp.write(game.BOX, box);
  }

  /** Writes a look into the save, as registering it would: armor IDs from the legs to the waist, and a weapon. */
  async plantLook(
    k: number,
    [legs, head, chest, arms, waist]: readonly number[],
    [kind, id]: Item,
  ): Promise<void> {
    const look = Buffer.alloc(10);
    [legs, head, chest, arms, waist].forEach((id, p) => look.writeUInt16LE(id!, p * 2));
    await this.psp.write(game.lookAt(k), look);
    const weapon = Buffer.alloc(2);
    weapon.writeUInt16LE((kind << 12) | id);
    await this.psp.write(game.LOOK_WEAPONS + k * 2, weapon);
  }

  /** Moves a cursor with `buttons` until it's at `to`. */
  private async steer(
    what: string,
    to: number,
    at: () => Promise<number>,
    by: (from: number) => Button,
  ) {
    for (let presses = 0; ; presses++) {
      const from = await at();
      if (from === to) return;
      if (presses > 60) throw new Stuck(`${this.name}: ${what} is at ${from}, never got to ${to}`);
      await this.press(by(from), 0.1);
    }
  }

  /** Opens the hall's Item Box at one of its rows. */
  private async openBox(row: number): Promise<void> {
    await this.stand(ITEM_BOX);
    await this.pressUntil("square", "Item Box", async () => (await this.town()) > 0);
    await this.wait(0.5);
    await this.steer(
      "the box's row",
      row,
      () => this.town(MENU_ROW),
      () => "down",
    );
    await this.pressUntil("cross", "open row", async () => (await this.town(MENU_OPEN)) === 1);
  }

  /** Opens START → Whetstone in the village at `row`, the address of its `rf_setting`, on the tab `tab` (rf.h's RF_GROUP_*). */
  async openSetting(tab: number, row: number): Promise<void> {
    // menu.c's `menus`: the village's cursor, and Whetstone's row, the last of its two pages of seven.
    const [CURSOR, WHETSTONE, PAGE] = [0x111c, 13, 7];
    const cursor = (await this.psp.u32(AT.hud)) + CURSOR;
    const hud = this.variable("menu.c hud");
    await this.press("start", 1);
    await this.steer(
      "START's row",
      WHETSTONE,
      () => this.byte(cursor),
      (from) => (from < PAGE ? "right" : "down"),
    );
    await this.pressUntil("cross", "Whetstone window", async () => (await this.psp.u32(hud)) !== 0);
    await this.steer(
      "its tab",
      tab,
      () => this.byte(this.variable("menu.c tab")),
      () => "ltrigger",
    );
    await this.steer(
      "its row",
      row,
      async () =>
        this.psp.u32(
          this.variable("menu.c shown_tab") + 4 * (await this.byte(this.variable("menu.c row"))),
        ),
      () => "down",
    );
  }

  /** Backs out of whatever is open. */
  async closeMenus(): Promise<void> {
    await this.pressUntil("circle", "way out of the menu", () => this.walking(), { every: 0.6 });
  }

  private async wears([kind, id]: Item): Promise<boolean> {
    return (await this.view()).worn.includes(`${kind}:${id}`);
  }

  /** Puts on the equipment in a box slot of the grid's first page, through Change Equipment. */
  async equip(slot: number): Promise<void> {
    const raw = await this.psp.read(game.BOX + slot * game.SLOT, 4);
    const item: Item = [raw[1]!, raw.readUInt16LE(2)];
    if (!raw[0]) throw new Error(`${this.name}: box slot ${slot} is empty`);
    await this.openBox(CHANGE_EQUIPMENT);
    await this.wait(0.5);
    await this.pressUntil(
      "cross",
      "equipment grid",
      async () => (await this.town(MENU_OPEN + 1)) === 1,
    );
    await this.wait(0.5);
    await this.steer(
      "the grid's cell",
      slot,
      () => this.town(MENU_CELL),
      (from) => {
        const [down, right] = [Math.floor(slot / GRID_WIDTH), slot % GRID_WIDTH];
        if (from % GRID_WIDTH !== right) return from % GRID_WIDTH < right ? "right" : "left";
        return Math.floor(from / GRID_WIDTH) < down ? "down" : "up";
      },
    );
    // Already on, a press would take it off.
    await this.pressUntil("cross", `${item.join(":")} on`, () => this.wears(item), { every: 2 });
    this.log(`puts on ${item.join(":")}`);
    await this.closeMenus();
  }

  // --- The hall's smithy. ---

  /** Opens it at a row of its first menu: 0 Weaponcraft, 1 Armorcraft. */
  private async openSmithy(row: number): Promise<void> {
    await this.stand(CRATE);
    await this.pressUntil("square", "smithy", async () => (await this.town()) === AT_SMITHY);
    await this.until("smithy's menu", () => this.smithyAt("menu1"));
    await this.wait(0.5);
    await this.steer(
      "the smithy's row",
      row,
      () => this.town(SMITHY_MENU1),
      () => "down",
    );
    await this.pressUntil("cross", "second menu", () => this.smithyAt("menu2"));
    await this.wait(0.5);
  }

  async smithyAt(step: keyof typeof STEP): Promise<boolean> {
    return (await this.town(SMITHY_STEP)) === STEP[step];
  }

  /** Create Armor's list of its first part. */
  async openArmorList(): Promise<void> {
    await this.openSmithy(1);
    await this.pressUntil("cross", "armor's parts", () => this.smithyAt("parts"));
    await this.wait(0.5);
    await this.pressUntil("cross", "armor list", () => this.smithyAt("list"));
    this.log("is at the smithy's armor");
  }

  /** The Weapon Tree, with □ pressed on its first weapon. */
  async openWeaponView(): Promise<void> {
    await this.openSmithy(0);
    await this.press("cross", 1);
    await this.press("square", 1);
    this.log("is in the Weapon Tree");
  }

  /** From the armor list to its parts, or back: each has the game free the viewer's files. */
  async crossArmorList(): Promise<void> {
    if (await this.smithyAt("list")) await this.press("circle", 0);
    else if (await this.smithyAt("parts")) await this.press("cross", 0);
  }

  /** Whether the smithy shows a model. */
  async previews(): Promise<boolean> {
    return (await this.town()) === AT_SMITHY && (await this.town(SMITHY_VIEWER)) === 0;
  }

  /** Whether this game has the hall's second hunter, whose files the smithy's previews would take. */
  async hasSecond(): Promise<boolean> {
    return !!(await game.units(this.psp))[1];
  }

  /** Whether the hunter of unit `n` is on their way here. */
  arriving(n: number): Promise<boolean> {
    return game.arriving(this.psp, n);
  }

  /** From inside a hall to the list of halls, by the exit's Select Destination. */
  async openHallsInside(): Promise<void> {
    await this.stand(HALL_EXIT);
    await this.pressUntil(
      "triangle",
      "Select Destination",
      async () => (await this.town()) === DESTINATIONS,
    );
    await this.wait(0.5);
    // Home, the Farm, the Kitchen, the Offline Gathering Hall, then the Online one.
    for (let k = 0; k < 4; k++) await this.press("down");
    await this.press("cross");
  }

  /** With the list of halls open in a hall, on that hall: into the one below it. */
  async toNextHall(): Promise<void> {
    await this.press("down", 0.5);
    await this.pressUntil("cross", "way out", async () => !(await this.inHall()), { every: 3 });
    await this.until("next hall", async () => (await this.inHall()) && (await this.walking()), 40);
    this.log("in the next hall");
  }

  /** The hunters the list of halls says are in one (hall-marks.c), from what it has now; none if that's out of date. */
  async hallHunters(hall: number): Promise<string[]> {
    const STALE = 1;
    if ((await this.byte(this.variable("hall-marks.c source"))) === STALE) return [];
    const count = await this.byte(this.variable("hall-marks.c count") + hall);
    const names = await this.psp.read(this.variable("hall-marks.c names") + hall * 128, 128);
    return Array.from({ length: count }, (_, k) =>
      names.toString("utf16le", k * 16, k * 16 + 16).replace(/\0.*$/s, ""),
    );
  }

  /** From the hall to the village. */
  async leaveHall(): Promise<void> {
    await this.stand(HALL_EXIT);
    // Exit or Select Destination: the first asks for nothing more.
    await this.pressUntil("square", "village", async () => (await this.area()) !== HALL, {
      seconds: 20,
      every: 3,
    });
    await this.until("walk in the village", () => this.walking(), 30);
    this.log("is out of the hall");
  }

  // --- Items in a quest. ---

  /** Fills the pouch, slot by slot from the first, with `count` of each: before the quest. */
  async pack(items: readonly number[], count: number): Promise<void> {
    const pouch = Buffer.alloc(items.length * 4);
    items.forEach((item, k) => {
      pouch.writeUInt16LE(item, k * 4);
      pouch.writeUInt16LE(count, k * 4 + 2);
    });
    await this.psp.write(game.POUCH, pouch);
  }

  /** The address here of `other`'s unit, or this hunter's own. */
  private async unitOf(other: Member): Promise<number> {
    const unit = await game.unitOf(this.psp, await other.psp.read(game.HUNTER_ID, 8));
    if (!unit) throw new Stuck(`${this.name}: ${other.name} isn't here`);
    return unit;
  }

  /** Gives `other` one skill on this game, as its gear would, or none: its tree and what's active. */
  async givesSkill(other: Member, tree: number, skill: number): Promise<void> {
    const unit = await this.unitOf(other);
    await this.psp.write(unit + 0x634, Buffer.from([tree, 0, 0, 0, 0, 0]));
    await this.psp.write(unit + 0x676, Buffer.from([skill, 0, 0, 0, 0, 0]));
  }

  /** A u16 of this hunter's own unit. */
  async own16(at: number): Promise<number> {
    return (await this.psp.read((await this.unitOf(this)) + at, 2)).readUInt16LE(0);
  }

  async setOwn16(at: number, value: number): Promise<void> {
    const raw = Buffer.alloc(2);
    raw.writeUInt16LE(value);
    await this.psp.write((await this.unitOf(this)) + at, raw);
  }

  /** Whether this game's HUD has shown a line, or is about to. */
  async noticed(line: number): Promise<boolean> {
    return (await game.notices(this.psp)).includes(line);
  }

  /** Uses the item in a pouch slot, with the weapon away, and waits out the pose. */
  async use(slot: number): Promise<void> {
    await this.setOwn16(0x648, slot);
    await this.wait(0.3);
    await this.press("square", 7);
    this.log(`uses pouch slot ${slot}`);
  }

  // --- Bad connections, for the online features' shared socket (blob/net-share.c). ---
  // Both last only until it opens again, as when the net restarts: check that they held.

  /** Nothing `other` says there is heard here: it's dropped as this game's own, by its MAC. */
  async deafTo(other: Member): Promise<void> {
    const own = "net-share.c rf_net_own_mac";
    const mac = await other.psp.read(other.variable(own), 6);
    await this.psp.write(this.variable(own), mac);
    this.log(`no longer hears ${other.name}`);
  }

  /** The weapon this game's record has for `other`, `kind:id`: what it last heard of. */
  async weaponOf(other: Member): Promise<string | undefined> {
    const id = (await other.view()).hunters.find((h) => h.own)?.id;
    return (await this.view()).hunters.find((h) => h.id === id)?.record[0];
  }

  /** The socket is lost, and can't be opened again while its port stays taken: by the one lost. */
  async losesSocket(): Promise<void> {
    await this.psp.write(this.variable("net-share.c rf_net_sock"), Buffer.alloc(4, 0xff));
    this.log("has no socket");
  }

  async hasSocket(): Promise<boolean> {
    const socket = await this.psp.read(this.variable("net-share.c rf_net_sock"), 4);
    return socket.readInt32LE(0) >= 0;
  }

  private async openLooks(k: number): Promise<void> {
    await this.openBox(LAYERED_ARMOR);
    await this.wait(0.3);
    const cursor = this.variable("wardrobe.c cursor");
    await this.steer(
      "the look",
      k,
      () => this.psp.u32(cursor),
      (from) => {
        if (Math.floor(from / LOOKS_A_PAGE) !== Math.floor(k / LOOKS_A_PAGE)) return "right";
        return from < k ? "down" : "up";
      },
    );
  }

  /** Wears look `k` (from 0), or with it on already, takes it off. */
  async wearLook(k: number): Promise<void> {
    const before = await this.byte(game.LOOK_WORN);
    const after = before === k + 1 ? 0 : k + 1;
    await this.openLooks(k);
    await this.pressUntil(
      "cross",
      `look ${after}`,
      async () => (await this.byte(game.LOOK_WORN)) === after,
      { every: 2 },
    );
    this.log(after ? `wears look ${after}` : "takes the look off");
    await this.closeMenus();
  }

  /** Registers what's worn as look `k`. */
  async registerLook(k: number): Promise<void> {
    const worn = (await this.view()).worn.slice(1).map((g) => Number(g.split(":")[1] ?? 0));
    const registered = async () => {
      const raw = await this.psp.read(game.lookAt(k), 10);
      return worn.every((id, p) => raw.readUInt16LE(p * 2) === id);
    };
    await this.openLooks(k);
    await this.press("triangle", 0.5);
    if ((await this.psp.u32(this.variable("wardrobe.c view"))) !== VIEW_LIST)
      await this.press("cross", 0.5);
    await this.until(`look ${k + 1} registered`, registered, 3);
    this.log(`registers look ${k + 1}`);
    await this.closeMenus();
  }

  // --- Quests. ---

  private async status(): Promise<number> {
    return (await this.view()).hunters.find((h) => h.own)?.status ?? 0;
  }

  private async hasQuest(): Promise<boolean> {
    return (await this.status()) >= game.STATUS.onQuest;
  }

  onQuest(): Promise<boolean> {
    return this.hasQuest();
  }

  /** The party's clock. */
  get now(): number {
    return this.clock.now;
  }

  /**
   * Posts a quest for four hunters: `HUNT`, the one given, or the first Event Quest.
   */
  async postQuest(quest: Posted = HUNT): Promise<void> {
    const event = "event" in quest;
    const row = event ? EVENT_QUEST : quest.stars - 1;
    const left = quest.left ?? 0;
    const right = event ? (quest.right ?? 0) : 0;
    await this.stand(DESK);
    await this.pressUntil("cross", "quest desk", async () => (await this.town()) === AT_DESK);
    await this.wait(1.5);
    // Welcome, level, "Here are", quest, fee, recruit: then the recruiting page's Confirm.
    await this.press("cross", 1.5);
    await this.steer(
      "the desk's level",
      row,
      () => this.town(DESK_LEVEL),
      (from) => (from < row ? "down" : "up"),
    );
    await this.wait(0.5);
    // The board reads the save before it lists Event Quests.
    await this.press("cross", event ? 5 : 1.5);
    await this.press("cross", 1.5);
    for (let k = 0; k < left; k++) await this.press("left", 0.5);
    for (let k = 0; k < right; k++) await this.press("right", 0.5);
    for (let k = 0; k < 3; k++) await this.press("cross", 1.5);
    for (let k = 0; k < 3; k++) await this.press("down", 0.2);
    await this.pressUntil("cross", "quest posted", () => this.hasQuest(), { every: 1.5 });
    await this.pressUntil("cross", "end of the desk's talk", () => this.walking());
    this.log("posts a quest");
  }

  /** Opens the board, at its list of posted quests. With `none` posted, what it asks first starts on the Request Board. */
  async openBoard({ none = false } = {}): Promise<void> {
    await this.stand({ ...BOARD, x: BOARD.x + (this.index - 2) * 60 });
    // The board asks first: Join Posted Quest, or the Request Board.
    await this.press("square", 1.5);
    if (none) await this.press("up", 0.5);
    await this.pressUntil("cross", "quest board", async () => (await this.town()) === AT_BOARD, {
      every: 1.5,
    });
  }

  /** Takes the one quest on the board. */
  async joinQuest(): Promise<void> {
    await this.openBoard();
    await this.takesQuest();
  }

  /** From the open board to walking about with its quest taken. */
  async takesQuest(): Promise<void> {
    await this.pressUntil("cross", "quest joined", () => this.hasQuest(), { every: 1.5 });
    await this.pressUntil("cross", "end of the board's talk", () => this.walking());
    this.log("joins the quest");
  }

  /** Gives up the quest taken, at the desk: "cancel the quest?", Yes. */
  async dropsQuest(): Promise<void> {
    await this.stand(DESK);
    await this.pressUntil("cross", "quest desk", async () => (await this.town()) === AT_DESK);
    await this.pressUntil("cross", "quest dropped", async () => !(await this.hasQuest()), {
      every: 1.5,
    });
    await this.closeMenus();
    this.log("drops the quest");
  }

  /** Ready at the gate, for the host to depart. */
  async ready(): Promise<void> {
    await this.stand({ ...GATE, x: GATE.x + this.index * 15 });
    await this.pressUntil(
      "square",
      "ready mark",
      async () => (await this.status()) === game.STATUS.ready,
      { every: 2 },
    );
    this.log("is ready");
  }

  /** The host's departure, once the others are ready. */
  async depart(): Promise<void> {
    await this.stand(GATE);
    await this.until(
      "sight of everyone ready",
      async () => (await this.view()).hunters.every((h) => h.own || h.status === game.STATUS.ready),
      20,
    );
    await this.press("square", 1.5);
    await this.pressUntil("cross", "departure", async () => (await this.area()) !== HALL, {
      every: 4,
    });
    this.log("departs");
  }

  /** Has this hunter's elites rolled in a round of its own, as a save of its own would. */
  async eliteRound(round: number): Promise<void> {
    const raw = Buffer.alloc(4);
    raw.writeUInt32LE(round);
    await this.psp.write(ELITE_ROUND_AT, raw);
  }

  /** Has this hunter's pacts dealt from a round of its own (quest.ts), as a save of its own would. */
  async dealFrom(round: number): Promise<void> {
    const raw = Buffer.alloc(4);
    raw.writeUInt32LE(round);
    await this.psp.write(PACT_ROUND_AT, raw);
  }

  /** Whether a cutscene plays, which the game hides the HUD for. */
  async inCutscene(): Promise<boolean> {
    const cutscenes = await this.psp.u32(AT.cutscenes);
    return isPointer(cutscenes) && (await this.psp.u32(cutscenes + CUTSCENE_PLAYING)) !== 0;
  }

  /** Whether this game has asked the server for the quest's vote on its pacts. */
  async asksForPacts(): Promise<boolean> {
    return (await this.byte(this.variable("pact-vote.c asking"))) !== 0;
  }

  /** The seconds the open vote has left. */
  async voteLeft(): Promise<number> {
    const raw = await this.psp.read(this.variable("pact-vote.c vote") + VOTE_LEFT, 2);
    return raw.readUInt16LE(0) / 30;
  }

  /** Waits for the Hunter's Pact window. */
  async seesPacts(): Promise<void> {
    const state = this.variable("pact.c state");
    await this.until("pact window", async () => (await this.byte(state)) === PACT_OPEN, 90);
    this.log("sees the pacts");
  }

  /** The window's three cards: `struct rf_offer`s (blob/pact.c). */
  async pacts(): Promise<Pact[]> {
    const raw = await this.psp.read(this.variable("pact.c offer"), 3 * OFFER_BYTES);
    return [0, 1, 2].map((k) => {
      const at = k * OFFER_BYTES;
      return {
        penalty: raw[at]!,
        reward: raw[at + 1]!,
        value: raw.readUInt16LE(at + 2),
        hosts: raw[at + 4] === 1,
        amount: raw[at + 5]!,
        zenny: raw.readUInt32LE(at + 8),
      };
    });
  }

  /** The cards as this host sends them. */
  dealt(): Promise<DealtPact[]> {
    return this.cardsAt(this.variable("pact-vote.c dealt"));
  }

  /** The host's cards as the server handed them on. */
  heard(): Promise<DealtPact[]> {
    return this.cardsAt(this.variable("pact-vote.c vote") + VOTE_CARDS);
  }

  private async cardsAt(at: number): Promise<DealtPact[]> {
    const raw = await this.psp.read(at, 3 * OFFER_BYTES);
    return [0, 1, 2].map((k) => {
      const card = k * OFFER_BYTES;
      return {
        penalty: raw[card]!,
        reward: raw[card + 1]!,
        type: raw[card + 2]!,
        amount: raw[card + 3]!,
        id: raw.readUInt16LE(card + 4),
        zenny: raw.readUInt32LE(card + 8),
      };
    });
  }

  /** Takes the first card and seals, from the window as it opens. */
  async sealFirstPact(): Promise<void> {
    await this.press("cross", 0.5);
    await this.press("down", 0.5);
    await this.press("cross", 0);
    this.log("seals the pact");
  }

  /** Waits until this game's quest has loaded, with all of `hunters` in it: its pacts may be on offer. */
  async loads(hunters: number, seconds = 60): Promise<void> {
    await this.until(
      "quest",
      async () => {
        const area = await this.area();
        return area !== HALL && area !== NOWHERE;
      },
      seconds,
    );
    await this.seesAll(hunters);
  }

  /** Waits until this game stands in the quest with all of `hunters` loaded. */
  async arrives(hunters: number): Promise<void> {
    await this.loads(hunters);
    // The Hunter's Pacts are offered first, and the quest's clock stands still until they go.
    const time = async () => (await this.psp.read(game.QUEST_TIME, 4)).readInt32LE(0);
    const start = await time();
    await this.until("running quest clock", async () => (await time()) < start - 30, 40);
    this.log("is in the quest");
  }

  /** Lets the quest's time run out, and goes back to the hall. */
  async runOutOfTime(): Promise<void> {
    const second = Buffer.alloc(4);
    second.writeInt32LE(30);
    await this.psp.write(game.QUEST_TIME, second);
    await this.pressUntil(
      "cross",
      "hall after the quest",
      async () => (await this.area()) === HALL && (await this.walking()),
      { seconds: 90, every: 1 },
    );
    this.log("is back in the hall");
  }
}
