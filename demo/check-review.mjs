// Browser checks of the rating invitation (and its sign-in and widget) in headless Chrome.
//   pnpm build && node demo/check-review.mjs [outDir]
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { launch } from "./drive.mjs";
import assert from "node:assert/strict";

const out = process.argv[2] ?? `${process.env.HOME}/projects/tgb-work/shots/sdk-ui-kit`;
const PORT = Number(process.env.DEMO_PORT ?? 8837);
const base = `http://localhost:${PORT}`;
await mkdir(out, { recursive: true });
const server = spawn("node", [new URL("./server.mjs", import.meta.url).pathname, String(PORT)], { stdio: "inherit" });
await new Promise((r) => setTimeout(r, 600));
const chrome = await launch();
const hosts = `[...document.querySelectorAll("tgb-ui")]`;
const inShadow = (expr) => chrome.eval(`(() => { const s = ${hosts}.map((h) => h.shadowRoot); return (${expr}) })()`);
const arrange = (q) => fetch(`${base}/set?${q}`);
const click = (selector) => chrome.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
const log = () => chrome.eval(`document.querySelector("#log").textContent`);
const widgetSays = (result) => chrome.eval(`window.postMessage({ tgb: "review-widget", result: ${JSON.stringify(result)} }, "*")`);

try {
  await chrome.authenticator();
  // Pictures of the card.
  for (const [w, h, size] of [[390, 780, "390"], [1280, 800, "1280"]]) {
    for (const theme of ["light", "dark"]) {
      for (const lang of ["ru", "en"]) {
        await chrome.viewport(w, h, w < 600);
        await chrome.colorScheme(theme);
        await arrange("account=&passkey=0&playSeconds=600&reviewed=0");
        await chrome.goto(`${base}/?lang=${lang}&theme=${theme}`);
        await click("#suggest");
        await chrome.sleep(400);
        await chrome.shot(`${out}/review-card-${size}-${theme}-${lang}.png`);
      }
    }
  }

  // The whole way with a keyboard: the card, Enter, the sign-in (continue as), the widget.
  await chrome.viewport(1280, 800);
  await chrome.colorScheme("light");
  await arrange("account=Maria&reviewed=0&playSeconds=600");
  await chrome.goto(`${base}/?lang=en`);
  await chrome.eval(`tgb.player.signOut()`);
  await chrome.sleep(400);
  await click("#suggest");
  await chrome.sleep(400);
  assert.equal(await inShadow(`s.length`), 1, "one card");
  assert.equal(await inShadow(`s[0].querySelector("[role=region]").getAttribute("aria-labelledby") !== null`), true);
  // The card does not steal the focus; Tab reaches it.
  await chrome.eval(`document.activeElement.blur()`);
  for (let i = 0; i < 8 && !(await inShadow(`!!s[0].activeElement`)); i++) await chrome.key("Tab");
  assert.equal(await inShadow(`s[0].activeElement?.getAttribute("data-key")`), "rate", "Tab reaches the main button of the card");
  await chrome.key("Enter");
  await chrome.sleep(600);
  assert.equal(await inShadow(`s.length`), 1, "the card is gone, the sign-in panel is there");
  assert.equal(await inShadow(`!!s[0].querySelector("[role=dialog]")`), true);
  await chrome.shot(`${out}/review-then-signin-1280-en.png`);
  await inShadow(`s[0].querySelector('[data-key="continue"]').click()`);
  await chrome.sleep(900);
  assert.equal(await chrome.eval(`!!document.querySelector("iframe")`), true, "the TGB widget opens (an overlay on the TGB origin)");
  await widgetSays("rated");
  await chrome.sleep(500);
  assert.equal(await chrome.eval(`!document.querySelector("iframe")`), true);
  assert.match(await log(), /review:sent \{"result":"rated"/);
  assert.match(await log(), /suggest -> \{"shown":true,"result":"rated"\}/);

  // Not now: Esc on the card, and the second suggest asks nothing.
  await arrange("account=&reviewed=0");
  await chrome.goto(`${base}/?lang=ru`);
  await chrome.eval(`tgb.player.signOut()`);
  await chrome.sleep(400);
  await click("#suggest");
  await chrome.sleep(300);
  await inShadow(`s[0].querySelector('[data-key="later"]').focus()`);
  await chrome.key("Escape");
  await chrome.sleep(300);
  assert.equal(await chrome.eval(`document.querySelector("tgb-ui")`), null);
  assert.match(await log(), /declined/);
  await click("#suggest");
  await chrome.sleep(300);
  assert.equal(await chrome.eval(`document.querySelector("tgb-ui")`), null, "no second card");

  // Too little play time; and the card is switched off; and a container.
  await arrange("playSeconds=100");
  await chrome.goto(`${base}/?lang=en`);
  await chrome.eval(`tgb.player.signOut()`);
  await chrome.sleep(400);
  await click("#suggest");
  await chrome.sleep(300);
  assert.equal(await chrome.eval(`document.querySelector("tgb-ui")`), null);
  assert.match(await log(), /not_enough_play_time/);

  await arrange("playSeconds=600");
  await chrome.goto(`${base}/?lang=en&review=none`);
  await chrome.eval(`tgb.player.signOut()`);
  await chrome.sleep(400);
  await click("#suggest");
  await chrome.sleep(300);
  assert.equal(await chrome.eval(`document.querySelector("tgb-ui")`), null);
  assert.match(await log(), /not_signed_in/);

  await chrome.goto(`${base}/?lang=en&slot=1`);
  await chrome.eval(`tgb.player.signOut()`);
  await chrome.sleep(400);
  await click("#suggest");
  await chrome.sleep(300);
  assert.equal(await chrome.eval(`document.querySelector("#slot tgb-ui") !== null`), true, "the card sits in the container");
  await chrome.shot(`${out}/review-card-container-1280-en.png`);

  // Without the kit: the game reads the status and draws its own card, then uses the same methods.
  await chrome.goto(`${base}/?ui=off`);
  await chrome.eval(`tgb.player.signOut()`);
  await chrome.sleep(400);
  const bare = await chrome.eval(`(async () => {
    const status = await tgb.review.status();
    const outcome = await tgb.review.suggest();
    return { status, outcome, tags: document.querySelectorAll("tgb-ui").length };
  })()`);
  assert.equal(bare.status.canReview, true);
  assert.equal(bare.status.signedIn, false);
  assert.equal(bare.outcome.reason, "not_signed_in");
  assert.equal(bare.tags, 0);
  console.log("ok: card pictures, keyboard way, sign-in and widget, not now, rules, container, bare methods");
} finally {
  chrome.close();
  server.kill();
}
