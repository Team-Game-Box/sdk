// Type test: `TGB.connect` takes `ui`. It fails to compile (`pnpm check`) if the field is missing from ConnectOptions.
import test from "node:test";
import assert from "node:assert/strict";
import type { ConnectOptions, UiOptions } from "../src/tgb.ts";

test("ConnectOptions accepts ui", () => {
  const off: ConnectOptions = { key: "tgb_pk_x", ui: false };
  const look: UiOptions = { theme: "dark", signIn: "none", review: "builtin", profile: "none", strings: { ru: { reviewRate: "Оценить" } } };
  const on: ConnectOptions = { key: "tgb_pk_x", ui: look };
  assert.equal(off.ui, false);
  assert.equal(on.ui, look);
});
