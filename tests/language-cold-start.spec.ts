import { test, expect, type Page } from '@playwright/test';

/**
 * The chosen language has to ARRIVE on a cold start (cover sheet 2079).
 *
 * THE CASE, measured, not invented. The start bound the language exactly once,
 * in the body of `i18n.ts`, with a raw `localStorage.getItem`. That is the one
 * read which does not see the catch-up shelf: what the full key store refused
 * lies there (`local-store.ts`, 1445t) and only comes back with
 * `restoreShelf()` — that is, AFTER that body. So the start read empty and
 * bound the first-start vocabulary, while `hasChosenLanguage()`, read later at
 * render time, found the choice and let the app through. Two raw reads of the
 * same key, disagreeing with each other. The screen was then half German, half
 * the humanised key name: `common.retry` came out as „Retry" instead of
 * „Erneut versuchen", and that very word stands in both reports (Support #129
 * and #135, two devices). Nothing said so; both people found the cure
 * themselves by picking the same language again, and it survived no restart.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE HOLDS THE BOOT OPEN, AND WHY NOT WITH A SLEEP (2079k).
 *
 * The first version of this test went red when you broke the repair's own
 * check — but on the TRUE pre-fix tree (`590b33ad^`) it went red for the wrong
 * reason: there the first screen is the LANGUAGE CHOOSER, not the reported
 * mixed screen. Pre-fix `hasChosenLanguage()` reads the raw store too, so
 * whether the reported screen appears at all depends on where the shelf
 * restore lands between the two reads. `restoreShelf()` is started in the body
 * of `main-app.tsx` and then races the boot's way to `hasChosenLanguage()`. In
 * a browser that way is instant and the restore lands after BOTH reads — the
 * device looks fresh and the chooser comes. On the Android shell the boot
 * waits in between, at `await drainNativeColdStartCalls(…)`, for the shell to
 * hand over its cold-start buffer; inside that wait the restore lands between
 * the two reads and the reported screen appears. That is the whole difference
 * between the two faces of this defect, and it is why both reports come from
 * Android.
 *
 * MEASURED, BOTH DIRECTIONS, before this was written: in a browser there is
 * nothing on the product side to hold in that gap. `initNativeBridge()` returns
 * on `!isTauri()`, `drainNativeColdStartCalls()` returns on
 * `!hasTauriAndroidShell()`, `i18nReady` resolves out of the built-in
 * vocabulary without any I/O, and the welcome piece is awaited only AFTER
 * `hasChosenLanguage()` has already decided. Holding a static module instead
 * delays the i18n module body and the shelf restore alike, so it closes the
 * window rather than opening it.
 *
 * SO THE WAIT IS INJECTED, at the one place the shell really waits, and it is
 * declared as what it is rather than hidden in a sleep. `main-app.tsx` is
 * served with one added line at that point. AND IT CARRIES NO CLOCK: the
 * injected wait ends on an EVENT — the moment the shelf restore has written
 * the choice back into the raw store, which is the last act of
 * `retryShelf()`. How long that takes is the app's business, not a number in
 * this file. The cap that stands beside it is a dead-man, not a duration: it
 * exists so a broken run fails on its assertions instead of hanging the gate.
 *
 * AND THE INJECTION CERTIFIES ITSELF. If the anchor ever moves, the rewrite
 * silently stops holding and the test would pass while measuring the state the
 * bug cannot live in (`Work/CC Contents.md`). So a run in which the anchor was
 * not found, or the wait never reached, FAILS and says which.
 * ────────────────────────────────────────────────────────────────────────────
 *
 * THE WHOLE SCREEN IS MEASURED, not one text. A single hit could come from the
 * first-start vocabulary — that lies in the bundle in all 27 languages and is
 * German on a German device too, so one German word proves nothing.
 */

/**
 * Where the shell waits between the two reads, and the line that stands in for
 * that wait here. Both are asserted to be found — see the head of this file.
 */
const SHELL_WAIT_ANCHOR = 'initBootCallInbox();';
const INJECTED_WAIT = 'await window.__2079ShellWait;';

/** Put the choice on the catch-up shelf and take it out of the raw store. */
async function choiceLiesOnTheShelf(page: Page, code: string): Promise<void> {
  await page.addInitScript((language: string) => {
    localStorage.removeItem('aregoland_language');
    const req = indexedDB.open('aregoland-local-shelf', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('shelf')) db.createObjectStore('shelf');
    };
    req.onsuccess = () => {
      const tx = req.result.transaction('shelf', 'readwrite');
      tx.objectStore('shelf').put(language, 'aregoland_language');
    };
  }, code);
}

/**
 * Give the boot the pause the Android shell has, and end it on the shelf
 * restore rather than on a clock. Returns a probe that says whether the
 * injection really took hold.
 */
async function holdBootLikeTheShell(page: Page): Promise<() => { injected: boolean }> {
  let injected = false;

  // The promise the injected line waits on. It is armed before any page script
  // runs, so the boot can never reach the wait before it exists.
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__2079ShellWait = new Promise<void>((resolve) => {
      (window as unknown as Record<string, unknown>).__2079WaitReached = false;
      const done = () => { clearInterval(timer); clearTimeout(deadman); resolve(); };
      const timer = setInterval(() => {
        (window as unknown as Record<string, boolean>).__2079WaitReached = true;
        // `retryShelf()` writes the shelved stand back into the raw store as the
        // last act of the restore — that write IS the signal.
        try { if (localStorage.getItem('aregoland_language')) done(); } catch { /* store locked */ }
      }, 10);
      // Dead-man, not a duration: a run that never gets the signal must fail on
      // its assertions below, never hang the gate.
      const deadman = setTimeout(done, 10_000);
    });
  });

  await page.route('**/src/main-app.tsx*', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes(SHELL_WAIT_ANCHOR)) {
      injected = true;
      await route.fulfill({
        response,
        body: body.replace(SHELL_WAIT_ANCHOR, `${SHELL_WAIT_ANCHOR} ${INJECTED_WAIT}`),
      });
      return;
    }
    await route.fulfill({ response, body });
  });

  return () => ({ injected });
}

async function languageState(page: Page) {
  return page.evaluate(async () => {
    const mod = await import('/src/i18n/i18n.ts');
    return {
      runningOn: mod.default.language,
      loaded: mod.default.loadedLanguages(),
      fileMissing: mod.languageLoadFailed(mod.default.language),
      // The key that stood there as „Retry" in the reported state.
      retry: mod.default.t('common.retry'),
      appSettings: mod.default.t('settings.appSettings'),
    };
  });
}

async function languageLines(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const { getSettingsInfo } = await import('/src/app/lib/diagnostics.ts');
    return getSettingsInfo()
      .filter((r: { label: string }) => r.label.startsWith('Sprache'))
      .map((r: { label: string; value: string }) => `${r.label}=${r.value}`);
  });
}

test('Cold start with the choice on the shelf — the app still runs on German', async ({ page }) => {
  const hold = await holdBootLikeTheShell(page);
  await choiceLiesOnTheShelf(page, 'de');
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });

  // First: was the window held open at all? Without this the run below could be
  // green because the defect had no room to appear (see the head of this file).
  expect(
    hold().injected,
    `\`${SHELL_WAIT_ANCHOR}\` is gone from main-app.tsx — this test cannot stand in ` +
      'for the shell wait any more and would pass without measuring the drift',
  ).toBe(true);
  expect(
    await page.evaluate(() => (window as unknown as { __2079WaitReached?: boolean }).__2079WaitReached === true),
    'the boot never reached the injected wait — the anchor moved out of the boot path',
  ).toBe(true);

  // The language chooser must NOT come: a choice stands, it only lay elsewhere.
  await expect(page.getByRole('heading', { name: 'Choose your language' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Wähle deine Sprache' })).toHaveCount(0);

  await expect.poll(() => languageState(page).then((s) => s.runningOn)).toBe('de');
  const state = await languageState(page);
  expect(state.loaded).toContain('de');
  // The wording out of the language file, not out of the first-start
  // vocabulary: if it stands there, the right file really is in the store.
  expect(state.retry).toBe('Erneut versuchen');
  expect(state.appSettings).toBe('App Einstellungen');

  // And the whole screen: no humanised key name left.
  const screen = await page.locator('body').innerText();
  expect(screen).toContain('Willkommen bei Aregoland');
  expect(screen).not.toContain('Welcome title');
  expect(screen).not.toContain('Dev phase');
  expect(screen).not.toContain('Consent read link');
});

test('The diagnostics say what the app is really running on', async ({ page }) => {
  // In Support #135 the attached report read „Sprache: de — Deutsch" while the
  // app was running on the first-start vocabulary: the line reported the CHOICE
  // and thereby hid the very state it was about.
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });

  // Running on the chosen language: nothing to put beside it.
  expect(await languageLines(page)).toEqual(['Sprache=de — Deutsch']);

  // Drifted apart: it stands there.
  await page.evaluate(async () => {
    await (await import('/src/i18n/i18n.ts')).default.changeLanguage('boot');
  });
  const apart = await languageLines(page);
  expect(apart[0]).toBe('Sprache=de — Deutsch');
  expect(apart[1]).toBe('Sprache läuft auf=Erst-Start-Wortschatz (Wahl nicht angewendet)');
});

test('The diagnostics also catch the state where the code matches but the file is missing', async ({ page }) => {
  // 2079i: the second reachable state. The choice IS in the store, the start
  // binds it, and the language file then fails to load — `i18n.language` stands
  // on „de" while every text comes out of the first-start vocabulary. Read off
  // the language CODE alone the two sides agree, and the drift line above stays
  // silent: the next such report would hide the state exactly as #135 did.
  await page.route('**/locales/**', (route) => route.abort());
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });

  const state = await languageState(page);
  // The state really is the reported one, and it really does say „de".
  expect(state.runningOn).toBe('de');
  expect(state.fileMissing).toBe(true);
  expect(state.retry).toBe('Retry');

  // So the dump must not claim the app is running on German.
  expect(await languageLines(page)).toEqual([
    'Sprache=de — Deutsch',
    'Sprache läuft auf=Erst-Start-Wortschatz (Sprachdatei nicht geladen)',
  ]);
});

test('The diagnostics say whether the key store refused anything', async ({ page }) => {
  // 2079l: the whole shelf explanation rests on the key store having refused
  // writes, and nothing reported that. The storage line beside this one comes
  // from `navigator.storage.estimate()`, which does not count the key store at
  // all — so the dump in #135 could neither confirm nor refute our own premise.
  const storageRow = async () =>
    page.evaluate(async () => {
      const { getSettingsInfo } = await import('/src/app/lib/diagnostics.ts');
      return getSettingsInfo().find((r: { label: string }) => r.label === 'Schlüssel-Speicher')?.value ?? null;
    });

  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });

  // Nothing refused — and the line says so, instead of being absent. A row that
  // only appears in the bad case cannot be told from one that was never built.
  expect(await storageRow()).toBe('nichts abgelehnt');

  // Now let the store refuse, and write through the door. The row is read in
  // the SAME step, while the refusal still stands: the moment the store takes
  // something again, `placeLocal` drains the shelf and clears the marker — that
  // is the line working correctly, and it would leave nothing here to measure.
  const { placement, row } = await page.evaluate(async () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'aregoland_probe_2079l') {
        throw new DOMException('quota', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
    try {
      const ls = await import('/src/app/lib/local-store.ts');
      const { getSettingsInfo } = await import('/src/app/lib/diagnostics.ts');
      const key = ls.localKey('aregoland_probe_2079l', {
        stays: 'marker',
        why: 'Prüflauf 2079l — misst, dass eine Ablehnung in der Auskunft steht.',
      });
      const placement = ls.placeLocal(key, 'x');
      const row = getSettingsInfo().find((r: { label: string }) => r.label === 'Schlüssel-Speicher')?.value ?? null;
      return { placement, row };
    } finally {
      Storage.prototype.setItem = original;
    }
  });

  // The refusal really happened and the shelf caught it — otherwise the row
  // below would be measuring nothing.
  expect(placement).toBe('shelved');
  expect(row).toBe('1 Ablehnung seit dem Start · 1 auf dem Nachhol-Brett · gerade voll');
});
