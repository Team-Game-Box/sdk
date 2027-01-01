// `tgb.player` with the sign-in core: the anonymous player at connect, rename, claiming, events.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { TGB, TgbError, type PlayerState } from "../src/tgb.ts";
import { memory, withServer, tokenAnswer, type Call } from "./signin-support.ts";

const SITE = "https://tgb.test";
const GAME = { game: { id: "g_1", name: "Chess", features: { rooms: "server" } } };

/** The page of the game in a "browser": on the TGB origin by default. */
function browser(origin = SITE) {
  const g = globalThis as Record<string, any>;
  g.window = {
    location: { origin, pathname: "/games/chess/", search: "", hash: "", assign() {} },
    open: () => null,
    history: { replaceState() {} },
    close() {},
  };
  g.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).window;
  delete (globalThis as Record<string, unknown>).document;
});

let created = 0;
const server = (extra: Parameters<typeof withServer>[0] = {}): Parameters<typeof withServer>[0] => ({
  "GET /v1/games/me": { body: GAME },
  "POST /v1/players": (call: Call) => ({ status: 201, body: { player: { id: `p_anon${++created}`, name: call.body.name }, token: `tgb_pt_${created}` } }),
  ...extra,
});

const connect = (storage = memory(), options: Partial<Parameters<typeof TGB.connect>[0]> = {}) =>
  TGB.connect({ key: "tgb_pk_test", url: SITE, storage, presence: false, lang: "ru", ...options });

test("connecting makes an anonymous player with an issued name, the same player next time", async () => {
  browser();
  const storage = memory();
  await withServer(server({ "GET /v1/players/me": { body: { id: "p_anon1", name: "x" } } }), async (calls) => {
    const events: (PlayerState | null)[] = [];
    const tgb = await connect(storage);
    assert.match(tgb.player.name!, /^[А-ЯЁ][а-яё]+ [А-ЯЁ][а-яё]+ \d{4}$/);
    assert.equal(tgb.player.anonymous, true);
    assert.equal(tgb.player.signedIn, false);
    assert.equal(calls.filter((c) => c.path === "/v1/players" && c.method === "POST").length, 1);

    const again = await connect(storage);
    again.on("player:change", (state) => events.push(state));
    assert.equal(again.player.id, tgb.player.id);
    assert.equal(calls.filter((c) => c.path === "/v1/players" && c.method === "POST").length, 1, "no second player");
  });
});

test("autoName: false leaves the game without a player until it asks", async () => {
  browser();
  await withServer(server(), async (calls) => {
    const tgb = await connect(memory(), { autoName: false });
    assert.equal(tgb.player.id, null);
    assert.equal(calls.filter((c) => c.path === "/v1/players").length, 0);
    await tgb.player("Anna");
    assert.equal(tgb.player.name, "Anna");
  });
});

test("a server that refuses the player does not stop connecting", async () => {
  browser();
  await withServer(server({ "POST /v1/players": { status: 403, body: { error: "missing_scope" } } }), async () => {
    const tgb = await connect();
    assert.equal(tgb.player.id, null);
  });
});

test("tgb.player(name) renames the issued player on the server and keeps the player", async () => {
  browser();
  await withServer(
    server({
      "GET /v1/players/me": { body: { id: "p_anon1", name: "old" } },
      "PATCH /v1/players/me": (call) => ({ body: { id: "p_anon1", name: call.body.name } }),
    }),
    async (calls) => {
      const tgb = await connect();
      const id = tgb.player.id;
      const changes: (PlayerState | null)[] = [];
      tgb.on("player:change", (state) => changes.push(state));
      const player = await tgb.player("Анна");
      assert.equal(player.name, "Анна");
      assert.equal(tgb.player.id, id);
      assert.equal(calls.filter((c) => c.method === "POST" && c.path === "/v1/players").length, 1, "no new player");
      assert.equal(calls.find((c) => c.method === "PATCH")?.headers["x-player-token"], "tgb_pt_" + created);
      assert.equal(changes.at(-1)?.name, "Анна");
    },
  );
});

test("a server that cannot rename: tgb.player(name) makes a new player, rename says not_supported", async () => {
  browser();
  await withServer(server({ "GET /v1/players/me": { body: { id: "p_anon1", name: "old" } } }), async (calls) => {
    const tgb = await connect();
    await assert.rejects(tgb.player.rename("Анна"), (error: TgbError) => error.code === "not_supported");
    await tgb.player("Анна");
    assert.equal(tgb.player.name, "Анна");
    assert.equal(calls.filter((c) => c.method === "POST" && c.path === "/v1/players").length, 2);
  });
});

test("rename checks the length", async () => {
  browser();
  await withServer(server({ "GET /v1/players/me": { body: {} } }), async () => {
    const tgb = await connect();
    await assert.rejects(tgb.player.rename("   "), (error: TgbError) => error.code === "bad_player_name");
    await assert.rejects(tgb.player.rename("я".repeat(31)), (error: TgbError) => error.code === "bad_player_name");
  });
});

test("signing in on the page takes the anonymous player over: claim, events, no anonymous player left", async () => {
  browser();
  const storage = memory();
  await withServer(server({ "POST /v1/oauth/inline": { body: tokenAnswer({ claimed_seconds: 360 }, "Аня") } }), async (calls) => {
    const tgb = await connect(storage);
    const anonymousToken = "tgb_pt_" + created;
    const log: string[] = [];
    tgb.on("player:change", (state) => log.push(`change:${state?.name}:${state?.signedIn}`));
    tgb.on("signin:open", (request) => {
      log.push(`open:${request.mode}`);
      // The game's panel: the person did the passkey, the core finishes.
      void tgb.auth.continue();
    });
    tgb.on("signin:close", (result) => log.push(`close:${result.ok && result.claimedSeconds}`));

    const player = await tgb.player.signIn({ reason: "review" });
    assert.equal(player.name, "Аня");
    assert.equal(calls.find((c) => c.path === "/v1/oauth/inline")?.body.player_token, anonymousToken);
    assert.deepEqual(log, ["open:inline", "change:Аня:true", "close:360"]);
    assert.equal(tgb.player.signedIn, true);
    assert.equal(tgb.player.anonymous, false);
    assert.equal(tgb.player.name, "Аня");
    assert.equal(storage.getItem(`tgb:${SITE}:g_1:player`), null, "the anonymous player is forgotten");
  });
});

test("signing out gives the person a new anonymous player", async () => {
  browser();
  await withServer(server({ "POST /v1/oauth/inline": { body: tokenAnswer({}, "Аня") } }), async () => {
    const tgb = await connect();
    await tgb.auth.continue();
    assert.equal(tgb.player.signedIn, true);
    const states: (PlayerState | null)[] = [];
    tgb.on("player:change", (state) => states.push(state));
    tgb.player.signOut();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(tgb.player.signedIn, false);
    assert.equal(tgb.player.anonymous, true);
    assert.notEqual(tgb.player.name, "Аня");
    assert.equal(states[0], null);
    assert.equal(states.at(-1)?.signedIn, false);
  });
});

test("a signed-in account is renamed on the TGB origin, elsewhere the game is told how", async () => {
  browser();
  await withServer(
    server({
      "POST /v1/oauth/inline": { body: tokenAnswer({}, "Аня") },
      "PATCH /v1/accounts/me": (call) => ({ body: { account: { name: call.body.name } } }),
      "GET /v1/players/me": { body: { id: "p_acc", name: "Анна" } },
    }),
    async (calls) => {
      const tgb = await connect();
      await tgb.auth.continue();
      const state = await tgb.player.rename("Анна");
      assert.equal(state.name, "Анна");
      assert.equal(calls.find((c) => c.method === "PATCH")?.headers.authorization, undefined, "a request of the site");
    },
  );
  browser("https://game.test");
  await withServer(server({ "GET /v1/players/me": { body: { id: "p_acc", name: "Аня" } } }), async () => {
    const tgb = await connect(memory(), { autoName: false });
    assert.equal(tgb.auth.passkey.supported, false);
    await assert.rejects(tgb.auth.continue(), (error: TgbError) => error.code === "inline_not_allowed");
  });
});

test("outside a browser: no inline, the anonymous player works, names follow the lang option", async () => {
  await withServer(server(), async () => {
    const tgb = await TGB.connect({ key: "tgb_pk_test", url: SITE, storage: memory(), presence: false });
    assert.match(tgb.player.name!, /^[A-Z][a-z]+ [A-Z][a-z]+ \d{4}$/);
    await assert.rejects(tgb.player.signIn(), (error: TgbError) => error.code === "not_supported");
  });
});
