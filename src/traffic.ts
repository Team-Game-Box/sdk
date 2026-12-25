// What the SDK exchanges with the TGB server, for observers: your own
// `onTraffic` callback and the TGB studio (see studio.ts).
//
// Secrets never leave this file: the game key, player tokens and screen tokens
// are replaced with "[hidden]" in the address, the headers and the data.

export const HIDDEN = "[hidden]";

/** One exchange with the server: an HTTP request with its answer, or one WebSocket message. */
export interface TrafficEvent {
  /** When it happened, `Date.now()`. For HTTP, when the answer came. */
  at: number;
  kind: "http" | "ws";
  /** HTTP: always "out" (a request and its answer are one event). WebSocket: "out" is sent, "in" is received. */
  direction: "out" | "in";
  /** HTTP method. For WebSocket, "WS". */
  method: string;
  /** The path with the query, secrets hidden: `/v1/rooms`, `/v1/rooms/KQZT/live?key=[hidden]&player=[hidden]`. */
  path: string;
  /** WebSocket only: the message type, for example `send` or `state_patch`. */
  name?: string;
  /** HTTP only: the status code. 0 if the server could not be reached. */
  status?: number;
  /** HTTP only: how long the request took, in milliseconds. */
  durationMs?: number;
  /** HTTP only: the request headers, secrets hidden. */
  headers?: Record<string, string>;
  /** HTTP only: the request body. */
  request?: unknown;
  /** HTTP only: the answer body. */
  response?: unknown;
  /** WebSocket only: the whole message. */
  data?: unknown;
}

export type TrafficObserver = (event: TrafficEvent) => void;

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

  emit(raw: RawTrafficEvent): void {
    if (!this.active) return;
    const event: TrafficEvent = { at: Date.now(), ...raw };
    event.path = hideQuery(hideSecrets(event.path) as string);
    const byName = raw.kind === "http"; // WebSocket messages are game data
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
