import { test, expect, type Page } from '@playwright/test';

/**
 * The first screen does not hang on a store that does not answer — and the
 * choice still arrives when the store is only slow (cover sheet 2079, step P).
 *
 * WHAT WENT BEFORE. The repair at 2079a held the start until the catch-up
 * shelf had been read back, because the choice can be lying there. Measured at
 * 2079o on a stage copy with the shelf promise made never to resolve: the
 * await took **8000,2 ms**, the first usable screen came at **10,0 s and
 * 13,1 s** instead of ~1,8 s, and in a third run the dead-man took the splash
 * away at 9,1 s while nothing had rendered at all — a person looking at
 * nothing. Healthy, the same two lines cost 0-0,1 ms; the defect is only in the
 * rare path, and that is the path the people who hit the language defect are
 * on.
 *
 * SO THE START DOES NOT WAIT ANY MORE, and the shelf's answer is applied late
 * instead (`language-late-choice.ts`). The three tests below are the three
 * halves of that decision — it does not wait, the late answer still counts, and
 * nothing is ever blank.
 *
 * WHY THE BOUNDS HERE ARE SEPARATORS, NOT TARGETS. Two numbers stand in this
 * file and neither is a speed anybody tuned. `DEADMAN_MS` is the app's own
 * dead-man (`main-app.tsx`), and the point of the first test is exactly that
 * the start no longer sits in front of it; the measured pair it separates is
 * 1,8 s against 10-13 s, so nothing here rests on a fine margin. The second is
 * a Playwright timeout, which only decides whether a broken run fails on its
 * assertion or hangs the gate.
 */

/** The app's own dead-man before the first screen — not a target, a separator. */
const DEADMAN_MS = 8000;

const SHELF_DB = 'aregoland-local-shelf';
const SHELF_STORE = 'shelf';
const LANGUAGE_KEY = 'aregoland_language';

/**
 * Put the choice on the catch-up shelf and take it out of the raw store — the
 * starting position of the whole cover sheet. Runs BEFORE any override below,
 * so it opens the real database.
 */
async function choiceLiesOnTheShelf(page: Page, code: string): Promise<void> {
  await page.addInitScript(
    ([db, store, key, language]: string[]) => {
      localStorage.removeItem(key);
      const req = indexedDB.open(db, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
      };
      req.onsuccess = () => {
        const tx = req.result.transaction(store, 'readwrite');
        tx.objectStore(store).put(language, key);
      };
    },
    [SHELF_DB, SHELF_STORE, LANGUAGE_KEY, code],
  );
}

/**
 * Hold the shelf database open request, and say whether it is ever let go.
 *
 * Only the SHELF database is intercepted; the vault and the crypto stores keep
 * their real IndexedDB, so this measures one store not answering and not a
 * device without IndexedDB — which is a different state the app already knows.
 *
 * `hold: 'forever'` is the store that never answers. `hold: 'until-released'`
 * is the store that is merely slow: `window.__2079Release()` lets it through.
 * In both cases `window.__2079Opened` says whether the app really asked for it
 * — without that, a green run could be one where nothing was held at all.
 */
async function holdTheShelf(page: Page, hold: 'forever' | 'until-released'): Promise<void> {
  await page.addInitScript(
    ([db, mode]: string[]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__2079Opened = false;
      const realOpen = indexedDB.open.bind(indexedDB);
      indexedDB.open = function (name: string, version?: number) {
        if (name !== db) return realOpen(name, version);
        w.__2079Opened = true;
        const real = realOpen(name, version);
        // A stand-in with the same three handlers `openShelfDb()` sets. It
        // carries the real request's result, so a released open behaves
        // exactly like an unhindered one.
        const fake: Record<string, unknown> = {
          result: null, error: null,
          onsuccess: null, onerror: null, onupgradeneeded: null,
        };
        real.onupgradeneeded = (ev: Event) => {
          fake.result = real.result;
          (fake.onupgradeneeded as ((e: Event) => void) | null)?.(ev);
        };
        real.onsuccess = () => {
          fake.result = real.result;
          const let_through = () => (fake.onsuccess as (() => void) | null)?.();
          if (mode === 'until-released') w.__2079Release = let_through;
          // 'forever': nothing is ever called, so the promise never settles.
        };
        real.onerror = () => {
          fake.error = real.error;
          (fake.onerror as (() => void) | null)?.();
        };
        return fake as unknown as IDBOpenDBRequest;
      } as typeof indexedDB.open;
    },
    [SHELF_DB, hold],
  );
}

/** What the app is really running on — the code, and a word out of the file. */
async function languageState(page: Page) {
  return page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    return { runningOn: mod.default.language, retry: mod.default.t('common.retry') };
  });
}

test('A shelf that never answers does not hold the first screen', async ({ page }) => {
  // The normal returning device: the choice IS in the raw store. Nothing on
  // the shelf is needed — and before 2079p the start waited for it all the
  // same, because it could not know that.
  await page.addInitScript((key: string) => localStorage.setItem(key, 'de'), LANGUAGE_KEY);
  await holdTheShelf(page, 'forever');

  const started = Date.now();
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible', timeout: DEADMAN_MS * 2 });
  const untilFirstScreen = Date.now() - started;

  // The hold really took hold — otherwise this run measures an ordinary start.
  expect(
    await page.evaluate(() => (window as unknown as { __2079Opened?: boolean }).__2079Opened === true),
    'the app never opened the shelf database — this run held nothing',
  ).toBe(true);
  // And it is STILL held: had it slipped through, the wait would have ended
  // for the ordinary reason and the number below would prove nothing.
  expect(
    await page.evaluate(() => typeof (window as unknown as { __2079Release?: unknown }).__2079Release),
    'the shelf was let through — this run is not the case it is named after',
  ).toBe('undefined');

  expect(
    untilFirstScreen,
    `the first screen came after ${untilFirstScreen} ms — the start is sitting in front of the dead-man again`,
  ).toBeLessThan(DEADMAN_MS);

  // And it is the app, in the chosen language: not the chooser, and not the
  // first-start vocabulary.
  await expect(page.getByRole('heading', { name: 'Wähle deine Sprache' })).toHaveCount(0);
  const state = await languageState(page);
  expect(state.runningOn).toBe('de');
  expect(state.retry).toBe('Erneut versuchen');
});

test('A choice that arrives after the first screen is still applied', async ({ page }) => {
  // The case the old wait existed for, and the one it served badly: the choice
  // lies on the shelf and the store is slow. The screen comes first, the
  // choice follows it.
  await choiceLiesOnTheShelf(page, 'de');
  await holdTheShelf(page, 'until-released');

  await page.goto('/');
  await page.waitForSelector('#root *', { state: 'attached', timeout: DEADMAN_MS * 2 });

  // Before the shelf answers, nothing here knows about any choice — the raw
  // store is empty. That is the state the screen was drawn in.
  expect(await page.evaluate((key: string) => localStorage.getItem(key), LANGUAGE_KEY)).toBeNull();

  // Now let the store answer.
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __2079Release?: unknown }).__2079Release))
    .toBe('function');
  await page.evaluate(() => (window as unknown as { __2079Release: () => void }).__2079Release());

  // The language follows the late answer — that is the tap both reporters
  // found by hand (Support #129, #135), done by the app itself.
  await expect.poll(() => languageState(page).then((s) => s.retry)).toBe('Erneut versuchen');
  expect((await languageState(page)).runningOn).toBe('de');

  // And the chooser gave way: the person chose long ago, they are not asked
  // again.
  await expect(page.getByRole('heading', { name: 'Wähle deine Sprache' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Choose your language' })).toHaveCount(0);
  const screen = await page.locator('body').innerText();
  expect(screen).toContain('Willkommen bei Aregoland');
});

test('A start that never finishes says so instead of going blank', async ({ page }) => {
  // 2079o, third run: the dead-man took the splash away at 9,1 s while React
  // had not rendered, and underneath lay the empty `#root`. The boot is held
  // here at the one place the Android shell really waits, exactly as
  // `language-cold-start.spec.ts` does it — and the injection certifies
  // itself, so a moved anchor fails the run instead of passing it.
  const anchor = 'initBootCallInbox();';
  let injected = false;
  await page.route('**/src/main-app.tsx*', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes(anchor)) injected = true;
    await route.fulfill({
      response,
      body: body.replace(anchor, `${anchor} await new Promise(() => {});`),
    });
  });

  await page.goto('/');

  // The reason stands on the start screen, with the way out beside it (P14).
  const alert = page.locator('#boot-alert[role="alert"]');
  await expect(alert).toContainText('Der Start ist nicht fertig geworden', { timeout: DEADMAN_MS * 2 });
  expect(injected, `\`${anchor}\` is gone from main-app.tsx — this run held nothing`).toBe(true);

  await expect(alert).toContainText('Gelöscht wurde nichts');
  await expect(page.locator('#boot-act button')).toHaveText('Erneut versuchen');

  // And nothing is blank: the splash is still there, and it is not empty.
  await expect(page.locator('#boot-splash')).toBeVisible();
  // The spinner went with it — it promised that something is still coming.
  await expect(page.locator('#boot-splash .boot-spinner')).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('root')?.childElementCount ?? -1)).toBe(0);
});
