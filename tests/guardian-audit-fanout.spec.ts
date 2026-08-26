import { test, expect, type Page } from '@playwright/test';

/**
 * Die Verlaufs-Notiz geht an ALLE Geräte des Kindes (Deckblatt 1375o).
 *
 * Der Fehler, den dieser Lauf festnagelt (gemessen vom Tester): Die Notiz ging
 * an genau EINE Kennung — die, mit der die Verwalter-Handlung aufgerufen wurde.
 * Keiner der drei Aufrufer gab die Geräte-Liste mit.
 *
 * Warum das meistens gutgeht und einmal nicht: Lebt das angesprochene Gerät,
 * schreibt es den Eintrag, und der Topf-Abgleich trägt ihn zu den Geschwistern.
 * Kommt es NIE WIEDER, holt niemand die Notiz nach — die Outbox filtert hart auf
 * die Ziel-Kennung (`flushGuardianDeliveries`), und ein Kind fragt mit seiner
 * EIGENEN Kennung nach. Ein Ersatzgerät hat eine andere und bekommt nichts.
 *
 * Und genau das ist der Regelfall des Anker-Abrufs: „Gerät meines Kindes
 * ersetzen" ruft ihn mit der Kennung des VERLORENEN Handys. Der Auftrag 1375h
 * nennt diesen Eintrag selbst den wichtigsten — „der Anker sperrt Konto und
 * Nest-Tresor auf; dass jemand ihn gelesen hat, ist das Wichtigste, was ein Kind
 * erfahren kann."
 *
 * Ein Blick auf den Code hätte das nicht gezeigt: Der Aufruf sah an allen drei
 * Stellen richtig aus, es fehlte nur ein Argument mit Vorgabewert. Darum wird
 * hier GEZÄHLT, an wie viele Geräte die Notiz wirklich geht.
 *
 * Gemessen wird:
 *   1. Zwei Geräte, ein Kind-Mensch → die Notiz liegt für BEIDE in der Outbox,
 *      egal mit welcher der beiden Kennungen die Handlung lief.
 *   2. Ein Kind mit nur einem Gerät → genau ein Ziel (kein Streuen ins Blaue).
 *   3. Eine unbekannte Kennung → der Rückfall trägt: ein Ziel statt keinem.
 *      Lieber eine Notiz an eine Kennung, die vielleicht stimmt, als gar keine.
 *   4. Wer ausdrücklich EIN Ziel angibt, bekommt eines — die Auflösung ist ein
 *      Vorgabewert, keine Bevormundung.
 *
 * Gegenprobe (dass der Lauf nicht bloß mitläuft): in `noteGuardianAction` das
 * `?? kindGeraete(childAccountId)` zurück auf `?? [childAccountId]` setzen →
 * Fall 1 wird rot (ein Ziel statt zwei), 2–4 bleiben grün.
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

async function aufbauen(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-fanout.mount.ts');
    m.aufbauen();
  });
}

async function schicken(page: Page, welches: 'a' | 'b' | 'solo' | 'unbekannt') {
  return page.evaluate(async (w) => {
    const m = await import('/tests/guardian-audit-fanout.mount.ts');
    const id = w === 'a' ? m.KIND_A : w === 'b' ? m.KIND_B : w === 'solo' ? m.KIND_SOLO : 'kennt-keiner-0001';
    return m.notizSchicken(id);
  }, welches);
}

test('zwei Geraete, ein Kind: die Notiz geht an BEIDE', async ({ page }) => {
  await aufbauen(page);
  const kennungen = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-fanout.mount.ts');
    return { a: m.KIND_A, b: m.KIND_B };
  });

  // Aufgerufen mit Gerät A — so laeuft der Anker-Abruf beim Geraete-Ersatz.
  const vonA = await schicken(page, 'a');
  expect(vonA.ziele).toEqual([kennungen.a, kennungen.b].sort());

  // Und andersherum: die Auflösung haengt nicht daran, welches Geraet zufaellig
  // in der Hand des Aufrufers lag.
  const vonB = await schicken(page, 'b');
  expect(vonB.ziele).toEqual([kennungen.a, kennungen.b].sort());
});

test('ein Kind mit einem Geraet bekommt genau ein Ziel', async ({ page }) => {
  await aufbauen(page);
  const solo = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-fanout.mount.ts');
    return m.KIND_SOLO;
  });
  const r = await schicken(page, 'solo');
  expect(r.ziele).toEqual([solo]);
});

test('unbekannte Kennung: der Rueckfall traegt, statt nichts zu schicken', async ({ page }) => {
  await aufbauen(page);
  const r = await schicken(page, 'unbekannt');
  expect(r.ziele).toEqual(['kennt-keiner-0001']);
});

test('ausdrueckliche Ziel-Liste sticht die Aufloesung', async ({ page }) => {
  await aufbauen(page);
  const r = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-fanout.mount.ts');
    return m.notizSchickenMitZiel(m.KIND_A, [m.KIND_B]);
  });
  const b = await page.evaluate(async () => {
    const m = await import('/tests/guardian-audit-fanout.mount.ts');
    return m.KIND_B;
  });
  expect(r.ziele).toEqual([b]);
});
