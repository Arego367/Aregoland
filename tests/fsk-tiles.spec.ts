/**
 * FSK-Stufen an den Kacheln (1057d).
 *
 * Der Katalog (`Doku/Agenten/FSK-Stufen.md`) stellt „Entdecken" auf FSK 18; die
 * übrigen acht Kacheln liegen bei 0 — „Geld" seit 1354j auch: die 18 war mit
 * Art. 28 DSA begründet, der uns nach Art. 19 gar nicht bindet. Gestuft ist
 * seitdem die SPENDE in der Kachel (`money:donate`, 12), nicht die Tür; das
 * prüft `money-donation-fsk.spec.ts`. Regel 1 des Katalogs ist
 * schärfer als „gesperrt": wer die Stufe nicht hat, sieht die Funktion **gar
 * nicht** — kein grauer Knopf, kein Schloss, kein „ab 18 verfügbar". Ein Hinweis
 * weckt bei Kindern nur Begehrlichkeiten.
 *
 * Geprüft wird darum beides, sonst wäre der Test auch mit einer kaputten
 * Startseite grün:
 *   1. FSK 6  → Entdecken FEHLT, die anderen acht sind da (Geld darunter).
 *   2. FSK 18 → alle neun sind da.
 *   3. Unter 6 steht auch kein Ersatz-Text („Demnächst", „ab 18", Schloss).
 *   4. Die Startseiten-EINSTELLUNG blendet sie ebenso aus — stünden sie dort,
 *      wäre der Name weiterhin sichtbar und das Ausblenden nur halb.
 */

import { test, expect, type Page } from '@playwright/test';

/** Alle Kacheln laut `dashboard-tiles.ts`, mit ihrer Stufe aus dem Katalog. */
const TILES_FREE = ['menschen', 'calendar', 'kreis', 'diary', 'community', 'world', 'cloud', 'money'] as const;
const TILES_ADULT = ['discover'] as const;

/**
 * Identität anlegen und die App auf einer bestimmten Stufe hochfahren.
 * Aufbau wie in `seitenrand.spec.ts`: die ECHTEN Funktionen der App statt eines
 * von Hand geschriebenen localStorage-Eintrags — ein selbstgebauter hält der
 * Bootstrap für ungültig und legt still eine frische Identität an.
 */
async function openAppWithFsk(page: Page, level: number): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  // 1159: Die Fern-Stilllegung fragt an denselben Kontakt-Momenten ihren eigenen
  // Briefkasten ab. Ohne Attrappe daneben laeuft sie in denselben 404 wie der
  // Widerruf darueber — den Endpunkt gibt es (POST /identity/suspension-check),
  // nur nicht vor dem Dev-Server. Wer hier eine Attrappe braucht, braucht immer
  // beide.
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );

  await page.goto('/');
  await page.evaluate(async (lvl) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('FSK Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // Die Willkommen-Fläche hängt an `fsk.verified` — ohne `verified` läge sie
    // als `fixed inset-0` über der Startseite und verdeckte jede Messung.
    // `method: 'parent'` ist der Weg, über den ein Kind seine Stufe bekommt
    // (der Verwalter setzt 0 oder 6); die App schreibt sie nie selbst hoch.
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({
      level: lvl as 0 | 6 | 12 | 16 | 18,
      verified: true,
      verifiedAt: new Date().toISOString(),
      method: lvl >= 12 ? 'eudi' : 'parent',
    });
    // 1129b: Unter FSK 12 gehört ein Verwalter dazu — die Stufe 0/6 KOMMT von
    // ihm (`method: 'parent'`). Ohne ihn wäre das Konto in einem Zustand, den
    // es real nicht gibt, und die Haus-Kachel verschwände (ein Konto ohne
    // Verwalter kommt in kein Haus). Geprüft wird dieser Fall in
    // `space-join-guardian.spec.ts`; hier geht es um die Stufen-Kacheln.
    if (lvl < 12) {
      const { setKindStatus } = await import('/src/app/auth/identity.ts');
      setKindStatus('AC-FSK-TILES-VERWALTER');
    }
  }, level);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

test.describe('FSK-Stufen an den Kacheln (1057d)', () => {
  test('FSK 6: Entdecken ist gar nicht da, der Rest schon', async ({ page }) => {
    await openAppWithFsk(page, 6);

    for (const tile of TILES_FREE) {
      await expect(
        page.getByTestId(`dashboard-tile-${tile}`),
        `Kachel „${tile}" liegt bei Stufe 0 und muss sichtbar sein`,
      ).toBeVisible();
    }
    for (const tile of TILES_ADULT) {
      await expect(
        page.getByTestId(`dashboard-tile-${tile}`),
        `Kachel „${tile}" liegt bei 18 — sie darf bei FSK 6 NICHT im DOM stehen`,
      ).toHaveCount(0);
    }
  });

  test('FSK 18: alle neun Kacheln sind da', async ({ page }) => {
    await openAppWithFsk(page, 18);

    for (const tile of [...TILES_FREE, ...TILES_ADULT]) {
      await expect(
        page.getByTestId(`dashboard-tile-${tile}`),
        `Kachel „${tile}" muss ab 18 sichtbar sein`,
      ).toBeVisible();
    }
  });

  test('FSK 6: kein Ersatz-Hinweis auf der Startseite', async ({ page }) => {
    await openAppWithFsk(page, 6);

    // Regel 1: ausgeblendet heißt ausgeblendet — nicht „gesperrt" und nicht
    // „kommt später". Die vorhandene Ausgrau-Mechanik der Startseite
    // (`tile.disabled` + „Demnächst"-Schildchen) ist für FSK ausdrücklich
    // verboten; wer sie doch benutzt, wird hier rot.
    const body = (await page.locator('body').innerText()).toLowerCase();
    for (const wort of ['demnächst', 'ab 18', 'ab 16', 'gesperrt', 'freigeschaltet']) {
      expect(body, `„${wort}" darf auf der Startseite nicht stehen`).not.toContain(wort);
    }

    // Und keine ausgegraute Kachel: die Startseite zeigt nur volle Kacheln.
    await expect(page.locator('[data-testid^="dashboard-tile-"].opacity-50')).toHaveCount(0);
  });

  test('FSK 6: die Startseiten-Einstellung nennt Entdecken nicht, Geld schon', async ({ page }) => {
    // Zweite Stelle, an der die Namen sonst stehen blieben: die Kachel-Liste
    // unter „Startbildschirm". Wäre nur die Startseite gefiltert, hieße es dort
    // weiter „Entdecken" — das Ausblenden wäre halb und der Hinweis damit
    // wieder da.
    await page.goto('/');
    await page.evaluate(async (lvl) => {
      const m = await import('/tests/fsk-tiles.mount.ts');
      await m.mountStartScreenSettings(lvl);
    }, 6);

    const host = page.locator('#start-screen-host');
    await expect(host).toBeVisible();
    const text = (await host.innerText()).toLowerCase();

    // Die acht freien Kacheln stehen da …
    expect(text, 'Menschen gehört in die Liste').toContain('menschen');
    expect(text, 'Tagebuch gehört in die Liste').toContain('tagebuch');
    // … Geld seit 1354j ebenfalls: die Kachel liegt bei 0, gestuft ist die
    // Spende darin. Stünde sie hier nicht, wäre die Tür wieder zu.
    expect(text, 'Geld liegt bei 0 und gehört in die Liste').toContain('geld');
    // … nur der 18er nicht.
    expect(text, 'Entdecken darf unter der Stufe nicht in der Liste stehen').not.toContain('entdecken');
  });

  test('FSK 18: die Startseiten-Einstellung zeigt alle neun', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async (lvl) => {
      const m = await import('/tests/fsk-tiles.mount.ts');
      await m.mountStartScreenSettings(lvl);
    }, 18);

    const text = (await page.locator('#start-screen-host').innerText()).toLowerCase();
    expect(text, 'Geld gehört ab 18 in die Liste').toContain('geld');
    expect(text, 'Entdecken gehört ab 18 in die Liste').toContain('entdecken');
  });
});
