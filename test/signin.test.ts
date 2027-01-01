// Signing in: the PKCE parts, the popup and same-tab flows, renewing and signing out.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Http, TgbError } from "../src/http.ts";
import { PlayerAuth, challengeOf, randomToken, type Channel, type Page } from "../src/signin.ts";
import type { KeyValueStorage } from "../src/tgb.ts";

function memory(): KeyValueStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

/** Channels with the same name hear each other, like tabs of one site. */
function bus() {
  const listeners: ((message: unknown) => void)[] = [];
  return (): Channel => {
    let mine: ((message: unknown) => void) | null = null;
    return {
      post: (message) => listeners.filter((l) => l !== mine).forEach((l) => queueMicrotask(() => l(message))),
      listen: (handler) => listeners.push((mine = handler)),
      close: () => void listeners.splice(listeners.indexOf(mine!) >>> 0, mine ? 1 : 0),
    };
  };
}

interface FakePage extends Page {
  opened: string[];
  navigated: string[];
  replaced: string[];
  closed: number;
  popup: { closed: boolean } | null;
}

function fakePage(search = "", channel = bus(), allowPopup = true): FakePage {
  const page: FakePage = {
    location: { origin: "https://game.test", pathname: "/play/", search, hash: "" },
    language: "en-US",
    opened: [],
    navigated: [],
    replaced: [],
    closed: 0,
    popup: allowPopup ? { closed: false } : null,
    openPopup(url) {
      page.opened.push(url);
      return page.popup;
    },
    navigate: (url) => void page.navigated.push(url),
    replaceUrl: (url) => void page.replaced.push(url),
    closeWindow: () => void page.closed++,
    channel: () => channel(),
  };
  return page;
}

const answer = (extra: Record<string, unknown> = {}) => ({
  access_token: "tgb_pa_one",
  token_type: "player",
  expires_in: 3600,
  refresh_token: "tgb_pr_one",
  player: { id: "p_1", name: "Brave Fox 4821", avatar_url: "https://avatars.test/fox.svg", signed_in: true },
  ...extra,
});

/** Replace fetch for the test: `answers` are given one by one, every request is recorded. */
async function withServer<T>(answers: { status?: number; body: unknown }[], run: (calls: { url: string; body: any; headers: any }[]) => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const calls: { url: string; body: any; headers: any }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body as string) : undefined, headers: init.headers });
    const next = answers.shift() ?? { status: 500, body: { error: "no_answer" } };
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = real;
  }
}

const newAuth = (storage: KeyValueStorage, page: Page) => new PlayerAuth(new Http("https://tgb.test", "tgb_pk_test"), storage, "g_1", page);

test("the PKCE challenge is the one from RFC 7636", async () => {
  assert.equal(await challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  assert.match(randomToken(32), /^[A-Za-z0-9_-]{43}$/);
});

test("a popup sign-in: the returning page swaps the code, the opening page gets the player", async () => {
  const storage = memory();
  const channel = bus();
  const opener = fakePage("", channel);
  const auth = newAuth(storage, opener);
  const changes: unknown[] = [];
  auth.on("change", (player) => changes.push(player?.name ?? null));

  await withServer([{ body: answer() }], async (calls) => {
    const signingIn = auth.signIn();
    await new Promise((resolve) => setTimeout(resolve, 40));
    const url = new URL(opener.opened[0]);
    assert.equal(url.origin + url.pathname, "https://tgb.test/authorize/");
    assert.equal(url.searchParams.get("client"), "g_1");
    assert.equal(url.searchParams.get("redirect_uri"), "https://game.test/play/");
    assert.match(url.searchParams.get("code_challenge")!, /^[A-Za-z0-9_-]{43}$/);
    const state = url.searchParams.get("state")!;

    // The TGB site sent the popup back to the game; the same storage, another page.
    const popupPage = fakePage(`?code=tgb_oc_abc&state=${state}&room=KQZT`, channel);
    await newAuth(storage, popupPage).finishReturn();
    const player = await signingIn;

    assert.deepEqual(player, { id: "p_1", name: "Brave Fox 4821", avatar: "https://avatars.test/fox.svg" });
    assert.equal(auth.token, "tgb_pa_one");
    assert.deepEqual(changes, ["Brave Fox 4821"]);
    assert.equal(popupPage.closed, 1, "the popup closes itself");
    assert.deepEqual(popupPage.replaced, ["/play/?room=KQZT"], "code and state leave the address, the rest stays");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://tgb.test/v1/oauth/token");
    assert.equal(calls[0].body.grant_type, "authorization_code");
    assert.equal(calls[0].body.code, "tgb_oc_abc");
    assert.equal(calls[0].body.redirect_uri, "https://game.test/play/");
    assert.equal(await challengeOf(calls[0].body.code_verifier), url.searchParams.get("code_challenge"));
  });
});

test("the sign-in page is Russian for a Russian browser", async () => {
  const page = fakePage();
  page.language = "ru-RU";
  const auth = newAuth(memory(), page);
  const signingIn = auth.signIn();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(new URL(page.opened[0]).pathname, "/ru/authorize/");
  page.popup!.closed = true; // let the waiting end
  await assert.rejects(signingIn, { code: "sign_in_cancelled" });
});

test("without a popup the page goes to the sign-in and finishes in the same tab", async () => {
  const storage = memory();
  const first = fakePage("?room=KQZT", bus(), false);
  const auth = newAuth(storage, first);
  void auth.signIn();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(first.navigated.length, 1);
  const state = new URL(first.navigated[0]).searchParams.get("state")!;

  const back = fakePage(`?code=tgb_oc_abc&state=${state}`);
  const again = newAuth(storage, back);
  await withServer([{ body: answer() }], () => again.finishReturn());
  assert.equal(again.profile?.name, "Brave Fox 4821");
  assert.equal(back.closed, 0, "a tab is not closed");
  assert.deepEqual(back.replaced, ["/play/?room=KQZT"], "the person is put back where they were");
  assert.equal(newAuth(storage, fakePage()).profile?.id, "p_1", "remembered for the next visit");
});

test("a refusal reaches the opening page as access_denied", async () => {
  const storage = memory();
  const channel = bus();
  const opener = fakePage("", channel);
  const signingIn = newAuth(storage, opener).signIn();
  await new Promise((resolve) => setTimeout(resolve, 40));
  const state = new URL(opener.opened[0]).searchParams.get("state")!;
  await newAuth(storage, fakePage(`?error=access_denied&state=${state}`, channel)).finishReturn();
  await assert.rejects(signingIn, { code: "access_denied" });
});

test("a closed window without an answer is sign_in_cancelled", async () => {
  const opener = fakePage();
  const signingIn = newAuth(memory(), opener).signIn();
  opener.popup!.closed = true;
  await assert.rejects(signingIn, { code: "sign_in_cancelled" });
});

test("a return that is not ours is left alone", async () => {
  const page = fakePage("?code=x&state=someone-else");
  const auth = newAuth(memory(), page);
  await withServer([], () => auth.finishReturn());
  assert.equal(auth.profile, null);
  assert.deepEqual(page.replaced, []);
});

test("an ended access token is renewed with the refresh token, and the pair rotates", async () => {
  const storage = memory();
  storage.setItem(
    "tgb:https://tgb.test:g_1:session",
    JSON.stringify({ access: "tgb_pa_old", refresh: "tgb_pr_old", expiresAt: Date.now() - 1000, player: { id: "p_1", name: "Old", avatar: null } }),
  );
  const auth = newAuth(storage, fakePage());
  await withServer([{ body: answer({ access_token: "tgb_pa_new", refresh_token: "tgb_pr_new" }) }], async (calls) => {
    await auth.restore();
    assert.equal(auth.token, "tgb_pa_new");
    assert.equal(calls[0].body.grant_type, "refresh_token");
    assert.equal(calls[0].body.refresh_token, "tgb_pr_old");
  });
  assert.equal(JSON.parse(storage.getItem("tgb:https://tgb.test:g_1:session")!).refresh, "tgb_pr_new");
  auth.signOut(); // stops the renewal timer
});

test("a refresh token the server refuses signs the person out", async () => {
  const storage = memory();
  storage.setItem(
    "tgb:https://tgb.test:g_1:session",
    JSON.stringify({ access: "a", refresh: "r", expiresAt: Date.now() - 1000, player: { id: "p_1", name: "Old", avatar: null } }),
  );
  const auth = newAuth(storage, fakePage());
  const changes: unknown[] = [];
  auth.on("change", (player) => changes.push(player));
  await withServer([{ status: 400, body: { error: "invalid_grant", message: "revoked" } }], () => auth.restore());
  assert.equal(auth.profile, null);
  assert.deepEqual(changes, [null]);
  assert.equal(storage.getItem("tgb:https://tgb.test:g_1:session"), null);
});

test("a network error does not sign the person out", async () => {
  const storage = memory();
  storage.setItem(
    "tgb:https://tgb.test:g_1:session",
    JSON.stringify({ access: "a", refresh: "r", expiresAt: Date.now() - 1000, player: { id: "p_1", name: "Old", avatar: null } }),
  );
  const auth = newAuth(storage, fakePage());
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError("offline");
  }) as typeof fetch;
  try {
    await auth.restore();
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(auth.profile?.id, "p_1");
  auth.signOut();
});

test("a saved sign-in is checked, and a changed name is picked up", async () => {
  const storage = memory();
  storage.setItem(
    "tgb:https://tgb.test:g_1:session",
    JSON.stringify({ access: "tgb_pa_ok", refresh: "r", expiresAt: Date.now() + 3_600_000, player: { id: "p_1", name: "Old", avatar: null } }),
  );
  const auth = newAuth(storage, fakePage());
  await withServer([{ body: { id: "p_1", name: "New name", avatar_url: null, signed_in: true } }], async (calls) => {
    await auth.restore();
    assert.equal(calls[0].url, "https://tgb.test/v1/players/me");
    assert.equal(calls[0].headers["x-player-token"], "tgb_pa_ok");
  });
  assert.equal(auth.profile?.name, "New name");
  auth.signOut();
});

test("signOut forgets the sign-in and tells the game", async () => {
  const storage = memory();
  storage.setItem(
    "tgb:https://tgb.test:g_1:session",
    JSON.stringify({ access: "a", refresh: "r", expiresAt: Date.now() + 3_600_000, player: { id: "p_1", name: "Ann", avatar: null } }),
  );
  const auth = newAuth(storage, fakePage());
  const changes: unknown[] = [];
  auth.on("change", (player) => changes.push(player));
  auth.signOut();
  assert.equal(auth.profile, null);
  assert.equal(auth.token, null);
  assert.deepEqual(changes, [null]);
  assert.equal(storage.getItem("tgb:https://tgb.test:g_1:session"), null);
});

test("signIn outside a browser says so", async () => {
  await assert.rejects(new PlayerAuth(new Http("https://tgb.test", "k"), memory(), "g_1", null).signIn(), (error: unknown) => error instanceof TgbError && error.code === "not_supported");
});
