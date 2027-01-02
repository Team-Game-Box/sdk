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
import { Emitter } from "./events.ts";
import { PlayerAuth, browserPage, type PlayerProfile, type SignInOptions, type SignInRequest, type SignInResult, type SignInReturn } from "./signin.ts";
import { UiKit, type UiApi, type UiOptions } from "./ui/kit.ts";
import { Review, type ReviewApi, type ReviewEvents } from "./review.ts";
import { SiteAuth, type AuthApi } from "./site-auth.ts";
import { issuedName } from "./names.ts";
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
export type { PlayerProfile, SignInMode, SignInMethod, SignInOptions, SignInRequest, SignInResult, SignInReturn } from "./signin.ts";
export type { AuthApi, PasskeyApi, EmailApi, SiteAccount, WebAuthn } from "./site-auth.ts";
export type { ReviewApi, ReviewStatus, ReviewOutcome, ReviewOpenOptions, ReviewReason, ReviewResult, ReviewKind } from "./review.ts";
export type { UiApi, UiOptions, WidgetMode } from "./ui/kit.ts";
export type { UiLook, ThemeOption, PanelStyle } from "./ui/host.ts";
export type { UiStrings, StringOverrides, UiLang } from "./ui/strings.ts";
export { issuedName } from "./names.ts";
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
  /**
   * An anonymous player with an issued name ("Brave Fox 4821") is made when the game connects,
   * so a person plays at once, with play time counted, and signing in later takes that player
   * over (`true` by default). `false`: no player until the game calls `tgb.player(name)` (or
   * `signIn`), for a game that asks the name itself.
   */
  autoName?: boolean;
  /** The built-in interface (sign-in panel, rating card, player badge): `false` turns it all off, or choose per widget and set the looks. See `UiOptions`. */
  ui?: UiOptions | false;
  /** `"ru"` or `"en"`: the language of issued names and of the sign-in. The browser's language by default. */
  lang?: string;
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

/** Who plays now, as `"player:change"` says it. `null`: nobody (signed out and the game has no anonymous player). */
export interface PlayerState extends PlayerInfo {
  avatar: string | null;
  /** Signed in with a TGB account, or anonymous. */
  signedIn: boolean;
}

/** The events of `tgb.on(...)`. */
export interface TgbEvents extends Record<string, unknown[]> {
  /** The player changed: signed in, signed out, renamed, or the anonymous player was made. */
  "player:change": [PlayerState | null];
  /** A sign-in starts. In `inline` mode somebody has to draw the panel (the game, or the UI kit); see `SignInRequest`. */
  "signin:open": [SignInRequest];
  /** A sign-in ended: signed in, cancelled or failed. */
  "signin:close": [SignInResult];
  /** The status of rating was read (`tgb.review`). */
  "review:status": ReviewEvents["review:status"];
  /** The TGB rating widget ended: `rated` or `closed`, no rating and no text. */
  "review:sent": ReviewEvents["review:sent"];
}

class Bus extends Emitter<TgbEvents> {
  fire<E extends keyof TgbEvents>(event: E, ...args: TgbEvents[E]): void {
    this.emit(event, ...args);
  }
  has(event: keyof TgbEvents): boolean {
    return this.hasListeners(event);
  }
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
   * Sign in with a TGB account and wait. The anonymous player's play time and
   * the name go to the account. `options` (all optional):
   *
   * - `mode`: `"auto"` (default), `"inline"` (on the page: a game on the TGB origin; the panel is
   *   drawn by whoever listens to `"signin:open"`, using `tgb.auth`), `"window"` (the TGB window;
   *   the same tab if the browser blocks it), `"redirect"` (the same tab at once).
   * - `methods`: what to offer, `["passkey", "email"]`; email is not available yet.
   * - `name`: the name for a new account; the anonymous player's by default.
   * - `lang`, `reason`, `keep`: see `SignInOptions`.
   *
   * Rejects with `sign_in_cancelled` or `access_denied`. A window needs the game's site in the
   * game's `allowed_origins`. The sign-in is remembered and renewed by the SDK.
   */
  signIn(options?: SignInOptions): Promise<PlayerProfile>;
  /** Close the on-page sign-in that waits: its `signIn` rejects with `sign_in_cancelled`. `false` if none waits. */
  cancelSignIn(): boolean;
  /**
   * Change the player's name. An anonymous player's name changes on the server (needs `PATCH /v1/players/me`,
   * else `not_supported`); a signed-in player's, in the TGB account, on the TGB origin only (elsewhere
   * pass `name` to `signIn`). 1–30 characters for an anonymous player, 2–32 for an account.
   */
  rename(name: string): Promise<PlayerState>;
  /** After a sign-in in the same tab and the page loading again: how it went and what `signIn({ keep })` kept. Once. */
  takeReturn(): SignInReturn | null;
  /** Forget the sign-in on this device. The person can revoke the game's access in their TGB account. */
  signOut(): void;
  /** Whether the player is anonymous (has a name from the game or an issued one, no account). */
  readonly anonymous: boolean;
  /** Subscribe to `"change"`: the player who signed in, or `null` after signing out. Returns a function that unsubscribes. (`tgb.on("player:change")` also tells about names and anonymous players.) */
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
  /** The name was issued by the SDK (`autoName`), not chosen by the game or the person: the game's own name replaces it. */
  auto?: boolean;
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
  /** Asking for a rating: `status()`, `suggest()`, `open()`. The rating is written by the TGB widget only. See `ReviewApi`. */
  readonly review: ReviewApi;
  /** The built-in interface: `tgb.ui.configure({ theme })`, `tgb.ui.destroy()`. See `UiApi`. */
  readonly ui: UiKit;
  private readonly http: Http;
  private readonly maxMessageKb: number | undefined;
  private readonly local: KeyValueStorage;
  private me: StoredPlayer | null;
  private readonly presence: Presence | null;
  private readonly signin: PlayerAuth;
  private readonly bus = new Bus();
  private readonly lang: string;
  private readonly autoName: boolean;
  /** `tgb.auth`: passkeys and email on the page, for the `inline` sign-in and for a panel of the game's own. */
  readonly auth: AuthApi;

  private constructor(http: Http, game: GameInfo, local: KeyValueStorage, maxMessageKb?: number, presence = true, options: { autoName?: boolean; lang?: string; ui?: UiOptions | false } = {}) {
    this.http = http;
    this.maxMessageKb = maxMessageKb;
    this.game = game;
    this.local = local;
    this.storage = new GameStorage(http);
    this.lang = options.lang ?? browserPage()?.language ?? "en";
    this.autoName = options.autoName !== false;
    this.signin = new PlayerAuth(http, local, game.id, browserPage(), {
      anonymous: () => (this.me ? { token: this.me.token, name: this.me.name } : null),
      hasInlineUi: () => this.bus.has("signin:open"),
    });
    this.auth = new SiteAuth(http, this.signin, undefined, () => this.me?.name ?? null);
    this.ui = new UiKit({ auth: this.auth, on: (event: any, handler: any) => this.bus.on(event, handler), lang: this.lang,
      player: () => this.playerState(),
      onPlayerChange: (handler) => this.bus.on("player:change", () => handler()),
      signIn: (signInOptions) => this.signin.signIn(signInOptions),
      rename: (name) => this.rename(name),
      signOut: () => this.signin.signOut(),
      canRenameAccount: () => this.signin.onSiteOrigin,
    }, options.ui);
    this.review = new Review({
      http,
      gameId: game.id,
      page: browserPage(),
      lang: () => this.lang,
      token: () => this.signin.token,
      ensureFresh: () => this.signin.ensureFresh(),
      signIn: (signInOptions) => this.signin.signIn(signInOptions),
      anonymousToken: () => this.me?.token ?? null,
      invite: this.ui.enabled && (options.ui || {}).review !== "none" ? (card) => this.ui.inviteToRate(card) : null,
      fire: (event, ...args) => this.bus.fire(event, ...args),
    });
    this.leaderboards = new Leaderboards(http, () => this.requirePlayer().token);
    this.rooms = new Rooms(http);
    this.me = readJson<StoredPlayer>(local, this.storageKey("player"));
    this.presence = presence ? new Presence(http) : null;
    this.player = this.createPlayerApi();
    this.signin.on("change", () => this.onSignInChange());
    this.signin.on("open", (request) => this.bus.fire("signin:open", request));
    this.signin.on("close", (result) => this.bus.fire("signin:close", result));
  }

  /** Subscribe to `"player:change"`, `"signin:open"` and `"signin:close"`. Returns a function that unsubscribes. */
  on<E extends keyof TgbEvents>(event: E, handler: (...args: TgbEvents[E]) => void): () => void {
    return this.bus.on(event, handler);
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
    const tgb = new TGB(http, game, inStudio ? studio.storage(storage) : storage, answer.game.limits?.max_message_kb, options.presence !== false, options);
    // Back from the TGB sign-in page, or signed in last time?
    await tgb.signin.finishReturn();
    await tgb.signin.restore();
    if (tgb.signin.profile) tgb.followSignIn();
    else if (tgb.autoName) await tgb.issueAnonymous();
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
   * A player whose name the SDK issued (`autoName`) takes the game's name instead, and
   * keeps the play time: the name is changed, not the player (if the server can).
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
        if (this.me.auto) {
          try {
            return await this.renameAnonymous(name);
          } catch (error) {
            if (!(error instanceof TgbError) || !["not_supported", "bad_player_name"].includes(error.code)) throw error;
            // The server cannot rename yet: a new player with this name (the issued one had little time).
          }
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
    return this.createAnonymous(name, false);
  }

  private async createAnonymous(name: string, auto: boolean): Promise<PlayerInfo> {
    const created = await this.http.request<{ player: PlayerInfo; token: string }>("/v1/players", {
      method: "POST",
      body: { name },
    });
    this.me = { ...created.player, token: created.token, auto: auto || undefined };
    writeJson(this.local, this.storageKey("player"), this.me);
    this.presence?.start(created.token);
    this.announcePlayer();
    return created.player;
  }

  /**
   * The anonymous player with an issued name (`autoName`): from last time if the server
   * remembers them, a new one otherwise. A server that says no (the game has no player scope,
   * no network) leaves the game without a player, as before; the game's own `tgb.player(name)` still works.
   */
  private async issueAnonymous(): Promise<void> {
    try {
      if (this.me) {
        try {
          await this.http.request("/v1/players/me", { playerToken: this.me.token });
          this.presence?.start(this.me.token);
          return;
        } catch (error) {
          if (!(error instanceof TgbError) || error.code !== "unknown_player") return;
          this.me = null;
          this.local.removeItem(this.storageKey("player"));
        }
      }
      await this.createAnonymous(issuedName(this.lang), true);
    } catch {
      // No player is not a reason to fail connecting.
    }
  }

  private async renameAnonymous(name: string): Promise<PlayerInfo> {
    const me = this.me;
    if (!me) throw new TgbError("no_player", "there is no player to rename");
    const clean = name.trim();
    if (Array.from(clean).length < 1 || Array.from(clean).length > 30) throw new TgbError("bad_player_name", "a player name is 1 to 30 characters");
    try {
      const renamed = await this.http.request<PlayerInfo>("/v1/players/me", { method: "PATCH", playerToken: me.token, body: { name: clean } });
      this.me = { ...me, name: renamed.name ?? clean, auto: undefined };
    } catch (error) {
      if (error instanceof TgbError && [404, 405].includes(error.status) && error.code !== "unknown_player") {
        throw new TgbError("not_supported", "this server cannot rename an anonymous player");
      }
      throw error;
    }
    writeJson(this.local, this.storageKey("player"), this.me);
    this.announcePlayer();
    return { id: this.me.id, name: this.me.name };
  }

  /** `tgb.player.rename`. */
  private async rename(name: string): Promise<PlayerState> {
    const signedIn = this.signedInPlayer();
    if (signedIn) {
      if (!this.signin.onSiteOrigin) throw new TgbError("not_supported", "an account is renamed on the TGB origin only; pass the name to signIn instead");
      await this.http.request("/v1/accounts/me", { method: "PATCH", site: true, body: { name } });
      await this.signin.restore(); // the game's player has the account's name
    } else {
      await this.renameAnonymous(name);
    }
    const state = this.playerState();
    if (!state) throw new TgbError("no_player", "there is no player");
    return state;
  }

  /** Who plays now, for the events. */
  private playerState(): PlayerState | null {
    const signedIn = this.signedInPlayer();
    if (signedIn) return { id: signedIn.id, name: signedIn.name, avatar: signedIn.avatar, signedIn: true };
    return this.me ? { id: this.me.id, name: this.me.name, avatar: null, signedIn: false } : null;
  }

  private announcePlayer(): void {
    this.bus.fire("player:change", this.playerState());
  }

  /** The sign-in changed: the anonymous player is taken over (or gone) and the signed-in one plays; or the other way round. */
  private onSignInChange(): void {
    if (this.signin.profile && this.me) {
      // The server has moved the anonymous player to the account (or did not take the token): either way this token is of no use.
      this.me = null;
      this.local.removeItem(this.storageKey("player"));
    }
    this.followSignIn();
    this.announcePlayer();
    if (!this.signin.profile && !this.me && this.autoName) void this.issueAnonymous();
  }

  /** Create a room. I am its host. */
  async createRoom(options: CreateRoomOptions = {}): Promise<Room> {
    this.requireSupportedRooms();
    await this.signin.ensureFresh();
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
    await this.signin.ensureFresh();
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
    const profile = this.signin.profile;
    const token = this.signin.token;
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
      signedIn: read(() => this.signin.profile !== null),
      anonymous: read(() => this.signin.profile === null && this.me !== null),
      signIn: { value: (options?: SignInOptions) => this.signin.signIn({ lang: this.lang, ...options }), enumerable: true },
      cancelSignIn: { value: () => this.signin.cancelSignIn(), enumerable: true },
      rename: { value: (name: string) => this.rename(name), enumerable: true },
      takeReturn: { value: () => this.signin.takeReturn(), enumerable: true },
      signOut: { value: () => this.signin.signOut(), enumerable: true },
      on: { value: (event: "change", handler: (player: PlayerProfile | null) => void) => this.signin.on(event, handler), enumerable: true },
    }) as unknown as PlayerApi;
  }

  /** Signed in or out: the presence signal goes on for the player who is current now. */
  private followSignIn(): void {
    if (this.signin.profile) this.presence?.start(() => this.signin.token);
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
