import { test, expect, type Page } from '@playwright/test';

/**
 * Ein Haus bringt seine eigene Adresse mit — der WEG des Menschen dorthin
 * (Deckblatt 1545aq, Card 6.111).
 *
 * **Warum es diesen Lauf gibt.** Der Server konnte den ganzen Vorgang seit
 * 1545j und war grün geprüft (`antrag-kennung.smoke.mjs`, Punkt 14: eintragen,
 * Beleg, Nachweis, fremdes Haus, Aufräumen). Trotzdem konnte kein Gründer eine
 * Adresse mitbringen: `domain-claim` stand im ganzen Baum in genau zwei
 * Dateien — der Implementierung und ihrem eigenen Prüflauf. Der Server konnte
 * alles, der Mensch kam nicht hin (**P5**).
 *
 * **Dieselbe Form ist in diesem Deckblatt zweimal aufgetreten** (1545q für die
 * automatische Adresse, 1545aq für die eigene). Sie wird von keinem
 * Server-Prüflauf rot: dessen Grünfärbung sagt über den Weg dorthin nichts. Und
 * sie wird auch von einem Lauf nicht rot, der bloss die Bibliotheksfunktion
 * ruft — der wäre ebenfalls grün, wenn die Sektion sie nirgends anböte.
 *
 * Darum wird hier die ECHTE Sektion gemountet und bedient wie von einem
 * Menschen: tippen, drücken, nachsehen was hinausging. Gesucht wird dabei über
 * Verhalten (`inputmode`, Wirkung eines Drucks), nicht über Beschriftungen —
 * ein Eintrag, der beim Umformulieren rot wird, wird weggeklickt statt gelesen.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners; `fetch`
 * ist vorgetäuscht, kein Server, kein WebRTC, deterministisch.
 */

type WegBefund = {
  feldDa: boolean; aufgerufen: boolean; adresseTraegtHaus: boolean; domainImRumpf: boolean;
  hatUnterschrift: boolean; zeitstempelIstZahl: boolean; zeitstempelFrisch: boolean;
  publicKeyMitgeschickt: boolean; rueckfrageKam: boolean;
  traegtUeberKanonisch: boolean; traegtUeberFremdem: boolean;
  traegtUeberAndererAdresse: boolean; traegtUeberAndererHandlung: boolean;
};

async function weg(page: Page, fn: 'eintragen' | 'nachweisen' | 'abnehmen'): Promise<WegBefund> {
  await page.goto('/');
  return page.evaluate(async (name) => {
    const m = await import('/tests/haus-eigene-adresse.mount.ts');
    try {
      return await (m as unknown as Record<string, () => Promise<WegBefund>>)[name]();
    } finally {
      await (m as unknown as { aufraeumen: () => Promise<void> }).aufraeumen();
    }
  }, fn) as Promise<WegBefund>;
}

const WEGE = [
  { name: 'Eintragen', fn: 'eintragen', rueckfrage: false },
  { name: 'Nachweisen', fn: 'nachweisen', rueckfrage: false },
  // Abnehmen ist die einzige Handlung hier, die etwas WEGNIMMT — davor wird
  // gefragt. Das ist eine eigene Zusage und steht darum als eigene Zeile.
  { name: 'Abnehmen', fn: 'abnehmen', rueckfrage: true },
] as const;

for (const w of WEGE) {
  test.describe(`Eigene Adresse — ${w.name}`, () => {
    test('die Sektion ruft den Weg wirklich auf — das ist der Kern, der gefehlt hat', async ({ page }) => {
      const b = await weg(page, w.fn);
      // Ohne Feld gibt es keinen Weg hinein — die Absage soll das sagen und
      // nicht als „Aufruf fehlt" erscheinen.
      expect(b.feldDa).toBe(true);
      expect(b.aufgerufen).toBe(true);
      // Und an DEM Haus: steht die Kennung nur im Rumpf, trifft der Aufruf am
      // Ende ein anderes.
      expect(b.adresseTraegtHaus).toBe(true);
      // Die Adresse liest der Server aus dem Rumpf — genau die getippte muss
      // dort ankommen, klein geschrieben und ohne Rand.
      expect(b.domainImRumpf).toBe(true);
      // Vor dem Wegnehmen wird gefragt, vor den beiden anderen nicht: eine
      // Rückfrage vor jedem Handgriff ist so wenig eine Antwort wie gar keine.
      expect(b.rueckfrageKam).toBe(w.rueckfrage);
    });

    test('schickt Unterschrift, Zeitstempel und Schluessel mit', async ({ page }) => {
      const b = await weg(page, w.fn);
      expect(b.hatUnterschrift).toBe(true);
      // Der Server weist `typeof !== 'number'` mit 401 ab und lässt höchstens
      // 5 Minuten Abstand zu.
      expect(b.zeitstempelIstZahl).toBe(true);
      expect(b.zeitstempelFrisch).toBe(true);
      // Ohne offene WS-Verbindung prüft der Server gegen diesen Schlüssel.
      expect(b.publicKeyMitgeschickt).toBe(true);
    });

    test('unterschreibt genau den String, den der Server nachrechnet', async ({ page }) => {
      const b = await weg(page, w.fn);
      // `space-domain|<handlung>|<haus>|<adresse>|<geraet>|<zeit>`
      expect(b.traegtUeberKanonisch).toBe(true);
      // Gegenprobe: über einem anderen String darf sie NICHT tragen, sonst
      // misst die Zeile darüber gar nichts.
      expect(b.traegtUeberFremdem).toBe(false);
      // Die beiden Gegenproben, die WIRKLICH etwas schützen: die Unterschrift
      // deckt die Adresse UND die Handlung mit. Deckte sie die Adresse nicht,
      // schöbe ein Zwischenglied einer gültigen Anfrage eine andere unter;
      // deckte sie die Handlung nicht, würde aus einem Eintragen ein Entfernen.
      expect(b.traegtUeberAndererAdresse).toBe(false);
      expect(b.traegtUeberAndererHandlung).toBe(false);
    });
  });
}

/**
 * Der Zustand zwischen nachgewiesen und ausgeliefert.
 *
 * Er ist gewollt und dauert bis zu einer Viertelstunde — der Abgleich auf dem
 * Wirt holt erst das Zertifikat. Fehlt er, hält der Gründer eine funktionierende
 * Sache für kaputt und trägt sie ein zweites Mal ein; und eine Adresse als „im
 * Netz" zu zeigen, unter der nichts steht, wäre das Ja, das nicht wahr ist
 * (**P16**).
 */
test.describe('Eigene Adresse — nachgewiesen ist noch nicht im Netz', () => {
  test('derselbe Eintrag liest sich anders, sobald er wirklich steht', async ({ page }) => {
    await page.goto('/');
    const b = await page.evaluate(async () => {
      const m = await import('/tests/haus-eigene-adresse.mount.ts');
      try { return await m.zustaende(); } finally { await m.aufraeumen(); }
    });

    // Erst überhaupt etwas zu lesen — ein leerer Satz verglichen mit einem
    // leeren Satz wäre unten still grün.
    expect(b.wartendVorher.length).toBeGreaterThan(0);
    expect(b.stehendSatz.length).toBeGreaterThan(0);

    // Die Beziehung, um die es geht: DIESELBE Adresse, einmal ohne und einmal
    // mit Zeile in der Adress-Liste des Hauses. Der Satz muss sich ändern …
    expect(b.wartendVorher).not.toBe(b.stehendSatz);
    expect(b.wartendNachher).not.toBe(b.wartendVorher);
    // … und danach genau der einer Adresse sein, die wirklich steht. Ohne
    // diese Zeile bliebe die Prüfung grün, wenn jemand die beiden Zustände
    // vertauscht: ungleich wären sie dann immer noch.
    expect(b.wartendNachher).toBe(b.stehendSatz);
  });

  test('die wartende Adresse haengt an der Ruhe, die stehende nicht', async ({ page }) => {
    await page.goto('/');
    const b = await page.evaluate(async () => {
      const m = await import('/tests/haus-eigene-adresse.mount.ts');
      try { return await m.zustaende(); } finally { await m.aufraeumen(); }
    });
    // Ruht der Auftritt, kommt eine nachgewiesene Adresse gar nicht ins Netz —
    // das muss dort stehen, sonst wartet der Gründer auf etwas, das nie kommt
    // (**P14**).
    expect(b.wartendBeiRuhe).not.toBe(b.wartendVorher);
    // Eine Adresse, die schon steht, sagt dazu nichts anderes.
    expect(b.stehendBeiRuhe).toBe(b.stehendSatz);
    // ZUSAMMEN sind diese beiden Zeilen der Anker gegen ein Vertauschen der
    // Zustände: reine Ungleichheits-Prüfungen sind gegen ein Umbenennen der
    // Zustände blind — sie gelten nach dem Tausch genauso. „Welcher der beiden
    // hängt an der Ruhe" gilt danach NICHT mehr.
    expect(b.wartendBeiRuhe).not.toBe(b.stehendBeiRuhe);
  });

  test('der Eintrag zum Abschreiben steht dort, wo er gebraucht wird', async ({ page }) => {
    await page.goto('/');
    const b = await page.evaluate(async () => {
      const m = await import('/tests/haus-eigene-adresse.mount.ts');
      try { return await m.zustaende(); } finally { await m.aufraeumen(); }
    });
    // Der eine Handgriff, der beim Anbieter des Gründers passiert (1545i). Er
    // muss abschreibbar dastehen, solange der Nachweis aussteht …
    expect(b.belegBeiNeu).toBe(true);
    // … und danach nicht mehr: ein Beleg an einer Adresse, die längst steht,
    // sieht aus wie eine offene Aufgabe.
    expect(b.belegBeiSteht).toBe(false);
  });

  test('die feste AL-H-ID-Adresse bleibt daneben stehen', async ({ page }) => {
    await page.goto('/');
    const b = await page.evaluate(async () => {
      const m = await import('/tests/haus-eigene-adresse.mount.ts');
      try { return await m.zustaende(); } finally { await m.aufraeumen(); }
    });
    // Aras, 1545h: „das mit AL-ID ist muss und zwar immer." Eine eigene Adresse
    // kommt DAZU, sie ersetzt nichts.
    expect(b.alHDaneben).toBe(true);
  });
});
