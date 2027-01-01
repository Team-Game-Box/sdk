// The sign-in core: modes, the on-page (inline) flow, claiming the anonymous player, coming back to the same tab.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Http, TgbError } from "../src/http.ts";
import { PlayerAuth, type AnonymousPlayer, type SignInRequest, type SignInResult } from "../src/signin.ts";
import { SiteAuth, type WebAuthn } from "../src/site-auth.ts";
import type { KeyValueStorage } from "../src/tgb.ts";
import { bus, fakePage, memory, tokenAnswer, withServer, type FakePage } from "./signin-support.ts";

const SITE = "https://tgb.test";
const anonymous: AnonymousPlayer = { token: "tgb_pt_anon", name: "Тихий Енот 7677" };

function newAuth(page: FakePage, storage: KeyValueStorage = memory(), hooks: ConstructorParameters<typeof PlayerAuth>[4] = { anonymous: () => anonymous }) {
  return new PlayerAuth(new Http(SITE, "tgb_pk_test"), storage, "g_1", page, hooks);
}

const onSite = () => fakePage({ origin: SITE });

/** Wait until something happened (the sign-in does a little asynchronous work before the window opens). */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done(), "it did not happen");
}

test("auto: the TGB window for another origin, and for the TGB origin when nobody draws the panel", async () => {
  await withServer({}, async () => {
    const foreign = fakePage();
    const a = newAuth(foreign);
    void a.signIn({ mode: "auto" }).catch(() => {});
    await until(() => foreign.opened.length > 0);

    const site = onSite();
    const b = newAuth(site);
    void b.signIn().catch(() => {});
    await until(() => site.opened.length > 0);
  });
});

test("auto: on the TGB origin with somebody drawing the panel it is inline", async () => {
  const auth = newAuth(onSite());
  const opened: SignInRequest[] = [];
  auth.on("open", (request) => opened.push(request));
  void auth.signIn().catch(() => {});
  await until(() => opened.length > 0);
  assert.equal(opened[0].mode, "inline");
  assert.deepEqual(opened[0].methods, ["passkey"], "email is not offered: it is not available");
  assert.equal(opened[0].name, "Тихий Енот 7677", "the anonymous player's name goes to the account");
  assert.equal(opened[0].lang, "en");
  assert.equal(opened[0].reason, null);
  assert.equal(auth.inlineOpen?.mode, "inline");
});

test("inline on another origin is refused: a passkey belongs to the TGB domain", async () => {
  const auth = newAuth(fakePage());
  await assert.rejects(auth.signIn({ mode: "inline" }), (error: TgbError) => error.code === "inline_not_allowed");
});

test("the request carries the methods, the name, the language and the reason the game asked for", async () => {
  const auth = newAuth(onSite());
  auth.emailAvailable = true;
  const opened: SignInRequest[] = [];
  auth.on("open", (request) => opened.push(request));
  void auth.signIn({ mode: "inline", methods: ["email", "passkey", "email"], name: "  Аня   К  ", lang: "ru-RU", reason: "review" }).catch(() => {});
  await until(() => opened.length > 0);
  assert.deepEqual(opened[0], { mode: "inline", methods: ["email", "passkey"], name: "Аня К", lang: "ru", reason: "review" });
  assert.deepEqual(auth.defaultMethods(), ["passkey", "email"]);
});

test("inline: finishInline swaps the site session for tokens, claims the anonymous player, tells the game", async () => {
  const storage = memory();
  const auth = newAuth(onSite(), storage);
  const events: string[] = [];
  let closed: SignInResult | null = null;
  auth.on("open", () => events.push("open"));
  auth.on("change", (player) => events.push(`change:${player?.name}`));
  auth.on("close", (result) => ((closed = result), events.push("close")));

  await withServer({ "POST /v1/oauth/inline": { body: tokenAnswer({ claimed_seconds: 360 }) } }, async (calls) => {
    const waiting = auth.signIn({ mode: "inline" });
    const player = await auth.finishInline();
    assert.deepEqual(await waiting, player);
    assert.deepEqual(player, { id: "p_acc", name: "Brave Fox 4821", avatar: "https://avatars.test/fox.svg" });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].headers.authorization, undefined, "a request of the site, not of the game");
    assert.equal(calls[0].credentials, "same-origin", "the site's cookie goes along");
    assert.deepEqual(calls[0].body, { client: "g_1", player_token: "tgb_pt_anon" });
  });
  assert.deepEqual(events, ["open", "change:Brave Fox 4821", "close"]);
  assert.equal((closed as SignInResult | null)?.ok, true);
  assert.equal((closed as any).claimedSeconds, 360);
  assert.equal(auth.token, "tgb_pa_one");
  assert.equal(auth.inlineOpen, null);
  assert.ok(storage.getItem("tgb:https://tgb.test:g_1:session"), "remembered for the next visit");
});

test("inline: a game with its own panel can call finishInline without signIn", async () => {
  const auth = newAuth(onSite());
  await withServer({ "POST /v1/oauth/inline": { body: tokenAnswer() } }, async () => {
    const player = await auth.finishInline();
    assert.equal(player.id, "p_acc");
  });
});

test("inline: cancelSignIn rejects with sign_in_cancelled and says close", async () => {
  const auth = newAuth(onSite());
  let closed: SignInResult | null = null;
  auth.on("close", (result) => (closed = result));
  const waiting = auth.signIn({ mode: "inline" });
  assert.equal(auth.cancelSignIn(), true);
  await assert.rejects(waiting, (error: TgbError) => error.code === "sign_in_cancelled");
  assert.deepEqual(closed, { ok: false, mode: "inline", code: "sign_in_cancelled", message: "the sign-in was cancelled" });
  assert.equal(auth.cancelSignIn(), false, "nothing waits any more");
});

test("inline: a second signIn while the panel is open is the same attempt", async () => {
  const auth = newAuth(onSite());
  let opens = 0;
  auth.on("open", () => opens++);
  const first = auth.signIn({ mode: "inline" });
  const second = auth.signIn({ mode: "inline" });
  assert.equal(opens, 1);
  auth.cancelSignIn();
  await assert.rejects(first, (error: TgbError) => error.code === "sign_in_cancelled");
  await assert.rejects(second, (error: TgbError) => error.code === "sign_in_cancelled");
});

test("inline: a game that does not live on TGB gets inline_not_allowed, and the waiting signIn fails with it", async () => {
  const auth = newAuth(onSite());
  await withServer({ "POST /v1/oauth/inline": { status: 403, body: { error: "inline_not_allowed", message: "no" } } }, async () => {
    const waiting = auth.signIn({ mode: "inline" });
    await assert.rejects(auth.finishInline(), (error: TgbError) => error.code === "inline_not_allowed");
    await assert.rejects(waiting, (error: TgbError) => error.code === "inline_not_allowed");
  });
  assert.equal(auth.inlineOpen, null);
});

test("inline: another error (no site session) leaves the panel open to try again", async () => {
  const auth = newAuth(onSite());
  await withServer({ "POST /v1/oauth/inline": { status: 401, body: { error: "not_signed_in" } } }, async () => {
    void auth.signIn({ mode: "inline" }).catch(() => {});
    await assert.rejects(auth.finishInline(), (error: TgbError) => error.code === "not_signed_in");
    assert.ok(auth.inlineOpen);
  });
  auth.cancelSignIn();
});

test("window: the address carries the name and the language, the token exchange carries the anonymous player", async () => {
  const storage = memory();
  const channel = bus();
  const opener = fakePage({ channel, language: "ru-RU" });
  const auth = newAuth(opener, storage);
  await withServer({ "POST /v1/oauth/token": { body: tokenAnswer({ claimed_seconds: 42 }) } }, async (calls) => {
    const waiting = auth.signIn({ mode: "window", reason: "review" });
    await until(() => opener.opened.length > 0);
    const url = new URL(opener.opened[0]);
    assert.equal(url.pathname, "/ru/authorize/");
    assert.equal(url.searchParams.get("lang"), "ru");
    assert.equal(url.searchParams.get("name"), "Тихий Енот 7677");

    const popup = fakePage({ search: `?code=tgb_oc_abc&state=${url.searchParams.get("state")}`, channel });
    await newAuth(popup, storage).finishReturn();
    await waiting;
    assert.equal(calls[0].body.player_token, "tgb_pt_anon");
  });
  assert.equal(auth.profile?.name, "Brave Fox 4821");
});

test("window: the game's own name wins over the anonymous player's", async () => {
  const opener = fakePage();
  const auth = newAuth(opener);
  void auth.signIn({ mode: "window", name: "Anna" }).catch(() => {});
  await until(() => opener.opened.length > 0);
  assert.equal(new URL(opener.opened[0]).searchParams.get("name"), "Anna");
});

test("redirect goes to the sign-in in this tab at once and the page gets its state back", async () => {
  const storage = memory();
  const page = fakePage({ search: "?room=KQZT" });
  const auth = newAuth(page, storage);
  const closes: SignInResult[] = [];
  auth.on("close", (result) => closes.push(result));
  void auth.signIn({ mode: "redirect", reason: "ranked", keep: { name: "Аня", room: "KQZT" } });
  await until(() => page.navigated.length > 0);
  assert.equal(page.opened.length, 0, "no window");
  assert.equal(page.navigated.length, 1);
  const state = new URL(page.navigated[0]).searchParams.get("state")!;

  // The page loads again with the code.
  const back = fakePage({ search: `?code=tgb_oc_abc&state=${state}&room=KQZT` });
  const after = newAuth(back, storage);
  const afterCloses: SignInResult[] = [];
  after.on("close", (result) => afterCloses.push(result));
  await withServer({ "POST /v1/oauth/token": { body: tokenAnswer({ claimed_seconds: 7 }) } }, async (calls) => {
    await after.finishReturn();
    assert.equal(calls[0].body.player_token, "tgb_pt_anon");
  });
  assert.deepEqual(back.replaced, ["/play/?room=KQZT"], "the lobby's address is put back");
  assert.deepEqual(after.takeReturn(), { ok: true, code: null, reason: "ranked", keep: { name: "Аня", room: "KQZT" } });
  assert.equal(after.takeReturn(), null, "only once");
  assert.equal(afterCloses[0]?.ok, true);
  assert.equal(closes.length, 0);
});

test("redirect: a refusal comes back as a failed return", async () => {
  const storage = memory();
  const page = fakePage();
  const auth = newAuth(page, storage);
  void auth.signIn({ mode: "redirect", keep: 1 });
  await until(() => page.navigated.length > 0);
  const state = new URL(page.navigated[0]).searchParams.get("state")!;
  const after = newAuth(fakePage({ search: `?error=access_denied&state=${state}` }), storage);
  await after.finishReturn();
  assert.deepEqual(after.takeReturn(), { ok: false, code: "access_denied", reason: null, keep: 1 });
  assert.equal(after.profile, null);
});

test("a blocked window falls back to the same tab", async () => {
  const page = fakePage({ allowPopup: false });
  const auth = newAuth(page);
  void auth.signIn({ mode: "window" });
  await until(() => page.navigated.length > 0);
});

// --- tgb.auth: passkeys on the page

function fakeWebAuthn(log: string[], fail?: string): WebAuthn {
  return {
    supported: true,
    async create({ publicKey }) {
      log.push(`create:${publicKey.user.name}`);
      if (fail) throw Object.assign(new Error("x"), { name: fail });
      return { id: "cred", type: "public-key" };
    },
    async get({ publicKey }) {
      log.push(`get:${publicKey.challenge}`);
      if (fail) throw Object.assign(new Error("x"), { name: fail });
      return { id: "cred", type: "public-key" };
    },
  };
}

const ceremony = (extra: Record<string, unknown> = {}) => ({ body: { ceremony_id: "c_1", options: { publicKey: { challenge: "abc", user: { name: "who" }, ...extra } } } });

function siteAuth(page: FakePage, webauthn: WebAuthn | null, log: string[] = []) {
  const http = new Http(SITE, "tgb_pk_test");
  const auth = new PlayerAuth(http, memory(), "g_1", page, { anonymous: () => anonymous });
  return { auth, site: new SiteAuth(http, auth, webauthn, () => anonymous.name), log };
}

test("passkey.login: start, the device signs, finish, then the tokens", async () => {
  const log: string[] = [];
  const { auth, site } = siteAuth(onSite(), fakeWebAuthn(log));
  await withServer(
    {
      "POST /v1/accounts/passkey/login/start": ceremony(),
      "POST /v1/accounts/passkey/login/finish": { body: { account: { id: "a_1" } } },
      "POST /v1/oauth/inline": { body: tokenAnswer() },
    },
    async (calls) => {
      const waiting = auth.signIn({ mode: "inline" });
      const player = await site.passkey.login();
      assert.equal((await waiting).id, player.id);
      assert.deepEqual(calls.map((c) => c.path), ["/v1/accounts/passkey/login/start", "/v1/accounts/passkey/login/finish", "/v1/oauth/inline"]);
      assert.equal(calls[1].body.ceremony_id, "c_1");
      assert.ok(calls.every((c) => c.headers.authorization === undefined), "the game key is not sent to the site's ceremonies");
    },
  );
  assert.deepEqual(log, ["get:abc"]);
});

test("passkey.register: the account is named as the game says, or as the anonymous player", async () => {
  const log: string[] = [];
  const { site } = siteAuth(onSite(), fakeWebAuthn(log));
  await withServer(
    {
      "POST /v1/accounts/passkey/register/start": ceremony(),
      "POST /v1/accounts/passkey/register/finish": { body: { account: { id: "a_1" } } },
      "POST /v1/oauth/inline": { body: tokenAnswer() },
    },
    async (calls) => {
      await site.passkey.register();
      assert.deepEqual(calls[0].body, { name: "Тихий Енот 7677" });
      await site.passkey.register({ name: "Аня", label: "Phone" });
      assert.deepEqual(calls[3].body, { name: "Аня" });
      assert.equal(calls[4].body.label, "Phone");
    },
  );
});

test("passkey: a dismissed dialog is passkey_cancelled and the panel stays open", async () => {
  const { auth, site } = siteAuth(onSite(), fakeWebAuthn([], "NotAllowedError"));
  await withServer({ "POST /v1/accounts/passkey/login/start": ceremony() }, async () => {
    void auth.signIn({ mode: "inline" }).catch(() => {});
    await assert.rejects(site.passkey.login(), (error: TgbError) => error.code === "passkey_cancelled");
    assert.ok(auth.inlineOpen);
  });
  auth.cancelSignIn();
});

test("passkey: not on the TGB origin, or without WebAuthn, says so before any request", async () => {
  await withServer({}, async (calls) => {
    await assert.rejects(siteAuth(fakePage(), fakeWebAuthn([])).site.passkey.login(), (error: TgbError) => error.code === "inline_not_allowed");
    await assert.rejects(siteAuth(onSite(), null).site.passkey.login(), (error: TgbError) => error.code === "passkey_not_supported");
    assert.equal(siteAuth(onSite(), null).site.passkey.supported, false);
    assert.equal(calls.length, 0);
  });
});

test("auth.session: the site account if signed in, null if not; continue signs in as that account", async () => {
  const { site } = siteAuth(onSite(), fakeWebAuthn([]));
  await withServer({ "GET /v1/accounts/me": { status: 401, body: { error: "not_signed_in" } } }, async () => {
    assert.equal(await site.session(), null);
  });
  await withServer(
    { "GET /v1/accounts/me": { body: { account: { id: "a_1", name: "Мария", guest: false } } }, "POST /v1/oauth/inline": { body: tokenAnswer({}, "Мария") } },
    async () => {
      assert.deepEqual(await site.session(), { id: "a_1", name: "Мария" });
      assert.equal((await site.continue()).name, "Мария");
    },
  );
});

test("email has its place but is not available yet", async () => {
  const { site } = siteAuth(onSite(), null);
  assert.equal(site.email.available, false);
  await assert.rejects(site.email.start("a@b.c"), (error: TgbError) => error.code === "email_not_available");
  await assert.rejects(site.email.verify("123456"), (error: TgbError) => error.code === "email_not_available");
});
