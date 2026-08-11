import { test, expect } from '@playwright/test';
import { stableBoundingBox } from './stable-box';

/**
 * Erst-Start von außen (Aufgabe 896, Schritt C).
 *
 * Der Weg eines fremden Testers, der nichts über Aregoland weiß und niemanden in
 * der App kennt: App holen → Datenschutz → Konto anlegen. Genau dieser Weg hatte
 * zwei Stolpersteine, die man nur von außen sieht:
 *
 * 1. DER NAME FEHLTE GANZ. Die Identität entsteht beim ersten Start still
 *    (`createIdentity("")` in App.tsx) und fällt für den Anzeigenamen auf die
 *    Geräte-ID zurück. Danach fragte nirgends jemand nach einem Namen — wer nicht
 *    von selbst in „Mein Konto" ging, hieß bei JEDEM Kontakt wie eine Hex-Kennung.
 *    Der Nutzer-Befund dazu liegt vor: Support-Ticket #89 („Eingeladene Mitglieder
 *    werden nach Geräte ID (denke ich) angezeigt", Deckblatt 874). Der Betroffene
 *    merkt es selbst nie — bei IHM steht sein Name nirgends im Weg.
 *
 * 2. DIE TÜR LOG. Sie hieß „Mit EUDI bestätigen" / „Dein Alter mit der EU-Wallet
 *    bestätigen". Wer keine EU-Wallet hat (heute: niemand), liest da eine
 *    Voraussetzung, die er nicht erfüllen kann. Ein Fremder bleibt an dieser Tür
 *    stehen. Sie heißt darum „Eigenes Konto einrichten" und sagt darunter, was
 *    wirklich passiert.
 *
 * 3. SEIT 1056b endet die Tür NICHT mehr in der fertigen App. Ein Konto stuft
 *    sich nicht mehr selbst ein (P1) — es steht nach dem Anlegen auf FSK 0 und
 *    wartet auf unsere Alters-Prüfung. Der Warte-Zustand ist Teil des Weges und
 *    wird hier mitgeprüft: ohne ihn liefe die Tür ins Leere und der Mensch
 *    landete beim nächsten Start wieder in der Tür-Auswahl.
 *
 * Geprüft wird der ECHTE Weg über die echte App (keine nachgebaute Oberfläche),
 * mit frischem Profil je Test — sonst prüfte der Test einen Zustand, den nur er
 * selbst herstellen kann, und hätte die Lücke nie bemerkt.
 *
 * Gegenprobe vor dem Eintragen ins Gate (Quelltext gebrochen, jedes Mal wie
 * erwartet rot, zurückgebaut wieder grün):
 *   • `setOwnDisplayName(ownName)` aus `createAccount` entfernt (= der Zustand vor
 *     896) → „Anzeigename ist die Geräte-ID" rot.
 *   • Das `!ownName.trim()`-Gate am Bestätigen-Knopf entfernt → „ohne Namen geht
 *     es nicht weiter" rot.
 *   • `doorEudiTitle` zurück auf „Mit EUDI bestätigen" → alle drei rot (die
 *     anderen zwei gehen durch dieselbe Tür — der Titel ist ihr Einstieg).
 *
 * Ohne WebRTC und ohne Anmeldung → schnell und deterministisch. Die 404 des
 * Dev-Servers auf `/whoami` sind hier folgenlos: das Konto entsteht lokal, die
 * Stufe kommt ohnehin erst vom Server.
 */

/** Bis zum Türen-Bild: warten, Datenschutz lesen-und-zustimmen, weiter. */
async function throughConsentGate(page: import('@playwright/test').Page) {
  await page.goto('/');
  // Die Identität entsteht still beim Start — das Onboarding kommt erst danach.
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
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

    // Die Erklärung darunter muss sagen, was WIRKLICH passiert: Name eintragen,
    // Konto entsteht, Alter prüfen wir danach. Nicht „gib dein Alter selbst an"
    // (das war der Stand vor 1056b) und nicht „hol dir erst eine Wallet".
    const kachel = page.locator('button', { hasText: 'Eigenes Konto einrichten' }).first();
    await expect(kachel).toContainText('Namen');
    await expect(kachel).toContainText('Alter');
  });

  test('ohne Namen geht es nicht weiter', async ({ page }) => {
    await throughConsentGate(page);
    await page.getByText('Eigenes Konto einrichten').first().click();

    const bestaetigen = page.getByRole('button', { name: 'Konto anlegen' });
    await expect(bestaetigen).toBeDisabled();

    const feld = page.locator('#onboarding-name');
    await expect(feld).toBeVisible();
    // EAA: Touch-Ziel und zugänglicher Name (das Feld trägt ein echtes <label>).
    const box = await stableBoundingBox(feld);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByLabel('Wie sollen dich andere nennen?')).toBeVisible();

    await feld.fill('Fremder Tester');
    await expect(bestaetigen).toBeEnabled();
  });

  test('nach dem Anlegen heißt der Mensch wie er will, nicht wie sein Gerät', async ({ page }) => {
    await throughConsentGate(page);
    await page.getByText('Eigenes Konto einrichten').first().click();
    await page.locator('#onboarding-name').fill('Fremder Tester');
    await page.getByRole('button', { name: 'Konto anlegen' }).click();

    // Der Anzeigename ist das, was jeder Kontakt von diesem Menschen sieht.
    await expect
      .poll(async () => page.evaluate(() => {
        const raw = localStorage.getItem('aregoland_identity');
        if (!raw) return null;
        const id = JSON.parse(raw) as { displayName?: string; deviceId?: string };
        return id.displayName ?? null;
      }), { timeout: 15_000 })
      .toBe('Fremder Tester');

    const istGeraeteId = await page.evaluate(() => {
      const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
      return id.displayName === id.deviceId;
    });
    expect(istGeraeteId, 'Anzeigename ist die Geräte-ID — genau der Befund aus Ticket #89').toBe(false);
  });

  test('das Konto wartet danach sichtbar auf die Alters-Prüfung (1056b)', async ({ page }) => {
    await throughConsentGate(page);
    await page.getByText('Eigenes Konto einrichten').first().click();
    await page.locator('#onboarding-name').fill('Fremder Tester');
    await page.getByRole('button', { name: 'Konto anlegen' }).click();

    // Der Warte-Zustand muss erscheinen — sonst landet der Mensch in einer Tür,
    // die nirgendwo hinführt (verified bleibt false, bis wir freischalten).
    await expect(page.getByText('Dein Konto steht')).toBeVisible({ timeout: 15_000 });

    // Und er muss die Nummer nennen, die der Mensch uns beim Nachweis sagt.
    // Ohne Server-Kontakt (Dev-Server) ist das die Aregoland-ID.
    const zeigtKennung = await page.evaluate(() => {
      const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
      const al = localStorage.getItem('aregoland_al_id');
      const gesucht = al || id.deviceId;
      return !!gesucht && document.body.innerText.includes(gesucht);
    });
    expect(zeigtKennung, 'Der Warte-Zustand nennt keine Kennung — dann weiß niemand, wen er freischalten soll').toBe(true);

    // Das Konto darf dabei NICHT als bestätigt gelten (P1: kein Selbst-Einstufen).
    const fsk = await page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_fsk') || '{}'));
    expect(fsk.level, 'Tür A hat eine Stufe gesetzt — Selbstauskunft ist weg').toBe(0);
    expect(fsk.verified, 'Tür A hat das Konto selbst bestätigt — genau das darf sie nicht').not.toBe(true);

    // Neustart: wieder der Warte-Zustand, nicht erneut die Tür-Auswahl (sonst
    // legte der Mensch sein Konto ein zweites Mal an).
    await page.reload();
    await expect(page.getByText('Dein Konto steht')).toBeVisible({ timeout: 15_000 });
  });
});
