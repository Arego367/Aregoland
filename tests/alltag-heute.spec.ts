import { test, expect, type Page } from '@playwright/test';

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
 * einen eigenen Zweig (Monat setzt das Datum, Tage zusätzlich den rollenden
 * Anker, Alltag den Tages-String), und jeder kann für sich brechen.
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
 * Das Datum in der Leiste — „19. Oktober" (Alltag), „Oktober 2026" (Monat),
 * „19.–21. Oktober" (Tage), 3452i.
 *
 * Gelesen wird die Gruppe um den Zurück-Pfeil, nicht ein eigener Testhaken: die
 * Anzeige ist in allen drei Ansichten ein Knopf zwischen den beiden
 * Pfeilen, und der Pfeil trägt als einziges Element dort einen stabilen Namen.
 */
async function dateLabel(page: Page): Promise<string> {
  const group = page.getByRole('button', { name: 'Vorheriger' }).first().locator('xpath=..');
  return (await group.innerText()).replace(/\s+/g, ' ').trim();
}

/**
 * Die Leiste unter dem Kopf (3452i): `flex-wrap` mit den Reitern darin, damit
 * ein gleichnamiger Knopf anderswo auf dem Schirm nicht als Treffer durchgeht.
 */
const leiste = (page: Page) =>
  page.locator('div.flex-wrap:has(> [role="tablist"])').first();

/** „Heute" in der Leiste antippen — der echte Klickpfad. */
async function clickHeute(page: Page): Promise<void> {
  const knopf = leiste(page).getByRole('button', { name: 'Zu heute springen', exact: true });
  await expect(knopf, '„Heute" fehlt in der Kalender-Werkzeugleiste').toBeVisible();
  await knopf.click();
}

const ANSICHTEN = [
  { tab: 'Alltag', aktivAbStart: true },
  { tab: 'Monat', aktivAbStart: false },
  { tab: 'Tage', aktivAbStart: false },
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

    const heute = await dateLabel(page);

    // Wegblättern. Dreimal, damit auch im Monat sicher ein anderer Monat steht
    // — einmal reicht dort zwar auch, aber drei Schritte machen den Unterschied
    // unabhängig davon, an welchem Tag des Monats der Lauf stattfindet.
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'Vorheriger' }).first().click();
    }
    const weg = await dateLabel(page);
    expect(weg, `${tab}: Zurück-Pfeil hat die Anzeige nicht verändert — der Lauf misst nichts`).not.toBe(heute);

    await clickHeute(page);
    expect(await dateLabel(page), `${tab}: „Heute" springt nicht auf heute`).toBe(heute);
  }
});

/**
 * Die Zeile bricht nach Aras' Regel um (3452g, Blatt Alltag-Ansichtszeile-3452
 * #bauvorlage): breit eine Zeile; schmaler rutscht zuerst das Datum linksbündig
 * in Zeile 2 und „Heute" bleibt oben rechts; mit großer Schrift auf dem kleinen
 * Handy steht „Heute" vorn in Zeile 2, das Datum rechts daneben. Und ein Tipp
 * aufs Datum öffnet die Datumswahl — nie ein Sprung zu heute.
 */
test('Alltag-Zeile: Umbruch nach 3452g, Datum öffnet die Datumswahl', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await openApp(page);
  await page.getByTestId('dashboard-tile-calendar').click();

  const tabs = leiste(page).getByRole('tablist', { name: 'Ansicht' });
  const heute = leiste(page).getByRole('button', { name: 'Zu heute springen', exact: true });
  const datum = leiste(page).getByRole('button', { name: /– Datum wählen$/ });
  const box = async (l: typeof tabs) => (await l.boundingBox())!;
  const lage = async () => {
    const [t, h, d, bar] = [await box(tabs), await box(heute), await box(datum), await box(leiste(page))];
    return {
      heuteOben: h.y < t.y + t.height,
      datumOben: d.y < t.y + t.height,
      heuteRechts: h.x + h.width > bar.x + bar.width - 40,
      datumNachHeute: d.x > h.x,
    };
  };

  await expect(tabs).toBeVisible();
  // Ausgeschrieben, nicht „Heute" (3452i).
  await expect(datum).not.toHaveText('Heute');

  // Fall 1: alles in einer Zeile.
  expect(await lage()).toMatchObject({ heuteOben: true, datumOben: true, heuteRechts: false });

  // Fall 2: das Datum rutscht nach unten, „Heute" bleibt oben rechts.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(lage).toMatchObject({ heuteOben: true, datumOben: false, heuteRechts: true });

  // Fall 3: „Heute" passt auch nicht mehr in Zeile 1 — vorn in Zeile 2.
  // Gemessen am 22.10.2026 (3504q): mit der größten Schrift der App (20 px,
  // `xlarge` in theme.ts) passt bei 320 px noch alles in Zeile 1 — die Regel
  // lässt „Heute" dann oben stehen, richtig so. Der dritte Fall beginnt bei
  // 280 px; dort wird er geprüft. (Vorher 320 px mit 22 px — eine Größe, die
  // die App gar nicht einstellt, und auch dort passt es inzwischen.)
  await page.setViewportSize({ width: 280, height: 800 });
  await page.evaluate(() => document.documentElement.style.setProperty('--font-size', '20px'));
  await expect.poll(lage).toMatchObject({ heuteOben: false, datumOben: false, datumNachHeute: true });
  const h = await box(heute);
  const bar = await box(leiste(page));
  expect(h.x - bar.x, '„Heute" steht in Zeile 2 nicht vorn links').toBeLessThan(40);

  // Ein Tipp aufs Datum öffnet die Datumswahl.
  await datum.click();
  await expect(page.getByRole('dialog', { name: 'Datum wählen' })).toBeVisible();
});
