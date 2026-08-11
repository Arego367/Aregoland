import { test, expect } from '@playwright/test';

/**
 * Erst-Start von außen (Aufgabe 896, neu gefasst mit 1056m).
 *
 * Der Weg eines fremden Testers, der nichts über Aregoland weiß und niemanden in
 * der App kennt: App holen → Datenschutz → drin. Aras hat genau diesen Weg
 * durchgespielt und gekürzt: „Ich wollte auch gar keine Sperre von Anfang an
 * haben, ein Nutzer darf reingehen aber eben mit FSK 0 Konto, so wie mit
 * funktionierendem EUDI wäre das." Dazu: „ich hasse so viel Text das ich
 * durchlesen oder durchklicken muss und das am Anfang an."
 *
 * Was der Test festhält — jede Zeile ist eine Sache, die schon einmal falsch war:
 *
 * 1. DER WEG HEREIN IST KURZ. Haken, Weiter, ein Tipp auf die Tür — mehr nicht.
 *    Vorher lagen dazwischen: ein Namensfeld mit Pflicht-Gate, vier
 *    Alters-Pillen, ein Bestätigen-Knopf und ein Warte-Bildschirm.
 *
 * 2. NIEMAND WIRD DRAUSSEN GEHALTEN. Nach der Tür steht das Konto auf FSK 0 und
 *    der Mensch ist trotzdem in der App. Die FSK-0-Mauer bleibt — sie gated die
 *    sozialen AKTIONEN, nicht den Eintritt (P1).
 *
 * 3. KEIN NAME ALS SCHRANKE. Der Befund aus Ticket #89 („Eingeladene Mitglieder
 *    werden nach Geräte ID angezeigt") bleibt gültig, aber als Angebot in „Mein
 *    Konto" — nicht als Tür-Riegel. Wichtig ist nur, dass ohne Namen NICHT die
 *    Geräte-Kennung als Name durchschlägt (961, Card 2.4.20).
 *
 * 4. DIE TÜR LÜGT NICHT. Sie hieß einmal „Mit EUDI bestätigen" — wer keine
 *    EU-Wallet hat (heute: niemand), liest dort eine Voraussetzung, die er nicht
 *    erfüllen kann, und bleibt stehen.
 *
 * 5. EINMAL IST EINMAL. Nach einem Neustart steht die Tür-Auswahl nicht wieder da
 *    — sonst legte derselbe Mensch sein Konto zum zweiten Mal an. Der Anker dafür
 *    ist `aregoland_onboarding_done`, NICHT mehr `fsk.verified` (ein FSK-0-Konto
 *    ist jetzt ein gültiger Endzustand).
 *
 * Geprüft wird der ECHTE Weg über die echte App (keine nachgebaute Oberfläche),
 * mit frischem Profil je Test — sonst prüfte der Test einen Zustand, den nur er
 * selbst herstellen kann, und hätte die Lücke nie bemerkt.
 *
 * Gegenproben (Quelltext gebrochen, jedes Mal wie erwartet rot, zurückgebaut
 * wieder grün):
 *   • `setShowOnboarding` zurück auf `!fsk.verified` allein, also ohne den Merker
 *     → „einmal ist einmal" rot.
 *   • `doorEudiTitle` zurück auf „Mit EUDI bestätigen" → alle fünf rot (die Tür
 *     ist der Einstieg in jeden dieser Wege).
 *
 * Zwei Dinge, die dabei herauskamen und hier stehen bleiben sollen:
 *   • `markOnboardingDone()` allein aus `createAccount` zu entfernen macht NICHTS
 *     rot — `onComplete` in App.tsx setzt den Merker ohnehin. Der Aufruf in der
 *     Tür bleibt trotzdem: die Türen C und D rufen kein `onComplete`, sondern
 *     laden neu, und für sie ist er der einzige Weg.
 *   • Eine reine Abwesenheits-Prüfung nach `reload()` („Willkommen" nicht da) ist
 *     TRIVIAL erfüllt — das DOM ist in dem Moment leer. Genau daran ging die
 *     erste Gegenprobe durch, obwohl der Quelltext kaputt war. Darum wartet
 *     `expectInsideApp` erst auf eine echte Dashboard-Kachel.
 *
 * Ohne WebRTC und ohne Anmeldung → schnell und deterministisch. Die 404 des
 * Dev-Servers auf `/whoami` sind hier folgenlos: das Konto entsteht lokal, die
 * Stufe käme ohnehin erst vom Server.
 */

/** Bis zum Türen-Bild: warten, zustimmen, weiter. */
async function throughConsentGate(page: import('@playwright/test').Page) {
  await page.goto('/');
  // Die Identität entsteht still beim Start — das Onboarding kommt erst danach.
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
}

/**
 * Warten, bis die App WIRKLICH steht, und dann erst prüfen, dass das Onboarding
 * weg ist. Eine reine Abwesenheits-Prüfung („Willkommen" nicht da) ist direkt
 * nach einem `reload()` trivial erfüllt — das DOM ist da noch leer, der Test
 * ginge grün durch, egal was der Quelltext tut. Erst gefunden, als die Gegenprobe
 * (Gate ohne Merker) NICHT rot wurde.
 */
async function expectInsideApp(page: import('@playwright/test').Page) {
  await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText('Willkommen bei Aregoland')).toHaveCount(0);
}

/** Der Weg ganz durch: Datenschutz + ein Tipp auf „Eigenes Konto einrichten". */
async function rightIn(page: import('@playwright/test').Page) {
  await throughConsentGate(page);
  await page.getByText('Eigenes Konto einrichten').first().click();
}

test.describe('Erst-Start von außen', () => {
  test('Tür zum eigenen Konto verlangt keine EU-Wallet', async ({ page }) => {
    await throughConsentGate(page);

    // Ein Fremder muss an der Tür erkennen, dass sie SEIN Weg ist. „EUDI"/
    // „EU-Wallet" als Titel liest sich wie eine App, die er erst besorgen muss.
    const tuer = page.getByText('Eigenes Konto einrichten').first();
    await expect(tuer).toBeVisible();
    const titel = await tuer.innerText();
    expect(titel.toLowerCase()).not.toContain('eudi');
    expect(titel.toLowerCase()).not.toContain('wallet');
  });

  test('der Weg herein ist kurz — kein Namensfeld, keine Alters-Auswahl', async ({ page }) => {
    await throughConsentGate(page);

    // Auf dem Tür-Bild darf nichts stehen, was erst ausgefüllt werden will.
    await expect(page.locator('#onboarding-name')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^FSK \d+$/ })).toHaveCount(0);

    // Und die Tür ist selbst die Aktion — kein Zwischenbildschirm mit
    // Bestätigen-Knopf mehr.
    await page.getByText('Eigenes Konto einrichten').first().click();
    await expectInsideApp(page);
  });

  test('nach der Tür ist der Mensch drin — auf FSK 0, unbestätigt', async ({ page }) => {
    await rightIn(page);

    // Drin heißt: die App steht und das Onboarding ist weg.
    await expectInsideApp(page);

    // Genau so, wie Aras es wollte: FSK 0, nicht bestätigt — und trotzdem drin.
    const fsk = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_fsk') || '{}'));
    expect(fsk.level, 'Die Tür hat eine Stufe gesetzt — Selbstauskunft ist weg (P1)').toBe(0);
    expect(fsk.verified, 'Die Tür hat das Konto selbst bestätigt — das darf sie nicht').not.toBe(true);

    // Der Konto-Anker muss trotzdem entstanden sein — an ihm hängen
    // Gerätekopplung, Wiederherstellung und Sperrbildschirm.
    const anker = await page.evaluate(() => localStorage.getItem('aregoland_eudi_hash'));
    expect(anker, 'Ohne Konto-Anker hängen Kopplung und Wiederherstellung in der Luft').toBeTruthy();
  });

  test('ohne Namen heißt niemand wie sein Gerät', async ({ page }) => {
    await rightIn(page);
    await expectInsideApp(page);

    // 1056m: Der Name ist keine Schranke mehr — er darf leer sein. Was NICHT
    // passieren darf, ist der Rückfall auf die Geräte-Kennung (Ticket #89).
    const istGeraeteId = await page.evaluate(() => {
      const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
      return !!id.displayName && id.displayName === id.deviceId;
    });
    expect(istGeraeteId, 'Anzeigename ist die Geräte-ID — genau der Befund aus Ticket #89').toBe(false);
  });

  test('einmal ist einmal — nach dem Neustart kommt die Tür-Auswahl nicht wieder', async ({ page }) => {
    await rightIn(page);
    await expectInsideApp(page);

    await page.reload();
    // Das Konto steht weiter auf FSK 0 — trotzdem darf das Onboarding nicht
    // zurückkommen, sonst legt derselbe Mensch sein Konto zum zweiten Mal an.
    await expectInsideApp(page);
    const fsk = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_fsk') || '{}'));
    expect(fsk.verified, 'Der Test prüft gerade nicht mehr, was er soll').not.toBe(true);
  });
});
