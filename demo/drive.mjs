// A very small Chrome driver (DevTools protocol, no dependencies): enough to open a page, tap,
// press keys, read the page and take screenshots. Used by demo/check.mjs.

import { spawn } from "node:child_process";
import { writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homedir } from "node:os";

const CHROME = `${homedir()}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux-arm64/chrome-headless-shell`;

export async function launch(debugPort = Number(process.env.DEBUG_PORT ?? 9347)) {
  const dir = await mkdtemp(join(tmpdir(), "tgb-ui-chrome-"));
  const proc = spawn(CHROME, [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${dir}`, "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "about:blank"], { stdio: "ignore", env: { ...process.env, LD_LIBRARY_PATH: process.env.CHROME_LIBS ?? "/tmp/claude-8000/pwlibs/root/usr/lib/aarch64-linux-gnu" } });
  let targets;
  for (let i = 0; i < 50; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      if (targets.length) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve) => (ws.onopen = resolve));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && waiting.has(message.id)) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send("Page.enable");
  await send("Runtime.enable");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const page = {
    send,
    sleep,
    async viewport(width, height, mobile = false) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
    },
    async colorScheme(scheme) {
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    },
    async goto(url) {
      await send("Page.navigate", { url });
      for (let i = 0; i < 100; i++) {
        if (await this.eval("window.ready === true").catch(() => false)) return;
        await sleep(100);
      }
      throw new Error("the page did not get ready: " + url);
    },
    async eval(expression) {
      const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    },
    async shot(file) {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(file, Buffer.from(data, "base64"));
    },
    async key(key, { shift = false, code = key } = {}) {
      const base = { key, code, modifiers: shift ? 8 : 0, windowsVirtualKeyCode: { Tab: 9, Escape: 27, Enter: 13, " ": 32 }[key] ?? 0 };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: key.length === 1 ? key : key === "Enter" ? "\r" : undefined });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    },
    async type(text) {
      await send("Input.insertText", { text });
    },
    async authenticator() {
      await send("WebAuthn.enable");
      await send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    },
    close() {
      ws.close();
      proc.kill();
    },
  };
  return page;
}
