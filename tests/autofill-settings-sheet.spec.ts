import { test, expect, type Page } from '@playwright/test';

/**
 * „Automatisch ausfüllen" in the vault settings (597j; 3372c test gap):
 * AutofillSettingsSheet, use-autofill-status and autofill-prefs together.
 *
 * Step 1 ticks itself from Android's answer and offers Android's setting while
 * it is open; step 2 the person ticks (the app cannot see Chrome) and it is
 * remembered on this phone; the summary follows both; a phone without a screen
 * lock gets the warning; the preview shows a real entry's row; and coming back
 * to the app (focus) reads Android's answer again.
 *
 * Android is a stand-in shell installed before the page loads; it answers the
 * plugin commands from `window.__fakeAutofill` and logs them.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

type Status = { supported: boolean; enabled: boolean; screenLock: boolean; stored: boolean };

async function mount(page: Page, status: Status, opts: { entry?: boolean; chrome?: boolean } = {}): Promise<void> {
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    w.__fakeAutofill = s;
    w.__nativeCalls = [];
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
      transformCallback: () => 0,
      invoke: async (cmd: string) => {
        (w.__nativeCalls as string[]).push(cmd);
        if (cmd.endsWith('|shell_info')) {
          return { platform: 'android', applicationId: 'eu.aregoland.app', versionName: 't', versionCode: 1, fcmAvailable: false };
        }
        if (cmd.endsWith('|autofill_status')) return w.__fakeAutofill;
        if (cmd.endsWith('|open_autofill_settings')) return true;
        // The storage mirror of the shell is empty: nothing to restore.
        if (cmd === 'app_storage_list') return [];
        return null;
      },
    };
  }, status);
  await page.goto('/');
  // The app takes the shell for Android only once it asked for shell_info.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nativeCalls: string[] }).__nativeCalls.some((c) => c.endsWith('|shell_info'))), { timeout: 20_000 }).toBe(true);
  await page.evaluate(async ([entry, chrome]) => {
    let m: typeof import('./autofill-settings-sheet.mount');
    try {
      m = await import('/tests/autofill-settings-sheet.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await m.mountSheet(entry as boolean, chrome as boolean);
  }, [!!opts.entry, !!opts.chrome] as const);
  await expect(page.getByText('Automatisch ausfüllen').first()).toBeVisible();
}

/** The card's state line under its title (its subtitle). */
async function summary(page: Page): Promise<string> {
  const toggle = page.getByRole('button', { name: /Automatisch ausfüllen/ });
  return (await toggle.innerText()).replace('Automatisch ausfüllen', '').trim();
}

const OFF: Status = { supported: true, enabled: false, screenLock: true, stored: false };
const ON: Status = { supported: true, enabled: true, screenLock: true, stored: true };

test('not chosen yet: summary says so, Android setting opens, preview is off', async ({ page }) => {
  await mount(page, OFF);
  expect(await summary(page)).toBe('nicht eingerichtet');
  await expect(page.getByText('Einmal in den Android-Einstellungen auswählen.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Vorschau zeigen' })).toBeDisabled();
  await page.getByRole('button', { name: 'Android-Einstellung öffnen' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nativeCalls: string[] }).__nativeCalls.some((c) => c.endsWith('|open_autofill_settings')))).toBe(true);
});

test('chosen on Android: step 1 done, ticking Chrome finishes it and is remembered', async ({ page }) => {
  await mount(page, ON);
  expect(await summary(page)).toBe('Android eingerichtet, Chrome offen');
  await expect(page.getByRole('button', { name: 'Android-Einstellung öffnen' })).toHaveCount(0);
  await expect(page.getByText('Erledigt. Android fragt jetzt Aregoland')).toBeVisible();
  const tick = page.getByRole('button', { name: 'Erledigt', exact: true });
  await expect(tick).toHaveAttribute('aria-pressed', 'false');
  await tick.click();
  await expect(page.getByRole('button', { name: 'Doch nicht erledigt' })).toHaveAttribute('aria-pressed', 'true');
  expect(await summary(page)).toBe('eingerichtet');
  expect(await page.evaluate(async () => (await import('/tests/autofill-settings-sheet.mount.ts')).chromeTicked())).toBe(true);
});

test('a remembered Chrome tick is shown ticked', async ({ page }) => {
  await mount(page, ON, { chrome: true });
  expect(await summary(page)).toBe('eingerichtet');
  await expect(page.getByRole('button', { name: 'Doch nicht erledigt' })).toBeVisible();
});

test('no screen lock: the warning stands', async ({ page }) => {
  await mount(page, { ...ON, screenLock: false });
  await expect(page.getByText('Dein Handy hat keine Displaysperre.', { exact: false })).toBeVisible();
});

test('with a screen lock there is no warning', async ({ page }) => {
  await mount(page, ON);
  await expect(page.getByText('Dein Handy hat keine Displaysperre.', { exact: false })).toHaveCount(0);
});

test('the preview shows a real entry as its row', async ({ page }) => {
  await mount(page, ON, { entry: true });
  await page.getByRole('button', { name: 'Vorschau zeigen' }).click();
  const row = page.getByLabel('Vorschau einer Zeile in einer anderen App');
  await expect(row).toContainText('Sparkasse · mia');
  await expect(row).toContainText('Aregoland');
});

test('coming back from Android settings reads the answer again', async ({ page }) => {
  await mount(page, OFF);
  await expect(page.getByText('Einmal in den Android-Einstellungen auswählen.')).toBeVisible();
  await page.evaluate((s) => {
    (window as unknown as { __fakeAutofill: unknown }).__fakeAutofill = s;
    window.dispatchEvent(new Event('focus'));
  }, ON);
  await expect(page.getByText('Erledigt. Android fragt jetzt Aregoland')).toBeVisible();
  expect(await summary(page)).toBe('Android eingerichtet, Chrome offen');
});
