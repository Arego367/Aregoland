import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Der Zeitblock-Editor (5 Alltag Modul.md 5.10) am echt gerenderten Sheet.
 *
 * Auslöser war Support #90: unten stand ein blauer „Fertig"-Knopf, der nur
 * schließt. Er sah aus wie die Haupt-Aktion, also wurde er gedrückt — und der
 * Zeitblock wurde nie angelegt, denn das macht der unscheinbare gestrichelte
 * „+ Zeitblock hinzufügen" darüber. Seither gilt app-weit: der hervorgehobene
 * Knopf ist die Haupt-Aktion, sonst gibt es keinen (0 App Modul.md 0.1.8).
 *
 * Geprüft wird darum:
 *   - unten steht KEIN Knopf mehr, der bloß schließt
 *   - der Weg zum Anlegen ist da und ist der einzige „+"-Weg
 *   - geschlossen wird über das X im Kopf: Screenreader-Name, 44×44 px (EAA),
 *     mit der Tastatur erreichbar und per Enter auslösbar
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const BLOCK = {
  id: 'tb-1',
  name: 'Schule',
  daysOfWeek: [0, 1, 2, 3, 4],
  startTime: '08:00',
  endTime: '13:00',
  isInterruptible: false,
  priority: 0,
  color: 'blue',
  blockType: 'school',
};

async function mount(page: Page, blocks: unknown[]): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (b) => {
    let m: typeof import('./time-block-editor.mount');
    try {
      m = await import('/tests/time-block-editor.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig bleibt als
      // lokales Netz: fehlt der Mount-Helfer, liefert der SPA-Fallback
      // index.html mit HTTP 200, und der Import platzt erst beim Auswerten.
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountTimeBlockEditor(b as never);
  }, blocks);
  await expect(page.getByRole('heading', { name: 'Zeitblöcke' })).toBeVisible();
}

test('kein Fuß-Knopf, der nur schließt', async ({ page }) => {
  await mount(page, [BLOCK]);

  // Beschriftete Knöpfe „Fertig"/„Schließen" darf es im Sheet nicht geben.
  // Gesucht wird über den SICHTBAREN Text — das X im Kopf trägt „Schließen"
  // nur als Screenreader-Namen und ist genau der gewollte Weg raus.
  // Das Sheet hängt in einem Portal am body, nicht im Mount-Knoten.
  const beschriftet = page.getByRole('dialog').locator('button')
    .filter({ hasText: /^\s*(Fertig|Schließen)\s*$/ });
  await expect(beschriftet).toHaveCount(0);
});

test('Anlegen bleibt der eine sichtbare Weg', async ({ page }) => {
  await mount(page, [BLOCK]);

  // Der gestrichelte Anlege-Knopf kommt seit dem Auszug aus dem Baustein
  // (0 App Modul.md 0.1.49): das „+" ist dort ein Symbol und ausdrücklich
  // `aria-hidden`, der Screenreader-Name ist das nackte Label. Darum steht hier
  // kein „+" mehr — und `exact`, damit die Suche nicht auch den Knopf UNTEN im
  // Anlege-Formular trifft, der weiterhin „+ Zeitblock hinzufügen" heißt.
  const add = page.getByRole('button', { name: 'Zeitblock hinzufügen', exact: true });
  await expect(add).toBeVisible();

  // Er klappt die Anlege-Form auf — der Weg führt also wirklich zum Ziel.
  await add.click();

  // Gesucht wird über die SICHTBARE Beschriftung „Name". Der Beispieltext
  // („z.B. Arbeit, Pilates, Schule…") ist seit 0.1.37 nur noch Platzhalter und
  // nicht mehr die Beschriftung — daran suchte dieser Test vorher und fand
  // nichts mehr. Ein Feld „Name" hat aber auch der aufgeklappte Editor eines
  // bestehenden Blocks, darum eng auf die Anlege-Karte eingegrenzt: sie ist der
  // innerste Kasten, der die Überschrift „Zeitblock hinzufügen" UND den Knopf
  // trägt, der den Block wirklich anlegt.
  const anlegeForm = page.getByRole('dialog').locator('div')
    .filter({ has: page.getByText('Zeitblock hinzufügen', { exact: true }) })
    .filter({ has: page.getByRole('button', { name: '+ Zeitblock hinzufügen' }) })
    .last();
  await expect(anlegeForm.getByLabel('Name', { exact: true })).toBeVisible();
});

test('Schließen über das X im Kopf — Name, Tap-Ziel, Tastatur', async ({ page }) => {
  await mount(page, [BLOCK]);

  const close = page.getByRole('button', { name: 'Schließen' });
  await expect(close).toBeVisible();

  // EAA: Tap-Ziel mindestens 44×44 px. Erst messen, wenn das Sheet steht —
  // die Einfahr-Animation liefert sonst Zwischen-Größen.
  const box = await stableBoundingBox(close);
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // WCAG 2.1.1: mit der Tastatur erreichbar und auslösbar.
  await close.focus();
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('closed')).toHaveText('ja');
});
