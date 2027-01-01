// A small typed event emitter: room.on("state", (state) => ...).

type Handler<Args extends unknown[]> = (...args: Args) => void;

export class Emitter<Events extends Record<string, unknown[]>> {
  private handlers: { [E in keyof Events]?: Set<Handler<Events[E]>> } = {};

  /** Subscribe. Returns a function that unsubscribes. */
  on<E extends keyof Events>(event: E, handler: Handler<Events[E]>): () => void {
    const set = (this.handlers[event] ??= new Set());
    set.add(handler);
    return () => set.delete(handler);
  }

  /** Whether anyone listens to the event. */
  protected hasListeners<E extends keyof Events>(event: E): boolean {
    return (this.handlers[event]?.size ?? 0) > 0;
  }

  protected emit<E extends keyof Events>(event: E, ...args: Events[E]): void {
    for (const handler of this.handlers[event] ?? []) {
      try {
        handler(...args);
      } catch (error) {
        // An error in the game's handler must not break the SDK.
        console.error(`TGB: error in a "${String(event)}" event handler`, error);
      }
    }
  }
}
