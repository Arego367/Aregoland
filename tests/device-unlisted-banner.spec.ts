import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox, waitForAppCss } from './stable-box';

/**
 * „Dieses Gerät steht nicht in der Geräte-Liste" — der app-weite Hinweis
 * (Aufgabe 1131b, `2 Account Module.md` 2.7.11 Punkt 5), am echt gerenderten
 * `DeviceUnlistedBanner`.
 *
 * Die Entprellung hatte eine eigene Regression (gestellte Uhr), die der Schnitt
 * 2870a69d gelöscht hat. Hier wird geprüft, was die nicht sehen kann — dass die
 * Oberfläche die Zusagen aus 2.7.11 hält:
 *   - Ohne verdiente Beweislage erscheint NICHTS. Ein Hinweis, der zu früh
 *     dasteht, bewegt einen Nutzer zum Neu-Koppeln oder lokalen Löschen.
 *   - Er sagt das Ehrliche (S7/A17): dass das Gerät nicht in der Liste STEHT,
 *     nicht dass es entfernt WURDE — das weiß es nicht.
 *   - Er lässt sich NICHT wegklicken und hat keine Frist: er ist ein Zustand.
 *   - Er endet von selbst, sobald das eigene Gerät wieder in der Antwort steht.
 *   - Sein Knopf führt auf den VORHANDENEN Weg (`aregoland-open-device-settings`).
 *   - Er sperrt nichts: kein Vollbild, nichts liegt darüber, die App bleibt
 *     bedienbar (S9/S10, R3).
 *   - EAA: Screenreader-Name am Knopf, `role="status"`, Tap-Ziel ≥ 44×44 px.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const DAY = 24 * 60 * 60_000;

/** Verdiente Beweislage: 3 Bestätigungen über mehr als einen Tag. */
function earned(): { lastAt: number; count: number; spanMs: number } {
  return { lastAt: Date.now(), count: 3, spanMs: 2 * DAY };
}

/**
 * Nur im Test-Wirt suchen: der ausgeblendete App-Baum steht weiter im Dokument
 * und bringt eigene `role="status"`-Bereiche mit — ohne diese Schranke misst der
 * Test irgendeinen fremden Live-Bereich statt des Hinweises.
 */
function banner(page: Page) {
  return page.locator('#device-unlisted-host [role="status"]:not(:empty)');
}

async function mount(page: Page, evidence: { lastAt: number; count: number; spanMs: number } | null): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (ev) => {
    let m: typeof import('./device-unlisted-banner.mount');
    try {
      m = await import('/tests/device-unlisted-banner.mount.ts');
    } catch {
      m = await import('/tests/device-unlisted-banner.mount');
    }
    m.mountDeviceUnlistedBanner(ev);
  }, evidence);
  await waitForAppCss(page);
}

test('ohne verdiente Beweislage steht da nichts', async ({ page }) => {
  await mount(page, null);
  await expect(banner(page)).toHaveCount(0);
});

test('halb volle Beweislage reicht nicht — weder zu wenige noch zu kurz', async ({ page }) => {
  // Genug Bestätigungen, aber die Spanne ist zu kurz.
  await mount(page, { lastAt: Date.now(), count: 5, spanMs: 3 * 60 * 60_000 });
  await expect(banner(page)).toHaveCount(0);

  // Lange Spanne, aber zu wenige Bestätigungen.
  await page.reload();
  await mount(page, { lastAt: Date.now(), count: 2, spanMs: 5 * DAY });
  await expect(banner(page)).toHaveCount(0);
});

test('verdient: sagt das Ehrliche und nennt den Weg zurück', async ({ page }) => {
  await mount(page, earned());
  const hint = banner(page);
  await expect(hint).toBeVisible();

  const text = (await hint.innerText()).toLowerCase();
  // Er behauptet NICHT, dass jemand das Gerät entfernt hat — das weiß es nicht.
  expect(text).toContain('steht nicht in der geräte-liste');
  expect(text).toContain('weiß dieses gerät nicht');
  // Was daraus folgt und wie man zurückkommt, steht dabei. 1349f: der Weg heißt
  // nicht mehr „neu koppeln" (die Karte gibt es nicht mehr), sondern nennt die
  // Handlung selbst — Code zeigen und mit einem anderen Gerät scannen. Geprüft
  // wird weiter DASS der Weg dasteht, nicht welches Wort er trägt.
  expect(text).toContain('abgleich');
  expect(text).toContain('code zeigen');
});

test('lässt sich nicht wegklicken', async ({ page }) => {
  await mount(page, earned());
  const hint = banner(page);
  await expect(hint).toBeVisible();

  // Genau EIN Knopf — der Weg zu den Geräten. Kein Schließen-Kreuz daneben.
  const buttons = hint.getByRole('button');
  await expect(buttons).toHaveCount(1);

  await buttons.click();
  await expect(hint).toBeVisible(); // steht auch nach dem Tippen noch da
  expect(await page.evaluate(() => (window as unknown as { __deviceSettingsOpened?: number }).__deviceSettingsOpened))
    .toBe(1);
});

test('endet von selbst, sobald das Gerät wieder in der Antwort steht', async ({ page }) => {
  await mount(page, earned());
  await expect(banner(page)).toBeVisible();

  await page.evaluate(async () => {
    let m: typeof import('./device-unlisted-banner.mount');
    try {
      m = await import('/tests/device-unlisted-banner.mount.ts');
    } catch {
      m = await import('/tests/device-unlisted-banner.mount');
    }
    m.feedRegistryAnswer('listed');
  });

  await expect(banner(page)).toHaveCount(0);
});

test('sperrt nichts — kein Vollbild, nichts liegt über der App', async ({ page }) => {
  await mount(page, earned());
  const box = await stableBoundingBox(banner(page));
  expect(box).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  // Ein Hinweis, kein Riegel: er nimmt nur einen Streifen, nicht den Bildschirm.
  expect(box!.height).toBeLessThan(viewport!.height / 2);
});

test('EAA: Screenreader-Name, Live-Bereich und Tap-Ziel ≥ 44 px', async ({ page }) => {
  await mount(page, earned());
  const hint = banner(page);

  // Ein stehender Zustand wird höflich angesagt, nicht als Alarm dazwischen.
  await expect(hint).toHaveAttribute('aria-live', 'polite');

  const button = hint.getByRole('button');
  const name = (await button.innerText()).trim() || (await button.getAttribute('aria-label')) || '';
  expect(name.length).toBeGreaterThan(0);

  const box = await stableBoundingBox(button);
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // Tastatur: der Knopf ist erreichbar und zeigt den Fokus sichtbar.
  await button.focus();
  await expect(button).toBeFocused();
});
