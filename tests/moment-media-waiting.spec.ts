/**
 * A moment whose video waits, in the real screen (1490af, card 11.9).
 *
 * The smoke `moment-media-receive.smoke.mjs` holds the bound and the store;
 * this run holds what the person sees: the tile carries the size instead of a
 * picture, the full view says what waits and why, „Video laden" turns into
 * the sentence of what happens next — and on mobile data the yes is asked
 * once more before anything is requested.
 *
 * Runs as:  npx playwright test tests/moment-media-waiting.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

async function oeffne(page: Page, lage: 'size' | 'cellular' | 'small' | 'smallVideo' | 'videoHere' | 'inCloud' | 'placeSent' | 'tagsSent', cellular: boolean): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ({ l, cell }) => {
    Object.defineProperty(navigator, 'connection', { configurable: true, value: { type: cell ? 'cellular' : 'wifi' } });
    const m = await import('/tests/moment-media-waiting.mount.ts');
    await (m as never as { mount: (s: string) => Promise<void> }).mount(l);
  }, { l: lage, cell: cellular });
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();
}

test('a waiting moment video: size on the tile, the yes in the full view', async ({ page }) => {
  await oeffne(page, 'size', false);
  const tile = page.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tile).toContainText('300 MB');
  await expect(tile).toContainText('Alle neune, in Zeitlupe.');
  await tile.click();
  await expect(page.getByText('Alle neune, in Zeitlupe.').last()).toBeVisible();
  await expect(page.getByText('Video, 300 MB')).toBeVisible();
  await expect(page.getByText('Größer, als dieses Gerät von selbst lädt.')).toBeVisible();
  await page.getByRole('button', { name: 'Video laden' }).click();
  await expect(page.getByText('Angefragt. Es kommt, sobald das Gerät erreichbar ist, das es geschickt hat.')).toBeVisible();
  // 3613: from the tap on a moving bar shows the load is under way.
  await expect(page.getByRole('progressbar', { name: 'Übertragung des Videos' })).toBeVisible();
  await expect(page.getByText('Wartet auf die Übertragung')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Video laden' })).toHaveCount(0);
  const asked = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]')[0]?.mediaWaiting?.asked === true);
  expect(asked).toBe(true);
});

test('on mobile data the yes is asked once more', async ({ page }) => {
  await oeffne(page, 'cellular', true);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  await expect(page.getByText('Nicht geladen, weil du mit mobilen Daten verbunden bist.')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Video laden' }).click();
  await expect(page.getByText('Über mobile Daten laden?')).toBeVisible();
  await expect(page.getByText('Du bist mit mobilen Daten verbunden. Das sind 12 MB von deinem Datenvolumen.')).toBeVisible();
  // Abbrechen asks nothing.
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByRole('button', { name: 'Video laden' })).toBeVisible();
  let asked = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]')[0]?.mediaWaiting?.asked === true);
  expect(asked).toBe(false);
  await page.getByRole('button', { name: 'Video laden' }).click();
  await page.getByRole('button', { name: 'Laden', exact: true }).click();
  await expect(page.getByText('Angefragt. Es kommt, sobald das Gerät erreichbar ist, das es geschickt hat.')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Übertragung des Videos' })).toBeVisible();
  asked = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]')[0]?.mediaWaiting?.asked === true);
  expect(asked).toBe(true);
});

test('1490be: the small version of a photo, and „Original nachfragen“', async ({ page }) => {
  await oeffne(page, 'small', false);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  const img = page.getByRole('img', { name: /Foto von Ben/ });
  await expect(img).toBeVisible();
  await expect(page.getByText('Kleine Fassung', { exact: true })).toBeVisible();
  await expect(page.getByText('Hier liegt die kleine Fassung. Das Original hat, wer es geschickt hat.')).toBeVisible();
  await page.getByRole('button', { name: 'Original nachfragen' }).click();
  await expect(page.getByText('Angefragt. Es kommt, sobald das Gerät erreichbar ist, das es geschickt hat.')).toBeVisible();
  await expect(img).toBeVisible();
});

test('1490be: „Bleibt klein“ asks before, and only the small version is kept', async ({ page }) => {
  await oeffne(page, 'size', false);
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: 'Moment teilen' }).click();
  // 5358: „Moment teilen“ opens the page „Neuer Moment“ — everybody ticked under „Für wen“.
  await expect(page.locator('[data-moment-page]')).toBeVisible();
  // A real photo: the small version is made in this browser.
  const png = await page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 1600; cv.height = 1200;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#36c'; cx.fillRect(0, 0, 1600, 1200);
    return cv.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[type="file"][accept="image/*,video/*"]').setInputFiles({ name: 'see.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  // 5358: they stand in the closed card „Weitere Angaben“.
  await page.getByRole('button', { name: /Weitere Angaben/ }).click();
  await expect(page.getByText('Alle bekommen zuerst eine kleine Fassung. Das Original holt sich, wer es sehen will.')).toBeVisible();
  await page.getByRole('switch', { name: 'Bleibt klein' }).click();
  await expect(page.getByText('Original löschen?')).toBeVisible();
  await page.getByRole('button', { name: 'Original löschen' }).click();
  await page.getByRole('button', { name: 'Ja, original löschen' }).or(page.getByRole('button', { name: /^Ja,/ })).first().click();
  await expect(page.getByRole('switch', { name: 'Bleibt klein' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Teilen', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const feed = JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]');
    const mine = feed.find((m: { authorDeviceId: string; keepsSmall?: boolean }) => m.keepsSmall === true);
    return mine ? `${mine.mediaSmall === true}:${typeof mine.mediaId}` : 'none';
  })).toBe('true:string');
});

test('1490bd: a waiting video — blurred still, size on the tile, the transfer as a bar', async ({ page }) => {
  await oeffne(page, 'smallVideo', false);
  const tile = page.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tile).toContainText('300 MB');
  await tile.click();
  await expect(page.getByRole('img', { name: 'Standbild aus dem Video von Ben' })).toBeVisible();
  await expect(page.getByText('Video, 300 MB')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Video laden' })).toBeVisible();
  // The transfer state: the bytes come in — a bar with x of y, no button.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('aregoland-moment-media-progress', { detail: { momentId: 'moment-1490af', received: 50, total: 100 } })));
  await expect(page.getByText('Wird übertragen: 150 MB von 300 MB')).toBeVisible();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Video laden' })).toHaveCount(0);
});

test('1490bf: with the default from Einstellungen › Kreis, „Bleibt klein“ stands on — no question', async ({ page }) => {
  await oeffne(page, 'size', false);
  await page.evaluate(() => localStorage.setItem('aregoland_moments_keep_small_default', '1'));
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: 'Moment teilen' }).click();
  // 5358: „Moment teilen“ opens the page „Neuer Moment“ — everybody ticked under „Für wen“.
  await expect(page.locator('[data-moment-page]')).toBeVisible();
  const png = await page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 400; cv.height = 300;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#3a3'; cx.fillRect(0, 0, 400, 300);
    return cv.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[type="file"][accept="image/*,video/*"]').setInputFiles({ name: 'wiese.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  // 5358: they stand in the closed card „Weitere Angaben“.
  await page.getByRole('button', { name: /Weitere Angaben/ }).click();
  await expect(page.getByRole('switch', { name: 'Bleibt klein' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Original löschen?')).toHaveCount(0);
});

test('1490bq: the original lies in the own cloud — the small version, „Original laden“', async ({ page }) => {
  await oeffne(page, 'inCloud', false);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  const img = page.getByRole('img', { name: /Foto von Ben/ });
  await expect(img).toBeVisible();
  await expect(page.getByText('Das Original liegt in deiner Wolke. Hier ist die kleine Fassung.')).toBeVisible();
  // This device has no cloud set up: the line says so, the small version stays.
  await page.getByRole('button', { name: 'Original laden' }).click();
  await expect(page.getByText('Deine Wolke ist gerade nicht erreichbar. Hier bleibt die kleine Fassung.')).toBeVisible();
  await expect(img).toBeVisible();
});

/** A camera's EXIF block (big-endian TIFF): DateTimeOriginal 2019-10-18 14:32:05, GPS 50°49'38.4" N 6°54'0.6" E. */
function cameraExifApp1(): Buffer {
  const b: number[] = [];
  const u16 = (v: number) => b.push((v >> 8) & 0xff, v & 0xff);
  const u32 = (v: number) => b.push((v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  const at = (i: number, v: number) => { b[i] = (v >>> 24) & 0xff; b[i + 1] = (v >> 16) & 0xff; b[i + 2] = (v >> 8) & 0xff; b[i + 3] = v & 0xff; };
  b.push(0x4d, 0x4d); u16(42); u32(8);
  u16(2);
  u16(0x8769); u16(4); u32(1); const exifPtr = b.length; u32(0);
  u16(0x8825); u16(4); u32(1); const gpsPtr = b.length; u32(0);
  u32(0);
  at(exifPtr, b.length);
  u16(1); u16(0x9003); u16(2); u32(20); const dateAt = b.length; u32(0); u32(0);
  at(dateAt, b.length); for (const ch of '2019:10:18 14:32:05') b.push(ch.charCodeAt(0)); b.push(0);
  at(gpsPtr, b.length);
  u16(4);
  u16(1); u16(2); u32(2); b.push(0x4e, 0, 0, 0);
  u16(2); u16(5); u32(3); const latAt = b.length; u32(0);
  u16(3); u16(2); u32(2); b.push(0x45, 0, 0, 0);
  u16(4); u16(5); u32(3); const lonAt = b.length; u32(0);
  u32(0);
  const rat = (v: number) => { u32(Math.round(v * 100)); u32(100); };
  at(latAt, b.length); [50, 49, 38.4].forEach(rat);
  at(lonAt, b.length); [6, 54, 0.6].forEach(rat);
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...b];
  const len = payload.length + 2;
  return Buffer.from([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
}

test('1490bu: date and place from the photo, „Ort mitschicken“, album and tag while sharing', async ({ page }) => {
  await oeffne(page, 'size', false);
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: 'Moment teilen' }).click();
  // 5358: „Moment teilen“ opens the page „Neuer Moment“ — everybody ticked under „Für wen“.
  await expect(page.locator('[data-moment-page]')).toBeVisible();
  const jpg = Buffer.from(await page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
    const cx = cv.getContext('2d')!; cx.fillStyle = '#c63'; cx.fillRect(0, 0, 640, 480);
    return cv.toDataURL('image/jpeg', 0.8).split(',')[1];
  }), 'base64');
  // The camera's EXIF goes right behind the start of the JPEG.
  const withExif = Buffer.concat([jpg.subarray(0, 2), cameraExifApp1(), jpg.subarray(2)]);
  await page.locator('input[type="file"][accept="image/*,video/*"]').setInputFiles({ name: 'harz.jpg', mimeType: 'image/jpeg', buffer: withExif });

  // 5358: they stand in the closed card „Weitere Angaben“.
  await page.getByRole('button', { name: /Weitere Angaben/ }).click();
  const place = page.getByRole('switch', { name: 'Ort mitschicken' });
  await expect(place).toHaveAttribute('aria-checked', 'false');
  // 3444: the hint names the place as it would go — 3 places (≈ 100 m).
  await expect(page.getByText('50,827° N · 6,900° O · aus dem Foto. Ohne den Schalter bleibt der Ort nur bei dir.')).toBeVisible();
  await place.click();

  await page.getByRole('button', { name: 'Album: Kein Album' }).click();
  const albumSheet = page.getByRole('dialog').last();
  await expect(albumSheet.getByText('In welches Album?')).toBeVisible();
  await albumSheet.getByLabel('Name des Albums').fill('Harz');
  await albumSheet.getByRole('button', { name: 'Neues Album' }).click();
  await expect(page.getByRole('button', { name: 'Album: Harz' })).toBeVisible();
  await page.getByRole('button', { name: 'Stichwort', exact: true }).click();
  const tagSheet = page.getByRole('dialog').last();
  await tagSheet.getByLabel('Neues Stichwort').fill('Wandern');
  await tagSheet.getByRole('button', { name: 'Stichwort setzen' }).click();
  await expect(page.getByRole('button', { name: '„Wandern“ entfernen' })).toBeVisible();
  await page.getByRole('button', { name: 'Teilen', exact: true }).click();

  // The place travels (switched on), rounded to 3 places (3444); the capture time stays here.
  await expect.poll(async () => page.evaluate(() => {
    const feed = JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]');
    const mine = feed.find((m: { place?: unknown }) => m.place);
    return mine ? JSON.stringify(mine.place) : 'none';
  })).toBe('{"lat":50.827,"lon":6.9}');
  const labels = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments_labels') ?? '{}'));
  const entry = Object.values(labels.moments as Record<string, { takenAt?: string; tags?: string[] }>)[0];
  expect(entry.takenAt).toBe('2019-10-18T14:32:05');
  expect(entry.tags).toEqual(['Wandern', 'Harz']);
  expect(labels.albums.map((a: { name: string }) => a.name)).toEqual(['Harz']);

  // The own full view: „aus der Aufnahme" and the place „aus dem Foto".
  await host.getByRole('button', { name: /^Beitrag von .* öffnen$/ }).first().click();
  const view = page.getByRole('dialog');
  await expect(view.getByText('18. Oktober 2019')).toBeVisible();
  await expect(view.getByText('aus der Aufnahme', { exact: false })).toBeVisible();
  await expect(view.getByText('50,82733° N · 6,90017° O')).toBeVisible();
});

test('1490bu: a place someone sent along — „aus dem Foto, mitgeschickt“', async ({ page }) => {
  await oeffne(page, 'placeSent', false);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  const view = page.getByRole('dialog');
  await expect(view.getByText('48,13743° N · 11,57549° O')).toBeVisible();
  await expect(view.getByText('aus dem Foto, mitgeschickt', { exact: false })).toBeVisible();
});

test('1490bv: tags someone gave along are a suggestion — one tap takes one over', async ({ page }) => {
  await oeffne(page, 'tagsSent', false);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  const view = page.getByRole('dialog');
  await expect(view.getByText('Vorschlag')).toBeVisible();
  await view.getByRole('button', { name: '„Ausflug“ von Ben übernehmen' }).click();
  await expect(view.getByRole('button', { name: '„Ausflug“ entfernen' })).toBeVisible();
  await expect(view.getByRole('button', { name: '„Ausflug“ von Ben übernehmen' })).toHaveCount(0);
  await expect(view.getByRole('button', { name: '„Kegeln“ von Ben übernehmen' })).toBeVisible();
});

test('1490bv: with „Meine Stichwörter mitgeben“ the share sheet offers the moment\'s tags, and they travel', async ({ page }) => {
  await oeffne(page, 'size', false);
  await page.evaluate(() => localStorage.setItem('aregoland_moments_tags_give', '1'));
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: 'Moment teilen' }).click();
  // 5358: „Moment teilen“ opens the page „Neuer Moment“ — everybody ticked under „Für wen“.
  await expect(page.locator('[data-moment-page]')).toBeVisible();
  await page.locator('[data-moment-page]').getByRole('textbox').first().fill('Kegelabend');
  await page.getByRole('button', { name: /Weitere Angaben/ }).click();
  await expect(page.getByRole('switch', { name: 'Stichwörter mitgeben' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Stichwort', exact: true }).click();
  const tagSheet = page.getByRole('dialog').last();
  await tagSheet.getByLabel('Neues Stichwort').fill('Kegeln');
  await tagSheet.getByRole('button', { name: 'Stichwort setzen' }).click();
  const give = page.getByRole('switch', { name: 'Stichwörter mitgeben' });
  await expect(give).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Teilen', exact: true }).click();
  await expect.poll(async () => page.evaluate(() => {
    const feed = JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]');
    const mine = feed.find((m: { text: string }) => m.text === 'Kegelabend');
    return mine ? JSON.stringify(mine.tags ?? null) : 'none';
  })).toBe('["Kegeln"]');
});

test('3525: an open moment closes with the X at the start of its header', async ({ page }) => {
  await oeffne(page, 'size', false);
  await page.getByRole('button', { name: 'Beitrag von Ben öffnen' }).click();
  const view = page.getByRole('dialog');
  const close = view.getByRole('button', { name: 'Schließen', exact: true });
  await expect(close).toBeVisible();
  // Top left: the X stands before the author's name in the header row.
  const xBox = (await close.boundingBox())!;
  const nameBox = (await view.getByRole('heading', { name: 'Ben' }).boundingBox())!;
  expect(xBox.x).toBeLessThan(nameBox.x);
  await close.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('3892: the tile carries the download sign until the video is here; a load that stops says so, with „Erneut versuchen“', async ({ page }) => {
  await page.clock.install();
  await oeffne(page, 'smallVideo', false);
  const tile = page.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tile.locator('svg.lucide-download')).toHaveCount(1);
  await expect(tile.locator('svg.lucide-play')).toHaveCount(0);
  await tile.click();
  await page.getByRole('button', { name: 'Video laden' }).click();
  await expect(page.getByRole('progressbar', { name: 'Übertragung des Videos' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0);
  // No byte for 45 s: the box says nothing came, and offers the ask again.
  await page.clock.fastForward(46_000);
  await expect(page.getByText('Es ist nichts angekommen. Das Gerät, das es geschickt hat, antwortet gerade nicht – vielleicht ist die App dort zu.')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  const asks: string[] = await page.evaluate(() => {
    const w = window as unknown as { __asks: string[] };
    w.__asks = [];
    window.addEventListener('aregoland-moment-media-ask', (e) => w.__asks.push((e as CustomEvent<{ momentId: string }>).detail.momentId));
    return w.__asks;
  });
  expect(asks).toEqual([]);
  await page.getByRole('button', { name: 'Erneut versuchen' }).click();
  expect(await page.evaluate(() => (window as unknown as { __asks: string[] }).__asks)).toEqual(['moment-1490af']);
  await expect(page.getByRole('progressbar', { name: 'Übertragung des Videos' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0);
  // Bytes that started and stopped: the bar stays, the line under it says the transfer stood still.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('aregoland-moment-media-progress', { detail: { momentId: 'moment-1490af', received: 30, total: 100 } })));
  await expect(page.getByText('Wird übertragen: 90 MB von 300 MB')).toBeVisible();
  await page.clock.fastForward(46_000);
  await expect(page.getByText('Die Übertragung ist stehen geblieben. Die Verbindung zum Gerät, das es geschickt hat, ist abgerissen.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
});


test('3892: a video that lies here keeps the play sign on its tile', async ({ page }) => {
  await oeffne(page, 'videoHere', false);
  const tile = page.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tile.locator('svg.lucide-play')).toHaveCount(1);
  await expect(tile.locator('svg.lucide-download')).toHaveCount(0);
});

test('4115t/5358: „Für wen“ on „Neuer Moment“ — only the ticked members get the moment', async ({ page }) => {
  await oeffne(page, 'size', false);
  const host = page.locator('#tmp-1490af');
  await host.getByRole('button', { name: 'Moment teilen' }).click();
  const moment = page.locator('[data-moment-page]');
  await expect(page.getByRole('heading', { name: 'Neuer Moment' })).toBeVisible();
  // Everybody starts ticked; there is no row for me on a moment.
  await expect(moment.getByText('Alle aus Kegelclub')).toBeVisible();
  await moment.getByRole('button', { name: 'Ändern' }).click();
  await expect(moment.getByRole('checkbox', { name: 'Ben' })).toHaveAttribute('aria-checked', 'true');
  await expect(moment.getByRole('checkbox', { name: 'Cara' })).toHaveAttribute('aria-checked', 'true');
  await expect(moment.getByRole('checkbox', { name: /Ich/ })).toHaveCount(0);
  await moment.getByRole('checkbox', { name: 'Cara' }).click();
  await moment.getByRole('button', { name: 'Fertig' }).click();
  // 4395e: the line names the pick, not the whole group.
  await expect(moment.getByText('Ben · 1 von 2')).toBeVisible();
  await moment.getByRole('textbox').first().fill('Nur für Ben');
  await moment.getByRole('button', { name: 'Teilen', exact: true }).click();
  // After the share the page closes back to the group.
  await expect(moment).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() => {
    const feed = JSON.parse(localStorage.getItem('aregoland_moments') ?? '[]');
    const mine = feed.find((m: { text: string }) => m.text === 'Nur für Ben');
    return mine ? JSON.stringify((mine.recipients ?? []).map((r: { deviceId: string }) => r.deviceId)) : 'none';
})).toBe('["BEN-HANDY"]');
});
