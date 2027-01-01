// Requests to the TGB HTTP API, and errors.

import { HIDDEN, Traffic } from "./traffic.ts";

/** A TGB error. `code` is stable (for example, "room_full"), `message` is for people. */
export class TgbError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "TgbError";
    this.code = code;
    this.status = status;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  playerToken?: string;
  screenToken?: string;
  /** Let the request finish even if the page is closed (for a last request on leaving). */
  keepalive?: boolean;
  /** The body and the answer carry secrets (tokens): observers see `[hidden]` instead. */
  hideBody?: boolean;
  /**
   * A request of the TGB site, not of the game: no game key, the site's cookie goes with it.
   * It works on a page of the TGB origin only (on-page sign-in, ADR 012).
   */
  site?: boolean;
  /** Use this token as the `Authorization` bearer instead of the game key (a signed-in player's token, for a status that needs no key). */
  bearer?: string;
}

/** Who connects to a room: a player or the room's screen. The token proves it. */
export type RoomIdentity = { playerToken: string } | { screenToken: string };

export class Http {
  readonly baseUrl: string;
  /** Who watches the exchange with the server (see traffic.ts). */
  readonly traffic: Traffic;
  private readonly key: string;

  constructor(baseUrl: string, key: string, traffic = new Traffic()) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.key = key;
    this.traffic = traffic;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = options.site ? {} : { authorization: `Bearer ${options.bearer ?? this.key}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.playerToken) headers["x-player-token"] = options.playerToken;
    if (options.screenToken) headers["x-screen-token"] = options.screenToken;

    const method = options.method ?? "GET";
    const startedAt = Date.now();
    const report = (status: number, response?: unknown) => {
      if (!this.traffic.active) return;
      const shown: Record<string, string> = { ...headers };
      if (!options.site) shown.authorization = `Bearer ${HIDDEN}`;
      for (const name of ["x-player-token", "x-screen-token"]) if (name in shown) shown[name] = HIDDEN;
      this.traffic.emit({
        kind: "http",
        direction: "out",
        method,
        path,
        status,
        durationMs: Date.now() - startedAt,
        headers: shown,
        request: options.hideBody && options.body !== undefined ? HIDDEN : options.body,
        response: options.hideBody && response !== undefined && status < 400 ? HIDDEN : response,
      });
    };

    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        keepalive: options.keepalive,
        credentials: options.site ? "same-origin" : undefined,
      });
    } catch {
      report(0);
      throw new TgbError("network", "cannot reach the TGB server");
    }

    if (response.status === 204) {
      report(204);
      return undefined as T;
    }
    const body = await response.json().catch(() => null);
    report(response.status, body);
    if (!response.ok) {
      throw new TgbError(body?.error ?? "http_error", body?.message ?? `HTTP error ${response.status}`, response.status);
    }
    return body as T;
  }

  /** The room's WebSocket URL. The key and token are in the URL: browsers cannot set WebSocket headers. */
  liveUrl(code: string, identity: RoomIdentity): string {
    const base = this.baseUrl.replace(/^http/, "ws");
    const query = new URLSearchParams({ key: this.key });
    if ("screenToken" in identity) query.set("screen", identity.screenToken);
    else query.set("player", identity.playerToken);
    return `${base}${this.livePath(code)}?${query}`;
  }

  /** The same address for observers: no host, the key and the token hidden. */
  liveDisplayPath(code: string, identity: RoomIdentity): string {
    const who = "screenToken" in identity ? "screen" : "player";
    return `${this.livePath(code)}?key=${HIDDEN}&${who}=${HIDDEN}`;
  }

  /** The WebSocket of the public room list. */
  publicRoomsUrl(): string {
    const base = this.baseUrl.replace(/^http/, "ws");
    return `${base}/v1/public-rooms/live?${new URLSearchParams({ key: this.key })}`;
  }

  publicRoomsDisplayPath(): string {
    return `/v1/public-rooms/live?key=${HIDDEN}`;
  }

  private livePath(code: string): string {
    return `/v1/rooms/${encodeURIComponent(code)}/live`;
  }
}
