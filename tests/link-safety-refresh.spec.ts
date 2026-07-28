import { test, expect, type Page } from '@playwright/test';

/**
 * Der Auffrisch-Hinweis bei altem Listen-Bestand (Aufgabe 866c).
 *
 * Warum es diesen Test gibt: Zwischen „schützt noch" und „schützt nicht mehr"
 * liegt kein sichtbarer Unterschied — eine drei Monate alte Liste prüft genauso
 * still weiter wie eine frische, kennt die neuen Betrugsseiten aber nicht. Der
 * Hinweis ist das EINZIGE, was den Nutzer das merken lässt. Bleibt er aus (weil
 * die Alters-Rechnung kippt oder die Sitzungs-Merke zu früh greift), altert die
 * Prüfung lautlos in die Wirkungslosigkeit.
 *
 * Die Gegenrichtung ist genauso wichtig: der Hinweis darf NICHT bei jedem
 * Bildschirm erneut aufpoppen und nichts erzwingen — sonst klickt man ihn weg
 * wie jede andere Nörgelei.
 *
 * Geprüft wird:
 *   - frischer Bestand → kein Hinweis
 *   - alter Bestand → Hinweis beim Prüfen, mit dem Alter in Tagen
 *   - „Später" → weg, und es wird mit der alten Liste weitergeprüft
 *   - „Auffrischen" → lädt neu und meldet Vollzug
 *   - der Hinweis kommt nur EINMAL je Sitzung
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

type MountOptions = Parameters<
  typeof import('./link-safety-check.mount')['mountLinkSafetyCheck']
>[0];

const TOASTS = '#link-safety-check-toast-host';

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/link-safety-check.mount.ts');
    await m.mountLinkSafetyCheck(o);
  }, opts);
}

/** Lade-Zeitpunkt aus der Übersicht — ändert sich nur beim echten Auffrischen. */
async function fetchedAt(page: Page): Promise<number> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('aregoland_link_safety_lists');
    const entries = raw ? (JSON.parse(raw) as { fetchedAt: number }[]) : [];
    return entries.length > 0 ? Math.min(...entries.map(e => e.fetchedAt)) : 0;
  });
}

test.describe('Link-Sicherheitsprüfung — Auffrisch-Hinweis', () => {
  test('frischer Bestand: kein Hinweis', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true });
    await expect(page.locator(TOASTS).getByText(/Auffrischen\?/)).toHaveCount(0);
  });

  test('sechs Tage alt ist noch frisch genug (Schwelle: eine Woche)', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true, ageDays: 6 });
    await expect(page.locator(TOASTS).getByText(/Auffrischen\?/)).toHaveCount(0);
  });

  test('alter Bestand: Hinweis mit Alter, „Später" lässt weiterprüfen', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true, ageDays: 12 });

    const hint = page.locator(TOASTS).getByText('Deine Gefahren-Liste ist 12 Tage alt. Auffrischen?');
    await expect(hint).toBeVisible();

    const before = await fetchedAt(page);
    await page.locator(TOASTS).getByRole('button', { name: 'Später' }).click();
    await expect(hint).toHaveCount(0);
    expect(await fetchedAt(page)).toBe(before);

    // Und die Prüfung läuft mit dem alten Bestand ganz normal weiter.
    await expect(
      page.getByRole('link', { name: /gelistete Adresse/ }),
    ).toContainText('als gefährlich gemeldet');
  });

  test('„Auffrischen" lädt neu und meldet Vollzug', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true, ageDays: 30 });

    const before = await fetchedAt(page);
    await page.locator(TOASTS).getByRole('button', { name: 'Auffrischen' }).click();

    await expect(page.locator(TOASTS).getByText('Gefahren-Listen sind wieder frisch.')).toBeVisible();
    expect(await fetchedAt(page)).toBeGreaterThan(before);
  });

  test('der Hinweis nörgelt nicht: nur einmal je Sitzung', async ({ page }) => {
    await mount(page, { language: 'de', safetyOn: true, withLists: true, ageDays: 12 });
    await page.locator(TOASTS).getByRole('button', { name: 'Später' }).click();

    // Neu montieren = neuer Bildschirm mit Links, ohne die Sitzungs-Merke zu leeren.
    await page.evaluate(async () => {
      const m = await import('/tests/link-safety-check.mount.ts');
      await m.remountWithoutReset();
    });
    await expect(page.locator(TOASTS).getByText(/Auffrischen\?/)).toHaveCount(0);
  });
});
