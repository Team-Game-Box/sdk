# TGB SDK

SDK for [TGB (Team Game Box)](https://tgb.kovalev.app), a platform for party and team games. It gives a game rooms with join codes, players, shared state, messages, storage and leaderboards, without a backend of its own. It keeps the connection open, reconnects, and tells you when the host changes.

TypeScript types are included, and there are no dependencies. Works in browsers and in Node 22+.

**[Documentation](https://tgb.kovalev.app/docs/sdk/)** · [Changelog](CHANGELOG.md) · [Game template](https://github.com/Team-Game-Box/template)

## Install

```sh
pnpm add @team-game-box/sdk
```

Without a build step, load it from TGB:

```html
<script type="module">
  import { TGB } from "https://tgb.kovalev.app/sdk/tgb.js";
</script>
```

You also need a game with a public key. The [template](https://github.com/Team-Game-Box/template) is the fastest way: an example game, a dev server, and game registration in one command. Or create a game in the [dashboard](https://tgb.kovalev.app/dashboard/).

## Quick start

```js
import { TGB } from "@team-game-box/sdk";

const tgb = await TGB.connect({ key: "tgb_pk_..." }); // the game's public key

await tgb.player("Ann");               // anonymous player, remembered in this browser
const room = await tgb.createRoom({ state: { round: 1, scores: {} } }); // or await tgb.joinRoom("KQZT")
console.log(room.code);                // the code players type to join

// 1. Draw what is already in the room.
render(room.state);
showPlayers(room.players);

// 2. Then subscribe to changes.
room.on("state", (state) => render(state));
room.on("players", (players) => showPlayers(players));
room.on("message", (data, from) => {
  if (room.isHost && data.guess) checkGuess(from, data.guess);
});

room.sendToHost({ guess: "cat" });
```

Draw first, then subscribe: the first `state` and `players` events fire before your code gets the room.

### Players and signing in with a TGB account (optional)

A person plays at once: `TGB.connect` makes an anonymous player with an issued name ("Brave Fox 4821"). Signing in with a TGB account gives the game the player's name and avatar, and puts their play time and reviews on their account; the time and the name from before signing in are not lost. The game's site must be in its `allowed_origins` first (`pnpm origins` in the template).

```ts
tgb.player.name;                                       // "Brave Fox 4821" until the game or the person changes it
await tgb.player.rename("Ann");                        // an anonymous player's name, or an account's on the TGB origin
button.onclick = () => tgb.player.signIn({ reason: "review" }); // on the page for games on TGB, else the TGB window
tgb.on("player:change", (player) => showName(player?.name, player?.signedIn));
tgb.player.signOut();                                  // forget it on this device
```

You choose when to ask and how: `signIn({ mode: "inline" | "window" | "redirect" | "auto", methods, name, lang, reason, keep })`. On the TGB origin, `mode: "inline"` draws nothing itself: listen to `tgb.on("signin:open", ...)`, show your panel and call `tgb.auth.passkey.login()` / `.register()`. Without a listener, `auto` uses the TGB window. `redirect` goes through the same tab; give `keep` what the page must get back and read it with `tgb.player.takeReturn()`. `tgb.player(name)` still works for games that ask the name themselves (`connect({ autoName: false })`).

### The built-in interface (optional)

In a browser the SDK draws three small widgets (Shadow DOM, ru/en, light and dark): the sign-in panel for games on the TGB origin, the rating invitation card, and a profile badge in the corner. Each one is switched off on its own, and each one only calls the public methods, so a game can draw the same things itself.

```ts
await TGB.connect({
  key, lang: "ru",
  ui: { theme: "auto", style: "auto",             // style: "sheet" | "dialog" | "auto"
        signIn: "builtin", review: "builtin", profile: "none",   // "none" = draw it yourself
        strings: { ru: { reviewRate: "Оценить игру" } },
        container: document.querySelector("#tgb") }, // draw inside an element, not over the game
});
tgb.ui.profile.mount(document.querySelector("#me")); // the badge in your own layout
// CSS variables on the tgb-ui element: --tgb-accent, --tgb-radius, --tgb-font, --tgb-bg, --tgb-fg ...
```

`ui: false` turns the whole kit off. Try it without a server of your own: `pnpm build && node demo/server.mjs` (a fake TGB and a demo game; `demo/check*.mjs` drive it in headless Chrome).

### Asking for a rating (optional)

The game decides when to ask: there are no timers and no automatic requests. The rating and the text are written **only by the TGB widget** (a page of the TGB origin, in a window; an overlay on the TGB origin), so a game cannot rate itself: the game sees the outcome (`rated` or `closed`) and never the rating or the text. A game in beta gets feedback instead of a review, the same methods.

```ts
const status = await tgb.review.status();  // { canReview, reason, playSeconds, requiredSeconds, hasReview, kind: "review" | "feedback", ... }
const outcome = await tgb.review.suggest(); // on the results screen: opens the widget if it makes sense, else { shown: false, reason }
rateButton.onclick = () => tgb.review.open(); // the game's own "Rate" button: signs in first if needed
tgb.on("review:sent", ({ result }) => thank(result === "rated"));
```

For a person who has not signed in but has played enough, `suggest()` draws a card on the page ("How do you like the game?"); a tap signs in and opens the widget. `ui: { review: "none" }` turns the card off. Otherwise `suggest()` opens nothing (and never throws) if the person cannot rate yet (`not_enough_play_time`), already did (`already_reviewed`), closed the widget earlier in this session (`declined`), or is not signed in (`not_signed_in`: pass `{ signIn: true }` to sign in first). Draw your own card or button from `status()`; the form is always TGB's. Call `open()` from a tap: a browser may block a window that a timer or a promise opens.

What the SDK guarantees, how to come back after a reload, shared screens, security, and every method, event and error: [tgb.kovalev.app/docs/sdk](https://tgb.kovalev.app/docs/sdk/).

## Development

```sh
pnpm install
pnpm build   # src/ -> dist/
pnpm test
```

The tests here need no server. Tests against a real TGB server run in the platform's own CI.

To release: update `version` and `CHANGELOG.md`, commit, then push a tag such as `v0.1.0`. CI publishes it to npm.

## License

[MIT](LICENSE)
