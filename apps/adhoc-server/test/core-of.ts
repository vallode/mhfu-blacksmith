/** What a hub keeps to itself, for the tests that check it lets go of it. */
import type { Hub } from "../src/hub.js";
import type { HubCore } from "../src/hub/core.js";

export function coreOf(hub: Hub): HubCore {
  return (hub as unknown as { core: HubCore }).core;
}
