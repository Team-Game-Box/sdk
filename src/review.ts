// Asking for a rating: `tgb.review` (ADR 012 of the platform, docs: api/reviews).
//
// The game does not write a rating or a text, and does not see them. Only the TGB widget
// (`/widget/review/?game=&origin=`, a page on the TGB origin) writes, with the person's own
// TGB session: a game's code could otherwise rate itself on behalf of players. The SDK
//   - reads the status by the signed-in player's token (may the person rate, did they already),
//   - opens the widget in a window (on a game of the TGB origin: an overlay with a frame),
//   - hears the outcome from the widget: `rated` or `closed`, nothing more.
// There are no timers and no automatic requests: the game calls `suggest()` or `open()` itself.
//
// The browser parts (window, overlay, messages) are behind `Page`, so tests can replace them.

import { TgbError, type Http } from "./http.ts";
import { normalizeLanguage, type Page, type PlayerProfile, type SignInOptions } from "./signin.ts";

/** What the person writes: a review (a game in the catalog) or feedback (a game in beta). */
export type ReviewKind = "review" | "feedback";

/** Why the SDK did not open the widget (or why the person cannot rate now). */
export type ReviewReason =
  /** The person has not signed in with a TGB account; their play time is not known yet. */
  | "not_signed_in"
  /** The person cancelled or refused the sign-in that `open()` asked for. */
  | "sign_in_cancelled"
  /** Less play time than the server asks for (`status.requiredSeconds`). */
  | "not_enough_play_time"
  /** The person's own game. */
  | "own_game"
  /** A review is there already (`suggest()` does not ask again; `open()` opens it for editing). */
  | "already_reviewed"
  /** Feedback only: the next message is possible later (`status.availableAt`). */
  | "too_soon"
  /** Feedback is taken while the game is in beta only. */
  | "not_in_beta"
  /** The server says no for another reason. */
  | "not_allowed"
  /** The person closed the widget earlier in this session: `suggest()` does not ask again. */
  | "declined"
  /** The widget is open already. */
  | "already_open"
  /** The browser did not allow the window: call `open()` from a tap. */
  | "popup_blocked"
  /** Not a browser: there is no widget. */
  | "no_browser"
  /** The server could not be asked (network, server error). */
  | "unavailable";

/** The answer of `tgb.review.status()`: no rating and no text, only what the game needs to decide. */
export interface ReviewStatus {
  /** Whether the person is signed in with a TGB account. Without it nothing else is known. */
  signedIn: boolean;
  /** `"feedback"` for a game in beta, `"review"` otherwise; `null` if not signed in (not known). */
  kind: ReviewKind | null;
  /** Whether the person may write now. */
  canReview: boolean;
  /** Why not, if `canReview` is `false`; else `null`. */
  reason: ReviewReason | null;
  /** How many seconds the account has played this game (the time of the anonymous player before signing in is included). */
  playSeconds: number;
  /** How many seconds the server asks for. */
  requiredSeconds: number;
  ownGame: boolean;
  /** A review exists (any status). `false` for feedback. */
  hasReview: boolean;
  /** Feedback: how many messages the person sent. `0` for a review. */
  sentCount: number;
  /** Feedback: when the next message is possible (seconds since 1970), or `null`. */
  availableAt: number | null;
}

/** How the widget ended. The rating and the text are not here and never will be. */
export type ReviewResult = "rated" | "closed";

/** What `suggest()` and `open()` give back. */
export type ReviewOutcome =
  | { shown: true; result: ReviewResult; kind: ReviewKind | null }
  | { shown: false; reason: ReviewReason; status: ReviewStatus | null };

export interface ReviewOpenOptions {
  /**
   * Sign in first if the person is not signed in (`true` by default for `open()`, `false` for `suggest()`).
   * Call it from a tap: the browser may block the second window otherwise.
   */
  signIn?: boolean | SignInOptions;
  /** `suggest()` for a person who has not signed in yet: draw the invitation card inside this element instead of over the bottom of the page (the built-in interface only). */
  container?: HTMLElement;
}

/** The events of `tgb.on(...)` that `tgb.review` adds. */
export interface ReviewEvents extends Record<string, unknown[]> {
  /** The status was read (by `status()`, `suggest()`, `open()`, or after the widget closed). */
  "review:status": [ReviewStatus];
  /** The widget ended: `rated` (the person sent a rating or a message) or `closed`. */
  "review:sent": [{ result: ReviewResult; kind: ReviewKind | null }];
}

/** `tgb.review`. */
export interface ReviewApi {
  /** May this person rate now? Never throws for "no": the answer says why. Rejects on a network error. */
  status(): Promise<ReviewStatus>;
  /**
   * Ask for a rating if it makes sense: opens the widget unless the person cannot rate, already did,
   * or closed the widget earlier in this session. Draws nothing itself. Never throws: when it does not
   * open the widget, `{ shown: false, reason }` says why. Resolves when the widget is closed.
   */
  suggest(options?: ReviewOpenOptions): Promise<ReviewOutcome>;
  /** Open the widget now (from the game's own "Rate" button). Signs in first if needed. Resolves when the widget is closed. */
  open(options?: ReviewOpenOptions): Promise<ReviewOutcome>;
}

/** What the SDK gives the review part. */
export interface ReviewHooks {
  http: Http;
  gameId: string;
  page: Page | null;
  lang: () => string;
  /** The signed-in player's access token, or `null`. */
  token: () => string | null;
  ensureFresh: () => Promise<void>;
  signIn: (options: SignInOptions) => Promise<PlayerProfile>;
  /** The anonymous player's token (`X-Player-Token`), or `null`: the status is read for them too. */
  anonymousToken?: () => string | null;
  /**
   * Draws the invitation card ("How do you like the game?") for `suggest()`, or `null` if nothing draws it
   * (`ui: { review: "none" }`, not a browser). `stage: "invite"`: the person is anonymous; `"rate"`: they
   * signed in and one more tap opens the widget (a browser lets a window open from a tap only).
   */
  invite?: ((card: { kind: ReviewKind | null; stage: "invite" | "rate"; container: HTMLElement | null }) => { answer: Promise<boolean>; close(): void }) | null;
  fire: <E extends keyof ReviewEvents>(event: E, ...args: ReviewEvents[E]) => void;
}

interface ReviewAnswer {
  kind?: string;
  play_seconds: number;
  required_seconds: number;
  own_game: boolean;
  can_review: boolean;
  has_review: boolean;
}

interface FeedbackAnswer {
  beta: boolean;
  play_seconds: number;
  required_seconds: number;
  own_game: boolean;
  available_at: number | null;
  can_send: boolean;
  sent_count?: number;
}

/** How often to look whether the widget's window was closed. */
const CLOSED_POLL_MS = 400;
/** After the window closes, wait for the message that may still be on its way. */
const CLOSED_GRACE_MS = 300;

const NOT_SIGNED_IN: ReviewStatus = {
  signedIn: false,
  kind: null,
  canReview: false,
  reason: "not_signed_in",
  playSeconds: 0,
  requiredSeconds: 0,
  ownGame: false,
  hasReview: false,
  sentCount: 0,
  availableAt: null,
};

export class Review implements ReviewApi {
  private readonly hooks: ReviewHooks;
  private declined = false;
  private opened: Promise<ReviewOutcome> | null = null;

  constructor(hooks: ReviewHooks) {
    this.hooks = hooks;
  }

  async status(): Promise<ReviewStatus> {
    const status = await this.read();
    this.hooks.fire("review:status", status);
    return status;
  }

  suggest(options: ReviewOpenOptions = {}): Promise<ReviewOutcome> {
    return this.present(true, options.signIn ?? false, options.container ?? null);
  }

  open(options: ReviewOpenOptions = {}): Promise<ReviewOutcome> {
    return this.present(false, options.signIn ?? true, null);
  }

  private async present(asking: boolean, signIn: boolean | SignInOptions, container: HTMLElement | null): Promise<ReviewOutcome> {
    if (this.opened) return { shown: false, reason: "already_open", status: null };
    if (!this.hooks.page) return { shown: false, reason: "no_browser", status: null };
    if (asking && this.declined) return { shown: false, reason: "declined", status: null };

    let status: ReviewStatus;
    try {
      status = await this.status();
      if (!status.signedIn && signIn) {
        try {
          await this.hooks.signIn({ reason: "review", ...(typeof signIn === "object" ? signIn : {}) });
        } catch (error) {
          if (error instanceof TgbError && ["sign_in_cancelled", "access_denied"].includes(error.code)) return { shown: false, reason: "sign_in_cancelled", status };
          return { shown: false, reason: "unavailable", status };
        }
        status = await this.status();
      }
    } catch {
      return { shown: false, reason: "unavailable", status: null };
    }

    if (this.opened) return { shown: false, reason: "already_open", status };
    // `open()` is the person's own wish: it asks nothing but the sign-in. `suggest()` is the game's idea: it respects the status.
    if (asking && !status.canReview) return { shown: false, reason: status.reason ?? "not_allowed", status };
    if (!status.signedIn) {
      // An anonymous person who has played enough (the server says `canReview`): invite them on the page.
      if (asking && this.hooks.invite) {
        const invited = this.invite(status, container);
        this.opened = invited;
        try {
          return await invited;
        } finally {
          this.opened = null;
        }
      }
      return { shown: false, reason: "not_signed_in", status };
    }

    const shown = this.show(status.kind);
    this.opened = shown;
    try {
      return await shown;
    } finally {
      this.opened = null;
    }
  }

  /**
   * The card on the page, then (on a tap) the sign-in, then the widget. The card draws no form:
   * the widget is TGB's. If the browser blocks the window (the sign-in took a while), a second card
   * asks for one more tap.
   */
  private async invite(status: ReviewStatus, container: HTMLElement | null): Promise<ReviewOutcome> {
    const draw = (stage: "invite" | "rate", kind: ReviewKind | null) => this.hooks.invite!({ kind, stage, container });
    if (!(await draw("invite", status.kind).answer)) {
      this.declined = true;
      return { shown: false, reason: "declined", status };
    }
    let fresh = status;
    try {
      await this.hooks.signIn({ reason: "review" });
      fresh = await this.status();
    } catch (error) {
      if (error instanceof TgbError && ["sign_in_cancelled", "access_denied"].includes(error.code)) return { shown: false, reason: "sign_in_cancelled", status };
      return { shown: false, reason: "unavailable", status };
    }
    // After signing in the time of the anonymous player is on the account; the server may still say no.
    if (!fresh.signedIn) return { shown: false, reason: "not_signed_in", status: fresh };
    if (!fresh.canReview && fresh.reason !== "already_reviewed") return { shown: false, reason: fresh.reason ?? "not_allowed", status: fresh };
    let outcome = await this.show(fresh.kind);
    if (!outcome.shown && outcome.reason === "popup_blocked") {
      if (!(await draw("rate", fresh.kind).answer)) {
        this.declined = true;
        return { shown: false, reason: "declined", status: fresh };
      }
      outcome = await this.show(fresh.kind);
    }
    return outcome;
  }

  /** Open the widget and wait until it says `rated` or `closed` (or its window is gone). */
  private show(kind: ReviewKind | null): Promise<ReviewOutcome> {
    const page = this.hooks.page!;
    const siteOrigin = new URL(this.hooks.http.baseUrl).origin;
    const lang = normalizeLanguage(this.hooks.lang());
    const query = new URLSearchParams({ game: this.hooks.gameId, origin: page.location.origin });
    const url = `${siteOrigin}${lang === "ru" ? "/ru" : ""}/widget/review/?${query}`;
    const overlay = page.location.origin === siteOrigin;

    let end!: (result: ReviewResult) => void;
    const outcome = new Promise<ReviewResult>((resolve) => (end = resolve));
    // Listen before opening: a quick widget may answer at once.
    const stop = page.onMessage((data, origin) => {
      if (origin !== siteOrigin) return;
      const message = data as { tgb?: unknown; result?: unknown } | null;
      if (!message || message.tgb !== "review-widget") return;
      if (message.result === "rated" || message.result === "closed") end(message.result);
    });
    const opened = page.openWidget(url, overlay);
    if (!opened) {
      stop();
      return Promise.resolve({ shown: false, reason: "popup_blocked", status: null });
    }
    let goneAt: number | null = null;
    const poll = setInterval(() => {
      if (!opened.closed) return;
      goneAt ??= Date.now();
      if (Date.now() - goneAt >= CLOSED_GRACE_MS) end("closed");
    }, CLOSED_POLL_MS);
    (poll as { unref?: () => void }).unref?.();

    return outcome.then(async (result) => {
      clearInterval(poll);
      stop();
      // The widget closes itself when it is a window; an overlay is removed here.
      if (!opened.closed) opened.close();
      if (result === "closed") this.declined = true;
      // The outcome is known; the new status is a bonus that may fail.
      const fresh = await this.status().then(
        (status) => status,
        () => null,
      );
      const shownKind = fresh?.kind ?? kind;
      this.hooks.fire("review:sent", { result, kind: shownKind });
      return { shown: true as const, result, kind: shownKind };
    });
  }

  /** Ask the server. Without a signed-in player there is nothing to ask. */
  private async read(): Promise<ReviewStatus> {
    await this.hooks.ensureFresh();
    const token = this.hooks.token();
    // Not signed in: an anonymous player is asked about with the game key and their own token (read-only,
    // the seconds played without signing in). `canReview` then means "may write after signing in".
    const anonymous = token ? null : (this.hooks.anonymousToken?.() ?? null);
    if (!token && !anonymous) return { ...NOT_SIGNED_IN };
    const auth = token ? { bearer: token } : { playerToken: anonymous! };
    const base = `/v1/catalog/games/${encodeURIComponent(this.hooks.gameId)}`;
    const mark = (status: ReviewStatus): ReviewStatus => (token ? status : { ...status, signedIn: false });
    try {
      return mark(fromReview(await this.hooks.http.request<ReviewAnswer>(`${base}/review`, auth)));
    } catch (error) {
      if (!(error instanceof TgbError)) throw error;
      if (error.code === "game_in_beta") {
        return mark(fromFeedback(await this.hooks.http.request<FeedbackAnswer>(`${base}/feedback`, auth)));
      }
      // The token is not accepted any more (and could not be renewed): the same as not signed in.
      if (error.code === "unknown_player" || error.code === "not_signed_in") return { ...NOT_SIGNED_IN };
      throw error;
    }
  }
}

function fromReview(answer: ReviewAnswer): ReviewStatus {
  let reason: ReviewReason | null = null;
  if (answer.own_game) reason = "own_game";
  else if (answer.has_review) reason = "already_reviewed";
  else if (answer.play_seconds < answer.required_seconds) reason = "not_enough_play_time";
  else if (!answer.can_review) reason = "not_allowed";
  return {
    signedIn: true,
    kind: "review",
    // "May leave a new review": a person who has one can still edit it through `open()`.
    canReview: reason === null,
    reason,
    playSeconds: answer.play_seconds,
    requiredSeconds: answer.required_seconds,
    ownGame: answer.own_game,
    hasReview: answer.has_review,
    sentCount: 0,
    availableAt: null,
  };
}

function fromFeedback(answer: FeedbackAnswer): ReviewStatus {
  let reason: ReviewReason | null = null;
  if (answer.own_game) reason = "own_game";
  else if (!answer.beta) reason = "not_in_beta";
  else if (answer.play_seconds < answer.required_seconds) reason = "not_enough_play_time";
  else if (answer.available_at !== null && answer.available_at * 1000 > Date.now()) reason = "too_soon";
  else if (!answer.can_send) reason = "not_allowed";
  return {
    signedIn: true,
    kind: "feedback",
    canReview: answer.can_send,
    reason: answer.can_send ? null : reason,
    playSeconds: answer.play_seconds,
    requiredSeconds: answer.required_seconds,
    ownGame: answer.own_game,
    hasReview: false,
    sentCount: answer.sent_count ?? 0,
    availableAt: answer.available_at,
  };
}
