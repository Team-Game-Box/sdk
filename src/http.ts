// Requests to the TGB HTTP API, and errors.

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
}

/** Who connects to a room: a player or the room's screen. The token proves it. */
export type RoomIdentity = { playerToken: string } | { screenToken: string };

export class Http {
  readonly baseUrl: string;
  private readonly key: string;

  constructor(baseUrl: string, key: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.key = key;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.key}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.playerToken) headers["x-player-token"] = options.playerToken;
    if (options.screenToken) headers["x-screen-token"] = options.screenToken;

    let response: Response;
    try {
      response = await fetch(this.baseUrl + path, {
        method: options.method ?? "GET",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
    } catch {
      throw new TgbError("network", "cannot reach the TGB server");
    }

    if (response.status === 204) return undefined as T;
    const body = await response.json().catch(() => null);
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
    return `${base}/v1/rooms/${encodeURIComponent(code)}/live?${query}`;
  }
}
