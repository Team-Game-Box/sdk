// Screenshots and keyboard checks of the sign-in panel in a real (headless) Chrome.
//   pnpm build && node demo/check.mjs [outDir]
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
const sh = `document.querySelector("tgb-ui")?.shadowRoot`;
const inShadow = (expr) => chrome.eval(`(() => { const s = ${sh}; return s ? (${expr}) : null })()`);
const arrange = (q) => fetch(`${base}/set?${q}`);
const click = (selector) => chrome.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
const clickIn = (selector) => inShadow(`s.querySelector(${JSON.stringify(selector)}).click()`);

try {
  await chrome.authenticator();
  // 1. Pictures: 2 sizes x 2 themes x 2 languages.
  for (const [w, h, size] of [[390, 780, "390"], [1280, 800, "1280"]]) {
    for (const theme of ["light", "dark"]) {
      for (const lang of ["ru", "en"]) {
        await chrome.viewport(w, h, w < 600);
        await chrome.colorScheme(theme);
        await arrange("account=&passkey=0");
        await chrome.goto(`${base}/?lang=${lang}&theme=${theme}`);
        await click("#rate");
        await chrome.sleep(400);
        await chrome.shot(`${out}/signin-${size}-${theme}-${lang}.png`);
      }
    }
  }

  // 2. Keyboard: the focus starts inside, Tab stays inside, Esc cancels and the focus goes back.
  await chrome.viewport(1280, 800);
  await chrome.goto(`${base}/?lang=en`);
  await chrome.eval(`document.querySelector("#rate").focus()`);
  await click("#rate");
  await chrome.sleep(300);
  const first = await inShadow(`s.activeElement?.getAttribute("data-key")`);
  assert.equal(first, "passkey", "the focus starts on the main button");
  const seen = new Set();
  for (let i = 0; i < 6; i++) {
    await chrome.key("Tab");
    seen.add(await inShadow(`s.activeElement?.getAttribute("data-key")`));
  }
  assert.ok(!seen.has(null) && !seen.has(undefined), "Tab never leaves the dialog: " + [...seen]);
  assert.ok(seen.has("close") && seen.has("passkey"), "Tab cycles through the buttons: " + [...seen]);
  await chrome.key("Tab", { shift: true });
  assert.ok(await inShadow(`s.activeElement !== null`), "Shift+Tab stays inside");
  await chrome.key("Escape");
  await chrome.sleep(300);
  assert.equal(await chrome.eval(`document.querySelector("tgb-ui")`), null, "Esc removes the panel");
  assert.match(await chrome.eval(`document.querySelector("#log").textContent`), /sign_in_cancelled/);
  assert.equal(await chrome.eval(`document.activeElement.id`), "rate", "the focus goes back to the button");

  // 3. Roles for screen readers.
  await click("#rate");
  await chrome.sleep(300);
  assert.equal(await inShadow(`s.querySelector("[role=dialog]").getAttribute("aria-modal")`), "true");
  const labelled = await inShadow(`(() => { const d = s.querySelector("[role=dialog]"); return d.querySelector("#" + d.getAttribute("aria-labelledby")).textContent })()`);
  assert.ok(labelled && labelled.length > 3, "the dialog has a title that names it");
  assert.doesNotMatch(await inShadow(`s.querySelector(".lead").textContent + s.querySelector(".fine").textContent`), /e-?mail|почт|письм/i, "no word about email while email does not work");
  await chrome.key("Escape");

  // 4. A new person: the fingerprint button finds no key, offers to create, and signs in.
  await arrange("account=&passkey=0");
  await chrome.goto(`${base}/?lang=en`);
  await click("#rate");
  await chrome.sleep(300);
  await clickIn('[data-key="passkey"]');
  await chrome.sleep(900);
  assert.ok(await inShadow(`!!s.querySelector('[data-key="register"]')`), "after a dismissed dialog, 'create an account' appears");
  await chrome.shot(`${out}/signin-hint-1280-en.png`);
  await clickIn('[data-key="register"]');
  await chrome.sleep(1200);
  assert.equal(await chrome.eval(`document.querySelector("tgb-ui")`), null, "the panel closes after signing in");
  assert.match(await chrome.eval(`document.querySelector("#log").textContent`), /"ok":true/);
  assert.equal(await chrome.eval(`tgb.player.signedIn`), true);

  // 5. A returning person with a passkey, and a site session ("Continue as").
  await arrange("account=Maria");
  await chrome.goto(`${base}/?lang=en`);
  await chrome.eval(`tgb.player.signOut()`);
  await click("#save");
  await chrome.sleep(500);
  assert.match(await inShadow(`s.querySelector('[data-key="continue"]').textContent`), /Maria/);
  await chrome.shot(`${out}/signin-continue-1280-en.png`);
  await clickIn('[data-key="continue"]');
  await chrome.sleep(600);
  assert.equal(await chrome.eval(`tgb.player.name`), "Maria");

  // 6. The same path without the kit: bare methods in a page with a foreign interface.
  await arrange("account=&passkey=0");
  await chrome.goto(`${base}/?ui=off`);
  await chrome.eval(`tgb.player.signOut()`);
  assert.equal(await chrome.eval(`document.querySelector("tgb-ui")`), null);
  const bare = await chrome.eval(`(async () => {
    const opened = [];
    tgb.on("signin:open", (r) => opened.push(r.mode));
    const done = tgb.player.signIn({ reason: "review" });
    const account = await tgb.auth.session();
    await tgb.auth.passkey.register({ name: "Own Name" });
    const player = await done;
    return { opened, account, name: player.name, signedIn: tgb.player.signedIn, panel: !!document.querySelector("tgb-ui") };
  })()`);
  assert.deepEqual(bare.opened, ["inline"]);
  assert.equal(bare.account, null);
  assert.equal(bare.signedIn, true);
  assert.equal(bare.panel, false, "no kit element was drawn");
  console.log("ok: pictures, keyboard, roles, new account, continue-as, bare methods");
} finally {
  chrome.close();
  server.kill();
}
