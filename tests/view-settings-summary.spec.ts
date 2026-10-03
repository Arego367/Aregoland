import { test, expect, type Page } from '@playwright/test';

/**
 * Tage-Ansicht, Leiste „Ansicht einstellen“ zugeklappt (Deckblatt 2840, C).
 *
 * Vorher nahm die Zusammenfassung „3 Tage · Mo, Di, Mi, Do, Fr, Sa, So“ den
 * ganzen Platz, der Titel wurde zu „Ansicht ei…“. Jetzt gilt: zugeklappt weicht
 * der Stand, nie der Titel — und der Stand ist kurz gesagt („täglich“,
 * „Mo–Fr“). Gemessen bei 360 und 390 px, wie der Tester es sah.
 */

const TITLE = 'calendar.daysViewSettings';

async function mount(page: Page, width: number, rows: { title: string; summary: string }[]) {
  await page.setViewportSize({ width, height: 740 });
  await page.goto('/');
  await page.evaluate(
    async ({ width, rows }) => {
      const m = await import('/tests/view-settings-summary.mount.ts');
      await m.mountViewSettings(width, rows);
    },
    { width, rows },
  );
  return page.evaluate(async () => {
    const m = await import('/tests/view-settings-summary.mount.ts');
    return m.measure();
  });
}

for (const width of [360, 390]) {
  test(`${width} px: Titel bleibt ganz, kurze Stände passen`, async ({ page }) => {
    const rows = await mount(page, width, [
      { title: TITLE, summary: '3 Tage · täglich' },
      { title: TITLE, summary: '3 Tage · Mo–Fr' },
      { title: TITLE, summary: '3 Tage · Mo, Mi, Fr, So' },
    ]);
    for (const r of rows) {
      expect(r.titleCut).toBe(false);
      expect(r.summaryCut).toBe(false);
      expect(r.overflow).toBe(false);
    }
  });

  test(`${width} px: ein zu langer Stand kürzt sich selbst, nicht den Titel`, async ({ page }) => {
    const rows = await mount(page, width, [
      { title: TITLE, summary: '3 Tage · Mo, Di, Do–Sa · 08:00–20:00' },
      { title: TITLE, summary: '3 Tage · Mo, Di, Do, Fr, Sa · 08:00–20:00' },
    ]);
    for (const r of rows) {
      expect(r.titleCut).toBe(false);
      expect(r.summaryCut).toBe(true);
      expect(r.overflow).toBe(false);
    }
  });
}

test('ein Titel länger als die Zeile: Stand ist weg, Titel kürzt, nichts ragt hinaus', async ({ page }) => {
  const [r] = await mount(page, 360, [
    { title: 'Ansichtseinstellungen der Mehrtagesansicht anpassen und speichern', summary: '3 Tage · täglich' },
  ]);
  expect(r.titleCut).toBe(true);
  expect(r.summaryWidth).toBeLessThan(1);
  expect(r.overflow).toBe(false);
});
