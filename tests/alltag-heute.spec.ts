import { test, expect, type Page } from '@playwright/test';
import { leistenDatum, wischen } from './alltag-leiste.helpers';

/**
 * „Heute" im Alltag — der Knopf in der Werkzeugleiste und sein Sprung (5 Day
 * Module.md 5.3).
 *
 * **Warum es diesen Lauf gibt.** „Heute" ist zweimal umgezogen: am 06.08.2026
 * aus der Werkzeugleiste ins Profil-Menü (Platz in der Leiste), am 28.08.2026
 * zurück in die Leiste (Support #118 — Aras hat es im Menü nicht gefunden:
 * „der heute button ist weg aus alltag", dann „Ne das muss zurück auf jeden
 * fall"). Beim ersten Umzug fiel die Lücke auf, die dieser Lauf schliesst:
 *
 *   - Wo „Heute" NICHT sein soll, klagte eine Spec der Leiste und ihrer Breite
 *     ein (im Schnitt 2870a69d gelöscht).
 *   - Dass es irgendwo ANKOMMT, klagte nichts ein. Wer es ersatzlos entfernt,
 *     macht damit beide Läufe grün und die Funktion unerreichbar: kein Fehler,
 *     keine leere Fläche, sie ist einfach weg.
 *
 * Geprüft wird darum das Paar — Knopf da UND er springt —, und zwar in allen
 * drei Ansichten. Die drei sind nicht redundant: `goToday()` hat pro Ansicht
 * einen eigenen Zweig (Monat setzt das Datum, Woche zusätzlich den rollenden
 * Anker, Tag den Tages-String), und jeder kann für sich brechen.
 *
 * Gemessen wird an der Datums-Anzeige der Werkzeugleiste, also an dem, was der
 * Nutzer liest — nicht am State. Erst wegblättern, dann zurückspringen: ein
 * Lauf, der nur „steht auf heute" prüft, wäre auch dann grün, wenn „Heute" gar
 * nichts tut.
 *
 * **Der Knopf wird IN der Leiste gesucht, nicht irgendwo auf dem Schirm.** Sonst
 * wäre der Lauf auch dann grün, wenn „Heute" wieder im Menü läge — und der
 * Umzug, den Aras rückgängig machen liess, könnte unbemerkt zurückkommen.
 */

async function openApp(page: Page): Promise<void> {
  // Hinter der Test-Adresse steht nur Vite, kein Signaling-Server — dieselben
  // drei Attrappen wie in `seitenrand.spec.ts`, sonst hängt das Anlegen der
  // Identität am Netz bzw. läuft in einen 404.
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );

  await page.goto('/');
  await page.evaluate(async () => {
    // Die ECHTEN Funktionen der App statt selbstgebauter localStorage-Einträge:
    // ein erfundenes Objekt hält der Bootstrap für ungültig und legt still eine
    // frische Identität an (gleiche Begründung wie in `seitenrand.spec.ts`).
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Heute Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    // Ohne Stufe liegt die Willkommen-Fläche als `fixed inset-0` über allem und
    // schluckt jeden Klick. TESTPHASE: `method: "self"` ist der normale Weg.
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

/**
 * Die Leiste unter dem Kopf (4111): die Reiter darin, damit ein gleichnamiger
 * Knopf anderswo auf dem Schirm nicht als Treffer durchgeht.
 */
const leiste = (page: Page) =>
  page.locator('div:has(> [role="tablist"]):has([data-bar-date])').first();

/** „Heute" in der Leiste antippen — der echte Klickpfad. */
async function clickHeute(page: Page): Promise<void> {
  const knopf = leiste(page).getByRole('button', { name: 'Zu heute springen', exact: true });
  await expect(knopf, '„Heute" fehlt in der Kalender-Werkzeugleiste').toBeVisible();
  await knopf.click();
}

const ANSICHTEN = [
  { tab: 'Tag', aktivAbStart: true },
  { tab: 'Monat', aktivAbStart: false },
  { tab: 'Woche', aktivAbStart: false },
] as const;

test('„Heute" steht in der Werkzeugleiste und springt in allen drei Ansichten zurück auf heute', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('dashboard-tile-calendar').click();

  // Ein Weg zu „Heute", nicht zwei (1388). Der Menü-Eintrag ist mit dem Rückbau
  // rausgeflogen; stünde er wieder da, gäbe es denselben Knopf zweimal an zwei
  // Orten — und die Frage, wo Aras ihn suchen soll, wäre erneut offen.
  await page.getByRole('button', { name: 'Menü' }).first().click();
  await expect(
    page.getByRole('menuitem', { name: 'Heute' }),
    '„Heute" steht wieder im Profil-Menü — es gehört seit 1388 nur noch in die Werkzeugleiste.',
  ).toHaveCount(0);
  await page.keyboard.press('Escape');

  for (const { tab, aktivAbStart } of ANSICHTEN) {
    const reiter = page.getByRole('tab', { name: tab, exact: true });
    if (!aktivAbStart) await reiter.click();
    await expect(reiter).toHaveAttribute('aria-selected', 'true');

    const heute = await leistenDatum(page);

    // Wegblättern — mit dem Wisch (die ‹ › prüft der Test unten). Dreimal,
    // damit auch im Monat sicher ein anderer Monat steht.
    for (let i = 0; i < 3; i++) await wischen(page, -1);
    const weg = await leistenDatum(page);
    expect(weg, `${tab}: der Wisch hat die Anzeige nicht verändert — der Lauf misst nichts`).not.toBe(heute);

    await clickHeute(page);
    expect(await leistenDatum(page), `${tab}: „Heute" springt nicht auf heute`).toBe(heute);
  }
});

/**
 * Die Leiste ist EINE Zeile auf jedem Handy (4111, Blatt Alltag-Einzeile-4111
 * #bauvorlage): Symbol-Reiter · „Heute" · Datum. Seit 4927
 * (Alltag-Termine-mehr-4927 #bauvorlage) wächst das Datum mit dem Platz: die
 * längste Stufe der Sprache, die ganz passt — nie abgeschnitten; seit 4927o
 * (Alltag-Pfeile-Monatswahl-4927) stehen ‹ › als erste Stufe, wo sie mit dem
 * Datum ganz passen. Ein Tipp aufs Datum öffnet die Datumswahl — nie ein
 * Sprung zu heute.
 */
test('Alltag-Zeile: eine Zeile ab 320 px, Datum wächst mit dem Platz, Datum öffnet die Datumswahl', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await openApp(page);
  await page.getByTestId('dashboard-tile-calendar').click();

  const tabs = leiste(page).getByRole('tablist', { name: 'Ansicht' });
  const heute = leiste(page).getByRole('button', { name: 'Zu heute springen', exact: true });
  const datum = leiste(page).locator('[data-bar-date]');
  await expect(tabs).toBeVisible();

  // Symbole statt Wörter: kein sichtbarer Text, der Name wird vorgelesen.
  for (const name of ['Monat', 'Woche', 'Tag']) {
    const reiter = tabs.getByRole('tab', { name, exact: true });
    await expect(reiter).toHaveCount(1);
    expect((await reiter.innerText()).trim(), `Reiter „${name}" zeigt Text statt Symbol`).toBe('');
  }
  // 600 px: Platz für ‹ › samt längster Stufe (4927o).
  const zurueck = leiste(page).getByRole('button', { name: 'Vorheriger', exact: true });
  const weiter = leiste(page).getByRole('button', { name: 'Weiter', exact: true });
  await expect(zurueck).toBeVisible();
  await expect(weiter).toBeVisible();

  // Die Stufen (de) für heute, aus der Datumsform der Sprache — wie die App sie baut.
  const stufen = await page.evaluate(() => {
    const d = new Date();
    const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('de', o).format(d);
    return {
      tag: [
        f({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
        f({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }),
        f({ day: 'numeric', month: 'long', year: 'numeric' }),
        f({ day: 'numeric', month: 'long', year: '2-digit' }),
        f({ day: 'numeric', month: 'short', year: '2-digit' }),
        f({ day: 'numeric', month: 'short' }),
        f({ day: '2-digit', month: '2-digit' }),
      ],
      monat: [f({ month: 'long', year: 'numeric' }), f({ month: 'long', year: '2-digit' }), f({ month: 'short', year: '2-digit' })],
    };
  });
  const text = async () => ((await datum.innerText()) ?? '').replace(/\s+/g, ' ').trim();
  // 600 px: Platz für die längste Stufe.
  await expect(datum).toHaveText(stufen.tag[0]);
  // ‹ › blättern einen Tag, „Heute" führt zurück.
  await weiter.click();
  await expect(datum).not.toHaveText(stufen.tag[0]);
  await zurueck.click();
  await expect(datum).toHaveText(stufen.tag[0]);
  await tabs.getByRole('tab', { name: 'Monat', exact: true }).click();
  await expect(datum).toHaveText(stufen.monat[0]);
  await tabs.getByRole('tab', { name: 'Woche', exact: true }).click();
  await expect.poll(text, 'Woche: die Spanne der Sprache').toMatch(/–/);

  const eineZeile = async () => {
    // Die Gruppe ‹ Datum › muss ganz in der Zeile stehen, samt Pfeilen (4927o).
    const [t, h, d, bar] = await Promise.all([tabs.boundingBox(), heute.boundingBox(), leiste(page).locator('[data-bar-date-group]').boundingBox(), leiste(page).boundingBox()]);
    const abgeschnitten = await datum.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    return {
      eineZeile: Math.abs(t!.y + t!.height / 2 - (h!.y + h!.height / 2)) < 4 && Math.abs(h!.y + h!.height / 2 - (d!.y + d!.height / 2)) < 4,
      imRahmen: d!.x + d!.width <= bar!.x + bar!.width + 1,
      abgeschnitten,
    };
  };

  for (const breite of [390, 360, 320]) {
    await page.setViewportSize({ width: breite, height: 800 });
    for (const name of ['Tag', 'Monat', 'Woche']) {
      await tabs.getByRole('tab', { name, exact: true }).click();
      await expect.poll(eineZeile, `${breite} px, ${name}`).toEqual({ eineZeile: true, imRahmen: true, abgeschnitten: false });
      if (name === 'Tag') expect(stufen.tag, `${breite} px, Tag`).toContain(await text());
      if (name === 'Monat') expect(stufen.monat, `${breite} px, Monat`).toContain(await text());
    }
  }

  // Die größte Schrift der App (20 px, `xlarge`) auf dem kleinsten Handy: die
  // Zeile hält, das Datum wird kürzer statt abgeschnitten.
  await page.evaluate(() => document.documentElement.style.setProperty('--font-size', '20px'));
  await expect.poll(eineZeile, '320 px, 20 px Schrift').toEqual({ eineZeile: true, imRahmen: true, abgeschnitten: false });
  await tabs.getByRole('tab', { name: 'Tag', exact: true }).click();
  await expect.poll(eineZeile, '320 px, 20 px Schrift, Tag').toEqual({ eineZeile: true, imRahmen: true, abgeschnitten: false });
  expect(stufen.tag.slice(1), '320 px, 20 px Schrift: nicht die längste Stufe').toContain(await text());

  // Ein Tipp aufs Datum öffnet die Datumswahl.
  await datum.click();
  await expect(page.locator('[data-date-page]') /* 5812as: a page (0.1.124) */).toBeVisible();
});

/**
 * 4927o (Blatt Alltag-Pfeile-Monatswahl-4927 #bauvorlage): in „Monat" öffnet
 * das Datum die Monatswahl statt der Tage — das Jahr als Titel, ‹ › ein Jahr,
 * zwölf Kacheln in der Gruppe „Monat wählen", der gezeigte Monat gedrückt.
 * Ein gewählter Monat steht danach in der Leiste. „Tag" behält die Tage.
 */
test('Monat: das Datum öffnet die Monatswahl, ein Monat wird gewählt', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await page.getByTestId('dashboard-tile-calendar').click();
  const tabs = leiste(page).getByRole('tablist', { name: 'Ansicht' });
  await tabs.getByRole('tab', { name: 'Monat', exact: true }).click();
  await leiste(page).locator('[data-bar-date]').click();

  const blatt = page.locator('[data-date-page]') /* 5812as: a page (0.1.124) */;
  await expect(blatt).toBeVisible();
  const jahr = new Date().getFullYear();
  const gruppe = blatt.getByRole('group', { name: 'Monat wählen' });
  await expect(gruppe.getByRole('button')).toHaveCount(12);
  await expect(blatt.getByRole('grid')).toHaveCount(0);
  await expect(blatt.getByRole('button', { name: `${jahr} – Jahr wählen` })).toBeVisible();
  const monat = new Date().getMonth();
  await expect(gruppe.getByRole('button').nth(monat)).toHaveAttribute('aria-pressed', 'true');
  await expect(gruppe.getByRole('button').nth(monat)).toHaveAttribute('aria-current', 'date');
  // Kein Name abgeschnitten: lang, oder für alle zwölf kurz.
  const namen = await gruppe.locator('[data-month-name]').evaluateAll((els) =>
    els.map((el) => ({ text: el.textContent ?? '', cut: el.scrollWidth > el.clientWidth + 0.5 })));
  expect(namen.filter((n) => n.cut), 'ein Monatsname ist abgeschnitten').toEqual([]);
  const lang = await page.evaluate(() => Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat('de', { month: 'long' }).format(new Date(2024, i, 15))));
  const kurz = await page.evaluate(() => Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat('de', { month: 'short' }).format(new Date(2024, i, 15))));
  const gezeigt = namen.map((n) => n.text);
  expect([lang.join('|'), kurz.join('|')], 'alle zwölf lang oder alle kurz').toContain(gezeigt.join('|'));

  // ‹ › blättern ein Jahr.
  await blatt.getByRole('button', { name: 'Nächstes Jahr', exact: true }).click();
  await expect(blatt.getByRole('button', { name: `${jahr + 1} – Jahr wählen` })).toBeVisible();
  await blatt.getByRole('button', { name: 'Voriges Jahr', exact: true }).click();
  await blatt.getByRole('button', { name: 'Voriges Jahr', exact: true }).click();
  await expect(blatt.getByRole('button', { name: `${jahr - 1} – Jahr wählen` })).toBeVisible();
  // Das Jahr führt in die Jahresansicht, ein Jahr zurück in die Monate.
  await blatt.getByRole('button', { name: `${jahr - 1} – Jahr wählen` }).click();
  await expect(blatt.getByRole('group', { name: 'Jahr wählen' })).toBeVisible();
  await blatt.getByRole('group', { name: 'Jahr wählen' }).getByRole('button', { name: String(jahr - 1), exact: true }).click();
  await expect(blatt.getByRole('group', { name: 'Monat wählen' })).toBeVisible();
  const gewaehltesJahr = jahr - 1;

  // März wählen: der Monat steht in der Leiste.
  await blatt.getByRole('group', { name: 'Monat wählen' }).getByRole('button').nth(2).click();
  await expect(blatt).toHaveCount(0);
  const soll = await page.evaluate((j) => ([
    { month: 'long', year: 'numeric' }, { month: 'long', year: '2-digit' }, { month: 'short', year: '2-digit' },
  ] as const).map((o) => new Date(j, 2, 1).toLocaleDateString('de', o)), gewaehltesJahr);
  expect(soll).toContain(((await leiste(page).locator('[data-bar-date]').innerText()) ?? '').trim());

  // „Tag" behält die Tage.
  await tabs.getByRole('tab', { name: 'Tag', exact: true }).click();
  await leiste(page).locator('[data-bar-date]').click();
  await expect(page.locator('[data-date-page]') /* 5812as: a page (0.1.124) */.getByRole('grid')).toBeVisible();
});
