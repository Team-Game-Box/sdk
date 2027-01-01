// Helpers for the sign-in tests: a page, a channel between tabs, storage and a fake server.

import type { Channel, Page } from "../src/signin.ts";
import type { KeyValueStorage } from "../src/tgb.ts";

export function memory(): KeyValueStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

/** Channels with the same name hear each other, like tabs of one site. */
export function bus() {
  const listeners: ((message: unknown) => void)[] = [];
  return (): Channel => {
    let mine: ((message: unknown) => void) | null = null;
    return {
      post: (message) => listeners.filter((l) => l !== mine).forEach((l) => queueMicrotask(() => l(message))),
      listen: (handler) => listeners.push((mine = handler)),
      close: () => void listeners.splice(listeners.indexOf(mine!) >>> 0, mine ? 1 : 0),
    };
  };
}

export interface FakePage extends Page {
  opened: string[];
  navigated: string[];
  replaced: string[];
  closed: number;
  popup: { closed: boolean } | null;
  /** The widget windows opened, with whether as an overlay. */
  widgets: { url: string; overlay: boolean; closed: boolean; close(): void }[];
  /** Let the next `openWidget` fail (the browser blocked it). */
  blockWidget: boolean;
  /** Send a message to whoever listens, as another window would. */
  message(data: unknown, origin: string): void;
}

export function fakePage(options: { origin?: string; search?: string; channel?: ReturnType<typeof bus>; allowPopup?: boolean; language?: string } = {}): FakePage {
  const channel = options.channel ?? bus();
  const listeners = new Set<(data: unknown, origin: string) => void>();
  const page: FakePage = {
    location: { origin: options.origin ?? "https://game.test", pathname: "/play/", search: options.search ?? "", hash: "" },
    language: options.language ?? "en-US",
    opened: [],
    navigated: [],
    replaced: [],
    closed: 0,
    popup: options.allowPopup === false ? null : { closed: false },
    openPopup(url) {
      page.opened.push(url);
      return page.popup;
    },
    navigate: (url) => void page.navigated.push(url),
    replaceUrl: (url) => void page.replaced.push(url),
    closeWindow: () => void page.closed++,
    channel: () => channel(),
    widgets: [],
    blockWidget: false,
    openWidget(url, overlay) {
      if (page.blockWidget) return null;
      const widget = { url, overlay, closed: false, close: () => void (widget.closed = true) };
      page.widgets.push(widget);
      return widget;
    },
    onMessage(handler) {
      listeners.add(handler);
      return () => void listeners.delete(handler);
    },
    message: (data, origin) => listeners.forEach((listener) => listener(data, origin)),
  };
  return page;
}

export interface Call {
  method: string;
  path: string;
  body: any;
  headers: Record<string, string>;
  credentials: RequestCredentials | undefined;
}

/**
 * Replace fetch for a test. `routes` maps "METHOD /path" to an answer (a function for a different answer every time);
 * every request is recorded. A route that is not there answers 404 `no_route`.
 */
export async function withServer<T>(
  routes: Record<string, { status?: number; body?: unknown } | ((call: Call) => { status?: number; body?: unknown })>,
  run: (calls: Call[]) => Promise<T>,
): Promise<T> {
  const real = globalThis.fetch;
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
    const parsed = new URL(String(url));
    const call: Call = {
      method: init.method ?? "GET",
      path: parsed.pathname,
      body: init.body ? JSON.parse(init.body as string) : undefined,
      headers: (init.headers ?? {}) as Record<string, string>,
      credentials: init.credentials,
    };
    calls.push(call);
    const route = routes[`${call.method} ${call.path}`];
    const answer = typeof route === "function" ? route(call) : (route ?? { status: 404, body: { error: "no_route" } });
    return new Response(answer.status === 204 ? null : JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = real;
  }
}

export const tokenAnswer = (extra: Record<string, unknown> = {}, name = "Brave Fox 4821") => ({
  access_token: "tgb_pa_one",
  token_type: "player",
  expires_in: 3600,
  refresh_token: "tgb_pr_one",
  player: { id: "p_acc", name, avatar_url: "https://avatars.test/fox.svg", signed_in: true },
  ...extra,
});
