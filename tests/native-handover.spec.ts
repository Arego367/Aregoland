import { test, expect, type Page } from '@playwright/test';

/**
 * The handover file (N4, cover 3501; `0 App Module.md` 0.132).
 *
 * The old apps write everything that lives only in the WebView's storage into
 * `app-store/handover/`, sealed with the mirror key, so the native app can
 * import it. Checked in a real browser (real IndexedDB, real structured
 * clone) against a stand-in shell (`native-handover.mount.ts`):
 *
 *   1. dump → reopen: every record of the test databases comes back byte-equal
 *      — every value kind IndexedDB holds (binary, Blob/File in parts, Date,
 *      Map, Set, bigint, NaN/-0, undefined, a lone surrogate, extractable keys
 *      as JWK, a non-extractable key as a marker without material), keys of
 *      every kind, schema with indexes; the counts and digests of the index
 *      hold (readHandover checks them); localStorage is in it.
 *   2. a chat medium sealed under the non-extractable at-rest key is in the
 *      handover OPENED (its original bytes).
 *   3. sealed only: every file is a blob of the shell's key, no plaintext
 *      marker in any of them.
 *   4. a change is written again; a deleted database leaves the handover.
 *   5. a key store that refuses writes nothing — never the plaintext.
 *   6. a shell without a key store keeps no handover: the files go.
 *   7. the test run's bounded check (3707): with room every part opened, with
 *      none only the smallest; a missing part file and a broken opened part
 *      refuse.
 *
 * Mutant (tests/mutants/tests/native-handover.spec.ts.patch): a refusing key
 * store falls back to the plaintext — 5 goes red.
 */

async function call<T>(page: Page, fn: string, arg?: unknown): Promise<T> {
  return page.evaluate(async ([name, a]) => {
    const m = await import('/tests/native-handover.mount.ts');
    return (m as unknown as Record<string, (x?: unknown) => Promise<unknown>>)[name as string](a);
  }, [fn, arg] as const) as Promise<T>;
}

type Check = { problems: string[]; databases: string[]; records: number; chatMediaOpened: boolean; localStore: Record<string, string>; parts: number };
type Sealed = { files: number; plaintext: string[]; unopenable: string[] };

test('handover: dump, reopen byte-equal, sealed only, refresh, refusal, no key store', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await call(page, 'setUp');
  await call(page, 'runHandover');

  // 1 + 2
  const first = await call<Check>(page, 'checkHandover');
  expect(first.problems).toEqual([]);
  expect(first.databases).toEqual(expect.arrayContaining(['handover-test-a', 'handover-test-b', 'aregoland-chat-media']));
  expect(first.records).toBeGreaterThanOrEqual(10);
  expect(first.parts).toBeGreaterThanOrEqual(3);
  expect(first.chatMediaOpened).toBe(true);
  expect(first.localStore).toEqual({
    'handover-test-plain': 'HANDOVER-PLAINTEXT-MARKER in localStorage',
    'handover-test-unicode': 'ä€😀\ud800',
  });
  // Nothing of the skipped caches.
  expect(first.databases).not.toContain('aregoland-at-rest-key');

  // 7
  type Bounded = { parts: number; partsOpened: number; records: number } | string;
  const all = await call<Bounded>(page, 'boundedCheck', 1 << 30);
  expect(typeof all).toBe('object');
  expect((all as { parts: number }).parts).toBeGreaterThanOrEqual(3);
  expect((all as { partsOpened: number }).partsOpened).toBe((all as { parts: number }).parts);
  const none = await call<Bounded>(page, 'boundedCheck', 0);
  expect(none).toMatchObject({ partsOpened: 1 });
  await call(page, 'breakPart', 'drop');
  expect(await call<Bounded>(page, 'boundedCheck', 0)).toMatch(/^handover_part_missing /);
  await call(page, 'breakPart', 'restore');
  await call(page, 'breakPart', 'flip');
  expect(await call<Bounded>(page, 'boundedCheck', 0)).toMatch(/^handover_part_digest /);
  await call(page, 'breakPart', 'restore');

  // 3
  const sealed = await call<Sealed>(page, 'sealedOnly');
  expect(sealed.files).toBeGreaterThan(3);
  expect(sealed.plaintext).toEqual([]);
  expect(sealed.unopenable).toEqual([]);

  // 4
  await call(page, 'writeMore');
  await call(page, 'runHandover');
  const second = await call<Check>(page, 'checkHandover');
  expect(second.problems).toEqual([]);
  expect(second.databases).not.toContain('handover-test-b');

  // 5
  const before = await call<string[]>(page, 'fileNames');
  await call(page, 'setMode', 'refuse');
  await page.evaluate(async () => {
    localStorage.setItem('handover-test-plain', 'HANDOVER-PLAINTEXT-MARKER changed');
  });
  await call(page, 'runHandover');
  expect(await call<string[]>(page, 'fileNames')).toEqual(before);
  expect((await call<Sealed>(page, 'sealedOnly')).plaintext).toEqual([]);

  // 6
  await call(page, 'setMode', 'none');
  await call(page, 'runHandover');
  expect(await call<string[]>(page, 'fileNames')).toEqual([]);
});

// 3892ab: on the Galaxy 583 MB of moment videos stayed alive after one came in —
// a batch of 50 held them all while their parts were sealed. Counter-check by
// hand (27.10.2026): batches bounded by count only (`if (keys.length < BATCH)`)
// → this test red at „no batch went on past its bound".
test('3892ab: a store of large values is read in batches bounded by size', async ({ page }) => {
  await page.goto('/');
  const r = await call<{ batches: number[][]; seen: string[]; overBound: number; bound: number }>(page, 'batchBound');
  const want = Array.from({ length: 33 }, (_, i) => `m${String(i).padStart(2, '0')}`);
  expect(r.seen, 'every record once, in key order').toEqual(want);
  expect(r.overBound, 'no batch went on past its bound').toBe(0);
  const bigPerBatch = r.batches.map((b) => b.filter((n) => n > 1_000_000).length);
  expect(Math.max(...bigPerBatch), 'one large value per batch (9 M each, over the 8 M bound, as a video is)').toBe(1);
  expect(r.batches.length, 'the 30 small ones still come in few batches').toBeLessThanOrEqual(6);
});

// 4675: on the kind Galaxy every write of the diagnostics log rewrote the
// whole localStorage dump (1.8 million characters) — ~37 MB through the store
// in 5 min, the page held there. Counter-check by hand (11.11.2026): with
// `writeSegments(lines)` (no segments of the last pass) every segment id of
// the dump changed → this test red at „only the changed segment is new".
test('4675: one changed key writes only its own segment of the dump', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await call(page, 'setUp');
  const r = await call<{ before: string[]; after: string[]; problems: string[]; changedBack: boolean }>(page, 'segmentReuse');
  expect(r.problems).toEqual([]);
  expect(r.changedBack, 'the changed value is in the dump').toBe(true);
  expect(r.before.length, 'the dump lies in several segments').toBeGreaterThanOrEqual(8);
  const fresh = r.after.filter((id) => !r.before.includes(id));
  expect(fresh.length, 'only the changed segment is new').toBe(1);
  expect(r.after.length).toBe(r.before.length);
});
