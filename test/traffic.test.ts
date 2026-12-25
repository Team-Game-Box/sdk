// What observers see: HTTP and WebSocket events, hidden secrets, the studio rules.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Http } from "../src/http.ts";
import { Room, type RoomSnapshot } from "../src/room.ts";
import { Traffic, hideSecrets, type TrafficEvent } from "../src/traffic.ts";
import { Studio } from "../src/studio.ts";

const KEY = "tgb_pk_secretkey123";
const TOKEN = "tgb_pt_secrettoken456";

const realFetch = globalThis.fetch;
const realWebSocket = globalThis.WebSocket;
const realWindow = (globalThis as any).window;
afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.WebSocket = realWebSocket;
  (globalThis as any).window = realWindow;
});

function watched(): { http: Http; events: TrafficEvent[] } {
  const traffic = new Traffic();
  const events: TrafficEvent[] = [];
  traffic.add((event) => events.push(event));
  return { http: new Http("http://tgb.test", KEY, traffic), events };
}

test("an HTTP request is one event, the key and tokens are hidden", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ player: { id: "p_1", name: "Ann" }, token: TOKEN }), { status: 201 })) as typeof fetch;
  const { http, events } = watched();
  await http.request("/v1/players", { method: "POST", body: { name: "Ann" }, playerToken: TOKEN });

  assert.equal(events.length, 1);
  const event = events[0]!;
  assert.deepEqual([event.kind, event.method, event.path, event.status], ["http", "POST", "/v1/players", 201]);
  assert.equal(typeof event.durationMs, "number");
  assert.deepEqual(event.request, { name: "Ann" });
  assert.equal((event.response as any).token, "[hidden]");
  assert.equal((event.response as any).player.name, "Ann");
  const text = JSON.stringify(event);
  assert.ok(!text.includes(KEY) && !text.includes(TOKEN), text);
  assert.equal(event.headers?.authorization, "Bearer [hidden]");
  assert.equal(event.headers?.["x-player-token"], "[hidden]");
});

test("failed requests are reported too", async () => {
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  const { http, events } = watched();
  await assert.rejects(http.request("/v1/games/me"), { code: "network" });
  assert.equal(events[0]?.status, 0);
});

test("an observer that throws does not break the request", async () => {
  globalThis.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
  const traffic = new Traffic();
  traffic.add(() => {
    throw new Error("broken observer");
  });
  const http = new Http("http://tgb.test", KEY, traffic);
  assert.deepEqual(await http.request("/v1/games/me"), {});
});

test("secrets are found inside strings and nested data", () => {
  const hidden = hideSecrets({ a: [`see ${KEY}`], b: { screen_token: "x", note: "ok" } });
  assert.deepEqual(hidden, { a: ["see [hidden]"], b: { screen_token: "[hidden]", note: "ok" } });
  // game data may have its own "token" field when it comes over WebSocket
  assert.deepEqual(hideSecrets({ token: "game" }, false), { token: "game" });
});

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  send(): void {}
  close(): void {
    this.readyState = 2;
  }
}

const snapshot: RoomSnapshot = {
  code: "KQZT",
  mode: "server",
  host: "p_me",
  screen: null,
  players: [{ id: "p_me", name: "Ann", online: true }],
  state: {},
  version: 0,
  settings: { max_players: 8, host_timeout_seconds: 60 },
};

test("WebSocket: open, messages both ways, no key or token in the address", async () => {
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  const { http, events } = watched();
  const room = new Room(http, { playerToken: TOKEN }, "p_me", snapshot);
  const opened = room.open();
  const socket = FakeSocket.last;
  socket.readyState = FakeSocket.OPEN;
  socket.onopen?.();
  socket.onmessage?.({ data: JSON.stringify({ type: "welcome", you: "p_me", room: snapshot }) });
  await opened;
  room.send({ guess: "cat" });
  room.close();

  const names = events.map((event) => `${event.direction}:${event.name}`);
  assert.deepEqual(names.slice(0, 4), ["out:open", "in:welcome", "out:ping", "out:send"]);
  assert.deepEqual(events.find((event) => event.name === "send")?.data, { type: "send", to: "all", data: { guess: "cat" } });
  const text = JSON.stringify(events);
  assert.ok(!text.includes(KEY) && !text.includes(TOKEN), text);
  assert.ok(events[0]!.path.endsWith("/live?key=[hidden]&player=[hidden]"), events[0]!.path);
});

function fakeParent(): { posted: { message: any; origin: string }[] } {
  const posted: { message: any; origin: string }[] = [];
  const parent = { postMessage: (message: any, origin: string) => posted.push({ message, origin }) };
  (globalThis as any).window = { parent, location: { search: "" } };
  return { posted };
}

const event: TrafficEvent = { at: 1, kind: "http", direction: "out", method: "GET", path: "/v1/games/me", status: 200 };

test("studio: events wait for the answer, then go to our own server's origin only", () => {
  const { posted } = fakeParent();
  const studio = new Studio(2, "https://tgb.example/");
  studio.observe(event);
  assert.equal(posted.length, 0);
  studio.decide(true);
  studio.observe(event);
  assert.equal(posted.length, 2);
  assert.equal(posted[0]!.origin, "https://tgb.example");
  assert.deepEqual([posted[0]!.message.source, posted[0]!.message.seat], ["tgb-studio", 2]);
});

test("studio: a game that was not allowed sends nothing, even by hand", () => {
  const { posted } = fakeParent();
  const studio = new Studio(1, "https://tgb.example");
  studio.observe(event);
  studio.decide(false);
  studio.observe(event);
  assert.equal(posted.length, 0);
});

test("studio: every seat has its own storage", () => {
  const data = new Map<string, string>();
  const inner = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  new Studio(1, "https://tgb.example").storage(inner).setItem("player", "one");
  new Studio(2, "https://tgb.example").storage(inner).setItem("player", "two");
  assert.deepEqual([...data.keys()].sort(), ["studio1:player", "studio2:player"]);
  assert.equal(inner.getItem("player"), null);
});

import { TGB } from "../src/tgb.ts";

async function connectInFrame(studioFlag: boolean | undefined, search: string) {
  const { posted } = fakeParent();
  (globalThis as any).window.location.search = search;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ game: { id: "g_1", name: "Mafia", features: { rooms: "server", studio: studioFlag } } }), {
      status: 200,
    })) as typeof fetch;
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const tgb = await TGB.connect({ key: KEY, url: "https://tgb.example", storage });
  await tgb.newPlayer("Ann").catch(() => {}); // the fake answers with the game, not a player: only the traffic matters
  return { posted, data };
}

test("TGB.connect: allowed game in a studio frame reports its traffic", async () => {
  const { posted } = await connectInFrame(true, "?tgb_studio=3");
  assert.equal(posted[0]!.message.seat, 3);
  assert.equal(posted[0]!.message.event.path, "/v1/games/me");
  assert.equal(posted[0]!.origin, "https://tgb.example");
});

test("TGB.connect: a game without the permission sends nothing even with ?tgb_studio=1", async () => {
  for (const flag of [false, undefined]) {
    const { posted } = await connectInFrame(flag, "?tgb_studio=1");
    assert.equal(posted.length, 0);
  }
});

test("TGB.connect: outside a studio frame nothing is sent and storage is not prefixed", async () => {
  const { posted, data } = await connectInFrame(true, "");
  assert.equal(posted.length, 0);
  assert.ok([...data.keys()].every((key) => !key.startsWith("studio")));
});
