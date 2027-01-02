// `tgb.review` for a person who has not signed in yet: the status comes from the anonymous player's
// seconds, and suggest() draws an invitation card that leads to the sign-in and then to TGB's widget.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Http, TgbError } from "../src/http.ts";
import { Review } from "../src/review.ts";
import type { PlayerProfile } from "../src/signin.ts";
import { fakePage, withServer, type FakePage } from "./signin-support.ts";
import { later } from "./fake-windows.ts";

const SITE = "https://tgb.test";
const STATUS = `/v1/catalog/games/g_1/review`;
const player: PlayerProfile = { id: "p_1", name: "Fox", avatar: null };
const answer = (extra: Record<string, unknown> = {}) => ({ status: 200, body: { kind: "review", play_seconds: 600, required_seconds: 300, own_game: false, can_review: true, has_review: false, review: null, ...extra } });

type Card = { kind: unknown; stage: string; container: unknown; tap(yes: boolean): void; closed: boolean };

function setup(options: { invite?: boolean; signInFails?: string; blockAfterSignIn?: boolean } = {}) {
  const page = fakePage();
  const cards: Card[] = [];
  const signIns: unknown[] = [];
  let token: string | null = null;
  const review = new Review({
    http: new Http(SITE, "tgb_pk_key"),
    gameId: "g_1",
    page,
    lang: () => "en",
    token: () => token,
    anonymousToken: () => "tgb_pa_anon",
    ensureFresh: async () => {},
    signIn: async (signInOptions) => {
      signIns.push(signInOptions);
      if (options.signInFails) throw new TgbError(options.signInFails, "no");
      token = "tgb_pa_new";
      if (options.blockAfterSignIn) page.blockWidget = true;
      return player;
    },
    invite:
      options.invite === false
        ? null
        : (card) => {
            let resolve!: (value: boolean) => void;
            const answerPromise = new Promise<boolean>((r) => (resolve = r));
            const entry: Card = { kind: card.kind, stage: card.stage, container: card.container, closed: false, tap: (yes) => resolve(yes) };
            cards.push(entry);
            return { answer: answerPromise, close: () => void (entry.closed = true) };
          },
    fire: () => {},
  });
  return { review, page, cards, signIns };
}

const widgetSays = (page: FakePage, result: string) => page.message({ tgb: "review-widget", result }, SITE);

test("the status of an anonymous player is read with the game key and their token", async () => {
  const { review } = setup();
  await withServer({ [`GET ${STATUS}`]: answer() }, async (calls) => {
    const status = await review.status();
    assert.equal(calls[0].headers.authorization, "Bearer tgb_pk_key");
    assert.equal(calls[0].headers["x-player-token"], "tgb_pa_anon");
    assert.equal(status.signedIn, false);
    assert.equal(status.canReview, true);
    assert.equal(status.kind, "review");
    assert.equal(status.playSeconds, 600);
  });
});

test("an anonymous player in a game in beta gets the feedback status", async () => {
  const { review } = setup();
  await withServer(
    {
      [`GET ${STATUS}`]: { status: 409, body: { error: "game_in_beta" } },
      [`GET /v1/catalog/games/g_1/feedback`]: { status: 200, body: { beta: true, play_seconds: 700, required_seconds: 300, own_game: false, available_at: null, can_send: true } },
    },
    async (calls) => {
      const status = await review.status();
      assert.equal(status.kind, "feedback");
      assert.equal(status.signedIn, false);
      assert.equal(calls[1].headers["x-player-token"], "tgb_pa_anon");
    },
  );
});

test("suggest draws the card for an anonymous player who played enough, and opens nothing yet", async () => {
  const { review, cards, page } = setup();
  await withServer({ [`GET ${STATUS}`]: answer() }, async () => {
    const pending = review.suggest();
    await later(10);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].stage, "invite");
    assert.equal(page.widgets.length, 0, "no window without a tap");
    cards[0].tap(false);
    await pending;
  });
});

test("a tap signs in and opens TGB's widget; the game hears rated", async () => {
  const { review, cards, page, signIns } = setup();
  await withServer({ [`GET ${STATUS}`]: answer() }, async () => {
    const pending = review.suggest();
    await later(10);
    cards[0].tap(true);
    await later(20);
    assert.deepEqual(signIns, [{ reason: "review" }]);
    assert.equal(page.widgets.length, 1);
    assert.equal(cards.length, 1, "no second card when the window opened");
    widgetSays(page, "rated");
    assert.deepEqual(await pending, { shown: true, result: "rated", kind: "review" });
  });
});

test("not now is remembered: the next suggest draws nothing", async () => {
  const { review, cards } = setup();
  await withServer({ [`GET ${STATUS}`]: answer() }, async () => {
    const first = review.suggest();
    await later(10);
    cards[0].tap(false);
    const outcome = await first;
    assert.equal(outcome.shown === false && outcome.reason, "declined");
    const second = await review.suggest();
    assert.equal(second.shown === false && second.reason, "declined");
    assert.equal(cards.length, 1);
  });
});

test("a blocked window after the sign-in asks for one more tap", async () => {
  const { review, cards, page } = setup({ blockAfterSignIn: true });
  await withServer({ [`GET ${STATUS}`]: answer() }, async () => {
    const pending = review.suggest();
    await later(10);
    cards[0].tap(true);
    await later(20);
    assert.equal(cards.length, 2);
    assert.equal(cards[1].stage, "rate");
    page.blockWidget = false;
    cards[1].tap(true);
    await later(10);
    assert.equal(page.widgets.length, 1);
    widgetSays(page, "closed");
    assert.deepEqual(await pending, { shown: true, result: "closed", kind: "review" });
  });
});

test("a cancelled sign-in ends with sign_in_cancelled", async () => {
  const { review, cards, page } = setup({ signInFails: "sign_in_cancelled" });
  await withServer({ [`GET ${STATUS}`]: answer() }, async () => {
    const pending = review.suggest();
    await later(10);
    cards[0].tap(true);
    const outcome = await pending;
    assert.equal(outcome.shown === false && outcome.reason, "sign_in_cancelled");
    assert.equal(page.widgets.length, 0);
  });
});

test("too little play time: no card, the reason says so", async () => {
  const { review, cards } = setup();
  await withServer({ [`GET ${STATUS}`]: answer({ play_seconds: 100, can_review: false }) }, async () => {
    const outcome = await review.suggest();
    assert.equal(outcome.shown === false && outcome.reason, "not_enough_play_time");
    assert.equal(cards.length, 0);
  });
});

test("without the built-in card the game gets not_signed_in and a status that says it may draw its own", async () => {
  const { review } = setup({ invite: false });
  await withServer({ [`GET ${STATUS}`]: answer() }, async () => {
    const outcome = await review.suggest();
    assert.equal(outcome.shown, false);
    if (!outcome.shown) {
      assert.equal(outcome.reason, "not_signed_in");
      assert.equal(outcome.status?.canReview, true);
    }
  });
});

test("the card goes into the container the game gave", async () => {
  const { review, cards } = setup();
  const container = { tag: "box" } as unknown as HTMLElement;
  await withServer({ [`GET ${STATUS}`]: answer() }, async () => {
    const pending = review.suggest({ container });
    await later(10);
    assert.equal(cards[0].container, container);
    cards[0].tap(false);
    await pending;
  });
});
