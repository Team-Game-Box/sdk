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
}

/** One sign-in attempt that is waiting for the person to come back. */
interface Pending {
  state: string;
  verifier: string;
  redirectUri: string;
  /** Where to put the person back after a same-tab return (the page with its query). */
  returnTo: string;
  mode: "popup" | "redirect";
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
  };
}

/** Refresh the access token this long before it ends. */
const REFRESH_EARLY_MS = 120_000;
/** A token that ends sooner than this counts as ended. */
const FRESH_MARGIN_MS = 60_000;
/** After the window closes, wait for the signal that may still be on its way. */
const CLOSED_GRACE_MS = 1500;
/** How long to wait for the person in the window. */
const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

export class PlayerAuth extends Emitter<{ change: [PlayerProfile | null] }> {
  private readonly http: Http;
  private readonly local: KeyValueStorage;
  private readonly gameId: string;
  private readonly page: Page | null;
  private session: Session | null;
  private refreshing: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(http: Http, local: KeyValueStorage, gameId: string, page: Page | null = browserPage()) {
    super();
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

  /**
   * Open the TGB sign-in window and wait for the person. Resolves with the player;
   * rejects with `sign_in_cancelled` if the window was closed, or `access_denied`
   * if the person refused. If the browser blocks the window, the page itself goes
   * to the sign-in and comes back: the promise never finishes then, but the page
   * loads again signed in.
   */
  async signIn(): Promise<PlayerProfile> {
    const page = this.page;
    if (!page || !globalThis.crypto?.subtle) throw new TgbError("not_supported", "signing in works in a browser only");

    const verifier = randomToken(32);
    const state = randomToken(16);
    const redirectUri = page.location.origin + page.location.pathname;
    const pending: Pending = {
      state,
      verifier,
      redirectUri,
      returnTo: page.location.pathname + page.location.search + page.location.hash,
      mode: "popup",
    };
    const query = new URLSearchParams({
      client: this.gameId,
      redirect_uri: redirectUri,
      code_challenge: await challengeOf(verifier),
      state,
    });
    const language = page.language.toLowerCase().startsWith("ru") ? "/ru" : "";
    const url = `${this.http.baseUrl}${language}/authorize/?${query}`;

    // Saved before the window opens: a window copies a tab's sessionStorage when it opens.
    this.writePending(pending);
    const popup = page.openPopup(url);
    if (!popup) {
      this.writePending({ ...pending, mode: "redirect" });
      page.navigate(url);
      return new Promise<PlayerProfile>(() => {});
    }
    return this.waitForReturn(popup, state);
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
        },
      });
      const session = sessionFrom(answer);
      this.adopt(session);
      channel?.post({ type: "signed-in", state, session } satisfies Signal);
    } catch (caught) {
      const failure = caught instanceof TgbError ? caught : new TgbError("sign_in_failed", String(caught));
      channel?.post({ type: "failed", state, code: failure.code, message: failure.message } satisfies Signal);
      if (pending.mode === "redirect" && failure.code !== "access_denied") console.warn("TGB: signing in failed:", failure.code, failure.message);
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

function sessionFrom(answer: TokenAnswer): Session {
  return {
    access: answer.access_token,
    refresh: answer.refresh_token,
    expiresAt: Date.now() + answer.expires_in * 1000,
    player: { id: answer.player.id, name: answer.player.name, avatar: answer.player.avatar_url ?? null },
  };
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
