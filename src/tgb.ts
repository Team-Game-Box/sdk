// SDK for TGB (Team Game Box).
//
//   import { TGB } from "@team-game-box/sdk";
//
//   const tgb = await TGB.connect({ key: "tgb_pk_..." });
//   await tgb.player("Ann");                 // anonymous player, remembered in this browser
//   const room = await tgb.createRoom();     // or tgb.joinRoom("KQZT")
//   room.on("state", (state) => render(state));
//   room.on("message", (data, from) => ...);
//   if (room.isHost) room.setState({ round: 1 });
//
// The SDK hides the details: where the state lives, how the connection works,
// reconnecting after the tab was in the background, and host changes.

import { Http, TgbError } from "./http.ts";
import { Room, type RoomSnapshot } from "./room.ts";
import { GameStorage } from "./storage.ts";
import { Leaderboards } from "./leaderboards.ts";

export { TgbError } from "./http.ts";
export { Room } from "./room.ts";
export type { ConnectionStatus, CloseReason, HostChangeReason, Recipient, RoomEvents, RoomPlayer, RoomSettings } from "./room.ts";
export { GameStorage, Collection, type StoredDocument, type FindQuery, type FieldCondition } from "./storage.ts";
export { Leaderboards, Leaderboard, type LeaderboardEntry, type SubmitResult, type TopOptions } from "./leaderboards.ts";
export { applyMergePatch, createMergePatch, type Json } from "./merge-patch.ts";

export const DEFAULT_URL = "https://tgb.kovalev.app";

export interface ConnectOptions {
  /** The game's public key (`tgb_pk_...`). */
  key: string;
  /** TGB address. https://tgb.kovalev.app by default. */
  url?: string;
  /** Where to remember the player between runs. localStorage by default, memory in Node. */
  storage?: KeyValueStorage;
}

/** Key-value storage, like localStorage. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface GameInfo {
  id: string;
  name: string;
  /** Whether the game has rooms, and in which mode. The SDK takes care of it. */
  roomMode: "server" | "p2p" | null;
}

export interface PlayerInfo {
  id: string;
  name: string;
}

export interface CreateRoomOptions {
  /** How many players can join. */
  maxPlayers?: number;
  /** After how many seconds a missing host is replaced. 60 by default. */
  hostTimeoutSeconds?: number;
  /** Initial state. */
  state?: unknown;
}

interface StoredPlayer extends PlayerInfo {
  token: string;
}

export class TGB {
  readonly game: GameInfo;
  /** Game storage (collections from `features.storage`). */
  readonly storage: GameStorage;
  /** Leaderboards (from `features.leaderboards`). */
  readonly leaderboards: Leaderboards;
  private readonly http: Http;
  private readonly local: KeyValueStorage;
  private me: StoredPlayer | null;

  private constructor(http: Http, game: GameInfo, local: KeyValueStorage) {
    this.http = http;
    this.game = game;
    this.local = local;
    this.storage = new GameStorage(http);
    this.leaderboards = new Leaderboards(http, () => this.requirePlayer().token);
    this.me = readJson<StoredPlayer>(local, this.storageKey("player"));
  }

  /** Connect to TGB: check the key and read the game settings. */
  static async connect(options: ConnectOptions): Promise<TGB> {
    const http = new Http(options.url ?? DEFAULT_URL, options.key);
    const answer = await http.request<{ game: { id: string; name: string; features: { rooms?: "server" | "p2p" } } }>(
      "/v1/games/me",
    );
    const game: GameInfo = {
      id: answer.game.id,
      name: answer.game.name,
      roomMode: answer.game.features.rooms ?? null,
    };
    return new TGB(http, game, options.storage ?? defaultStorage());
  }

  /** The current player, if there is one (for example, from last time). */
  get currentPlayer(): PlayerInfo | null {
    return this.me && { id: this.me.id, name: this.me.name };
  }

  /**
   * An anonymous player. If this browser already has a player with this name and
   * the server remembers them, returns that player; otherwise creates a new one.
   */
  async player(name: string): Promise<PlayerInfo> {
    if (this.me) {
      try {
        const known = await this.http.request<PlayerInfo>("/v1/players/me", { playerToken: this.me.token });
        if (known.name === name.trim() || !name.trim()) return known;
      } catch (error) {
        if (!(error instanceof TgbError) || error.code !== "unknown_player") throw error;
      }
    }
    return this.newPlayer(name);
  }

  /** Create a new player, even if this browser already has one. */
  async newPlayer(name: string): Promise<PlayerInfo> {
    const created = await this.http.request<{ player: PlayerInfo; token: string }>("/v1/players", {
      method: "POST",
      body: { name },
    });
    this.me = { ...created.player, token: created.token };
    writeJson(this.local, this.storageKey("player"), this.me);
    return created.player;
  }

  /** Create a room. I am its host. */
  async createRoom(options: CreateRoomOptions = {}): Promise<Room> {
    this.requireSupportedRooms();
    const me = this.requirePlayer();
    const snapshot = await this.http.request<RoomSnapshot>("/v1/rooms", {
      method: "POST",
      playerToken: me.token,
      body: {
        max_players: options.maxPlayers,
        host_timeout_seconds: options.hostTimeoutSeconds,
        state: options.state,
      },
    });
    return this.enter(snapshot);
  }

  /** Join a room by its code (or come back to it after a page reload). */
  async joinRoom(code: string): Promise<Room> {
    this.requireSupportedRooms();
    const me = this.requirePlayer();
    const snapshot = await this.http.request<RoomSnapshot>(`/v1/rooms/${encodeURIComponent(code.trim().toUpperCase())}/join`, {
      method: "POST",
      playerToken: me.token,
    });
    return this.enter(snapshot);
  }

  /** The code of the room the player was in last (to come back after a reload). */
  lastRoomCode(): string | null {
    return this.local.getItem(this.storageKey("room"));
  }

  /** Forget the last room (for example, the player chose to leave it). */
  forgetLastRoom(): void {
    this.local.removeItem(this.storageKey("room"));
  }

  private async enter(snapshot: RoomSnapshot): Promise<Room> {
    if (snapshot.mode === "p2p") {
      throw new TgbError("not_supported", "p2p rooms are not supported by this SDK version yet");
    }
    const me = this.requirePlayer();
    const room = new Room(this.http, me.token, me.id, snapshot);
    await room.open();

    this.local.setItem(this.storageKey("room"), room.code);
    room.on("closed", (reason) => {
      if (reason === "left" || reason === "kicked") this.forgetLastRoom();
    });
    return room;
  }

  /** Check before the request, so as not to take a place in the room for nothing. */
  private requireSupportedRooms(): void {
    if (this.game.roomMode === null) throw new TgbError("no_rooms", "this game has no rooms enabled");
    if (this.game.roomMode === "p2p") {
      throw new TgbError("not_supported", "p2p rooms are not supported by this SDK version yet");
    }
  }

  private requirePlayer(): StoredPlayer {
    if (!this.me) throw new TgbError("no_player", "call tgb.player(name) first");
    return this.me;
  }

  /** Storage key: server address + game. A player of one server is never sent to another. */
  private storageKey(what: string): string {
    return `tgb:${this.http.baseUrl}:${this.game.id}:${what}`;
  }
}

function defaultStorage(): KeyValueStorage {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // localStorage can be blocked (private mode, iframe): use memory then.
  }
  const memory = new Map<string, string>();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => void memory.set(key, value),
    removeItem: (key) => void memory.delete(key),
  };
}

function readJson<T>(storage: KeyValueStorage, key: string): T | null {
  try {
    const text = storage.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(storage: KeyValueStorage, key: string, value: unknown): void {
  storage.setItem(key, JSON.stringify(value));
}
