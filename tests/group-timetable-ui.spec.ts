/**
 * Der Stundenplan-Bereich einer Gruppe (11.31) — an der echten Komponente.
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

type Aufbau =
  | 'mountMitPlan' | 'mountOhnePlan' | 'mountNurLesend'
  | 'mountMitBild' | 'mountAusHaus' | 'mountLeereQuelle'
  | 'mountHausWaehlbar' | 'mountBildWaehlbar' | 'mountBildOhneBytes';

async function mount(page: Page, fn: Aufbau): Promise<void> {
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

// ── Schritt I: die beiden anderen Quellen ───────────────────────────────────

test('Bild-Quelle: das Foto IST der Plan, und es hat einen Namen', async ({ page }) => {
  await mount(page, 'mountMitBild');
  const wirt = page.locator(HOST);
  // Der Name ist nicht Beiwerk: für die Sprachausgabe IST er das Bild (R5).
  // Ein `alt`-loses Foto wäre hier eine stumme Fläche, und der ganze Bereich
  // hätte für ein blindes Elternteil keinen Inhalt.
  const bild = wirt.getByRole('img', { name: 'Stundenplan 3a' });
  await expect(bild).toHaveCount(1);
  // Kein Raster: aus einem Foto liest die App nichts heraus, also tut sie auch
  // nicht so. Eine leere Tabelle daneben wäre eine Lüge über den Inhalt.
  await expect(wirt.locator('table')).toHaveCount(0);
  await expect(wirt.getByRole('button', { name: /Ganze Woche/ })).toHaveCount(0);
});

test('Bild-Quelle ohne Bytes: der Name bleibt, und die Stelle sagt, wo das Bild nicht ist', async ({ page }) => {
  await mount(page, 'mountBildOhneBytes');
  const wirt = page.locator(HOST);
  // Der Name reist mit dem Plan, nicht mit den Bytes — er bleibt stehen (0.1.69).
  await expect(wirt.getByText('Stundenplan 3a', { exact: true })).toBeVisible();
  // Einer der Sätze aus 10.14a: im Browser läuft kein Byte-Transport, also sagt
  // die Stelle, was sie weiß — je nachdem, ob das Konto weitere Geräte hat.
  await expect(wirt.getByText(/Die Datei liegt auf keinem deiner Geräte\.|Ob eines sie doch hat, kann nur die Aregoland-App nachsehen\./))
    .toBeVisible();
  // Kein Wort, das eine Ankunft verspricht (P16), und kein totes Bild.
  await expect(wirt.getByText(/unterwegs|lädt|Wird geladen/)).toHaveCount(0);
  await expect(wirt.getByRole('img', { name: 'Stundenplan 3a' })).toHaveCount(0);
});

test('Bild-Quelle: Schluss-Zeit und was mitmuss hängen am Wochentag', async ({ page }) => {
  await mount(page, 'mountMitBild');
  const wirt = page.locator(HOST);
  const heute = heuteIndex();
  const anderer = heute === 2 ? 3 : 2;

  await wirt.getByRole('button', { name: `${TAGE[anderer]} eintragen` }).click();
  const blatt = page.getByRole('dialog');
  await expect(blatt).toBeVisible();
  await blatt.getByLabel('Schluss').fill('13:15');
  await blatt.getByRole('textbox', { name: 'Was muss mit' }).fill('Schwimmzeug, Handtuch');
  await blatt.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForTimeout(300);

  // Am eingetragenen Tag steht beides — und NUR dort. Hinge es am Plan statt am
  // Tag, stünde das Schwimmzeug plötzlich an jedem Wochentag.
  const zeile = wirt.getByRole('button', { name: `${TAGE[anderer]} eintragen` });
  await expect(zeile).toContainText('bis 13:15');
  await expect(zeile).toContainText('Schwimmzeug');
  const nachbar = wirt.getByRole('button', { name: `${TAGE[anderer === 4 ? 0 : anderer + 1]} eintragen` });
  await expect(nachbar).not.toContainText('Schwimmzeug');

  // Und der Kasten „Was muss mit" zeigt HEUTE — nicht irgendeinen Tag. Ohne
  // diese Prüfung wäre „nimm den Tag“ von „nimm den ersten, den du findest“
  // nicht zu unterscheiden, und der Kasten sagte an jedem Wochentag dasselbe.
  // Genau das ist Aras' Punkt: „morgen ist was anders drin".
  await expect(wirt.getByText('Heute nichts Besonderes.')).toBeVisible();
  await wirt.getByRole('button', { name: `${TAGE[heute]} eintragen` }).click();
  const heuteBlatt = page.getByRole('dialog');
  await heuteBlatt.getByRole('textbox', { name: 'Was muss mit' }).fill('Turnbeutel');
  await heuteBlatt.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForTimeout(300);
  await expect(wirt.getByText('Heute nichts Besonderes.')).toHaveCount(0);
  await expect(wirt.getByText('Turnbeutel', { exact: true })).toBeVisible();

  // Und der Bereich hat den Plan zum Verteilen gemeldet — er reist P2P.
  expect(await page.evaluate(() => window.__ttAnnounced)).toBeGreaterThan(0);
});

test('Haus-Quelle: der Plan kommt aus dem Haus, samt Ausfall', async ({ page }) => {
  await mount(page, 'mountAusHaus');
  const wirt = page.locator(HOST);
  await expect(wirt.getByText('Mathe', { exact: true })).toBeVisible();
  await expect(wirt.getByText('Grundschule Nord', { exact: false })).toBeVisible();
  // Ausfall steht in WORTEN da, nicht nur als Durchstreichung: wer die Linie
  // nicht sieht, muss es trotzdem lesen können (R5).
  await expect(wirt.getByText('fällt aus', { exact: true })).toBeVisible();
  await expect(wirt.getByText('Frau krank', { exact: true })).toBeVisible();
  // Standard ist wenig (R6): ohne Schalter reisen Lehrkraft und Raum NICHT mit.
  await expect(wirt.getByText('Frau Adam', { exact: false })).toHaveCount(0);
  await expect(wirt.getByText('R 3', { exact: false })).toHaveCount(0);
});

test('Haus-Quelle: das Raster ist reine Anzeige, kein Knopf der nichts tut', async ({ page }) => {
  await mount(page, 'mountAusHaus');
  const wirt = page.locator(HOST);
  await wirt.getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);
  const heute = heuteIndex();
  // Die Zelle trägt ihren Namen (sie sagt, WO sie steht) — aber sie ist kein
  // Knopf: der Plan gehört den Lehrkräften, hier wird er gelesen. Ein Knopf,
  // der nichts tut, wird von der Sprachausgabe angekündigt und fängt die
  // Tastatur ein.
  const zellenKnoepfe = await wirt.locator('td button').count();
  expect(zellenKnoepfe, 'Haus-Raster hat antippbare Zellen').toBe(0);
  await expect(wirt.locator('table')).toContainText('Mathe');
  // Gegenprobe: beim eigenen Plan SIND es Knöpfe — sonst würde diese Prüfung
  // auch dann grün, wenn das Raster gar keine Zellen mehr zeichnet.
  await mount(page, 'mountMitPlan');
  await page.locator(HOST).getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);
  expect(
    await page.locator(HOST).locator('td button').count(),
    'eigenes Raster hat keine antippbaren Zellen',
  ).toBeGreaterThan(0);
  expect(heute).toBeGreaterThanOrEqual(0);
});

test('leere Quelle nimmt dem Plan nicht die Sicht — Aras’ „ersetzbar“', async ({ page }) => {
  await mount(page, 'mountLeereQuelle');
  const wirt = page.locator(HOST);
  // Gewählt ist „Aus Haus", von dort kam nichts — trotzdem steht sein Bild da,
  // und der Bereich sagt, warum. Eine leere Seite wäre die falsche Antwort:
  // das Umschalten darf nichts wegnehmen, auch nicht die Sicht darauf.
  await expect(wirt.getByRole('img', { name: 'Stundenplan 3a' })).toHaveCount(1);
  await expect(wirt.getByText(/liegt noch nichts/)).toBeVisible();
  await expect(wirt.getByText(/Gezeigt wird: Bild/)).toBeVisible();
});

test('die drei Quellen sind ein Schalter am selben Plan', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  await expect(wirt.getByText('Deutsch', { exact: true })).toBeVisible();

  await wirt.getByRole('radio', { name: 'Bild', exact: true }).click();
  await page.waitForTimeout(300);
  // Umgeschaltet auf eine leere Quelle — die eigenen Stunden stehen weiter da
  // (nichts geht weg), und der Weg zum Bild ist sichtbar.
  await expect(wirt.getByText('Deutsch', { exact: true })).toBeVisible();
  await expect(wirt.getByRole('button', { name: /Bild hinzufügen/ })).toBeVisible();

  await wirt.getByRole('radio', { name: 'Selbst', exact: true }).click();
  await page.waitForTimeout(300);
  await expect(wirt.getByText('Deutsch', { exact: true })).toBeVisible();
  await expect(wirt.getByRole('button', { name: /Ganze Woche/ })).toBeVisible();
});

// ── Die Wege, die ein Mensch wirklich klickt ────────────────────────────────
// Die Fälle oben setzen den Zustand im Prüfstand. Diese beiden stellen ihn über
// die OBERFLÄCHE her — sonst bliebe genau die Hälfte des Wegs ungeprüft: die
// Blätter „Aus einem Haus holen" und „Bild des Plans" selbst.

test('aus dem Haus holen: der Schalter entscheidet, ob die Lehrkraft mitreist', async ({ page }) => {
  await mount(page, 'mountHausWaehlbar');
  const wirt = page.locator(HOST);

  // Erster Durchgang: Schalter AUS (der Standard) — nur Fächer und Zeiten.
  await wirt.getByRole('button', { name: /Aus einem Haus holen/ }).click();
  const blatt = page.getByRole('dialog');
  await expect(blatt).toBeVisible();
  await expect(blatt.getByText(/Grundschule Nord/)).toBeVisible();
  await blatt.getByRole('button', { name: 'Holen' }).click();
  await page.waitForTimeout(400);

  await expect(wirt.getByText('Mathe', { exact: true })).toBeVisible();
  await expect(wirt.getByText('Frau Adam', { exact: false })).toHaveCount(0);
  await expect(wirt.getByText('fällt aus', { exact: true })).toBeVisible();

  // Zweiter Durchgang: Schalter AN — jetzt kommen Lehrkraft und Raum mit.
  // Über den Schalter geprüft, nicht über einen vorbereiteten Zustand: sonst
  // wäre nicht gesagt, dass die Oberfläche ihn überhaupt weiterreicht (R6).
  await wirt.getByRole('button', { name: /Neu holen/ }).click();
  const blatt2 = page.getByRole('dialog');
  await blatt2.getByRole('switch', { name: /Lehrkraft und Raum mitnehmen/ }).click();
  await blatt2.getByRole('button', { name: 'Holen' }).click();
  await page.waitForTimeout(400);
  await expect(wirt.getByText('Frau Adam', { exact: false })).toBeVisible();
});

test('ein Bild wählen: erst mit Namen wird gespeichert', async ({ page }) => {
  await mount(page, 'mountBildWaehlbar');
  const wirt = page.locator(HOST);

  await wirt.getByRole('button', { name: /Bild hinzufügen/ }).click();
  const blatt = page.getByRole('dialog');
  await expect(blatt).toBeVisible();
  // Der Weg zum PDF steht da — nicht eine Absage ohne Grund (P14).
  await expect(blatt.getByText(/Bildschirmfoto/)).toBeVisible();

  // Ohne Bild und ohne Namen geht nichts — und zwar sichtbar, nicht still.
  await expect(blatt.getByRole('button', { name: 'Speichern' })).toBeDisabled();

  await blatt.locator('input[type="file"]').setInputFiles({
    name: 'plan.png',
    mimeType: 'image/png',
    // 1×1-Punkt — geprüft wird der WEG, nicht wie das Bild aussieht.
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await page.waitForTimeout(400);
  // Bild da, Name fehlt noch: immer noch gesperrt. Ein namenloses Bild wäre
  // für die Sprachausgabe eine stumme Fläche (R5) — darum ist der Name hier
  // Pflichtfeld und nicht Beiwerk.
  await expect(blatt.getByRole('button', { name: 'Speichern' })).toBeDisabled();

  await blatt.getByRole('textbox', { name: 'Name des Bildes' }).fill('Stundenplan 4b');
  await blatt.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForTimeout(500);

  await expect(wirt.getByRole('img', { name: 'Stundenplan 4b' })).toHaveCount(1);
  // Und es reist: der Plan ZUM VERTEILEN gemeldet — und der Blob eigens
  // hinterher. Beides ist nötig; nur der Plan hiesse, beim anderen stünde
  // dauerhaft „liegt nicht auf diesem Gerät", ohne dass hier etwas auffiele.
  expect(await page.evaluate(() => window.__ttAnnounced)).toBeGreaterThan(0);
  const anhaenge = await page.evaluate(() => window.__ttAttachments);
  expect(anhaenge.length, 'das Bild selbst wurde nie gefächert').toBeGreaterThan(0);
  expect(anhaenge[0].empfaenger, 'gefächert, aber an niemanden').toBeGreaterThan(0);
  // Und der Blob trägt IM SPEICHER die Gruppen-Kennung: daran — und nur daran
  // — findet ihn das Aufräumen beim Austritt wieder (`deleteAttachmentsForGroup`,
  // R6). Gemessen am gespeicherten Blob, nicht am Fanout-Ereignis: das trägt
  // seine Kennung getrennt und sähe auch dann richtig aus, wenn im Speicher
  // eine Waise läge.
  const gespeichert = await page.evaluate(async (id) => {
    const mod = (await import('/tests/group-timetable-ui.mount.ts')) as unknown as
      { blobGruppe: (a: string) => Promise<string | null> };
    return mod.blobGruppe(id);
  }, anhaenge[0].attachmentId);
  expect(gespeichert, 'Blob ohne Gruppen-Kennung: bleibt beim Austritt liegen').toBe('g-test');
});

// ── Schritt J: die Pack-Liste ──────────────────────────────────────────────

test('was mitmuss lässt sich einpacken — oder lassen', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);

  const schwimmzeug = wirt.getByRole('checkbox', { name: 'Schwimmzeug' });
  const handtuch = wirt.getByRole('checkbox', { name: 'Handtuch' });
  await expect(schwimmzeug).toHaveAttribute('aria-checked', 'false');
  await expect(handtuch).toHaveAttribute('aria-checked', 'false');

  await schwimmzeug.click();
  await expect(schwimmzeug).toHaveAttribute('aria-checked', 'true');
  // Das andere bleibt offen — „oder lassen" ist ein gültiger Zustand, kein
  // halbfertiger. Und der Zustand ist ANSAGBAR, nicht nur sichtbar (R5).
  await expect(handtuch).toHaveAttribute('aria-checked', 'false');

  await schwimmzeug.click();
  await expect(schwimmzeug).toHaveAttribute('aria-checked', 'false');
});

test('nichts drängt: kein Zähler, keine Belohnung, kein Rot fürs Offene (P13)', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  const kasten = wirt.locator('div').filter({ hasText: /^Was muss mit/ }).last();

  await wirt.getByRole('checkbox', { name: 'Schwimmzeug' }).click();
  await page.waitForTimeout(200);

  // Kein Fortschritts-Zähler („1 von 2", „1/2", „50 %") — er machte aus einer
  // Hilfe eine Aufgabe, die man schafft oder eben nicht.
  const text = (await kasten.innerText()).replace(/\s+/g, ' ');
  expect(text, `Zähler im Kasten: „${text}"`).not.toMatch(/\d\s*(von|\/)\s*\d|\d+\s*%/);

  // Und der OFFENE Posten trägt keine Warnfarbe: „noch nicht eingepackt" ist
  // kein Fehler. Gemessen an der Farbe, die der Text wirklich hat.
  const farbeOffen = await wirt.getByRole('checkbox', { name: 'Handtuch' })
    .locator('span').last().evaluate((el) => getComputedStyle(el).color);
  const farbeNormal = await wirt.getByText('Deutsch', { exact: true })
    .evaluate((el) => getComputedStyle(el).color);
  expect(farbeOffen, 'der offene Posten ist eingefärbt').toBe(farbeNormal);
});

test('das Häkchen bleibt auf dem Gerät und reist nicht (P9)', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  const vorher = await page.evaluate(() => window.__ttAnnounced);
  const sendsVorher = await page.evaluate(() => window.__ttSends.length);

  await wirt.getByRole('checkbox', { name: 'Schwimmzeug' }).click();
  await page.waitForTimeout(300);

  // Abhaken meldet NICHTS zum Verteilen. Ein Häkchen, das bei den Eltern
  // aufleuchtet, macht aus einer Hilfe eine Kontrolle — die Liste sehen alle,
  // die Häkchen nur, wer sie setzt.
  expect(await page.evaluate(() => window.__ttAnnounced), 'Abhaken hat etwas verteilt').toBe(vorher);
  // Und zwar an der ECHTEN Leitung gemessen, nicht nur am Rückruf dieses
  // Prüfstands: wer am Rückruf vorbei feuert, geht trotzdem hinaus.
  expect(
    await page.evaluate(() => window.__ttSends.length),
    'Abhaken hat am Rückruf vorbei etwas auf die Leitung gegeben',
  ).toBe(sendsVorher);
  // Und es steht auch nicht im Plan, der beim nächsten Anlass ohnehin reist.
  const imPlan = await page.evaluate(() => localStorage.getItem('aregoland_group_timetable') ?? '');
  expect(imPlan.includes('Schwimmzeug') && imPlan.includes('packed'), 'Häkchen im Plan').toBe(false);
  // Der Beleg, dass der Klick überhaupt etwas getan hat — sonst wäre alles
  // oben auch dann grün, wenn der Knopf gar nicht reagierte.
  const lokal = await page.evaluate(() => localStorage.getItem('aregoland_timetable_packed') ?? '');
  expect(lokal, 'das Häkchen liegt nirgends').toContain('Schwimmzeug');
});

test('morgen ist die Liste von morgen — gestern gilt heute nicht', async ({ page }) => {
  await mount(page, 'mountMitPlan');
  const wirt = page.locator(HOST);
  await wirt.getByRole('checkbox', { name: 'Schwimmzeug' }).click();
  await expect(wirt.getByRole('checkbox', { name: 'Schwimmzeug' })).toHaveAttribute('aria-checked', 'true');

  // Die Uhr des Geräts stellen wir nicht — wir setzen den Speicher auf einen
  // anderen Tag, genau so, wie er nach Mitternacht dastünde.
  await page.evaluate(() => {
    const roh = JSON.parse(localStorage.getItem('aregoland_timetable_packed')!);
    localStorage.setItem('aregoland_timetable_packed', JSON.stringify({ ...roh, tag: '2020-01-01' }));
  });
  await page.evaluate(() => window.__ttRedraw());
  await page.waitForTimeout(300);
  await expect(
    wirt.getByRole('checkbox', { name: 'Schwimmzeug' }),
    'das Häkchen von gestern steht heute noch',
  ).toHaveAttribute('aria-checked', 'false');
});

test('ein frisch angelegter Plan behauptet nicht „schulfrei"', async ({ page }) => {
  // Beim Abklicken des Wegs für Aras aufgefallen: ein Plan ohne eine einzige
  // Stunde sagte an JEDEM Wochentag „schulfrei". Das ist keine leere Anzeige,
  // sondern eine Falschaussage — der Tag ist nicht frei, es steht nur noch
  // nichts drin. Im Code sind beide Fälle „keine Stunde an diesem Tag"; am
  // Bildschirm sind es zwei verschiedene Sätze.
  await mount(page, 'mountOhnePlan');
  const wirt = page.locator(HOST);
  await wirt.getByRole('button', { name: /Stundenplan anlegen/ }).click();
  const blatt = page.getByRole('dialog');
  await blatt.getByRole('textbox').first().fill('Neu');
  await blatt.getByRole('button', { name: 'Anlegen' }).click();
  await page.waitForTimeout(400);

  await expect(wirt.getByText('schulfrei', { exact: false })).toHaveCount(0);
  await expect(wirt.getByText('noch nichts eingetragen', { exact: false }).first()).toBeVisible();

  // Und sobald EINE Stunde irgendwo steht, ist ein leerer Tag wieder ein
  // freier Tag — sonst hätte der Plan den umgekehrten Fehler.
  const heute = heuteIndex();
  const anderer = heute === 0 ? 1 : 0;
  await wirt.getByRole('button', { name: /Ganze Woche/ }).click();
  await page.waitForTimeout(400);
  await wirt.getByRole('button', { name: new RegExp(`^${TAGE[anderer]}, 1\\. Stunde`) }).click();
  const b2 = page.getByRole('dialog');
  await b2.getByRole('textbox', { name: 'Fach' }).fill('Mathe');
  await b2.getByRole('button', { name: 'Speichern' }).click();
  await page.waitForTimeout(400);
  if (anderer !== heute) {
    await expect(wirt.getByText('schulfrei', { exact: false }).first()).toBeVisible();
  }

  // Und wer seine einzige Stunde wieder streicht, hat wieder einen leeren Plan
  // — nicht einen mit lauter freien Tagen. Eine gestrichene Stunde bleibt als
  // `removed`-Marke liegen (sonst holte ein Nachzügler sie zurück); wer nur die
  // Länge der Liste zählt, hält den Plan darum fälschlich für gefüllt.
  await wirt.getByRole('button', { name: new RegExp(`^${TAGE[anderer]}, 1\\. Stunde.*Mathe`) }).click();
  const b3 = page.getByRole('dialog');
  await b3.getByRole('button', { name: 'Stunde streichen' }).click();
  await page.waitForTimeout(400);
  await expect(wirt.getByText('schulfrei', { exact: false })).toHaveCount(0);
  await expect(wirt.getByText('noch nichts eingetragen', { exact: false }).first()).toBeVisible();
});
