/**
 * Where a vector writer lays its temporary Nests (6006).
 *
 * Not `os.tmpdir()`: on the build host every runner's private /tmp sits on
 * the root disk, which stands at ~95 % and fills further while the
 * post-landing builds run. A Nest's sqlite write or file upload that hits a
 * full disk fails inside the byte server's sealed door (an inner 500 the
 * client only sees as „no lease" or „upload failed"), and the reseal round
 * moves nothing. Under the checkout's `node_modules/.cache` the Nests lie on
 * the workspace's own volume, and nothing of them is ever committed.
 */
import { mkdirSync, mkdtempSync, statfsSync } from 'node:fs';
import { join } from 'node:path';

const BASE = join(import.meta.dirname, '../../../node_modules/.cache/native-vectors');

/** A fresh, empty folder for one temporary Nest; the writer removes it itself. */
export function scratchDir(prefix: string): string {
  mkdirSync(BASE, { recursive: true });
  return mkdtempSync(join(BASE, prefix));
}

/** Free space where the scratch folders lie — for a writer's failure trace. */
export function scratchFree(): string {
  try {
    const s = statfsSync(BASE);
    return `${Math.round((s.bavail * s.bsize) / 1048576)} MiB free at ${BASE}`;
  } catch (e) {
    return `free space unknown at ${BASE}: ${(e as Error).message}`;
  }
}

/**
 * `obj` with every method's throw or rejection noted (and passed on) — the
 * byte server swallows its handler's errors into a bare 500, so a trace that
 * wants the cause has to catch them at the Nest's own store and storage.
 */
export function notingThrows<T extends object>(obj: T, label: string, note: (line: string) => void): T {
  return new Proxy(obj, {
    get(target, key, receiver) {
      const v = Reflect.get(target, key, receiver);
      if (typeof v !== 'function') return v;
      return function (this: unknown, ...args: unknown[]) {
        const said = (e: unknown) => note(`${label}.${String(key)} threw: ${(e as Error)?.message ?? String(e)}`);
        try {
          const r = v.apply(this === receiver ? target : this, args);
          if (r && typeof (r as Promise<unknown>).then === 'function') {
            return (r as Promise<unknown>).catch((e: unknown) => { said(e); throw e; });
          }
          return r;
        } catch (e) {
          said(e);
          throw e;
        }
      };
    },
  });
}
