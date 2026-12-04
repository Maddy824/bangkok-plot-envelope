// One-entry identity cache for the static deck layers. Sun frames need only new shadow geometry.
export function cacheByKeys<T>(build: () => T): (keys: readonly unknown[]) => T {
  let last: readonly unknown[] | undefined;
  let value: T;
  return keys => {
    if (!last || last.length !== keys.length || keys.some((key, i) => key !== last![i])) {
      value = build();
      last = [...keys];
    }
    return value;
  };
}
