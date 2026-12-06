/**
 * A cache that every copy of a module shares. Next.js bundles each API route with its own copy of the modules it imports, so a plain module-level `new Map()`
 * is filled again by every route, and the start-up warm-up (a third copy) fills none of the ones a customer's turn uses. Keeping the map on globalThis makes
 * one cache per process.
 */
export function sharedMap<K, V>(name: string): Map<K, V> {
  const holder = globalThis as unknown as Record<string, Map<K, V> | undefined>;
  const key = `__aiva_${name}`;
  return (holder[key] ??= new Map<K, V>());
}
