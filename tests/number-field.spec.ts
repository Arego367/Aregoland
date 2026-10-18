import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Das kanonische Zahlen-Feld aus `0 App Module.md` 0.1.31 — der Baustein, der
 * das native `<input type="number">` ablöst.
 *
 * Warum es diesen Test gibt: Der Schaden ist genau die Sorte, die man am Code
 * nicht sieht. Beim nativen Feld räumte der BROWSER den getippten Wert auf,
 * bevor der Baustein ihn sah — ob „2,50" eingebbar war, entschied damit die
 * Sprache des Browsers und nicht die eingestellte App-Sprache, die den
 * Platzhalter „2,50" hinschreibt. Passte beides nicht zusammen, wurde aus
 * „2,50" still „250": ein Zahlendreher, der beim Geld unter jeder Obergrenze
 * durchrutschte und so gespeichert wurde. Dazu verstellten Mausrad und
 * Pfeiltasten den Wert, solange das Feld den Fokus hatte — in einem scrollbaren
 * Bogen unbemerkt. Beides sieht man dem JSX nicht an; nur der echt gerenderte
 * Baustein zeigt es.
 *
 * Geprüft wird am gerenderten Baustein:
 *   - es ist KEIN natives Zahlen-Feld (kein `type="number"`, kein `spinbutton`)
 *   - „2,50" bleibt 2,5 — der Browser läuft hier auf Englisch, das Feld nicht
 *   - Punkt und Komma gelten beide als Trenner
 *   - ohne `decimal` kommt gar kein Trenner ins Feld
 *   - Mausrad über dem fokussierten Feld verstellt den Wert NICHT             → der zweite Schaden
 *   - Pfeil hoch/runter verstellen den Wert NICHT                             → WCAG 3.2.2
 *   - angezeigt wird im Trenner der APP-Sprache (de „2,5" / en „2.5")
 *   - `min` ≥ 0 nimmt kein Minus an, leeres Feld meldet `null`
 *   - Beschriftung, Antipp-Größe ≥ 44 px, sichtbarer Fokus                    → EAA
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#number-field-test-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/number-field.mount.ts');
    await m.mountNumberFields();
  });
  await page.locator(HOST).getByLabel('Betrag in Euro').waitFor();
}

/** Was der Baustein wirklich nach außen gemeldet hat. */
async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/number-field.mount.ts');
    return m.readFired();
  });
}

async function setLanguage(page: Page, lng: string): Promise<void> {
  await page.evaluate(async (l) => {
    const m = await import('/tests/number-field.mount.ts');
    await m.setLanguage(l);
  }, lng);
}

test.describe('Zahlen-Feld (0.1.31)', () => {
  test.beforeEach(async ({ page }) => {
    await mount(page);
  });

  test('kein natives Zahlen-Feld', async ({ page }) => {
    const host = page.locator(HOST);

    // Kein `type="number"` — sonst gehört die Deutung wieder dem Browser.
    expect(await host.locator('input[type="number"]').count()).toBe(0);
    await expect(host.getByLabel('Betrag in Euro')).toHaveAttribute('type', 'text');

    // Für Hilfstechnik ein Textfeld mit Namen, KEIN `spinbutton`: Grenzen sagt
    // die Hilfszeile des Aufrufers, nicht das Feld.
    expect(await host.getByRole('spinbutton').count()).toBe(0);
    expect(await host.getByRole('textbox').count()).toBe(6);

    // Die Bildschirm-Tastatur richtet sich nach `decimal`.
    await expect(host.getByLabel('Betrag in Euro')).toHaveAttribute('inputmode', 'decimal');
    await expect(host.getByLabel('Anzahl')).toHaveAttribute('inputmode', 'numeric');
  });

  test('„2,50" bleibt 2,50 — auch wenn der Browser Englisch spricht', async ({ page }) => {
    const amount = page.locator(HOST).getByLabel('Betrag in Euro');
    await amount.click();
    await amount.pressSequentially('2,50');

    // Der getippte Text bleibt stehen (niemand fasst ihn während des Tippens an)…
    await expect(amount).toHaveValue('2,50');
    // …und nach außen geht 2,5 — NICHT 250.
    expect(await fired(page)).toContain('amount:2.5');
    expect(await fired(page)).not.toContain('amount:250');
  });

  test('Punkt gilt genauso als Trenner', async ({ page }) => {
    const amount = page.locator(HOST).getByLabel('Betrag in Euro');
    await amount.click();
    await amount.pressSequentially('2.50');
    expect(await fired(page)).toContain('amount:2.5');

    // Beim Verlassen steht der Trenner der App-Sprache da.
    await amount.blur();
    await expect(amount).toHaveValue('2,5');
  });

  test('ohne Nachkommastellen kommt gar kein Trenner ins Feld', async ({ page }) => {
    const count = page.locator(HOST).getByLabel('Anzahl');
    await count.click();
    await count.fill('');
    await count.pressSequentially('4,');
    await expect(count).toHaveValue('4');
    await count.pressSequentially('.');
    await expect(count).toHaveValue('4');
    await count.pressSequentially('2');
    await expect(count).toHaveValue('42');
    expect(await fired(page)).toContain('count:42');
  });

  test('ohne `clampToMax` ist `max` nur ein Hinweis', async ({ page }) => {
    const amount = page.locator(HOST).getByLabel('Betrag in Euro');
    await amount.click();
    await amount.pressSequentially('1500');
    await expect(amount).toHaveValue('1500');
    expect(await fired(page)).toContain('amount:1500');
  });

  test('mit `clampToMax` bleibt das Feld bei `max` stehen (11.48 P15)', async ({ page }) => {
    const expense = page.locator(HOST).getByLabel('Ausgabe');
    await expense.click();
    await expense.pressSequentially('99999999');
    await expect(expense).toHaveValue('10000000');
    // Weitertippen schiebt nichts mehr darüber — auch nicht, wenn der Wert
    // schon `max` ist (dann ändert sich `value` nicht, der Text trotzdem nicht).
    await expense.pressSequentially('1');
    await expect(expense).toHaveValue('10000000');
    const seen = await fired(page);
    expect(seen).toContain('expense:10000000');
    expect(seen.filter((f) => f.startsWith('expense:')).every((f) => Number(f.slice(8)) <= 10_000_000)).toBe(true);
  });

  test('Mausrad über dem Feld verstellt den Wert nicht', async ({ page }) => {
    const rate = page.locator(HOST).getByLabel('Tempo');
    await rate.click();
    await expect(rate).toBeFocused();
    await expect(rate).toHaveValue('2,5');

    await rate.hover();
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(150);

    await expect(rate).toHaveValue('2,5');
    expect(await fired(page)).toEqual([]);
  });

  test('Pfeiltasten verstellen den Wert nicht', async ({ page }) => {
    const rate = page.locator(HOST).getByLabel('Tempo');
    await rate.click();
    await rate.press('ArrowUp');
    await rate.press('ArrowUp');
    await rate.press('ArrowDown');
    await expect(rate).toHaveValue('2,5');
    expect(await fired(page)).toEqual([]);
  });

  test('angezeigt wird im Trenner der App-Sprache', async ({ page }) => {
    const rate = page.locator(HOST).getByLabel('Tempo');
    await expect(rate).toHaveValue('2,5');

    await setLanguage(page, 'en');
    await expect(rate).toHaveValue('2.5');

    await setLanguage(page, 'de');
    await expect(rate).toHaveValue('2,5');

    // Der Wert selbst hat sich dabei nie geändert — nur seine Schreibweise.
    expect(await fired(page)).toEqual([]);
  });

  test('kein Minus wo es keins geben kann, leer meldet null', async ({ page }) => {
    const amount = page.locator(HOST).getByLabel('Betrag in Euro');
    await amount.click();
    await amount.pressSequentially('-5');
    await expect(amount).toHaveValue('5');
    expect(await fired(page)).not.toContain('amount:-5');

    await amount.fill('');
    await expect(amount).toHaveValue('');
    expect(await fired(page)).toContain('amount:null');
  });

  test('Beschriftung, Antipp-Größe und sichtbarer Fokus', async ({ page }) => {
    const host = page.locator(HOST);

    // Jedes Feld trägt einen Namen (EAA) — sonst fände `getByLabel` es nicht.
    // `exact` ist Pflicht: die Einheiten-Pillen des Dauer-Feldes heißen
    // „Dauer — Einheit" und würden sonst mitgefunden.
    for (const label of ['Betrag in Euro', 'Anzahl', 'Tempo', 'Dauer']) {
      const box = await stableBoundingBox(host.getByLabel(label, { exact: true }));
      expect(box.height, `${label}: Antipp-Größe`).toBeGreaterThanOrEqual(44);
    }

    // Die Einheit ist Aufschrift, kein zweiter Name im Baum.
    await expect(host.getByText('MB/s')).toHaveAttribute('aria-hidden', 'true');

    // Fokus sichtbar: die Hülle bekommt den Ring, nicht das nackte Feld.
    const rate = host.getByLabel('Tempo');
    await rate.focus();
    const ring = await rate.evaluate((el) => {
      const shell = el.parentElement!;
      const cs = getComputedStyle(shell);
      return parseFloat(cs.outlineWidth) > 0 || cs.boxShadow !== 'none';
    });
    expect(ring).toBe(true);
  });
});

/**
 * Das Dauer-Feld (0.1.18) hängt seit dem Umbau denselben Baustein ein, statt
 * ein zweites Zahlen-Feld daneben zu stellen. Es war das letzte native
 * `<input type="number">` der App: der Komma-Schaden traf es nicht (Minuten
 * sind ganze Zahlen), der Mausrad-Schaden schon — und es steht überall dort,
 * wo gescrollt wird (Haus-Einladung, Termin-Dauer, Auto-Sperre).
 */
test.describe('Dauer-Feld (0.1.18) auf dem Zahlen-Feld', () => {
  test.beforeEach(async ({ page }) => {
    await mount(page);
  });

  const duration = (page: Page) =>
    page.locator(HOST).getByRole('textbox', { name: 'Dauer', exact: true });

  test('der Zahlen-Teil IST der Baustein — kein zweites Feld daneben', async ({ page }) => {
    const field = duration(page);
    await expect(field).toHaveAttribute('type', 'text');
    await expect(field).toHaveAttribute('inputmode', 'numeric');
    await expect(field).toHaveValue('30');

    // Die Fläche ist die des Dauer-Feldes (`bg-surface-2`, 0.1.2) — daran hängt
    // die engste Rand-Kontrast-Messung. Verglichen mit einer echten Probe statt
    // mit einem Klassen-String: nur so ist bewiesen, dass die Rolle ankommt.
    const flaeche = await field.evaluate((el) => {
      const probe = document.createElement('div');
      probe.className = 'bg-surface-2';
      document.body.appendChild(probe);
      const soll = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { soll, ist: getComputedStyle(el.parentElement!).backgroundColor };
    });
    expect(flaeche.ist).toBe(flaeche.soll);
  });

  test('Mausrad und Pfeiltasten verstellen die Dauer nicht', async ({ page }) => {
    const field = duration(page);
    await field.click();
    await field.hover();
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(150);
    await field.press('ArrowUp');
    await field.press('ArrowDown');

    await expect(field).toHaveValue('30');
    expect(await fired(page)).toEqual([]);
  });

  test('Einheiten-Wechsel deutet die Zahl in der neuen Einheit', async ({ page }) => {
    await page.locator(HOST).getByRole('radiogroup', { name: 'Dauer — Einheit', exact: true })
      .getByRole('radio', { name: 'Stunden', exact: true }).click();
    await expect(duration(page)).toHaveValue('30');
    // 30 Stunden, nicht 30 Minuten — die Zahl bleibt, die Einheit wechselt.
    expect(await fired(page)).toContain(`duration:${30 * 3_600_000}`);
  });

  test('leeres Feld springt beim Verlassen auf den Mindestwert', async ({ page }) => {
    const field = duration(page);
    await field.fill('');
    await expect(field).toHaveValue('');
    await field.blur();

    await expect(field).toHaveValue('1');
    expect(await fired(page)).toContain('duration:60000');
  });

  const cappedPills = (page: Page) =>
    page.locator(HOST).getByRole('radiogroup', { name: 'Termin-Dauer — Einheit', exact: true });

  // 3201 (audit P4-2): the field showed „30 Stunden" while 24 h were stored.
  test('über der Obergrenze: Zeile nennt die Grenze, beim Verlassen steht der gespeicherte Wert', async ({ page }) => {
    const field = page.locator(HOST).getByRole('textbox', { name: 'Termin-Dauer', exact: true });
    await expect(field).toHaveValue('2');
    await field.fill('30');
    expect(await fired(page)).toContain(`capped:${24 * 3_600_000}`);
    await expect(page.locator(HOST).getByText('Höchstens 24 Stunden', { exact: false })).toBeVisible();

    await field.blur();
    await expect(field).toHaveValue('24');
    await expect(cappedPills(page).getByRole('radio', { name: 'Stunden', exact: true })).toHaveAttribute('aria-checked', 'true');

    // Ein Wert innerhalb der Grenze nimmt die Zeile wieder weg.
    await field.fill('3');
    await expect(page.locator(HOST).getByText('Höchstens 24 Stunden', { exact: false })).toHaveCount(0);
    expect(await fired(page)).toContain(`capped:${3 * 3_600_000}`);
  });

  test('Einheiten-Wechsel über die Grenze bringt den gespeicherten Wert sofort ins Feld', async ({ page }) => {
    const field = page.locator(HOST).getByRole('textbox', { name: 'Termin-Dauer', exact: true });
    await cappedPills(page).getByRole('radio', { name: 'Minuten', exact: true }).click();
    await field.fill('2000');
    await field.blur();
    await expect(field).toHaveValue('1440');
    await cappedPills(page).getByRole('radio', { name: 'Stunden', exact: true }).click();
    // 1440 Stunden wären zu lang — es steht, was gespeichert ist.
    await expect(field).toHaveValue('24');
    expect((await fired(page)).at(-1)).toBe(`capped:${24 * 3_600_000}`);
  });
});
