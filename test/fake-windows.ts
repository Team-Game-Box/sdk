// Fake windows that talk like browser windows do: messages are copied (so data
// that cannot be cloned fails), arrive later, only at the right origin, and carry
// the sender's origin and window as `origin` and `source`.

import type { BridgeMessageEvent, BridgePeer, BridgeWindow } from "../src/bridge.ts";

export class FakeWindow implements BridgeWindow {
  readonly listeners = new Set<(event: BridgeMessageEvent) => void>();
  parent?: BridgePeer;
  readonly origin: string;
  constructor(origin: string) {
    this.origin = origin;
  }

  addEventListener(_type: "message", listener: (event: BridgeMessageEvent) => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "message", listener: (event: BridgeMessageEvent) => void): void {
    this.listeners.delete(listener);
  }
}

function deliver(target: FakeWindow, from: { origin: string; source: unknown }, message: unknown, targetOrigin: string): void {
  const data = structuredClone(message);
  if (targetOrigin !== "*" && targetOrigin !== target.origin) return;
  setTimeout(() => {
    for (const listener of [...target.listeners]) listener({ data, origin: from.origin, source: from.source });
  }, 0);
}

/**
 * Put `frame` into `parent`. Returns what the parent sees as the frame's window
 * (`toFrame`); the frame's own `window.parent` is `frame.parent`.
 */
export function embed(parent: FakeWindow, frame: FakeWindow): { toFrame: BridgePeer } {
  const toFrame: BridgePeer = { postMessage: (message, origin) => deliver(frame, { origin: parent.origin, source: toParent }, message, origin) };
  const toParent: BridgePeer = { postMessage: (message, origin) => deliver(parent, { origin: frame.origin, source: toFrame }, message, origin) };
  frame.parent = toParent;
  return { toFrame };
}

export const later = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
