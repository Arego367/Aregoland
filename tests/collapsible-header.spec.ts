import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die beiden Kopfzeilen-Ränder des Aufklapp-Bereichs (`0 App Module.md` 0.1.36)
 * und der frei gebaute Titel.
 *
 * Warum es diesen Test gibt: Die ganze Bauform existiert wegen einer Regel, die
 * man am Code nicht sieht — ein Knopf IM Aufklapp-Knopf ist ungültiges HTML, und
 * der Browser macht daraus stillschweigend etwas, das sich anders bedient als es
 * aussieht (der innere Knopf verschluckt oder erbt Klicks, die Sprachausgabe
 * liest einen Namen aus zwei Knöpfen zusammen). Ob die Ränder wirklich
 * Geschwister sind, ob jeder für sich anklickbar und benannt ist und ob der
 * Aufklapp-Knopf bei einem frei gebauten Titel überhaupt einen Namen hat, sieht
 * man erst im echten DOM.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#collapsible-header-test-host';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/collapsible-header.mount.ts');
    await m.mountCollapsibleHeader();
  });
  await page.locator(HOST).getByText('Zahnarzt').waitFor();
}

async function fired(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const m = await import('/tests/collapsible-header.mount.ts');
    return m.readFired();
  });
}

test.describe('Aufklapp-Bereich: Kopfzeilen-Ränder (0.1.36)', () => {
  test('kein Knopf steckt in einem anderen Knopf', async ({ page }) => {
    await mount(page);
    // Der Kern der Regel. Ein verschachtelter Knopf wäre ungültiges HTML und
    // liesse sich nicht verlässlich bedienen.
    const nested = await page.locator(`${HOST} button button`).count();
    expect(nested).toBe(0);
  });

  test('jeder Rand ist für sich anklickbar und sagt, worauf er wirkt', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);

    // Ziehgriff: löst NUR sich selbst aus, klappt nichts auf.
    await host.getByRole('button', { name: 'Eintrag verschieben' }).click();
    expect(await fired(page)).toEqual(['ziehgriff']);
    await expect(host.getByRole('button', { name: 'Eintrag auf- und zuklappen' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // Löschen: ebenso — der Klick darf nicht am Aufklapper hängenbleiben.
    await host.getByRole('button', { name: 'Eintrag löschen' }).click();
    expect(await fired(page)).toEqual(['ziehgriff', 'loeschen']);
    await expect(host.getByRole('button', { name: 'Eintrag auf- und zuklappen' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  test('der Streifen in der Mitte klappt auf und zu', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);
    const toggle = host.getByRole('button', { name: 'Eintrag auf- und zuklappen' });

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(host.getByText('Inhalt mit Rändern')).toBeVisible();
    expect(await fired(page)).toEqual(['umschalten']);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  test('der frei gebaute Titel hat trotzdem einen Namen und der Inhalt hängt am Kopf', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);
    const toggle = host.getByRole('button', { name: 'Eintrag auf- und zuklappen' });

    // Ohne `ariaLabel` läse eine Sprachausgabe hier „Zahnarzt Mo 14:30" —
    // darum ist es bei nicht-textigem Titel Pflicht.
    await expect(toggle).toHaveAttribute('aria-label', 'Eintrag auf- und zuklappen');

    // Die Verbindung Kopf ↔ Inhalt gehört dem Baustein.
    const controls = await toggle.getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    await toggle.click();
    await expect(page.locator(`[id="${controls}"]`)).toBeVisible();
  });

  test('Tastatur-Reihenfolge ist die Lese-Reihenfolge: links, Mitte, rechts', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);

    await host.getByRole('button', { name: 'Eintrag verschieben' }).focus();
    await page.keyboard.press('Tab');
    await expect(host.getByRole('button', { name: 'Eintrag auf- und zuklappen' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(host.getByRole('button', { name: 'Eintrag löschen' })).toBeFocused();
  });

  test('beide Rand-Knöpfe halten 44 × 44 px', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);
    for (const name of ['Eintrag verschieben', 'Eintrag löschen']) {
      const box = await stableBoundingBox(host.getByRole('button', { name }));
      expect(box.width, `${name} Breite`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${name} Höhe`).toBeGreaterThanOrEqual(44);
    }
  });

  test('ohne Ränder gibt es die Zonen nicht — keine leeren Platzhalter', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);
    // Die zweite Sektion trägt keine Ränder: in ihrer Kopfzeile steht genau EIN
    // Knopf (der Aufklapper). Ein leerer Platzhalter würde die Zeile verschieben.
    const plainHeaderButtons = host
      .locator('div')
      .filter({ has: page.getByRole('button', { name: 'Ohne Ränder' }) })
      .last()
      .getByRole('button');
    expect(await plainHeaderButtons.count()).toBe(1);
  });

  test('offene Karte: das Kopf-Band läuft von Rand zu Rand (0.1.5, 2837)', async ({ page }) => {
    await mount(page);
    const host = page.locator(HOST);
    const toggle = host.getByRole('button', { name: 'Eintrag auf- und zuklappen' });

    // Misst Reihe (Eltern des Knopfs), Karte (deren Eltern) und Knopf.
    const read = () =>
      toggle.evaluate((btn) => {
        const row = btn.parentElement!;
        const card = row.parentElement!;
        const r = row.getBoundingClientRect();
        const c = card.getBoundingClientRect();
        return {
          rowBg: getComputedStyle(row).backgroundColor,
          cardBg: getComputedStyle(card).backgroundColor,
          btnBg: getComputedStyle(btn).backgroundColor,
          rowLeft: r.left,
          rowRight: r.right,
          cardInnerLeft: c.left + parseFloat(getComputedStyle(card).borderLeftWidth),
          cardInnerRight: c.right - parseFloat(getComputedStyle(card).borderRightWidth),
        };
      });

    // Zu: kein Band — die Reihe trägt die Kartenfläche.
    await page.mouse.move(0, 0);
    const closed = await read();
    expect(closed.rowBg).toBe('rgba(0, 0, 0, 0)');

    // Auf: die REIHE ist gefärbt, nicht der Knopf, und sie füllt die Karte
    // bis an beide Innenkanten — kein weisser Streifen neben dem Pfeil.
    await toggle.click();
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await read()).rowBg).not.toBe('rgba(0, 0, 0, 0)');
    const open = await read();
    expect(open.rowBg).not.toBe(open.cardBg);
    expect(open.btnBg).toBe('rgba(0, 0, 0, 0)');
    expect(Math.abs(open.rowLeft - open.cardInnerLeft)).toBeLessThan(0.5);
    expect(Math.abs(open.rowRight - open.cardInnerRight)).toBeLessThan(0.5);
  });
});
