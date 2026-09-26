import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { testDevServerUrl } from '../dev-server';

/**
 * The device vault in a real Chromium profile (1841a, `0 App Module.md` 0.88).
 *
 * 1755j measured the problem in exactly this place: every secret and every
 * content marker stood in plaintext in `Default/Local Storage/leveldb/…`, and
 * a file search over the profile folder found them without any browser. So the
 * proof is the same search, over the same folder, after the vault is in place —
 * not a read through the page, which would go through the vault and show the
 * plaintext view by design.
 *
 * What is measured, and why each:
 *   1. WRITTEN AFTER THE VAULT → 0 hits for value and key name, in UTF-8 and
 *      UTF-16 (Chromium stores Latin-1 strings as bytes, others as UTF-16).
 *      Counter-check: the same search finds the header's own name, so a search
 *      that finds nothing at all cannot pass for a clean profile.
 *   2. WRITTEN BEFORE THE VAULT → brought over and readable; whether its old
 *      plaintext still lies in a LevelDB file is recorded, not asserted — the
 *      browser compacts when it wants (the card names this limit).
 *   3. ANOTHER TAB → hears the real name and value in its `storage` event and
 *      reads the value; the app's listeners filter on `ev.key`.
 *   4. BOOT THEME → the one plain key still reaches `boot-theme.js`.
 *   5. A CHANGED HEADER → the app does not start, the start screen says why
 *      (0.1.76: alert region, a retry beside it that brings the same screen
 *      back, reachable on a small phone; none at `no_crypto`).
 */

const BASE = testDevServerUrl(path.resolve(import.meta.dirname, '..'));

async function waitForApp(page: Page): Promise<void> {
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 90_000 });
}

function searchProfile(dir: string, needle: string): string[] {
  const patterns = [Buffer.from(needle, 'utf8'), Buffer.from(needle, 'utf16le')];
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile()) {
        let data: Buffer;
        try { data = fs.readFileSync(p); } catch { continue; }
        if (patterns.some((pat) => data.includes(pat))) hits.push(path.relative(dir, p));
      }
    }
  };
  walk(dir);
  return hits;
}

async function launch(dir: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(dir, { headless: true, ignoreHTTPSErrors: true, baseURL: BASE });
}

test.describe('Device vault in a real profile', () => {
  test.setTimeout(240_000);

  test('nothing written after the vault is readable in the profile folder; a second tab stands back', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-profile-1841-'));
    try {
      let context = await launch(dir);
      // A device from before the vault: plaintext written before the first boot
      // of this version — once, not on every navigation.
      await context.addInitScript(() => {
        if (Storage.prototype.getItem.call(localStorage, 'aregoland_vault') !== null) return;
        if (Storage.prototype.getItem.call(localStorage, 'aregoland_legacy_marker_1841') !== null) return;
        Storage.prototype.setItem.call(localStorage, 'aregoland_language', 'de');
        Storage.prototype.setItem.call(localStorage, 'aregoland_legacy_marker_1841', 'LEGACYVALUE1841');
      });
      const page = await context.newPage();
      await page.goto('/');
      await waitForApp(page);

      expect(await page.evaluate(() => localStorage.getItem('aregoland_legacy_marker_1841'))).toBe('LEGACYVALUE1841');

      await page.evaluate(() => {
        localStorage.setItem('aregoland_vault_marker_1841', JSON.stringify({ d: 'AFTERVAULTSECRET1841', text: 'Tagebuch äöü' }));
      });

      // 1902z: a second tab of the same profile no longer runs the app — it
      // stands back on the start screen (`app-instance.ts`), so there is no
      // second reader of the store any more. Until 1902z this measured that
      // such a reader heard the real name and value through the vault; the
      // one running app still writes, and what it writes stays sealed below.
      const other = await context.newPage();
      await other.goto('/');
      await expect(other.getByText('Aregoland ist in einem anderen Fenster offen', { exact: true })).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => localStorage.setItem('aregoland_crosstab_1841', 'CROSSTABVALUE1841'));
      expect(await page.evaluate(() => localStorage.getItem('aregoland_crosstab_1841'))).toBe('CROSSTABVALUE1841');

      await context.close();

      for (const needle of ['AFTERVAULTSECRET1841', 'aregoland_vault_marker_1841', 'CROSSTABVALUE1841', 'aregoland_crosstab_1841']) {
        expect(searchProfile(dir, needle), `profile files containing ${needle}`).toEqual([]);
      }
      // Counter-check: the search does find what does lie there in the clear.
      expect(searchProfile(dir, 'aregoland_vault').length).toBeGreaterThan(0);
      const legacyLeft = searchProfile(dir, 'LEGACYVALUE1841');
      test.info().annotations.push({ type: 'legacy plaintext still in profile files', description: legacyLeft.join(', ') || 'none' });

      // A second start of the same profile reads everything back.
      context = await launch(dir);
      const again = await context.newPage();
      await again.goto('/');
      await waitForApp(again);
      expect(await again.evaluate(() => [
        localStorage.getItem('aregoland_legacy_marker_1841'),
        JSON.parse(localStorage.getItem('aregoland_vault_marker_1841') ?? '{}').d,
      ])).toEqual(['LEGACYVALUE1841', 'AFTERVAULTSECRET1841']);
      await context.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the theme key stays plain for boot-theme.js; a changed header stops the start and says why', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-profile-1841-'));
    try {
      const context = await launch(dir);
      await context.addInitScript(() => {
        if (Storage.prototype.getItem.call(localStorage, 'aregoland_language') === null) {
          Storage.prototype.setItem.call(localStorage, 'aregoland_language', 'de');
        }
      });
      const page = await context.newPage();
      await page.goto('/');
      await waitForApp(page);
      await page.evaluate(() => localStorage.setItem('aregoland_dark_mode', 'false'));
      await page.reload();
      // Before any module: the class comes from boot-theme.js reading the plain key.
      await page.waitForFunction(() => document.documentElement.classList.length > 0);
      expect(await page.evaluate(() => document.documentElement.classList.contains('light'))).toBe(true);
      await waitForApp(page);

      // Flip the migration mark in the raw header before the next boot.
      await context.addInitScript(() => {
        const raw = Storage.prototype.getItem.call(localStorage, 'aregoland_vault');
        if (!raw || sessionStorage.getItem('flipped1841')) return;
        const h = JSON.parse(raw);
        h.migrated.local = false;
        Storage.prototype.setItem.call(localStorage, 'aregoland_vault', JSON.stringify(h));
        sessionStorage.setItem('flipped1841', '1');
      });
      // The app must not even be fetched: its module is what would create a
      // new account over the unreadable data. Asserting an empty #root right
      // after the text appears is a race the app can lose by being slow — a
      // mutant without the `return` passed that way.
      const appModuleRequests: string[] = [];
      page.on('request', (req) => { if (req.url().includes('/src/main-app')) appModuleRequests.push(req.url()); });
      await page.reload();
      // The screen of 0.1.76: the reason in the standing alert region, the
      // retry beside it, the frame without a role of its own.
      const alert = page.locator('#boot-alert[role="alert"]');
      await expect(alert).toContainText('lassen sich nicht öffnen', { timeout: 60_000 });
      await expect(alert).toContainText('von außen verändert');
      await page.waitForLoadState('networkidle');
      expect(appModuleRequests).toEqual([]);
      expect(await page.evaluate(() => document.getElementById('root')?.childElementCount ?? 0)).toBe(0);

      const screen = await page.evaluate(() => {
        const splash = document.getElementById('boot-splash')!;
        const button = document.querySelector('#boot-act button') as HTMLButtonElement | null;
        const described = button ? document.getElementById(button.getAttribute('aria-describedby') ?? '') : null;
        return {
          splashRole: splash.getAttribute('role'),
          splashLabel: splash.getAttribute('aria-label'),
          first: splash.firstElementChild?.className,
          spinner: splash.querySelector('.boot-spinner') !== null,
          buttonText: button?.textContent ?? null,
          buttonInRegion: button ? button.closest('[role]') !== null : null,
          describedInAlert: described ? document.getElementById('boot-alert')!.contains(described) : false,
          focus: document.activeElement === document.body,
          statusEmptyHeight: document.getElementById('boot-say')!.getBoundingClientRect().height,
        };
      });
      expect(screen).toEqual({
        splashRole: null, splashLabel: null, first: 'boot-mark', spinner: false,
        buttonText: 'Erneut versuchen', buttonInRegion: false, describedInAlert: true, focus: true, statusEmptyHeight: 0,
      });

      // Reachable on a small phone, upright and on its side: the top (mark,
      // title) is not cut off, and the button can be scrolled to.
      for (const size of [{ width: 320, height: 480 }, { width: 480, height: 320 }]) {
        await page.setViewportSize(size);
        const reach = await page.evaluate(() => {
          const splash = document.getElementById('boot-splash')!;
          splash.scrollTop = 0;
          const markTop = splash.querySelector('.boot-mark')!.getBoundingClientRect().top;
          const button = document.querySelector('#boot-act button')!;
          // Scrolled to the very end, the whole button stands inside the screen.
          splash.scrollTop = splash.scrollHeight;
          const r = button.getBoundingClientRect();
          return { markTop, buttonVisible: r.top >= 0 && r.bottom <= window.innerHeight, buttonHeight: r.height };
        });
        expect(reach.markTop, `mark top at ${size.width}x${size.height}`).toBeGreaterThanOrEqual(0);
        expect(reach.buttonVisible, `button reachable at ${size.width}x${size.height}`).toBe(true);
        expect(reach.buttonHeight).toBeGreaterThanOrEqual(48);
      }

      // The retry reloads; the cause is real, so the same screen stands again.
      await page.locator('#boot-act button').click();
      await expect(page.locator('#boot-alert')).toContainText('von außen verändert', { timeout: 60_000 });
      expect(appModuleRequests).toEqual([]);

      // `no_crypto` has no retry: the same browser fails again.
      const noCrypto = await page.evaluate(async () => {
        const modulePath = '/src/app/lib/vault/boot-failure.ts';
        const mod = await import(/* @vite-ignore */ modulePath);
        mod.showVaultFailure('no_crypto');
        return { buttons: document.querySelectorAll('#boot-act button').length, text: document.getElementById('boot-alert')!.textContent };
      });
      expect(noCrypto.buttons).toBe(0);
      expect(noCrypto.text).toContain('aktuellen Browser');
      await context.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
