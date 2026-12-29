/**
 * Sends the builder's events (events.ts) to the site's own Worker. Fire and
 * forget: an event that can't be sent is dropped, and nothing here ever
 * throws into the page. No cookies; the session ID lives in sessionStorage,
 * so it ends with the tab.
 */
import { WHETSTONE_VERSION } from "whetstone/src/version.js";
import type { EventBody, EventName } from "./events.js";

export type Props = Omit<EventBody, "event">;

const SESSION_KEY = "whetstone.session";
const TESTING = ["poogie-test", "perks-board", "pact-test", "in-place-test"];
let fallbackSession: string | null = null;

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function session(): string {
  try {
    let id = sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id = newId();
      sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return (fallbackSession ??= newId());
  }
}

/**
 * An error's message as it may be sent. A JSON parser's message quotes what
 * it was reading, which could be from the user's disc, so it isn't.
 */
export function safeError(message: string): string {
  return /JSON|Unexpected token/i.test(message) ? "Unreadable JSON" : message;
}

export function track(event: EventName, props: Props = {}): void {
  try {
    if (location.protocol === "file:") return;
    const params = new URLSearchParams(location.search);
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const body = JSON.stringify({
      event,
      session: session(),
      version: `${WHETSTONE_VERSION} ${BUILD_ID}`,
      testing: TESTING.filter((t) => params.has(t)).join(","),
      ...(memory ? { memoryGb: memory } : {}),
      ...props,
      ...(props.error === undefined ? {} : { error: safeError(props.error) }),
    });
    // text/plain, so a beacon needs no preflight wherever the page is served.
    const blob = new Blob([body], { type: "text/plain" });
    if (navigator.sendBeacon?.("e", blob)) return;
    void fetch("e", { method: "POST", body: blob, keepalive: true }).catch(() => {});
  } catch {
    // Analytics never gets in the way.
  }
}

/** Sends the page's uncaught errors, up to a few per page load. */
export function watchErrors(): void {
  let left = 5;
  const send = (error: string, detail: string) => {
    if (left-- > 0) track("js_error", { error, detail });
  };
  addEventListener("error", (event) => {
    // `app.js:1:2345`: where it was thrown, without the site's address.
    const file = event.filename?.split("/").pop() || "?";
    send(event.message || String(event.error), `${file}:${event.lineno}:${event.colno}`);
  });
  addEventListener("unhandledrejection", (event) => {
    const reason = event.reason as unknown;
    send(reason instanceof Error ? reason.message : String(reason), "promise");
  });
}
