// The built-in interface of the SDK (the "UI kit"): widgets that draw what the core only announces.
// Each widget is on by default and is switched off separately (`ui: { signIn: "none" }`); whatever
// a widget does, it does with the public methods (`tgb.auth`, `tgb.player`, `tgb.review`), so a
// game that draws its own interface has the same powers.

import type { AuthApi } from "../site-auth.ts";
import type { SignInRequest, SignInResult } from "../signin.ts";
import { resolveLook, type Look, type UiLook } from "./host.ts";
import { SignInFlow } from "./signin-flow.ts";
import { mountProfileBadge, type BadgeHandle, type BadgePlayer } from "./profile-badge.ts";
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
  /** The profile badge in the top right corner (name, "Save name and progress", sign out): `"builtin"` by default. With `"none"` the game shows the player itself (`tgb.player`, `tgb.on("player:change")`); `tgb.ui.profile.mount(element)` still works. */
  profile?: WidgetMode;
}

/** What the kit needs from the SDK. */
export interface UiHooks {
  auth: AuthApi;
  on(event: "signin:open", handler: (request: SignInRequest) => void): () => void;
  on(event: "signin:close", handler: (result: SignInResult) => void): () => void;
  /** The language of the game (`connect({ lang })`). */
  lang: string;
  /** Who plays now, or `null`. */
  player(): BadgePlayer | null;
  onPlayerChange(handler: () => void): () => void;
  signIn(options: { reason: string }): Promise<unknown>;
  rename(name: string): Promise<unknown>;
  signOut(): void;
  /** An account can be renamed on the TGB origin only. */
  canRenameAccount(): boolean;
}

/** `tgb.ui.profile`. */
export interface ProfileUi {
  /** Draw the badge inside this element instead of the corner of the page. */
  mount(element: HTMLElement): void;
  /** Remove the badge. */
  unmount(): void;
}

/** `tgb.ui`. */
export interface UiApi {
  /** Whether the kit works here: a browser, and not turned off with `ui: false`. */
  readonly enabled: boolean;
  /** Change the looks and words for what the kit draws next (and the panel that is open, when it is next drawn). */
  configure(look: UiLook): void;
  /** The profile badge. */
  readonly profile: ProfileUi;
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
  private badge: BadgeHandle | null = null;
  readonly profile: ProfileUi = { mount: (element) => this.mountBadge(element), unmount: () => this.unmountBadge() };

  constructor(hooks: UiHooks, options: UiOptions | false | undefined) {
    this.hooks = hooks;
    this.options = options || {};
    this.look = resolveLook(this.options, hooks.lang);
    this.enabled = options !== false && typeof document !== "undefined";
    if (!this.enabled) return;
    if (this.options.profile !== "none") {
      const start = () => this.mountBadge(null);
      if (document.body) queueMicrotask(start);
      else document.addEventListener("DOMContentLoaded", start, { once: true });
    }
    if (this.options.signIn !== "none") {
      this.offs.push(hooks.on("signin:open", (request) => this.openSignIn(request)));
      this.offs.push(hooks.on("signin:close", () => this.closeSignIn()));
    }
  }

  configure(look: UiLook): void {
    this.options = { ...this.options, ...look };
    this.look = resolveLook(this.options, this.hooks.lang);
    this.badge?.refresh(this.look);
  }

  destroy(): void {
    for (const off of this.offs.splice(0)) off();
    this.closeSignIn();
    this.unmountBadge();
  }

  private mountBadge(place: HTMLElement | null): void {
    if (!this.enabled) return;
    this.unmountBadge();
    const hooks = this.hooks;
    this.badge = mountProfileBadge(this.look, place, {
      player: () => hooks.player(),
      signIn: (reason) => void hooks.signIn({ reason }).catch(() => {}),
      rename: (name) => hooks.rename(name),
      signOut: () => hooks.signOut(),
      emailAvailable: () => hooks.auth.email.available,
      canRename: () => !hooks.player()?.signedIn || hooks.canRenameAccount(),
    });
    // The off function of the change listener goes with the badge.
    const off = hooks.onPlayerChange(() => this.badge?.refresh());
    const badge = this.badge;
    const destroy = badge.destroy;
    badge.destroy = () => {
      off();
      destroy();
    };
  }

  private unmountBadge(): void {
    this.badge?.destroy();
    this.badge = null;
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
