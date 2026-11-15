/**
 * The window „Alle Momente" in the real screen (1490bc, card 0.1.105 / 11.8).
 *
 * Holds: the call buttons stand left of „Chat öffnen" (not in the header);
 * „Alle Momente" opens the window; the years come from the warm feed AND the
 * cold archive (2019 lies only there — before 1490bc nobody could reach it);
 * year → months → the dense grid, back by the path; an archived moment opens
 * in the full view; „Ordnen nach Wochen" names ISO weeks; Klein makes the grid
 * four wide.
 *
 * Runs as:  npx playwright test tests/moments-window.spec.ts
 */
import { test, expect } from '@playwright/test';

// 4873 (0.1.120): these tests walk the moments window page by page; at desktop
// width the group and the window stand side by side and the group's own
// „Momente“ area doubles every heading and tile. One page at a time, as written.
test.use({ viewport: { width: 700, height: 900 } });

test('Alle Momente: years from feed and archive, down to an archived moment', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/moments-window.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bc');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();

  // Call buttons beside the chat button, none in the header.
  const video = host.getByRole('button', { name: 'Videoanruf starten' });
  const chat = host.getByRole('button', { name: 'Chat öffnen' });
  await expect(video).toHaveCount(1);
  const vb = await video.boundingBox(), cb = await chat.boundingBox();
  expect(vb && cb && vb.x < cb.x && Math.abs(vb.y - cb.y) < 8).toBe(true);
  await expect(host.locator('header').getByRole('button', { name: 'Videoanruf starten' })).toHaveCount(0);

  await host.getByRole('button', { name: 'Alle Momente' }).click();
  await expect(host.getByRole('heading', { name: 'Momente' })).toBeVisible();
  await expect(host.getByRole('button', { name: /2026.*18 Momente/ })).toBeVisible();
  await expect(host.getByRole('button', { name: /2025.*12 Momente/ })).toBeVisible();
  const y2019 = host.getByRole('button', { name: /2019.*12 Momente/ });
  await expect(y2019).toBeVisible();

  await y2019.click();
  await host.getByRole('button', { name: /März.*12 Momente/ }).click();
  const tiles = host.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tiles).toHaveCount(12);
  await host.getByRole('radio', { name: 'Klein' }).click();
  const w1 = (await tiles.nth(0).boundingBox())!.width;
  await host.getByRole('radio', { name: 'Groß' }).click();
  const w2 = (await tiles.nth(0).boundingBox())!.width;
  expect(w2).toBeGreaterThan(w1 * 1.6);

  await tiles.first().click();
  await expect(page.getByText('Alt 11').last()).toBeVisible();
  await page.keyboard.press('Escape');

  await host.getByRole('link', { name: '2019' }).or(host.getByRole('button', { name: '2019', exact: true })).first().click();
  await host.getByRole('link', { name: 'Alle Jahre' }).or(host.getByRole('button', { name: 'Alle Jahre' })).first().click();
  await host.getByRole('radio', { name: 'Wochen' }).click();
  await expect(host.getByRole('button', { name: /\d+\. KW 2026/ }).first()).toBeVisible();
  // The week list loads in pieces (P10): 2019 lies past the first piece and comes when scrolled to.
  const weekTiles = host.getByRole('button', { name: /\d+\. KW \d{4}/ });
  const first = await weekTiles.count();
  for (let i = 0; i < 6 && (await host.getByRole('button', { name: /\d+\. KW 2019/ }).count()) === 0; i++) {
    await weekTiles.last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
  }
  expect(await weekTiles.count()).toBeGreaterThan(first);
  await expect(host.getByRole('button', { name: /\d+\. KW 2019/ }).first()).toBeVisible();
});

/**
 * 1490bq: the announced cleanup on top of „Alle Momente" — only with the own
 * cloud; „Ansehen" lists the years with „Behalten"; „Behalten" takes a year
 * out; „Diesmal nicht" ends the round. The gear asks for the settings page.
 */
test('Alle Momente: the cleanup notice and the gear', async ({ page }) => {
  await page.goto('/');
  // Without the own cloud the same round shows nothing.
  await page.evaluate(async () => {
    const m = await import('/tests/moments-window.mount.ts');
    await (m as never as { mountWithCleanup: (c: boolean) => Promise<void> }).mountWithCleanup(false);
  });
  let host = page.locator('#tmp-1490bc');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
  await host.getByRole('button', { name: 'Alle Momente' }).click();
  await expect(host.getByRole('button', { name: /2019.*12 Momente/ })).toBeVisible();
  await expect(host.getByText('Am 24. Oktober räumt die App auf.')).toHaveCount(0);

  // The gear: the way to Einstellungen › Kreis, „Momente aufbewahren".
  await page.evaluate(() => {
    (window as never as { __keep: number }).__keep = 0;
    window.addEventListener('aregoland-open-moment-keep', () => { (window as never as { __keep: number }).__keep++; });
  });
  await host.getByRole('button', { name: 'Momente aufbewahren einstellen' }).click();
  expect(await page.evaluate(() => (window as never as { __keep: number }).__keep)).toBe(1);

  await page.evaluate(async () => {
    const m = await import('/tests/moments-window.mount.ts');
    await (m as never as { mountWithCleanup: (c: boolean) => Promise<void> }).mountWithCleanup(true);
  });
  host = page.locator('#tmp-1490bc');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
  await host.getByRole('button', { name: 'Alle Momente' }).click();
  await expect(host.getByText('Am 24. Oktober räumt die App auf.')).toBeVisible();
  await expect(host.getByText('15 Originale aus 2018 bis 2019 gehen in deine Wolke. Hier bleibt die kleine Fassung. Jeder Moment bleibt sichtbar.')).toBeVisible();

  await host.getByRole('button', { name: 'Ansehen' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Was am 24. Oktober passiert')).toBeVisible();
  await expect(sheet.getByText('12 Originale')).toBeVisible();
  await sheet.getByRole('button', { name: '2019 behalten' }).click();
  await expect(sheet.getByText('12 Originale')).toHaveCount(0);
  await expect(sheet.getByText('3 Originale')).toBeVisible();
  await sheet.getByRole('button', { name: 'Diesmal nicht' }).click();
  await expect(host.getByText('Am 24. Oktober räumt die App auf.')).toHaveCount(0);
});

/**
 * 1490bh: „An diesem Tag" on top of „Alle Momente" — the day, the years and
 * the count; the sheet per year; „Dieses Bild nie mehr zeigen" and „Tag nie
 * mehr zeigen" take exactly that out, and the list stands on the settings page.
 */
test('Alle Momente: An diesem Tag', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/moments-window.mount.ts');
    await (m as never as { mountOnThisDay: () => Promise<void> }).mountOnThisDay();
  });
  const host = page.locator('#tmp-1490bc');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
  await host.getByRole('button', { name: 'Alle Momente' }).click();
  const { day, y1, y7 } = await page.evaluate(() => {
    const n = new Date();
    return { day: new Intl.DateTimeFormat('de', { day: 'numeric', month: 'long' }).format(n), y1: n.getFullYear() - 1, y7: n.getFullYear() - 7 };
  });
  const card = host.getByRole('button', { name: /An diesem Tag/ });
  await expect(card).toBeVisible();
  await expect(card).toContainText(`${day} · ${y1}, ${y7} · 3 Bilder`);

  await card.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText(`An diesem Tag · ${day}`)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Dieses Bild nie mehr zeigen' })).toHaveCount(3);
  await sheet.getByRole('button', { name: 'Dieses Bild nie mehr zeigen' }).first().click();
  await expect(sheet.getByRole('button', { name: 'Dieses Bild nie mehr zeigen' })).toHaveCount(2);
  await sheet.getByRole('button', { name: `Diesen Tag aus ${y7} nie mehr zeigen` }).click();
  await expect(sheet.getByRole('button', { name: 'Dieses Bild nie mehr zeigen' })).toHaveCount(1);
  await sheet.getByRole('button', { name: `Diesen Tag aus ${y1} nie mehr zeigen` }).click();
  await expect(sheet.getByText('Für heute ist nichts mehr übrig.')).toBeVisible();
  const hidden = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_on_this_day_hidden') ?? '[]'));
  expect(hidden.map((h: { kind: string }) => h.kind)).toEqual(['moment', 'day', 'day']);
  await page.keyboard.press('Escape');
  await expect(host.getByRole('button', { name: /An diesem Tag/ })).toHaveCount(0);
});

/**
 * 1490bg: „Nur bei dir" — choose moments, „Ganzen Tag dazu", „Als Album"; in
 * the full view the album, a free name and a tag; the filters Alben, Personen,
 * Stichwörter and the search find them; „An diesem Tag" offers „Ordner nie mehr
 * zeigen" for a day that lies in an album.
 */
test('Alle Momente: albums, people, tags', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/moments-window.mount.ts');
    await (m as never as { mountOnThisDay: () => Promise<void> }).mountOnThisDay();
  });
  const host = page.locator('#tmp-1490bc');
  const { y1, month } = await page.evaluate(() => {
    const n = new Date();
    return { y1: n.getFullYear() - 1, month: new Intl.DateTimeFormat('de', { month: 'long' }).format(n) };
  });
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
  await host.getByRole('button', { name: 'Alle Momente' }).click();
  await host.getByRole('button', { name: new RegExp(`^${y1}.*Momente`) }).click();
  await host.getByRole('button', { name: new RegExp(`^${month}.*2 Momente`) }).click();

  // Choose one, then the whole day: both of that day.
  await host.getByRole('button', { name: 'Auswählen' }).click();
  const choose = host.getByRole('checkbox', { name: 'Beitrag von Ben auswählen' }); // a checkbox since 3636
  await expect(choose).toHaveCount(2);
  await choose.first().click();
  await expect(host.getByText('Ein Moment ausgewählt')).toBeVisible();
  await host.getByRole('button', { name: 'Ganzen Tag dazu' }).click();
  await expect(host.getByText('2 ausgewählt')).toBeVisible();
  await host.getByRole('button', { name: 'Als Album' }).click();
  const albumSheet = page.getByRole('dialog');
  await expect(albumSheet.getByText('Neues Album aus 2 Momenten')).toBeVisible();
  await albumSheet.getByLabel('Name des Albums').fill('Herbstferien');
  await albumSheet.getByRole('button', { name: 'Album anlegen' }).click();
  // The answer is the album itself.
  await expect(host.getByText('Herbstferien').first()).toBeVisible();
  const tiles = host.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tiles).toHaveCount(2);

  // The full view: the album row, a free name, a tag.
  await tiles.first().click();
  const view = page.getByRole('dialog');
  await expect(view.getByText('Nur bei dir')).toBeVisible();
  await expect(view.getByRole('button', { name: 'Herbstferien' })).toBeVisible();
  await view.getByRole('button', { name: 'Wer ist drauf?' }).click();
  const people = page.getByRole('dialog').last();
  await people.getByLabel('Anderer Name').fill('Uropa Hasan');
  await people.getByRole('button', { name: 'Hinzufügen' }).click();
  await expect(page.getByRole('button', { name: '„Uropa Hasan“ entfernen' })).toBeVisible();
  await page.getByRole('button', { name: 'Stichwort', exact: true }).last().click();
  const tagSheet = page.getByRole('dialog').last();
  await tagSheet.getByLabel('Neues Stichwort').fill('Ausflug');
  await tagSheet.getByRole('button', { name: 'Stichwort setzen' }).click();
  await expect(page.getByRole('button', { name: '„Ausflug“ entfernen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The filters and the search find them.
  await host.getByRole('radio', { name: 'Personen' }).click();
  await host.getByRole('button', { name: /Uropa Hasan/ }).click();
  await expect(host.getByText('Alle Momente, an denen du „Uropa Hasan“ markiert hast.')).toBeVisible();
  await expect(tiles).toHaveCount(1);
  await host.getByRole('button', { name: 'Suchen' }).click();
  await host.getByRole('searchbox').fill('aus');
  await host.getByRole('button', { name: 'Ausflug' }).click();
  await expect(tiles).toHaveCount(1);
  await host.getByRole('radio', { name: 'Alben' }).click();
  await expect(host.getByRole('button', { name: /Herbstferien/ })).toBeVisible();
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_labels') ?? '{}'));
  expect(stored.albums.map((a: { name: string }) => a.name)).toEqual(['Herbstferien']);

  // „An diesem Tag": that day lies in the album — „Ordner nie mehr zeigen".
  await host.getByRole('radio', { name: 'Alle' }).click();
  await host.getByRole('button', { name: /An diesem Tag/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Album „Herbstferien“ nie mehr zeigen' })).toBeVisible();
});

/**
 * 1490bw: „Ben ausblenden" in the full view of his moment — his moments leave
 * the group card and „Alle Momente" (the cold ones too), on this phone only;
 * nothing is deleted.
 */
test('Alle Momente: hiding a person', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/moments-window.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bc');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
  const tiles = host.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tiles.first()).toBeVisible();
  await tiles.first().click();
  const view = page.getByRole('dialog');
  await expect(view.getByText('Ben ausblenden')).toBeVisible();
  await view.getByRole('button', { name: 'Alle Momente von Ben auf diesem Handy ausblenden' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(tiles).toHaveCount(0);
  await host.getByRole('button', { name: 'Alle Momente' }).click();
  await expect(host.getByText('Noch keine Momente in dieser Gruppe.')).toBeVisible();
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]').length);
  expect(kept).toBe(30);
  const hidden = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_hidden') ?? '{}'));
  expect(hidden.people.map((p: { name: string }) => p.name)).toEqual(['Ben']);
});
