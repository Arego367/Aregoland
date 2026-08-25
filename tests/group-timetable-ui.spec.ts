/**
 * Der Stundenplan-Bereich einer Gruppe (11.28) — an der echten Komponente.
 *
 * Was hier festgenagelt wird, ist genau das, wofür Aras den Bereich wollte:
 * der heutige Tag steht gross da, und darunter steht, WAS MIT MUSS. Diese
 * Verbindung — Pack-Posten hängen an der STUNDE, nicht am Tag — kann man am
 * Bildschirm leicht verlieren, ohne dass irgendetwas rot wird: die Fächer
 * stünden weiter richtig da, nur der Turnbeutel bliebe zu Hause.
 *
 * Dazu die zwei Zusicherungen, die der Smoke (`group-timetable.smoke.mjs`)
 * nicht erreicht, weil sie an der Oberfläche hängen:
 *   • Eine eingetragene Stunde erscheint sofort im Plan UND wird verteilt.
 *   • Wer nichts ändern darf, sieht den Plan trotzdem — aber keine Bedien-
 *     elemente, die nichts tun.
 *
 * Läuft als:  npx playwright test tests/group-timetable-ui.spec.ts
 */

import { test, expect, type Page } from '@playwright/test';

const HOST = '#timetable-host';
const TAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'];

/**
 * Welcher Tag der Bereich als „heute" zeigt — dieselbe Rechnung wie in der
 * Komponente (`heuteIndex`). Am Wochenende gibt es keinen Schultag, dann steht
 * dort der kommende Montag. Ohne diese Spiegelung liefe der Lauf samstags gegen
 * einen leeren Tag und wäre je nach Wochentag rot.
 */
function heuteIndex(): number {
  const wd = new Date().getDay();
  return wd === 0 || wd === 6 ? 0 : wd - 1;
}
function morgenIndex(heute: number): number {
  return heute >= 4 ? 0 : heute + 1;
}

async function mount(page: Page, fn: 'mountMitPlan' | 'mountOhnePlan' | 'mountNurLesend'): Promise<void> {
  const heute = heuteIndex();
  await page.goto('/');
  await page.evaluate(async ([name, h, m]) => {
    const mod = (await import('/tests/group-timetable-ui.mount.ts')) as unknown as
      Record<string, (a?: string, b?: string) => Promise<void>>;
    await mod[name as string]!(h as string, m as string);
  }, [fn, String(heute), String(morgenIndex(heute))]);
  await expect(page.locator(HOST)).toBeVisible();
}

test('heute steht gross da, mit seinen Fächern', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  await expect(wirt.getByText('Stundenplan', { exact: true })).toBeVisible();
  await expect(wirt.getByText('Deutsch', { exact: true })).toBeVisible();
  await expect(wirt.getByText('Schwimmen', { exact: true })).toBeVisible();
  // Der Raum reist mit, wenn er eingetragen ist.
  await expect(wirt.getByText('R 12')).toBeVisible();
});

test('„was muss mit" kommt aus den Stunden des Tages', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  // Beide Posten der heutigen Schwimm-Stunde stehen im Kasten …
  await expect(wirt.getByText('Schwimmzeug', { exact: true })).toBeVisible();
  await expect(wirt.getByText('Handtuch', { exact: true })).toBeVisible();
  // … und der Posten von MORGEN steht in der Morgen-Zeile, nicht im Kasten.
  await expect(wirt.getByText(/mit: Sportsachen/)).toBeVisible();
});

test('eine eingetragene Stunde erscheint im Plan und wird verteilt', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  const vorher = await page.evaluate(() => window.__ttAnnounced);

  await wirt.getByRole('button', { name: 'Stunde eintragen' }).click();
  const blatt = page.getByRole('dialog', { name: 'Stunde' });
  await blatt.getByRole('textbox', { name: 'Fach' }).fill('Erdkunde');
  await blatt.getByRole('button', { name: 'Speichern' }).click();

  await expect(wirt.getByText('Erdkunde', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__ttAnnounced)).toBe(vorher + 1);
});

test('ohne Änder-Recht bleibt der Plan lesbar, ohne wirkungslose Knöpfe', async ({ page }) => {
  await mount(page, 'mountNurLesend');
  const wirt = page.locator(HOST);
  // Der Plan ist da …
  await expect(wirt.getByText('Deutsch', { exact: true })).toBeVisible();
  // … aber nichts, was ändern würde.
  await expect(wirt.getByRole('button', { name: 'Stunde eintragen' })).toHaveCount(0);
  await expect(wirt.getByRole('button', { name: 'Stundenplan anlegen' })).toHaveCount(0);
  // Und die Stunden-Zeile ist kein Bedienelement, das nichts tut.
  await expect(wirt.getByRole('button', { name: /ändern$/ })).toHaveCount(0);
});

test('ohne Plan sagt der Bereich, was zu tun ist', async ({ page }) => {
  await mount(page, 'mountOhnePlan');
  const wirt = page.locator(HOST);
  await expect(wirt.getByText(/Noch kein Stundenplan/)).toBeVisible();
  await expect(wirt.getByRole('button', { name: 'Stundenplan anlegen' })).toBeVisible();
});

test('jedes Bedienelement hat einen Namen und ist gross genug (R5)', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  // Die Wochen-Tabelle mit aufklappen — sie liegt hinter dem Aufklapp.
  await page.locator(HOST).getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400); // Aufklapp-Bewegung ausklingen lassen

  const maengel = await page.evaluate((sel) => {
    const raus: string[] = [];
    const wirt = document.querySelector(sel);
    if (!wirt) return ['Wirt nicht gefunden'];
    for (const el of wirt.querySelectorAll('button, a[href], [role="radio"], input, select, textarea')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // Der Name darf auch von einem <label for> kommen — den löst
      // `getBoundingClientRect` nicht auf, darum hier beides prüfen.
      const beschriftet = el.id ? !!wirt.querySelector(`label[for="${el.id}"]`) : false;
      const name = (el.getAttribute('aria-label') || el.textContent || '').trim();
      if (!name && !beschriftet) raus.push(`ohne Namen: ${el.tagName}.${(el as HTMLElement).className.slice(0, 40)}`);
      if (r.width < 44 || r.height < 44) raus.push(`zu klein (${Math.round(r.width)}×${Math.round(r.height)}): ${name.slice(0, 40)}`);
    }
    return raus;
  }, HOST);
  expect(maengel).toEqual([]);
});

test('eine Zelle im Wochen-Raster antippen trägt genau dort ein', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  await wirt.getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);

  // Eine garantiert LEERE Zelle. Der Aufbau belegt heute UND morgen — welche
  // Wochentage das sind, hängt vom Kalender ab, darum wird der freie Tag
  // gerechnet statt angenommen. Ein fest eingetragener „Mittwoch" wäre an einem
  // Dienstag rot und an einem Montag grün.
  const heute = heuteIndex();
  const belegt = new Set([heute, morgenIndex(heute)]);
  const freierTag = [0, 1, 2, 3, 4].find((d) => !belegt.has(d))!;
  const freierName = TAGE[freierTag];
  const andererTag = [0, 1, 2, 3, 4].find((d) => !belegt.has(d) && d !== freierTag)!;

  // Bewusst die DRITTE Stunde, nicht die erste: die erste ist zugleich das,
  // was das Blatt ohne Vorbelegung anbietet — dort sähe ein Blatt, das die
  // Zelle ignoriert, genauso aus wie eines, das sie übernimmt.
  const zelle = wirt.getByRole('button', { name: new RegExp(`^${freierName}, 3\\. Stunde.*noch kein Fach`) });
  await expect(zelle).toHaveCount(1);
  await zelle.click();

  // Das Blatt kommt mit GENAU dieser Zelle vorbelegt — nicht mit dem heutigen
  // Tag und nicht mit der ersten Raster-Zeile.
  const blatt = page.getByRole('dialog', { name: 'Stunde' });
  // Das Auswahl-Feld trägt seinen Namen („Wochentag"), der WERT steht als Text
  // darin — darum wird der Text gelesen, nicht der Name.
  await expect(blatt.getByRole('button', { name: 'Wochentag' })).toContainText(freierName);
  await expect(blatt.getByRole('button', { name: 'Stunde' }), 'das Blatt nahm nicht die angetippte Zeile')
    .toContainText('3. Stunde');
  await blatt.getByRole('textbox', { name: 'Fach' }).fill('Chemie');
  await blatt.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForTimeout(300);

  // Sie steht jetzt in ihrer Zelle — und nur dort.
  await expect(wirt.getByRole('button', { name: new RegExp(`^${freierName}, 3\\. Stunde.*Chemie`) })).toHaveCount(1);
  await expect(wirt.getByRole('button', { name: new RegExp(`^${TAGE[andererTag]}, 3\\. Stunde.*Chemie`) })).toHaveCount(0);
  await expect(wirt.getByRole('button', { name: new RegExp(`^${freierName}, 1\\. Stunde.*Chemie`) })).toHaveCount(0);
});

test('eine gefüllte Zelle öffnet ihre Stunde zum Ändern', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  await wirt.getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);
  // Deutsch liegt am heutigen Tag in der ersten Stunde (siehe Aufbau).
  await wirt.getByRole('button', { name: /1\. Stunde.*Deutsch/ }).first().click();
  const blatt = page.getByRole('dialog', { name: 'Stunde' });
  // Das Blatt trägt den Bestand, nicht ein leeres Formular — sonst legte ein
  // Tipp auf eine belegte Zelle stillschweigend eine zweite Stunde an.
  await expect(blatt.getByRole('textbox', { name: 'Fach' })).toHaveValue('Deutsch');
  await expect(blatt.getByRole('button', { name: 'Stunde streichen' })).toBeVisible();
});

test('das Zeitraster wird einmal gesetzt und gilt für alle Tage', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  await wirt.getByRole('button', { name: 'Zeiten der Stunden' }).click();
  const blatt = page.getByRole('dialog', { name: 'Zeiten der Stunden' });

  // Aras' Fall: die erste Stunde beginnt hier um 08:10, nicht um 08:00.
  await blatt.getByRole('textbox', { name: '1. Stunde: Beginn' }).fill('08:10');
  await blatt.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForTimeout(300);

  // Die Zeit steht in der Tages-Ansicht — sie taucht mehrfach auf (Zeile der
  // ersten Stunde und die Spanne oben), darum wird gezählt statt „sichtbar".
  expect(await wirt.getByText('08:10–08:45').count()).toBeGreaterThan(0);
  // … und im Wochen-Raster, also für JEDEN Tag: das Raster ist die eine
  // Zeitachse, nicht eine je Wochentag.
  await wirt.getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);
  for (const tag of TAGE) {
    await expect(
      wirt.getByRole('button', { name: new RegExp(`^${tag}, 1\\. Stunde, 08:10 bis 08:45`) }),
      `${tag} hat die neue Zeit nicht`,
    ).toHaveCount(1);
  }
});

test('Pausen stehen nicht im Raster — dort ist nichts einzutragen', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  await wirt.getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);
  // Das Standard-Raster hat zwei Pausen. Stünden sie mit im Raster, wären das
  // zwei Zeilen voller Striche — Platz, den die Spalten für ihre Wörter
  // brauchen. Der Zeilenkopf trägt den vollen Namen als `title`.
  const zeilenNamen = await wirt.locator('tbody th abbr').evaluateAll(
    (els) => els.map((e) => e.getAttribute('title') ?? ''),
  );
  expect(zeilenNamen.length).toBeGreaterThan(0);
  expect(zeilenNamen.filter((n) => /Pause/.test(n)), 'eine Pause steht im Raster').toEqual([]);
  expect(zeilenNamen.filter((n) => /Stunde/.test(n)).length, 'keine Stunden im Raster').toBeGreaterThan(0);
});

test('das Raster steht ganz im Bild — auch auf dem schmalsten Schirm', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  await page.setViewportSize({ width: 320, height: 900 });
  const wirt = page.locator(HOST);
  await wirt.getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);
  const mass = await wirt.locator('table').evaluate((t) => ({
    quer: t.scrollWidth - t.clientWidth,
    zelle: Math.round(t.querySelector('td')!.getBoundingClientRect().width),
  }));
  expect(mass.quer, 'das Raster rollt quer').toBeLessThanOrEqual(1);
  expect(mass.zelle, `Zelle nur ${mass.zelle} px breit`).toBeGreaterThanOrEqual(44);
});
