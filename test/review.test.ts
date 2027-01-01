// Asking for a rating: the status by the player's token, the widget, the outcome, the rules of suggest().

import { test } from "node:test";
import assert from "node:assert/strict";
import { Http, TgbError } from "../src/http.ts";
import { Review, type ReviewEvents } from "../src/review.ts";
import type { PlayerProfile } from "../src/signin.ts";
import { fakePage, withServer, type FakePage } from "./signin-support.ts";
import { later } from "./fake-windows.ts";

const SITE = "https://tgb.test";
const STATUS = `/v1/catalog/games/g_1/review`;
const FEEDBACK = `/v1/catalog/games/g_1/feedback`;
const player: PlayerProfile = { id: "p_1", name: "Fox", avatar: null };

const reviewAnswer = (extra: Record<string, unknown> = {}) => ({
  status: 200,
  body: { kind: "review", play_seconds: 600, required_seconds: 300, own_game: false, can_review: true, max_length: 1000, has_review: false, review: null, ...extra },
});

interface Setup {
  review: Review;
  page: FakePage;
  events: { name: string; value: unknown }[];
  signIns: unknown[];
  setToken(token: string | null): void;
}

function setup(options: { token?: string | null; origin?: string; language?: string; signInFails?: string } = {}): Setup {
  const page = fakePage({ origin: options.origin ?? "https://game.test", language: options.language });
  const events: Setup["events"] = [];
  const signIns: unknown[] = [];
  let token: string | null = options.token === undefined ? "tgb_pa_one" : options.token;
  const review = new Review({
    http: new Http(SITE, "tgb_pk_key"),
    gameId: "g_1",
    page,
    lang: () => page.language,
    token: () => token,
    ensureFresh: async () => {},
    signIn: async (signInOptions) => {
      signIns.push(signInOptions);
      if (options.signInFails) throw new TgbError(options.signInFails, "no");
      token = "tgb_pa_new";
      return player;
    },
    fire: (name: keyof ReviewEvents, ...args: unknown[]) => void events.push({ name, value: args[0] }),
  });
  return { review, page, events, signIns, setToken: (value) => void (token = value) };
}

/** The widget says how it ended, like a page of the TGB origin. */
const widgetSays = (page: FakePage, result: string, origin = SITE) => page.message({ tgb: "review-widget", result }, origin);

test("status reads the review state by the player token, without the game key", async () => {
  const { review, events } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async (calls) => {
    const status = await review.status();
    assert.equal(calls[0].headers.authorization, "Bearer tgb_pa_one");
    assert.deepEqual(status, {
      signedIn: true,
      kind: "review",
      canReview: true,
      reason: null,
      playSeconds: 600,
      requiredSeconds: 300,
      ownGame: false,
      hasReview: false,
      sentCount: 0,
      availableAt: null,
    });
    assert.deepEqual(events, [{ name: "review:status", value: status }]);
  });
});

test("status says why a review is not possible", async () => {
  const { review } = setup();
  const cases: [Record<string, unknown>, string][] = [
    [{ play_seconds: 120, can_review: false }, "not_enough_play_time"],
    [{ own_game: true, can_review: false }, "own_game"],
    [{ has_review: true }, "already_reviewed"],
    [{ can_review: false }, "not_allowed"],
  ];
  for (const [extra, reason] of cases) {
    await withServer({ [`GET ${STATUS}`]: reviewAnswer(extra) }, async () => {
      const status = await review.status();
      assert.equal(status.canReview, false);
      assert.equal(status.reason, reason);
    });
  }
});

test("without a signed-in player there is no request and the reason is not_signed_in", async () => {
  const { review } = setup({ token: null });
  await withServer({}, async (calls) => {
    const status = await review.status();
    assert.equal(status.signedIn, false);
    assert.equal(status.reason, "not_signed_in");
    assert.equal(calls.length, 0);
  });
});

test("a token the server no longer knows counts as not signed in", async () => {
  const { review } = setup();
  await withServer({ [`GET ${STATUS}`]: { status: 401, body: { error: "unknown_player" } } }, async () => {
    assert.equal((await review.status()).reason, "not_signed_in");
  });
});

test("a game in beta gives feedback status", async () => {
  const { review } = setup();
  const routes = {
    [`GET ${STATUS}`]: { status: 409, body: { error: "game_in_beta" } },
    [`GET ${FEEDBACK}`]: { body: { beta: true, play_seconds: 640, required_seconds: 300, own_game: false, available_at: null, can_send: true, max_length: 1000, sent_count: 2, items: [] } },
  };
  await withServer(routes, async (calls) => {
    const status = await review.status();
    assert.equal(status.kind, "feedback");
    assert.equal(status.canReview, true);
    assert.equal(status.sentCount, 2);
    assert.equal(calls[1].headers.authorization, "Bearer tgb_pa_one");
  });
});

test("feedback reasons: too soon, not in beta, not enough time", async () => {
  const { review } = setup();
  const base = { beta: true, play_seconds: 640, required_seconds: 300, own_game: false, available_at: null, can_send: true, sent_count: 1, items: [] };
  const soon = Math.floor(Date.now() / 1000) + 3600;
  const cases: [Record<string, unknown>, string][] = [
    [{ available_at: soon, can_send: false }, "too_soon"],
    [{ beta: false, can_send: false }, "not_in_beta"],
    [{ play_seconds: 30, can_send: false }, "not_enough_play_time"],
    [{ own_game: true, can_send: false }, "own_game"],
  ];
  for (const [extra, reason] of cases) {
    const routes = { [`GET ${STATUS}`]: { status: 409, body: { error: "game_in_beta" } }, [`GET ${FEEDBACK}`]: { body: { ...base, ...extra } } };
    await withServer(routes, async () => assert.equal((await review.status()).reason, reason));
  }
});

test("suggest with 2 minutes played opens nothing and gives the reason", async () => {
  const { review, page, events } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer({ play_seconds: 120, can_review: false }) }, async () => {
    const outcome = await review.suggest();
    assert.equal(outcome.shown, false);
    assert.equal(outcome.shown === false && outcome.reason, "not_enough_play_time");
    assert.equal(page.widgets.length, 0);
    assert.equal(events.some((event) => event.name === "review:sent"), false);
  });
});

test("suggest does not ask again if the person already reviewed", async () => {
  const { review, page } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer({ has_review: true }) }, async () => {
    const outcome = await review.suggest();
    assert.equal(outcome.shown === false && outcome.reason, "already_reviewed");
    assert.equal(page.widgets.length, 0);
  });
});

test("suggest does not sign in by itself", async () => {
  const { review, page, signIns } = setup({ token: null });
  await withServer({}, async () => {
    const outcome = await review.suggest();
    assert.equal(outcome.shown === false && outcome.reason, "not_signed_in");
    assert.equal(signIns.length, 0);
    assert.equal(page.widgets.length, 0);
  });
});

test("suggest opens the widget with the game, the origin and the language; the outcome is rated", async () => {
  const { review, page, events } = setup({ language: "ru-RU" });
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const pending = review.suggest();
    await later(10);
    assert.equal(page.widgets.length, 1);
    const url = new URL(page.widgets[0].url);
    assert.equal(url.origin + url.pathname, `${SITE}/ru/widget/review/`);
    assert.equal(url.searchParams.get("game"), "g_1");
    assert.equal(url.searchParams.get("origin"), "https://game.test");
    assert.equal(page.widgets[0].overlay, false);
    widgetSays(page, "rated");
    const outcome = await pending;
    assert.deepEqual(outcome, { shown: true, result: "rated", kind: "review" });
    assert.ok(page.widgets[0].closed, "the SDK closes the widget");
    assert.deepEqual(events.filter((event) => event.name === "review:sent").map((event) => event.value), [{ result: "rated", kind: "review" }]);
  });
});

test("a game on the TGB origin gets an overlay", async () => {
  const { review, page } = setup({ origin: SITE });
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const pending = review.open();
    await later(10);
    assert.equal(page.widgets[0].overlay, true);
    widgetSays(page, "closed");
    await pending;
  });
});

test("messages from other origins or about other things are ignored", async () => {
  const { review, page } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const pending = review.open();
    await later(10);
    widgetSays(page, "rated", "https://game.test");
    page.message({ tgb: "something-else", result: "rated" }, SITE);
    page.message("rated", SITE);
    page.message(null, SITE);
    await later(10);
    assert.equal(page.widgets[0].closed, false);
    widgetSays(page, "closed");
    assert.equal((await pending).shown, true);
  });
});

test("after the person closed the widget, suggest does not ask again, open still works", async () => {
  const { review, page } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const first = review.suggest();
    await later(10);
    widgetSays(page, "closed");
    assert.deepEqual(await first, { shown: true, result: "closed", kind: "review" });

    const second = await review.suggest();
    assert.equal(second.shown === false && second.reason, "declined");
    assert.equal(page.widgets.length, 1);

    const third = review.open();
    await later(10);
    assert.equal(page.widgets.length, 2);
    widgetSays(page, "rated");
    assert.equal((await third).shown, true);
  });
});

test("a closed window without a message counts as closed", async () => {
  const { review, page } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const pending = review.open();
    await later(10);
    page.widgets[0].closed = true;
    assert.deepEqual(await pending, { shown: true, result: "closed", kind: "review" });
  });
});

test("a blocked window gives popup_blocked", async () => {
  const { review, page } = setup();
  page.blockWidget = true;
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const outcome = await review.open();
    assert.equal(outcome.shown === false && outcome.reason, "popup_blocked");
  });
});

test("the widget is not opened twice", async () => {
  const { review, page } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const first = review.open();
    await later(10);
    const second = await review.open();
    assert.equal(second.shown === false && second.reason, "already_open");
    assert.equal(page.widgets.length, 1);
    widgetSays(page, "rated");
    await first;
  });
});

test("open signs in first, then opens the widget; suggest with signIn does the same", async () => {
  for (const method of ["open", "suggest"] as const) {
    const { review, page, signIns } = setup({ token: null });
    await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async (calls) => {
      const pending = method === "open" ? review.open() : review.suggest({ signIn: { lang: "ru" } });
      await later(10);
      assert.equal(signIns.length, 1);
      assert.equal((signIns[0] as { reason: string }).reason, "review");
      assert.equal(calls[0].headers.authorization, "Bearer tgb_pa_new");
      assert.equal(page.widgets.length, 1);
      widgetSays(page, "rated");
      assert.equal((await pending).shown, true);
    });
  }
});

test("a cancelled sign-in gives sign_in_cancelled and no widget", async () => {
  const { review, page } = setup({ token: null, signInFails: "sign_in_cancelled" });
  await withServer({}, async () => {
    const outcome = await review.open();
    assert.equal(outcome.shown === false && outcome.reason, "sign_in_cancelled");
    assert.equal(page.widgets.length, 0);
  });
});

test("after signing in the claimed play time decides for suggest", async () => {
  const { review, page } = setup({ token: null });
  await withServer({ [`GET ${STATUS}`]: reviewAnswer({ play_seconds: 100, can_review: false }) }, async () => {
    const outcome = await review.suggest({ signIn: true });
    assert.equal(outcome.shown === false && outcome.reason, "not_enough_play_time");
    assert.equal(page.widgets.length, 0);
  });
});

test("suggest never throws: a server error is unavailable", async () => {
  const { review } = setup();
  await withServer({ [`GET ${STATUS}`]: { status: 500, body: { error: "oops" } } }, async () => {
    const outcome = await review.suggest();
    assert.equal(outcome.shown === false && outcome.reason, "unavailable");
    await assert.rejects(review.status(), { status: 500 });
  });
});

test("there is no browser: no_browser", async () => {
  const review = new Review({
    http: new Http(SITE, "k"),
    gameId: "g_1",
    page: null,
    lang: () => "en",
    token: () => "tgb_pa_one",
    ensureFresh: async () => {},
    signIn: async () => player,
    fire: () => {},
  });
  const outcome = await review.suggest();
  assert.equal(outcome.shown === false && outcome.reason, "no_browser");
});

test("the outcome carries no rating and no text, only the result", async () => {
  const { review, page } = setup();
  await withServer({ [`GET ${STATUS}`]: reviewAnswer() }, async () => {
    const pending = review.open();
    await later(10);
    page.message({ tgb: "review-widget", result: "rated", rating: 5, text: "great" }, SITE);
    const outcome = await pending;
    assert.deepEqual(Object.keys(outcome).sort(), ["kind", "result", "shown"]);
  });
});

test("tgb.review exists on the client and reports its status through tgb.on", async () => {
  const { TGB } = await import("../src/tgb.ts");
  const { memory } = await import("./signin-support.ts");
  const routes = { "GET /v1/games/me": { body: { game: { id: "g_1", name: "Test", features: {} } } } };
  await withServer(routes, async () => {
    const tgb = await TGB.connect({ key: "tgb_pk_key", url: SITE, storage: memory(), autoName: false });
    const seen: unknown[] = [];
    tgb.on("review:status", (status) => void seen.push(status));
    const status = await tgb.review.status();
    assert.equal(status.reason, "not_signed_in");
    assert.deepEqual(seen, [status]);
    // In Node there is no browser page: nothing to open.
    const outcome = await tgb.review.suggest();
    assert.equal(outcome.shown === false && outcome.reason, "no_browser");
  });
});
