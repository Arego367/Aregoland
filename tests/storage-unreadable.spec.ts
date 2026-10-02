import { test, expect, type Page } from '@playwright/test';

/**
 * „Wenn das Gerät nicht nachsehen konnte" (0 App Module.md 0.1.69) on the
 * rendered building block and the real diary screen — 2786f made these the
 * behaviour checks they claim to be; before they were source greps (warn
 * points in storage-unreadable.smoke.mjs).
 *
 *  - no „Noch einmal nachsehen" where the browser denies the store; one at
 *    held and failed;
 *  - pressed: disabled + aria-busy, described by the two sentences, warning
 *    glyph hidden from the screen reader;
 *  - after a re-check the sentences stand in a polite live area, never alert;
 *  - the diary's reading view and its composer both carry the notice;
 *  - a late read of entry A does not overwrite the composer of entry B
 *    (the alive guard, 2786f).
 */

const RETRY = 'Noch einmal nachsehen';
const QUESTION = 'Ob das Foto auf diesem Gerät liegt, konnte die App nicht nachsehen.';

/**
 * Init script: a stand-in for the diary-media database only. `plan[id]` =
 * `{ delay, ok }`; an id without a plan is not there. Every other database
 * goes to the browser's own IndexedDB.
 */
function installDiaryMediaPlan(plan: Record<string, { delay: number; ok: boolean }>) {
  const real = window.indexedDB;
  const later = (ms: number, fn: () => void) => setTimeout(fn, ms);
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const request = (ms: number, settle: (r: Record<string, unknown>) => void) => {
    const r: Record<string, unknown> = {};
    later(ms, () => settle(r));
    return r;
  };
  const store = {
    get: (id: string) => request(plan[id]?.delay ?? 0, (r) => {
      const p = plan[id];
      if (p && !p.ok) { r.error = new DOMException('x', 'UnknownError'); (r.onerror as (() => void) | undefined)?.(); return; }
      r.result = p ? { id, kind: 'photo', dataUrl: PNG, storedAt: 1 } : undefined;
      (r.onsuccess as (() => void) | undefined)?.();
    }),
    getKey: (id: string) => request(0, (r) => { r.result = plan[id]?.ok ? id : undefined; (r.onsuccess as (() => void) | undefined)?.(); }),
    put: () => ({}),
    delete: () => ({}),
    index: () => ({
      openKeyCursor: () => request(0, (r) => { r.result = null; (r.onsuccess as (() => void) | undefined)?.(); }),
      openCursor: () => request(0, (r) => { r.result = null; (r.onsuccess as (() => void) | undefined)?.(); }),
    }),
    indexNames: { contains: () => true },
  };
  const db = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx: Record<string, unknown> = { objectStore: () => store };
      later(0, () => (tx.oncomplete as (() => void) | undefined)?.());
      return tx;
    },
    close: () => {},
    onversionchange: null,
  };
  const fake = {
    open: (name: string, version?: number) => {
      if (name !== 'aregoland-diary-media') return real.open(name, version);
      return request(0, (r) => { r.result = db; (r.onsuccess as (() => void) | undefined)?.(); });
    },
    deleteDatabase: (name: string) => real.deleteDatabase(name),
    databases: () => real.databases(),
    cmp: (a: unknown, b: unknown) => real.cmp(a, b),
  };
  Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => fake });
}

async function notice(page: Page, failure: string, next: string | null, answerMs = 300) {
  await page.goto('/');
  await page.evaluate(async ({ f, n, ms }) => {
    const m = await import('/tests/storage-unreadable.mount.ts');
    await m.mountNotice(f as never, n as never, ms);
  }, { f: failure, n: next, ms: answerMs });
}

test('denied: the reason, and no „Noch einmal nachsehen"', async ({ page }) => {
  await notice(page, 'denied', null);
  await expect(page.getByText(QUESTION)).toBeVisible();
  await expect(page.getByText('Dein Browser lässt Aregoland diesen Speicher nicht öffnen', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: RETRY })).toHaveCount(0);
});

test('held and failed offer the re-check — pressed it is busy, described, then polite', async ({ page }) => {
  for (const failure of ['held', 'failed']) {
    await notice(page, failure, 'failed', 600);
    const retry = page.getByRole('button', { name: RETRY });
    await expect(retry, `${failure}: the re-check stands`).toBeVisible();
    const described = await retry.evaluate((el) =>
      (el.getAttribute('aria-describedby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? ''));
    expect(described[0], `${failure}: described by the question`).toContain('konnte die App nicht nachsehen');
    expect(described[1]?.length ?? 0, `${failure}: and by the reason`).toBeGreaterThan(10);
    const glyphHidden = await page.locator(`#${'storage-unreadable-host'} svg`).first().getAttribute('aria-hidden');
    expect(glyphHidden, `${failure}: the warning glyph is hidden from the screen reader`).toBe('true');

    await retry.click();
    await expect(retry, `${failure}: pressed → disabled`).toBeDisabled();
    await expect(retry, `${failure}: pressed → aria-busy`).toHaveAttribute('aria-busy', 'true');
    await expect(retry).toBeEnabled({ timeout: 3000 });
    const live = page.locator('[aria-live="polite"]').filter({ hasText: 'konnte die App nicht nachsehen' });
    await expect(live, `${failure}: after the re-check the sentences stand in a polite area`).toHaveCount(1);
    await expect(page.locator('[role="alert"], [aria-live="assertive"]').filter({ hasText: 'nachsehen' }),
      `${failure}: never pushed as an alert`).toHaveCount(0);
  }
});

test('the diary: reading view and composer carry the notice; a late read of A does not overwrite B', async ({ page }) => {
  // A's photo answers late and is there; B's photo cannot be read.
  await page.addInitScript(installDiaryMediaPlan, { 'p-a': { delay: 2500, ok: true }, 'p-b': { delay: 0, ok: false } });
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/storage-unreadable.mount.ts');
    await m.mountDiary([
      { id: 'e-a', text: 'Eintrag A am See', photos: ['p-a'] },
      { id: 'e-b', text: 'Eintrag B im Wald', photos: ['p-b'] },
    ]);
  });

  // Reading view of B: the notice with its re-check.
  await page.getByText('Eintrag B im Wald').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: RETRY }), 'reading view: the notice').toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Composer of A (its read takes 2.5 s), then at once the composer of B.
  await page.getByText('Eintrag A am See').first().click();
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByText('Eintrag B im Wald').first().click();
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  const composerRetry = page.getByRole('button', { name: RETRY });
  await expect(composerRetry, 'composer of B: the notice').toBeVisible();

  // A's read lands now. B's composer must still say „could not check".
  await page.waitForTimeout(3000);
  await expect(composerRetry, 'a late read of entry A cleared the notice in the composer of entry B').toBeVisible();
  await expect(page.getByText(QUESTION).first()).toBeVisible();
});
