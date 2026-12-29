// What createRoom and createScreenRoom send to the server, without a server.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRoomBody } from "../src/tgb.ts";

test("emptyTimeoutSeconds goes to the server as empty_timeout_seconds", () => {
  const body = createRoomBody({ emptyTimeoutSeconds: 120, maxPlayers: 4 });
  assert.equal(body.empty_timeout_seconds, 120);
  assert.equal(body.max_players, 4);
});

test("without it the field is not sent, the server uses its default", () => {
  const body = createRoomBody({});
  assert.equal(JSON.stringify(body), "{}");
});

test("a screen room takes the same option", () => {
  assert.equal(createRoomBody({ emptyTimeoutSeconds: 1800, visibility: "public" }).empty_timeout_seconds, 1800);
});
