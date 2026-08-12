import { test, expect, type Page } from '@playwright/test';

/**
 * Mehrtägige Termine in der Anzeige (5.4.4) — am echt gerenderten `DayView`.
 *
 * Warum es diesen Test gibt: Die Spanne lebt in EINEM gespeicherten Termin, die
 * Ansichten zeigen sie aber als Stücke — eines je Tag. Geht dieser Schritt
 * verloren, steht eine dreitägige Schulung nur am Montag im Kalender und der
 * Nutzer merkt es erst am Dienstag früh. Genauso still fällt der Teil nach
 * Mitternacht weg: der Termin sieht am ersten Tag richtig aus, und der
 * Folgetag bleibt leer.
 *
 * Geprüft wird deshalb Tag für Tag, was wirklich in der Tagesliste steht.
 */

const BASE = {
  id: 'ev-1',
  title: 'Schulung',
  reminder: 'none',
  color: 'blue',
};

async function mount(page: Page, events: Record<string, unknown>[], day: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ evs, d }) => {
      const m = await import('/tests/event-span-view.mount.ts');
      await m.mountDay(evs as never, d);
    },
    { evs: events, d: day },
  );
  await page.getByText('Termine', { exact: true }).first().waitFor();
}

/** Die Zeile eines Termins in der Tagesliste. */
const eventRow = (page: Page, title: string) => page.getByRole('button').filter({ hasText: title });

const SCHULUNG = {
  ...BASE,
  date: '2026-08-03',
  endDate: '2026-08-05',
  startTime: '09:00',
  duration: 'custom',
  customDurationMinutes: 480,
};

test('eine Spanne steht an jedem ihrer Tage — mit der Uhrzeit dieses Tages', async ({ page }) => {
  for (const day of ['2026-08-03', '2026-08-04', '2026-08-05']) {
    await mount(page, [SCHULUNG], day);
    await expect(eventRow(page, 'Schulung'), `Schulung fehlt am ${day}`).toBeVisible();
    await expect(eventRow(page, 'Schulung')).toContainText('09:00');
  }
});

test('vor und nach der Spanne bleibt der Tag frei', async ({ page }) => {
  await mount(page, [SCHULUNG], '2026-08-02');
  await expect(eventRow(page, 'Schulung')).toHaveCount(0);
  await mount(page, [SCHULUNG], '2026-08-06');
  await expect(eventRow(page, 'Schulung')).toHaveCount(0);
});

test('ein Termin ohne Spanne bleibt an seinem einen Tag', async ({ page }) => {
  const einTag = { ...BASE, title: 'Zahnarzt', date: '2026-08-03', startTime: '09:00', duration: '1h' };
  await mount(page, [einTag], '2026-08-03');
  await expect(eventRow(page, 'Zahnarzt')).toBeVisible();
  await mount(page, [einTag], '2026-08-04');
  await expect(eventRow(page, 'Zahnarzt')).toHaveCount(0);
});

test('über Mitternacht: der Folgetag zeigt das Stück ab 00:00', async ({ page }) => {
  const nacht = {
    ...BASE,
    title: 'Nachtschicht',
    date: '2026-08-03',
    startTime: '20:00',
    duration: 'custom',
    customDurationMinutes: 600, // 20:00–06:00
  };
  await mount(page, [nacht], '2026-08-03');
  await expect(eventRow(page, 'Nachtschicht')).toContainText('20:00');

  // Ohne die Zerlegung stünde hier gar nichts — der Termin „gehört" dem Vortag.
  await mount(page, [nacht], '2026-08-04');
  await expect(eventRow(page, 'Nachtschicht'), 'Auslauf am Folgetag fehlt').toContainText('00:00');
});

test('ganztägig über mehrere Tage steht an jedem Tag als Ganztägig', async ({ page }) => {
  const urlaub = {
    ...BASE,
    title: 'Urlaub',
    date: '2026-08-03',
    endDate: '2026-08-05',
    startTime: '00:00',
    duration: 'allday',
  };
  for (const day of ['2026-08-03', '2026-08-04', '2026-08-05']) {
    await mount(page, [urlaub], day);
    await expect(eventRow(page, 'Urlaub'), `Urlaub fehlt am ${day}`).toContainText('Ganztägig');
  }
});

test('Antippen an einem mittleren Tag öffnet den EINEN Termin', async ({ page }) => {
  // Kein „nur dieser Tag" wie bei einer Serie: Bearbeiten und Löschen treffen
  // immer die ganze Spanne. Dafür muss die Kennung des echten Termins ankommen.
  await mount(page, [SCHULUNG], '2026-08-04');
  await eventRow(page, 'Schulung').click();
  const opened = await page.evaluate(async () => {
    const m = await import('/tests/event-span-view.mount.ts');
    return m.readOpened();
  });
  expect(opened?.id).toBe('ev-1');
  expect(opened?.date, 'der angetippte Tag muss mitkommen').toBe('2026-08-04');
});

test('eine Wiederholung wiederholt die ganze Spanne', async ({ page }) => {
  const serie = { ...SCHULUNG, rrule: 'FREQ=WEEKLY' };
  // Zweites Vorkommen, mittlerer Tag: 10.–12.8., geprüft am 11.
  await mount(page, [serie], '2026-08-11');
  await expect(eventRow(page, 'Schulung'), 'zweites Vorkommen fehlt').toContainText('09:00');
  // Zwischen den Vorkommen bleibt es leer.
  await mount(page, [serie], '2026-08-07');
  await expect(eventRow(page, 'Schulung')).toHaveCount(0);
});
