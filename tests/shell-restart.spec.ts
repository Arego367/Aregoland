import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seedFreshDevice } from './seed-device';

/**
 * The desktop shell's restart leaves no app running behind it (4980, card 4).
 *
 * THE FINDING (Aras' PC shell, diagnosis #261, 15.11.2026): after „Neu
 * starten" the new window said „Aregoland ist in einem anderen Fenster offen"
 * for 12.6 s and 14.9 s, and the page that had asked for the restart still
 * wrote its log after the new page had begun to load. The restart was asked
 * from the running app; its page lived on in WebView2's browser process,
 * holding the app lock.
 *
 * NOW the running app leaves its page for the restart page first; that page
 * runs no app and asks the shell to restart. Measured here with a stand-in for
 * the shell's restart command: when the restart is asked, the app lock is free
 * and the restart page holds none — a new window starts at once. Where the
 * shell cannot restart, the restart page starts the app again.
 *
 * Red on the code before 4980: the restart is asked from the app's page, with
 * the lock held (`held` below names it).
 */

const BOOT_WAIT_MS = 30_000;
const DE = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
const TITLE = DE.settings.lineElsewhereTitle as string;
const LOCK = 'aregoland-app-instance';

async function seed(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/');
  const me = await page.evaluate(async () => {
    const { deriveDeviceIdFromJwk } = await import('/src/app/auth/crypto.ts');
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    return { displayName: 'Ben Neustart', publicKeyJwk, privateKeyJwk, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), createdAt: new Date().toISOString() };
  });
  await seedFreshDevice(page, (x: { me: unknown }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(x.me));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' }));
    localStorage.setItem('aregoland_onboarding_done', '1');
  }, { me }, 'shell-restart');
}

/** Whether a page of this profile holds the app lock right now. */
const lockHeld = (page: import('@playwright/test').Page) =>
  page.evaluate(async (name) => ((await navigator.locks.query()).held ?? []).some((l) => l.name === name), LOCK);

test('4980: the shell restarts only after the app page has ended — the new window finds the lock free', async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));
  // The shell's restart command, stood in for on the restart page only: it
  // notes whether the app lock is held at the moment it is asked.
  await ctx.addInitScript((name) => {
    if (!new URLSearchParams(location.search).has('shell-restart')) return;
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        const held = ((await navigator.locks.query()).held ?? []).some((l) => l.name === name);
        sessionStorage.setItem('restart-asked', JSON.stringify({ cmd, held }));
      },
    };
  }, LOCK);

  const app = await ctx.newPage();
  await seed(app);
  await app.reload();
  await expect.poll(() => lockHeld(app), { timeout: BOOT_WAIT_MS, message: 'the app runs and holds the lock' }).toBe(true);

  // „Neu starten" in the shell: the app leaves its page for the restart page.
  await app.evaluate(async () => {
    const { leaveForShellRestart } = await import('/src/app/lib/native/shell-restart.ts');
    leaveForShellRestart();
  });
  await app.waitForURL(/\?shell-restart$/, { timeout: BOOT_WAIT_MS });
  await expect.poll(() => app.evaluate(() => sessionStorage.getItem('restart-asked')).catch(() => null), { timeout: BOOT_WAIT_MS })
    .not.toBeNull();
  const asked = JSON.parse((await app.evaluate(() => sessionStorage.getItem('restart-asked')))!);
  expect(asked.cmd, 'the restart page asks the shell to restart').toBe('plugin:process|restart');
  expect(asked.held, 'nobody holds the app lock when the restart is asked').toBe(false);
  expect(await lockHeld(app), 'the restart page, still standing, holds no lock').toBe(false);

  // The shell's new window (here: a new tab of the same profile) starts at once.
  const fresh = await ctx.newPage();
  await fresh.goto('/');
  await expect.poll(() => lockHeld(fresh), { timeout: BOOT_WAIT_MS, message: 'the new window runs the app' }).toBe(true);
  await expect(fresh.getByText(TITLE, { exact: true })).toHaveCount(0);
  await ctx.close();
});

test('4980: where the shell cannot restart, the restart page starts the app again', async ({ browser }) => {
  test.setTimeout(120_000);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await seed(page);
  // No shell here: the restart is refused, the page goes back to the app.
  await page.goto('/?shell-restart');
  await expect(page).toHaveURL(/\/$/, { timeout: BOOT_WAIT_MS });
  await expect.poll(() => lockHeld(page), { timeout: BOOT_WAIT_MS, message: 'the app runs again' }).toBe(true);
  await ctx.close();
});
