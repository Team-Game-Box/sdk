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

import { Presence } from "./presence.ts";
import { PlayerAuth, type PlayerProfile } from "./signin.ts";
import { Http, TgbError, type RoomIdentity } from "./http.ts";
import { Room, SCREEN_ID, type RoomSnapshot, type Visibility } from "./room.ts";
import { Rooms } from "./public-rooms.ts";
import { GameStorage } from "./storage.ts";
import { Leaderboards } from "./leaderboards.ts";
import { Traffic, type TrafficObserver } from "./traffic.ts";
import { Studio, studioSeat } from "./studio.ts";
import { observe } from "./observe.ts";

export { TgbError } from "./http.ts";
export { Room } from "./room.ts";
export type { ConnectionStatus, CloseReason, HostChangeReason, Recipient, RoomEvents, RoomInfo, RoomPlayer, RoomScreen, RoomSettings, RoomUpdate, Visibility } from "./room.ts";
export { Rooms, ExplorePublic, type PublicRoom, type ExploreEvents } from "./public-rooms.ts";
export { roomCodeFromLink } from "./join-link.ts";
export { GameStorage, Collection, type StoredDocument, type FindQuery, type FieldCondition } from "./storage.ts";
export { Leaderboards, Leaderboard, type LeaderboardEntry, type SubmitResult, type TopOptions } from "./leaderboards.ts";
export type { TrafficEvent, TrafficObserver } from "./traffic.ts";
export type { PlayerProfile } from "./signin.ts";
export { applyMergePatch, createMergePatch, type Json } from "./merge-patch.ts";

export const DEFAULT_URL = "https://tgb.kovalev.app";

export interface ConnectOptions {
  /** The game's public key (`tgb_pk_...`). */
  key: string;
  /** TGB address. https://tgb.kovalev.app by default. */
  url?: string;
  /** Where to remember the player between runs. localStorage by default, memory in Node. */
  storage?: KeyValueStorage;
  /**
   * Watch the exchange with the server: every HTTP request and every WebSocket
   * message, with the time, the status and the data. The game key and the
   * tokens are always hidden. Without it the SDK does not build the events.
   * An error thrown by the callback does not affect the game.
   */
  onTraffic?: TrafficObserver;
  /**
   * Send the presence signal every 30 seconds while the player is in the game
   * (`true` by default). It is how the platform counts the players' time, also
   * for games without rooms. A hidden browser tab sends nothing.
   */
  presence?: boolean;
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
  /** Public rooms settings, or `null` if the game does not use public rooms. */
  publicRooms: { joinInProgress: boolean; roomNames: boolean } | null;
}

/** The part of `GET /v1/games/me` that the SDK needs. */
interface GameAnswer {
  game: {
    id: string;
    name: string;
    features: {
      rooms?: "server" | "p2p";
      studio?: boolean;
      public_rooms?: { join_in_progress?: boolean; room_names?: boolean } | null;
    };
    /** `max_message_kb` is missing if the server is older than the SDK. */
    limits?: { max_message_kb?: number };
  };
}

export interface PlayerInfo {
  id: string;
  name: string;
}

/**
 * `tgb.player`: call it with a name to get an anonymous player, or use it to sign in
 * with a TGB account. Before the person signs in everything works as it always did.
 */
export interface PlayerApi {
  /** An anonymous player, remembered in this browser. If the person is signed in, returns the signed-in player and ignores the name. */
  (name: string): Promise<PlayerInfo>;
  /** The current player's id (in this game), or `null` if there is no player yet. */
  readonly id: string | null;
  /** The current player's name: the account's name if signed in, `null` if there is no player yet. */
  readonly name: string | null;
  /** The signed-in player's avatar address, or `null` (anonymous players have none). */
  readonly avatar: string | null;
  /** Whether the person is signed in with a TGB account. */
  readonly signedIn: boolean;
  /**
   * Open the TGB sign-in window (a popup, or this tab if the browser blocks popups)
   * and wait. The person signs in with any method or plays as a guest, then agrees
   * the first time. Rejects with `sign_in_cancelled` (the window was closed) or
   * `access_denied` (the person refused). The game's site must be in the game's
   * `allowed_origins`. The sign-in is remembered and renewed by the SDK.
   */
  signIn(): Promise<PlayerProfile>;
  /** Forget the sign-in on this device. The person can revoke the game's access in their TGB account. */
  signOut(): void;
  /** Subscribe to `"change"`: the player who signed in, or `null` after signing out. Returns a function that unsubscribes. */
  on(event: "change", handler: (player: PlayerProfile | null) => void): () => void;
}

/** The body of `POST /v1/rooms`. Fields left out stay out: the server picks the defaults. */
export function createRoomBody(options: CreateRoomOptions | CreateScreenRoomOptions): Record<string, unknown> {
  return {
    max_players: options.maxPlayers,
    host_timeout_seconds: "hostTimeoutSeconds" in options ? options.hostTimeoutSeconds : undefined,
    empty_timeout_seconds: options.emptyTimeoutSeconds,
    state: options.state,
    visibility: options.visibility,
    name: options.name,
  };
}

export interface CreateRoomOptions {
  /** How many players can join. */
  maxPlayers?: number;
  /** After how many seconds a missing host is replaced. 60 by default. */
  hostTimeoutSeconds?: number;
  /** How many seconds an empty room (nobody connected) lives before it is deleted. 60 to 1800, 900 (15 minutes) by default. */
  emptyTimeoutSeconds?: number;
  /** Initial state. */
  state?: unknown;
  /** `"private"` by default: joined by the code only. `"public"`: listed in `tgb.rooms.explorePublic()` (needs `features.public_rooms`). */
  visibility?: Visibility;
  /** The name shown in the list of public rooms, if the game uses names. */
  name?: string;
}

export interface CreateScreenRoomOptions {
  /** How many players can join. The screen is not a player and takes no place. */
  maxPlayers?: number;
  /** How many seconds a room with nobody connected lives. 60 to 1800, 900 by default. A room with the screen online is not empty. */
  emptyTimeoutSeconds?: number;
  /** Initial state. */
  state?: unknown;
  /** As in `createRoom`: a screen can open its room to the public list. */
  visibility?: Visibility;
  name?: string;
}

/** The screen's room, remembered in this browser. The token proves that we are its screen. */
interface StoredScreenRoom {
  code: string;
  token: string;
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
  /** Public rooms: `tgb.rooms.explorePublic()` follows the list of open rooms. */
  readonly rooms: Rooms;
  /** The player: `tgb.player(name)`, `tgb.player.signIn()`, `tgb.player.name`. See `PlayerApi`. */
  readonly player: PlayerApi;
  private readonly http: Http;
  private readonly maxMessageKb: number | undefined;
  private readonly local: KeyValueStorage;
  private me: StoredPlayer | null;
  private readonly presence: Presence | null;
  private readonly auth: PlayerAuth;

  private constructor(http: Http, game: GameInfo, local: KeyValueStorage, maxMessageKb?: number, presence = true) {
    this.http = http;
    this.maxMessageKb = maxMessageKb;
    this.game = game;
    this.local = local;
    this.storage = new GameStorage(http);
    this.auth = new PlayerAuth(http, local, game.id);
    this.leaderboards = new Leaderboards(http, () => this.requirePlayer().token);
    this.rooms = new Rooms(http);
    this.me = readJson<StoredPlayer>(local, this.storageKey("player"));
    this.presence = presence ? new Presence(http) : null;
    this.player = this.createPlayerApi();
    this.auth.on("change", () => this.followSignIn());
  }

  /** Connect to TGB: check the key and read the game settings. */
  static async connect(options: ConnectOptions): Promise<TGB> {
    const url = options.url ?? DEFAULT_URL;
    const traffic = new Traffic();
    if (options.onTraffic) traffic.add(options.onTraffic);
    const seat = studioSeat();
    const studio = seat === null ? null : new Studio(seat, url);
    if (studio) traffic.add(studio.observe);

    const http = new Http(url, options.key, traffic);
    let answer: GameAnswer;
    try {
      answer = await http.request<GameAnswer>("/v1/games/me");
    } catch (error) {
      studio?.decide(false);
      throw error;
    }
    // The studio shows the traffic of games whose owner allowed it, and only them.
    const inStudio = studio !== null && answer.game.features.studio === true;
    studio?.decide(inStudio);
    if (studio && !inStudio) traffic.remove(studio.observe);
    const storage = options.storage ?? defaultStorage();
    const game: GameInfo = {
      id: answer.game.id,
      name: answer.game.name,
      roomMode: answer.game.features.rooms ?? null,
      publicRooms: answer.game.features.public_rooms
        ? {
            joinInProgress: answer.game.features.public_rooms.join_in_progress ?? true,
            roomNames: answer.game.features.public_rooms.room_names ?? false,
          }
        : null,
    };
    const tgb = new TGB(http, game, inStudio ? studio.storage(storage) : storage, answer.game.limits?.max_message_kb, options.presence !== false);
    // Back from the TGB sign-in page, or signed in last time?
    await tgb.auth.finishReturn();
    await tgb.auth.restore();
    if (tgb.auth.profile) tgb.followSignIn();
    // Someone watches: the game also gets objects that report its calls.
    return traffic.active ? observe(tgb, "tgb", traffic) : tgb;
  }

  /** The current player, if there is one (for example, from last time). */
  get currentPlayer(): PlayerInfo | null {
    const me = this.current();
    return me && { id: me.id, name: me.name };
  }

  /**
   * An anonymous player. If this browser already has a player with this name and
   * the server remembers them, returns that player; otherwise creates a new one.
   */
  private async anonymousPlayer(name: string): Promise<PlayerInfo> {
    const signedIn = this.signedInPlayer();
    if (signedIn) return { id: signedIn.id, name: signedIn.name };
    if (this.me) {
      try {
        const known = await this.http.request<PlayerInfo>("/v1/players/me", { playerToken: this.me.token });
        if (known.name === name.trim() || !name.trim()) {
          this.presence?.start(this.me.token);
          return known;
        }
      } catch (error) {
        if (!(error instanceof TgbError) || error.code !== "unknown_player") throw error;
      }
    }
    return this.newPlayer(name);
  }

  /** Create a new player, even if this browser already has one. A signed-in person stays the signed-in player. */
  async newPlayer(name: string): Promise<PlayerInfo> {
    const signedIn = this.signedInPlayer();
    if (signedIn) return { id: signedIn.id, name: signedIn.name };
    const created = await this.http.request<{ player: PlayerInfo; token: string }>("/v1/players", {
      method: "POST",
      body: { name },
    });
    this.me = { ...created.player, token: created.token };
    writeJson(this.local, this.storageKey("player"), this.me);
    this.presence?.start(created.token);
    return created.player;
  }

  /** Create a room. I am its host. */
  async createRoom(options: CreateRoomOptions = {}): Promise<Room> {
    this.requireSupportedRooms();
    await this.auth.ensureFresh();
    const me = this.requirePlayer();
    const snapshot = await this.http.request<RoomSnapshot>("/v1/rooms", {
      method: "POST",
      playerToken: me.token,
      body: createRoomBody(options),
    });
    return this.enterAsPlayer(snapshot);
  }

  /**
   * Create a room run by this shared screen (a TV or a laptop), with the phones
   * as controllers. The screen is the host but not a player: `tgb.player()` is
   * not needed. The host role never moves to a phone; if the screen goes away,
   * the game waits for it. This browser remembers the room, see `resumeScreenRoom`.
   */
  async createScreenRoom(options: CreateScreenRoomOptions = {}): Promise<Room> {
    this.requireSupportedRooms();
    const { screen_token: token, ...snapshot } = await this.http.request<RoomSnapshot & { screen_token: string }>(
      "/v1/rooms",
      {
        method: "POST",
        body: { screen: true, ...createRoomBody(options) },
      },
    );
    const saved: StoredScreenRoom = { code: snapshot.code, token };
    writeJson(this.local, this.storageKey("screen"), saved);
    return this.enterAsScreen(snapshot, token);
  }

  /**
   * Come back to the room this browser was the screen of (after a reload, for
   * example). `null` if there was none or it is closed: create a new one then.
   * If the server cannot be reached, throws: the room may still be there.
   */
  async resumeScreenRoom(): Promise<Room | null> {
    this.requireSupportedRooms();
    const saved = readJson<StoredScreenRoom>(this.local, this.storageKey("screen"));
    if (!saved) return null;
    try {
      const snapshot = await this.http.request<RoomSnapshot>(`/v1/rooms/${encodeURIComponent(saved.code)}/screen`, {
        screenToken: saved.token,
      });
      return await this.enterAsScreen(snapshot, saved.token);
    } catch (error) {
      const isGone = error instanceof TgbError && ["room_not_found", "unknown_screen"].includes(error.code);
      if (!isGone) throw error;
      this.forgetScreenRoom(saved.token);
      return null;
    }
  }

  /** Join a room by its code (or come back to it after a page reload). */
  async joinRoom(code: string): Promise<Room> {
    this.requireSupportedRooms();
    await this.auth.ensureFresh();
    const me = this.requirePlayer();
    const snapshot = await this.http.request<RoomSnapshot>(`/v1/rooms/${encodeURIComponent(code.trim().toUpperCase())}/join`, {
      method: "POST",
      playerToken: me.token,
    });
    return this.enterAsPlayer(snapshot);
  }

  /** The code of the room the player was in last (to come back after a reload). */
  lastRoomCode(): string | null {
    return this.local.getItem(this.storageKey("room"));
  }

  /** Forget the last room (for example, the player chose to leave it). */
  forgetLastRoom(): void {
    this.local.removeItem(this.storageKey("room"));
  }

  private async enterAsPlayer(snapshot: RoomSnapshot): Promise<Room> {
    const me = this.requirePlayer();
    // A getter: a signed-in player's token is renewed while the room is open.
    const tgb = this;
    const identity = {
      get playerToken() {
        return tgb.current()?.token ?? me.token;
      },
    };
    const room = await this.openRoom(snapshot, me.id, identity);

    this.local.setItem(this.storageKey("room"), room.code);
    room.on("closed", (reason) => {
      const isOver = ["left", "kicked", "room_ended", "screen_timed_out"].includes(reason);
      if (isOver) this.forgetLastRoom();
    });
    return room;
  }

  private async enterAsScreen(snapshot: RoomSnapshot, token: string): Promise<Room> {
    const room = await this.openRoom(snapshot, SCREEN_ID, { screenToken: token });
    room.on("closed", (reason) => {
      if (reason === "room_ended") this.forgetScreenRoom(token);
    });
    return room;
  }

  private async openRoom(snapshot: RoomSnapshot, me: string, identity: RoomIdentity): Promise<Room> {
    if (snapshot.mode === "p2p") {
      throw new TgbError("not_supported", "p2p rooms are not supported by this SDK version yet");
    }
    const room = new Room(this.http, identity, me, snapshot, this.maxMessageKb);
    await room.open();
    return room;
  }

  /** Forget the screen's room, unless this browser already remembers a newer one. */
  private forgetScreenRoom(token: string): void {
    const key = this.storageKey("screen");
    if (readJson<StoredScreenRoom>(this.local, key)?.token === token) this.local.removeItem(key);
  }

  /** Check before the request, so as not to take a place in the room for nothing. */
  private requireSupportedRooms(): void {
    if (this.game.roomMode === null) throw new TgbError("no_rooms", "this game has no rooms enabled");
    if (this.game.roomMode === "p2p") {
      throw new TgbError("not_supported", "p2p rooms are not supported by this SDK version yet");
    }
  }

  private requirePlayer(): StoredPlayer {
    const me = this.current();
    if (!me) throw new TgbError("no_player", "call tgb.player(name) or tgb.player.signIn() first");
    return me;
  }

  /** The signed-in player if there is one, otherwise this browser's anonymous player. */
  private current(): StoredPlayer | null {
    return this.signedInPlayer() ?? this.me;
  }

  private signedInPlayer(): (StoredPlayer & { avatar: string | null }) | null {
    const profile = this.auth.profile;
    const token = this.auth.token;
    return profile && token ? { ...profile, token } : null;
  }

  /** `tgb.player`: the call for anonymous players with the sign-in on it. */
  private createPlayerApi(): PlayerApi {
    const call = (name: string) => this.anonymousPlayer(name);
    const read = (get: () => unknown) => ({ get, enumerable: true });
    return Object.defineProperties(call, {
      id: read(() => this.current()?.id ?? null),
      name: read(() => this.current()?.name ?? null),
      avatar: read(() => this.signedInPlayer()?.avatar ?? null),
      signedIn: read(() => this.auth.profile !== null),
      signIn: { value: () => this.auth.signIn(), enumerable: true },
      signOut: { value: () => this.auth.signOut(), enumerable: true },
      on: { value: (event: "change", handler: (player: PlayerProfile | null) => void) => this.auth.on(event, handler), enumerable: true },
    }) as unknown as PlayerApi;
  }

  /** Signed in or out: the presence signal goes on for the player who is current now. */
  private followSignIn(): void {
    if (this.auth.profile) this.presence?.start(() => this.auth.token);
    else if (this.me) this.presence?.start(this.me.token);
    else this.presence?.stop();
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
