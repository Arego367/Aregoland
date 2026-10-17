import { test, expect, type Page } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Die Webseite-Sektion in den Haus-Einstellungen (Deckblatt 1421k, Card 6.102).
 *
 * Warum es diesen Test gibt: An dieser Stelle entscheidet ein Mensch, was von
 * seinem Haus die Ende-zu-Ende-Verschlüsselung verlässt. Die Zusicherungen sind
 * darum alle welche des Bildschirms — ob wirklich nichts von allein an ist
 * (**P16**), ob der erste Druck fragt statt zu schalten (**S6**), und ob beim
 * Ausschalten die Wahrheit dasteht statt eines beruhigenden Satzes.
 *
 * Am Server sieht man davon nichts: dort kommt in allen Fällen derselbe
 * Aufruf an — oder eben keiner.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const HOST = '#website-section-test-host';

test.use({ viewport: { width: 1280, height: 1800 } });

type Zustand = 'leer' | 'teils' | 'ruht' | 'laeuft-aus' | 'abgelaufen';

/** Baut die Sektion auf und gibt zurück, welche Laufzeit sie bekommen hat. */
async function mount(page: Page, zustand: Zustand = 'leer'): Promise<string | null> {
  await page.goto('/');
  const laeuftBis = await page.evaluate(async (z) => {
    const m = await import('/tests/website-section.mount.ts');
    const r = await m.mount(z as Zustand);
    return r.laeuftBis;
  }, zustand);
  await page.waitForSelector(HOST);
  return laeuftBis;
}

/**
 * Dasselbe Format wie `datum()` in der Sektion, aber eigenhändig gebaut —
 * nicht dieselbe `Intl`-Zeile noch einmal aufgerufen. Sonst prüfte der Test
 * die Formatierung gegen sich selbst.
 */
const MONATE = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];
function deutschesDatum(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}. ${MONATE[d.getMonth()]} ${d.getFullYear()}`;
}

/** Alle Schalter der Sektion — das Impressum hat bewusst keinen. */
const SCHALTER = `${HOST} [role="switch"]`;

test.describe('Webseite-Sektion — nichts ist von allein an (P16)', () => {
  test('bei frischer Adresse steht jeder Schalter auf aus', async ({ page }) => {
    await mount(page, 'leer');
    const n = await page.locator(SCHALTER).count();
    expect(n).toBeGreaterThan(5);
    for (let i = 0; i < n; i++) {
      await expect(page.locator(SCHALTER).nth(i)).toHaveAttribute('aria-checked', 'false');
    }
    await expect(page.locator(HOST)).toContainText('Noch kein Baustein an');
  });

  test('das Impressum hat ein Schloss statt eines Schalters', async ({ page }) => {
    await mount(page, 'leer');
    // Ein GESPERRTER Schalter wäre ein „geht nicht" ohne Erklärung (P14) —
    // hier steht stattdessen, warum es immer an ist.
    await expect(page.locator(HOST)).toContainText('Steht immer');
    await expect(page.locator(HOST)).toContainText('Pflicht');
    await expect(
      page.locator(HOST).getByRole('switch', { name: /Impressum/ }),
    ).toHaveCount(0);
  });
});

test.describe('Webseite-Sektion — der erste Druck fragt (S6)', () => {
  test('nennt Feld für Feld, was hinausgeht — und schaltet noch nicht', async ({ page }) => {
    // Ein Baustein, der schon Inhalt trägt: bei einem LEEREN führt der Schalter
    // seit 1435 zuerst ins Bearbeiten-Blatt, denn leer geht nichts hinaus.
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('switch', { name: /Kontakt/ }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('verlässt die Ende-zu-Ende-Verschlüsselung');
    await expect(dialog).toContainText('ohne Aregoland-Konto');
    // Feld für Feld — nicht „deine Daten".
    await expect(dialog).toContainText('die Anschrift');
    await expect(dialog).toContainText('die Telefonnummer');
    await expect(dialog).toContainText('die Öffnungszeiten');
    // Und was NICHT hinausgeht, steht auch da.
    await expect(dialog).toContainText('Alles andere aus dem Haus');

    // Es ging nichts zum Server — der Dialog ist noch offen.
    let raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(0);

    // Und nach dem Schließen steht der Schalter immer noch auf aus. Erst
    // danach geprüft: solange der Dialog offen ist, verdeckt sein Overlay den
    // Hintergrund für die Sprachausgabe — der Schalter ist dann richtigerweise
    // gar nicht erreichbar.
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(page.locator(HOST).getByRole('switch', { name: /Kontakt/ }))
      .toHaveAttribute('aria-checked', 'false');
    raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(0);
  });

  test('Abbrechen schaltet nichts', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('switch', { name: /Kontakt/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click();
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(0);
  });

  test('erst der zweite Druck schickt wirklich etwas los', async ({ page }) => {
    // Ein Baustein, der schon Inhalt trägt und nur aus ist — bei einem LEEREN
    // führt der Schalter seit 1435 zuerst ins Bearbeiten-Blatt (eigener Fall
    // weiter unten), denn leer geht nichts hinaus (**P16**).
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('switch', { name: /Kontakt/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Öffentlich schalten' }).click();
    await page.waitForTimeout(400);

    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const blocks = raus.filter((r: { url: string }) => r.url.includes('/site-block'));
    expect(blocks, 'der zweite Druck löst aus, der erste nicht').toHaveLength(1);
    const body = blocks[0].body as { block_id?: string; enabled?: boolean; signature?: string };
    expect(body.block_id).toBe('kontakt');
    expect(body.enabled).toBe(true);
    expect(body.signature, 'ohne Unterschrift nähme der Server ihn ohnehin nicht').toBeTruthy();
  });
});

test.describe('Webseite-Sektion — beim Ausschalten die Wahrheit', () => {
  test('sagt, dass Kopiertes nicht zurückzuholen ist', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('switch', { name: /Willkommen/ }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('sofort weg');
    await expect(dialog).toContainText('nicht zurückholen');
    // Kein beruhigendes „ist wieder privat" — das wäre eine Zusage, die wir
    // nicht halten können (**S7**).
    await expect(dialog).not.toContainText('wieder privat');
  });

  test('zeigt den Stand jedes Bausteins, nicht was möglich wäre', async ({ page }) => {
    await mount(page, 'teils');
    const text = await page.locator(HOST).innerText();
    expect(text).toContain('11.240 Zeichen');       // der lange Rechtstext
    expect(text).toContain('Am Mühlgraben 14');      // das Impressum
    expect(text).toContain('Noch nichts eingetragen'); // die leeren Bausteine
  });
});

/**
 * Deckblatt 1435 — das Bearbeiten-Blatt.
 *
 * Bis dahin trug der Stift-Knopf einen Kommentar statt einer Handlung („das
 * Blatt hängt der Aufrufer ein"), einen Prop dafür gab es nie. Ein Gründer
 * konnte seine Bausteine an- und ausschalten, aber nie füllen — und darum stand
 * in der Datenbank kein einziger. Genau das misst dieser Abschnitt: nicht ob
 * ein Blatt aufgeht, sondern ob das Eingetragene wirklich hinausgeht.
 */
test.describe('Webseite-Sektion — das Bearbeiten-Blatt (1435)', () => {
  test('jeder Baustein mit eigenem Inhalt hat einen Stift — die reinen Schalter nicht', async ({ page }) => {
    await mount(page, 'leer');
    for (const name of ['Impressum', 'Willkommen', 'Links', 'Angebot', 'Haus beitreten', 'Kontakt', 'Neuigkeiten', 'Datenschutz', 'AGB', 'Widerruf']) {
      await expect(
        page.locator(HOST).getByRole('button', { name: `${name} bearbeiten` }),
        `${name} muss sich füllen lassen — ein Blatt für alle (P5)`,
      ).toHaveCount(1);
    }
    // Termine, Dateien und die Kopfzeile tragen keinen eigenen Inhalt: sie
    // schalten nur, was im Haus schon freigegeben ist. Lieber KEIN Knopf als
    // einer, der sich der Sprachausgabe ankündigt und dann schweigt (R5/P14).
    for (const name of ['Zur App', 'Termine', 'Dateien', 'Mitglieder-Zahl zeigen']) {
      await expect(
        page.locator(HOST).getByRole('button', { name: `${name} bearbeiten` }),
        `${name} hat nichts zu bearbeiten — dort steht kein Stift`,
      ).toHaveCount(0);
    }
  });

  test('3312o: „Zur App“ ist ein reiner Schalter, „Links“ nimmt nur https-Adressen', async ({ page }) => {
    await mount(page, 'leer');
    await expect(page.locator(HOST).getByRole('button', { name: 'Zur App bearbeiten' })).toHaveCount(0);
    await expect(page.locator(HOST).getByRole('switch', { name: /Zur App/ })).toHaveAttribute('aria-checked', 'false');

    await page.locator(HOST).getByRole('button', { name: 'Links bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByRole('button', { name: 'Link hinzufügen' }).click();
    await blatt.getByLabel('Titel').fill('Unser erstes Video');
    await blatt.getByLabel('Adresse').fill('http://www.youtube.com/watch?v=abc');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    // Die Absage steht unter dem Feld, und nichts ist hinausgegangen.
    await expect(blatt.getByText('Die Adresse muss mit https:// beginnen.')).toBeVisible();
    let raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus.filter((r: { url: string }) => r.url.includes('/site-block'))).toHaveLength(0);

    await blatt.getByLabel('Adresse').fill('https://www.youtube.com/watch?v=abc');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await expect(blatt).toBeHidden();
    raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const blocks = raus.filter((r: { url: string }) => r.url.includes('/site-block'));
    expect(blocks).toHaveLength(1);
    const body = blocks[0].body as { block_id?: string; payload_json?: string };
    expect(body.block_id).toBe('links');
    expect(JSON.parse(body.payload_json ?? '{}')).toEqual({ items: [{ title: 'Unser erstes Video', url: 'https://www.youtube.com/watch?v=abc' }] });
  });

  test('3312x: „Angebot“ trägt eine eigene Überschrift, die mit hinausgeht', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('button', { name: 'Angebot bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByLabel('Überschrift').fill('Das gibt es schon');
    await blatt.getByRole('button', { name: 'Eintrag hinzufügen' }).click();
    await blatt.getByLabel('Titel').fill('Chat und Anrufe');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await expect(blatt).toBeHidden();
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const blocks = raus.filter((r: { url: string }) => r.url.includes('/site-block'));
    expect(blocks).toHaveLength(1);
    const body = blocks[0].body as { block_id?: string; payload_json?: string };
    expect(body.block_id).toBe('angebot');
    expect(JSON.parse(body.payload_json ?? '{}')).toEqual({
      heading: 'Das gibt es schon', items: [{ title: 'Chat und Anrufe', text: '' }],
    });
  });

  test('3312ab: „Haus beitreten“ nimmt nur eine Aregoland-Einladung und speichert sie in der App-Form', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('button', { name: 'Haus beitreten bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByLabel('Überschrift').fill('Deine Wünsche');
    await blatt.getByLabel('Text').fill('So geht es.');
    await blatt.getByLabel('Einladungslink').fill('https://boese.example/?invite=AB23CD');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await expect(blatt.getByText('Das ist kein Einladungslink eines Aregoland-Hauses.')).toBeVisible();
    let raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus.filter((r: { url: string }) => r.url.includes('/site-block'))).toHaveLength(0);

    // So teilt die App eine Einladung — klein geschrieben, auf der Wurzel-Adresse.
    await blatt.getByLabel('Einladungslink').fill('https://aregoland.de/?invite=ab23cd');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await expect(blatt).toBeHidden();
    raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const blocks = raus.filter((r: { url: string }) => r.url.includes('/site-block'));
    expect(blocks).toHaveLength(1);
    const body = blocks[0].body as { block_id?: string; payload_json?: string };
    expect(body.block_id).toBe('beitreten');
    expect(JSON.parse(body.payload_json ?? '{}').invite).toBe('https://app.aregoland.eu/?invite=AB23CD');
  });

  test('3312az: „oben offen / zugeklappt“ je Baustein — der Schalter schickt nur das, das Blatt behält es', async ({ page }) => {
    await mount(page, 'teils');
    // Willkommen ist an und steht ohne Angabe offen; Kontakt ist aus — dort kein Schalter.
    const offen = page.locator(HOST).getByRole('button', { name: 'Willkommen: oben offen' });
    await expect(offen).toHaveAttribute('aria-pressed', 'true');
    await expect(offen).toHaveText('oben offen');
    await expect(page.locator(HOST).getByRole('button', { name: 'Kontakt: oben offen' })).toHaveCount(0);
    // Das Impressum hat keinen — es steht immer in „Rechtliches“.
    await expect(page.locator(HOST).getByRole('button', { name: 'Impressum: oben offen' })).toHaveCount(0);

    await offen.click();
    await page.waitForTimeout(400);
    let raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    let blocks = raus.filter((r: { url: string }) => r.url.includes('/site-block'));
    expect(blocks, 'ohne Rückfrage: es ändert nicht, WAS hinausgeht').toHaveLength(1);
    const body = blocks[0].body as { block_id?: string; enabled?: boolean; payload_json?: string };
    expect(body.block_id).toBe('willkommen');
    expect(body.enabled).toBe(true);
    expect(JSON.parse(body.payload_json ?? '{}')).toEqual({ heading: 'Holz, das bleibt', text: 'Seit 1998.', open: false });

    // Den Stand nachladen, wie es der echte `onGeaendert` beim Server tut: jetzt „zugeklappt“.
    await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).nachladen());
    const zu = page.locator(HOST).getByRole('button', { name: 'Willkommen: oben offen' });
    await expect(zu).toHaveAttribute('aria-pressed', 'false');
    await expect(zu).toHaveText('zugeklappt');

    // Das Blatt speichert den Text — und lässt „zugeklappt“, wie es war.
    await page.locator(HOST).getByRole('button', { name: 'Willkommen bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByLabel('Text').fill('Seit 1998. Und weiter.');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await expect(blatt).toBeHidden();
    raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    blocks = raus.filter((r: { url: string }) => r.url.includes('/site-block'));
    expect(blocks).toHaveLength(2);
    const gespeichert = JSON.parse((blocks[1].body as { payload_json: string }).payload_json);
    expect(gespeichert).toEqual({ heading: 'Holz, das bleibt', text: 'Seit 1998. Und weiter.', open: false });
  });

  test('kein toter Knopf: der Stift öffnet wirklich etwas', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('button', { name: 'Willkommen bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await expect(blatt).toBeVisible();
    await expect(blatt).toContainText('Willkommen bearbeiten');
    await expect(blatt.getByLabel('Überschrift')).toBeVisible();
    await expect(blatt.getByLabel('Text')).toBeVisible();
  });

  test('das Impressum-Blatt kennt alle sechs Felder — und heißt „Umsatzsteuer"', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('button', { name: 'Impressum bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    for (const feld of ['Verantwortlich', 'Anschrift', 'Kontakt', 'Vertreten durch', 'Register', 'Umsatzsteuer']) {
      await expect(blatt.getByLabel(feld), `Feld „${feld}" fehlt`).toBeVisible();
    }
    // „USt-IdNr." kündigt eine Nummer an. Die häufigste wahre Angabe eines
    // kleinen Hauses ist aber eine Verneinung („Kleinunternehmer nach § 19
    // UStG") — darunter gelesen stünde sie schief. Das FELD heißt darum
    // „Umsatzsteuer"; in der Hilfszeile darf die Nummer weiter vorkommen, sie
    // ist ja der andere gültige Fall. Dieselbe Überschrift auf der
    // öffentlichen Seite prüfte eine Spec, die der Schnitt 2870a69d gelöscht hat.
    await expect(blatt.getByLabel('USt-IdNr.')).toHaveCount(0);

    // Und die Pflichtangaben stehen vorgefüllt drin: solange der Gründer das
    // Impressum nie angefasst hat, steht der Schnappschuss aus dem
    // Adress-Antrag auf der Seite. Drei leere Zeilen zu zeigen und ihn beim
    // ersten Speichern zu verdrängen, wäre der stille Datenverlust.
    await expect(blatt.getByLabel('Verantwortlich')).toHaveValue('Tischlerei Vogt');
    await expect(blatt.getByLabel('Anschrift')).toHaveValue('Am Mühlgraben 14');
  });

  test('was eingetragen wird, geht wirklich hinaus — signiert', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Willkommen bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByLabel('Überschrift').fill('Holz, das bleibt');
    await blatt.getByLabel('Text').fill('Seit 1998 bauen wir Möbel nach Maß.');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForTimeout(400);

    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const blocks = raus.filter((r: { url: string }) => r.url.includes('/site-block'));
    expect(blocks, 'genau ein Aufruf, für genau diesen Baustein').toHaveLength(1);
    const body = blocks[0].body as { block_id?: string; payload_json?: string; signature?: string; enabled?: boolean };
    expect(body.block_id).toBe('willkommen');
    expect(JSON.parse(body.payload_json!)).toMatchObject({
      heading: 'Holz, das bleibt', text: 'Seit 1998 bauen wir Möbel nach Maß.',
    });
    expect(body.signature, 'ohne Unterschrift nähme der Server nichts an').toBeTruthy();
    // Das Blatt FÜLLT, es schaltet nicht: der Baustein war an und bleibt an.
    expect(body.enabled).toBe(true);
    // Und wenn der Server geantwortet hat, steht es in der Zeile — nicht nur im
    // Netzverkehr. Bis 1435 stand dort auch bei vollem Baustein „Noch nichts
    // eingetragen", sobald er kein `text`-Feld hatte.
    await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).nachladen());
    await expect(page.locator(HOST)).toContainText('Holz, das bleibt');
  });

  test('ein Pflichtfeld fehlt: die Absage steht am Feld, und nichts geht hinaus', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('button', { name: 'Impressum bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByLabel('Verantwortlich').fill('');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForTimeout(300);

    await expect(blatt).toContainText('Diese Angabe ist Pflicht');
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus.filter((r: { url: string }) => r.url.includes('/site-block'))).toHaveLength(0);
  });

  test('ein leerer Baustein lässt sich nicht einschalten — der Schalter führt ins Blatt', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('switch', { name: /Willkommen/ }).click();

    // Kein Dialog „öffentlich schalten?" — es gäbe nichts zu schalten. Statt
    // einer Absage steht da, wo es weitergeht (P14).
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toContainText('Willkommen bearbeiten');

    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus, 'ein leerer Baustein geht nicht hinaus (P16)').toHaveLength(0);
  });

  test('und leer speichern schaltet ihn auch nicht ein', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('switch', { name: /Willkommen/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
    await page.waitForTimeout(300);

    await expect(page.getByRole('dialog')).toContainText('Trag zuerst etwas ein');
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(0);
  });

  test('gefüllt und gespeichert: DANN fragt der Dialog, und erst er schaltet (S6)', async ({ page }) => {
    await mount(page, 'leer');
    await page.locator(HOST).getByRole('switch', { name: /Willkommen/ }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByLabel('Überschrift').fill('Holz, das bleibt');
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForTimeout(400);

    // Das Speichern hat den Inhalt abgelegt — aber NICHT eingeschaltet.
    let raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(1);
    expect((raus[0].body as { enabled?: boolean }).enabled).toBe(false);

    // Jetzt erst kommt die Frage aus S6 — Feld für Feld, wie bei jedem anderen
    // Weg nach draußen.
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('verlässt die Ende-zu-Ende-Verschlüsselung');
    await dialog.getByRole('button', { name: 'Öffentlich schalten' }).click();
    await page.waitForTimeout(400);

    raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus).toHaveLength(2);
    const zweiter = raus[1].body as { enabled?: boolean; payload_json?: string };
    expect(zweiter.enabled).toBe(true);
    // Der frisch eingetragene Text reist mit. Ginge hier der ALTE (leere) Stand
    // hinaus, hätte der Gründer sein eben Getipptes mit dem Einschalten
    // gelöscht — und der Server wiese es als leer ab.
    expect(JSON.parse(zweiter.payload_json!).heading).toBe('Holz, das bleibt');
  });

  test('einen laufenden Baustein leeren sagt VORHER, dass er ausgeht', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Willkommen bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByLabel('Überschrift').fill('');
    await blatt.getByLabel('Text').fill('');
    await expect(blatt, 'die Folge steht vor dem Druck da, nicht danach').toContainText('geht der Baustein aus');

    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForTimeout(400);
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const letzte = raus[raus.length - 1].body as { enabled?: boolean };
    // Im Zweifel bleibt der sichere Zustand stehen (P16) — leer und öffentlich
    // gibt es nicht.
    expect(letzte.enabled).toBe(false);
  });

  test('ein ausgeschalteter Baustein zeigt trotzdem, was in ihm steht', async ({ page }) => {
    // Der Fall, den die öffentliche Antwort gar nicht kennt: aus, aber gefüllt.
    // Stünde hier „Noch nichts eingetragen", überschriebe der nächste
    // Speichern-Druck den Text blind.
    await mount(page, 'teils');
    const zeile = page.locator(HOST).locator('div', { hasText: /^Kontakt/ }).first();
    await expect(zeile).toContainText('Am Mühlgraben 14');
    await expect(page.locator(HOST).getByRole('switch', { name: /Kontakt/ }))
      .toHaveAttribute('aria-checked', 'false');
  });

  test('Tap-Ziele und Namen halten auch im Blatt (R5)', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Neuigkeiten bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    await blatt.getByRole('button', { name: /hinzufügen/ }).click();

    const bedienbar = blatt.locator('button');
    const n = await bedienbar.count();
    expect(n).toBeGreaterThan(3);
    for (let i = 0; i < n; i++) {
      const el = bedienbar.nth(i);
      if (!(await el.isVisible())) continue;
      const box = await stableBoundingBox(el);
      expect(box.height, `Bedienelement ${i} im Blatt ist zu flach`).toBeGreaterThanOrEqual(38);
      const name = await el.evaluate((node) => {
        const e = node as HTMLElement;
        return (e.getAttribute('aria-label') || e.textContent || '').trim();
      });
      expect(name, `Bedienelement ${i} im Blatt hat keinen Namen`).not.toBe('');
    }
  });
});

test('Tap-Ziele und Namen halten (R5)', async ({ page }) => {
  await mount(page, 'teils');
  const bedienbar = page.locator(`${HOST} button, ${HOST} [role="switch"]`);
  const n = await bedienbar.count();
  expect(n).toBeGreaterThan(8);
  for (let i = 0; i < n; i++) {
    const el = bedienbar.nth(i);
    if (!(await el.isVisible())) continue;
    const box = await stableBoundingBox(el);
    expect(box.height, `Bedienelement ${i} ist zu flach`).toBeGreaterThanOrEqual(38);
    const name = await el.evaluate((node) => {
      const e = node as HTMLElement;
      return (e.getAttribute('aria-label') || e.textContent || '').trim();
    });
    expect(name, `Bedienelement ${i} hat keinen Namen`).not.toBe('');
  }
});

test.describe('Webseite-Sektion — die angeschriebene Laufzeit (1421l)', () => {
  test('zeigt, bis wann die Seite läuft — statt es raten zu lassen', async ({ page }) => {
    const laeuftBis = await mount(page, 'teils');
    await expect(page.locator(HOST)).toContainText('Läuft bis');
    // Das Datum kommt aus dem Mount zurück, statt hier fest zu stehen: ein
    // festes Datum wäre mit dem Warnfenster unten von selbst rot geworden.
    await expect(page.locator(HOST)).toContainText(deutschesDatum(laeuftBis!));
    // Und den Satz, der die Sorge nimmt: von selbst passiert nichts Böses.
    await expect(page.locator(HOST)).toContainText('verlängert sie sich von selbst');
    await expect(page.locator(HOST)).toContainText('bevor sie ausläuft');
    // Weit vor dem Ablauf steht dort KEINE Warnung — sonst wäre der Ton
    // dauernd laut und am Tag 29 nicht mehr zu unterscheiden.
    await expect(page.locator(HOST)).not.toContainText('läuft in');
    await expect(page.locator(HOST)).not.toContainText('geht sie schlafen');
  });

  test('sagt in den letzten 30 Tagen Bescheid — mit Tag, Stichtag und Folge', async ({ page }) => {
    // Aras (1421u): „Kein EMail, das soll in der App Informiert werden, da wo
    // es bestellt wird, nicht anderswo." Also GENAU hier — und der Server
    // schickt dazu nur einen inhaltsfreien Weckruf. Ohne diesen Zustand wäre
    // „Wir sagen Bescheid, bevor sie ausläuft" ein Satz ohne Einlösung (P16):
    // die Karte sah am Tag 29 aus wie am Tag 300.
    const laeuftBis = await mount(page, 'laeuft-aus');
    await expect(page.locator(HOST)).toContainText('Deine Webseite läuft in');
    await expect(page.locator(HOST)).toContainText('Tagen ab');
    // Der Stichtag steht dabei, nicht nur die Restzeit.
    await expect(page.locator(HOST)).toContainText(deutschesDatum(laeuftBis!));
    // Und was am Stichtag passiert — schlafen, nicht weg (S7).
    await expect(page.locator(HOST)).toContainText('geht sie schlafen');
    await expect(page.locator(HOST)).toContainText('ein halbes Jahr für dich reserviert');
    // Der Weg heraus steht daneben, nicht in einem Menü.
    await expect(
      page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' }),
    ).toBeVisible();
  });

  test('die Warnung behauptet nicht, die Seite sei gelöscht', async ({ page }) => {
    await mount(page, 'laeuft-aus');
    const text = (await page.locator(HOST).innerText()).toLowerCase();
    // Am Stichtag ruht sie und ist ein halbes Jahr zurückzuholen. „Gelöscht"
    // oder „verloren" wäre die falsche Angst (S7).
    expect(text).not.toContain('gelöscht');
    expect(text).not.toContain('verloren');
    expect(text).not.toContain('unwiderruflich');
  });

  test('eine abgelaufene Seite lässt sich noch verlängern, statt nur zu melden', async ({ page }) => {
    // Zwischen „Laufzeit vorbei" und „der stündliche Takt war da" liegt bis zu
    // eine Stunde. In der Zeit ist die Seite noch online und der Server nimmt
    // eine Verlängerung an — ein „geht nicht" wäre hier unwahr (P14).
    await mount(page, 'abgelaufen');
    await expect(page.locator(HOST)).toContainText('Deine Webseite ist abgelaufen');
    await expect(page.locator(HOST)).toContainText('geht demnächst schlafen');
    await page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' }).click();
    await page.waitForTimeout(300);
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    expect(raus.filter((r: { url: string }) => r.url.includes('/site-renew'))).toHaveLength(1);
  });

  test('verlängern schickt eine gründer-signierte Erneuerung', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' }).click();
    await page.waitForTimeout(300);
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const renew = raus.filter((r: { url: string }) => r.url.includes('/site-renew'));
    expect(renew).toHaveLength(1);
    const body = renew[0].body as { signature?: string; timestamp?: number; sender_id?: string };
    expect(body.signature, 'ohne Unterschrift nähme der Server sie ohnehin nicht').toBeTruthy();
    expect(typeof body.timestamp).toBe('number');
  });

  test('eine ruhende Seite hat einen Zurückholen-Knopf, keinen Verlängern-Knopf', async ({ page }) => {
    await mount(page, 'ruht');
    // Der Fall OHNE Laufzeit: dort ist gerade nichts am Laufen, und genau dann
    // braucht der Gründer den Knopf. Eine frühere Fassung zeigte hier gar
    // nichts, weil sie nur an der Laufzeit hing.
    await expect(page.locator(HOST)).toContainText('Deine Seite ruht gerade');
    await expect(page.locator(HOST)).toContainText('weiter für dich reserviert');
    await expect(page.locator(HOST).getByRole('button', { name: 'Seite zurückholen' })).toBeVisible();
    await expect(page.locator(HOST).getByRole('button', { name: 'Um ein Jahr verlängern' })).toHaveCount(0);
  });

  test('sagt bei einer ruhenden Seite nicht, sie sei weg', async ({ page }) => {
    await mount(page, 'ruht');
    const text = (await page.locator(HOST).innerText()).toLowerCase();
    // „gelöscht" / „verloren" wäre unwahr: die Adresse ist reserviert und der
    // Inhalt liegt noch da (S7 — nichts behaupten, was nicht stimmt).
    expect(text).not.toContain('gelöscht');
    expect(text).not.toContain('verloren');
  });
});

test.describe('Webseite-Sektion — der Ausgang (1421m)', () => {
  test('„Adresse abgeben" sagt, was wirklich passiert — nicht „gelöscht"', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Abgeben' }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Adresse abgeben?');
    await expect(dialog).toContainText('ein halbes Jahr für dich reserviert');
    await expect(dialog).toContainText('mit einem Druck zurück');
    // Das Haus bleibt — nur der Auftritt geht. Bis 1421 war „lösche das Haus"
    // der einzige Ausweg, und genau den soll niemand hier wiederfinden.
    await expect(dialog).toContainText('Dein Haus bleibt');
    const text = (await dialog.innerText()).toLowerCase();
    expect(text).not.toContain('haus löschen');
    expect(text).not.toContain('lösche das haus');
  });

  test('abgeben schickt eine Erneuerung, die das Abgeben mit unterschreibt', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Abgeben' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Adresse abgeben' }).click();
    await page.waitForTimeout(300);

    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const renew = raus.filter((r: { url: string }) => r.url.includes('/site-renew'));
    expect(renew).toHaveLength(1);
    const body = renew[0].body as { abgeben?: boolean; signature?: string };
    // Der Schalter muss MITGESCHICKT werden — der Server prüft ihn gegen die
    // Unterschrift, ein Weglassen wäre eine Verlängerung statt eines Abgebens.
    expect(body.abgeben).toBe(true);
    expect(body.signature).toBeTruthy();
  });

  test('eine ruhende Seite bietet das Abgeben nicht noch einmal an', async ({ page }) => {
    await mount(page, 'ruht');
    await expect(page.locator(HOST).getByRole('button', { name: 'Abgeben' })).toHaveCount(0);
    await expect(page.locator(HOST).getByRole('button', { name: 'Seite zurückholen' })).toBeVisible();
  });
});

/**
 * Die Adressen des Hauses (Deckblatt 1545, Card 6.111).
 *
 * Bis dahin baute die Sektion an zwei Stellen fest `aregoland.eu/{slug}`
 * zusammen. Für unser eigenes Haus war das schlicht falsch — es liegt auf der
 * blanken Wurzel und hat gar kein Kürzel zu zeigen; genau daran hat Aras das
 * Kürzel gesehen, das ein Besucher nie zu Gesicht bekommen soll (1435m: „ja ich
 * will es weg. Ich sehe es in der App aber drin!").
 *
 * Gemessen wird der DOM, weil der Fehler dort sichtbar wird und sonst nirgends:
 * der Server kann die richtigen Adressen liefern und die Sektion trotzdem ihre
 * eigene hinschreiben.
 */
test.describe('Webseite-Sektion — die Adressen des Hauses (1545)', () => {
  async function mitAdressen(page: Page, adressen: unknown[]) {
    await page.goto('/');
    await page.evaluate(async (a) => {
      const m = await import('/tests/website-section.mount.ts');
      await m.mount('teils', a as never);
    }, adressen);
    return page.locator('#website-section-test-host');
  }

  test('unser eigenes Haus zeigt die drei blanken Domains — und kein Kürzel', async ({ page }) => {
    const host = await mitAdressen(page, [
      { slug: 'aregoland.de', art: 'domain' },
      { slug: 'aregoland.eu', art: 'domain' },
      { slug: 'aregoland.com', art: 'domain' },
    ]);
    const text = await host.innerText();
    expect(text).toContain('aregoland.de');
    expect(text).toContain('aregoland.eu');
    expect(text).toContain('aregoland.com');
    // Der Kern: das Kürzel aus dem Antrag steht NICHT mehr da. Vor 1545 stand
    // hier „aregoland.eu/tischlerei-vogt", obwohl das Haus auf der Wurzel liegt.
    expect(text).not.toContain('aregoland.eu/tischlerei-vogt');
  });

  test('ein normales Haus zeigt seine automatische Adresse neben dem Kürzel', async ({ page }) => {
    const host = await mitAdressen(page, [
      { slug: 'tischlerei-vogt', art: 'kuerzel' },
      { slug: 'al-h-1001d', art: 'al_h_id' },
    ]);
    const text = await host.innerText();
    expect(text).toContain('aregoland.eu/tischlerei-vogt');
    expect(text).toContain('aregoland.eu/al-h-1001d');
  });

  test('ohne Auskunft vom Server faellt es auf das Kuerzel zurueck, statt leer zu bleiben', async ({ page }) => {
    // Kein Netz, älterer Server: weniger wissen, aber nie eine leere Zeile
    // stehen lassen, wo eine Adresse hingehört (**P16**).
    await page.goto('/');
    await page.evaluate(async () => {
      const m = await import('/tests/website-section.mount.ts');
      await m.mount('teils');
    });
    const text = await page.locator('#website-section-test-host').innerText();
    expect(text).toContain('aregoland.eu/tischlerei-vogt');
  });

  test('das Abgeben nennt ALLE Adressen, nicht eine', async ({ page }) => {
    const host = await mitAdressen(page, [
      { slug: 'tischlerei-vogt', art: 'kuerzel' },
      { slug: 'al-h-1001d', art: 'al_h_id' },
    ]);
    await host.getByRole('button', { name: 'Abgeben' }).click();
    // Der Dialog hängt am Body, nicht in der Sektion — und trägt `alertdialog`,
    // nicht `dialog` (so machen es die Fälle darüber auch).
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('aregoland.eu/tischlerei-vogt');
    // Der Kern: wer zwei Adressen hat, verliert beide — und muss beide lesen.
    await expect(dialog).toContainText('aregoland.eu/al-h-1001d');
  });
});
