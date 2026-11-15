/**
 * Der Monats-Schritt im Alltag-Kalender (5 Day Module.md 5.68): ein Wisch über
 * den Inhalt ist genau ein Monat (die Pfeile sind seit 4111 weg), auch ab dem
 * 29.-31. vor einem
 * Februar mit und ohne Schalttag und ueber den Jahreswechsel. Echter Kalender
 * ueber `alltag-wischen.mount.ts`, gestellte Uhr. Bis 2912 hiess die Datei
 * `1473b.test.ts` und lief in keinem Glob.
 */
import { test, expect, type Page } from '@playwright/test';
import { leistenDatum, wischen } from './alltag-leiste.helpers';

async function mountAt(page: Page, iso: string): Promise<void> {
  await page.clock.install({ time: new Date(`${iso}T12:00:00`) });
  await page.goto('/');
  await page.clock.resume();
  await page.evaluate(async () => {
    const m = (await import('/tests/alltag-wischen.mount.ts')) as unknown as Record<string, () => Promise<void>>;
    await m.mountCalendar();
  });
  // 4111: Symbol-Reiter Monat · Woche · Tag, der Name wird vorgelesen.
  await page.getByRole('tab', { name: 'Monat', exact: true }).click();
}

const kopf = leistenDatum;

async function erwartet(page: Page, jahr: number, monat: number): Promise<string[]> {
  // 4927: der Monat wächst mit dem Platz — „Oktober 2026", „Oktober 26" oder „Okt. 26".
  return page.evaluate(
    ({ jahr, monat }) => ([
      { month: 'long', year: 'numeric' }, { month: 'long', year: '2-digit' }, { month: 'short', year: '2-digit' },
    ] as const).map((o) => new Date(jahr, monat, 1).toLocaleDateString('de', o)),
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
  expect(await erwartet(page, jahr, monat), `Startmonat stimmt nicht (gestellt: ${start})`).toContain(await kopf(page));

  for (const { dir, anzahl } of schritte) {
    for (let i = 0; i < anzahl; i++) {
      await wischen(page, dir);
      zaehler += dir;
      const soll = jm(zaehler);
      expect(
        await erwartet(page, soll.jahr, soll.monat),
        `ab ${start}: Schritt ${dir === 1 ? 'vorwaerts' : 'rueckwaerts'} Nr. ${i + 1} steht nicht auf dem Nachbarmonat`,
      ).toContain(await kopf(page));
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
