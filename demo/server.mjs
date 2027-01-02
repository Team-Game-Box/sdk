// A fake TGB server and a demo game page, to look at the UI kit and to check it in a browser.
//   node demo/server.mjs [port]       (build first: pnpm build)
// The page and the API share one origin, so the page counts as "on the TGB origin" and signs in on the page.
// It is not the real server: the passkey is accepted without checking it (use Chrome's virtual authenticator).

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.argv[2] ?? 8811);
const b64 = (n) => randomBytes(n).toString("base64url");
const types = { ".js": "text/javascript", ".html": "text/html; charset=utf-8", ".css": "text/css" };

const state = {
  players: new Map(), // token -> { id, name }
  account: null, // the signed-in site account of the browser (one browser in the demo)
  hasPasskey: false,
  playSeconds: 0,
  reviews: 0,
  log: [],
};

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
};
const fail = (res, status, code) => json(res, status, { error: { code, message: code } });
const cookie = "tgb_site=1; Path=/; SameSite=Lax";

async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  return text ? JSON.parse(text) : {};
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const path = url.pathname;
  try {
    if (path === "/state") return json(res, 200, { ...state, players: [...state.players.values()] });
    if (path === "/set") {
      // /set?playSeconds=400&passkey=1&account=Maria : arrange the server for a check
      if (url.searchParams.has("playSeconds")) state.playSeconds = Number(url.searchParams.get("playSeconds"));
      if (url.searchParams.has("passkey")) state.hasPasskey = url.searchParams.get("passkey") === "1";
      if (url.searchParams.has("reviewed")) state.reviewed = url.searchParams.get("reviewed") === "1";
      if (url.searchParams.has("account")) state.account = url.searchParams.get("account") ? { id: "acc1", name: url.searchParams.get("account") } : null;
      return json(res, 200, { ok: true });
    }
    if (path === "/v1/games/me") return json(res, 200, { game: { id: "g1", name: "Быстрый палец", features: {}, limits: { max_message_kb: 16 } } });
    if (path === "/v1/players" && req.method === "POST") {
      const { name } = await body(req);
      const token = `tgb_pa_${b64(12)}`;
      const player = { id: randomUUID(), name };
      state.players.set(token, player);
      return json(res, 200, { player, token });
    }
    if (path === "/v1/players/me") {
      const token = req.headers["x-player-token"];
      const me = state.players.get(token);
      if (!me) return fail(res, 404, "unknown_player");
      if (req.method === "PATCH") me.name = (await body(req)).name;
      return json(res, 200, me);
    }
    if (path === "/v1/catalog/games/g1/review") {
      const signed = (req.headers.authorization ?? "").includes("tgb_pa_");
      const anon = state.players.has(req.headers["x-player-token"]);
      if (!signed && !anon) return fail(res, 401, "unknown_player");
      return json(res, 200, { kind: "review", play_seconds: state.playSeconds, required_seconds: 300, own_game: false, can_review: state.playSeconds >= 300 && !state.reviewed, has_review: signed && state.reviewed, review: null });
    }
    if (path === "/widget/review/" || path === "/ru/widget/review/") {
      // A stand-in for TGB's rating widget: the real one is a page of the TGB site.
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(`<!doctype html><meta charset=utf-8><body style="font:16px system-ui;padding:20px"><h3>TGB widget (stand-in)</h3><button id=r>Rate 5</button> <button id=c>Close</button><script>
        const say = (result) => { if (result === "rated") fetch("/set?reviewed=1"); (window.opener || window.parent).postMessage({ tgb: "review-widget", result }, "*"); };
        r.onclick = () => say("rated"); c.onclick = () => say("closed");</script>`);
    }
    if (path === "/v1/presence") return json(res, 200, {});
    if (path === "/v1/accounts/me") return state.account ? json(res, 200, { account: state.account }) : fail(res, 401, "not_signed_in");
    if (path === "/v1/accounts/passkey/login/start") return json(res, 200, { ceremony_id: "c1", options: { publicKey: { challenge: b64(32), rpId: "localhost", userVerification: "preferred", allowCredentials: [], timeout: 20000 } } });
    if (path === "/v1/accounts/passkey/login/finish") {
      state.account ??= state.hasPasskey ? { id: "acc1", name: "Мария" } : null;
      return state.account ? json(res, 200, {}, { "set-cookie": cookie }) : fail(res, 401, "passkey_unknown");
    }
    if (path === "/v1/accounts/passkey/register/start") {
      const { name } = await body(req);
      return json(res, 200, { ceremony_id: "c2", options: { publicKey: { challenge: b64(32), rp: { name: "TGB", id: "localhost" }, user: { id: b64(16), name: name ?? "player", displayName: name ?? "player" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "required", userVerification: "preferred" }, attestation: "none", timeout: 20000 } } });
    }
    if (path === "/v1/accounts/passkey/register/finish") {
      state.account ??= { id: "acc1", name: state.pendingName ?? "Новичок" };
      state.hasPasskey = true;
      return json(res, 200, {}, { "set-cookie": cookie });
    }
    if (path === "/v1/oauth/inline") {
      if (!state.account) return fail(res, 401, "not_signed_in");
      const { player_token } = await body(req);
      const anon = state.players.get(player_token);
      const name = state.account.name === "Новичок" && anon ? anon.name : state.account.name;
      return json(res, 200, { access_token: `tgb_pa_${b64(12)}`, refresh_token: b64(12), expires_in: 3600, player: { id: "p-acc", name }, claimed_seconds: state.playSeconds });
    }
    // The page of the demo game and the SDK build.
    if (path === "/" || path.startsWith("/sdk/") || path.startsWith("/demo/")) {
      const file = path === "/" ? join(root, "demo", "game.html") : path.startsWith("/sdk/") ? join(root, "dist", path.slice(5)) : join(root, path.slice(1));
      const data = await readFile(file);
      res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
      return res.end(data);
    }
    fail(res, 404, "not_found");
  } catch (error) {
    fail(res, 500, String(error?.message ?? error));
  }
}).listen(port, () => console.log(`demo on http://localhost:${port}`));
