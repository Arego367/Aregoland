import { test, expect, type Page } from '@playwright/test';

/**
 * The chosen language has to ARRIVE on a cold start (cover sheet 2079).
 *
 * THE CASE, and it is measured, not invented. The start bound the language
 * exactly once — in the body of `i18n.ts`, with a raw `localStorage.getItem`.
 * That is the one read which does not see the catch-up shelf: what the full key
 * store refused lies there (`local-store.ts`, 1445t) and only comes back with
 * `restoreShelf()` — that is, AFTER that body. Inside that window the read came
 * back empty, and the app ran on the first-start vocabulary for the whole
 * session while the setting said „de" and the settings screen showed Deutsch as
 * selected. The screen was then half German, half the humanised key name:
 * `common.retry` came out as „Retry" instead of „Erneut versuchen", and that
 * very word stands in both reports (Support #129 and #135, two devices).
 * Nothing said so; both people found the cure by themselves, by picking the
 * same language again, and it survived no restart.
 *
 * WHY THE RUN STARTS IN THE BROKEN STATE. A run that sets the language first
 * and then measures would have written this bug out of itself: it measures the
 * state the bug cannot live in. So the choice lies on the shelf and NOT in the
 * store before the first app module — the starting position of the device the
 * reports come from.
 *
 * THE WHOLE SCREEN IS MEASURED, not one text. A single hit could come from the
 * first-start vocabulary (that lies in the bundle in all 27 languages and is
 * German on a German device too) — the state would be broken and the test
 * green.
 */

/** Put the choice on the catch-up shelf and take it out of the store. */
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

async function languageState(page: Page) {
  return page.evaluate(async () => {
    const i18n = (await import('/src/i18n/i18n.ts')).default;
    return {
      runningOn: i18n.language,
      loaded: i18n.loadedLanguages(),
      // The key that stood there as „Retry" in the reported state.
      retry: i18n.t('common.retry'),
      appSettings: i18n.t('settings.appSettings'),
    };
  });
}

test('Cold start with the choice on the shelf — the app still runs on German', async ({ page }) => {
  await choiceLiesOnTheShelf(page, 'de');
  await page.goto('/');
  await page.waitForSelector('button', { state: 'visible' });

  // The language chooser must NOT come: a choice stands, it only lay
  // elsewhere. That was the second half of the defect — the start took the
  // device for a fresh one.
  await expect(page.getByRole('heading', { name: 'Choose your language' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Wähle deine Sprache' })).toHaveCount(0);

  await expect.poll(() => languageState(page).then((s) => s.runningOn)).toBe('de');
  const state = await languageState(page);
  expect(state.loaded).toContain('de');
  // The wording out of the language file, not out of the first-start
  // vocabulary: if it stands there, the right file really is in the store.
  expect(state.retry).toBe('Erneut versuchen');
  expect(state.appSettings).toBe('App Einstellungen');

  // And the whole screen: no humanised key name left. The sample is the first
  // screen a cold start really shows.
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

  const languageLines = async () =>
    page.evaluate(async () => {
      const { getSettingsInfo } = await import('/src/app/lib/diagnostics.ts');
      return getSettingsInfo()
        .filter((r: { label: string }) => r.label.startsWith('Sprache'))
        .map((r: { label: string; value: string }) => `${r.label}=${r.value}`);
    });

  // If the app runs on the chosen language there is nothing to put beside it.
  expect(await languageLines()).toEqual(['Sprache=de — Deutsch']);

  // And when the two drift apart, it stands there.
  await page.evaluate(async () => {
    const i18n = (await import('/src/i18n/i18n.ts')).default;
    await i18n.changeLanguage('boot');
  });
  const apart = await languageLines();
  expect(apart[0]).toBe('Sprache=de — Deutsch');
  expect(apart[1]).toBe('Sprache läuft auf=Erst-Start-Wortschatz (Wahl nicht angewendet)');
});
