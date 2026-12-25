// Public rooms: the live list of open rooms of this game.
//
//   const explore = await tgb.rooms.explorePublic();
//   explore.on("rooms", (rooms) => render(rooms));   // the list changed: draw it again
//   for (const room of explore.rooms) ...            // the current list
//   const room = await tgb.joinRoom(code);           // join one from the list
//   explore.close();                                 // stop following when the player has chosen
//
// A room is public if its host made it so: `tgb.createRoom({ visibility: "public" })`
// or `room.update({ visibility: "public" })`. Private rooms (the default) are
// joined only by their code and are never listed. The list is only for the
// game's own rooms. The game enables public rooms in its settings
// (`features.public_rooms`); the key needs the `rooms:list` scope.

import { Emitter } from "./events.ts";
import { safeValue } from "./traffic.ts";
import { TgbError, type Http } from "./http.ts";

/** A room in the list. */
export interface PublicRoom {
  code: string;
  /** The name the host gave, if the game uses room names. */
  name: string | null;
  players: number;
  maxPlayers: number;
  /** `false`: the lobby, `true`: the match is on. */
  inProgress: boolean;
  /** Whether a new player can enter now: there is a place and the game lets people into a running match. */
  joinable: boolean;
  /** The host's name (`null` for a room run by a screen). */
  hostName: string | null;
}

export type ExploreEvents = {
  /** The list changed in any way. Always the whole list, sorted by code. */
  rooms: [rooms: PublicRoom[]];
  /** A room appeared in the list. */
  added: [room: PublicRoom];
  /** Players, name or status of a room changed (for example, the match started). */
  updated: [room: PublicRoom];
  /** A room closed or became private. */
  removed: [code: string];
  /** `false` while the SDK reconnects: the list may be outdated until it is back. */
  connection: [online: boolean];
};

interface RoomAnswer {
  code: string;
  name: string | null;
  players: number;
  max_players: number;
  in_progress: boolean;
  joinable: boolean;
  host_name: string | null;
}

const RECONNECT_FIRST_MS = 500;
const RECONNECT_MAX_MS = 10_000;
/** The server expects some message from us at least this often. */
const HEARTBEAT_MS = 15_000;
/** No sign of life from the server for this long: the connection is dead. */
const ANSWER_TIMEOUT_MS = 30_000;

/** Entry point: `tgb.rooms`. */
export class Rooms {
  private readonly http: Http;

  /** @internal Created by `TGB`. */
  constructor(http: Http) {
    this.http = http;
  }

  /**
   * Open the list of public rooms of this game and keep it alive. Resolves
   * with the first list. Throws if the game does not use public rooms or the
   * key has no `rooms:list` scope (`missing_scope`).
   */
  async explorePublic(): Promise<ExplorePublic> {
    const explore = new ExplorePublic(this.http);
    await explore.open();
    return explore;
  }

  /** The list once, without following it. */
  async listPublic(): Promise<PublicRoom[]> {
    const answer = await this.http.request<{ rooms: RoomAnswer[] }>("/v1/public-rooms");
    return answer.rooms.map(toRoom);
  }
}

/** The live list. Close it when the player has chosen. */
export class ExplorePublic extends Emitter<ExploreEvents> {
  private readonly http: Http;
  private byCode = new Map<string, PublicRoom>();
  private socket: WebSocket | null = null;
  private closed = false;
  private online = false;
  private reconnectDelay = RECONNECT_FIRST_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastHeard = Date.now();
  private first: { resolve: () => void; reject: (error: TgbError) => void } | null = null;

  /** @internal Created by `Rooms.explorePublic`. */
  constructor(http: Http) {
    super();
    this.http = http;
  }

  /** The current list, sorted by code. */
  get rooms(): PublicRoom[] {
    return [...this.byCode.values()].sort((a, b) => (a.code < b.code ? -1 : 1));
  }

  /** Whether the list is connected now. */
  get connected(): boolean {
    return this.online;
  }

  /** Stop following the list. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.setOnline(false);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  /** @internal Connect and wait for the first list. */
  open(): Promise<void> {
    const ready = new Promise<void>((resolve, reject) => {
      this.first = { resolve, reject };
    });
    this.connect();
    this.heartbeat = setInterval(() => {
      if (Date.now() - this.lastHeard >= ANSWER_TIMEOUT_MS) this.dropConnection();
      else this.send({ type: "ping" });
    }, HEARTBEAT_MS);
    return ready;
  }

  protected override emit<E extends keyof ExploreEvents>(event: E, ...args: ExploreEvents[E]): void {
    const traffic = this.http.traffic;
    if (traffic.active) {
      const path = `rooms.explorePublic.${String(event)}`;
      traffic.emit({ kind: "event", direction: "in", method: "EVENT", path, name: String(event), data: safeValue(args) });
    }
    super.emit(event, ...args);
  }

  private connect(): void {
    this.reconnectTimer = null;
    const socket = new WebSocket(this.http.publicRoomsUrl());
    this.socket = socket;
    this.lastHeard = Date.now();
    this.watch("open");
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.lastHeard = Date.now();
      this.receive(String(event.data));
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.watch("close");
      void this.connectionLost();
    };
  }

  private async connectionLost(): Promise<void> {
    this.socket = null;
    if (this.closed) return;
    this.setOnline(false);
    if (this.first) {
      // Never connected: ask over HTTP why, to give the game a real error (for example `missing_scope`).
      const first = this.first;
      this.first = null;
      this.close();
      try {
        await this.http.request("/v1/public-rooms");
        first.reject(new TgbError("connection_failed", "could not connect to the list of public rooms"));
      } catch (error) {
        first.reject(error instanceof TgbError ? error : new TgbError("connection_failed", "could not connect to the list of public rooms"));
      }
      return;
    }
    this.reconnectTimer = setTimeout(() => this.connect(), this.reconnectDelay);
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
  }

  private dropConnection(): void {
    const socket = this.socket;
    if (!socket) return;
    void this.connectionLost();
    socket.close();
  }

  private send(message: { type: string }): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const text = JSON.stringify(message);
    this.socket.send(text);
    this.watch("out", text);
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
      case "snapshot": {
        this.byCode = new Map((message.rooms as RoomAnswer[]).map((room) => [room.code, toRoom(room)]));
        this.reconnectDelay = RECONNECT_FIRST_MS;
        this.setOnline(true);
        this.emit("rooms", this.rooms);
        if (this.first) {
          this.first.resolve();
          this.first = null;
        }
        return;
      }
      case "added":
      case "updated": {
        const room = toRoom(message.room);
        this.byCode.set(room.code, room);
        this.emit(message.type, room);
        return this.emit("rooms", this.rooms);
      }
      case "removed":
        this.byCode.delete(message.code);
        this.emit("removed", message.code);
        return this.emit("rooms", this.rooms);
    }
  }

  private setOnline(online: boolean): void {
    if (this.online === online) return;
    this.online = online;
    this.emit("connection", online);
  }

  private watch(what: "open" | "close" | "out" | "in", text?: string): void {
    const traffic = this.http.traffic;
    if (!traffic.active) return;
    const path = this.http.publicRoomsDisplayPath();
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
}

function toRoom(answer: RoomAnswer): PublicRoom {
  return {
    code: answer.code,
    name: answer.name,
    players: answer.players,
    maxPlayers: answer.max_players,
    inProgress: answer.in_progress,
    joinable: answer.joinable,
    hostName: answer.host_name,
  };
}
