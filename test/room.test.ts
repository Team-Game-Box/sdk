// The connection of a room, with a fake WebSocket and a fake clock.

import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { Http } from "../src/http.ts";
import { Room, type RoomSnapshot } from "../src/room.ts";

class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  static get last(): FakeSocket {
    return FakeSocket.all.at(-1)!;
  }

  readyState = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;

  constructor() {
    FakeSocket.all.push(this);
  }

  send(text: string): void {
    this.sent.push(JSON.parse(text));
  }

  /** Like a real socket without a network: `onclose` does not come. */
  close(): void {
    this.readyState = 2;
  }

  deliver(message: object): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  welcome(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
    this.deliver({ type: "welcome", you: "p_me", room: snapshot });
  }

  lose(): void {
    this.readyState = 3;
    this.onclose?.();
  }

  /** What was sent, without pings. */
  get messages(): any[] {
    return this.sent.filter((message) => message.type !== "ping");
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

const realWebSocket = globalThis.WebSocket;
let room: Room;
let errors: string[];

beforeEach(async () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  FakeSocket.all = [];
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  room = new Room(new Http("http://tgb.test", "tgb_pk_test"), { playerToken: "token" }, "p_me", snapshot, 1);
  errors = [];
  room.on("error", (error) => errors.push(error.code));
  const opened = room.open();
  FakeSocket.last.welcome();
  await opened;
});

afterEach(() => {
  room.close();
  mock.timers.reset();
  globalThis.WebSocket = realWebSocket;
});

test("host actions without a connection fail loudly, messages wait", () => {
  FakeSocket.last.lose();
  room.setState({ round: 1 });
  room.updateState({ round: 2 });
  room.transferHost("p_other");
  room.kick("p_other");
  assert.deepEqual(errors, Array(4).fill("not_connected"));

  room.send("hello");
  mock.timers.tick(500);
  FakeSocket.last.welcome();
  assert.deepEqual(FakeSocket.last.messages, [{ type: "send", to: "all", data: "hello" }]);
  assert.equal(errors.length, 4);
});

test("messages from event handlers do not get ahead of the waiting ones", () => {
  FakeSocket.last.lose();
  room.send("waited");
  room.on("connection", (status) => status === "online" && room.send("from connection"));
  room.on("state", () => room.send("from state"));
  room.on("players", () => room.send("from players"));
  mock.timers.tick(500);
  FakeSocket.last.welcome();
  assert.deepEqual(
    FakeSocket.last.messages.map((message) => message.data),
    ["waited", "from connection", "from state", "from players"],
  );
});

test("no answer to pings: reconnects without waiting for the socket to close", () => {
  const dead = FakeSocket.last;
  mock.timers.tick(5_000);
  assert.equal(room.connection, "online", "a short silence is not enough");
  mock.timers.tick(5_000);
  assert.equal(room.connection, "reconnecting", "noticed within 10 seconds");
  mock.timers.tick(500);
  assert.notEqual(FakeSocket.last, dead);
  FakeSocket.last.welcome();
  assert.equal(room.connection, "online");

  dead.deliver({ type: "state", state: { old: true }, version: 9 });
  dead.lose();
  assert.deepEqual(room.state, {}, "the dropped socket is ignored");
  assert.equal(room.connection, "online");
});

test("while the server answers, the connection stays", () => {
  for (let i = 0; i < 60; i++) {
    mock.timers.tick(5_000);
    FakeSocket.last.deliver({ type: "pong" });
  }
  assert.equal(room.connection, "online");
  assert.equal(FakeSocket.all.length, 1);
});

test("a message over the limit is not sent, the size is in bytes", () => {
  room.setState({ text: "x".repeat(2000) });
  room.send("я".repeat(600)); // 600 letters, 1200 bytes
  assert.deepEqual(errors, ["message_too_large", "message_too_large"]);
  assert.deepEqual(FakeSocket.last.messages, []);
  room.send("x".repeat(600));
  assert.equal(FakeSocket.last.messages.length, 1);
});

test("the browser goes offline and back: reconnecting at once, then connecting at once", async () => {
  const page = new EventTarget();
  (globalThis as { window?: unknown }).window = page;
  try {
    const watched = new Room(new Http("http://tgb.test", "tgb_pk_test"), { playerToken: "token" }, "p_me", snapshot, 1);
    const opened = watched.open();
    FakeSocket.last.welcome();
    await opened;
    const before = FakeSocket.all.length;
    page.dispatchEvent(new Event("offline"));
    assert.equal(watched.connection, "reconnecting", "no waiting for the ping");
    page.dispatchEvent(new Event("online"));
    assert.equal(FakeSocket.all.length, before + 1, "a new socket right away, not after the timer");
    FakeSocket.last.welcome();
    assert.equal(watched.connection, "online");
    watched.leave();
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test("end() sends its request with keepalive, so it survives the page closing", async () => {
  const realFetch = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    await room.end();
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://tgb.test/v1/rooms/KQZT/end");
  assert.equal(calls[0].init.keepalive, true);
});
