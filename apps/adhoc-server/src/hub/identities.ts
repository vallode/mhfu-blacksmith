import { addressKey } from "../link.js";
import { STAND_IN_NICKNAME, vouched } from "../names.js";
import type { PeerHunter } from "../peer-wire.js";
import { fieldText, NICKNAME_LEN } from "../protocol.js";
import { Conn, who } from "./conn.js";
import { VOUCH_MS } from "./constants.js";
import type { HubCore } from "./core.js";
import { remember } from "./maps.js";

/** Told to a player who shows as someone else for using a protected name (names.ts). */
export const NAME_TAKEN = "Others see you as Hunter: that name is a team member's";

/** ... once they've been in the group this long: a name's owner has proven it by then. */
export const NAME_TAKEN_MS = 30_000;

/** ... and once in this long. */
export const NAME_TAKEN_EVERY_MS = 60 * 60 * 1000;

/** Who a MAC was last proven to be, and where from and when (VOUCH_MS). */
export interface Vouch {
  hunter: string;
  addr?: string;
  at: number;
}

/**
 * Which linked hunter each player has proven to be (link.ts), and so which names they may go by
 * (names.ts).
 */
export class Identities {
  /** Each MAC's last proven hunter, and where it was proven from and when (VOUCH_MS). */
  readonly vouches = new Map<string, Vouch>();
  /**
   * Counts every change to who a login or relay socket is proven to be, or to a hunter's account:
   * whether a name may be shown, worked out before one, may no longer be so.
   */
  proofs = 0;
  /** When each player was last told NAME_TAKEN. */
  readonly nameTold = new Map<string, number>();
  /** Without a linker: proven hunters, as the home server told of them. */
  readonly hunters = new Map<string, PeerHunter>();

  constructor(private readonly hub: HubCore) {}

  /** Whether a player may go by this name (names.ts); of a relay socket, by what was proven over it. */
  mayUse(conn: Conn, name: string): boolean {
    const { names } = this.hub.options;
    if (!names || names.allows(name, undefined)) return true;
    const hunter = conn.hunter ?? this.vouchedHunter(conn);
    return hunter !== undefined && names.allows(name, this.hunterOf(hunter).account);
  }

  /** What a hunter's link says of it, or on another server than the home, what that said. */
  hunterOf(id: string): PeerHunter {
    const { linker } = this.hub.options;
    if (!linker) return this.hunters.get(id) ?? { id };
    return { id, discordName: linker.discordName(id), account: linker.accountOf(id) };
  }

  /** The hunter this login's MAC and address were last proven to be, for its name and port only (VOUCH_MS). */
  vouchedHunter(conn: Conn): string | undefined {
    const last = this.vouches.get(conn.mac!);
    if (!last || last.addr === undefined || addressKey(last.addr) !== conn.addrKey)
      return undefined;
    return this.hub.now() - last.at < VOUCH_MS ? last.hunter : undefined;
  }

  /** A player's PPSSPP nickname as the others may see it. */
  nickname(conn: Conn): Uint8Array {
    const mine = this.mayUse(conn, fieldText(conn.name!, 0, NICKNAME_LEN));
    return mine ? conn.name! : STAND_IN_NICKNAME;
  }

  /** A packet from a player's PDP socket, its hunter's name as the others may see it. */
  vouched(conn: Conn, payload: Uint8Array): Uint8Array {
    if (!this.hub.options.names) return payload;
    return vouched(payload, (name, mac) => {
      // Only the login from this socket's address: another's proof isn't theirs.
      const owner = this.hub.sessions.voiceOf(conn);
      // A quest's host passes on the others' names: each is that hunter's to have, not the host's.
      if (mac && mac !== conn.mac) {
        const named = this.hub.sessions.users.get(mac);
        const here =
          named?.group !== undefined && named.group === this.hub.sessions.loginOf(conn)?.group;
        return here ? this.mayUse(named, name) : this.hub.options.names!.allows(name, undefined);
      }
      const allowed = this.mayShow(conn, owner, name);
      if (!allowed && owner) this.nameTaken(owner, name);
      return allowed;
    });
  }

  /**
   * Whether a socket's player may go by the name its packet gives: `owner`, the login it speaks for
   * (voiceOf), or with none, who was proven over the socket. Its packets give the same one many
   * times a second, so the last answer is kept while it stands.
   */
  mayShow(conn: Conn, owner: Conn | undefined, name: string): boolean {
    const last = conn.named;
    if (last?.name === name) {
      const { proven } = last;
      if (!proven || (proven.owner === owner && proven.proofs === this.proofs)) return last.allowed;
    }
    if (this.hub.options.names!.allows(name, undefined)) {
      conn.named = { name, allowed: true };
      return true;
    }
    const player = owner ?? conn;
    const allowed = this.mayUse(player, name);
    // One allowed for an earlier login's proof isn't kept: that ends by itself (VOUCH_MS).
    conn.named =
      allowed && !player.hunter
        ? undefined
        : { name, allowed, proven: { owner, proofs: this.proofs } };
    return allowed;
  }

  /** Logs a protected name's use, and tells its player how they show. */
  private nameTaken(owner: Conn, name: string): void {
    if (!owner.group || this.hub.now() - owner.groupAt < NAME_TAKEN_MS) return;
    const last = this.nameTold.get(owner.mac!);
    if (last !== undefined && this.hub.now() - last < NAME_TAKEN_EVERY_MS) return;
    this.hub.options.log?.(`name ${who(owner)}: not theirs to use, shown as Hunter: "${name}"`);
    this.hub.chat.chatOnce(owner, NAME_TAKEN, this.nameTold, NAME_TAKEN_EVERY_MS);
  }

  /** Whether a relay socket's player is a proven hunter, or was from this address not long ago. */
  claims(socket: Conn): boolean {
    return this.hub.sessions
      .loginsAt(socket)
      .some((l) => (l.hunter ?? this.vouchedHunter(l)) !== undefined);
  }

  /** Who a login is, at the home server: noted, and said to the others. */
  prove(ctl: Conn, id: string | undefined): void {
    ctl.hunter = id;
    this.proofs++;
    if (id) this.vouch(ctl);
    const hunter = id ? this.hunterOf(id) : undefined;
    // Another server's login is that server's to tell of.
    if (ctl.server !== undefined)
      this.hub.federation.tellOne(ctl.server, { t: "proven", id: ctl.id, hunter });
    else if (ctl.mac) this.hub.federation.tell({ t: "hunter", id: ctl.id, hunter });
    if (ctl.mac) this.hub.seats.settlePorts(ctl.mac);
  }

  /** Who the home server says a login is. */
  proven(ctl: Conn, hunter: PeerHunter | undefined): void {
    // Nobody any more: unlinked (forgetHunter), and its names are no longer its own.
    if (!hunter && ctl.hunter) {
      this.hunters.delete(ctl.hunter);
      this.forgetVouches(ctl.hunter);
    }
    this.proofs++;
    ctl.hunter = hunter?.id;
    if (!hunter) {
      if (ctl.mac) this.hub.seats.settlePorts(ctl.mac);
      return;
    }
    // Forget now and then those nobody is, nor was in the time a name is vouched for.
    if (this.hunters.size >= 1024) {
      const known = new Set([...this.vouches.values()].map((v) => v.hunter));
      for (const conn of this.hub.registry.all()) if (conn.hunter) known.add(conn.hunter);
      for (const id of this.hunters.keys()) if (!known.has(id)) this.hunters.delete(id);
    }
    this.hunters.set(hunter.id, hunter);
    this.vouch(ctl);
    this.hub.seats.settlePorts(ctl.mac!);
  }

  /** Notes who a login was proven to be (vouchedHunter). */
  private vouch(ctl: Conn): void {
    this.proofs++;
    const now = this.hub.now();
    const vouch = { hunter: ctl.hunter!, addr: ctl.addr, at: now };
    remember(this.vouches, ctl.mac!, vouch, (v) => now - v.at >= VOUCH_MS);
  }

  /** A hunter nobody is any more isn't vouched for either, so its name and port are anyone's (claims). */
  private forgetVouches(id: string): void {
    for (const [mac, { hunter }] of this.vouches) if (hunter === id) this.vouches.delete(mac);
  }

  /** A hunter an edge says its login proved to be, before this session: from this server's own word, if it still stands. */
  takeProof(conn: Conn, { id }: PeerHunter): void {
    // Unlinked while the two had lost each other.
    if (this.hub.options.linker?.accountOf(id) === undefined) return this.prove(conn, undefined);
    conn.hunter = id;
    this.vouch(conn);
  }

  /**
   * A hunter was unlinked, or replaced by a relink (link.ts's `replaced`):
   * no connection is that hunter any more, nor vouched for as it, so its time
   * and its HUNTs stop counting. A relink's own connection is given the new ID by its answer;
   * any other login with the old one has to prove itself again, which it
   * can't with the old key.
   */
  forgetHunter(id: string): void {
    this.proofs++; // no login may be it now, but an earlier one's proof counts for a name
    this.forgetVouches(id);
    for (const conn of this.hub.registry.all())
      if (conn.hunter === id) {
        if (conn.kind === "ctl") this.prove(conn, undefined);
        else conn.hunter = undefined;
      }
  }
}
