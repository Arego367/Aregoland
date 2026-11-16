/**
 * FSK-Stufen an den Kacheln (1057d).
 *
 * Der Katalog (`fsk-catalog.ts`) stellt „Entdecken" auf FSK 18; die
 * übrigen acht Kacheln liegen bei 0 — „Geld" seit 1354j auch: die 18 war mit
 * Art. 28 DSA begründet, der uns nach Art. 19 gar nicht bindet. Seit 2948g
 * hat auch die Spende darin keine Stufe mehr (Aras: wer spenden will, darf es;
 * Card 9.6). Regel 1 des Katalogs ist
 * schärfer als „gesperrt": wer die Stufe nicht hat, sieht die Funktion **gar
 * nicht** — kein grauer Knopf, kein Schloss, kein „ab 18 verfügbar". Ein Hinweis
 * weckt bei Kindern nur Begehrlichkeiten.
 *
 * Geprüft wird darum beides, sonst wäre der Test auch mit einer kaputten
 * Startseite grün:
 *   1. FSK 6  → Entdecken FEHLT, die anderen acht sind da (Geld darunter).
 *   2. FSK 18 → alle elf sind da.
 *   3. Unter 6 steht auch kein Ersatz-Text („Demnächst", „ab 18", Schloss).
 *   4. Die Startseiten-EINSTELLUNG blendet sie ebenso aus — stünden sie dort,
 *      wäre der Name weiterhin sichtbar und das Ausblenden nur halb.
 *
 * 2942j: The tile lists are no longer written down here — they are read from
 * the app itself (`DASHBOARD_TILE_DEFAULT_ORDER` + the `tile:*` levels in
 * `fsk-catalog.ts`), so a new tile or a changed level is checked without
 * touching this file. Further cases: the guardian's world lever, the hidden
 * house tile, and the other ways onto a tile screen (start-screen setting,
 * remembered spot) that must respect the same gate.
 */

import { test, expect, type Page } from '@playwright/test';

/**
 * All tiles from `dashboard-tiles.ts`, split by their level in the catalogue:
 * `shown` reaches `level`, `hidden` does not. Read inside the page (the app's
 * own modules, as served by Vite), so this test never carries its own copy.
 */
async function catalogueTiles(page: Page, level: number): Promise<{ shown: string[]; hidden: string[] }> {
  return page.evaluate(async (lvl) => {
    const { DASHBOARD_TILE_DEFAULT_ORDER } = await import('/src/app/lib/dashboard-tiles.ts');
    const { FSK_REQUIRED } = await import('/src/app/lib/fsk-catalog.ts');
    const shown: string[] = [];
    const hidden: string[] = [];
    for (const id of DASHBOARD_TILE_DEFAULT_ORDER) {
      // Same default as `hasFskFor`: a tile missing from the catalogue is 18.
      const needed = FSK_REQUIRED[`tile:${id}`] ?? 18;
      (lvl >= needed ? shown : hidden).push(id);
    }
    return { shown, hidden };
  }, level);
}

/** Extra state written before the app comes up the second time. */
interface AppSetup {
  /** Under FSK 12 no guardian is linked (the house tile then has to go). */
  noGuardian?: boolean;
  /** The guardian's world lever for a child under 12 (694). */
  worldMode?: 'on' | 'limited' | 'off';
  /** Saved start-screen setting. */
  startScreen?: string;
  /** Remembered spot from before a rebuild (`ui-restore`). */
  spot?: string;
}

/**
 * Identität anlegen und die App auf einer bestimmten Stufe hochfahren.
 * Aufbau wie in `seitenrand.spec.ts`: die ECHTEN Funktionen der App statt eines
 * von Hand geschriebenen localStorage-Eintrags — ein selbstgebauter hält der
 * Bootstrap für ungültig und legt still eine frische Identität an.
 */
async function openAppWithFsk(page: Page, level: number, setup: AppSetup = {}): Promise<void> {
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
  await page.evaluate(async ({ lvl, setup }) => {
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
    if (lvl < 12 && !setup.noGuardian) {
      const { setKindStatus } = await import('/src/app/auth/identity.ts');
      setKindStatus('AC-FSK-TILES-VERWALTER');
    }
    const { writeLocal } = await import('/src/app/lib/local-store.ts');
    if (setup.worldMode) {
      const { CHILD_WORLD_MODE_KEY } = await import('/src/app/lib/child-lock.ts');
      writeLocal(CHILD_WORLD_MODE_KEY, setup.worldMode);
    }
    if (setup.startScreen) {
      const { START_SCREEN_KEY } = await import('/src/app/lib/start-screen.ts');
      writeLocal(START_SCREEN_KEY, setup.startScreen);
    }
    if (setup.spot) {
      const { rememberScreen } = await import('/src/app/lib/ui-restore.ts');
      rememberScreen({ screen: setup.spot });
    }
  }, { lvl: level, setup });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

test.describe('FSK-Stufen an den Kacheln (1057d)', () => {
  test('FSK 6: Entdecken ist gar nicht da, der Rest schon', async ({ page }) => {
    await openAppWithFsk(page, 6);
    const { shown, hidden } = await catalogueTiles(page, 6);
    expect(hidden.length, 'at FSK 6 at least one tile (Discover) is above the level').toBeGreaterThan(0);

    for (const tile of shown) {
      await expect(
        page.getByTestId(`dashboard-tile-${tile}`),
        `Kachel „${tile}" liegt bei Stufe 0 und muss sichtbar sein`,
      ).toBeVisible();
    }
    for (const tile of hidden) {
      await expect(
        page.getByTestId(`dashboard-tile-${tile}`),
        `Kachel „${tile}" liegt über 6 — sie darf bei FSK 6 NICHT im DOM stehen`,
      ).toHaveCount(0);
    }
  });

  test('FSK 18: alle elf Kacheln sind da', async ({ page }) => {
    await openAppWithFsk(page, 18);
    const { shown, hidden } = await catalogueTiles(page, 18);
    expect(hidden, 'no tile lies above 18').toEqual([]);

    for (const tile of shown) {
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

    // 4937l: the start-view choice („App öffnet mit") is a selection field;
    // its opened list must not offer Entdecken either.
    await host.locator('#start-screen-field').click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    expect((await menu.innerText()).toLowerCase(), 'Entdecken steht nicht zur Wahl als Start').not.toContain('entdecken');
  });

  test('FSK 18: die Startseiten-Einstellung zeigt alle elf', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async (lvl) => {
      const m = await import('/tests/fsk-tiles.mount.ts');
      await m.mountStartScreenSettings(lvl);
    }, 18);

    const text = (await page.locator('#start-screen-host').innerText()).toLowerCase();
    expect(text, 'Geld gehört ab 18 in die Liste').toContain('geld');
    expect(text, 'Entdecken gehört ab 18 in die Liste').toContain('entdecken');
  });
  test('FSK 6, Welt vom Verwalter aus: Welt-Kachel und Welt-Start fehlen', async ({ page }) => {
    // 694 + 2942j: the lever hides the tile AND blocks every other way onto
    // the screen — here the saved start screen.
    await openAppWithFsk(page, 6, { worldMode: 'off', startScreen: 'world' });

    await expect(page.getByTestId('dashboard-tile-world')).toHaveCount(0);
    await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.screen)).toBe('dashboard');
  });

  test('FSK 6 ohne Verwalter und ohne Haus: Haus fehlt auf der Startseite und in der Einstellung', async ({ page }) => {
    // 1129b: a door that leads nowhere is not shown — on the start page and in
    // the settings list alike (2942j: both read the same gate).
    await openAppWithFsk(page, 6, { noGuardian: true });
    await expect(page.getByTestId('dashboard-tile-community')).toHaveCount(0);

    await page.evaluate(async () => {
      // The mount helper writes its own identity (with guardian under 12), so
      // the guardian-less case is set up by hand here.
      const m = await import('/tests/fsk-tiles.mount.ts');
      await m.mountStartScreenSettings(6);
      const raw = localStorage.getItem('aregoland_identity');
      const id = raw ? JSON.parse(raw) : {};
      delete id.guardians;
      id.is_child = false;
      localStorage.setItem('aregoland_identity', JSON.stringify(id));
      window.dispatchEvent(new Event('aregoland-profile-updated'));
      await new Promise((r) => setTimeout(r, 150));
    });
    const host = page.locator('#start-screen-host');
    await expect(host.getByText('Haus', { exact: true })).toHaveCount(0);
  });

  test('FSK 6: Entdecken als Start-Bildschirm führt auf die Startseite', async ({ page }) => {
    // 1057d/2942j: a saved start screen above the level (set before a level
    // drop, or synced from elsewhere) does not get past the gate.
    await openAppWithFsk(page, 6, { startScreen: 'discover' });
    expect(await page.evaluate(() => document.documentElement.dataset.screen)).toBe('dashboard');
    await expect(page.getByTestId('dashboard-tile-discover')).toHaveCount(0);
  });

  test('FSK 6: eine gemerkte Stelle auf Entdecken führt auf die Startseite', async ({ page }) => {
    // 2942j: the remembered spot (Support #91) was written at a higher level;
    // restoring it must not open a screen this account does not get.
    await openAppWithFsk(page, 6, { spot: 'discover' });
    // The spot is applied one macrotask after the start effect.
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => document.documentElement.dataset.screen)).toBe('dashboard');
  });
});
