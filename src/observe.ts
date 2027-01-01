// The game's side of the exchange: calls of SDK methods and what the SDK
// tells the game. Used only when someone watches (`onTraffic` or the studio):
// then the objects given to the game are wrapped in a Proxy, otherwise the
// game gets the plain objects.
//
// The proxy only reports: it calls the real method on the real object, so the
// SDK's own inner calls are not reported, and it changes nothing.

import { Room } from "./room.ts";
import { ExplorePublic, Rooms } from "./public-rooms.ts";
import { Collection, GameStorage } from "./storage.ts";
import { Leaderboard, Leaderboards } from "./leaderboards.ts";
import { Review } from "./review.ts";
import { Traffic, safeValue } from "./traffic.ts";

/** Methods that are not "actions": subscribing and what a Promise or JSON asks of an object. */
const NOT_REPORTED = new Set(["on", "off", "once", "then", "toJSON"]);

const proxies = new WeakMap<object, object>();

/** The objects the SDK gives to the game, with the name used in the log. */
function labelOf(value: unknown): string | null {
  if (value instanceof Room) return "room";
  if (value instanceof Rooms) return "rooms";
  if (value instanceof ExplorePublic) return "explore";
  if (value instanceof GameStorage) return "storage";
  if (value instanceof Collection) return "collection";
  if (value instanceof Leaderboards) return "leaderboards";
  if (value instanceof Leaderboard) return "board";
  if (value instanceof Review) return "review";
  return null;
}

/** The same object, but every method call goes to `traffic`. The same proxy every time. */
export function observe<T extends object>(target: T, label: string, traffic: Traffic): T {
  const known = proxies.get(target);
  if (known) return known as T;

  const proxy = new Proxy(target, {
    get(object, name) {
      const value = Reflect.get(object, name, object); // getters run on the real object
      if (typeof name === "symbol") return value;
      if (typeof value === "function") {
        if (NOT_REPORTED.has(name)) return value.bind(object);
        const call = reported(object, value, `${label}.${name}`, traffic);
        // `tgb.player` is a function with properties (`signIn`, `name`, ...): keep them.
        return Object.keys(value).length > 0 ? withProperties(call, value) : call;
      }
      const inner = labelOf(value);
      return inner && value !== null && typeof value === "object" ? observe(value, `${label}.${name}`, traffic) : value;
    },
  });
  proxies.set(target, proxy);
  return proxy;
}

function reported(object: object, method: Function, path: string, traffic: Traffic) {
  const name = path.split(".").pop();
  return (...args: unknown[]) => {
    const startedAt = Date.now();
    traffic.emit({ kind: "call", direction: "out", method: "CALL", path, name, request: safeValue(args) });
    const answer = (response: unknown) =>
      traffic.emit({ kind: "call", direction: "in", method: "CALL", path, name, durationMs: Date.now() - startedAt, response: safeValue(response) });

    let result: unknown;
    try {
      result = method.apply(object, args);
    } catch (error) {
      answer(error);
      throw error;
    }
    if (result instanceof Promise) {
      return result.then(
        (value) => {
          answer(value);
          return wrap(value, traffic);
        },
        (error) => {
          answer(error);
          throw error;
        },
      );
    }
    return wrap(result, traffic);
  };
}

/** A room or a collection that a method returned is watched too. */
function wrap(value: unknown, traffic: Traffic): unknown {
  const label = labelOf(value);
  return label && value !== null && typeof value === "object" ? observe(value, label, traffic) : value;
}

/** A reported call that still has the properties of the function it stands for. */
function withProperties(call: Function, original: Function): Function {
  return new Proxy(call, { get: (_, name) => Reflect.get(original, name, original) });
}
