import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Toast mit Aktions-Knöpfen an der Tastatur (`0 App Module.md` 0.1.20).
 *
 * Warum es diesen Test gibt: Hat ein Toast BEIDES — ganzen Toast antippbar
 * (`onClick`, Deep-Link) und Aktions-Knöpfe („Annehmen"/„Ablehnen") —, dann war
 * der Toast-Rahmen selbst ein Knopf mit eigenem Enter/Space-Handler. Der
 * Tastendruck auf einem inneren Knopf blubbert zum Rahmen hoch, dessen
 * `preventDefault` schluckte den Knopf-Klick: mit der Maus kam „Annehmen", mit
 * der Tastatur der Deep-Link. Wer nicht tippen kann, kam an die Antwort nicht
 * heran — und ein Knopf im Knopf ist zusätzlich ungültiges ARIA
 * (axe „nested-interactive"). Am Code sieht man das nicht, nur am echten DOM.
 *
 * Geprüft wird am gerenderten Toast:
 *   - Enter/Space auf „Annehmen"/„Ablehnen" löst DEN KNOPF aus, nie den
 *     Antipp-Weg                                            → WCAG 2.1.1
 *   - der Rahmen ist bei Aktions-Knöpfen kein `role="button"` mehr, kein
 *     interaktives Element steckt in einem Knopf            → WCAG 4.1.2
 *   - das Öffnen bleibt per Tastatur erreichbar (eigener „Öffnen"-Knopf)
 *   - Maus/Finger unverändert: Tap auf den Rahmen öffnet weiter
 *   - ohne Aktions-Knöpfe bleibt alles wie gehabt (Rahmen = Knopf)
 *   - Tap-Ziele mindestens 44×44 px                         → EAA
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

type MountOptions = Parameters<typeof import('./app-toast.mount')['mountAppToast']>[0];

/**
 * Alles wird auf den Test-Host eingegrenzt: die echte App rendert ihren eigenen
 * `AppToastHost` (unter `#root`, hier ausgeblendet) und hängt am selben Store —
 * ohne Eingrenzung träfe ein Text-Treffer den unsichtbaren Zwilling.
 */
const HOST = '#app-toast-test-host';

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/app-toast.mount.ts');
    await m.mountAppToast(o);
  }, opts);
  // Erst weiter, wenn der Toast wirklich steht — sonst laufen Tastendrücke ins
  // Leere und das Ergebnis hängt an der Tagesform des Rechners.
  await page.locator(HOST).getByText('Neue Beitrittsanfrage von Mia').waitFor();
}

/** Was hat der Nutzer wirklich ausgelöst? (Aufrufe, nicht Anzeige.) */
async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/app-toast.mount.ts');
    return m.readFired();
  });
}

/** Rollen der Toast-Elemente, wie ein Screenreader sie sieht. */
async function toastRoles(page: Page): Promise<{ containerRole: string | null; nestedInteractive: number }> {
  return page.evaluate((hostSelector) => {
    const host = document.querySelector(hostSelector);
    const text = Array.from(host?.querySelectorAll('p') ?? []).find(
      (p) => p.textContent === 'Neue Beitrittsanfrage von Mia',
    );
    const container = text?.closest('div[role]') ?? null;
    const nestedInteractive = Array.from(host?.querySelectorAll('[role="button"]') ?? []).filter((el) =>
      el.querySelector('button, a[href], input, select, textarea, [tabindex]'),
    ).length;
    return { containerRole: container?.getAttribute('role') ?? null, nestedInteractive };
  }, HOST);
}

test.describe('Toast mit Aktions-Knöpfen — Tastatur', () => {
  test('Enter auf „Annehmen" nimmt an, statt den Toast zu öffnen', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: true });

    await page.locator(HOST).getByRole('button', { name: 'Annehmen' }).focus();
    await page.keyboard.press('Enter');

    expect(await fired(page)).toEqual(['accept']);
  });

  test('Leertaste auf „Ablehnen" lehnt ab, statt den Toast zu öffnen', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: true });

    await page.locator(HOST).getByRole('button', { name: 'Ablehnen' }).focus();
    await page.keyboard.press('Space');

    expect(await fired(page)).toEqual(['reject']);
  });

  test('Tab-Weg erreicht beide Aktions-Knöpfe, Enter löst den fokussierten aus', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: true });

    // Von vorn durchtabben — so wie jemand ohne Maus den Toast erreicht.
    await page.keyboard.press('Tab');
    await expect(page.locator(HOST).getByRole('button', { name: 'Annehmen' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator(HOST).getByRole('button', { name: 'Ablehnen' })).toBeFocused();

    await page.keyboard.press('Enter');
    expect(await fired(page)).toEqual(['reject']);
  });

  test('kein Knopf im Knopf — der Rahmen ist nur noch Statusmeldung', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: true });

    const roles = await toastRoles(page);
    expect(roles.containerRole).toBe('status');
    expect(roles.nestedInteractive).toBe(0);
  });

  test('Öffnen bleibt per Tastatur erreichbar', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: true });

    const open = page.locator(HOST).getByRole('button', { name: 'Öffnen' });
    await expect(open).toBeVisible();
    await open.focus();
    await page.keyboard.press('Enter');

    expect(await fired(page)).toEqual(['open']);
  });

  test('Maus: Tap auf den Toast öffnet weiterhin', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: true });

    await page.locator(HOST).getByText('Neue Beitrittsanfrage von Mia').click();

    expect(await fired(page)).toEqual(['open']);
  });

  test('ohne Antipp-Ziel steht kein „Öffnen"-Knopf da', async ({ page }) => {
    await mount(page, { withOnClick: false, withActions: true });

    await expect(page.locator(HOST).getByRole('button', { name: 'Öffnen' })).toHaveCount(0);
    await expect(page.locator(HOST).getByRole('button', { name: 'Annehmen' })).toBeVisible();
  });

  test('ohne Aktions-Knöpfe bleibt der Rahmen selbst der Knopf', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: false });

    const roles = await toastRoles(page);
    expect(roles.containerRole).toBe('button');
    expect(roles.nestedInteractive).toBe(0);
    await expect(page.locator(HOST).getByText('Antippen zum Öffnen')).toBeVisible();

    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    expect(await fired(page)).toEqual(['open']);
  });

  test('jeder Knopf im Toast ist mindestens 44×44 px groß', async ({ page }) => {
    await mount(page, { withOnClick: true, withActions: true });

    const buttons = page.locator(`${HOST} button`);
    await expect(buttons).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      // Erst messen, wenn die Einblendung durch ist — sonst misst der Test die
      // Zwischengroesse der Animation und damit die Geschwindigkeit der Maschine.
      const box = await stableBoundingBox(buttons.nth(i));
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  });
});
