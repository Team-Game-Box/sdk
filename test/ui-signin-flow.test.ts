import assert from "node:assert/strict";
import { test } from "node:test";
import { TgbError } from "../src/http.ts";
import type { AuthApi } from "../src/site-auth.ts";
import type { SignInRequest } from "../src/signin.ts";
import { SignInFlow } from "../src/ui/signin-flow.ts";
import { fill, resolveStrings } from "../src/ui/strings.ts";

const request = (over: Partial<SignInRequest> = {}): SignInRequest => ({ mode: "inline", methods: ["passkey"], name: "Brave Fox 4821", lang: "en", reason: "review", ...over });

function fakeAuth(over: { login?: () => Promise<unknown>; register?: () => Promise<unknown>; emailAvailable?: boolean; session?: { id: string; name: string } | null; supported?: boolean } = {}) {
  const calls: string[] = [];
  const auth = {
    passkey: {
      supported: over.supported ?? true,
      login: over.login ?? (async () => (calls.push("login"), {})),
      register: over.register ?? (async () => (calls.push("register"), {})),
    },
    email: {
      available: over.emailAvailable ?? false,
      start: async (address: string) => void calls.push(`start:${address}`),
      verify: async (code: string) => (calls.push(`verify:${code}`), {}),
    },
    session: async () => over.session ?? null,
    continue: async () => (calls.push("continue"), {}),
    cancel: () => (calls.push("cancel"), true),
  } as unknown as AuthApi;
  return { auth, calls };
}

test("the flow offers what the request and the browser allow", () => {
  assert.equal(new SignInFlow(fakeAuth().auth, request()).state.passkey, true);
  assert.equal(new SignInFlow(fakeAuth({ supported: false }).auth, request()).state.passkey, false);
  // Email is asked for but the server cannot send letters: no email part.
  assert.equal(new SignInFlow(fakeAuth().auth, request({ methods: ["passkey", "email"] })).state.email, false);
  assert.equal(new SignInFlow(fakeAuth({ emailAvailable: true }).auth, request({ methods: ["passkey", "email"] })).state.email, true);
  assert.equal(new SignInFlow(fakeAuth({ emailAvailable: true }).auth, request({ methods: ["passkey"] })).state.email, false);
});

test("without passkeys and without email the person is told why", () => {
  const flow = new SignInFlow(fakeAuth({ supported: false }).auth, request());
  assert.deepEqual(flow.state.note, { kind: "error", key: "passkeyUnsupported" });
});

test("a dismissed passkey dialog is a hint and offers to create an account", async () => {
  const flow = new SignInFlow(fakeAuth({ login: async () => { throw new TgbError("passkey_cancelled", "x"); } }).auth, request());
  await flow.passkeyLogin();
  assert.deepEqual(flow.state.note, { kind: "hint", key: "passkeyCancelled" });
  assert.equal(flow.state.offerRegister, true);
  assert.equal(flow.state.busy, null);
});

test("another error is a failure and does not offer to register", async () => {
  const flow = new SignInFlow(fakeAuth({ login: async () => { throw new TgbError("network", "x"); } }).auth, request());
  await flow.passkeyLogin();
  assert.deepEqual(flow.state.note, { kind: "error", key: "failed" });
  assert.equal(flow.state.offerRegister, false);
});

test("a second tap while busy does nothing", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { auth, calls } = fakeAuth({ login: async () => (calls.push("login"), gate) });
  const flow = new SignInFlow(auth, request());
  const first = flow.passkeyLogin();
  assert.equal(flow.state.busy, "passkey");
  await flow.passkeyLogin();
  release();
  await first;
  assert.deepEqual(calls.filter((c) => c === "login"), ["login"]);
});

test("a TGB site session gives \"continue as\"", async () => {
  const { auth, calls } = fakeAuth({ session: { id: "a1", name: "Maria" } });
  const flow = new SignInFlow(auth, request());
  await flow.start();
  assert.equal(flow.state.account?.name, "Maria");
  await flow.continueAs();
  assert.ok(calls.includes("continue"));
});

test("email: the code step, a wait before sending again, another address", async () => {
  let now = 1_000_000;
  const { auth, calls } = fakeAuth({ emailAvailable: true });
  const flow = new SignInFlow(auth, request({ methods: ["passkey", "email"] }), () => now);
  await flow.sendCode("  m@mail.ru ");
  assert.equal(flow.state.step, "code");
  assert.equal(flow.state.address, "m@mail.ru");
  await flow.resend(); // too early
  assert.deepEqual(calls.filter((c) => c.startsWith("start")), ["start:m@mail.ru"]);
  now += 46_000;
  await flow.resend();
  assert.equal(calls.filter((c) => c.startsWith("start")).length, 2);
  await flow.verifyCode("4 7 2 9 1 0");
  assert.ok(calls.includes("verify:472910"));
  flow.back();
  assert.equal(flow.state.step, "choose");
});

test("a wrong code is said plainly", async () => {
  const { auth } = fakeAuth({ emailAvailable: true });
  auth.email.verify = async () => { throw new TgbError("invalid_code", "x"); };
  const flow = new SignInFlow(auth, request({ methods: ["email"] }));
  await flow.verifyCode("111111");
  assert.deepEqual(flow.state.note, { kind: "error", key: "badCode" });
});

test("cancel tells the core, and nothing changes after dispose", async () => {
  const { auth, calls } = fakeAuth({ login: async () => { throw new TgbError("passkey_cancelled", "x"); } });
  const flow = new SignInFlow(auth, request());
  flow.cancel();
  assert.ok(calls.includes("cancel"));
  await flow.passkeyLogin();
  assert.equal(flow.state.note, null);
});

test("strings: a flat override and a per-language one", () => {
  assert.equal(resolveStrings("en", { close: "Shut" }).close, "Shut");
  assert.equal(resolveStrings("ru", { ru: { close: "Вон" }, en: { close: "Out" } }).close, "Вон");
  assert.equal(resolveStrings("en", { ru: { close: "Вон" } }).close, "Close");
  assert.equal(resolveStrings("ru", { close: "Вон", ru: { close: "Нет" } }).close, "Нет");
  assert.equal(fill("Continue as {name}", { name: "Ann" }), "Continue as Ann");
});

test("strings: Russian and English have the same labels", async () => {
  const { STRINGS } = await import("../src/ui/strings.ts");
  assert.deepEqual(Object.keys(STRINGS.ru).sort(), Object.keys(STRINGS.en).sort());
  for (const lang of ["ru", "en"] as const) for (const [key, value] of Object.entries(STRINGS[lang])) assert.ok(value.length > 0, `${lang}.${key} is empty`);
});

test("strings: only the email-specific labels talk about email", async () => {
  const { STRINGS } = await import("../src/ui/strings.ts");
  const allowed = (key: string) => /^(email|code)/.test(key) || key.endsWith("Email");
  for (const lang of ["ru", "en"] as const) {
    for (const [key, value] of Object.entries(STRINGS[lang])) {
      if (!allowed(key)) assert.doesNotMatch(value, /e-?mail|почт|письм/i, `${lang}.${key} mentions email but is shown without it`);
    }
  }
  assert.match(STRINGS.ru.profileGuest, /устройстве/);
  assert.equal(STRINGS.en.profileGuest, "Guest on this device");
});

test("a passkey that cannot work mentions email only when email works", async () => {
  const unsupported = async () => { throw new TgbError("passkey_not_supported", "x"); };
  const without = new SignInFlow(fakeAuth({ login: unsupported }).auth, request());
  await without.passkeyLogin();
  assert.deepEqual(without.state.note, { kind: "error", key: "passkeyUnsupported" });
  const withMail = new SignInFlow(fakeAuth({ login: unsupported, emailAvailable: true }).auth, request({ methods: ["passkey", "email"] }));
  await withMail.passkeyLogin();
  assert.deepEqual(withMail.state.note, { kind: "error", key: "passkeyUnsupportedEmail" });
});
