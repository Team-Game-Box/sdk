// Signing in on the page (`mode: "inline"`, ADR 012): `tgb.auth`.
//
// A game that lives on the TGB origin (`tgb.kovalev.app/games/...`) shares the origin and the
// session cookie with the TGB site, so the person can sign in to the site right from the game's
// page: a passkey here, an email code later. Then `PlayerAuth.finishInline()` swaps that site
// session for the game's tokens. The pieces are public, so a game can draw its own panel:
//
//   const account = await tgb.auth.session();        // already signed in to the site? { id, name } or null
//   await tgb.auth.continue();                       // "Continue as ..."
//   await tgb.auth.passkey.login();                  // fingerprint or Face ID, an existing account
//   await tgb.auth.passkey.register({ name });       // a new account (or one more passkey)
//
// Every call that signs in resolves with the player and also finishes a waiting
// `tgb.player.signIn({ mode: "inline" })`. They work on a page of the TGB origin only
// (`inline_not_allowed` elsewhere): a passkey belongs to the TGB domain.
//
// The browser's WebAuthn is behind `WebAuthn`, so tests can replace it.

import { TgbError, type Http } from "./http.ts";
import type { PlayerAuth, PlayerProfile } from "./signin.ts";

/** The account of the TGB site that is signed in on this page. */
export interface SiteAccount {
  id: string;
  name: string;
}

/** The browser's passkeys, with the server's JSON in and out (base64url text, as the server sends it). */
export interface WebAuthn {
  readonly supported: boolean;
  create(options: { publicKey: Record<string, any> }): Promise<unknown>;
  get(options: { publicKey: Record<string, any> }): Promise<unknown>;
}

export interface PasskeyApi {
  /** Whether this browser can do passkeys. */
  readonly supported: boolean;
  /** Sign in with a passkey the person already has. Rejects with `passkey_cancelled` if they dismissed the system dialog (or have no passkey). */
  login(): Promise<PlayerProfile>;
  /**
   * Make a passkey and with it a new account (or, if the person is signed in to the TGB site
   * already, one more passkey for it). `name` is the account's name: the one of `signIn`, or the
   * anonymous player's, by default. Rejects with `passkey_cancelled` if the system dialog was dismissed.
   */
  register(options?: { name?: string; label?: string }): Promise<PlayerProfile>;
}

export interface EmailApi {
  /** Whether signing in by email works. `false` until the server can send the letters. */
  readonly available: boolean;
  /** Send a code to the address. */
  start(address: string): Promise<void>;
  /** Check the code from the letter and sign in. */
  verify(code: string): Promise<PlayerProfile>;
}

export interface AuthApi {
  readonly passkey: PasskeyApi;
  readonly email: EmailApi;
  /** The TGB site account that is signed in on this page, or `null`. Lets a panel offer "Continue as ...". */
  session(): Promise<SiteAccount | null>;
  /** Sign in as the account of the TGB site session (`session()` is not `null`): no questions asked. */
  continue(): Promise<PlayerProfile>;
  /** The person closed the panel: a waiting `tgb.player.signIn()` rejects with `sign_in_cancelled`. */
  cancel(): boolean;
}

/** Email sign-in is waiting for the mail service (task `email-login`). The calls exist so that panels can be written now. */
class EmailSignIn implements EmailApi {
  readonly available = false;
  async start(_address: string): Promise<void> {
    throw new TgbError("email_not_available", "signing in by email is not available yet");
  }
  async verify(_code: string): Promise<PlayerProfile> {
    throw new TgbError("email_not_available", "signing in by email is not available yet");
  }
}

export class SiteAuth implements AuthApi {
  readonly passkey: PasskeyApi;
  readonly email: EmailApi = new EmailSignIn();
  private readonly http: Http;
  private readonly auth: PlayerAuth;
  private readonly webauthn: WebAuthn | null;
  private readonly defaultName: () => string | null;

  constructor(http: Http, auth: PlayerAuth, webauthn: WebAuthn | null = browserWebAuthn(), defaultName: () => string | null = () => null) {
    this.http = http;
    this.auth = auth;
    this.webauthn = webauthn;
    this.defaultName = defaultName;
    this.passkey = {
      supported: webauthn?.supported ?? false,
      login: () => this.passkeyLogin(),
      register: (options) => this.passkeyRegister(options),
    };
  }

  async session(): Promise<SiteAccount | null> {
    this.requireSite();
    try {
      const answer = await this.http.request<{ account: { id: string; name: string } }>("/v1/accounts/me", { site: true });
      return { id: answer.account.id, name: answer.account.name };
    } catch (error) {
      if (error instanceof TgbError && error.status === 401) return null;
      throw error;
    }
  }

  async continue(): Promise<PlayerProfile> {
    this.requireSite();
    return this.auth.finishInline();
  }

  cancel(): boolean {
    return this.auth.cancelSignIn();
  }

  private async passkeyLogin(): Promise<PlayerProfile> {
    const webauthn = this.requirePasskeys();
    const start = await this.http.request<Ceremony>("/v1/accounts/passkey/login/start", { method: "POST", site: true, body: {} });
    const credential = await ask(() => webauthn.get({ publicKey: start.options.publicKey }));
    await this.http.request("/v1/accounts/passkey/login/finish", {
      method: "POST",
      site: true,
      body: { ceremony_id: start.ceremony_id, credential },
    });
    return this.auth.finishInline();
  }

  private async passkeyRegister(options: { name?: string; label?: string } = {}): Promise<PlayerProfile> {
    const webauthn = this.requirePasskeys();
    const name = options.name ?? this.auth.inlineOpen?.name ?? this.defaultName() ?? undefined;
    const start = await this.http.request<Ceremony>("/v1/accounts/passkey/register/start", { method: "POST", site: true, body: { name } });
    const credential = await ask(() => webauthn.create({ publicKey: start.options.publicKey }));
    await this.http.request("/v1/accounts/passkey/register/finish", {
      method: "POST",
      site: true,
      body: { ceremony_id: start.ceremony_id, credential, label: options.label ?? "" },
    });
    return this.auth.finishInline();
  }

  private requireSite(): void {
    if (!this.auth.onSiteOrigin) throw new TgbError("inline_not_allowed", "signing in on the page works for games on the TGB origin only");
  }

  private requirePasskeys(): WebAuthn {
    this.requireSite();
    if (!this.webauthn?.supported) throw new TgbError("passkey_not_supported", "this browser cannot use passkeys");
    return this.webauthn;
  }
}

interface Ceremony {
  ceremony_id: string;
  options: { publicKey: Record<string, any> };
}

/** The person's dismissing of the system dialog is not an error of the SDK. */
async function ask<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === "NotAllowedError" || name === "AbortError" || (error as Error | null)?.message === "cancelled") {
      throw new TgbError("passkey_cancelled", "the passkey dialog was dismissed");
    }
    if (name === "InvalidStateError") throw new TgbError("passkey_exists", "this device already has a passkey for the account");
    throw error;
  }
}

// --- The real browser: navigator.credentials, with the server's base64url text turned into buffers and back.

export function browserWebAuthn(): WebAuthn | null {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  return {
    get supported() {
      return "PublicKeyCredential" in window && !!navigator.credentials;
    },
    async create({ publicKey }) {
      const options = {
        ...publicKey,
        challenge: fromBase64Url(publicKey.challenge),
        user: { ...publicKey.user, id: fromBase64Url(publicKey.user.id) },
        excludeCredentials: descriptors(publicKey.excludeCredentials),
      } as PublicKeyCredentialCreationOptions;
      const credential = (await navigator.credentials.create({ publicKey: options })) as PublicKeyCredential | null;
      if (!credential) throw new Error("cancelled");
      const response = credential.response as AuthenticatorAttestationResponse;
      return {
        id: credential.id,
        rawId: toBase64Url(credential.rawId),
        type: credential.type,
        response: {
          attestationObject: toBase64Url(response.attestationObject),
          clientDataJSON: toBase64Url(response.clientDataJSON),
          transports: response.getTransports?.(),
        },
        extensions: {},
      };
    },
    async get({ publicKey }) {
      const options = {
        ...publicKey,
        challenge: fromBase64Url(publicKey.challenge),
        allowCredentials: descriptors(publicKey.allowCredentials),
      } as PublicKeyCredentialRequestOptions;
      const credential = (await navigator.credentials.get({ publicKey: options })) as PublicKeyCredential | null;
      if (!credential) throw new Error("cancelled");
      const response = credential.response as AuthenticatorAssertionResponse;
      return {
        id: credential.id,
        rawId: toBase64Url(credential.rawId),
        type: credential.type,
        response: {
          authenticatorData: toBase64Url(response.authenticatorData),
          clientDataJSON: toBase64Url(response.clientDataJSON),
          signature: toBase64Url(response.signature),
          userHandle: toBase64Url(response.userHandle),
        },
        extensions: {},
      };
    },
  };
}

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map((item: { id: string }) => ({ ...item, id: fromBase64Url(item.id) })) as PublicKeyCredentialDescriptor[];
}

function fromBase64Url(text: string): ArrayBuffer {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function toBase64Url(buffer: ArrayBuffer | null): string | undefined {
  if (!buffer) return undefined;
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
