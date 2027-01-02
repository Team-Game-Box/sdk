// The built-in interface of the SDK (the "UI kit"): widgets that draw what the core only announces.
// Each widget is on by default and is switched off separately (`ui: { signIn: "none" }`); whatever
// a widget does, it does with the public methods (`tgb.auth`, `tgb.player`, `tgb.review`), so a
// game that draws its own interface has the same powers.

import type { AuthApi } from "../site-auth.ts";
import type { SignInRequest, SignInResult } from "../signin.ts";
import { resolveLook, type Look, type UiLook } from "./host.ts";
import { SignInFlow } from "./signin-flow.ts";
import { openReviewCard, type CardHandle } from "./review-card.ts";
import type { ReviewKind } from "../review.ts";
import { openSignInPanel, type PanelHandle } from "./signin-panel.ts";

export type WidgetMode = "builtin" | "none";

/** `TGB.connect({ ui })`. `false` turns the whole kit off. */
export interface UiOptions extends UiLook {
  /** The on-page sign-in panel (`mode: "inline"`): `"builtin"` by default. With `"none"` the game draws its own on `tgb.on("signin:open")`. */
  signIn?: WidgetMode;
  /** The invitation card that `tgb.review.suggest()` draws for a person who has played enough: `"builtin"` by default. With `"none"` `suggest()` draws nothing and says `{ shown: false, reason: "not_signed_in" }`, so the game draws its own card from `status()`. */
  review?: WidgetMode;
}

/** What the kit needs from the SDK. */
export interface UiHooks {
  auth: AuthApi;
  on(event: "signin:open", handler: (request: SignInRequest) => void): () => void;
  on(event: "signin:close", handler: (result: SignInResult) => void): () => void;
  /** The language of the game (`connect({ lang })`). */
  lang: string;
}

/** `tgb.ui`. */
export interface UiApi {
  /** Whether the kit works here: a browser, and not turned off with `ui: false`. */
  readonly enabled: boolean;
  /** Change the looks and words for what the kit draws next (and the panel that is open, when it is next drawn). */
  configure(look: UiLook): void;
  /** Close what is open and stop listening. */
  destroy(): void;
}

export class UiKit implements UiApi {
  readonly enabled: boolean;
  private options: UiOptions;
  private readonly hooks: UiHooks;
  private look: Look;
  private panel: { flow: SignInFlow; handle: PanelHandle } | null = null;
  private readonly offs: (() => void)[] = [];

  constructor(hooks: UiHooks, options: UiOptions | false | undefined) {
    this.hooks = hooks;
    this.options = options || {};
    this.look = resolveLook(this.options, hooks.lang);
    this.enabled = options !== false && typeof document !== "undefined";
    if (!this.enabled) return;
    if (this.options.signIn !== "none") {
      this.offs.push(hooks.on("signin:open", (request) => this.openSignIn(request)));
      this.offs.push(hooks.on("signin:close", () => this.closeSignIn()));
    }
  }

  configure(look: UiLook): void {
    this.options = { ...this.options, ...look };
    this.look = resolveLook(this.options, this.hooks.lang);
  }

  destroy(): void {
    for (const off of this.offs.splice(0)) off();
    this.closeSignIn();
  }

  private openSignIn(request: SignInRequest): void {
    // The window and same-tab ways are TGB's pages: there is nothing to draw.
    if (request.mode !== "inline" || this.panel) return;
    const flow = new SignInFlow(this.hooks.auth, request);
    // The game's `ui.lang` wins; else the language the sign-in was asked in.
    const look = this.options.lang ? this.look : resolveLook({ ...this.options, lang: request.lang }, this.hooks.lang);
    this.panel = { flow, handle: openSignInPanel(flow, look) };
  }

  /** The invitation card of `tgb.review.suggest()`. Used by the SDK, not by games. */
  inviteToRate(card: { kind: ReviewKind | null; stage: "invite" | "rate"; container: HTMLElement | null }): CardHandle {
    return openReviewCard(this.look, card);
  }

  private closeSignIn(): void {
    const panel = this.panel;
    this.panel = null;
    panel?.handle.close();
  }
}
