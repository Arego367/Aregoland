import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * DER WEG ZURÜCK AUFS GERÄT (Aufgabe 2098, Support #133).
 *
 * Aras kam nicht mehr in sein eigenes Konto. Sein Handy war in ein frisches,
 * leeres Konto gefallen, die Windows-App hielt das echte — und zwischen den
 * beiden gab es keinen Weg. Zwei Stellen hielten ihn auf, und beide schwiegen
 * dabei:
 *
 * 1. **Der Knopf, der nicht losgeht und nicht sagt warum** (**P14**). „Konto
 *    zurückholen" verlangt ZWEI Angaben — den Nachweis und die Adresse des
 *    eigenen Nests. Aras hatte den Nachweis und tippte ihn ein: „Ich tipe EUDI
 *    Hash da rein und ich kann es nicht bestätigen." Der Knopf blieb grau, das
 *    zweite Feld erwähnte niemand. Ein „geht nicht" ohne Grund ist keine
 *    Antwort — und der Grund muss sagen, WELCHE Angabe fehlt, sonst rät der
 *    Mensch weiter.
 *
 * 2. **Der Code, den es nur als Bild gab** (**P5**). Das neue Gerät zeigte sein
 *    Kennzeichen ausschließlich als QR. Ein Bestandsgerät ohne Kamera — ein PC
 *    ohne Webcam, ein Nest — hatte damit nichts zu scannen, und für „Code
 *    einfügen statt scannen" nichts zum Einfügen. Der Weg war zu, ohne Ausgang
 *    und ohne ein Wort darüber. Gemessen wird nicht, dass ein Kasten dasteht,
 *    sondern dass sein Inhalt durch GENAU die Prüfung des Einfüge-Wegs kommt.
 *
 *    2098aa hat die Bauform dabei ein zweites Mal gedreht: erst ein
 *    selbstgebauter „Code kopieren" mit verstecktem Kasten, dann — Entscheidung
 *    des Designers — der sichtbare Kasten aus Baustein 0.1.46 mit dessen eigenem
 *    Kopier-Knopf, an BEIDEN Stellen (hier und `ShowThisDeviceCodePanel`). Was
 *    dabei wegfiel, ist die Fehlermeldung fürs gescheiterte Kopieren: sie war
 *    nur nötig, WEIL der Kasten versteckt war.
 *
 * Was dieser Lauf festhält und was er bewusst NICHT tut: er misst den Einstieg
 * von außen, so wie ein Mensch ihn fährt (echte App, frisches Profil je Test,
 * kein WebRTC, kein Signaling). Ob der Konto-Anker am Ende wirklich ankommt und
 * ob die INHALTE mitkommen, misst er nicht — dafür braucht es zwei echte Geräte
 * am Relay, und das ist der Tester-Lauf zu 2098c.
 *
 * Der Wortlaut kommt aus der SPRACHDATEI, nicht als Zeichenkette hierher: fest
 * eingetippt zeigte der Lauf auf einen TEXT und würde rot, sobald jemand
 * umformuliert — also bei einem Umbau, der niemandem etwas kaputtmacht. So
 * zeigt er auf die ZUSICHERUNG und fällt genau dann, wenn der Grund
 * VERSCHWINDET.
 *
 * Gegenproben vor dem Eintragen ins Gate stehen im Schritt-Verlauf von 2098b.
 */

const DE = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as { onboarding: Record<string, string> };

/** Bis zum Türen-Bild: warten, zustimmen, weiter. */
async function throughConsentGate(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
}

/** Weg 2 — „Vorhandenes Konto hinzufügen". Dort zeigt dieses Gerät seinen Code. */
async function toWayTwo(page: Page): Promise<void> {
  await throughConsentGate(page);
  await page.getByText('Vorhandenes Konto hinzuf').first().click();
}

/** Der stille Ausweg innerhalb von Weg 2 — „Kein anderes Gerät mehr?". */
async function toRecoverForm(page: Page): Promise<void> {
  await toWayTwo(page);
  await page.getByRole('button', { name: DE.onboarding.deviceNoOtherDevice }).click();
  await expect(page.getByRole('button', { name: DE.onboarding.recoverStart })).toBeVisible();
}

const startBtn = (page: Page) => page.getByRole('button', { name: DE.onboarding.recoverStart });
const proofField = (page: Page) => page.locator('#onboarding-recover-proof');
const urlField = (page: Page) => page.locator('#onboarding-recover-url');

/** Alle drei Gründe auf einmal — für die Gegenprobe „keiner steht da". */
const alleGruende = [
  DE.onboarding.recoverMissingBoth,
  DE.onboarding.recoverMissingProof,
  DE.onboarding.recoverMissingUrl,
];

test.describe('Konto zurückholen: der Knopf sagt, was fehlt', () => {
  test('beide Felder leer — der Grund nennt beide Angaben', async ({ page }) => {
    await toRecoverForm(page);
    await expect(page.getByText(DE.onboarding.recoverMissingBoth)).toBeVisible();
  });

  test('nur der Nachweis getippt — der Grund nennt die Nest-Adresse, nicht den Nachweis', async ({ page }) => {
    await toRecoverForm(page);
    await proofField(page).fill('ABCDEFGHJKLMNPQRSTUVWXYZ');

    // Genau DAS war Aras' Fall. Der Grund muss das FEHLENDE Feld nennen —
    // nennte er das ausgefüllte, schickte er ihn im Kreis.
    await expect(page.getByText(DE.onboarding.recoverMissingUrl)).toBeVisible();
    await expect(page.getByText(DE.onboarding.recoverMissingProof)).toHaveCount(0);
    await expect(page.getByText(DE.onboarding.recoverMissingBoth)).toHaveCount(0);
  });

  test('nur die Adresse getippt — der Grund nennt den Nachweis', async ({ page }) => {
    await toRecoverForm(page);
    await urlField(page).fill('https://nest.beispiel.de:8765');

    await expect(page.getByText(DE.onboarding.recoverMissingProof)).toBeVisible();
    await expect(page.getByText(DE.onboarding.recoverMissingUrl)).toHaveCount(0);
    await expect(page.getByText(DE.onboarding.recoverMissingBoth)).toHaveCount(0);
  });

  test('der Knopf ist bedienbar und sagt den Grund auch auf Tippen', async ({ page }) => {
    await toRecoverForm(page);
    await proofField(page).fill('ABCDEFGHJKLMNPQRSTUVWXYZ');

    // Ein gesperrter Knopf nimmt weder Tastatur-Fokus noch Tipp an — die
    // Sprachausgabe überspränge ihn und erführe nie, warum es nicht weitergeht.
    // Darum sperrt hier nur noch „läuft gerade".
    await expect(startBtn(page)).toBeEnabled();
    await startBtn(page).click();

    // Der Grund steht danach weiter da — und GENAU EINMAL: die stehende Zeile
    // weicht der Absage, statt sich mit ihr zu verdoppeln.
    await expect(page.getByText(DE.onboarding.recoverMissingUrl)).toHaveCount(1);

    // Und er ist nicht in die Form-Absage umgekippt: „nichts eingetippt" und
    // „falsch eingetippt" sind zwei verschiedene Auskünfte.
    await expect(page.getByText(DE.onboarding.recoverErrProofForm)).toHaveCount(0);
  });

  test('Gegenprobe: stehen beide Angaben, steht kein Grund mehr da', async ({ page }) => {
    // Ohne diese Zeile misst die Gruppe darüber „irgendwo steht immer ein Satz"
    // — ein Grund, der dauerhaft klebt, wäre genauso grün.
    await toRecoverForm(page);
    await proofField(page).fill('ABCDEFGHJKLMNPQRSTUVWXYZ');
    await urlField(page).fill('https://nest.beispiel.de:8765');

    for (const grund of alleGruende) {
      await expect(page.getByText(grund)).toHaveCount(0);
    }
    await expect(startBtn(page)).toBeEnabled();
  });
});

test.describe('Das Konto ist schon hier — der Einstieg sagt es', () => {
  /**
   * 2098ak, die WURZEL dieses Deckblatts. Verschwindet der Merker
   * `aregoland_onboarding_done`, steht der Einstieg wieder da — auf einem Gerät,
   * das das Konto die ganze Zeit trägt. Aras hat daraus geschlossen, sein Konto
   * sei weg, und stand danach einen Tipp vor dem Löschen eines Geräts, auf dem
   * alles noch lag. Gemessen (2098aj): verloren war NICHTS.
   */

  /** Ein Gerät, das ein Konto hat — und bei dem der Merker abhanden kam. */
  async function kontoDaAberTuerSteht(page: Page) {
    await throughConsentGate(page);
    await page.getByText('Neues Konto anlegen').first().click();
    await expect(page.getByRole('heading', { name: 'Was willst du ausprobieren?' })).toBeVisible();
    // Das Konto steht jetzt (Anker + Geheimnis liegen). Der Merker faellt weg —
    // genau der Zustand, in dem Aras war.
    const anker = await page.evaluate(() => {
      localStorage.removeItem('aregoland_onboarding_done');
      const f = JSON.parse(localStorage.getItem('aregoland_fsk') || '{}');
      f.verified = false;
      localStorage.setItem('aregoland_fsk', JSON.stringify(f));
      return localStorage.getItem('aregoland_eudi_hash');
    });
    expect(anker, 'ohne Konto-Anker misst der Rest nichts').toBeTruthy();
    await page.reload();
    await expect(page.getByTestId('onboarding-ways')).toBeVisible({ timeout: 20_000 });
    return anker;
  }

  test('der Weg steht da, ganz oben, und sagt dass nichts verloren ist', async ({ page }) => {
    await kontoDaAberTuerSteht(page);
    const wege = page.getByTestId('onboarding-ways');
    await expect(wege.getByText(DE.onboarding.doorExistingTitle)).toBeVisible();
    await expect(wege.getByText(DE.onboarding.doorExistingHint)).toBeVisible();

    // OBEN: er ist der richtige Weg fuer dieses Geraet, die beiden anderen sind
    // es nicht. Gemessen an der Reihenfolge im Baum, nicht am Augenschein.
    const knoepfe = await wege.getByRole('button').allInnerTexts();
    expect(knoepfe.length, 'jetzt sind es drei Wege').toBe(3);
    expect(knoepfe[0]).toContain(DE.onboarding.doorExistingTitle);
  });

  test('ein Tipp, und der Mensch ist mit DEMSELBEN Konto drin', async ({ page }) => {
    const ankerVorher = await kontoDaAberTuerSteht(page);
    await page.getByText(DE.onboarding.doorExistingTitle).click();

    // Drin heisst: die App steht. (Nicht nur „Willkommen ist weg" — direkt nach
    // einem Wechsel ist das trivial erfuellt.)
    await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });

    // Und es ist DASSELBE Konto: nichts angelegt, nichts ueberschrieben.
    const nachher = await page.evaluate(() => ({
      anker: localStorage.getItem('aregoland_eudi_hash'),
      merker: localStorage.getItem('aregoland_onboarding_done'),
    }));
    expect(nachher.anker, 'der Weg hat den Konto-Anker angefasst').toBe(ankerVorher);
    expect(nachher.merker, 'ohne Merker steht die Tuer beim naechsten Start wieder da').toBe('1');
  });

  test('er hebt keine Stufe — der sichere Stand bleibt stehen', async ({ page }) => {
    // Kein Umgehungsweg (**S17**, **P16**): die Karte setzt nichts, sie laesst
    // herein. Was auf dem Geraet steht, steht danach immer noch da.
    await kontoDaAberTuerSteht(page);
    const vorher = await page.evaluate(() => localStorage.getItem('aregoland_fsk'));
    await page.getByText(DE.onboarding.doorExistingTitle).click();
    await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });
    const nachher = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_fsk') || '{}'));
    expect(JSON.parse(vorher || '{}').level).toBe(nachher.level);
    expect(nachher.verified, 'der Weg hat das Konto bestaetigt — das darf er nicht').not.toBe(true);
  });

  test('Gegenprobe: ohne Konto auf dem Geraet gibt es den Weg NICHT', async ({ page }) => {
    // Die wichtigste Zeile der Gruppe. Haenge die Karte an der Identitaet statt
    // am Anker, steht sie auch hier — und dann ist sie ein Weg an der Tuer
    // vorbei, denn `App.tsx` legt beim Start still eine Identitaet an.
    await throughConsentGate(page);
    const wege = page.getByTestId('onboarding-ways');
    await expect(wege).toBeVisible();
    await expect(wege.getByText(DE.onboarding.doorExistingTitle)).toHaveCount(0);
    await expect(wege.getByRole('button')).toHaveCount(2);

    // Und die Identitaet IST da — sonst pruefte die Zeile darueber nur, dass
    // das Geraet noch gar nichts hat.
    const stand = await page.evaluate(() => ({
      identitaet: JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId ?? null,
      anker: localStorage.getItem('aregoland_eudi_hash'),
    }));
    expect(stand.identitaet, 'ohne Identitaet misst die Gegenprobe nichts').toBeTruthy();
    expect(stand.anker, 'dieses Geraet soll noch KEIN Konto haben').toBeNull();
  });
});

test.describe('Weg 2: der Code steht als Text da', () => {
  /** Der Ablese-Kasten (Baustein 0.1.46) trägt seine Beschriftung als Namen. */
  const codeBox = (page: Page) =>
    page.getByRole('group', { name: DE.onboarding.deviceCodeTextLabel });

  test('der Text ist DIESES Gerät — und der Einfüge-Weg nimmt ihn an', async ({ page }) => {
    await toWayTwo(page);
    await expect(codeBox(page)).toBeVisible({ timeout: 20_000 });
    const text = (await codeBox(page).innerText()).trim();
    expect(text.length, 'Der Kasten steht da, ist aber leer').toBeGreaterThan(0);

    // DIE eigentliche Zusicherung: der abgelesene Text geht durch GENAU die
    // Prüfung, die „Code einfügen statt scannen" fährt — und zertifiziert sich
    // auf DIESES Gerät. Irgendein Text im Kasten wäre keine Hilfe, sondern eine
    // zweite Sackgasse.
    const erkannt = await parseInPage(page, text);
    const eigene = await page.evaluate(
      () => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId as string,
    );
    expect(eigene, 'Ohne eigene Geräte-ID misst der Vergleich unten nichts').toBeTruthy();
    expect(erkannt, 'Der Text im Kasten gehört nicht zu diesem Gerät').toBe(eigene);
  });

  test('der Kopier-Knopf des Bausteins gibt denselben Code weg', async ({ page, context }) => {
    // Der Knopf gehört dem Baustein (0.1.46) und wird dort gehalten. Hier steht
    // die eine Sache, die der Baustein-Lauf nicht wissen kann: dass in DIESEM
    // Kasten der Geräte-Code liegt und nicht irgendein Text.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await toWayTwo(page);
    await expect(codeBox(page)).toBeVisible({ timeout: 20_000 });
    const sichtbar = (await codeBox(page).innerText()).trim();

    await page.getByRole('button', { name: 'Kopieren' }).first().click();
    const kopiert = (await page.evaluate(() => navigator.clipboard.readText())).trim();
    expect(kopiert, 'Kopiertes und Sichtbares gehen auseinander').toBe(sichtbar);
  });

  test('Gegenprobe: ein abgeschnittener Code wird abgelehnt', async ({ page }) => {
    // Ohne sie wäre die Prüfung oben auch mit einem Parser grün, der zu allem ja
    // sagt — dann hätte der Kasten nichts bewiesen.
    await toWayTwo(page);
    await expect(codeBox(page)).toBeVisible({ timeout: 20_000 });
    const text = (await codeBox(page).innerText()).trim();

    expect(await parseInPage(page, text.slice(0, Math.floor(text.length / 2)))).toBeNull();
    expect(await parseInPage(page, text.slice(0, -4))).toBeNull();
  });

  test('der Kasten steht da, ohne dass jemand etwas antippen muss', async ({ page }) => {
    // 2098aa, der Grund für den Umbau: ein Wert, der nur in der Zwischenablage
    // lebt, ist eine Behauptung, die niemand prüfen kann — und das Deckblatt fing
    // bei „diesen CODE gibts es nirgendwo" an. Also: nichts geklickt, und der
    // Code steht trotzdem lesbar auf dem Schirm.
    await toWayTwo(page);
    const kasten = codeBox(page);
    await expect(kasten).toBeVisible({ timeout: 20_000 });
    expect((await kasten.innerText()).trim().startsWith('AG1d:')).toBe(true);

    // Und er hält das Tap-Ziel, obwohl es EINE Zeile ist (0.1.46, Boden 44 px) —
    // ohne den Boden meldet ihn der UI-Standard genau hier.
    const box = await kasten.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  });
});

/** Den Code durch die echte Prüfung des Einfüge-Wegs schicken (siehe *.mount.ts). */
async function parseInPage(page: Page, code: string): Promise<string | null> {
  return page.evaluate(async (c) => {
    let m: typeof import('./device-way-back.mount');
    try {
      m = await import('/tests/device-way-back.mount.ts');
    } catch {
      m = await import('/tests/device-way-back.mount');
    }
    return m.geraeteIdAusCode(c);
  }, code);
}
