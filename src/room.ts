// A room: connection, state, players, host, messages.
//
// The game does not have to think about WebSocket: the SDK connects, reconnects
// after the tab was in the background or the network was lost, applies state
// changes and reports events.

import { Emitter } from "./events.ts";
import { safeValue } from "./traffic.ts";
import type { Http, RoomIdentity } from "./http.ts";
import { TgbError } from "./http.ts";
import { currentPage, joinLink } from "./join-link.ts";
import { applyMergePatch, type Json } from "./merge-patch.ts";

export interface RoomPlayer {
  id: string;
  name: string;
  /** Whether the player is connected now (`false` in a background tab, but still in the room). */
  online: boolean;
}

/** The shared screen (a TV or a laptop) that runs the room. It is not a player. */
export interface RoomScreen {
  /** Whether the screen is connected now. While it is not, the game waits for it. */
  online: boolean;
}

export type HostChangeReason = "transferred" | "host_timed_out" | "host_left";

/** Connection status. */
export type ConnectionStatus = "connecting" | "online" | "reconnecting" | "closed";

/** Why the room was closed for good. */
export type CloseReason =
  | "left"
  | "kicked"
  | "replaced_by_new_connection"
  /** The host or the screen ended the game. */
  | "room_ended"
  /** The screen went away and did not come back in time. */
  | "screen_timed_out"
  | "closed";

export interface RoomSettings {
  max_players: number;
  host_timeout_seconds: number;
  /** How many seconds the room lives with nobody connected. */
  empty_timeout_seconds: number;
}

/** Private rooms are joined by their code only; public rooms are also listed (see public-rooms.ts). */
export type Visibility = "private" | "public";

/** What the host can change in the room, see `room.update()`. */
export interface RoomUpdate {
  visibility?: Visibility;
  /** The name shown in the list of public rooms (if the game uses names). An empty string removes it. */
  name?: string;
  /** The match started (`true`) or ended and the room is a lobby again. The game decides when. */
  inProgress?: boolean;
}

/** How the room is shown in the list of public rooms. */
export interface RoomInfo {
  visibility: Visibility;
  name: string | null;
  inProgress: boolean;
}

export type RoomEvents = {
  /** The room state changed. Always the whole state: the SDK applies patches itself. */
  state: [state: Json];
  /** The player list changed: someone joined, left, went offline or came back. */
  players: [players: RoomPlayer[]];
  /** The host changed. */
  host: [hostId: string | null, reason: HostChangeReason];
  /** The room's visibility, name or "match is on" flag changed. */
  info: [info: RoomInfo];
  /** The room's screen went offline (the game waits) or came back. */
  screen: [online: boolean];
  /** A message. `from` is a player id, "screen" or "server" (the game server). */
  message: [data: Json, from: string];
  connection: [status: ConnectionStatus];
  /** The room was closed for good: left, kicked, ended, or opened in another tab. */
  closed: [reason: CloseReason];
  /**
   * An action did not happen: the server rejected it (for example, a guest tried
   * to change the state), there was no connection (`not_connected`), or the
   * message was too large (`message_too_large`).
   */
  error: [error: TgbError];
};

/** Who to send to: everyone, the host (the screen, if the room has one), the game server, one player or several. */
export type Recipient = "all" | "host" | "server" | string | string[];

interface RoomSnapshot {
  code: string;
  mode: "server" | "p2p";
  host: string | null;
  /** Missing if the server is older than the SDK. */
  screen?: RoomScreen | null;
  players: RoomPlayer[];
  state: Json;
  version: number;
  settings: RoomSettings;
  /** The three are missing if the server is older than the SDK. */
  visibility?: Visibility;
  name?: string | null;
  in_progress?: boolean;
}

/** The screen's id: `room.host` and `from` in messages. Player ids look like `p_...`. */
export const SCREEN_ID = "screen";

const RECONNECT_FIRST_MS = 500;
const RECONNECT_MAX_MS = 10_000;
const MAX_QUEUED_MESSAGES = 200;
/** A message that waited for the connection longer than this is outdated and is not sent. */
const QUEUED_MESSAGE_TTL_MS = 10_000;
/** While the page is alive, ping this often: it shows the server that we are not frozen, and lets us notice a dead connection soon. */
const HEARTBEAT_MS = 5_000;
/** No answer to a ping for this long: the connection is dead even if the socket looks open. A lost connection shows within about 10 s. */
const ANSWER_TIMEOUT_MS = 10_000;
/** The same when the player comes back to the tab: they are waiting, so check faster. */
const ANSWER_TIMEOUT_ON_RETURN_MS = 5_000;
/** After this many failed reconnects in a row, ask the server whether we may still join. */
const FAILED_RECONNECTS_BEFORE_CHECK = 3;

/** Errors after which reconnecting makes no sense. */
const GONE_FOR_GOOD = ["room_not_found", "unknown_player", "unknown_screen", "unknown_key"];

export class Room extends Emitter<RoomEvents> {
  readonly code: string;
  /** My id in the room. "screen" if I am its screen. */
  readonly me: string;

  private readonly http: Http;
  private readonly identity: RoomIdentity;
  private readonly maxMessageKb: number;
  private snapshot: RoomSnapshot;
  private status: ConnectionStatus = "connecting";
  private socket: WebSocket | null = null;
  private reconnectDelay = RECONNECT_FIRST_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * What to send when the connection is back. Only `send` and `leave`: state
   * changes, host transfers and kicks fail with `not_connected`. After a
   * reconnect the host sees the fresh state and decides again.
   */
  private queue: { text: string; at: number }[] = [];
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private failedReconnects = 0;
  /** Since when the server owes us an answer: to a ping or to a connection attempt. */
  private waitingSince: number | null = null;
  private onVisibility: (() => void) | null = null;
  /** The browser says the network is gone or back: react at once instead of waiting for the ping. */
  private onNetwork: ((event: Event) => void) | null = null;
  private firstWelcome: { resolve: () => void; reject: (error: TgbError) => void } | null = null;

  /** @internal Rooms are created by `TGB`: `createRoom`, `joinRoom`, `createScreenRoom`. */
  constructor(http: Http, identity: RoomIdentity, me: string, snapshot: RoomSnapshot, maxMessageKb = Infinity) {
    super();
    this.http = http;
    this.identity = identity;
    this.maxMessageKb = maxMessageKb;
    this.code = snapshot.code;
    this.me = me;
    this.snapshot = snapshot;
  }

  /** Tell the game, and observers (see traffic.ts) what the game was told. */
  protected override emit<E extends keyof RoomEvents>(event: E, ...args: RoomEvents[E]): void {
    const traffic = this.http.traffic;
    if (traffic.active) {
      const path = `room.${String(event)}`;
      traffic.emit({ kind: "event", direction: "in", method: "EVENT", path, name: String(event), data: safeValue(args) });
    }
    super.emit(event, ...args);
  }

  // ---------- what is in the room now ----------

  get state(): Json {
    return this.snapshot.state;
  }

  get players(): RoomPlayer[] {
    return this.snapshot.players;
  }

  /** State version: grows by 1 with every change the server accepts. */
  get version(): number {
    return this.snapshot.version;
  }

  get host(): string | null {
    return this.snapshot.host;
  }

  get isHost(): boolean {
    return this.snapshot.host === this.me;
  }

  /** The screen that runs the room, or `null` if a player hosts it. */
  get screen(): RoomScreen | null {
    return this.snapshot.screen ?? null;
  }

  /** Whether I am the screen of this room. */
  get isScreen(): boolean {
    return this.me === SCREEN_ID;
  }

  /**
   * A link to join this room, to show as a QR code: `https://.../?room=KQZT`.
   * `page` is the address of the players' page; by default, the current page.
   * On that page, `roomCodeFromLink()` returns the code.
   */
  joinLink(page: string = currentPage()): string {
    return joinLink(this.code, page);
  }

  get settings(): RoomSettings {
    return this.snapshot.settings;
  }

  /** Private (by default) or public: a public room is in the list of open rooms. */
  get visibility(): Visibility {
    return this.snapshot.visibility ?? "private";
  }

  /** The name shown in the list of public rooms, or `null`. */
  get name(): string | null {
    return this.snapshot.name ?? null;
  }

  /** Whether the match is on (set by the host with `room.update({ inProgress: true })`). */
  get inProgress(): boolean {
    return this.snapshot.in_progress ?? false;
  }

  get connection(): ConnectionStatus {
    return this.status;
  }

  // ---------- actions ----------

  /** Replace the whole state. Host only. */
  setState(state: Json): void {
    this.push({ type: "set_state", state });
  }

  /**
   * Change a part of the state: `updateState({ round: 2 })`. Nested objects
   * are merged, `null` deletes a field. Host only.
   */
  updateState(patch: Json): void {
    this.push({ type: "patch_state", patch });
  }

  /** Send data. By default, to everyone except yourself. */
  send(data: Json, to: Recipient = "all"): void {
    this.push({ type: "send", to, data });
  }

  sendToHost(data: Json): void {
    this.send(data, "host");
  }

  /** Hand over the host role. Host only. A screen cannot hand it over. */
  transferHost(playerId: string): void {
    this.push({ type: "transfer_host", to: playerId });
  }

  /** Remove a player for good. Host only. */
  kick(playerId: string): void {
    this.push({ type: "kick", player: playerId });
  }

  /**
   * Change how the room is shown to others: make it public or private, give it
   * a name, tell that the match started. Host or screen only. The server checks
   * the name: an unsuitable one is refused with the `room_name_not_allowed`
   * error event; the room stays as it was.
   */
  update(change: RoomUpdate): void {
    this.push({ type: "set_room", visibility: change.visibility, name: change.name, in_progress: change.inProgress });
  }

  /**
   * End the game: close the room for everyone. Host or screen only.
   * The request survives the page being closed, so it can be called from `pagehide`.
   */
  async end(): Promise<void> {
    if (this.status === "closed") return;
    await this.http.request(this.path("/end"), { method: "POST", keepalive: true, ...this.identity });
    this.finish("room_ended");
  }

  /**
   * Leave the room for good. Without a connection, leaves over HTTP.
   * A room cannot go on without its screen, so for the screen it is the same as `end()`.
   */
  async leave(): Promise<void> {
    if (this.status === "closed") return;
    if (this.isScreen) return this.end();
    if (this.isOnline()) {
      this.push({ type: "leave" });
      return;
    }
    await this.http.request(this.path("/leave"), { method: "POST", ...this.identity });
    this.finish("left");
  }

  /** Disconnect without leaving the room (come back with `joinRoom` or `resumeScreenRoom`). */
  close(): void {
    this.finish("closed");
  }

  private path(action: string): string {
    return `/v1/rooms/${encodeURIComponent(this.code)}${action}`;
  }

  // ---------- connection ----------

  /** @internal Connect and wait for the first `welcome`. */
  open(): Promise<void> {
    const ready = new Promise<void>((resolve, reject) => {
      this.firstWelcome = { resolve, reject };
    });
    this.connect();
    this.watchVisibility();
    this.watchNetwork();
    this.heartbeat = setInterval(() => {
      if (this.waitingSince !== null && Date.now() - this.waitingSince >= ANSWER_TIMEOUT_MS) this.dropConnection();
      else this.ping();
    }, HEARTBEAT_MS);
    return ready;
  }

  private connect(): void {
    this.reconnectTimer = null;
    const socket = new WebSocket(this.http.liveUrl(this.code, this.identity));
    this.socket = socket;
    this.waitingSince = Date.now();
    this.watch("open");

    socket.onopen = () => {
      if (this.socket === socket) this.waitingSince = null;
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return; // a dropped socket may still deliver something
      this.waitingSince = null;
      this.receive(String(event.data));
    };
    socket.onclose = () => {
      if (this.socket === socket) {
        this.watch("close");
        this.connectionLost();
      }
    };
  }

  private connectionLost(): void {
    this.socket = null;
    this.waitingSince = null;
    if (this.status === "closed") return;
    if (this.firstWelcome) {
      // Never connected: tell the caller.
      this.firstWelcome.reject(new TgbError("connection_failed", "could not connect to the room"));
      this.firstWelcome = null;
      this.finish("closed");
      return;
    }
    this.setStatus("reconnecting");
    this.failedReconnects += 1;
    if (this.failedReconnects >= FAILED_RECONNECTS_BEFORE_CHECK) void this.checkStillAllowed();
    this.scheduleReconnect();
  }

  /** Show the server that the page is alive, and check that the server is. */
  private ping(): void {
    if (!this.isOnline()) return;
    this.waitingSince ??= Date.now();
    this.transmit(JSON.stringify({ type: "ping" }));
  }

  /**
   * The server does not answer. Reconnect at once: without a network, `onclose`
   * may come only minutes after `close()`.
   */
  private dropConnection(): void {
    const socket = this.socket;
    if (!socket) return;
    this.connectionLost();
    socket.close();
  }

  /**
   * Reconnecting failed several times in a row. If the server says that the
   * room is gone or we were kicked, stop trying. If there is no network,
   * keep trying.
   */
  private async checkStillAllowed(): Promise<void> {
    try {
      if (this.isScreen) await this.http.request(this.path("/screen"), this.identity);
      else await this.http.request(this.path("/join"), { method: "POST", ...this.identity });
    } catch (error) {
      if (!(error instanceof TgbError)) return;
      if (error.code === "kicked") this.finish("kicked");
      else if (GONE_FOR_GOOD.includes(error.code)) this.finish("closed");
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.status === "closed") return;
    this.reconnectTimer = setTimeout(() => this.connect(), this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
  }

  /** Back on the tab: connect at once, without waiting for the timer. */
  private watchVisibility(): void {
    if (typeof document === "undefined") return;
    this.onVisibility = () => {
      if (document.visibilityState !== "visible" || this.status === "closed") return;
      if (this.socket) {
        // The socket may have died in the background: ping, and drop it if there is no answer.
        if (!this.isOnline()) return; // still connecting
        const socket = this.socket;
        this.ping();
        setTimeout(() => {
          if (this.socket === socket && this.waitingSince !== null) this.dropConnection();
        }, ANSWER_TIMEOUT_ON_RETURN_MS);
        return;
      }
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectDelay = RECONNECT_FIRST_MS;
      this.connect();
    };
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  /**
   * `offline`: the device lost the network, so the socket is dead even if it looks open; show
   * "reconnecting" now. `online`: the network is back, connect now instead of waiting for the timer.
   */
  private watchNetwork(): void {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    this.onNetwork = (event) => {
      if (this.status === "closed") return;
      if (event.type === "offline") {
        if (this.socket) this.dropConnection();
        return;
      }
      if (this.isOnline()) return;
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      this.reconnectDelay = RECONNECT_FIRST_MS;
      if (!this.socket) this.connect();
    };
    window.addEventListener("offline", this.onNetwork);
    window.addEventListener("online", this.onNetwork);
  }

  private isOnline(): boolean {
    return this.socket?.readyState === WebSocket.OPEN && this.status === "online";
  }

  private push(message: { type: string; [field: string]: unknown }): void {
    const canWait = message.type === "send" || message.type === "leave";
    if (!this.isOnline() && !canWait) {
      this.emit("error", new TgbError("not_connected", `no connection to the room, ${message.type} was not sent`));
      return;
    }

    const text = JSON.stringify(message);
    const sizeKb = new TextEncoder().encode(text).length / 1024;
    if (sizeKb > this.maxMessageKb) {
      const explanation = `the message is ${Math.ceil(sizeKb)} KB, the limit is ${this.maxMessageKb} KB; it was not sent`;
      this.emit("error", new TgbError("message_too_large", explanation));
      return;
    }

    if (this.isOnline()) {
      this.transmit(text);
      return;
    }
    if (this.status === "closed") return;
    if (this.queue.length >= MAX_QUEUED_MESSAGES) {
      this.emit("error", new TgbError("queue_full", "offline message queue is full, message dropped"));
      return;
    }
    this.queue.push({ text, at: Date.now() });
  }

  /** The only place where we send to the socket: observers see everything that leaves. */
  private transmit(text: string): void {
    const socket = this.socket;
    if (!socket) return;
    socket.send(text);
    this.watch("out", text);
  }

  /** Tell observers (see traffic.ts): the socket was opened or closed, or a message went out or came in. */
  private watch(what: "open" | "close" | "out" | "in", text?: string): void {
    const traffic = this.http.traffic;
    if (!traffic.active) return;
    const path = this.http.liveDisplayPath(this.code, this.identity);
    if (text === undefined) {
      traffic.emit({ kind: "ws", direction: what === "open" ? "out" : "in", method: "WS", path, name: what });
      return;
    }
    let message: any = text;
    try {
      message = JSON.parse(text);
    } catch {
      // not JSON: show the text
    }
    traffic.emit({ kind: "ws", direction: what === "in" ? "in" : "out", method: "WS", path, name: message?.type, data: message });
  }

  private receive(text: string): void {
    this.watch("in", text);
    let message: any;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }

    switch (message.type) {
      case "welcome":
        return this.onWelcome(message.room);
      case "state":
        return this.onState(message.state, message.version);
      case "state_patch":
        return this.onStatePatch(message.patch, message.version);
      case "players":
        this.snapshot = { ...this.snapshot, players: message.players, host: message.host };
        return this.emit("players", message.players);
      case "room_info":
        this.snapshot = { ...this.snapshot, visibility: message.visibility, name: message.name, in_progress: message.in_progress };
        return this.emit("info", { visibility: message.visibility, name: message.name, inProgress: message.in_progress });
      case "screen":
        this.snapshot = { ...this.snapshot, screen: { online: message.online } };
        return this.emit("screen", message.online);
      case "host_changed":
        this.snapshot = { ...this.snapshot, host: message.host };
        return this.emit("host", message.host, message.reason);
      case "message":
        return this.emit("message", message.data, message.from);
      case "error":
        return this.emit("error", new TgbError(message.code, message.message));
      case "bye":
        return this.onBye(message.reason);
    }
  }

  private onWelcome(room: RoomSnapshot): void {
    const hostChanged = room.host !== this.snapshot.host;
    const screenWasOnline = this.screen?.online;
    this.snapshot = room;
    this.reconnectDelay = RECONNECT_FIRST_MS;
    this.failedReconnects = 0;
    this.status = "online";

    // First what was waiting, then the events: whatever their handlers send must come later.
    const freshSince = Date.now() - QUEUED_MESSAGE_TTL_MS;
    for (const { text, at } of this.queue.splice(0)) {
      if (at >= freshSince) this.transmit(text);
    }
    this.ping(); // from now on the server expects pings: it will notice if the page freezes

    this.emit("connection", "online");
    // The full state after a (re)connect: we may have missed something.
    this.emit("state", room.state);
    this.emit("players", room.players);
    if (hostChanged) this.emit("host", room.host, "host_timed_out");
    if (this.screen && this.screen.online !== screenWasOnline) this.emit("screen", this.screen.online);

    if (this.firstWelcome) {
      this.firstWelcome.resolve();
      this.firstWelcome = null;
    }
  }

  private onState(state: Json, version: number): void {
    this.snapshot = { ...this.snapshot, state, version };
    this.emit("state", state);
  }

  private onStatePatch(patch: Json, version: number): void {
    if (version !== this.snapshot.version + 1) {
      // We missed a change: reconnect and get the whole state.
      this.socket?.close();
      return;
    }
    const state = applyMergePatch(this.snapshot.state, patch);
    this.onState(state, version);
  }

  private onBye(reason: string): void {
    if (reason === "server_stopping") return; // the server is restarting: the socket will close and we will reconnect
    this.finish(reason as CloseReason);
  }

  private finish(reason: CloseReason): void {
    if (this.status === "closed") return;
    this.setStatus("closed");
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.onVisibility) document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.onNetwork) {
      window.removeEventListener("offline", this.onNetwork);
      window.removeEventListener("online", this.onNetwork);
    }
    this.queue = [];
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.emit("closed", reason);
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.emit("connection", status);
  }
}

export type { RoomSnapshot };
