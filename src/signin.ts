// Signing in with a TGB account: OAuth 2.0 "authorization code + PKCE" for a game
// without a secret (ADR 011 of the platform, docs: api/signin).
//
// The flow:
//   1. `signIn()` makes a random verifier, opens the TGB sign-in window (a popup;
//      in the same tab if the browser blocks popups) and remembers the attempt.
//   2. The person signs in and agrees. The TGB site navigates the window to the
//      game's page with `?code=&state=` (it is not `postMessage`: that fails when a
//      browser cuts the window from the page that opened it).
//   3. `finishReturn()` runs when the game connects. It sees the code, swaps it for
//      tokens and tells the opening tab (a BroadcastChannel of the same site), then
//      closes the popup. Without a popup it just carries on in the same tab.
//   4. The access token lives an hour, the SDK refreshes it by itself with the
//      refresh token. Both are kept in the game's storage (localStorage).
//
// Three ways to sign in (`SignInOptions.mode`), the first two are described above:
//   - "window": the popup; "redirect": this tab (also the fallback of a blocked popup);
//   - "inline" (ADR 012): on the page, for games that live on the TGB origin. There is no
//     window and no navigation: the person signs in to the TGB site with a passkey (or
//     an email code, later) through `tgb.auth.*` (site-auth.ts), and `finishInline()` swaps
//     that site session for the game's tokens. The core has no interface: it says
//     "signin:open" and the game (or the UI kit) draws the panel.
//   - "auto": inline on the TGB origin when someone listens to "signin:open", otherwise "window".
// In every way the anonymous player's token goes along, so the server moves the player and
// its play time to the account (player-claim).
//
// The browser parts (window, popup, channel) are behind `Page`, so tests can
// replace them.

import { Emitter } from "./events.ts";
import { TgbError, type Http } from "./http.ts";
import type { KeyValueStorage } from "./tgb.ts";

/** The signed-in player as the game sees them. */
export interface PlayerProfile {
  /** The player's id in this game (another game sees another id for the same person). */
  id: string;
  /** The account's current name. */
  name: string;
  /** The avatar picture address, or `null`. */
  avatar: string | null;
}

/** The part of a token answer the SDK needs (`POST /v1/oauth/token`). */
interface TokenAnswer {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  player: { id: string; name: string; avatar_url?: string | null };
}

/** What is kept between page loads. */
interface Session {
  access: string;
  refresh: string;
  /** When the access token ends, in milliseconds since 1970. */
  expiresAt: number;
  player: PlayerProfile;
  /** How many seconds of an anonymous player's play the sign-in moved to the account, if it did. */
  claimedSeconds?: number;
}

/** How to sign in. */
export type SignInMode = "auto" | "inline" | "window" | "redirect";
/** A way for a person to prove who they are. */
export type SignInMethod = "passkey" | "email";

export interface SignInOptions {
  /** `"auto"` by default: on the page if the game lives on the TGB origin and something draws the panel, else in the TGB window (the same tab if the browser blocks it). */
  mode?: SignInMode;
  /** The methods to offer, in order. All available ones by default (email is not available yet). Tells the panel what to show; the TGB window decides itself. */
  methods?: SignInMethod[];
  /** The name for the account of a new player; the anonymous player's name by default. */
  name?: string;
  /** `"ru"` or `"en"`: the language of the window and the panel. The browser's language by default. */
  lang?: string;
  /** Why the game asks, for its own panel and for the log: `"review"`, `"ranked"`, whatever. */
  reason?: string;
  /** Anything that can be written as JSON: it comes back in `tgb.player.takeReturn()` after a same-tab sign-in, when the page has loaded again. */
  keep?: unknown;
}

/** What is asked of whoever draws the sign-in (`"signin:open"`). */
export interface SignInRequest {
  /** The mode chosen: never `"auto"`. */
  mode: Exclude<SignInMode, "auto">;
  methods: SignInMethod[];
  name: string | null;
  lang: "ru" | "en";
  reason: string | null;
}

/** How a sign-in ended (`"signin:close"`). */
export type SignInResult =
  | { ok: true; mode: SignInRequest["mode"]; player: PlayerProfile; claimedSeconds: number }
  | { ok: false; mode: SignInRequest["mode"]; code: string; message: string };

/** What a same-tab sign-in left for the page that loaded again (`tgb.player.takeReturn()`). */
export interface SignInReturn {
  ok: boolean;
  /** The error code if it failed (`access_denied`, ...). */
  code: string | null;
  reason: string | null;
  /** The `keep` the game gave to `signIn`. */
  keep: unknown;
}

/** The anonymous player that signing in takes over (player-claim). */
export interface AnonymousPlayer {
  token: string;
  name: string;
}

/** One sign-in attempt that is waiting for the person to come back. */
interface Pending {
  state: string;
  verifier: string;
  redirectUri: string;
  /** Where to put the person back after a same-tab return (the page with its query). */
  returnTo: string;
  mode: "popup" | "redirect";
  reason?: string | null;
  keep?: unknown;
}

/** What the returning page tells the tab that opened the window. */
type Signal =
  | { type: "signed-in"; state: string; session: Session }
  | { type: "failed"; state: string; code: string; message: string };

export interface Channel {
  post(message: unknown): void;
  listen(handler: (message: unknown) => void): void;
  close(): void;
}

/** The browser things signing in needs. */
export interface Page {
  location: { origin: string; pathname: string; search: string; hash: string };
  /** The person's language, for the language of the sign-in page. */
  language: string;
  /** Open the sign-in window. `null` if the browser did not allow it. */
  openPopup(url: string): { readonly closed: boolean } | null;
  /** Go to the sign-in page in this tab. */
  navigate(url: string): void;
  /** Change the address in the bar without leaving the page. */
  replaceUrl(url: string): void;
  closeWindow(): void;
  channel(name: string): Channel | null;
  /** Open the TGB rating widget: an overlay with a frame (`overlay`: the game is on the TGB origin) or a window. `null` if the browser did not allow it. */
  openWidget(url: string, overlay: boolean): { readonly closed: boolean; close(): void } | null;
  /** Hear `postMessage` from other windows and frames, with the sender's origin. Returns a function that stops listening. */
  onMessage(handler: (data: unknown, origin: string) => void): () => void;
}

/** The real browser, or `null` outside one (Node, a worker). */
export function browserPage(): Page | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  return {
    location: window.location,
    language: navigator.language || "en",
    openPopup: (url) => window.open(url, "tgb-signin", "popup=yes,width=480,height=720"),
    navigate: (url) => window.location.assign(url),
    replaceUrl: (url) => window.history.replaceState(null, "", url),
    closeWindow: () => window.close(),
    channel: (name) => {
      if (typeof BroadcastChannel === "undefined") return null;
      const channel = new BroadcastChannel(name);
      return {
        post: (message) => channel.postMessage(message),
        listen: (handler) => void (channel.onmessage = (event) => handler(event.data)),
        close: () => channel.close(),
      };
    },
    openWidget: (url, overlay) => (overlay ? overlayFrame(url) : popupWindow(url)),
    onMessage: (handler) => {
      const listener = (event: MessageEvent) => handler(event.data, event.origin);
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    },
  };
}

function popupWindow(url: string): { readonly closed: boolean; close(): void } | null {
  const win = window.open(url, "tgb-review", "popup=yes,width=480,height=720");
  return win && { get closed() { return win.closed; }, close: () => win.close() };
}

/** The widget in a frame over the page (the game is on the TGB origin, so the frame has the person's TGB cookie). Escape or a tap outside closes it. */
function overlayFrame(url: string): { readonly closed: boolean; close(): void } {
  const backdrop = document.createElement("div");
  backdrop.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5)";
  const frame = document.createElement("iframe");
  frame.src = url;
  frame.title = "TGB";
  frame.style.cssText = "width:min(480px,100%);height:min(720px,100%);border:0;border-radius:12px;background:#fff";
  backdrop.append(frame);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
  backdrop.addEventListener("click", (event) => event.target === backdrop && close());
  document.addEventListener("keydown", onKey);
  document.body.append(backdrop);
  return { get closed() { return closed; }, close };
}

/** Refresh the access token this long before it ends. */
const REFRESH_EARLY_MS = 120_000;
/** A token that ends sooner than this counts as ended. */
const FRESH_MARGIN_MS = 60_000;
/** After the window closes, wait for the signal that may still be on its way. */
const CLOSED_GRACE_MS = 1500;
/** How long to wait for the person in the window. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

export interface PlayerAuthEvents extends Record<string, unknown[]> {
  change: [PlayerProfile | null];
  open: [SignInRequest];
  close: [SignInResult];
}

export class PlayerAuth extends Emitter<PlayerAuthEvents> {
  private readonly http: Http;
  private readonly local: KeyValueStorage;
  private readonly gameId: string;
  private readonly page: Page | null;
  private session: Session | null;
  private refreshing: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inline: { request: SignInRequest; promise: Promise<PlayerProfile>; resolve: (player: PlayerProfile) => void; reject: (error: TgbError) => void } | null = null;
  private returned: SignInReturn | null = null;
  private readonly anonymous: () => AnonymousPlayer | null;
  /** Whether some page code draws the on-page panel: without it `auto` does not choose `inline`. */
  private readonly hasInlineUi: () => boolean;
  /** Whether signing in by email exists (the server side is not ready yet). */
  emailAvailable = false;

  constructor(
    http: Http,
    local: KeyValueStorage,
    gameId: string,
    page: Page | null = browserPage(),
    hooks: { anonymous?: () => AnonymousPlayer | null; hasInlineUi?: () => boolean } = {},
  ) {
    super();
    this.anonymous = hooks.anonymous ?? (() => null);
    this.hasInlineUi = hooks.hasInlineUi ?? (() => this.hasListeners("open"));
    this.http = http;
    this.local = local;
    this.gameId = gameId;
    this.page = page;
    this.session = this.readSession();
    if (this.session) this.scheduleRefresh();
  }

  /** The signed-in player, or `null`. */
  get profile(): PlayerProfile | null {
    return this.session?.player ?? null;
  }

  /** The current access token (it is also the player token), or `null`. */
  get token(): string | null {
    return this.session?.access ?? null;
  }

  /** The methods offered when the game does not choose. */
  defaultMethods(): SignInMethod[] {
    return this.emailAvailable ? ["passkey", "email"] : ["passkey"];
  }

  /** Whether the page is on the TGB origin: only then signing in can happen on the page. */
  get onSiteOrigin(): boolean {
    return this.page !== null && this.page.location.origin === new URL(this.http.baseUrl).origin;
  }

  /**
   * Sign in and wait for the person. Resolves with the player; rejects with
   * `sign_in_cancelled` (the window was closed, or `cancelSignIn()`) or `access_denied`
   * (the person refused). In `window` mode, if the browser blocks the window, the page
   * itself goes to the sign-in and comes back: the promise never finishes then, but
   * the page loads again signed in (see `takeReturn()`).
   *
   * In `inline` mode nothing is drawn here: `"open"` is emitted and the promise waits for
   * `finishInline()` (which `tgb.auth.passkey.login()` and the like call) or `cancelSignIn()`.
   */
  async signIn(options: SignInOptions = {}): Promise<PlayerProfile> {
    const page = this.page;
    if (!page || !globalThis.crypto?.subtle) throw new TgbError("not_supported", "signing in works in a browser only");

    const mode = this.resolveMode(options.mode ?? "auto");
    const anonymous = this.anonymous();
    const lang = normalizeLanguage(options.lang ?? page.language);
    const request: SignInRequest = {
      mode,
      methods: (options.methods ?? this.defaultMethods()).filter((method, at, all) => all.indexOf(method) === at),
      name: cleanName(options.name) ?? anonymous?.name ?? null,
      lang,
      reason: options.reason ?? null,
    };
    if (mode === "inline") return this.signInInline(request);

    const verifier = randomToken(32);
    const state = randomToken(16);
    const redirectUri = page.location.origin + page.location.pathname;
    const pending: Pending = {
      state,
      verifier,
      redirectUri,
      returnTo: page.location.pathname + page.location.search + page.location.hash,
      mode: mode === "redirect" ? "redirect" : "popup",
      reason: request.reason,
      keep: options.keep,
    };
    const query = new URLSearchParams({
      client: this.gameId,
      redirect_uri: redirectUri,
      code_challenge: await challengeOf(verifier),
      state,
      lang,
    });
    if (request.name) query.set("name", request.name);
    const url = `${this.http.baseUrl}${lang === "ru" ? "/ru" : ""}/authorize/?${query}`;

    this.emit("open", request);
    // Saved before the window opens: a window copies a tab's sessionStorage when it opens.
    this.writePending(pending);
    const popup = mode === "window" ? page.openPopup(url) : null;
    if (!popup) {
      this.writePending({ ...pending, mode: "redirect" });
      page.navigate(url);
      return new Promise<PlayerProfile>(() => {});
    }
    return this.closing(request, this.waitForReturn(popup, state));
  }

  /** `auto` becomes a real mode; a mode the page cannot use is an error. */
  private resolveMode(requested: SignInMode): SignInRequest["mode"] {
    if (requested === "inline") {
      if (!this.onSiteOrigin) throw new TgbError("inline_not_allowed", "signing in on the page works for games on the TGB origin only: use mode \"window\"");
      return "inline";
    }
    if (requested === "auto") return this.onSiteOrigin && this.hasInlineUi() ? "inline" : "window";
    return requested;
  }

  /** Tell the game how the attempt ended, then pass the result on. */
  private closing(request: SignInRequest, attempt: Promise<PlayerProfile>): Promise<PlayerProfile> {
    return attempt.then(
      (player) => {
        this.emit("close", { ok: true, mode: request.mode, player, claimedSeconds: this.session?.claimedSeconds ?? 0 });
        return player;
      },
      (error) => {
        const failure = error instanceof TgbError ? error : new TgbError("sign_in_failed", String(error));
        this.emit("close", { ok: false, mode: request.mode, code: failure.code, message: failure.message });
        throw error;
      },
    );
  }

  private signInInline(request: SignInRequest): Promise<PlayerProfile> {
    if (this.inline) return this.inline.promise;
    let settle!: { resolve: (player: PlayerProfile) => void; reject: (error: TgbError) => void };
    const promise = new Promise<PlayerProfile>((resolve, reject) => (settle = { resolve, reject }));
    const opened = { request, promise: this.closing(request, promise), ...settle };
    this.inline = opened;
    // An error nobody waits for (the game uses the events) is not an unhandled rejection.
    opened.promise.catch(() => {});
    this.emit("open", request);
    return opened.promise;
  }

  /** Whether an on-page sign-in is waiting for the person. */
  get inlineOpen(): SignInRequest | null {
    return this.inline?.request ?? null;
  }

  /** The person closed the panel: the waiting `signIn` rejects with `sign_in_cancelled`. `false` if none waits. */
  cancelSignIn(): boolean {
    const inline = this.inline;
    if (!inline) return false;
    this.inline = null;
    inline.reject(new TgbError("sign_in_cancelled", "the sign-in was cancelled"));
    return true;
  }

  /**
   * On-page sign-in, the last step: the TGB site session (the cookie that passkey or email
   * gave) is swapped for the game's tokens. Also the anonymous player is claimed.
   * Works without `signIn()` too: a game that draws its own panel can call it directly.
   */
  async finishInline(): Promise<PlayerProfile> {
    const anonymous = this.anonymous();
    let answer: TokenAnswer & { claimed_seconds?: number };
    try {
      answer = await this.http.request("/v1/oauth/inline", {
        method: "POST",
        site: true,
        hideBody: true,
        body: { client: this.gameId, player_token: anonymous?.token },
      });
    } catch (error) {
      // This game cannot sign in on the page at all: the waiting promise fails, the game may try the window.
      if (error instanceof TgbError && ["inline_not_allowed", "wrong_site"].includes(error.code) && this.inline) {
        const inline = this.inline;
        this.inline = null;
        inline.reject(error);
      }
      throw error;
    }
    const session = sessionFrom(answer);
    this.adopt(session);
    const inline = this.inline;
    this.inline = null;
    inline?.resolve(session.player);
    return session.player;
  }

  /** After a same-tab sign-in: how it went and what the game asked to keep. Once: the next call gives `null`. */
  takeReturn(): SignInReturn | null {
    const value = this.returned;
    this.returned = null;
    return value;
  }

  /** Forget the sign-in on this device. Access stays listed in the account until the person revokes it there. */
  signOut(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.local.removeItem(this.key("session"));
    this.local.removeItem(this.key("signin"));
    if (!this.session) return;
    this.session = null;
    this.emit("change", null);
  }

  /**
   * Run when the page loads: if the TGB site has just sent the person back with a
   * code, finish signing in. Does nothing for any other address.
   */
  async finishReturn(): Promise<void> {
    const page = this.page;
    if (!page) return;
    const query = new URLSearchParams(page.location.search);
    const state = query.get("state");
    const code = query.get("code");
    const error = query.get("error");
    if (!state || (!code && !error)) return;
    const pending = this.readPending();
    if (!pending || pending.state !== state) return; // not an attempt of ours

    this.local.removeItem(this.key("signin"));
    for (const name of ["code", "state", "error", "error_description"]) query.delete(name);
    const rest = query.toString();
    page.replaceUrl(pending.mode === "redirect" ? pending.returnTo : page.location.pathname + (rest ? `?${rest}` : "") + page.location.hash);

    const channel = pending.mode === "popup" ? page.channel(this.channelName()) : null;
    try {
      if (!code) throw refusal(error);
      const answer = await this.http.request<TokenAnswer>("/v1/oauth/token", {
        method: "POST",
        hideBody: true,
        body: {
          grant_type: "authorization_code",
          client_id: this.gameId,
          code,
          code_verifier: pending.verifier,
          redirect_uri: pending.redirectUri,
          player_token: this.anonymous()?.token,
        },
      });
      const session = sessionFrom(answer);
      this.adopt(session);
      channel?.post({ type: "signed-in", state, session } satisfies Signal);
      if (pending.mode === "redirect") {
        this.returned = { ok: true, code: null, reason: pending.reason ?? null, keep: pending.keep };
        this.emit("close", { ok: true, mode: "redirect", player: session.player, claimedSeconds: session.claimedSeconds ?? 0 });
      }
    } catch (caught) {
      const failure = caught instanceof TgbError ? caught : new TgbError("sign_in_failed", String(caught));
      channel?.post({ type: "failed", state, code: failure.code, message: failure.message } satisfies Signal);
      if (pending.mode === "redirect") {
        this.returned = { ok: false, code: failure.code, reason: pending.reason ?? null, keep: pending.keep };
        this.emit("close", { ok: false, mode: "redirect", code: failure.code, message: failure.message });
        if (failure.code !== "access_denied") console.warn("TGB: signing in failed:", failure.code, failure.message);
      }
    }
    if (pending.mode === "popup") page.closeWindow();
  }

  /** Run when the game connects: check that the saved sign-in still works. Network errors are not a reason to sign out. */
  async restore(): Promise<void> {
    const session = this.session;
    if (!session) return;
    if (session.expiresAt - Date.now() < FRESH_MARGIN_MS) return this.refresh(true).catch(() => {});
    try {
      const me = await this.http.request<{ id: string; name: string; avatar_url?: string | null }>("/v1/players/me", { playerToken: session.access });
      this.updatePlayer(me);
    } catch (error) {
      // The access was revoked (or the token is not accepted): the refresh token decides.
      if (error instanceof TgbError && error.status >= 400 && error.status < 500) await this.refresh(true).catch(() => {});
    }
  }

  /** Make sure the access token has time left. Never throws: a failed request will show it. */
  async ensureFresh(): Promise<void> {
    if (this.session && this.session.expiresAt - Date.now() < FRESH_MARGIN_MS) await this.refresh(true).catch(() => {});
  }

  /** Swap the refresh token for a new pair. Several calls at once make one request. */
  private refresh(force: boolean): Promise<void> {
    this.refreshing ??= this.doRefresh(force).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(force: boolean): Promise<void> {
    // Another tab of the game may have refreshed already: its tokens replace ours.
    const stored = this.readSession();
    if (stored && this.session && stored.refresh !== this.session.refresh) this.adopt(stored, false);
    const used = this.session;
    if (!used) return;
    if (!force && used.expiresAt - Date.now() > FRESH_MARGIN_MS) return;
    try {
      const answer = await this.http.request<TokenAnswer>("/v1/oauth/token", {
        method: "POST",
        hideBody: true,
        body: { grant_type: "refresh_token", client_id: this.gameId, refresh_token: used.refresh },
      });
      this.adopt(sessionFrom(answer));
    } catch (error) {
      if (error instanceof TgbError && error.code === "invalid_grant") {
        // Maybe another tab got there first with the refresh token: look before giving up.
        const newer = this.readSession();
        if (newer && newer.refresh !== used.refresh) this.adopt(newer);
        else this.signOut();
        return;
      }
      this.scheduleRefresh(30_000); // the network: try again soon
      throw error;
    }
  }

  private waitForReturn(popup: { readonly closed: boolean }, state: string): Promise<PlayerProfile> {
    const channel = this.page?.channel(this.channelName()) ?? null;
    const startedAt = Date.now();
    return new Promise<PlayerProfile>((resolve, reject) => {
      let closedAt: number | null = null;
      const end = (finish: () => void) => {
        clearInterval(poll);
        channel?.close();
        finish();
      };
      const cancelled = () => new TgbError("sign_in_cancelled", "the sign-in window was closed");
      channel?.listen((message) => {
        const signal = message as Signal | null;
        if (!signal || signal.state !== state) return;
        if (signal.type === "signed-in") {
          this.adopt(signal.session);
          end(() => resolve(signal.session.player));
        } else {
          end(() => reject(new TgbError(signal.code, signal.message)));
        }
      });
      const poll = setInterval(() => {
        const gone = popup.closed ? (closedAt ??= Date.now()) : null;
        if (gone === null && Date.now() - startedAt < SIGN_IN_TIMEOUT_MS) return;
        if (gone !== null && Date.now() - gone < CLOSED_GRACE_MS) return;
        // The window is closed and no signal came. Without a channel the session may still be in the storage.
        const stored = this.readSession();
        if (stored && stored.refresh !== this.session?.refresh) {
          this.adopt(stored);
          end(() => resolve(stored.player));
        } else {
          this.local.removeItem(this.key("signin"));
          end(() => reject(cancelled()));
        }
      }, 500);
      (poll as { unref?: () => void }).unref?.();
    });
  }

  /** Use this session: keep it, plan its refresh, tell the game. */
  private adopt(session: Session, announce = true): void {
    const changed = this.session?.player.id !== session.player.id || this.session?.player.name !== session.player.name || this.session === null;
    this.session = session;
    this.local.setItem(this.key("session"), JSON.stringify(session));
    this.scheduleRefresh();
    if (announce && changed) this.emit("change", session.player);
  }

  /** The name may have changed in the account since the last time. */
  private updatePlayer(view: { id: string; name: string; avatar_url?: string | null }): void {
    if (!this.session) return;
    const player = { id: view.id, name: view.name, avatar: view.avatar_url ?? null };
    this.adopt({ ...this.session, player });
  }

  private scheduleRefresh(delay?: number): void {
    if (this.timer) clearTimeout(this.timer);
    const session = this.session;
    if (!session) return;
    const wait = delay ?? Math.max(1000, session.expiresAt - Date.now() - REFRESH_EARLY_MS);
    this.timer = setTimeout(() => void this.refresh(true).catch(() => {}), wait);
    // A timer must not keep a Node process alive.
    (this.timer as { unref?: () => void }).unref?.();
  }

  private readSession(): Session | null {
    return readJson<Session>(this.local, this.key("session"));
  }

  private readPending(): Pending | null {
    return readJson<Pending>(this.local, this.key("signin"));
  }

  private writePending(pending: Pending): void {
    this.local.setItem(this.key("signin"), JSON.stringify(pending));
  }

  private key(what: string): string {
    return `tgb:${this.http.baseUrl}:${this.gameId}:${what}`;
  }

  private channelName(): string {
    return this.key("signin-channel");
  }
}

function sessionFrom(answer: TokenAnswer & { claimed_seconds?: number }): Session {
  return {
    claimedSeconds: answer.claimed_seconds,
    access: answer.access_token,
    refresh: answer.refresh_token,
    expiresAt: Date.now() + answer.expires_in * 1000,
    player: { id: answer.player.id, name: answer.player.name, avatar: answer.player.avatar_url ?? null },
  };
}

/** `"ru"` for Russian, `"en"` for everything else. */
export function normalizeLanguage(language: string | undefined): "ru" | "en" {
  return (language ?? "").toLowerCase().startsWith("ru") ? "ru" : "en";
}

/** A name for the account: trimmed, 32 characters at most; `null` if empty. */
function cleanName(name: string | undefined): string | null {
  const text = Array.from((name ?? "").trim().replace(/\s+/g, " ")).slice(0, 32).join("");
  return text || null;
}

function refusal(error: string | null): TgbError {
  return error === "access_denied"
    ? new TgbError("access_denied", "the person did not allow signing in")
    : new TgbError("sign_in_failed", `signing in failed: ${error ?? "no code"}`);
}

function readJson<T>(storage: KeyValueStorage, key: string): T | null {
  try {
    const text = storage.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

/** `bytes` random bytes as base64url text (32 bytes make a 43-character PKCE verifier). */
export function randomToken(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** `base64url(SHA-256(verifier))`, the PKCE `code_challenge` (method S256). */
export async function challengeOf(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(hash));
}

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
