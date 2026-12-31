import { dropLocal, readLocal, writeLocal, type LocalKey } from '@/app/lib/local-store';

/**
 * Runs `f` with `texts` in these stores of this device and lays its own
 * records back before anything else runs. `f` must not wait: the app would
 * read the made-up records meanwhile.
 */
export function withStores<T>(texts: readonly (readonly [LocalKey, string | null])[], f: () => T): T {
  const lay = (key: LocalKey, text: string | null) => { if (text === null) dropLocal(key); else writeLocal(key, text); };
  const own = texts.map(([key]) => [key, readLocal(key)] as const);
  try {
    texts.forEach(([key, text]) => lay(key, text));
    return f();
  } finally {
    own.forEach(([key, text]) => lay(key, text));
  }
}
