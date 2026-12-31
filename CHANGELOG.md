# Changelog

## Unreleased

- Signing in with a TGB account (OAuth 2.0 code + PKCE, no secret in the game). `await tgb.player.signIn()` opens the TGB sign-in window (the same tab if the browser blocks popups) and resolves with `{ id, name, avatar }`; `tgb.player.signOut()` forgets the sign-in on this device; `tgb.player.signedIn`, `.id`, `.name`, `.avatar` and `tgb.player.on("change", (player | null) => ...)` tell who plays. The sign-in is kept in the game's storage and renewed by the SDK (an access token for an hour, a refresh token for 90 days from the last use), so rooms, leaderboards, presence and the WebSocket keep working while the person plays. The person's play time and reviews go to their account. The game's site must be in the game's `allowed_origins`. `tgb.player(name)` still works and, for a signed-in person, returns the signed-in player. Without signing in nothing changes. Needs a server with ADR 011 sign-in.
- **Removed:** `tgb.createLinkCode()` and the `LinkCode` type. The platform no longer links by code: the person signs in with `tgb.player.signIn()` instead.

## 0.6.0 (2026-12-30)

- `tgb.createRoom({ emptyTimeoutSeconds })` and `tgb.createScreenRoom({ emptyTimeoutSeconds })`: how long a room with nobody connected lives before the server deletes it. 60 to 1800 seconds, 900 (15 minutes) by default; it was a fixed 30 minutes. Each room has its own, so one game can keep a quick match for a minute and a long campaign for half an hour. `room.settings.empty_timeout_seconds` shows it. Needs a server that knows the field; an older server ignores it and keeps its own time.

## 0.5.0 (2026-12-26)

- Players can be linked to a TGB account: `await tgb.createLinkCode()` gives `{ code, expiresIn, url }`, a one-time code (10 minutes, works once) that the person enters on the TGB site, or the `url` of that page with the code filled in. From then on the player's play time counts for the account, which reviews in the catalog need.

## 0.4.0 (2026-12-25)

- A lost connection is noticed sooner: the SDK pings every 5 seconds and reconnects if the server has not answered for 10 seconds (was 15 and 30). When the browser reports that the network is gone (`offline`), the room shows `reconnecting` at once; when it is back (`online`), the SDK connects at once instead of waiting for the next attempt.
- `room.end()` sends its request with `keepalive`, so a game can close its room from `pagehide` when the page is closed.

## 0.3.0 (2026-12-25)

- Presence: the SDK sends a signal (`POST /v1/presence`) every 30 seconds while the player is in the game, so the platform counts the players' time, also for games without rooms. It starts with `tgb.player(name)` and works without rooms. A hidden browser tab sends nothing, a Node process is not kept alive by it. `TGB.connect({ presence: false })` turns it off.
- Public rooms: `tgb.createRoom({ visibility: "public", name })`, `room.update({ visibility, name, inProgress })`, `room.visibility`, `room.name`, `room.inProgress` and the `info` event. `tgb.rooms.explorePublic()` follows the live list of the game's open rooms (`rooms`, `added`, `updated`, `removed` events, reconnects by itself); `tgb.rooms.listPublic()` gives it once. `tgb.game.publicRooms` shows the game's settings. Room names are checked by the server (`room_name_not_allowed`). Needs a server with `features.public_rooms` and the `rooms:list` scope.
- `TGB.connect({ onTraffic })`: watch the exchange on two levels. The network: every HTTP request and WebSocket message (time, direction, method, path, status, duration, data). The game and the SDK: every method the game calls on `tgb`, `room`, storage and leaderboards (`kind: "call"`, with arguments and what an async call returned) and every event the SDK gives the game (`kind: "event"`). The game key and the tokens are always hidden. Without `onTraffic` nothing changes and nothing extra is built. An error in the callback does not affect the game.
- Studio support: a game whose owner turned on `features.studio` can be opened in the TGB studio (`/studio/`). Inside the studio's frame (`?tgb_studio=<seat>`) the SDK sends its traffic to the studio page and keeps each seat's player in its own storage. Games without the permission send nothing.

## 0.2.0 (2026-12-25)

- Shared screen: a TV or a laptop runs the room without being a player. `tgb.createScreenRoom()`, `tgb.resumeScreenRoom()`, `room.screen`, `room.isScreen` and the `screen` event. The host role never moves from the screen to a phone.
- `room.end()`: the host or the screen closes the room for everyone.
- `room.joinLink()` and `roomCodeFromLink()`: join by a link with the room code, for QR codes.
- `setState`, `updateState`, `transferHost` and `kick` without a connection now emit an `error` event with the code `not_connected`. Before, they were silently ignored.
- A message over the server's limit is not sent and emits `message_too_large`. Before, the server closed the connection.
- A dead connection is noticed: if the server does not answer a ping for 30 seconds (5 seconds after returning to the tab), the SDK reconnects.
- After a reconnect, messages sent from event handlers no longer get ahead of the messages that were waiting.
- New `closed` reasons: `room_ended` and `screen_timed_out`.

## 0.1.1 (2026-12-25)

- No code changes. The first version published from GitHub Actions, with npm provenance.

## 0.1.0 (2026-12-25)

First version on npm, in its own repository. Before that the SDK was developed inside the TGB platform.

- Players, rooms, shared state, messages, host changes, automatic reconnects.
- Game storage and leaderboards.
- `createMergePatch` and `applyMergePatch` (JSON Merge Patch, RFC 7396).
