/**
 * Live roles (docs/account-linking.md, "What it enables"): what the Discord
 * bot's cron asks for each minute, through the signed API (api.ts), to give
 * linked players roles in the Discord server.
 *
 *   POST /linked    {}                    → {accounts: [{discordId, since}]}
 *   POST /online    {}                    → {online: [{discordId, village, halls}]}
 *   POST /presence  {discordId, on?}      → {on, linked}
 *
 * /linked lists every account with a linked hunter, and when its earliest
 * one still linked was linked (ms): the "Linked" role, and the early one. It
 * names no hunter and says nothing about who is online.
 *
 * /online lists the accounts that are online now with a proven hunter, and
 * where, but only those that turned their live roles on with /presence: the
 * plan's Privacy section says nothing named leaves the server unless the
 * player turned that feature on, so the choice is kept here, beside the
 * links, and an account that didn't make it never leaves the server. The
 * choice is per account and goes with the account's last hunter (store.ts).
 *
 * /presence turns it on or off (`on`), or only reads it; an account with no
 * linked hunter can't turn it on.
 */

import type { ApiReply } from "./api.js";
import type { LinkStore } from "./link.js";

/** An account with a linked hunter, and when its earliest one was linked (ms). */
export interface Account {
  discordId: string;
  since: number;
}

/** What live roles keep beside the links: store.ts's SQLite file, or memory in the tests. */
export interface PresenceStore {
  /** Every account with a linked hunter. */
  accounts(): Account[];
  /** Whether the account turned its live roles on. */
  presence(discordId: string): boolean;
  setPresence(discordId: string, on: boolean): void;
}

/** A proven hunter online now, and the name of the group it is in (hub.ts's linkedOnline). */
export interface OnlineHunter {
  hunter: string;
  group?: string;
}

/** Where an account's hunters are: Pokke Village, and the halls by number from 1. */
export interface Place {
  discordId: string;
  village: boolean;
  halls: number[];
}

/** The game has 24 halls, "MHP2Q000" to "MHP2Q023"; any client may name a group, so others aren't halls. */
export function hallOf(group: string | undefined): number | undefined {
  const m = /^MHP2Q0(\d\d)$/.exec(group ?? "");
  return m && Number(m[1]) < 24 ? Number(m[1]) + 1 : undefined;
}

/** The village ghosts' group (hub.ts's LINK_GROUP). */
export const VILLAGE_GROUP = "POKKE";

export class Live {
  constructor(
    readonly store: LinkStore & PresenceStore,
    private readonly online: () => OnlineHunter[],
  ) {}

  /** The accounts online now that turned live roles on, each once. */
  places(): Place[] {
    const byAccount = new Map<string, Place>();
    const shown = new Map<string, boolean>();
    for (const { hunter, group } of this.online()) {
      const row = this.store.get(hunter);
      if (!row) continue; // unlinked since it was proven
      const id = row.discordId;
      if (!shown.has(id)) shown.set(id, this.store.presence(id));
      if (!shown.get(id)) continue;
      let place = byAccount.get(id);
      if (!place) byAccount.set(id, (place = { discordId: id, village: false, halls: [] }));
      if (group === VILLAGE_GROUP) place.village = true;
      const hall = hallOf(group);
      if (hall !== undefined && !place.halls.includes(hall)) place.halls.push(hall);
    }
    for (const place of byAccount.values()) place.halls.sort((a, b) => a - b);
    return [...byAccount.values()];
  }

  /** Turns the account's live roles on or off; false when it has no hunter to turn on. */
  setPresence(discordId: string, on: boolean): boolean {
    if (on && this.store.byDiscord(discordId).length === 0) return false;
    this.store.setPresence(discordId, on);
    return true;
  }
}

export const LIVE_PATHS = new Set(["/linked", "/online", "/presence"]);

const isId = (v: unknown): v is string => typeof v === "string" && /^\d{1,24}$/.test(v);

/** A signed request to one of LIVE_PATHS, its body already parsed. */
export function handleLive(live: Live, path: string, input: Record<string, unknown>): ApiReply {
  switch (path) {
    case "/linked":
      return { status: 200, json: { accounts: live.store.accounts() } };
    case "/online":
      return { status: 200, json: { online: live.places() } };
    case "/presence": {
      if (!isId(input.discordId)) return { status: 400, json: { error: "discordId" } };
      if (input.on !== undefined && typeof input.on !== "boolean")
        return { status: 400, json: { error: "on" } };
      const linked = live.store.byDiscord(input.discordId).length > 0;
      if (typeof input.on === "boolean") live.setPresence(input.discordId, input.on);
      return { status: 200, json: { on: live.store.presence(input.discordId), linked } };
    }
    default:
      return { status: 404 };
  }
}
