// What the SDK exchanges with the TGB server, for observers: your own
// `onTraffic` callback and the TGB studio (see studio.ts).
//
// Secrets never leave this file: the game key, player tokens and screen tokens
// are replaced with "[hidden]" in the address, the headers and the data.

export const HIDDEN = "[hidden]";

/**
 * One thing that happened between the game, the SDK and the server. Two levels:
 *
 * - the network: `"http"` (a request with its answer) and `"ws"` (one WebSocket message);
 * - the game and the SDK: `"call"` (the game called an SDK method, or it returned)
 *   and `"event"` (the SDK told the game something: `room.on("state")` and others).
 */
export interface TrafficEvent {
  /** When it happened, `Date.now()`. For HTTP, when the answer came. */
  at: number;
  kind: "http" | "ws" | "call" | "event";
  /**
   * HTTP: always "out" (a request and its answer are one event). WebSocket: "out" is sent, "in" is received.
   * Call: "out" is the game calling, "in" is the result of an async call. Event: always "in".
   */
  direction: "out" | "in";
  /** HTTP method. "WS" for the socket, "CALL" for calls, "EVENT" for events. */
  method: string;
  /**
   * HTTP: the path with the query, secrets hidden: `/v1/rooms`.
   * WebSocket: `/v1/rooms/KQZT/live?key=[hidden]&player=[hidden]`.
   * Call: `room.updateState`. Event: `room.state`.
   */
  path: string;
  /** WebSocket: the message type, for example `send` or `state_patch`. Call: the method. Event: the event name. */
  name?: string;
  /** HTTP only: the status code. 0 if the server could not be reached. */
  status?: number;
  /** HTTP only: how long the request took, in milliseconds. */
  durationMs?: number;
  /** HTTP only: the request headers, secrets hidden. */
  headers?: Record<string, string>;
  /** HTTP: the request body. Call: the arguments (functions are shown as "ƒ"). */
  request?: unknown;
  /** HTTP: the answer body. Call: what an async call returned, or `{ error }`. */
  response?: unknown;
  /** WebSocket: the whole message. Event: the arguments of the event. */
  data?: unknown;
}

export type TrafficObserver = (event: TrafficEvent) => void;

/**
 * A copy of the value that is safe to show and to send between windows:
 * no functions (shown as "ƒ"), no cycles, no class instances, limited size.
 * Whatever cannot be copied becomes text instead of an error.
 */
export function safeValue(value: unknown, depth = 0, seen = new Set<object>()): unknown {
  if (typeof value === "function") return "ƒ";
  if (typeof value === "string") return value.length > 5000 ? `${value.slice(0, 5000)}…` : value;
  if (typeof value === "bigint" || typeof value === "symbol") return String(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[circular]";
  if (value instanceof Error) {
    const code = (value as { code?: unknown }).code;
    return { error: value.name, ...(typeof code === "string" ? { code } : {}), message: value.message };
  }
  const prototype = Object.getPrototypeOf(value);
  const isPlain = prototype === Object.prototype || prototype === null;
  if (!Array.isArray(value) && !isPlain) {
    const code = (value as { code?: unknown }).code;
    // A room has a code. Class names are not shown: a bundler may shorten them.
    return typeof code === "string" ? { room: code } : "[object]";
  }
  if (depth >= 8) return "[too deep]";
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.slice(0, 100).map((item) => safeValue(item, depth + 1, seen));
    const copy: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(value).slice(0, 100)) copy[name] = safeValue(item, depth + 1, seen);
    return copy;
  } finally {
    seen.delete(value);
  }
}

/** The event as the SDK builds it: before the secrets are hidden. */
export type RawTrafficEvent = Omit<TrafficEvent, "at">;

/** Fields of the server's HTTP answers that hold a secret. Not for game data: a game may have its own `token`. */
const SECRET_FIELDS = new Set(["token", "screen_token", "player_token", "secret_key", "public_key"]);
/** A secret written inside a string: a key or a token of any kind. */
const SECRET_IN_TEXT = /tgb_(?:pk|sk|pt|st|screen)_[A-Za-z0-9_-]+/g;

/** A copy of the data with the secrets hidden. */
export function hideSecrets(value: unknown, byName = true, depth = 0): unknown {
  if (typeof value === "string") return value.replace(SECRET_IN_TEXT, HIDDEN);
  if (value === null || typeof value !== "object") return value;
  if (depth > 20) return HIDDEN;
  if (Array.isArray(value)) return value.map((item) => hideSecrets(item, byName, depth + 1));
  const copy: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value)) {
    copy[name] = byName && SECRET_FIELDS.has(name) ? HIDDEN : hideSecrets(item, byName, depth + 1);
  }
  return copy;
}

/** The query of an address with the key and the tokens hidden. */
export function hideQuery(path: string): string {
  const [where, query] = path.split("?");
  if (!query) return path;
  const params = new URLSearchParams(query);
  for (const name of ["key", "player", "screen"]) {
    if (params.has(name)) params.set(name, HIDDEN);
  }
  return `${where}?${decodeURIComponent(params.toString())}`;
}

/**
 * Passes events to observers. Without observers it costs nothing: `active` is
 * false and the SDK does not even build the events. An observer that throws
 * does not break the game.
 */
export class Traffic {
  private readonly observers: TrafficObserver[] = [];

  get active(): boolean {
    return this.observers.length > 0;
  }

  add(observer: TrafficObserver): void {
    this.observers.push(observer);
  }

  remove(observer: TrafficObserver): void {
    const index = this.observers.indexOf(observer);
    if (index >= 0) this.observers.splice(index, 1);
  }

  emit(raw: RawTrafficEvent): void {
    if (!this.active) return;
    const event: TrafficEvent = { at: Date.now(), ...raw };
    event.path = hideQuery(hideSecrets(event.path) as string);
    const byName = raw.kind === "http"; // everything else is game data
    if ("headers" in raw) event.headers = hideSecrets(raw.headers) as Record<string, string>;
    if ("request" in raw) event.request = hideSecrets(raw.request, byName);
    if ("response" in raw) event.response = hideSecrets(raw.response, byName);
    if ("data" in raw) event.data = hideSecrets(raw.data, byName);
    for (const observer of this.observers) {
      try {
        observer(event);
      } catch {
        // The observer is not the game's business: its mistakes do not stop the game.
      }
    }
  }
}
