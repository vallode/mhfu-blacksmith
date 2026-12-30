import { Conn } from "./conn.js";
import {
  LOGINS_PER_ADDRESS,
  JOINS_PER_ADDRESS,
  PDP_PACKETS,
  PDP_ADDRESS_SHARE,
  PDP_BYTES,
} from "./constants.js";
import type { HubCore } from "./core.js";
import { remember } from "./maps.js";
import { type Bucket, full } from "./rate.js";

/** What an address may still do. */
export interface AddressRates {
  logins: Bucket;
  joins: Bucket;
  pdpPackets: Bucket;
  pdpBytes: Bucket;
}

/**
 * What each address may still do (constants.ts's rates for one).
 */
export class Throttle {
  /** What each address may still do, by addrKey. */
  rates = new Map<string, AddressRates>();

  constructor(private readonly hub: HubCore) {}

  /** What an address may still do; undefined with no address. */
  ratesOf({ addrKey }: Conn): AddressRates | undefined {
    if (addrKey === undefined) return undefined;
    const now = this.hub.now();
    const rates = this.rates.get(addrKey) ?? {
      logins: full(LOGINS_PER_ADDRESS, now),
      joins: full(JOINS_PER_ADDRESS, now),
      pdpPackets: full(PDP_PACKETS, now, PDP_ADDRESS_SHARE),
      pdpBytes: full(PDP_BYTES, now, PDP_ADDRESS_SHARE),
    };
    // Each time, so others' addresses don't push out one in use, and its limits with it.
    remember(this.rates, addrKey, rates);
    return rates;
  }
}
