import { test, expect, type Page } from '@playwright/test';

/**
 * Der Kontakt-Teilen-Link führt durch dieselben Schranken wie jeder andere
 * Kontakt-Weg (Aufgabe 1563).
 *
 * Der Link `https://aregoland.de/?qr=<payload>` trägt das volle Kontakt-Payload,
 * läuft an keinem Server vorbei und landet über `App.tsx` im
 * `ContactLinkDialog`. Der fragte bis 1563 als EINZIGER Kontakt-Weg nur nach dem
 * Kind-Hardlock — die Mauer ohne Nachweis (`isAccountUnverified`, Card 2.5.1a)
 * und „unter 16 nur vor Ort" (`isInPersonContactOnly`, 441k) fehlten. Gemessen
 * im Browser (1563c): ein frisches Konto ohne jede Stufe und ein 12-jähriges
 * Kind-Konto nahmen darüber einen wildfremden Erwachsenen auf, während derselbe
 * Mensch in derselben Minute unter „Kontakt hinzufügen" gar kein Eingabefeld
 * mehr vorfand. Der Katalog stuft „Kurzcode einlösen (getippt, durchgesagt,
 * WEITERGEREICHT)" auf 16 (`Agenten/FSK-Stufen.md`, Menschen) — ein
 * weitergeleiteter Link ist genau das.
 *
 * Fünf Fälle, dieselben fünf wie in der Messung. Die letzten beiden sind die
 * Gegenproben, dass der neue Riegel nicht zu weit greift:
 *
 *   1. frisches Konto ohne Stufe   → Mauer, kein Kontakt
 *   2. FSK 12 (auch als Kind-Konto) → „nur vor Ort", kein Kontakt
 *   3. FSK 6 als Kind-Konto         → Verwalter-Hinweis, kein Kontakt (trug schon)
 *   4. FSK 18                       → Kontakt landet (der Weg bleibt offen)
 *   5. FSK 16                       → Kontakt landet (die Katalog-Grenze selbst)
 *
 * Jeder Fall prüft ZWEI Sachen, und die zweite ist die wichtigere: dass nichts
 * gespeichert wurde. Ein Dialog, der nur anders aussieht, wäre kein Riegel —
 * darum wird `aregoland_contacts` gelesen, nicht der Schirm geglaubt.
 *
 * Und jeder gesperrte Fall prüft, dass ein GRUND dasteht (**P14**): der Mensch
 * hat auf einen Link getippt; ein Knopf, der wortlos verschwindet, sagt ihm
 * nicht, ob die App kaputt ist. Keiner der Texte nennt dabei ein Alter — das
 * hält zusätzlich `tests/fsk-no-age-hints.smoke.mjs` (Katalog-Regel 1).
 *
 * GEMESSEN, nicht geschaetzt — gegen `origin/main` c2019b0e, lokal Node 22.22.1.
 * Zu jedem Mutanten steht dabei, an WELCHEM Halt er stirbt; zwei Mutanten am
 * selben Halt liessen die uebrigen unbelegt:
 *
 *   • `linkBlock` ohne die `wall`-Zeile      → 2 von 9 rot: Fall 1 (Mauer-Satz)
 *                                              und Handler „ohne Nachweis"
 *   • ohne die `inPerson`-Zeile              → 3 rot: beide FSK-12-Faelle
 *                                              (QR-Satz) und Handler „unter 16"
 *   • ohne die `child`-Zeile                 → 2 rot: Fall 3 (Verwalter-Satz)
 *                                              und Handler „Kind-Hardlock"
 *   • `linkBlock` immer 'inPerson'           → 7 rot: die Gegenproben 16/18 und
 *                                              alle drei Handler-Faelle fallen
 *                                              (der Riegel greift zu weit)
 *   • nur der Griff in `handleAdd` raus,
 *     die Oberflaeche unveraendert           → 3 rot: genau die drei Handler-Halte
 *   • nur die Sperre in der Oberflaeche raus,
 *     der Griff unveraendert                 → 4 rot: die vier Schirm-Halte
 *   • `VerifyWallNotice` ohne `onOpenHelp`   → 1 rot: der Ausgang in den Support
 *   • REINE UMBENENNUNG (linkBlock/LinkBlock/
 *     block/grund durchgehend)               → 0 rot, 9 von 9 GRUEN — der Lauf
 *                                              haengt an der Zusicherung, nicht
 *                                              an Namen
 *
 * Heiler Stand: 0 von 4 Laeufen rot (lokal, Node 22.22.1) und 1 gruener Lauf auf
 * dem Bau-Server (Node 22.23.2, 39,8 s) — dort laeuft das Gate.
 */

/** Frisches Konto anlegen und drin sein — derselbe Weg wie in `fsk0-wall-way-out`. */
async function freshAccount(page: Page) {
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });
}

/**
 * Ein echtes Kontakt-Payload eines ANDEREN Menschen.
 *
 * Es muss self-zertifizierend sein (`isKeySelfCertifying`: die Arego-ID ist der
 * Fingerabdruck des Schlüssels) — ein gebasteltes Paar fiele schon an diesem
 * Riegel durch und der Lauf wäre grün, ohne je die Schranke berührt zu haben.
 * Darum wird zuerst ein Konto angelegt, seine Identität abgeholt und der
 * Speicher danach geleert; das zweite Konto ist dann wirklich ein anderes.
 */
async function fremdesPayload(page: Page): Promise<string> {
  await page.goto('/');
  await freshAccount(page);
  const identitaet = await page.evaluate(() => localStorage.getItem('aregoland_identity'));
  expect(identitaet, 'Konto A hat keine Identität — dann taugt das Payload nichts').toBeTruthy();
  const { deviceId, publicKeyJwk } = JSON.parse(identitaet as string);
  expect(deviceId, 'Payload ohne Arego-ID').toBeTruthy();
  expect(publicKeyJwk, 'Payload ohne Schlüssel').toBeTruthy();

  const encoded = await page.evaluate(([id, jwk]) => {
    const p = {
      v: 1,
      deviceId: id,
      displayName: 'Frank Fremd',
      publicKeyJwk: jwk,
      exp: Date.now() + 60 * 60 * 1000,
      n: 'n' + Math.random().toString(36).slice(2),
    };
    const json = JSON.stringify(p);
    return btoa(new TextEncoder().encode(json).reduce((s, b) => s + String.fromCharCode(b), ''));
  }, [deviceId, publicKeyJwk] as [string, unknown]);

  // Konto A restlos wegräumen — das Konto, das gleich den Link öffnet, soll ein
  // fremdes sein. Die Sprachwahl zurücklegen, sonst kommt die Erst-Einrichtung
  // der Sprache statt der App (Card 0.31, playwright.config `storageState`).
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    const dbs = (await indexedDB.databases?.()) ?? [];
    await Promise.all(dbs.map((d) => d.name && indexedDB.deleteDatabase(d.name)));
    localStorage.setItem('aregoland_language', 'de');
  });
  return encoded as string;
}

/** Konto B anlegen, seine Stufe setzen, dann den Link öffnen. */
async function oeffneLink(page: Page, payload: string, fsk: object, kind: boolean) {
  await page.goto('/');
  await freshAccount(page);
  await page.evaluate(([f, istKind]) => {
    localStorage.setItem('aregoland_fsk', JSON.stringify(f));
    if (istKind) {
      const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
      id.is_child = true;
      localStorage.setItem('aregoland_identity', JSON.stringify(id));
    }
  }, [fsk, kind] as [object, boolean]);
  await page.goto(`/?qr=${payload}`);
  // Der Dialog trägt den Namen aus dem Payload — er ist der Beleg, dass der
  // Link überhaupt angekommen und gelesen worden ist. Ohne diesen Anker wäre
  // jede „ist nicht da"-Prüfung darunter an einer leeren Seite trivial wahr.
  await expect(page.getByText('Frank Fremd').first()).toBeVisible({ timeout: 25_000 });
}

/** Wie viele Kontakte liegen wirklich im Speicher? */
async function kontakte(page: Page): Promise<unknown[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
}

const FSK_18 = { level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi', eudiHash: 'link-test' };
const FSK_16 = { ...FSK_18, level: 16 };
const FSK_12 = { ...FSK_18, level: 12 };
const FSK_6 = { ...FSK_18, level: 6 };
/** Frisch: keine Stufe, kein Nachweis — das, was nach dem Anlegen dasteht. */
const FSK_FRISCH = { level: 0, verified: false };

test.describe('Kontakt-Teilen-Link — dieselben Schranken wie jeder Kontakt-Weg', () => {
  test('1) frisches Konto ohne Stufe: Mauer statt Kontakt', async ({ page }) => {
    const payload = await fremdesPayload(page);
    await oeffneLink(page, payload, FSK_FRISCH, false);

    // Der Grund steht da und nennt den Ausgang (P14) — nicht bloß ein toter Knopf.
    await expect(page.getByText('müssen wir einmal dein Alter prüfen').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Uns schreiben' })).toBeVisible();

    const knopf = page.getByRole('button', { name: 'Kontakt hinzufügen' });
    await expect(knopf).toBeDisabled();
    expect(await kontakte(page), 'Konto ohne Nachweis hat einen Fremden aufgenommen').toEqual([]);
  });

  for (const [name, kind] of [['ohne Kind-Merkmal', false], ['als Kind-Konto', true]] as const) {
    test(`2) FSK 12 ${name}: nur vor Ort, kein Kontakt`, async ({ page }) => {
      const payload = await fremdesPayload(page);
      await oeffneLink(page, payload, FSK_12, kind);

      // Regel 1: die Funktion ist nicht gesperrt, sondern gar nicht da. Stehen
      // bleibt der Weg, den es WIRKLICH gibt — ohne jede Altersangabe.
      await expect(page.getByText('Scanne den QR-Code der anderen Person').first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Kontakt hinzufügen' })).toHaveCount(0);
      expect(await kontakte(page), 'FSK 12 hat über den Link einen Fremden aufgenommen').toEqual([]);
    });
  }

  test('3) FSK 6 als Kind-Konto: der Verwalter-Hinweis trägt weiterhin', async ({ page }) => {
    const payload = await fremdesPayload(page);
    await oeffneLink(page, payload, FSK_6, true);

    await expect(page.getByText('kann nur dein Verwalter für dich hinzufügen').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Kontakt hinzufügen' })).toBeDisabled();
    expect(await kontakte(page), 'Kind-Hardlock durchlässig geworden').toEqual([]);
  });

  for (const [stufe, fsk] of [['18', FSK_18], ['16', FSK_16]] as const) {
    test(`Gegenprobe: FSK ${stufe} nimmt den Kontakt auf`, async ({ page }) => {
      const payload = await fremdesPayload(page);
      await oeffneLink(page, payload, fsk, false);

      const knopf = page.getByRole('button', { name: 'Kontakt hinzufügen' });
      await expect(knopf).toBeEnabled();
      await knopf.click();
      await expect(page.getByText('Kontakt wurde hinzugefügt').first()).toBeVisible({ timeout: 15_000 });

      const liste = await kontakte(page);
      expect(liste, `FSK ${stufe} kommt nicht mehr durch — der Riegel greift zu weit`).toHaveLength(1);
      expect((liste[0] as { displayName: string }).displayName).toBe('Frank Fremd');
    });
  }

  /**
   * Der Riegel sitzt im Handler, nicht am Knopf (Katalog-Regel 2: Ausblenden
   * allein ist Höflichkeit, kein Schutz).
   *
   * Die drei Fälle oben messen, was auf dem Schirm steht — einen gesperrten oder
   * gar nicht vorhandenen Knopf kann Playwright aber nicht drücken, der Griff im
   * Handler bliebe damit ungemessen. Hier wird er erreicht: der Dialog geht auf
   * einem Konto auf, das durchdarf, und die Stufe fällt DANACH. Der Knopf ist
   * dann noch der alte (React rendert nicht auf einen fremden Speicher-
   * Schreibvorgang neu), der Griff rechnet aber frisch. Das ist keine gebastelte
   * Lage: genau so kommt eine vom Verwalter gesenkte Stufe herein, während der
   * Dialog offen steht.
   */
  for (const [name, kippen, satz] of [
    ['ohne Nachweis', () => localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: false })),
      'müssen wir einmal dein Alter prüfen'],
    ['unter 16', () => localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: true })),
      'Scanne den QR-Code der anderen Person'],
    ['Kind-Hardlock', () => {
      localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true }));
      const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
      id.is_child = true;
      localStorage.setItem('aregoland_identity', JSON.stringify(id));
    }, 'kann nur dein Verwalter für dich hinzufügen'],
  ] as const) {
    test(`Griff im Handler: Stufe fällt bei offenem Dialog (${name})`, async ({ page }) => {
      const payload = await fremdesPayload(page);
      await oeffneLink(page, payload, FSK_18, false);

      const knopf = page.getByRole('button', { name: 'Kontakt hinzufügen' });
      await expect(knopf).toBeEnabled();
      await page.evaluate(kippen);
      // Der Knopf ist unverändert bedienbar — der Schirm weiß noch nichts davon.
      await expect(knopf).toBeEnabled();
      await knopf.click();

      await expect(page.getByText(satz).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText('Kontakt wurde hinzugefügt')).toHaveCount(0);
      expect(await kontakte(page), `${name}: der Griff im Handler hält nicht`).toEqual([]);
    });
  }
});
