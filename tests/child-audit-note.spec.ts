import { test, expect, type Page } from '@playwright/test';

/**
 * Die Tür zum Verlauf des Kindes (Deckblatt 1375h).
 *
 * Der Verlauf ist die einzige Stelle, an der ein Kind erfährt, was Verwalter an
 * seinem Konto getan haben — seit 1375h ab Stufe 6, dauerhaft und für den
 * Verwalter unerreichbar. Er kommt über den offenen Inbox-Relay, und der
 * authentifiziert seinen Absender NICHT: Jeder kann einem Kind-Gerät ein Paket
 * schicken. Ein Verlauf, in den Fremde schreiben können, ist schlimmer als
 * keiner — er sieht vollständig aus und ist es nicht.
 *
 * Der Anzeige-Lauf (`child-audit-entries.spec.ts`) merkt davon nichts: er
 * schiebt den fertigen Verlauf unter. Hier läuft die ECHTE Empfangsseite mit
 * echten Schlüsseln im Browser.
 *
 * Gemessen wird:
 *   1. Die echte Notiz kommt an (sonst prüft der Rest nur eine tote Tür).
 *   2. Verbogene Unterschrift → draußen.
 *   3. Ein Fremder, der nie Verwalter war → draußen, auch mit gültiger eigener
 *      Unterschrift.
 *   4. Fremde Unterschrift unter fremder Verwalter-Kennung → draußen. Das ist
 *      der Fall, den eine reine „ist er Verwalter?"-Prüfung durchließe: Kennung
 *      des echten Verwalters behaupten, mit eigenem Schlüssel unterschreiben
 *      (**S17**).
 *   5. Ohne Schlüssel → draußen (nicht: „dann glauben wir es halt").
 *   6. Eine Notiz für ein ANDERES Konto → draußen.
 *   7. Eine Art, die einen eigenen, geprüften Zustellweg hat (`approve_contact`),
 *      kommt hier NICHT herein — sonst schriebe man an der eigentlichen Prüfung
 *      vorbei.
 *   8. Umetikettieren: eine ECHTE Unterschrift des Verwalters, ausgegeben als
 *      andere Art. Genau dagegen liefert `noteSignedData` für alles außerhalb
 *      seiner Liste `null` statt eines Rückfalls — mit Rückfall trüge jede echte
 *      Unterschrift jede beliebige Art.
 *   9. EX-Verwalter: Die Notiz „ich habe die Verknüpfung gelöst" trifft in dem
 *      Augenblick ein, in dem er keiner mehr ist. Sie muss trotzdem ankommen —
 *      sonst verschwiege der Verlauf ausgerechnet sein Ende, und zwar je nach
 *      Reihenfolge der Pakete mal so und mal so.
 *  10. Dieselbe Notiz zweimal → EIN Eintrag. Sie kommt über Live-Relay,
 *      Outbox-Nachlauf und Geräte-Abgleich mehrfach an; ohne das wüchse der
 *      Verlauf mit jeder Wiederholung zu.
 *
 * Gegenprobe, gemessen (1375h) — jeder Mutant färbt GENAU einen Lauf rot:
 * Signaturprüfung in `acceptGuardianAuditNote` auf „gültig" festnageln → 2 rot.
 * Den „ist oder war Verwalter"-Riegel ganz entfernen → 3 rot. `wasEverVerwalter`
 * weglassen und nur `getVerwalter().includes` fragen → 9 rot. `noteSignedData`
 * einen Rückfall statt `null` geben → 8 rot.
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

async function aufbauen(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/child-audit-note.mount.ts');
    await m.aufbauen();
  });
}

type Wunsch = Record<string, unknown>;

async function einreichen(page: Page, w: Wunsch = {}): Promise<{ ok: boolean; anzahl: number }> {
  return page.evaluate(async (wunsch) => {
    const m = await import('/tests/child-audit-note.mount.ts');
    return m.notizEinreichen(wunsch as never);
  }, w);
}

test('die echte Notiz kommt an — sonst misst der Rest eine tote Tuer', async ({ page }) => {
  await aufbauen(page);
  const r = await einreichen(page);
  expect(r.ok).toBe(true);
  expect(r.anzahl).toBe(1);
});

test('verbogene Unterschrift kommt nicht herein', async ({ page }) => {
  await aufbauen(page);
  const r = await einreichen(page, { signaturVerbiegen: true });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

test('ein Fremder kommt nicht herein, auch mit gueltiger eigener Unterschrift', async ({ page }) => {
  await aufbauen(page);
  const r = await einreichen(page, { signer: 'fremder' });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

test('fremde Unterschrift unter der Kennung des echten Verwalters kommt nicht herein', async ({ page }) => {
  await aufbauen(page);
  // Der Fremde unterschreibt, behauptet aber die Kennung des echten Verwalters.
  // Eine reine „ist er Verwalter?"-Pruefung liesse das durch — sie fragt die
  // BEHAUPTUNG. Geprueft wird der Schluessel (**S17**).
  const echterVerwalter = await page.evaluate(async () => {
    const m = await import('/tests/child-audit-note.mount.ts');
    // Die Kennung steht in der Verwalter-Liste des Kindes.
    const identity = await import('/src/app/auth/identity.ts');
    void m;
    return identity.getVerwalter()[0] ?? '';
  });
  expect(echterVerwalter).not.toBe('');
  const r = await einreichen(page, { signer: 'fremder', guardianId: echterVerwalter });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

test('ohne Schluessel kommt nichts herein', async ({ page }) => {
  await aufbauen(page);
  const r = await einreichen(page, { ohneSchluessel: true });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

test('eine Notiz fuer ein anderes Konto kommt nicht herein', async ({ page }) => {
  await aufbauen(page);
  const r = await einreichen(page, { childId: 'jemand-anders-0000001' });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

test('eine Art mit eigenem Zustellweg kommt hier nicht herein', async ({ page }) => {
  await aufbauen(page);
  const r = await einreichen(page, { kategorie: 'contact_approval', aktion: 'approve_contact' });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

/**
 * Der Umetikettier-Angriff: eine ECHTE Unterschrift des Verwalters hernehmen
 * und sie als andere Handlung ausgeben. Genau dagegen liefert `noteSignedData`
 * fuer alles ausserhalb seiner Liste `null` statt eines Rueckfalls — mit einem
 * Rueckfall truege JEDE echte Unterschrift jede beliebige Art, und ein Kind
 * laese im Verlauf Handlungen, die nie stattgefunden haben.
 */
test('eine echte Unterschrift traegt nicht eine ANDERE Art', async ({ page }) => {
  await aufbauen(page);
  const r = await einreichen(page, {
    kategorie: 'contact_approval',
    aktion: 'approve_contact',
    signAls: 'removed_by_guardian',
  });
  expect(r.ok).toBe(false);
  expect(r.anzahl).toBe(0);
});

test('der EX-Verwalter darf sein eigenes Loesen noch melden', async ({ page }) => {
  await aufbauen(page);
  await page.evaluate(async () => {
    const m = await import('/tests/child-audit-note.mount.ts');
    await m.verwalterEntfernen();
  });
  // Vorprobe: er steht wirklich nicht mehr in der Verwalter-Liste.
  const nochVerwalter = await page.evaluate(async () => {
    const identity = await import('/src/app/auth/identity.ts');
    return identity.getVerwalter().length;
  });
  expect(nochVerwalter).toBe(0);

  const r = await einreichen(page);
  expect(r.ok).toBe(true);
  expect(r.anzahl).toBe(1);
});

test('dieselbe Notiz zweimal ergibt EINEN Eintrag', async ({ page }) => {
  await aufbauen(page);
  const erst = await einreichen(page);
  expect(erst.anzahl).toBe(1);
  const zweit = await einreichen(page);
  expect(zweit.ok).toBe(true);
  expect(zweit.anzahl).toBe(1);
});
