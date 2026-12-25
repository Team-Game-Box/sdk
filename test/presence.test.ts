// The presence signal, with a fake fetch and a fake clock.

import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { Http } from "../src/http.ts";
import { Presence, PRESENCE_INTERVAL_MS } from "../src/presence.ts";

const realFetch = globalThis.fetch;
let calls: { url: string; headers: Record<string, string>; method: string }[] = [];
let status = 200;

beforeEach(() => {
  calls = [];
  status = 200;
  mock.timers.enable({ apis: ["setInterval"] });
  globalThis.fetch = (async (url: string, init: any) => {
    calls.push({ url, headers: init.headers, method: init.method });
    return new Response(status === 200 ? '{"counted_seconds":30}' : '{"error":"unknown_player","message":"x"}', { status });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

test("sends a signal at once and then every 30 seconds with the game key and the player token", async () => {
  const presence = new Presence(new Http("http://x", "tgb_pk_1"));
  presence.start("player-token");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "http://x/v1/presence");
  assert.equal(calls[0]!.method, "POST");
  assert.equal(calls[0]!.headers["x-player-token"], "player-token");
  assert.equal(calls[0]!.headers["authorization"], "Bearer tgb_pk_1");
  mock.timers.tick(PRESENCE_INTERVAL_MS);
  mock.timers.tick(PRESENCE_INTERVAL_MS);
  assert.equal(calls.length, 3);
  presence.stop();
  mock.timers.tick(PRESENCE_INTERVAL_MS);
  assert.equal(calls.length, 3);
});

test("starting for another player replaces the first one", () => {
  const presence = new Presence(new Http("http://x", "k"));
  presence.start("a");
  presence.start("b");
  mock.timers.tick(PRESENCE_INTERVAL_MS);
  assert.deepEqual(calls.map((call) => call.headers["x-player-token"]), ["a", "b", "b"]);
  presence.stop();
});

test("stops when the server does not know the player, and never throws", async () => {
  status = 404;
  const presence = new Presence(new Http("http://x", "k"));
  presence.start("a");
  await new Promise((resolve) => setImmediate(resolve));
  mock.timers.tick(PRESENCE_INTERVAL_MS);
  assert.equal(calls.length, 1);
});
