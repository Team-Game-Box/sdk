// Browser checks of the profile badge in headless Chrome.
//   pnpm build && node demo/check-profile.mjs [outDir]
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
const arrange = (q) => fetch(`${base}/set?${q}`);
const hostCount = () => chrome.eval(`document.querySelectorAll("tgb-ui").length`);
// The badge host is the first tgb-ui; the sign-in panel is another one.
const badge = (expr) => chrome.eval(`(() => { const s = document.querySelector("tgb-ui")?.shadowRoot; return s ? (${expr}) : null })()`);
const tap = (key) => badge(`s.querySelector('[data-key="${key}"]').click()`);
const focused = () => badge(`s.activeElement?.getAttribute("data-key") ?? null`);
const fresh = async (query = "") => {
  await arrange("account=&passkey=0&reviewed=0&playSeconds=600");
  await chrome.goto(`${base}/?${query.includes("profile=") ? "" : "profile=builtin&"}${query}`);
  await chrome.eval(`tgb.player.signOut()`);
  await chrome.sleep(300);
};

try {
  await chrome.authenticator();
  // Pictures: the closed badge and the open menu.
  for (const [w, h, size] of [[390, 780, "390"], [1280, 800, "1280"]]) {
    for (const theme of ["light", "dark"]) {
      for (const lang of ["ru", "en"]) {
        await chrome.viewport(w, h, w < 600);
        await chrome.colorScheme(theme);
        await fresh(`lang=${lang}&theme=${theme}`);
        await chrome.shot(`${out}/profile-closed-${size}-${theme}-${lang}.png`);
        await tap("badge");
        await chrome.sleep(250);
        await chrome.shot(`${out}/profile-menu-${size}-${theme}-${lang}.png`);
      }
    }
  }

  // Keyboard: Tab to the badge, Enter opens, the focus goes into the menu, Esc closes and returns.
  await chrome.viewport(1280, 800);
  await chrome.colorScheme("light");
  await fresh("lang=en");
  await chrome.eval(`document.activeElement.blur()`);
  for (let i = 0; i < 8 && (await focused()) !== "badge"; i++) await chrome.key("Tab");
  assert.equal(await focused(), "badge", "Tab reaches the badge");
  assert.equal(await badge(`s.querySelector(".badge").getAttribute("aria-expanded")`), "false");
  await chrome.key("Enter");
  await chrome.sleep(200);
  assert.equal(await badge(`s.querySelector(".badge").getAttribute("aria-expanded")`), "true");
  assert.equal(await focused(), "change", "the focus goes into the menu");
  await chrome.key("Escape");
  await chrome.sleep(200);
  assert.equal(await badge(`!!s.querySelector(".menu")`), false, "Esc closes the menu");
  assert.equal(await focused(), "badge", "the focus goes back to the badge");

  // Rename a guest by keyboard.
  await tap("badge");
  await chrome.sleep(150);
  await tap("change");
  await chrome.sleep(150);
  assert.equal(await focused(), "name");
  await badge(`s.querySelector('[data-key="name"]').select()`);
  await chrome.type("Тихий Лис");
  await chrome.key("Enter");
  await chrome.sleep(500);
  assert.equal(await chrome.eval(`tgb.player.name`), "Тихий Лис");
  assert.equal(await badge(`s.querySelector(".badge .name").textContent`), "Тихий Лис", "the badge shows the new name");

  // A tap outside closes the menu.
  await tap("badge");
  await chrome.sleep(150);
  await chrome.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 100, y: 500, button: "left", clickCount: 1 });
  await chrome.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 100, y: 500, button: "left", clickCount: 1 });
  await chrome.sleep(200);
  assert.equal(await badge(`!!s.querySelector(".menu")`), false);

  // "Save name and progress" opens the sign-in; signing in puts a check mark; sign out returns a guest.
  await tap("badge");
  await chrome.sleep(150);
  assert.doesNotMatch(await badge(`s.querySelector(".menu .lead").textContent`), /e-?mail|почт|письм/i, "no word about email while email does not work");
  assert.match(await badge(`s.querySelector(".menu small").textContent`), /device/);
  await chrome.shot(`${out}/profile-menu-rename-1280-en.png`);
  await tap("save");
  await chrome.sleep(500);
  assert.equal(await chrome.eval(`document.querySelectorAll("tgb-ui").length`), 2, "the sign-in panel is open");
  assert.match(await chrome.eval(`document.querySelectorAll("tgb-ui")[1].shadowRoot.querySelector("h2").textContent`), /Save your name and progress/);
  await chrome.eval(`document.querySelectorAll("tgb-ui")[1].shadowRoot.querySelector('[data-key="passkey"]').click()`);
  await chrome.sleep(800);
  await chrome.eval(`document.querySelectorAll("tgb-ui")[1].shadowRoot.querySelector('[data-key="register"]').click()`);
  await chrome.sleep(1500);
  assert.equal(await chrome.eval(`tgb.player.signedIn`), true);
  assert.equal(await hostCount(), 1);
  assert.equal(await badge(`!!s.querySelector(".badge .check")`), true, "the badge shows the check mark");
  await tap("badge");
  await chrome.sleep(150);
  assert.equal(await badge(`!!s.querySelector('[data-key="signout"]')`), true);
  assert.equal(await badge(`!!s.querySelector('[data-key="save"]')`), false, "an account is not asked to save");
  await chrome.shot(`${out}/profile-menu-account-1280-en.png`);
  await tap("signout");
  await chrome.sleep(900);
  assert.equal(await chrome.eval(`tgb.player.signedIn`), false);
  assert.equal(await badge(`!!s.querySelector(".badge .check")`), false);

  // Switched off, a container of the game's own, and no kit at all.
  await fresh("profile=none");
  assert.equal(await hostCount(), 0, "profile: none draws nothing");
  await chrome.eval(`tgb.ui.profile.mount(document.querySelector("#slot"))`);
  assert.equal(await chrome.eval(`document.querySelector("#slot tgb-ui") !== null`), true, "mounted into the game's element");
  await chrome.eval(`tgb.ui.profile.unmount()`);
  assert.equal(await hostCount(), 0);
  await fresh("ui=off");
  assert.equal(await hostCount(), 0, "ui: false draws nothing");
  // Bare methods: the game draws its own name and renames with the same methods.
  const bare = await chrome.eval(`(async () => { await tgb.player.rename("Свой Лис"); return tgb.player.name; })()`);
  assert.equal(bare, "Свой Лис");
  console.log("ok: pictures, keyboard, rename, outside tap, save -> sign in -> sign out, off, container, bare");
} finally {
  chrome.close();
  server.kill();
}
