/**
 * A large schema (or a list of them) that is built the first time it is used.
 *
 * Convex loads a function's whole module on every call, and a page loads its
 * own once at the start. Building every artifact's schema there took more than
 * a hundred milliseconds of each write, for calls that check at most one.
 */
export function lazily<T extends object>(build: () => T, like: object = {}): T {
  let built: T | undefined;
  const value = () => (built ??= build());
  return new Proxy(like as T, {
    get(_, key) {
      const found = Reflect.get(value(), key) as unknown;
      return typeof found === "function" ? (found.bind(value()) as unknown) : found;
    },
    set: (_, key, next) => Reflect.set(value(), key, next),
    has: (_, key) => Reflect.has(value(), key),
    ownKeys: () => Reflect.ownKeys(value()),
    getOwnPropertyDescriptor: (_, key) => {
      const found = Reflect.getOwnPropertyDescriptor(value(), key);
      // The stand-in is an empty object: only what it has itself may be fixed.
      return found && { ...found, configurable: !(key in like) || found.configurable };
    },
    getPrototypeOf: () => Reflect.getPrototypeOf(value()),
  });
}
