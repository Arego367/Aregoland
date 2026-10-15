/**
 * Der Monats-Schritt im Alltag-Kalender (5 Day Module.md 5.68): ein Tipp auf
 * „Weiter"/„Vorheriger" ist genau ein Monat, auch ab dem 29.-31. vor einem
 * Februar mit und ohne Schalttag und ueber den Jahreswechsel. Echter Kalender
 * ueber `alltag-wischen.mount.ts`, gestellte Uhr. Bis 2912 hiess die Datei
 * `1473b.test.ts` und lief in keinem Glob.
 */
import { test, expect, type Page } from '@playwright/test';

const VOR = 'Weiter';
const ZURUECK = 'Vorheriger';

async function mountAt(page: Page, iso: string): Promise<void> {
  await page.clock.install({ time: new Date(`${iso}T12:00:00`) });
  await page.goto('/');
  await page.clock.resume();
  await page.evaluate(async () => {
    const m = (await import('/tests/alltag-wischen.mount.ts')) as unknown as Record<string, () => Promise<void>>;
    await m.mountCalendar();
  });
  // 3300b: die Ansicht ist ein Auswahl-Knopf „Alltag ▾" mit Menü, keine Reiter-Leiste mehr.
  await page.getByRole('button', { name: 'Ansicht: Alltag' }).click();
  await page.getByRole('menuitem', { name: 'Monat' }).click();
}

async function kopf(page: Page): Promise<string> {
  return page.getByRole('button', { name: ZURUECK }).evaluate((el) => el.nextElementSibling?.textContent?.trim() ?? '');
}

async function erwartet(page: Page, jahr: number, monat: number): Promise<string> {
  // 3300b: steht der heutige Monat da, heißt das Datum der Leiste „Heute".
  return page.evaluate(
    ({ jahr, monat }) => {
      const now = new Date();
      if (now.getFullYear() === jahr && now.getMonth() === monat) return 'Heute';
      return new Date(jahr, monat, 1).toLocaleDateString('de', { month: 'short', year: '2-digit' });
    },
    { jahr, monat },
  );
}

function jm(zaehler: number): { jahr: number; monat: number } {
  return { jahr: Math.floor(zaehler / 12), monat: ((zaehler % 12) + 12) % 12 };
}

async function lauf(page: Page, start: string, schritte: Array<{ dir: -1 | 1; anzahl: number }>): Promise<void> {
  const [sj, sm] = start.split('-').map(Number);
  let zaehler = sj * 12 + (sm - 1);

  const { jahr, monat } = jm(zaehler);
  expect(await kopf(page), `Startmonat stimmt nicht (gestellt: ${start})`).toBe(await erwartet(page, jahr, monat));

  for (const { dir, anzahl } of schritte) {
    for (let i = 0; i < anzahl; i++) {
      await page.getByRole('button', { name: dir === 1 ? VOR : ZURUECK }).click();
      zaehler += dir;
      const soll = jm(zaehler);
      expect(
        await kopf(page),
        `ab ${start}: Schritt ${dir === 1 ? 'vorwaerts' : 'rueckwaerts'} Nr. ${i + 1} steht nicht auf dem Nachbarmonat`,
      ).toBe(await erwartet(page, soll.jahr, soll.monat));
    }
  }
}

const FAELLE: Array<{ tag: string; anlass: string }> = [
  { tag: '2027-01-29', anlass: '29. vor dem Februar OHNE Schalttag' },
  { tag: '2027-01-30', anlass: '30. vor dem Februar OHNE Schalttag' },
  { tag: '2027-01-31', anlass: '31. vor dem Februar OHNE Schalttag' },
  { tag: '2024-01-29', anlass: '29. vor dem SCHALT-Februar' },
  { tag: '2024-01-31', anlass: '31. vor dem SCHALT-Februar' },
  { tag: '2026-08-31', anlass: 'der Fall vom Deckblatt (31.08.2026)' },
  { tag: '2026-03-31', anlass: 'rueckwaerts sofort in den Februar' },
  { tag: '2026-12-31', anlass: 'Jahreswechsel vom 31.12.' },
];

for (const fall of FAELLE) {
  test(`Monat: ein Schritt ist genau ein Monat — ab ${fall.tag} (${fall.anlass})`, async ({ page }) => {
    await mountAt(page, fall.tag);
    await lauf(page, fall.tag, [
      { dir: 1, anzahl: 14 },
      { dir: -1, anzahl: 28 },
      { dir: 1, anzahl: 14 },
    ]);
  });
}
