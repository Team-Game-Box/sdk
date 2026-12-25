// The TGB studio (https://tgb.kovalev.app/studio/): a page that shows a game in
// phone frames with a live log of its traffic beside it.
//
// The studio opens the game with `?tgb_studio=<seat number>`. The SDK does the
// rest, so the game needs no code of its own:
//
//   - only if the game's owner allowed it (`features.studio` in the answer of
//     `GET /v1/games/me`). Until the answer, events wait; if it is "no", they
//     are thrown away and the game works as usual;
//   - only inside a frame, and only to the page of our own TGB server (the
//     exact `targetOrigin`): any other page that frames the game gets nothing;
//   - every seat has its own storage, so four phones are four different
//     players and the visitor's usual game is untouched.

import { Bridge } from "./bridge.ts";
import type { KeyValueStorage } from "./tgb.ts";
import type { TrafficEvent, TrafficObserver } from "./traffic.ts";

/**
 * The contract between a game frame and the studio page (a `Bridge`, see bridge.ts).
 * The studio exposes `traffic(event)`; the frame exposes nothing. The studio knows
 * the seat from the frame the message came from, so the frame does not say it.
 */
export const STUDIO_CONTRACT = { expects: ["traffic"] } as const;

const MAX_WAITING_EVENTS = 200;

/** The seat from the address (`?tgb_studio=2`), only if the page is in a frame. `null` otherwise. */
export function studioSeat(): number | null {
  try {
    if (typeof window === "undefined" || window.parent === window) return null;
    const value = new URLSearchParams(window.location.search).get("tgb_studio");
    return value !== null && /^[1-9]\d?$/.test(value) ? Number(value) : null;
  } catch {
    return null;
  }
}

export class Studio {
  readonly seat: number;
  private readonly serverOrigin: string;
  private waiting: TrafficEvent[] | null = [];
  private bridge: Bridge | null = null;

  constructor(seat: number, serverUrl: string) {
    this.seat = seat;
    this.serverOrigin = new URL(serverUrl).origin;
  }

  /** The server answered: may the studio see the traffic? */
  decide(allowed: boolean): void {
    const waiting = this.waiting ?? [];
    this.waiting = null;
    // Not allowed: no bridge, so the frame does not even say hello.
    if (!allowed) return;
    this.bridge = new Bridge({ role: "frame", peerOrigin: this.serverOrigin, contract: { expects: [...STUDIO_CONTRACT.expects] } });
    waiting.forEach((event) => this.send(event));
  }

  readonly observe: TrafficObserver = (event) => {
    if (this.waiting) {
      if (this.waiting.length < MAX_WAITING_EVENTS) this.waiting.push(event);
    } else if (this.bridge) {
      this.send(event);
    }
  };

  /** Storage with a prefix for this seat. */
  storage(inner: KeyValueStorage): KeyValueStorage {
    const key = (name: string) => `studio${this.seat}:${name}`;
    return {
      getItem: (name) => inner.getItem(key(name)),
      setItem: (name, value) => inner.setItem(key(name), value),
      removeItem: (name) => inner.removeItem(key(name)),
    };
  }

  private send(event: TrafficEvent): void {
    this.bridge?.notify("traffic", event);
  }
}
