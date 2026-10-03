import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Der Zeitblock-Editor (5 Day Module.md 5.10) am echt gerenderten Sheet.
 *
 * Auslöser war Support #90: unten stand ein blauer „Fertig"-Knopf, der nur
 * schließt. Er sah aus wie die Haupt-Aktion, also wurde er gedrückt — und der
 * Zeitblock wurde nie angelegt, denn das macht der unscheinbare gestrichelte
 * „+ Zeitblock hinzufügen" darüber. Seither gilt app-weit: der hervorgehobene
 * Knopf ist die Haupt-Aktion, sonst gibt es keinen (0 App Module.md 0.1.8).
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
  // (0 App Module.md 0.1.49): das „+" ist dort ein Symbol und ausdrücklich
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

// ── Ersatz-Block einer Unterbrechung (5.10.3, Deckblatt 1064) ───────────────
//
// Eine Unterbrechung ließ bisher nur ein Loch: an den Urlaubs-Tagen stand
// nichts. Jetzt trägt jeder Eintrag der „Urlaub / Auszeit"-Box das Feld
// „Stattdessen gilt" — leer wie bisher, oder ein anderer Block, der in der
// Zeit des Originals steht. Geprüft wird beides am echt gerenderten Sheet:
// vorhandenen Block wählen, und direkt an Ort und Stelle einen neuen anlegen.

const VACATION_BLOCK = {
  id: 'tb-2',
  name: 'Urlaub',
  daysOfWeek: [] as number[],   // reiner Ersatz-Block: von sich aus in keiner Woche
  startTime: '09:00',
  endTime: '12:00',
  isInterruptible: true,
  priority: 1,
  color: 'green',
  blockType: 'leisure',
};

/** Klappt den ersten Block auf und öffnet dort die „Urlaub / Auszeit"-Box. */
async function openVacationBox(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).first().click();
  await page.getByRole('button', { name: /Urlaub \/ Auszeit/ }).click();
  await page.getByRole('button', { name: 'Urlaub eintragen' }).click();
  // Die beiden Datums-Felder heißen „Erster Tag"/„Letzter Tag" — bewusst NICHT
  // „Von"/„Bis" wie das Zeitfenster darüber, sonst trüge ein Formular zweimal
  // denselben Namen (R5: die Sprachausgabe könnte sie nicht auseinanderhalten).
  await expect(page.getByLabel('Erster Tag', { exact: true })).toBeVisible();
}

/** Der zuletzt gespeicherte Stand (was der Editor an die App zurückgibt). */
async function lastSave(page: Page): Promise<Record<string, unknown>[]> {
  return await page.evaluate(() => {
    const saves = window.__tbSaves ?? [];
    return saves[saves.length - 1] as unknown as Record<string, unknown>[];
  });
}

test('Unterbrechung mit vorhandenem Block füllen', async ({ page }) => {
  await mount(page, [BLOCK, VACATION_BLOCK]);
  await openVacationBox(page);

  // Ohne Wahl bleibt es beim Loch — das ist der Bestand und muss der Vorgabewert sein.
  const feld = page.getByRole('button', { name: 'Stattdessen gilt' });
  await expect(feld).toHaveText(/Nichts/);

  await feld.click();
  await page.getByRole('menuitemradio', { name: 'Urlaub', exact: true }).click();
  await expect(feld).toHaveText(/Urlaub/);

  await page.getByRole('button', { name: 'Speichern' }).click();

  const gespeichert = await lastSave(page);
  expect(gespeichert).toHaveLength(2);
  const arbeit = gespeichert[0] as { exceptions?: { substituteBlockId?: string }[] };
  expect(arbeit.exceptions).toHaveLength(1);
  expect(arbeit.exceptions![0].substituteBlockId).toBe('tb-2');
});

test('Unterbrechung mit neuem Block füllen — er reist mit demselben Speichern mit', async ({ page }) => {
  await mount(page, [BLOCK]);
  await openVacationBox(page);

  await page.getByRole('button', { name: 'Stattdessen gilt' }).click();
  await page.getByRole('menuitemradio', { name: 'Neuen Block anlegen …' }).click();

  // Die Anlege-Form steht INNERHALB des Eintrags; ihr Name-Feld ist das mit
  // dem Beispieltext „z.B. Urlaub" (das andere „Name" gehört dem Block selbst).
  await page.getByPlaceholder('z. B. Urlaub').fill('Sommerurlaub');
  await page.getByRole('button', { name: 'Block anlegen' }).click();

  // Danach steht der frisch angelegte Block im Feld.
  await expect(page.getByRole('button', { name: 'Stattdessen gilt' })).toHaveText(/Sommerurlaub/);

  await page.getByRole('button', { name: 'Speichern' }).click();

  const gespeichert = await lastSave(page);
  expect(gespeichert).toHaveLength(2);
  const arbeit = gespeichert[0] as { exceptions?: { substituteBlockId?: string }[] };
  const neu = gespeichert[1] as { id: string; name: string; daysOfWeek: number[] };
  expect(neu.name).toBe('Sommerurlaub');
  // Ein Ersatz-Block bringt keine eigenen Wochentage mit — sonst stünde er
  // zusätzlich als eigener Block in der Woche.
  expect(neu.daysOfWeek).toEqual([]);
  expect(arbeit.exceptions![0].substituteBlockId).toBe(neu.id);
});
