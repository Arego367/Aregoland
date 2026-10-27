import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * The Kalender-Abo section in the house settings (3791, card 6.54; sheet
 * Kalender-Abo-Knoten-3791).
 *
 * Why this test exists: the house's public calendar left our server (Aras
 * 3400fd). Its address is now `<page address>/calendar.ics` on the house's
 * node — and a founder must see exactly when there is one and when not,
 * never a promise of a calendar that does not exist (**P16**):
 *
 *   1. no house-wide node, or a node without its own address → no address,
 *      the hint and the way to the Knoten section;
 *   2. a node with address and „Termine" on → the address to copy, online or
 *      offline said plainly;
 *   3. „Termine" off → no address, the way to the Webseite section;
 *   4. the node list cannot be read → said so, with „Noch einmal" (P14);
 *   5. notice A: a house that had the old feed on our server learns once that
 *      the old address is gone; „Verstanden" ends it for good. Since 3791q it
 *      reads only this device's marker — our server is never asked.
 *
 * Runs against the dev server of THIS work folder (baseURL).
 */

const HOST = '#calendar-feed-section-test-host';

test.use({ viewport: { width: 1280, height: 1400 } });

type KnotenLage = 'online' | 'offline' | 'ohne-adresse' | 'keiner' | 'kaputt';
type AlterFeed = 'pending' | 'seen' | 'none' | 'kein';

async function mount(page: Page, knoten: KnotenLage, termineAn = true, alterFeed: AlterFeed = 'kein', frisch = true): Promise<void> {
  if (frisch) await page.goto('/');
  await page.evaluate(async ([k, t, f, fr]) => {
    const m = await import('/tests/calendar-feed-section.mount.ts');
    await m.mount(k as KnotenLage, t as boolean, f as AlterFeed, fr as boolean);
  }, [knoten, termineAn, alterFeed, frisch] as const);
  await page.waitForSelector(HOST);
}

const zaehler = (page: Page) => page.evaluate(async () => {
  const m = await import('/tests/calendar-feed-section.mount.ts');
  return { ...m.aufrufe, zuKnoten: m.zuKnoten, zuWebseite: m.zuWebseite };
});

test.describe('Kalender-Abo — only with a node and its address (P16)', () => {
  test('no node: no address, the hint and the way to the nodes', async ({ page }) => {
    await mount(page, 'keiner');
    const host = page.locator(HOST);
    await expect(host).toContainText('Ohne Knoten gibt es keinen öffentlichen Kalender', { timeout: 10_000 });
    await expect(host).not.toContainText('calendar.ics');
    await host.getByRole('button', { name: 'Zur Knoten-Sektion' }).click();
    expect((await zaehler(page)).zuKnoten).toBe(1);
  });

  test('node without address: names the node, no address', async ({ page }) => {
    await mount(page, 'ohne-adresse');
    const host = page.locator(HOST);
    await expect(host).toContainText('Dein Knoten „Vereinsheim“ hat noch keine eigene Adresse', { timeout: 10_000 });
    await expect(host).not.toContainText('calendar.ics');
  });

  test('node with address and Termine on: the node address to copy', async ({ page }) => {
    await mount(page, 'online');
    const host = page.locator(HOST);
    await expect(host).toContainText('https://tsv-lindenau.de/calendar.ics', { timeout: 10_000 });
    await expect(host).not.toContainText('aregoland');
    await expect(host).toContainText('Knoten online');
    await expect(host).toContainText('So abonnierst du den Feed');
    await expect(host.getByRole('button', { name: /kopieren/i })).toBeVisible();
  });

  test('node offline: the address stays, offline said plainly', async ({ page }) => {
    await mount(page, 'offline');
    const host = page.locator(HOST);
    await expect(host).toContainText('https://tsv-lindenau.de/calendar.ics', { timeout: 10_000 });
    await expect(host).toContainText('Knoten offline');
    await expect(host).not.toContainText('Knoten online');
  });

  test('Termine off: no address, no how-to, the way to Webseite', async ({ page }) => {
    await mount(page, 'online', false);
    const host = page.locator(HOST);
    await expect(host).toContainText('Baustein „Termine“ aus', { timeout: 10_000 });
    await expect(host).not.toContainText('calendar.ics');
    await expect(host).not.toContainText('So abonnierst du den Feed');
    await host.getByRole('button', { name: 'Zum Bereich Webseite' }).click();
    expect((await zaehler(page)).zuWebseite).toBe(1);
  });

  test('node list unreadable: said so, and „Noch einmal" reads again (P14)', async ({ page }) => {
    await mount(page, 'kaputt');
    const host = page.locator(HOST);
    await expect(host).toContainText('ließen sich gerade nicht lesen', { timeout: 10_000 });
    await expect(host).not.toContainText('Ohne Knoten');
    const vorher = (await zaehler(page)).nodes;
    const nochmal = host.getByRole('button', { name: 'Noch einmal' });
    await nochmal.click();
    await expect.poll(async () => (await zaehler(page)).nodes, { timeout: 10_000 }).toBeGreaterThan(vorher);
    const box = await stableBoundingBox(nochmal);
    expect(box.height, 'touch target').toBeGreaterThanOrEqual(44);
  });
});

test.describe('Kalender-Abo — notice A, the old address at Aregoland', () => {
  test('the marker says the old feed was on: the notice stands until „Verstanden", then never again', async ({ page }) => {
    await mount(page, 'online', true, 'pending');
    const host = page.locator(HOST);
    await expect(host).toContainText('Die alte Abo-Adresse bei Aregoland geht nicht mehr', { timeout: 10_000 });
    await expect(host).toContainText('teile die neue Adresse unten');
    await host.getByRole('button', { name: 'Verstanden' }).click();
    await expect(host).not.toContainText('Die alte Abo-Adresse');

    // The same house opened again on this device: no notice.
    await mount(page, 'online', true, 'pending', false);
    await expect(host).toContainText('https://tsv-lindenau.de/calendar.ics', { timeout: 10_000 });
    await expect(host).not.toContainText('Die alte Abo-Adresse');
    expect((await zaehler(page)).caldav, 'our server never asked').toBe(0);
  });

  test('old feed was on, no node: the notice says when a new address comes', async ({ page }) => {
    await mount(page, 'keiner', true, 'pending');
    await expect(page.locator(HOST)).toContainText('sobald ein Knoten deines Hauses eine eigene Adresse hat', { timeout: 10_000 });
  });

  test('old feed was off: no notice', async ({ page }) => {
    await mount(page, 'online', true, 'none');
    const host = page.locator(HOST);
    await expect(host).toContainText('https://tsv-lindenau.de/calendar.ics', { timeout: 10_000 });
    await expect(host).not.toContainText('Die alte Abo-Adresse');
  });

  test('this device never asked: no notice, and our server is not asked now', async ({ page }) => {
    await mount(page, 'online', true, 'kein');
    const host = page.locator(HOST);
    await expect(host).toContainText('https://tsv-lindenau.de/calendar.ics', { timeout: 10_000 });
    await expect(host).not.toContainText('Die alte Abo-Adresse');
    expect((await zaehler(page)).caldav, 'our server never asked').toBe(0);
  });
});
