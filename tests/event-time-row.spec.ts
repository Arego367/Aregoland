import { test, expect } from '@playwright/test';

/**
 * „Uhrzeit" und „Bis" teilen sich eine Zeile (Karte 5.4, 2842).
 *
 * Warum es diesen Test gibt: Auf 390 px Handy-Breite stand jede der beiden
 * Uhrzeiten auf einer eigenen vollen Zeile, obwohl 2 × 128 px (`basis-32`)
 * nebeneinander passen. Das Eingabefeld der Uhrzeit-Form (0.1.37) brachte die
 * Mindestbreite eines `<input>` mit (rund 20 Zeichen) — das Feld ließ sich
 * nicht unter ~170 px drücken, die Reihe brach um. Seitdem trägt das Feld
 * selbst keine Mindestbreite mehr; die Hülle teilt den Platz auf.
 */
test('Uhrzeit und Bis stehen auf 390 px nebeneinander', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/event-duration.mount.ts');
    await m.mountEventForm();
  });
  const start = page.getByLabel('Uhrzeit', { exact: true });
  const end = page.getByLabel('Bis', { exact: true });
  await end.waitFor();
  // Das Formular fährt herein — erst nach dem Ende der Bewegung messen,
  // sonst liegen die beiden Messungen in verschiedenen Bildern.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  const a = (await start.boundingBox())!;
  const b = (await end.boundingBox())!;
  // Gleiche Zeile: gleiche Oberkante, „Bis" rechts neben „Uhrzeit".
  expect(Math.abs(a.y - b.y)).toBeLessThan(1);
  expect(b.x).toBeGreaterThan(a.x + a.width);
});

/**
 * 3693 (0.1.113): the appointment is a page with cards. In the card „Termin"
 * Datum | Bis-Datum share a row from 360 px, Uhrzeit | Bis | Dauer share the
 * next at 390 px; below that Dauer drops under (`basis-26` = 104 px, the width
 * below which a time field cuts its digits — at 375 px `basis-24` kept one row
 * and cut „09:00" by 2 px, 3693r), and the duration stands like a clock in its field („01:00") while its
 * list writes it out („1 Stunde"). The main button sits outside the scrolling
 * list, at the bottom.
 */
test('Termin-Seite: Datum-Zeile, Zeit-Zeile mit Dauer als Uhr, Knopf unten fest', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/event-duration.mount.ts');
    await m.mountEventForm();
  });
  await expect(page.getByRole('heading', { name: 'Neuer Termin' })).toBeVisible();
  const date = (await page.getByLabel('Datum', { exact: true }).boundingBox())!;
  const endDate = (await page.getByLabel('Bis-Datum', { exact: true }).boundingBox())!;
  expect(Math.abs(date.y - endDate.y)).toBeLessThan(1);
  // 375 px: Dauer stands on its own line, so the times keep their full width.
  await page.setViewportSize({ width: 375, height: 740 });
  const start375 = (await page.getByLabel('Uhrzeit', { exact: true }).boundingBox())!;
  const dur375 = (await page.locator('#event-duration').boundingBox())!;
  expect(dur375.y - start375.y).toBeGreaterThan(20);
  await page.setViewportSize({ width: 390, height: 740 });
  const start = (await page.getByLabel('Uhrzeit', { exact: true }).boundingBox())!;
  const durationField = page.locator('#event-duration');
  const dur = (await durationField.boundingBox())!;
  expect(Math.abs(start.y - dur.y)).toBeLessThan(4); // the input sits 1 px inside its frame; a wrapped row is ~80 px lower
  await expect(durationField).toContainText('01:00');
  await durationField.click();
  await expect(page.getByRole('menuitemradio', { name: '1 Stunde' })).toBeVisible();
  await page.keyboard.press('Escape');
  // The main button stays at the bottom of the page, under the scrolling list.
  const save = (await page.getByRole('button', { name: 'Termin erstellen' }).boundingBox())!;
  expect(save.y + save.height).toBeGreaterThan(740 - 80);
});
