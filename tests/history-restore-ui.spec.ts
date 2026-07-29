import { test, expect } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Aufgabe 901 — die Rückhol-Frage steht IM CHAT, nicht als freischwebende
 * Meldung (Aras, 876j).
 *
 * Geprüft am ECHT gemounteten `ChatScreen`:
 *  - Die Frage erscheint im Chat mit genau dieser Person, mit Ja UND Nein.
 *  - Nichts tun IST das Nein: solange niemand tippt, ist nichts erteilt.
 *  - „Nein" nimmt die Frage weg und erteilt NICHTS.
 *  - „Ja" erteilt genau diese eine Anfrage.
 *  - EAA: beide Knöpfe mindestens 44×44 px, mit vorlesbarem Namen, der die
 *    Handlung beschreibt (die Aufschrift „Nein" allein sagt nichts).
 */

async function mount(page: import('@playwright/test').Page) {
  return await page.evaluate(async () => {
    let m: typeof import('./history-restore-ui.mount');
    try {
      m = await import('/tests/history-restore-ui.mount.ts');
    } catch (e) {
      // Gegen einen Dev-Server aus einem FREMDEN Arbeitsordner schützt
      // tests/assert-own-dev-server.ts (globalSetup). Dieser Zweig fängt den
      // Rest: fehlt der Mount-Helfer, liefert der SPA-Fallback index.html mit
      // HTTP 200 und der Import platzt erst beim Auswerten als text/html.
      throw new Error('Mount-Helfer nicht ladbar. Ursprung: ' + String(e));
    }
    return await m.mountRestoreChat();
  });
}

function readState(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const m = await import('/tests/history-restore-ui.mount.ts');
    return m.readRestoreState();
  });
}

test('Rückhol-Frage steht im Chat und braucht ein ausdrückliches Ja', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    // Dev-Server-Artefakt (siehe app-runtime.spec.ts) — kein echter Fehler.
    if (String(e).includes('ServiceWorker')) return;
    errors.push(String(e));
  });
  await page.goto('/');

  const mounted = await mount(page);
  expect(mounted.mounted, 'Chat gemountet').toBe(true);
  expect(mounted.hasRequest, 'Frage liegt vor').toBe(true);

  const allow = page.getByRole('button', { name: /darf euren gemeinsamen Verlauf zurückholen/ });
  const deny = page.getByRole('button', { name: /bekommt euren Verlauf nicht/ });
  await expect(allow, 'Ja-Knopf steht im Chat').toBeVisible();
  await expect(deny, 'Nein-Knopf steht im Chat').toBeVisible();
  await expect(page.getByText('Verlauf zurückholen?')).toBeVisible();
  await expect(page.getByText(/Anna scheint ein neues Gerät zu haben/)).toBeVisible();

  // Nichts tun = nichts erteilt.
  expect(await readState(page)).toEqual({ open: true, granted: false });

  // EAA: Touch-Ziel >= 44x44 px. Über stableBoundingBox, sonst misst der Test
  // eine Zwischengröße (App-CSS noch nicht da / laufende Animation).
  for (const [label, locator] of [['Ja', allow], ['Nein', deny]] as const) {
    const box = await stableBoundingBox(locator);
    expect(box, `${label}: messbar`).not.toBeNull();
    expect(box!.height, `${label}: Höhe >= 44 px`).toBeGreaterThanOrEqual(44);
    expect(box!.width, `${label}: Breite >= 44 px`).toBeGreaterThanOrEqual(44);
  }

  // „Nein" — Frage weg, nichts erteilt.
  await deny.click();
  await expect(deny).toBeHidden();
  expect(await readState(page)).toEqual({ open: false, granted: false });

  // Und noch einmal mit „Ja": jetzt liegt genau dieser eine Auftrag bereit.
  await mount(page);
  const allow2 = page.getByRole('button', { name: /darf euren gemeinsamen Verlauf zurückholen/ });
  await expect(allow2).toBeVisible();
  await allow2.click();
  await expect(allow2).toBeHidden();
  expect(await readState(page)).toEqual({ open: false, granted: true });

  expect(errors, 'keine Laufzeit-Fehler beim Rendern').toEqual([]);
});
