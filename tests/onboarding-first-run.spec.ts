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
 *    bestätigen". Wer keine EU-Wallet hat (in der Testphase: niemand), liest da
 *    eine Voraussetzung, die er nicht erfüllen kann — dabei gibt man das Alter
 *    dahinter schlicht selbst an. Ein Fremder bleibt an dieser Tür stehen.
 *
 * Geprüft wird der ECHTE Weg über die echte App (keine nachgebaute Oberfläche),
 * mit frischem Profil je Test — sonst prüfte der Test einen Zustand, den nur er
 * selbst herstellen kann, und hätte die Lücke nie bemerkt.
 *
 * Gegenprobe vor dem Eintragen ins Gate (Quelltext gebrochen, jedes Mal wie
 * erwartet rot, zurückgebaut wieder grün):
 *   • `setOwnDisplayName(ownName)` aus `verifyEudi` entfernt (= der Zustand vor
 *     896) → „Anzeigename ist die Geräte-ID" rot.
 *   • Das `!ownName.trim()`-Gate am Bestätigen-Knopf entfernt → „ohne Namen geht
 *     es nicht weiter" rot.
 *   • `doorEudiTitle` zurück auf „Mit EUDI bestätigen" → alle drei rot (die
 *     anderen zwei gehen durch dieselbe Tür — der Titel ist ihr Einstieg).
 *
 * Ohne WebRTC und ohne Anmeldung → schnell und deterministisch. Die 404 des
 * Dev-Servers auf `/whoami` sind hier folgenlos: das Konto wird lokal gesetzt und
 * die Stufe später nachgeholt (`doorEudiOffline`).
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

    // Die Erklärung darunter muss sagen, was WIRKLICH passiert (Alter selbst
    // angeben), nicht was irgendwann kommt.
    const kachel = page.locator('button', { hasText: 'Eigenes Konto einrichten' }).first();
    await expect(kachel).toContainText('selbst');
  });

  test('ohne Namen geht es nicht weiter', async ({ page }) => {
    await throughConsentGate(page);
    await page.getByText('Eigenes Konto einrichten').first().click();

    const bestaetigen = page.getByRole('button', { name: 'Alter bestätigen' });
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
    await page.getByRole('button', { name: 'Alter bestätigen' }).click();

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
});
