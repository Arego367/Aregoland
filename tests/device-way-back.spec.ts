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
 *    und ohne ein Wort darüber. Gemessen wird nicht, dass ein Knopf dasteht,
 *    sondern dass das, was er weggibt, durch GENAU die Prüfung des Einfüge-Wegs
 *    kommt — und dass ein gescheitertes Kopieren nicht schweigt (**P14**).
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

test.describe('Weg 2: der Code kommt auch ohne Kamera weg', () => {
  const copyBtn = (page: Page) => page.getByRole('button', { name: DE.onboarding.deviceCodeCopy });

  test('der kopierte Code ist DIESES Gerät — und der Einfüge-Weg nimmt ihn an', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await toWayTwo(page);
    await expect(copyBtn(page)).toBeVisible({ timeout: 20_000 });
    await copyBtn(page).click();

    // Der Knopf sagt, dass es geklappt hat — sonst misst der Rest eine
    // Zwischenablage, die noch von irgendwoher gefüllt war.
    await expect(page.getByRole('button', { name: DE.onboarding.deviceCodeCopied })).toBeVisible();
    const text = (await page.evaluate(() => navigator.clipboard.readText())).trim();
    expect(text.length, 'Der Knopf meldet Erfolg, die Zwischenablage ist leer').toBeGreaterThan(0);

    // DIE eigentliche Zusicherung: das Kopierte geht durch GENAU die Prüfung,
    // die „Code einfügen statt scannen" fährt — und zertifiziert sich auf DIESES
    // Gerät. Irgendein Text in der Zwischenablage wäre keine Hilfe, sondern eine
    // zweite Sackgasse.
    const erkannt = await parseInPage(page, text);
    const eigene = await page.evaluate(
      () => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId as string,
    );
    expect(eigene, 'Ohne eigene Geräte-ID misst der Vergleich unten nichts').toBeTruthy();
    expect(erkannt, 'Der kopierte Code gehört nicht zu diesem Gerät').toBe(eigene);
  });

  test('Gegenprobe: ein abgeschnittener Code wird abgelehnt', async ({ page, context }) => {
    // Ohne sie wäre die Prüfung oben auch mit einem Parser grün, der zu allem ja
    // sagt — dann hätte der Knopf nichts bewiesen.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await toWayTwo(page);
    await expect(copyBtn(page)).toBeVisible({ timeout: 20_000 });
    await copyBtn(page).click();
    const text = (await page.evaluate(() => navigator.clipboard.readText())).trim();

    expect(await parseInPage(page, text.slice(0, Math.floor(text.length / 2)))).toBeNull();
    expect(await parseInPage(page, text.slice(0, -4))).toBeNull();
  });

  test('scheitert die Zwischenablage, steht der Grund da — und der Code dazu', async ({ page }) => {
    // **P14**: Das Gegenstück in den Einstellungen verschluckt den Fehlschlag mit
    // dem Grund „der QR bleibt ja der Weg". Wer HIER steht, hat gerade keine
    // Kamera — also muss er den Code trotzdem bekommen.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('verweigert')) },
      });
    });
    await toWayTwo(page);
    await expect(copyBtn(page)).toBeVisible({ timeout: 20_000 });
    await copyBtn(page).click();

    await expect(page.getByText(DE.onboarding.deviceCodeCopyFailed)).toBeVisible();
    const kasten = page.getByRole('group', { name: DE.onboarding.deviceCodeTextLabel });
    await expect(kasten).toBeVisible();
    const erkannt = await parseInPage(page, (await kasten.innerText()).trim());
    const eigene = await page.evaluate(
      () => JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId as string,
    );
    expect(erkannt, 'Der Ersatz-Text gehört nicht zu diesem Gerät').toBe(eigene);

    // Und kein falscher Erfolg daneben.
    await expect(page.getByRole('button', { name: DE.onboarding.deviceCodeCopied })).toHaveCount(0);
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
