# TGB SDK

SDK for [TGB (Team Game Box)](https://tgb.kovalev.app), a platform for party and team games. It gives a game rooms with join codes, players, shared state, messages, storage and leaderboards, without a backend of its own.

The SDK hides the details: where the state lives, how the connection works, reconnecting after a tab was in the background, and host changes. TypeScript types are included, and there are no dependencies. Works in browsers and in Node 22+.

## Install

The package is not on npm yet. For now, load the SDK from TGB:

```html
<script type="module">
  import { TGB } from "https://tgb.kovalev.app/sdk/tgb.js";
</script>
```

After the first release it will also be `pnpm add @team-game-box/sdk`, and the import will be `"@team-game-box/sdk"`, as in the examples below.

The fastest way to start a game is the [template](https://github.com/Team-Game-Box/team-game-box-template): an example game, a dev server, and game registration in one command.

## Quick start

```js
import { TGB } from "@team-game-box/sdk";

const tgb = await TGB.connect({ key: "tgb_pk_..." }); // the game's public key

await tgb.player("Ann");               // anonymous player, remembered in this browser
const room = await tgb.createRoom();   // or await tgb.joinRoom("KQZT")
console.log(room.code);                // the code players type to join

room.on("state", (state) => render(state));
room.on("players", (players) => showPlayers(players));
room.on("message", (data, from) => {
  if (room.isHost && data.guess) checkGuess(from, data.guess);
});

if (room.isHost) room.setState({ round: 1, scores: {} });
room.sendToHost({ guess: "cat" });
```

## Player

| | |
|---|---|
| `await tgb.player(name)` | The player from this browser if there is one, otherwise a new one |
| `await tgb.newPlayer(name)` | Always a new player |
| `tgb.currentPlayer` | `{ id, name }` or `null` |

## Rooms

| | |
|---|---|
| `await tgb.createRoom({ maxPlayers, hostTimeoutSeconds, state })` | Create a room; I am the host. All fields are optional |
| `await tgb.joinRoom(code)` | Join a room |
| `tgb.lastRoomCode()` | Where the player was last time, to come back after a reload |

### Room data

`room.code`, `room.me`, `room.state`, `room.players` (`[{ id, name, online }]`), `room.host`, `room.isHost`, `room.connection` (`"connecting" | "online" | "reconnecting" | "closed"`).

### Actions

| | Who |
|---|---|
| `room.setState(state)` | Host |
| `room.updateState(patch)` — change a part: `{ round: 2 }`, `null` deletes a field | Host |
| `room.send(data, to)` — `to`: `"all"` (default), `"host"`, a player id or a list of ids | Everyone |
| `room.sendToHost(data)` | Everyone |
| `room.transferHost(playerId)` | Host |
| `room.kick(playerId)` | Host |
| `room.leave()` — leave for good | Everyone |
| `room.close()` — disconnect without leaving | Everyone |

### Events

| Event | Arguments |
|---|---|
| `state` | The whole state (the SDK applies changes itself) |
| `players` | The player list |
| `host` | New host id, reason |
| `message` | Data, sender |
| `connection` | Connection status |
| `closed` | Why: `left`, `kicked`, `replaced_by_new_connection`, `closed` |
| `error` | `TgbError` with `code` and `message` |

`room.on(...)` returns a function that unsubscribes.

## Game storage

Documents in the collections from `features.storage`. Each game sees only its own.

```ts
const words = tgb.storage.collection<{ word: string; level: string; score: number }>("words");
await words.put("w1", { word: "cat", level: "easy", score: 5 });
const word = await words.get("w1");            // { id, data, updatedAt } or null
const easy = await words.find({
  where: { level: "easy", score: { $gt: 10 } }, // equality, $gt, $lt; dots for nested fields
  sort: [{ field: "score", order: "desc" }],
  limit: 20,
});
await words.delete("w1");                       // true if the document existed
```

## Leaderboards

Boards and their order are declared in `features.leaderboards`: `[{ "id": "main", "order": "desc" }]` (`asc` means lower is better, e.g. time). Only a player can submit (call `tgb.player(name)` first).

```ts
const board = tgb.leaderboards.board("main");
const { best, improved } = await board.submit(120); // the player's best result is kept
const top = await board.top({ limit: 10 });          // [{ rank, playerId, playerName, score, achievedAt }]
const mine = await board.me();                       // my result and rank, or null
const other = await board.player(playerId);
```

Equal results share a rank. Simultaneous results never lose the best one.

## Designing a game

- **The host runs the rules.** Others send actions to the host (`sendToHost`) and receive the state. If the host disappears, someone else becomes the host and the state is on the server, so the new host continues from the same point.
- **Put everything a new host needs into the state.** Whatever lives only in the host's memory is lost with the host.
- **`null` in a change means "delete the field".** The host writes `{ deadline: null }`, and other players simply have no `deadline` field. Read the state with defaults: `{ ...initialState(), ...room.state }`.
- **Keep growing lists as objects with keys**, not arrays: `updateState({ moves: { 12: move } })` sends one entry, while an array would be sent whole.
- **No anti-cheat.** TGB is for friends and teams; nothing is hidden from the players' own browsers.

## Errors

Every error is a `TgbError` with a stable `code` (for example `room_full`) and a `message`. Codes are listed in the [API reference](https://tgb.kovalev.app/docs/api/).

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
