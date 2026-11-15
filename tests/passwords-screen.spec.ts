import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * 4873 (0.1.120): on a wide window an opened entry, card or form stands as a
 * column of the Tresor (a named region), on a narrow one as today's dialog.
 */
function pane(page: Page, name?: string): Locator {
  return name
    ? page.getByRole('dialog', { name }).or(page.getByRole('region', { name }))
    : page.getByRole('dialog').or(page.locator('[data-column-window]'));
}


/**
 * Der Passwort-Tresor (597, `Tresor-597.html`) an der echt gerenderten Oberfläche.
 *
 * Geprüft wird:
 *   - Liste: Filter mit Anzahl, Suche, der laufende Code in der Zeile
 *   - Eintrag: Passwort verborgen, Auge zeigt es; der große Code ist DERSELBE,
 *     den RFC 6238 für diesen Schlüssel jetzt ergibt
 *   - Formular: Name ist Pflicht (Absage am Feld), Würfeln trägt ein sichtbares
 *     Passwort ein, Speichern legt ab
 *   - Schlüssel eintippen: Leerzeichen egal, ein falsches Zeichen wird abgesagt
 *   - Löschen fragt zweimal
 */

const MODUL = '/tests/passwords-screen.mount.ts';

async function mount(page: Page, opts: { secondGithub?: boolean } = {}): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([m, o]) => {
    const mod = await import(m);
    await mod.mountPasswords(o);
  }, [MODUL, opts] as const);
}

const host = (page: Page) => page.locator('#passwords-host');

/** 597cl: the filter is a menu behind the icon button in the bar. */
async function pickFilter(page: Page, name: string): Promise<void> {
  await host(page).getByRole('button', { name: /^Filter: / }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

/** 597cl: the magnifier opens the search row in the bar's place. */
async function search(page: Page, q: string): Promise<void> {
  if (!(await host(page).getByRole('searchbox').count())) await host(page).getByRole('button', { name: 'Suchen' }).click();
  await host(page).getByRole('searchbox').fill(q);
}

test.describe('Tresor', () => {
  test('Liste: Filter, Suche, Code in der Zeile', async ({ page }) => {
    await mount(page);
    await expect(host(page).getByRole('button', { name: 'Filter: Alle' })).toBeVisible();
    // 597j: Ausfüllen ist Android-Sache — im Browser steht weder der Hinweis noch die Karte.
    await expect(host(page).getByText('Direkt in anderen Apps ausfüllen.')).toHaveCount(0);
    await pickFilter(page, '2FA-Codes');
    await expect(host(page).getByRole('button', { name: 'Filter: 2FA-Codes' })).toBeVisible();
    await expect(host(page).locator('li')).toHaveCount(1);
    await expect(host(page).locator('li')).toContainText('GitHub');
    await pickFilter(page, 'Alle');
    await search(page, 'sparkasse.de');
    await expect(host(page).locator('li')).toHaveCount(1);
    await expect(host(page).locator('li')).toContainText('Sparkasse');
    await search(page, 'gibtsnicht');
    await expect(host(page).getByText('Nichts gefunden für „gibtsnicht“.')).toBeVisible();
    await host(page).getByRole('button', { name: 'Schließen' }).click();
    await expect(host(page).getByRole('searchbox')).toHaveCount(0);
    await expect(host(page).getByRole('button', { name: /^Code für GitHub kopieren: / })).toBeVisible();
    // Aras, 597at: kein eigener Knopf „Kopieren" mehr neben dem Code — der Code selbst kopiert.
    await expect(host(page).locator('li', { hasText: 'GitHub' }).getByRole('button', { name: /kopieren$/ })).toHaveCount(0);
    await expect(host(page).locator('li', { hasText: 'GitHub' })).not.toContainText('Kopieren');
    // Die Code-Reihe steht unter dem Namen, nicht daneben.
    const nameBox = await host(page).locator('li', { hasText: 'GitHub' }).getByText('GitHub', { exact: true }).boundingBox();
    const codeButton = host(page).getByRole('button', { name: /^Code für GitHub kopieren: / });
    const codeBox = await codeButton.boundingBox();
    expect(codeBox!.y).toBeGreaterThan(nameBox!.y + nameBox!.height - 1);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await codeButton.click();
    // 3642z: the mount waits for the core's cards module, by then the app
    // behind it has its own toast host too (as in password-parts.spec.ts).
    await expect(page.getByText('Code für GitHub kopiert').locator('visible=true').first()).toBeVisible();
  });

  test('Zeile: nur der Name, das Konto nur bei gleichem Namen (597x)', async ({ page }) => {
    await mount(page);
    await expect(host(page).locator('li', { hasText: 'Sparkasse' })).not.toContainText('aras.w');
    await expect(host(page).locator('li', { hasText: 'GitHub' })).not.toContainText('aras-wilkat');
    await mount(page, { secondGithub: true });
    await expect(host(page).locator('li', { hasText: 'work-account' })).toHaveCount(1);
    await expect(host(page).locator('li', { hasText: 'aras-wilkat' })).toHaveCount(1);
    await expect(host(page).locator('li', { hasText: 'Sparkasse' })).not.toContainText('aras.w');
  });

  test('Eintrag: Passwort verborgen, Code stimmt mit RFC 6238', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: /^GitHub/ }).first().click();
    const dialog = pane(page);
    await expect(dialog.getByText('v9#Qe2!mTz7Lr4xW')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Passwort anzeigen' }).click();
    await expect(dialog.getByText('v9#Qe2!mTz7Lr4xW')).toBeVisible();
    const group = dialog.getByRole('group', { name: '2FA-Code für GitHub' });
    await expect(group).toContainText(/noch \d+ s/);
    const shown = (await group.locator('p').first().locator('[aria-hidden="true"]').textContent())?.replace(/\s/g, '');
    const want = await page.evaluate(async (m) => (await import(m)).expectedCode(), MODUL);
    // Am Rand eines 30-s-Fensters kann der Code gerade gewechselt haben.
    const again = await page.evaluate(async (m) => (await import(m)).expectedCode(), MODUL);
    expect([want, again]).toContain(shown);
  });

  test('Formular: Name Pflicht, Würfeln, Speichern', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: 'Neu' }).click();
    await page.getByRole('button', { name: /Neues Passwort/ }).click();
    const form = pane(page, 'Neuer Eintrag');
    await form.getByRole('button', { name: 'Speichern' }).click();
    await expect(form.getByText('Gib dem Eintrag einen Namen.')).toBeVisible();
    await form.getByLabel('Name', { exact: true }).fill('Posteo');
    await form.getByRole('button', { name: 'Passwort würfeln' }).click();
    await page.getByRole('button', { name: 'Übernehmen' }).click();
    const pw = form.getByLabel('Passwort', { exact: true });
    await expect(pw).toHaveAttribute('type', 'text');
    expect((await pw.inputValue()).length).toBe(20);
    await form.getByRole('button', { name: 'Speichern' }).click();
    const names = await page.evaluate(async (m) => (await import(m)).names(), MODUL);
    expect(names).toEqual(['GitHub', 'Posteo', 'Sparkasse']);
  });

  test('Schlüssel eintippen: Leerzeichen egal, falsches Zeichen abgesagt', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: 'Neu' }).click();
    await page.getByRole('button', { name: /Schlüssel eintippen/ }).click();
    const sheet = pane(page);
    await sheet.getByLabel('Dienst').fill('Hetzner');
    await sheet.getByLabel('Schlüssel').fill('JBSW Y3DP EHPK 3PX1');
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    await expect(sheet.getByText(/kein gültiger Schlüssel/)).toBeVisible();
    await sheet.getByLabel('Schlüssel').fill('jbsw y3dp ehpk 3pxp');
    await sheet.getByRole('button', { name: 'Speichern' }).click();
    await pickFilter(page, '2FA-Codes');
    await expect(host(page).locator('li')).toHaveCount(2);
  });

  test('Löschen fragt zweimal', async ({ page }) => {
    await mount(page);
    await host(page).getByRole('button', { name: /^Sparkasse/ }).first().click();
    await pane(page).getByRole('button', { name: 'Bearbeiten' }).click();
    const form = pane(page, 'Eintrag bearbeiten');
    await form.getByRole('button', { name: 'Löschen' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Löschen' }).click();
    const names1 = await page.evaluate(async (m) => (await import(m)).names(), MODUL);
    expect(names1).toEqual(['GitHub', 'Sparkasse']);
    await page.getByRole('alertdialog').getByRole('button', { name: /löschen/i }).last().click();
    await expect.poll(async () => page.evaluate(async (m) => (await import(m)).names(), MODUL)).toEqual(['GitHub']);
  });

  test('Die Kachel „Tresor“ führt in den Tresor (F1, 597l)', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(
      () => !!localStorage.getItem('aregoland_identity') && !!localStorage.getItem('aregoland_fsk'),
      null,
      { timeout: 20_000 },
    );
    await page.evaluate(() => {
      localStorage.setItem('aregoland_fsk', JSON.stringify({
        level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi', eudiHash: 'tresor-test',
      }));
    });
    await page.reload();
    const tile = page.getByTestId('dashboard-tile-passwords');
    await expect(tile).toContainText('Tresor');
    await tile.click();
    await expect(page.getByRole('heading', { name: 'Tresor' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Neu' })).toBeVisible();
  });
});
