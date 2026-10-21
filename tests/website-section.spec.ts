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

type Zustand = 'leer' | 'teils';
type KnotenLage = 'online' | 'offline' | 'ohne-adresse' | 'keiner' | 'kaputt';

/** Baut die Sektion auf — der Knoten des Hauses steht nach `knoten`. */
async function mount(page: Page, zustand: Zustand = 'leer', knoten: KnotenLage = 'online'): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([z, k]) => {
    const m = await import('/tests/website-section.mount.ts');
    await m.mount(z as Zustand, k as KnotenLage);
  }, [zustand, knoten]);
  await page.waitForSelector(HOST);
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

test.describe('Webseite-Sektion — die drei Zustände (3400cx, card 0.1.102)', () => {
  test('ohne Knoten für das ganze Haus: nur der Hinweis, keine Bausteine', async ({ page }) => {
    await mount(page, 'teils', 'keiner');
    await expect(page.locator(HOST)).toContainText('Deine Webseite liegt auf einem Knoten deines Hauses, unter deiner eigenen Adresse — nicht bei Aregoland. Stell zuerst einen Knoten für das ganze Haus auf.');
    await expect(page.locator(SCHALTER)).toHaveCount(0);
    await page.locator(HOST).getByRole('button', { name: 'Zur Knoten-Sektion' }).click();
    expect(await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).zuKnoten)).toBe(1);
  });

  test('Knoten ohne eigene Adresse: der Hinweis nennt den Knoten, keine Bausteine', async ({ page }) => {
    await mount(page, 'teils', 'ohne-adresse');
    await expect(page.locator(HOST)).toContainText('Dein Knoten „Werkstatt-Pi“ hat noch keine eigene Adresse. Ohne sie gibt es keine Webseite.');
    await expect(page.locator(SCHALTER)).toHaveCount(0);
    await expect(page.locator(HOST).getByRole('button', { name: 'Zur Knoten-Sektion' })).toBeVisible();
  });

  test('Knoten mit Adresse, online: die Adresse des Knotens und die Bausteine', async ({ page }) => {
    await mount(page, 'teils', 'online');
    await expect(page.locator(HOST)).toContainText('tischlerei-vogt.de');
    await expect(page.locator(HOST)).toContainText('Auf deinem Knoten „Werkstatt-Pi“. Adresse und Zertifikat richtest du am Knoten ein.');
    await expect(page.locator(HOST)).toContainText('Knoten online — deine Seite ist erreichbar.');
    await expect(page.locator(HOST)).not.toContainText('aregoland.eu');
    await expect(page.locator(SCHALTER).first()).toBeVisible();
  });

  test('Knoten mit Adresse, offline: sagt es, die Bausteine bleiben bedienbar', async ({ page }) => {
    await mount(page, 'teils', 'offline');
    await expect(page.locator(HOST)).toContainText('Knoten offline — deine Seite ist gerade nicht erreichbar. Sie ist wieder da, sobald der Knoten läuft.');
    await expect(page.locator(SCHALTER).first()).toBeVisible();
  });

  test('die Knoten lassen sich nicht lesen: kein „kein Knoten“ behauptet (P16)', async ({ page }) => {
    await mount(page, 'teils', 'kaputt');
    await expect(page.locator(HOST)).toContainText('Die Knoten deines Hauses ließen sich gerade nicht lesen.');
    await expect(page.locator(HOST)).not.toContainText('Stell zuerst einen Knoten');
    // 3400dh: der Weg weiter steht daneben — „Noch einmal" liest neu; schlägt es
    // wieder fehl, bleibt die Box mit demselben Satz.
    await page.locator(HOST).getByRole('button', { name: 'Noch einmal' }).click();
    await expect(page.locator(HOST)).toContainText('Die Knoten deines Hauses ließen sich gerade nicht lesen.');
    await expect(page.locator(HOST).getByRole('button', { name: 'Noch einmal' })).toBeEnabled();
  });

  test('was wegfällt, steht nicht mehr da', async ({ page }) => {
    await mount(page, 'teils', 'online');
    for (const weg of ['Eigene Adresse', 'Um ein Jahr verlängern', 'Adresse abgeben', 'Läuft bis']) {
      await expect(page.locator(HOST)).not.toContainText(weg);
    }
  });
});

test.describe('Webseite-Sektion — Text formatieren (3400da, card 0.1.102 piece 8)', () => {
  test('die Leiste ist versteckt, ihr Schalter steht in der Zeile des Felds — nur an den langen Texten', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Willkommen bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    // Ein Schalter für „Text“, keiner für die Überschrift.
    await expect(blatt.getByRole('button', { name: 'Formatierung anzeigen' })).toHaveCount(1);
    await expect(blatt.getByRole('button', { name: 'Hinweis-Kasten' })).toHaveCount(0);
    await blatt.getByRole('button', { name: 'Formatierung anzeigen' }).click();
    for (const w of ['Fett', 'Kursiv', 'Überschrift', 'Aufzählung', 'Nummerierte Liste', 'Hinweis-Kasten']) {
      await expect(blatt.getByRole('group', { name: 'Formatierung' }).getByRole('button', { name: w })).toBeVisible();
    }
    for (const weg of ['Zitat', 'Tabelle einfügen']) {
      await expect(blatt.getByRole('button', { name: weg })).toHaveCount(0);
    }
    await expect(blatt).toContainText('Jede Zeile bleibt eine Zeile.');
  });

  test('Hinweis-Kasten: gelb gesetzt, die Farbe umgestellt, so gespeichert', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Willkommen bearbeiten' }).click();
    const blatt = page.getByRole('dialog');
    const feld = blatt.getByLabel('Text');
    await feld.fill('Heute geschlossen');
    await feld.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, el.value.length));
    await blatt.getByRole('button', { name: 'Formatierung anzeigen' }).click();
    await blatt.getByRole('button', { name: 'Hinweis-Kasten' }).click();
    await expect(feld).toHaveValue('> [gelb] Heute geschlossen');
    const farben = blatt.getByRole('radiogroup', { name: 'Farbe des Kastens' });
    await expect(farben.getByRole('radio', { name: 'Gelb' })).toHaveAttribute('aria-checked', 'true');
    await farben.getByRole('radio', { name: 'Rot' }).click();
    await expect(feld).toHaveValue('> [rot] Heute geschlossen');
    await expect(farben.getByRole('radio', { name: 'Rot' })).toHaveAttribute('aria-checked', 'true');
    for (const f of ['Gelb', 'Rot', 'Grau', 'Hausfarbe']) {
      const box = await stableBoundingBox(farben.getByRole('radio', { name: f }));
      expect(box.height, `${f} ist zu flach`).toBeGreaterThanOrEqual(44);
    }
    await blatt.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForTimeout(400);
    const raus = await page.evaluate(async () => (await import('/tests/website-section.mount.ts')).gesendet);
    const body = raus.filter((r: { url: string }) => r.url.includes('/site-block'))[0].body as { payload_json?: string };
    expect(JSON.parse(body.payload_json!).text).toBe('> [rot] Heute geschlossen');
  });

  test('Einfügen aus einer Webseite behält Überschrift, Liste, fett und Zitat als Schreibweise', async ({ page }) => {
    await mount(page, 'teils');
    await page.locator(HOST).getByRole('button', { name: 'Datenschutz bearbeiten' }).click();
    const feld = page.getByRole('dialog').getByLabel('Text');
    await feld.fill('');
    await feld.evaluate((el: HTMLTextAreaElement) => {
      const dt = new DataTransfer();
      dt.setData('text/html', '<h2>1. Verantwortlicher</h2><p>Das ist <b>wichtig</b> und <a href="https://x.de">hier</a>.</p><ul><li>eins</li><li>zwei</li></ul><blockquote>Achtung</blockquote><script>x()</script>');
      dt.setData('text/plain', 'flach');
      el.focus();
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(feld).toHaveValue('## 1. Verantwortlicher\n\nDas ist **wichtig** und hier.\n\n- eins\n- zwei\n\n> [gelb] Achtung');
  });
});
