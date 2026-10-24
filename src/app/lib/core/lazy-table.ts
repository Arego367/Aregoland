/**
 * A table the core owns, exported by a web module as a plain value (N2,
 * 3642bg). Modules load before the core is up (boot starts it before the
 * app's code, card 0.134), so the table cannot be read at load time: the
 * export is a stand-in that fills itself from the core the first time anyone
 * touches it, and from then on is that very array, object or set.
 *
 * Every trap fills the target first and then answers from it, so the proxy
 * keeps all of JavaScript's invariants (`Array.isArray`, spreading,
 * `JSON.stringify`, `instanceof Set`). A set's methods need their own object
 * as `this` (internal slots), so they are handed out bound to it.
 */
export function filledOnTouch<T extends object>(target: T, fill: (target: T) => void): T {
  let filled = false;
  const ready = (): T => {
    if (!filled) {
      fill(target);
      filled = true;
    }
    return target;
  };
  const slots = target instanceof Set || target instanceof Map;
  return new Proxy(target, {
    get: (t, k) => {
      ready();
      const v: unknown = Reflect.get(t, k, t);
      return slots && typeof v === "function" ? v.bind(t) : v;
    },
    has: (t, k) => (ready(), Reflect.has(t, k)),
    ownKeys: (t) => (ready(), Reflect.ownKeys(t)),
    getOwnPropertyDescriptor: (t, k) => (ready(), Reflect.getOwnPropertyDescriptor(t, k)),
    set: (t, k, v) => (ready(), Reflect.set(t, k, v)),
    defineProperty: (t, k, d) => (ready(), Reflect.defineProperty(t, k, d)),
    deleteProperty: (t, k) => (ready(), Reflect.deleteProperty(t, k)),
  });
}
