// State patches: what is sent to the server and what is not.

import { test } from "node:test";
import assert from "node:assert/strict";

import { applyMergePatch, createMergePatch, type Json } from "../src/tgb.ts";

const drawing = (): Json => [
  { c: "#222222", w: 10, p: [1, 2, 3, 4] },
  { c: "#e53935", w: 4, p: [5, 6] },
];
/** The same drawing with fields in another order, as the server returns it. */
const sortedDrawing = (): Json => [
  { c: "#222222", p: [1, 2, 3, 4], w: 10 },
  { c: "#e53935", p: [5, 6], w: 4 },
];

test("create and apply a patch", () => {
  const before: Json = { round: 1, chains: { a: { 0: "cat" } }, gone: true };
  const after: Json = { round: 2, chains: { a: { 0: "cat", 1: "dog" } } };
  const patch = createMergePatch(before, after);
  assert.deepEqual(patch, { round: 2, chains: { a: { 1: "dog" } }, gone: null });
  assert.deepEqual(applyMergePatch(before, patch!), after);
  assert.equal(createMergePatch(after, after), undefined);
});

test("field order inside an array of objects is not a change", () => {
  assert.equal(createMergePatch({ art: sortedDrawing() }, { art: drawing() }), undefined);
  assert.deepEqual(createMergePatch({ art: sortedDrawing(), step: 1 }, { art: drawing(), step: 2 }), { step: 2 });
});

test("a real change inside an array is sent", () => {
  const longer: Json = [...(drawing() as Json[]), { c: "#000000", w: 1, p: [7, 8] }];
  assert.deepEqual(createMergePatch({ art: sortedDrawing() }, { art: longer }), { art: longer });
  assert.deepEqual(createMergePatch({ a: [{ x: 1 }] }, { a: [{ x: 2 }] }), { a: [{ x: 2 }] });
  assert.deepEqual(createMergePatch({ a: [{ x: 1 }] }, { a: [{ y: 1 }] }), { a: [{ y: 1 }] });
  assert.deepEqual(createMergePatch({ a: [{ x: 1, y: 2 }] }, { a: [{ x: 1 }] }), { a: [{ x: 1 }] });
  assert.deepEqual(createMergePatch({ a: [1, 2] }, { a: [2, 1] }), { a: [2, 1] }, "order in an array matters");
});

test("different types are not mixed up", () => {
  for (const [from, to] of [[[], {}], [{}, []], [null, {}], [[], null], [0, false], ["1", 1], [null, 0]] as [Json, Json][]) {
    assert.deepEqual(createMergePatch([from], [to]), [to]);
  }
});

test("undefined works as in JSON: no field, or null in an array", () => {
  const withUndefined = [{ x: 1, y: undefined }] as unknown as Json;
  assert.equal(createMergePatch({ a: [{ x: 1 }] }, { a: withUndefined }), undefined);
  assert.equal(createMergePatch({ a: withUndefined }, { a: [{ x: 1 }] }), undefined);
  assert.equal(createMergePatch({ a: [null] }, { a: [undefined] as unknown as Json }), undefined);
  assert.notEqual(createMergePatch({ a: [{ x: 1 }] }, { a: [{ x: 1, y: null }] }), undefined, "null is a value");
});

test("nested objects and arrays are compared all the way down", () => {
  const nested = (last: number): Json => ({ chains: [{ b: [{ d: 1, c: [last] }], a: 1 }] });
  const sorted: Json = { chains: [{ a: 1, b: [{ c: [9], d: 1 }] }] };
  assert.equal(createMergePatch(sorted, nested(9)), undefined);
  assert.deepEqual(createMergePatch(sorted, nested(8)), nested(8));
});
