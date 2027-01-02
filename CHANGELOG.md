# Changelog

## 0.7.0 (2027-01-02)

- Anonymous players and signing in with a TGB account (OAuth 2.0 code + PKCE for other sites, on-page sign-in for games on the TGB origin; ADR 011 and 012 of the platform).
  - **An anonymous player at start.** `TGB.connect` makes a player with an issued name ("Brave Fox 4821", "Смелый Енот 4821" by `lang`) and remembers it, so a person plays at once and the play time counts. `tgb.player(name)` still works: the issued name is replaced by the game's own. `connect({ autoName: false })` turns this off for a game that asks the name itself; `connect({ lang })` sets the language of names and sign-in. `tgb.player.anonymous`, `.id`, `.name`.
  - **`tgb.player.signIn({ mode, methods, name, lang, reason, keep })`** resolves with `{ id, name, avatar }`; rejects with `sign_in_cancelled` or `access_denied`. The anonymous player's token goes along, so the server moves the player and its play time to the account (the first sign-in keeps the same player id). `mode`: `"inline"` (on the page, games on the TGB origin; nothing is drawn by the core: it says `signin:open`, and the game's or the UI kit's panel calls `tgb.auth`), `"window"` (the TGB window), `"redirect"` (this tab), `"auto"` (default: inline on the TGB origin when somebody listens to `signin:open`, otherwise the window; a blocked window becomes the same tab). `name` and `lang` reach the TGB window. `methods` is `["passkey"]` today; `"email"` has its place in the types and is not available yet.
  - **`tgb.auth`** for the on-page sign-in and for a panel of the game's own: `passkey.login()`, `passkey.register({ name })`, `passkey.supported`, `session()` (the TGB account already signed in on this page), `continue()`, `cancel()`, and `email.start() / verify()` (reject with `email_not_available` until the mail service is connected).
  - **Events:** `tgb.on("player:change" | "signin:open" | "signin:close", fn)`.
  - **Same-tab sign-in keeps the page:** `signIn({ keep })` gives the game's own data (the lobby, for example) back through `tgb.player.takeReturn()` after the page has loaded again; the address with its query (`?room=...`) is restored.
  - `tgb.player.rename(name)`: an anonymous player's name changes on the server (needs `PATCH /v1/players/me`, otherwise `not_supported`); an account is renamed on the TGB origin.
  - `tgb.player.signOut()` forgets the sign-in on this device and the person gets a new anonymous player.
  - `tgb.player.on("change")` stays. The game's site must be in the game's `allowed_origins` for the window and the same-tab way.
- **Asking for a rating: `tgb.review`.** `status()` (may the person rate: `canReview`, `reason`, `playSeconds`, `requiredSeconds`, `hasReview`, `kind`; read by the signed-in player's token, no rating or text in it), `suggest()` (opens the TGB widget only if it makes sense; otherwise `{ shown: false, reason }`; never throws, does not sign in unless `{ signIn: true }`) and `open()` (the game's own button; signs in first). Events `tgb.on("review:status" | "review:sent")`. **The game cannot send a rating or a text:** only the TGB widget (a window, or an overlay on the TGB origin) writes, the game hears `rated` or `closed`. No timers, no automatic requests; after the person closes the widget `suggest()` does not ask again in this session (`declined`). A game in beta gets `kind: "feedback"` with the same methods.
- **UI kit: the on-page sign-in panel.** In a browser the SDK draws the panel for `mode: "inline"` itself (a Shadow DOM, so the game's CSS does not touch it): a dialog, or a sheet from the bottom on a phone, with the player's name, one button for fingerprint / Face ID ("Continue as ..." if the TGB site session exists), a "create an account" step after a dismissed system dialog, and a place for email (address, code, send again; it shows only when `tgb.auth.email.available`). Focus stays inside, Esc closes, screen readers get a labelled modal dialog and a live region. `connect({ ui })`: `false` turns the kit off, `signIn: "none"` turns this widget off (draw your own on `signin:open`), `theme` (`auto`/`light`/`dark`), `lang`, `strings` (any label, flat or per language), `container`, `style` (`sheet`/`dialog`/`auto`), `css`; CSS variables `--tgb-accent`, `--tgb-radius`, `--tgb-font`, `--tgb-bg`, `--tgb-fg`, ... on the `tgb-ui` element. `tgb.ui.configure()` / `.destroy()`. The panel uses only `tgb.auth`, so everything it does is possible without it.
- **Rating for a person who has not signed in.** `tgb.review.status()` now reads the status of the anonymous player too (game key plus `X-Player-Token`, read-only): `signedIn: false`, the seconds played, and `canReview: true` meaning "may write after signing in". `suggest()` for such a person draws the built-in card "How do you like the game?" on the page (no window; `suggest({ container })` puts it into an element of the game): a tap signs in and opens TGB's widget; if the browser blocks the window after a slow sign-in, a second card asks for one more tap. "Not now" is remembered for the session (`declined`). The card only invites: the rating form is always TGB's. `ui: { review: "none" }` switches the card off: `suggest()` then answers `{ shown: false, reason: "not_signed_in", status }` and the game draws its own card from `status()`. Labels: `reviewTitle`, `reviewLead`, `reviewRate`, `reviewLater`, ... in `ui.strings`.
- **UI kit: the profile badge.** A quiet pill in the top right corner with the player's name ("Brave Fox 4821", a check mark for an account). A tap opens a menu: the name with "Change" (renames an anonymous player; an account on the TGB origin), for a guest "Save name and progress" (`signIn({ reason: "save" })`) and "Already have an account? Sign in", for an account "Sign out". Keyboard: the focus goes into the menu, Esc closes it and returns to the badge. `ui: { profile: "none" }` removes it (use `tgb.player` and `tgb.on("player:change")` for your own); `tgb.ui.profile.mount(element)` / `.unmount()` put it into your layout. Labels: `profile*`, `name*` in `ui.strings`. The leads mention the code from an email only when email sign-in works (`signInLeadEmail`, `signInLeadSaveEmail`, `profileSaveLeadEmail`, `passkeyUnsupportedEmail` are used then); a guest is "Guest on this device".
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
