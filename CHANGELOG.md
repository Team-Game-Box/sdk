# Changelog

## Unreleased

- Shared screen: a TV or a laptop runs the room without being a player. `tgb.createScreenRoom()`, `tgb.resumeScreenRoom()`, `room.screen`, `room.isScreen` and the `screen` event. The host role never moves from the screen to a phone.
- `room.end()`: the host or the screen closes the room for everyone.
- `room.joinLink()` and `roomCodeFromLink()`: join by a link with the room code, for QR codes.
- New `closed` reasons: `room_ended` and `screen_timed_out`.

## 0.1.1 (2026-12-25)

- No code changes. The first version published from GitHub Actions, with npm provenance.

## 0.1.0 (2026-12-25)

First version on npm, in its own repository. Before that the SDK was developed inside the TGB platform.

- Players, rooms, shared state, messages, host changes, automatic reconnects.
- Game storage and leaderboards.
- `createMergePatch` and `applyMergePatch` (JSON Merge Patch, RFC 7396).
