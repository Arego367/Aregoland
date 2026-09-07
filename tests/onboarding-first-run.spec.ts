import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { nimmFskWahl } from './fsk-choice-step';

// Der Wortlaut kommt aus der SPRACHDATEI, nicht als Zeichenkette hierher (1714x).
// Der Unterschied entscheidet, wovon dieser Lauf handelt: fest eingetippt zeigte
// er auf einen TEXT, und dann wird er rot, sobald der Designer umformuliert —
// also bei einem Umbau, der niemandem etwas kaputtmacht. So zeigt er auf die
// ZUSICHERUNG: er faellt genau dann, wenn der Hinweis VERSCHWINDET.
const DE = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../src/i18n/locales/de.json'), 'utf8'),
) as { onboarding: Record<string, string> };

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
 * 6. ES SIND ZWEI WEGE, NICHT VIER (1348a). Aras blieb genau hier stehen, als er
 *    dem Handy seines Kindes ein zweites Gerät geben wollte: „Also Mann hat da 4
 *    Optionen die einige verwirren sind. DAS mit Kind Einfügen brauchen wir dort
 *    nicht. Reicht nur zwei Optionen eines das ist für ein neues Konto und andere
 *    bereits vorhandenen Konto hinzufügen." Der Test zählt die Wege, statt nur
 *    ihre Namen zu lesen — eine fünfte Karte, die sich später wieder
 *    hereinschleicht, fällt sonst niemandem auf.
 *
 * Geprüft wird der ECHTE Weg über die echte App (keine nachgebaute Oberfläche),
 * mit frischem Profil je Test — sonst prüfte der Test einen Zustand, den nur er
 * selbst herstellen kann, und hätte die Lücke nie bemerkt.
 *
 * Gegenproben (Quelltext gebrochen, jedes Mal wie erwartet rot, zurückgebaut
 * wieder grün):
 *   • `setShowOnboarding` zurück auf `!fsk.verified` allein, also ohne den Merker
 *     → „einmal ist einmal" rot.
 *   • `doorEudiTitle` zurück auf „Mit EUDI bestätigen" → alle rot, die durch die
 *     Tür gehen (sie ist der Einstieg in jeden dieser Wege).
 *   • 1348a, für die beiden neuen Prüfungen gemessen statt geschätzt:
 *     eine dritte Karte zurück ins Wahl-Bild → „genau zwei Wege" rot, 1 von 1 Lauf,
 *     und NUR diese eine (die übrigen 6 blieben grün). `onboarding.deviceConfirmBody`
 *     zurück in Weg 2 → „kein EUDI-Versprechen" rot, 1 von 1 Lauf, ebenfalls allein.
 *     Gegen den heilen Stand: 35 von 35 Läufen grün (`--repeat-each=5`), kein
 *     falsches Rot. Läuft im Deploy-Gate (Phase 2), Eintrag stand schon.
 *
 * Zwei Dinge, die dabei herauskamen und hier stehen bleiben sollen:
 *   • `markOnboardingDone()` allein aus `createAccount` zu entfernen macht NICHTS
 *     rot — `onComplete` in App.tsx setzt den Merker ohnehin. Der Aufruf in der
 *     Tür bleibt trotzdem: Weg 2 und die Rückholung rufen kein `onComplete`, sondern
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

/** Der Weg ganz durch: Datenschutz + ein Tipp auf „Neues Konto anlegen". */
async function rightIn(page: import('@playwright/test').Page) {
  await throughConsentGate(page);
  await page.getByText('Neues Konto anlegen').first().click();
  // 1714: der dritte Schritt — die eigene Stufe. Gemeinsamer Helfer, weil ihn
  // jeder Lauf nehmen muss, der durch die echte Tür geht.
  await nimmFskWahl(page);
}

test.describe('Erst-Start von außen', () => {
  test('Tür zum eigenen Konto verlangt keine EU-Wallet', async ({ page }) => {
    await throughConsentGate(page);

    // Ein Fremder muss an der Tür erkennen, dass sie SEIN Weg ist. „EUDI"/
    // „EU-Wallet" als Titel liest sich wie eine App, die er erst besorgen muss.
    const tuer = page.getByText('Neues Konto anlegen').first();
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

    // 1714: Hinter der Tür steht genau EIN Schritt — die eigene Stufe. Bis
    // dahin stand hier „kein Zwischenbildschirm"; der Schritt kommt mit der
    // freien Wahl zurück (1715), als voller Bildschirm in derselben Folge wie
    // Schritt 1 und 2 (Entwurf des Designers, Fassung A).
    await page.getByText('Neues Konto anlegen').first().click();
    await expect(page.getByRole('heading', { name: 'Was willst du ausprobieren?' })).toBeVisible();
    // Und dort steht der Phasen-Satz — dort, wo er eine Folge hat (0.1.59).
    await expect(page.getByText(/Entwicklungsphase — deine Stufe ist Selbstauskunft/)).toBeVisible();
    // Was man BEKOMMT, nie was fehlt: kein „ab 18 verfügbar" (Katalog-Regel 1).
    await expect(page.getByText(/verfügbar|gesperrt|nicht möglich/)).toHaveCount(0);
  });

  test('nach der Tür ist der Mensch drin — auf FSK 0, unbestätigt', async ({ page }) => {
    await rightIn(page);

    // Drin heißt: die App steht und das Onboarding ist weg.
    await expectInsideApp(page);

    // 1714: Die TÜR setzt weiterhin keine Stufe — das Konto steht auf 0, und
    // nur die ausdrückliche Wahl im dritten Schritt hebt sie. Hier ist sie am
    // Server gescheitert (kein Signaling im E2E), also bleibt der sichere Stand
    // stehen: die App schreibt erst, wenn der Server zugestimmt hat (**S17**,
    // **P16**). Das ist die schärfere Fassung der alten Zeile — sie mass, dass
    // die Tür nichts setzt, diese misst zusätzlich, dass eine ABGELEHNTE Wahl
    // auch nichts setzt.
    const fsk = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_fsk') || '{}'));
    expect(fsk.level, 'Eine abgelehnte Wahl hat trotzdem eine Stufe gesetzt').toBe(0);
    expect(fsk.verified, 'Eine abgelehnte Wahl hat das Konto bestätigt — das darf sie nicht').not.toBe(true);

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

  test('genau zwei Wege — anlegen oder dazunehmen, sonst nichts', async ({ page }) => {
    await throughConsentGate(page);

    // Gezählt wird im Wege-Kasten selbst, nicht auf der ganzen Seite: so misst der
    // Test die Auswahl und nicht zufälliges Beiwerk drumherum.
    const wege = page.getByTestId('onboarding-ways');
    await expect(wege).toBeVisible();
    await expect(wege.getByRole('button')).toHaveCount(2);

    await expect(wege.getByText('Neues Konto anlegen')).toBeVisible();
    await expect(wege.getByText('Vorhandenes Konto hinzuf')).toBeVisible();

    // Die zwei Wege, die Aras hier weghaben wollte. „Kind einfügen" gehört nicht
    // auf ein frisches Gerät (der Weg lebt in Kreis → Elternteil verknüpfen), und
    // „Konto zurückholen" ist dasselbe Ziel wie Weg 2 — es steht jetzt als stiller
    // Ausweg INNERHALB von Weg 2, nicht als eigene Karte.
    await expect(page.getByText('Dieses Gerät gehört einem Kind')).toHaveCount(0);
    await expect(page.getByText('Konto zurückholen')).toHaveCount(0);
  });

  test('kein EUDI-Versprechen im Einstieg', async ({ page }) => {
    await throughConsentGate(page);

    // Aras: „Verwirrend ist auch noch das mit EUDI bestätigung. Hier sollte dieses
    // Hinweis erstmal gar nicht geben, denn wir haben es noch nicht richtig."
    // Solange es keine Wallet gibt, darf der Einstieg sie nicht erwähnen — weder
    // auf dem Wahl-Bild noch auf dem Weg, auf dem ein Gerät dazukommt.
    await expect(page.getByText(/EUDI/i)).toHaveCount(0);
    await page.getByText('Vorhandenes Konto hinzuf').first().click();
    await expect(page.getByText(/EUDI/i)).toHaveCount(0);
  });

  test('der Daten-Hinweis steht VOR dem Haken, nicht danach', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });

    // Aras hat den Hinweis selbst bestellt (1714): wir loeschen nichts absichtlich,
    // versprechen koennen wir es nicht. Er steht HIER, weil eine Ansage dorthin
    // gehoert, wo sie eine Folge hat (0.1.59) — das ist der Moment, in dem jemand
    // seine Daten hergibt. Stuende er hinter dem Haken, haette der Mensch schon
    // zugestimmt, als er ihn liest.
    await expect(page.getByText(DE.onboarding.devPhaseTitle)).toBeVisible();
    await expect(page.getByText(DE.onboarding.devPhaseDataHint)).toBeVisible();

    // GEGENPROBE, ohne die die zwei Zeilen darueber nichts messen: der Hinweis
    // gehoert zum Datenschutz-Tor und ist danach WEG. Ohne sie waere die Pruefung
    // auch bei einem Hinweis gruen, der dauerhaft auf jedem Schirm klebt — und
    // dann pruefte sie „steht irgendwo" statt „steht an dieser Stelle".
    await page.getByText('Ich habe die Datenschutzerkl').click();
    await page.getByRole('button', { name: 'Weiter' }).click();
    await expect(page.getByText('Neues Konto anlegen').first()).toBeVisible();
    await expect(page.getByText(DE.onboarding.devPhaseTitle)).toHaveCount(0);
  });
});
