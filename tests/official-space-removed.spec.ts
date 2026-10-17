import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox, waitForAppCss } from './stable-box';

/**
 * Der festverdrahtete „Aregoland Official"-Raum ist aus der App raus
 * (Aufgabe 1135, auf Aras' Ansage: das Haus soll 1:1 sein wie jedes andere —
 * S11; heute konnte kein Nutzer so eines bauen).
 *
 * Warum es diesen Test gibt: Ein Ausbau lässt sich am Code leicht ansehen, die
 * FOLGEN nicht. Drei davon fallen erst vor dem Bildschirm auf, und jede wäre
 * ein echter Rückschritt:
 *
 *   1. Die Haus-Liste konnte bis jetzt gar nicht leer sein — der Sonder-Eintrag
 *      stand immer ganz oben. Jetzt kann sie es, und ein Nutzer ohne Haus darf
 *      dort nicht „Kein Haus gefunden" lesen: das ist die Antwort auf eine
 *      Suche, nicht auf einen leeren Bestand.
 *   2. Die Datenschutzerklärung hing an einem Reiter dieses Raums. Sie muss in
 *      der App erreichbar bleiben — ohne sie wäre eine Pflicht-Auskunft nur
 *      noch auf der Webseite zu finden.
 *   3. Der App-Status (Bündel-Integrität, Root-Erkennung, unsignierte Fassung)
 *      hing am selben Reiter. Er ist der einzige Ort, an dem ein herabgestufter
 *      Sicherheits-Zustand sichtbar wird — verschwände er still, wäre genau das
 *      der Fehler, den S6 verbietet.
 *
 * Dazu die Barrierefreiheits-Zusagen am neuen Hilfe-Eintrag (R5): Tap-Ziel
 * ≥ 44×44 px, Screenreader-Name, sichtbarer Fokus-Ring.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#official-removed-host';

type MountOptions = Parameters<typeof import('./official-space-removed.mount')['mountOfficialRemoved']>[0];

async function mount(page: Page, opts: MountOptions): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (o) => {
    let m: typeof import('./official-space-removed.mount');
    try {
      m = await import('/tests/official-space-removed.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountOfficialRemoved(o);
  }, opts);
  await page.waitForSelector(`${HOST} button`, { state: 'visible' });
  await waitForAppCss(page);
}

test.describe('Haus-Liste ohne den Sonder-Eintrag', () => {
  test('leerer Bestand sagt „noch kein Haus" statt „nichts gefunden"', async ({ page }) => {
    await mount(page, { screen: 'spaces' });

    const host = page.locator(HOST);
    // Der Sonder-Eintrag ist weg — kein „Aregoland"-Haus in der Liste.
    await expect(host.getByText('P2P Messenger & Social Media', { exact: false })).toHaveCount(0);

    // Und der leere Bestand hat seine eigene Antwort.
    await expect(host.getByText('Noch kein Haus')).toBeVisible();
    await expect(host.getByText('Kein Haus gefunden')).toHaveCount(0);
  });

  test('mit eigenem Haus steht dieses ganz oben — nichts davor', async ({ page }) => {
    await mount(page, { screen: 'spaces', withSpace: true });

    const host = page.locator(HOST);
    await expect(host.getByText('Mein Testhaus')).toBeVisible();
    await expect(host.getByText('Noch kein Haus')).toHaveCount(0);

    // Genau EINE Haus-Kachel: früher lief hier immer der Sonder-Eintrag mit.
    const namen = await host.locator('h3').allInnerTexts();
    expect(namen.filter((n) => n.trim().length > 0)).toEqual(['Mein Testhaus']);
  });
});

test.describe('Was am Sonder-Raum hing, hat jetzt einen gewöhnlichen Platz', () => {
  test('Hilfe → Datenschutz öffnet die Erklärung', async ({ page }) => {
    await mount(page, { screen: 'help' });

    const host = page.locator(HOST);
    const eintrag = host.getByRole('button', { name: 'Datenschutz' });
    await expect(eintrag).toBeVisible();

    // R5: Tap-Ziel und Screenreader-Name, gemessen erst wenn die Größe steht.
    const box = await stableBoundingBox(eintrag);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);

    // R5: Der Fokus ist zu sehen, bevor man klickt — als Umriss oder, seit die
    // Hilfe-Zeilen die Listen-Zeile `ListRow` sind (3295m), als ihr Ring
    // (`ring-2`, ein Schatten).
    await eintrag.focus();
    const ring = await eintrag.evaluate((el) => {
      const st = getComputedStyle(el);
      return st.outlineStyle !== 'none' ? st.outlineStyle : st.boxShadow !== 'none' ? st.boxShadow : '';
    });
    expect(ring).not.toBe('');

    await eintrag.click();
    // Erster und letzter Abschnitt der Erklärung — der Text ist wirklich da,
    // nicht nur der Kopf (der Datenschutz-Reiter zeigte genau diesen Fehler,
    // als ihm sein eigener Zweig fehlte).
    await expect(host.getByText('1. Verantwortlicher')).toBeVisible();
    await expect(host.getByText('10. Behörden und Gerichte')).toBeVisible();
    // 3375ak: the full statement is back; Aras' „Wir bauen noch“ (3303t) is its last section.
    await expect(host.getByText('12. Wir bauen noch')).toBeVisible();
  });

  test('Hilfe → Sicherheit zeigt den App-Status', async ({ page }) => {
    await mount(page, { screen: 'help' });

    const host = page.locator(HOST);
    await host.getByRole('button', { name: 'Sicherheit' }).click();

    // Der Block trägt seinen eigenen Namen für die Sprachausgabe (R5) und
    // nennt den Stand der App — ohne ihn gäbe es keine Fläche mehr, auf der
    // ein herabgestufter Zustand auffiele (S6).
    await expect(host.getByRole('group', { name: 'App-Status und Sicherheits-Übersicht' })).toBeVisible();
    await expect(host.getByText('App-Status', { exact: true })).toBeVisible();
  });
});
