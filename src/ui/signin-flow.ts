// The sign-in panel without its looks: what step it is on, what is busy, what went wrong.
// The view (signin-panel.ts) draws it; tests drive it directly. The game's own panel can
// use the same calls (`tgb.auth`) without it: the flow has no secrets.

import { Emitter } from "../events.ts";
import { TgbError } from "../http.ts";
import type { AuthApi, SiteAccount } from "../site-auth.ts";
import type { SignInRequest } from "../signin.ts";

export type FlowStep = "choose" | "code";
export type FlowBusy = "passkey" | "register" | "continue" | "email" | "code" | null;
/** A note under the buttons. `hint` is gentle (the person dismissed a dialog), `error` is a failure. */
export type FlowNote = { kind: "hint" | "error"; key: "passkeyCancelled" | "passkeyUnsupported" | "passkeyUnsupportedEmail" | "passkeyExists" | "failed" | "badCode" } | null;

export interface FlowState {
  step: FlowStep;
  busy: FlowBusy;
  note: FlowNote;
  /** The TGB site account already signed in on this page ("Continue as ..."), or `null`. */
  account: SiteAccount | null;
  /** Show the fingerprint button (methods include passkey and the browser can). */
  passkey: boolean;
  /** Show the email part (methods include email and the server can send letters). */
  email: boolean;
  /** After a dismissed dialog: offer to create an account. */
  offerRegister: boolean;
  address: string;
  /** When the code may be sent again, in milliseconds since 1970; 0 when it may be now. */
  resendAt: number;
}

const RESEND_AFTER_MS = 45_000;

export class SignInFlow extends Emitter<{ change: [] }> {
  readonly request: SignInRequest;
  private readonly auth: AuthApi;
  private readonly now: () => number;
  private closed = false;
  state: FlowState;

  constructor(auth: AuthApi, request: SignInRequest, now: () => number = Date.now) {
    super();
    this.auth = auth;
    this.request = request;
    this.now = now;
    this.state = {
      step: "choose",
      busy: null,
      note: null,
      account: null,
      passkey: request.methods.includes("passkey") && auth.passkey.supported,
      email: request.methods.includes("email") && auth.email.available,
      offerRegister: false,
      address: "",
      resendAt: 0,
    };
    // The browser cannot do passkeys and email is off: still say why.
    if (request.methods.includes("passkey") && !auth.passkey.supported && !this.state.email) this.state.note = { kind: "error", key: "passkeyUnsupported" };
  }

  /** Look for a TGB site session: "Continue as ...". A failure is not shown: the person can still use the buttons. */
  async start(): Promise<void> {
    try {
      const account = await this.auth.session();
      if (account && !this.closed) this.set({ account });
    } catch {
      /* no session known */
    }
  }

  /** Fingerprint / Face ID for an account the person already has. */
  passkeyLogin(): Promise<void> {
    return this.run("passkey", () => this.auth.passkey.login(), true);
  }

  /** A new account with a passkey. */
  passkeyRegister(): Promise<void> {
    return this.run("register", () => this.auth.passkey.register(), false);
  }

  continueAs(): Promise<void> {
    return this.run("continue", () => this.auth.continue(), false);
  }

  /** Step one of email: send the code. */
  async sendCode(address: string): Promise<void> {
    const clean = address.trim();
    if (!clean || this.state.busy) return;
    this.set({ busy: "email", note: null, address: clean });
    try {
      await this.auth.email.start(clean);
      this.set({ busy: null, step: "code", resendAt: this.now() + RESEND_AFTER_MS });
    } catch (error) {
      this.fail(error);
    }
  }

  /** Step two of email: the code from the letter. */
  async verifyCode(code: string): Promise<void> {
    const clean = code.replace(/\s+/g, "");
    if (!clean || this.state.busy) return;
    await this.run("code", () => this.auth.email.verify(clean), false);
  }

  async resend(): Promise<void> {
    if (this.now() < this.state.resendAt) return;
    await this.sendCode(this.state.address);
  }

  /** Back to the first step ("Another email"). */
  back(): void {
    this.set({ step: "choose", note: null, busy: null });
  }

  /** The person closed the panel. */
  cancel(): void {
    this.closed = true;
    this.auth.cancel();
  }

  /** The panel is gone (signed in, or cancelled elsewhere): stop touching the state. */
  dispose(): void {
    this.closed = true;
  }

  private async run(busy: Exclude<FlowBusy, null>, action: () => Promise<unknown>, offerRegister: boolean): Promise<void> {
    if (this.state.busy) return;
    this.set({ busy, note: null, offerRegister: false });
    try {
      await action();
      // Success: the core resolves `signIn` and the kit closes the panel on "signin:close".
      this.set({ busy: null });
    } catch (error) {
      this.fail(error, offerRegister);
    }
  }

  private fail(error: unknown, offerRegister = false): void {
    if (this.closed) return;
    const code = error instanceof TgbError ? error.code : "";
    let note: FlowNote = { kind: "error", key: "failed" };
    if (code === "passkey_cancelled") note = { kind: "hint", key: "passkeyCancelled" };
    else if (code === "passkey_not_supported") note = { kind: "error", key: this.state.email ? "passkeyUnsupportedEmail" : "passkeyUnsupported" };
    else if (code === "passkey_exists") note = { kind: "hint", key: "passkeyExists" };
    else if (["invalid_code", "wrong_code", "code_expired", "too_many_attempts"].includes(code)) note = { kind: "error", key: "badCode" };
    this.set({ busy: null, note, offerRegister: offerRegister && code === "passkey_cancelled" });
  }

  private set(change: Partial<FlowState>): void {
    this.state = { ...this.state, ...change };
    this.emit("change");
  }
}
