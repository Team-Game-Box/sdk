// A two-way channel between a page and a game frame, over `postMessage`.
//
// Internal: the npm package does not export it (the studio page shares this very
// file). It grows from the Bridge of the author's proof of concept
// (kovdmm/poc-postmessage-bridge) and keeps its ideas: a three-step handshake, a
// `connectionId`, a contract (`exposes` / `expects`), an origin check, and calls
// that look like ordinary async functions.
//
// Two roles:
//   - "frame" lives inside the iframe and talks to `window.parent`;
//   - "parent" lives on the page and talks to one iframe (one Bridge per frame).
//
// Handshake (the frame starts, and repeats until the parent answers, so it does
// not matter who was created first):
//   1. frame  -> parent: `hello` (with the frame's random `nonce`)
//   2. parent -> frame:  `welcome` (a new `connectionId` and the parent's methods)
//   3. frame  -> parent: `ready` (the frame's methods); both sides are connected.
// A `hello` with a new nonce means the frame was reloaded: the parent drops the
// old connection (its calls in flight fail) and shakes hands again.
//
// A message counts only if it comes from our peer window (`event.source`, not
// only the origin: several frames share one origin), from the expected origin,
// carries our tag, and (after the handshake) our `connectionId`.

const TAG = "tgb-bridge";

/** Why a call failed. */
export type BridgeErrorCode =
  | "timeout" // no answer in time
  | "connect-timeout" // the frame never answered the handshake
  | "not-in-contract" // the method is not in our `expects`
  | "not-exposed" // the other side does not expose it
  | "remote" // the method threw on the other side
  | "not-cloneable" // the data cannot go through `postMessage`
  | "reset" // the frame was reloaded during the call
  | "destroyed";

export class BridgeError extends Error {
  readonly code: BridgeErrorCode;
  constructor(code: BridgeErrorCode, message: string) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
  }
}

/** The window we send to. A real `Window` fits. */
export interface BridgePeer {
  postMessage(message: unknown, targetOrigin: string): void;
}

/** What we need from an incoming `message` event. */
export interface BridgeMessageEvent {
  data: unknown;
  origin: string;
  source: unknown;
}

/** Our own window. A real `Window` fits. */
export interface BridgeWindow {
  addEventListener(type: "message", listener: (event: BridgeMessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: BridgeMessageEvent) => void): void;
  /** Only the frame role needs it. */
  parent?: BridgePeer;
}

type Method = (...args: any[]) => unknown;

export interface BridgeContract {
  /** Methods we offer to the other side. */
  exposes?: Record<string, Method>;
  /** Methods we may call or notify on the other side. */
  expects?: string[];
}

export interface BridgeOptions {
  role: "frame" | "parent";
  /** The origin of the other side. Messages from any other origin are ignored. */
  peerOrigin: string;
  /** Parent only: the frame's window right now (it may change: a frame can be replaced). */
  peer?: () => BridgePeer | null;
  contract?: BridgeContract;
  /** How long a call waits for the connection and the answer. Default 5000. */
  callTimeoutMs?: number;
  /** Frame only: how long to keep saying hello. Default 30000. */
  connectTimeoutMs?: number;
  /** Frame only: the first pause between hellos. Default 100. */
  retryMs?: number;
  /** Our window. Default: the global `window`. */
  window?: BridgeWindow;
  /** Debug log. Off by default. */
  log?: (message: string, ...details: unknown[]) => void;
}

const MAX_QUEUED_EVENTS = 500;
const MAX_RETRY_MS = 1000;

type Record_ = Record<string, unknown>;
const isRecord = (value: unknown): value is Record_ => typeof value === "object" && value !== null;
const isString = (value: unknown): value is string => typeof value === "string";
const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isString) : []);
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Random id from the crypto generator. */
function uid(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
  settled: boolean;
}

function deferred(): Deferred {
  const result = { settled: false } as Deferred;
  result.promise = new Promise<void>((resolve, reject) => {
    result.resolve = () => {
      result.settled = true;
      resolve();
    };
    result.reject = (error) => {
      result.settled = true;
      reject(error);
    };
  });
  // Nobody may be waiting yet: a rejection must not become an "unhandled" one.
  result.promise.catch(() => {});
  return result;
}

interface Pending {
  method: string;
  timer: ReturnType<typeof setTimeout>;
  /** Already sent to the other side (so a reload of the frame loses it). */
  sent: boolean;
  resolve: (value: any) => void;
  reject: (error: Error) => void;
}

export class Bridge {
  private readonly role: "frame" | "parent";
  private readonly peerOrigin: string;
  private readonly getPeer: () => BridgePeer | null;
  private readonly win: BridgeWindow;
  private readonly exposes: Record<string, Method>;
  private readonly expects: Set<string>;
  private readonly callTimeoutMs: number;
  private readonly log: (message: string, ...details: unknown[]) => void;

  private ownReady = deferred();
  private connectionId: string | null = null;
  private peerExposes = new Set<string>();
  private connected = false;
  private destroyed = false;
  /** The nonce of the frame we shake hands with (frame: our own). */
  private nonce: string | null = null;
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<string, Pending>();
  private queue: { method: string; args: unknown[] }[] = [];

  constructor(options: BridgeOptions) {
    this.role = options.role;
    this.peerOrigin = options.peerOrigin;
    this.win = options.window ?? (globalThis as unknown as { window: BridgeWindow }).window;
    this.exposes = options.contract?.exposes ?? {};
    this.expects = new Set(options.contract?.expects ?? []);
    this.callTimeoutMs = options.callTimeoutMs ?? 5000;
    this.log = options.log ?? (() => {});

    if (options.role === "frame") {
      const parent = this.win.parent;
      if (!parent || (parent as unknown) === this.win) throw new Error("A frame bridge must run inside a frame.");
      this.getPeer = () => parent;
    } else {
      if (!options.peer) throw new Error("A parent bridge needs `peer`, the frame window.");
      this.getPeer = options.peer;
    }

    this.win.addEventListener("message", this.onMessage);
    if (options.role === "frame") {
      this.nonce = uid();
      this.sayHello(Date.now() + (options.connectTimeoutMs ?? 30_000), options.retryMs ?? 100);
    }
  }

  /** Resolves when the handshake is done. A frame rejects it if the parent never answers. */
  ready(): Promise<void> {
    return this.ownReady.promise;
  }

  /** Call a method of the other side and wait for its result. Fails with `BridgeError`. */
  call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
    if (this.destroyed) return Promise.reject(new BridgeError("destroyed", "The bridge is destroyed."));
    if (!this.expects.has(method)) return Promise.reject(new BridgeError("not-in-contract", `Method "${method}" is not in the contract.`));
    return new Promise<T>((resolve, reject) => {
      const id = uid();
      const fail = (error: BridgeError) => {
        const entry = this.pending.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(id);
        reject(error);
      };
      const timer = setTimeout(() => fail(new BridgeError("timeout", `No answer to "${method}" in ${this.callTimeoutMs} ms.`)), this.callTimeoutMs);
      this.pending.set(id, { method, timer, sent: false, resolve, reject });
      this.ownReady.promise.then(
        () => {
          const entry = this.pending.get(id);
          if (!entry) return; // already failed
          if (!this.peerExposes.has(method)) return fail(new BridgeError("not-exposed", `The other side does not expose "${method}".`));
          try {
            this.send({ type: "call", id, method, args });
            entry.sent = true;
          } catch (error) {
            fail(new BridgeError("not-cloneable", errorText(error)));
          }
        },
        (error: Error) => fail(error instanceof BridgeError ? error : new BridgeError("connect-timeout", errorText(error))),
      );
    });
  }

  /**
   * Send a one-way event: no answer, no timer. Events wait for the connection and
   * go in the order they were sent. An event that cannot be sent is dropped.
   */
  notify(method: string, ...args: unknown[]): void {
    if (this.destroyed) return;
    if (!this.expects.has(method)) throw new BridgeError("not-in-contract", `Method "${method}" is not in the contract.`);
    if (this.connected) return this.sendEvent(method, args);
    if (this.queue.length >= MAX_QUEUED_EVENTS) {
      this.log("event queue is full, dropping", method);
      return;
    }
    this.queue.push({ method, args });
  }

  /** Stop listening, fail waiting calls. The bridge cannot be used afterwards. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.win.removeEventListener("message", this.onMessage);
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.connected = false;
    this.queue = [];
    this.failAll("destroyed", "The bridge is destroyed.");
    if (!this.ownReady.settled) this.ownReady.reject(new BridgeError("destroyed", "The bridge is destroyed."));
  }

  // ---- handshake ----

  /** Frame: say hello until the parent answers or the time is over. */
  private sayHello(until: number, pause: number): void {
    if (this.destroyed || this.connected) return;
    if (Date.now() >= until) {
      this.queue = [];
      this.ownReady.reject(new BridgeError("connect-timeout", "The parent did not answer the handshake."));
      return;
    }
    try {
      this.getPeer()?.postMessage({ source: TAG, type: "hello", nonce: this.nonce }, this.peerOrigin);
    } catch (error) {
      this.log("hello failed", error);
    }
    this.helloTimer = setTimeout(() => this.sayHello(until, Math.min(pause * 1.5, MAX_RETRY_MS)), pause);
  }

  private ownMethods(): string[] {
    return Object.keys(this.exposes).filter((name) => typeof this.exposes[name] === "function");
  }

  /** Parent: a frame says hello. */
  private onHello(message: Record_): void {
    const nonce = message.nonce;
    if (this.role !== "parent" || !isString(nonce)) return;
    if (nonce !== this.nonce) {
      // A new frame (or a reloaded one): forget the old connection.
      if (this.connected) {
        this.connected = false;
        this.peerExposes = new Set();
        if (this.ownReady.settled) this.ownReady = deferred();
      }
      this.failAll("reset", "The frame was reloaded.", true);
      this.nonce = nonce;
      this.connectionId = uid();
    }
    // Same nonce: the frame repeated its hello, so repeat the same answer.
    this.post({ source: TAG, type: "welcome", nonce, connectionId: this.connectionId, exposes: this.ownMethods() });
  }

  /** Frame: the parent answered. */
  private onWelcome(message: Record_): void {
    if (this.role !== "frame" || this.connected || message.nonce !== this.nonce || !isString(message.connectionId)) return;
    this.connectionId = message.connectionId;
    this.peerExposes = new Set(stringList(message.exposes));
    this.post({ source: TAG, type: "ready", connectionId: this.connectionId, exposes: this.ownMethods() });
    this.becomeConnected();
  }

  /** Parent: the frame confirmed. */
  private onReady(message: Record_): void {
    if (this.role !== "parent" || this.connected || message.connectionId !== this.connectionId) return;
    this.peerExposes = new Set(stringList(message.exposes));
    this.becomeConnected();
  }

  private becomeConnected(): void {
    this.connected = true;
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.ownReady.resolve();
    const queued = this.queue;
    this.queue = [];
    for (const { method, args } of queued) this.sendEvent(method, args);
    this.log("connected", this.connectionId);
  }

  // ---- messages ----

  private onMessage = (event: BridgeMessageEvent): void => {
    if (this.destroyed || event.origin !== this.peerOrigin) return;
    const peer = this.getPeer();
    if (!peer || event.source !== peer) return;
    const message = event.data;
    if (!isRecord(message) || message.source !== TAG || !isString(message.type)) return;

    switch (message.type) {
      case "hello":
        return this.onHello(message);
      case "welcome":
        return this.onWelcome(message);
      case "ready":
        return this.onReady(message);
    }
    if (!this.connected || message.connectionId !== this.connectionId) return;
    switch (message.type) {
      case "call":
        return void this.onCall(message);
      case "event":
        return this.onEvent(message);
      case "result":
        return this.onResult(message);
    }
  };

  /** A method we expose, looked up among our own properties only (not `constructor` and the like). */
  private own(method: unknown): Method | null {
    if (!isString(method) || !Object.hasOwn(this.exposes, method)) return null;
    const fn = this.exposes[method];
    return typeof fn === "function" ? fn : null;
  }

  private async onCall(message: Record_): Promise<void> {
    const id = message.id;
    if (!isString(id)) return;
    const fn = this.own(message.method);
    if (!fn) return this.reply(id, false, `Method "${String(message.method)}" is not exposed.`);
    try {
      this.reply(id, true, await fn(...(Array.isArray(message.args) ? message.args : [])));
    } catch (error) {
      this.reply(id, false, errorText(error));
    }
  }

  private onEvent(message: Record_): void {
    const fn = this.own(message.method);
    if (!fn) return this.log("event for an unknown method", message.method);
    try {
      // Not awaited: events must not wait for one another. The order of starts is kept.
      const result = fn(...(Array.isArray(message.args) ? message.args : []));
      if (result instanceof Promise) result.catch((error) => this.log("event handler failed", error));
    } catch (error) {
      this.log("event handler failed", error);
    }
  }

  private onResult(message: Record_): void {
    const id = message.id;
    const entry = isString(id) ? this.pending.get(id) : undefined;
    if (!isString(id) || !entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    if (message.ok === true) entry.resolve(message.value);
    else entry.reject(new BridgeError("remote", isString(message.error) ? message.error : "The call failed."));
  }

  private reply(id: string, ok: boolean, payload: unknown): void {
    try {
      this.send(ok ? { type: "result", id, ok, value: payload } : { type: "result", id, ok, error: payload });
    } catch (error) {
      // The result cannot be cloned: the caller must not wait for it until the timeout.
      this.log("result not sent", error);
      try {
        this.send({ type: "result", id, ok: false, error: `The result cannot be sent: ${errorText(error)}` });
      } catch (second) {
        this.log("error not sent", second);
      }
    }
  }

  private sendEvent(method: string, args: unknown[]): void {
    if (!this.peerExposes.has(method)) return this.log("the other side does not expose", method);
    try {
      this.send({ type: "event", method, args });
    } catch (error) {
      this.log("event not sent", method, error);
    }
  }

  /** Send within the connection. Throws if the data cannot be cloned. */
  private send(message: Record_): void {
    this.post({ ...message, source: TAG, connectionId: this.connectionId });
  }

  private post(message: Record_): void {
    const peer = this.getPeer();
    if (!peer) throw new BridgeError("reset", "The frame is gone.");
    peer.postMessage(message, this.peerOrigin);
  }

  /** Fail calls in flight. With `onlySent`, calls that still wait for the connection stay. */
  private failAll(code: BridgeErrorCode, text: string, onlySent = false): void {
    for (const [id, entry] of this.pending) {
      if (onlySent && !entry.sent) continue;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new BridgeError(code, text));
    }
  }
}
