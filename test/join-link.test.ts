import { test } from "node:test";
import assert from "node:assert/strict";
import { joinLink, roomCodeFromLink } from "../src/join-link.ts";

test("the join link carries the room code", () => {
  const link = joinLink("KQZT", "https://example.com/play/");
  assert.equal(link, "https://example.com/play/?room=KQZT");
  assert.equal(roomCodeFromLink(link), "KQZT");
});

test("the page keeps its own parameters, an old code is replaced", () => {
  assert.equal(joinLink("KQZT", "https://example.com/?lang=en&room=ABCD#top"), "https://example.com/?lang=en&room=KQZT#top");
});

test("the code is cleaned, a link without a code gives null", () => {
  assert.equal(roomCodeFromLink("https://example.com/?room=%20kqzt"), "KQZT");
  assert.equal(roomCodeFromLink("https://example.com/?room="), null);
  assert.equal(roomCodeFromLink("https://example.com/"), null);
});
