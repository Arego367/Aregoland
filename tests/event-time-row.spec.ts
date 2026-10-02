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
