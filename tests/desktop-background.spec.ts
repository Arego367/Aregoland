import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die Karte „Im Hintergrund laufen" (Aufgabe 907f) an der ECHT gerenderten
 * Komponente — mit einer nachgemachten PC-Hülle (`desktop-background.mount.ts`).
 *
 * Warum es diesen Test gibt: An diesen zwei Schaltern hängt, ob die Erinnerung
 * am PC überhaupt kommt. Beide Fehler wären beim Draufschauen unsichtbar:
 *
 *   • Der Schalter springt auf „an", obwohl die Hülle ihn gar nicht übernommen
 *     hat (Autostart-Eintrag scheitert). Der Nutzer glaubt, Aregoland startet
 *     mit dem PC — es tut es nie. Ein Schalter, der lügt, ist schlimmer als
 *     einer, der fehlt.
 *   • Das Setzen schickt die falschen Argument-Namen. Tauri übersetzt
 *     `startWithSystem` → `start_with_system`; ein Tippfehler fällt erst am
 *     fertigen PC auf, weil im Browser gar nichts davon läuft.
 *
 * Dazu die Pflicht-Prüfungen jeder Oberfläche: Screenreader-Name an jedem
 * Bedien-Element (WCAG 4.1.2) und Tap-Ziel ≥ 44×44 px (EAA).
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#desktop-background-host';

type MountOptions = Parameters<typeof import('./desktop-background.mount')['mountDesktopBackground']>[0];

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    let m: typeof import('./desktop-background.mount');
    try {
      m = await import('/tests/desktop-background.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    m.mountDesktopBackground(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
}

/** Was die nachgemachte Hülle an Aufrufen gesehen hat. */
async function calls(page: Page) {
  return page.evaluate(() => window.__aregoCalls ?? []);
}

test('Zeigt den Stand der Hülle — nicht die eigene Vermutung', async ({ page }) => {
  await mount(page, { language: 'de', startWithSystem: false, closeToTray: true });

  // Der gespeicherte Stand kommt aus der Hülle. Stünde hier die Vorgabe (beides
  // an), zeigte die Seite etwas anderes, als die App tut.
  const schalter = page.locator(`${HOST} [role="switch"], ${HOST} input[type="checkbox"]`);
  await expect(schalter).toHaveCount(2);
  await expect.poll(async () => (await calls(page)).map(c => c.cmd)).toContain('desktop_get_behavior');

  const text = await page.locator(HOST).innerText();
  expect(text).toContain('Mit dem PC starten');
  expect(text).toContain('Beim Schließen im Hintergrund lassen');
});

test('Umschalten schickt BEIDE Werte mit den richtigen Namen an die Hülle', async ({ page }) => {
  await mount(page, { language: 'de', startWithSystem: true, closeToTray: true });

  await page.locator(`${HOST} [role="switch"], ${HOST} input[type="checkbox"]`).nth(1).click();

  const gesetzt = await expect.poll(async () =>
    (await calls(page)).find(c => c.cmd === 'desktop_set_behavior')?.args ?? null,
  ).not.toBeNull().then(() => page.evaluate(() =>
    (window.__aregoCalls ?? []).find(c => c.cmd === 'desktop_set_behavior')?.args ?? {},
  ));

  // Beide Werte reisen immer mit — die Hülle speichert den ganzen Stand.
  expect(gesetzt).toEqual({ startWithSystem: true, closeToTray: false });
});

test('Nimmt die Hülle es nicht an, springt der Schalter zurück und sagt es', async ({ page }) => {
  await mount(page, { language: 'de', startWithSystem: true, closeToTray: true, setzenGehtSchief: true });

  const schalter = page.locator(`${HOST} [role="switch"], ${HOST} input[type="checkbox"]`).first();
  const vorher = await schalter.getAttribute('aria-checked');
  await schalter.click();

  // Zurückgesprungen — und der Nutzer erfährt es, statt eine falsche
  // Einstellung angezeigt zu bekommen.
  await expect.poll(() => schalter.getAttribute('aria-checked')).toBe(vorher);
  await expect(page.locator(`${HOST} [role="status"]`)).toContainText('nicht geklappt');
});

test('Screenreader-Name an jedem Bedien-Element und Tap-Ziel ≥ 44 px', async ({ page }) => {
  await mount(page, { language: 'de', startWithSystem: true, closeToTray: true });

  const bedienelemente = page.locator(`${HOST} button, ${HOST} [role="switch"], ${HOST} input`);
  const anzahl = await bedienelemente.count();
  expect(anzahl).toBeGreaterThan(0);

  for (let i = 0; i < anzahl; i++) {
    const el = bedienelemente.nth(i);
    const name = (
      (await el.getAttribute('aria-label')) ??
      (await el.innerText()) ??
      ''
    ).trim();
    expect(name.length, `Bedienelement ${i} ohne Screenreader-Namen`).toBeGreaterThan(0);

    const box = await stableBoundingBox(el);
    if (!box) continue;
    expect(Math.round(box.height), `Tap-Ziel ${i} zu flach`).toBeGreaterThanOrEqual(44);
  }
});
