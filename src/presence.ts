// The presence signal: tells the platform that the player is in the game.
//
// `POST /v1/presence` every 30 seconds while the player is in the game, so the
// platform knows the players' time even for games without rooms. The signal is
// best effort: an error never reaches the game.

import { TgbError, type Http } from "./http.ts";

/** How often the signal is sent. The server counts at most 90 seconds between two signals. */
export const PRESENCE_INTERVAL_MS = 30_000;

export class Presence {
  private readonly http: Http;
  private token: (() => string | null) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onVisibility: (() => void) | null = null;

  constructor(http: Http) {
    this.http = http;
  }

  /**
   * Start for this player, or move to another player. Sends the first signal at once.
   * A function gives the token afresh each time: a signed-in player's token is renewed.
   */
  start(playerToken: string | (() => string | null)): void {
    this.stop();
    this.token = typeof playerToken === "function" ? playerToken : () => playerToken;
    this.send();
    this.timer = setInterval(() => this.send(), PRESENCE_INTERVAL_MS);
    // A timer must not keep a Node process alive.
    (this.timer as { unref?: () => void }).unref?.();
    if (typeof document !== "undefined") {
      // A hidden tab is not a player in the game: the time stops until it is shown again.
      this.onVisibility = () => {
        if (document.visibilityState === "visible" && this.timer) this.send();
      };
      document.addEventListener("visibilitychange", this.onVisibility);
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.token = null;
    if (this.onVisibility && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
    }
    this.onVisibility = null;
  }

  private send(): void {
    const source = this.token;
    const token = source?.();
    if (!source || !token) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    this.http.request("/v1/presence", { method: "POST", playerToken: token }).catch((error) => {
      // The server does not know this player (or the game does not take signals): stop asking.
      if (error instanceof TgbError && (error.code === "unknown_player" || error.status === 404) && this.token === source) {
        this.stop();
      }
    });
  }
}
