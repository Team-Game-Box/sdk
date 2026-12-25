// The bridge between a page and a game frame, without a browser or a server.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Bridge, BridgeError } from "../src/bridge.ts";
import { FakeWindow, embed, later } from "./fake-windows.ts";

const PAGE = "https://tgb.test";
const GAME = "https://game.test";
const fast = { retryMs: 5, callTimeoutMs: 200 };

function parentBridge(page: FakeWindow, peer: () => unknown, options: Record<string, unknown> = {}) {
  return new Bridge({ role: "parent", peerOrigin: GAME, window: page, peer: peer as never, ...fast, ...options });
}
const frameBridge = (frame: FakeWindow, options: Record<string, unknown> = {}) => new Bridge({ role: "frame", peerOrigin: PAGE, window: frame, ...fast, ...options });

test("handshake, then a call returns the result", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  const parent = parentBridge(page, () => toFrame, { contract: { exposes: { add: (a: number, b: number) => a + b }, expects: [] } });
  const child = frameBridge(frame, { contract: { expects: ["add"] } });
  await Promise.all([parent.ready(), child.ready()]);
  assert.equal(await child.call("add", 2, 3), 5);
});

test("the frame may start long before the parent exists", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  const child = frameBridge(frame, { contract: { expects: ["ping"] } });
  await later(40);
  const parent = parentBridge(page, () => toFrame, { contract: { exposes: { ping: () => "pong" } } });
  assert.equal(await child.call("ping"), "pong");
  parent.destroy();
});

test("a reloaded frame connects again, calls in flight fail", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  const got: unknown[] = [];
  const parent = parentBridge(page, () => toFrame, { contract: { expects: ["slow"], exposes: { seen: (x: unknown) => void got.push(x) } }, callTimeoutMs: 1000 });
  const first = frameBridge(frame, { contract: { expects: ["seen"], exposes: { slow: () => new Promise(() => {}) } } });
  await parent.ready();
  const lost = parent.call("slow");
  await later();
  first.destroy();
  const second = frameBridge(frame, { contract: { expects: ["seen"], exposes: { slow: () => "fast" } } });
  await assert.rejects(lost, (e: BridgeError) => e.code === "reset");
  await second.ready();
  await parent.ready();
  assert.equal(await parent.call("slow"), "fast");
  second.notify("seen", 1);
  await later();
  assert.deepEqual(got, [1]);
});

test("two frames of one origin: each bridge talks only to its own frame", async () => {
  const page = new FakeWindow(PAGE);
  const [one, two] = [new FakeWindow(GAME), new FakeWindow(GAME)];
  const [a, b] = [embed(page, one), embed(page, two)];
  const seen: string[] = [];
  const pa = parentBridge(page, () => a.toFrame, { contract: { exposes: { hi: (x: string) => void seen.push(`a:${x}`) } } });
  const pb = parentBridge(page, () => b.toFrame, { contract: { exposes: { hi: (x: string) => void seen.push(`b:${x}`) } } });
  const ca = frameBridge(one, { contract: { expects: ["hi"] } });
  const cb = frameBridge(two, { contract: { expects: ["hi"] } });
  ca.notify("hi", "1");
  cb.notify("hi", "2");
  await Promise.all([pa.ready(), pb.ready()]);
  await later();
  assert.deepEqual(seen.sort(), ["a:1", "b:2"]);
});

test("one-way events keep their order and do not wait for each other", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  const seen: number[] = [];
  parentBridge(page, () => toFrame, {
    contract: { exposes: { tick: async (n: number) => { if (n === 1) await later(50); seen.push(n); } } },
  });
  const child = frameBridge(frame, { contract: { expects: ["tick"] } });
  for (let n = 0; n < 4; n++) child.notify("tick", n); // before the connection: queued
  await child.ready();
  child.notify("tick", 4);
  await later(100);
  assert.deepEqual(seen, [0, 2, 3, 4, 1]); // 1 is slow but did not block the rest
});

test("errors: a method that throws, a method outside the contract, a timeout", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  parentBridge(page, () => toFrame, { contract: { exposes: { boom: () => { throw new Error("bad"); }, hang: () => new Promise(() => {}), hidden: () => 1 } } });
  const child = frameBridge(frame, { contract: { expects: ["boom", "hang", "missing"] } });
  await child.ready();
  await assert.rejects(child.call("boom"), (e: BridgeError) => e.code === "remote" && e.message === "bad");
  await assert.rejects(child.call("hang"), (e: BridgeError) => e.code === "timeout");
  await assert.rejects(child.call("missing"), (e: BridgeError) => e.code === "not-exposed");
  await assert.rejects(child.call("hidden"), (e: BridgeError) => e.code === "not-in-contract");
});

test("only own methods are callable: not `constructor`, not `toString`", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  parentBridge(page, () => toFrame, { contract: { exposes: { ok: () => 1 } } });
  const child = frameBridge(frame, { contract: { expects: ["constructor", "ok"] } });
  await child.ready();
  await assert.rejects(child.call("constructor"), (e: BridgeError) => e.code === "not-exposed");
  assert.equal(await child.call("ok"), 1);
});

test("data that cannot be cloned fails the call, not the game", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  parentBridge(page, () => toFrame, { contract: { exposes: { take: () => 1, give: () => () => {} } } });
  const child = frameBridge(frame, { contract: { expects: ["take", "give"] } });
  await child.ready();
  await assert.rejects(child.call("take", () => {}), (e: BridgeError) => e.code === "not-cloneable");
  child.notify("take", () => {}); // dropped silently
  await assert.rejects(child.call("give"), (e: BridgeError) => e.code === "remote"); // the result cannot be sent
  assert.equal(await child.call("take"), 1);
});

test("foreign origin, foreign window and junk messages are ignored", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  const { toFrame } = embed(page, frame);
  let calls = 0;
  const parent = parentBridge(page, () => toFrame, { contract: { exposes: { hi: () => void calls++ } } });
  const hello = { source: "tgb-bridge", type: "hello", nonce: "x" };
  const send = (origin: string, source: unknown, data: unknown) => [...page.listeners].forEach((l) => l({ origin, source, data }));
  send("https://evil.test", toFrame, hello); // foreign origin
  send(GAME, {}, hello); // foreign window of the right origin
  for (const junk of [null, undefined, 5, "x", [], { source: "other" }, { source: "tgb-bridge" }]) send(GAME, toFrame, junk);
  const child = frameBridge(frame, { contract: { expects: ["hi"] } });
  await child.ready();
  // after the handshake, a message of another connection is ignored too
  send(GAME, toFrame, { source: "tgb-bridge", type: "call", connectionId: "other", id: "1", method: "hi", args: [] });
  await later();
  assert.equal(calls, 0);
  parent.destroy();
});

test("the frame gives up if nobody answers; destroy fails waiting calls", async () => {
  const page = new FakeWindow(PAGE);
  const frame = new FakeWindow(GAME);
  embed(page, frame);
  const lonely = frameBridge(frame, { contract: { expects: ["x"] }, connectTimeoutMs: 40 });
  await assert.rejects(lonely.ready(), (e: BridgeError) => e.code === "connect-timeout");
  await assert.rejects(lonely.call("x"), (e: BridgeError) => e.code === "connect-timeout");

  const other = new FakeWindow(GAME);
  embed(page, other);
  const waiting = frameBridge(other, { contract: { expects: ["x"] } });
  const call = waiting.call("x");
  waiting.destroy();
  await assert.rejects(call, (e: BridgeError) => e.code === "destroyed");
  assert.equal(other.listeners.size, 0);
});
