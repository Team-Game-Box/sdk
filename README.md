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

### Signing in with a TGB account (optional)

A "Sign in with TGB" button gives the game the player's name and avatar, and puts their play time and reviews on their TGB account. The game's site must be in its `allowed_origins` first (`pnpm origins` in the template).

```ts
button.onclick = () => tgb.player.signIn();          // opens the TGB window; remembered afterwards
tgb.player.on("change", (player) => showName(player?.name));
if (tgb.player.signedIn) showName(tgb.player.name);  // also .id and .avatar
tgb.player.signOut();                                // forget it on this device
```

Without signing in everything works as before, with `tgb.player("Ann")`.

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
