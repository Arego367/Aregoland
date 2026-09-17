import { test, expect, type Page } from '@playwright/test';

/**
 * Die öffentliche Haus-Seite nach Entwurf A (Deckblatt 1421j, Card 6.102).
 *
 * Warum es diesen Test gibt: Die Zusicherungen dieses Umbaus sind alle
 * Zusicherungen des BILDSCHIRMS, keine des Servers — ob ein ausgeschalteter
 * Baustein wirklich nicht dasteht, ob eine fast leere Seite vollständig
 * aussieht statt nach Baustelle, und ob am Datei-Siegel das Haus steht und
 * nicht ein Mensch. Am Server sieht man davon nichts; die Antwort war in allen
 * Fällen dieselbe.
 *
 * Der Zustand FAST LEER ist der Normalfall am ersten Tag und darum der
 * wichtigere der beiden.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#public-space-report-test-host';

// Hoher Ausschnitt, damit die ganze Seite auf einmal sichtbar ist — die
// App-Hülle sperrt das Scrollen am Body und ein Vorfahre trägt
// `overflow-hidden`. Beides gibt es auf der echten Seite nicht (eigenes
// Bündel); ein hoher Ausschnitt misst dieselbe Sache ohne den Umweg.
test.use({ viewport: { width: 1280, height: 2400 } });

async function mount(
  page: Page, zustand: 'leer' | 'voll', wo: 'kuerzel' | 'wurzel' = 'kuerzel',
): Promise<void> {
  await page.goto('/');
  // The app's styles arrive with the app module, after the device vault opened
  // (card 0.88): a tap-target height measured before that is the unstyled one.
  await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, { timeout: 90_000 });
  await page.evaluate(async ([z, w]) => {
    const m = await import('/tests/public-space-report.mount.ts');
    await m.mount(z as 'leer' | 'voll', w as 'kuerzel' | 'wurzel');
  }, [zustand, wo]);
  await page.waitForSelector(HOST);
}

test.describe('Öffentliche Haus-Seite — fast leer', () => {
  test('sieht vollständig aus statt nach Baustelle', async ({ page }) => {
    await mount(page, 'leer');
    const text = await page.locator(HOST).innerText();

    // Der Stub und die Null-Kacheln, die bis 1421 niemand abschalten konnte.
    expect(text).not.toContain('werden noch nicht synchronisiert');
    expect(text).not.toContain('nächsten Aregoland-Update');
    expect(text).not.toContain('0 öffentlich');
    expect(text).not.toContain('0 zum Laden');

    // Was übrig bleibt, ist eine kurze, vollständige Seite.
    expect(text).toContain('Tischlerei Vogt');
    expect(text).toContain('Impressum');
    expect(text).toContain('Am Mühlgraben 14');

    // Und das ist die eigentliche Zusicherung, schärfer als jede Suche nach
    // altem Wortlaut: es steht GENAU EIN Abschnitt da. Ein ausgeschalteter
    // Baustein ist kein leerer Abschnitt mit Überschrift, er ist gar nicht auf
    // der Seite. Auf „0 zum Laden" zu prüfen fing das nicht — die Mutation
    // „Abschnitt trotzdem rendern" rutschte durch, weil der leere Abschnitt den
    // alten Text ja gar nicht mehr trägt (gemessen, 4 von 5 gefangen).
    expect(await page.locator(`${HOST} h2`).allInnerTexts()).toEqual(['Impressum']);
  });

  test('hat keine Reiter — eine Seite zum Scrollen', async ({ page }) => {
    await mount(page, 'leer');
    await expect(page.locator(`${HOST} [role="tab"]`)).toHaveCount(0);
    // Und keine Kachel-Knöpfe, die auf Abschnitte springen.
    for (const wort of ['Übersicht', 'Neuigkeiten', 'Termine', 'Dateien']) {
      await expect(
        page.locator(HOST).getByRole('button', { name: new RegExp(`^${wort}`) }),
        `„${wort}" darf auf der leeren Seite kein Knopf sein`,
      ).toHaveCount(0);
    }
  });

  test('nennt keine Mitglieder-Zahl, solange sie nicht eingeschaltet ist (P16)', async ({ page }) => {
    await mount(page, 'leer');
    const text = await page.locator(HOST).innerText();
    expect(text).not.toContain('Mitglied');
    // Und ganz sicher nicht als „undefined" — der Fall, den die additive
    // Zwischenstufe in 1421h überbrückt hat.
    expect(text).not.toContain('undefined');
  });

  test('zeigt keinen Verweis auf einen Abschnitt, den es nicht gibt (P14)', async ({ page }) => {
    await mount(page, 'leer');
    await expect(page.locator(`${HOST} a[href="#recht-datenschutz"]`)).toHaveCount(0);
  });
});

test.describe('Öffentliche Haus-Seite — alles an', () => {
  test('zeigt die Bausteine in fester Reihenfolge', async ({ page }) => {
    await mount(page, 'voll');
    const ueberschriften = await page.locator(`${HOST} h2`).allInnerTexts();
    // Die erste Überschrift gehört dem GRÜNDER (Willkommens-Baustein), die
    // übrigen sind unsere Abschnitts-Titel. Beide sind `h2` — für die
    // Sprachausgabe ist der Willkommens-Titel derselbe Rang wie „Kontakt".
    expect(ueberschriften).toEqual([
      'Holz, das bleibt',
      'Was wir machen', 'Kontakt', 'Neuigkeiten', 'Termine', 'Dateien', 'Datenschutz', 'Impressum',
    ]);
  });

  test('die Umsatzsteuer-Angabe steht unter einer Überschrift, die sie trägt (1435)', async ({ page }) => {
    await mount(page, 'voll');
    const text = await page.locator(HOST).innerText();
    // Die Feld-Überschriften stehen in Versalien auf der Seite — also gegen die
    // gerenderte Form geprüft und nicht gegen die im Quelltext. Sonst hinge die
    // Zusicherung an einer Zeichenkette, die im WERT ebenfalls vorkommt
    // („…Umsatzsteuer-Identifikationsnummer") und ginge auch dann durch, wenn
    // die Überschrift wieder „USt-IdNr." hieße.
    const marken = (await page.locator(`${HOST} .uppercase`).allInnerTexts())
      .map((m) => m.trim().toUpperCase());

    // Die häufigste wahre Angabe eines kleinen Hauses ist eine VERNEINUNG. Unter
    // „USt-IdNr." gelesen — einer Überschrift, die eine Nummer ankündigt —
    // stünde sie schief. Die neutrale Überschrift trägt beide Fälle.
    expect(marken).toContain('UMSATZSTEUER');
    expect(marken.some((m) => m.includes('UST-IDNR'))).toBe(false);
    expect(text).toContain('Kleinunternehmer nach § 19 UStG');
    // Und die beiden anderen Kür-Felder stehen ebenfalls da — bis 1435 konnte
    // sie niemand eintragen, weil der Weg ins Impressum fehlte.
    expect(marken).toContain('VERTRETEN DURCH');
    expect(marken).toContain('REGISTER');
    expect(text).toContain('Anna Vogt');
    expect(text).toContain('Amtsgericht Kassel, HRB 12345');
  });

  test('am Datei-Siegel steht das HAUS, nicht ein Gerät', async ({ page }) => {
    await mount(page, 'voll');
    const text = await page.locator(HOST).innerText();
    expect(text).toContain('Signiert vom Haus');
    expect(text).toContain('AL-H-4192');
    // Die Geräte-Kennung aus dem Siegel darf nirgends auftauchen — bis 1421
    // stand genau sie dort, als einziger Mensch auf der ganzen Seite.
    expect(text).not.toContain('GERAETE-KENNUNG-DES-GRUENDERS');
  });

  test('langer Text steht angerissen da und lässt sich aufklappen', async ({ page }) => {
    await mount(page, 'voll');
    const knopf = page.locator(HOST).getByRole('button', { name: /Ganzen Text lesen/ });
    await expect(knopf).toBeVisible();
    // Die Zeichenzahl steht dran — der Leser weiß, worauf er sich einlässt.
    await expect(knopf).toContainText('Zeichen');

    const vorher = await page.locator(`${HOST} #recht-datenschutz`).boundingBox();
    await knopf.click();
    const nachher = await page.locator(`${HOST} #recht-datenschutz`).boundingBox();
    expect(nachher!.height).toBeGreaterThan(vorher!.height);
    await expect(page.locator(HOST).getByRole('button', { name: 'Weniger zeigen' })).toBeVisible();
  });

  test('zeigt die Mitglieder-Zahl, wenn sie eingeschaltet ist', async ({ page }) => {
    await mount(page, 'voll');
    await expect(page.locator(HOST)).toContainText('4 Mitglieder');
  });

  test('der Datenschutz-Verweis in der Fußzeile trägt jetzt', async ({ page }) => {
    await mount(page, 'voll');
    const verweis = page.locator(`${HOST} a[href="#recht-datenschutz"]`);
    await expect(verweis).toHaveCount(1);
    // Das Ziel gibt es wirklich — ein Verweis ins Leere wäre schlimmer als keiner.
    await expect(page.locator(`${HOST} #recht-datenschutz`)).toHaveCount(1);
  });
});

/**
 * Die Kürzel-Zeile im Kopf (1420am).
 *
 * Steht die Seite auf einer WURZEL-Domain, zeigte sie dem Besucher bis hierher
 * eine ANDERE Adresse als die, die er aufgerufen hat („aregoland.eu/manoland"
 * auf `aregoland.de`) — und legte damit ein Kürzel offen, das er nach unserer
 * eigenen Zusage nie zu sehen bekommt (1420s). Auf `/<kürzel>` ist dieselbe
 * Zeile richtig und bleibt.
 *
 * Beide Richtungen stehen hier: ohne den Gegenfall („auf dem Kürzel steht sie")
 * ginge auch ein Umbau durch, der die Zeile ÜBERALL entfernt.
 */
test.describe('Kürzel-Zeile im Kopf', () => {
  test('steht auf der eigenen Kürzel-Adresse', async ({ page }) => {
    await mount(page, 'voll', 'kuerzel');
    await expect(page.locator(HOST)).toContainText('aregoland.eu/tischlerei-vogt');
  });

  test('fällt auf der Wurzel weg', async ({ page }) => {
    await mount(page, 'voll', 'wurzel');
    await expect(page.locator(HOST)).not.toContainText('aregoland.eu/tischlerei-vogt');
    // Der Rest des Kopfes bleibt: Name und Mitglieder-Zahl stehen weiter da.
    await expect(page.locator(`${HOST} h1`)).toHaveText('Tischlerei Vogt');
    await expect(page.locator(HOST)).toContainText('4 Mitglieder');
  });

  test('auf der Wurzel ohne Mitglieder-Zahl bleibt keine leere Zeile stehen', async ({ page }) => {
    // Der Fall, der beim Umbau leicht übrig bleibt: beide Teile der Zeile sind
    // weg, der Absatz drumherum aber nicht — er nimmt dann Platz und schiebt
    // den Namen hoch. Gemessen wird darum das ELEMENT, nicht der Text.
    await mount(page, 'leer', 'wurzel');
    await expect(page.locator(`${HOST} h1 + p`)).toHaveCount(0);
    await expect(page.locator(`${HOST} h1`)).toHaveText('Tischlerei Vogt');
  });
});

/**
 * Der Weg zu AREGOLANDS eigenen Rechtsseiten (1420ar).
 *
 * Warum das hier festgenagelt wird: Wer `aregoland.eu/<kürzel>` besucht, ist auf
 * UNSEREM Server. Das Impressum des Hauses sagt ihm, wer das HAUS verantwortet
 * — nicht, wer Aregoland betreibt. Bis hierher führte von der Seite kein Weg
 * dorthin: der einzige Verweis der Fußzeile sprang in den Datenschutz-BAUSTEIN
 * des Hauses, und stand dort „Datenschutz kommt Bald.", las ein Besucher auf
 * `aregoland.de`, Aregoland habe keine Datenschutzerklärung (gemessen 1420aq).
 *
 * Alle drei Zusicherungen sind solche des BILDSCHIRMS — am Server sieht man
 * davon nichts, seine Antwort ist in jedem Fall dieselbe.
 */
test.describe('Weg zu Aregolands Rechtsseiten', () => {
  test('steht auf der fast leeren Seite, ohne jeden Baustein', async ({ page }) => {
    // Der Fall, der zählt: kein einziger Rechts-Baustein ist an — am ersten Tag
    // der Normalfall. Genau hier fehlte der Weg, und genau hier darf er nicht an
    // einer Bedingung hängen, die der Gründer in der Hand hat.
    await mount(page, 'leer');
    await expect(page.locator(`${HOST} a[href="/impressum"]`)).toHaveCount(1);
    await expect(page.locator(`${HOST} a[href="/datenschutz"]`)).toHaveCount(1);
    await expect(page.locator(`${HOST} a[href="/nutzungsbedingungen"]`)).toHaveCount(1);
    // Gegenprobe zur Abgrenzung: der Verweis des HAUSES fehlt hier weiterhin,
    // weil es seinen Abschnitt nicht gibt (**P14**).
    await expect(page.locator(`${HOST} a[href="#recht-datenschutz"]`)).toHaveCount(0);
  });

  test('ist vom gleichnamigen Baustein des Hauses zu unterscheiden', async ({ page }) => {
    await mount(page, 'voll');
    const verweise = page.locator(
      `${HOST} a[href="#recht-datenschutz"], ${HOST} a[href="/impressum"], ${HOST} a[href="/datenschutz"]`,
    );
    const namen = (await verweise.allInnerTexts()).map((n) => n.trim());
    expect(namen).toHaveLength(3);

    // Zwei Sachen, zwei Verantwortliche: kein Name darf doppelt vorkommen.
    // „Datenschutz" und „Datenschutz" nebeneinander wäre genau die Verwechslung,
    // die dieser Weg auflösen soll.
    expect(new Set(namen).size).toBe(3);

    // Und der Besitzer steht IM LINKTEXT, nicht nur im Satz davor: eine
    // Sprachausgabe liest Verweise auch einzeln und außerhalb ihres Satzes vor
    // (WCAG 2.4.4). Ein bloß unterschiedlicher Satz drumherum genügt nicht.
    for (const name of namen) {
      expect(
        /dieses Hauses|von Aregoland/.test(name),
        `„${name}" sagt nicht, wem der Text gehört`,
      ).toBe(true);
    }
  });

  test('die Ziele tragen wirklich — kein Verweis ins Leere', async ({ page }) => {
    await mount(page, 'leer');
    // Die Adressen werden aus der SEITE gelesen und nicht hier eingetippt: ein
    // Tippfehler im Verweis soll hier auffallen und nicht erst beim Besucher.
    const ziele = await page
      .locator(`${HOST} a[href^="/"]`)
      .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute('href') ?? ''));
    expect(ziele).toEqual(['/impressum', '/datenschutz', '/nutzungsbedingungen']);

    for (const [ziel, ueberschrift] of [
      ['/impressum', 'Impressum'],
      ['/datenschutz', 'Datenschutzerklärung'],
      ['/nutzungsbedingungen', 'Nutzungsbedingungen'],
    ] as const) {
      const antwort = await page.goto(ziel);
      expect(antwort?.status(), `${ziel} antwortet nicht`).toBe(200);
      // Gemessen wird der INHALT, nicht der Status. Fällt die eigene
      // `location =` aus der nginx-Datei (bzw. der Eintrag in
      // `NGINX_STATISCHE_SEITEN` beim Entwickeln), rutscht der Pfad in den
      // Kürzel-Rückfall und antwortet mit **200 und der öffentlichen Seite** —
      // die dort „Diese Seite existiert nicht" schreibt. Ein Status-Check bliebe
      // dabei grün, während die Pflichtangabe weg ist.
      await expect(page.locator('h1')).toHaveText(ueberschrift);
      expect(await page.locator('body').innerText()).not.toContain('Diese Seite existiert nicht');
    }
  });

  test('die Verweise haben ein volles Tap-Ziel (R5)', async ({ page }) => {
    await mount(page, 'leer');
    const verweise = page.locator(`${HOST} a[href^="/"]`);
    const anzahl = await verweise.count();
    expect(anzahl).toBe(3);
    for (let i = 0; i < anzahl; i++) {
      const box = await verweise.nth(i).boundingBox();
      expect(box!.height, `Verweis ${i} ist zu flach`).toBeGreaterThanOrEqual(44);
    }
  });
});
