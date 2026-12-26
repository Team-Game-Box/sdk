// The link code: the request the SDK sends and what it gives the game.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Http } from "../src/http.ts";
import { createLinkCode } from "../src/player-link.ts";

test("createLinkCode sends the player token and builds the link to the TGB page", async () => {
  const realFetch = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ code: "ABCD2345", expires_in: 600 }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const link = await createLinkCode(new Http("https://tgb.test/", "tgb_pk_test"), "tgb_pt_secret");
    assert.deepEqual(link, { code: "ABCD2345", expiresIn: 600, url: "https://tgb.test/link/?code=ABCD2345" });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://tgb.test/v1/players/me/link-code");
  assert.equal(calls[0].init.method, "POST");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["x-player-token"], "tgb_pt_secret");
  assert.equal(headers.authorization, "Bearer tgb_pk_test");
});

test("a server error reaches the game as TgbError with its code", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: "too_many_requests", message: "slow down" }), { status: 429 })) as typeof fetch;
  try {
    await assert.rejects(createLinkCode(new Http("https://tgb.test", "tgb_pk_test"), "t"), { name: "TgbError", code: "too_many_requests" });
  } finally {
    globalThis.fetch = realFetch;
  }
});
