import { test, expect, type Page } from '@playwright/test';

/**
 * Die App unterschreibt ihre gründer-signierten Aufrufe wirklich
 * (Deckblatt 1420, Card 6.66; seit 1266 auch der FSK-Status-Abruf).
 *
 * Warum es diesen Lauf gibt: Aras konnte über die App keine öffentliche
 * Haus-Adresse beantragen und bekam „(signature_required)" (1420m). Ursache war
 * ein Versionsversatz — der Server verlangte die Unterschrift seit 1422, seine
 * App hatte den Stand noch nicht. Das heilt sich von selbst.
 *
 * Was sich NICHT von selbst heilt, ist die Lücke daneben: geprüft wurde bisher
 * nur die SERVER-Hälfte (`signaling-server/antrag-kennung.smoke.mjs` baut seine
 * Anfragen selbst). Ob die APP eine Unterschrift mitschickt — und ob sie über
 * genau dem String liegt, den der Server nachrechnet —, sah niemand. Fiele das
 * beim nächsten Umbau heraus, bekäme JEDER Gründer wieder Aras' Meldung, und
 * kein Lauf würde rot. Genau diese Hälfte steht hier.
 *
 * Alle drei stehen zusammen, weil es derselbe Nachweis ist: der Adress-Antrag
 * hat ihn mit 1422 vom Schutz-Antrag aus 1206 übernommen, der FSK-Status-Abruf
 * mit 1266. Ein Riegel, der nur einen der Zwillinge deckt, lädt die Schieflage
 * ein, aus der das hier kam.
 *
 * 1266: Der FSK-Status-Abruf ist der erste GET in der Reihe — dort reisen die
 * vier Teile als Query-Parameter. Bricht seine Unterschrift, sieht der Gründer
 * an seinem eigenen Haus weder den Erlöschen-Hinweis noch die Stufen-Menge, und
 * beides sähe von außen aus wie „der Server war halt nicht erreichbar".
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const SIGNIERTE_AUFRUFE = [
  { name: 'Adress-Antrag', fn: 'adressAntrag', pfad: '/space-url-request' },
  { name: 'Schutz-Antrag', fn: 'schutzAntrag', pfad: '/space-protection-request' },
  { name: 'FSK-Status-Abruf', fn: 'fskStatusAbruf', pfad: '/fsk/status/' },
] as const;

async function befund(page: Page, fn: string) {
  await page.goto('/');
  return page.evaluate(async (name) => {
    const m = await import('/tests/antrag-unterschrift.mount.ts');
    return (m as Record<string, () => Promise<unknown>>)[name]();
  }, fn) as Promise<{
    adresse: string; hatUnterschrift: boolean; zeitstempelIstZahl: boolean;
    zeitstempelFrisch: boolean; traegtUeberKanonisch: boolean;
    traegtUeberFremdem: boolean; publicKeyMitgeschickt: boolean;
  }>;
}

for (const antrag of SIGNIERTE_AUFRUFE) {
  test.describe(`${antrag.name} — die App unterschreibt`, () => {
    test('schickt Unterschrift und Zeitstempel mit', async ({ page }) => {
      const b = await befund(page, antrag.fn);
      expect(b.adresse).toContain(antrag.pfad);
      // Genau das fehlte in Aras' altem Stand — der Server antwortete darauf
      // mit 401 signature_required.
      expect(b.hatUnterschrift).toBe(true);
      // Der Server verlangt im Body eine ZAHL (`typeof timestamp !== 'number'`
      // → 401) und höchstens 5 Minuten Abstand; in der Query muss der Text sich
      // mit `Number()` auflösen (`!Number.isFinite` → 401).
      expect(b.zeitstempelIstZahl).toBe(true);
      expect(b.zeitstempelFrisch).toBe(true);
      // Ohne offene WS-Verbindung prüft der Server gegen diesen Schlüssel.
      expect(b.publicKeyMitgeschickt).toBe(true);
    });

    test('unterschreibt genau den String, den der Server nachrechnet', async ({ page }) => {
      const b = await befund(page, antrag.fn);
      // `<präfix>|<space_id>|<gruender_id>|<timestamp>` — beim Status-Abruf steht
      // die `space_id` im PFAD, gelesen wird sie von dort. Ändert eine Seite das
      // Format, trägt die Unterschrift nicht mehr — der Server antwortet dann
      // mit invalid_signature, und für den Gründer sieht das aus wie „geht
      // einfach nicht".
      expect(b.traegtUeberKanonisch).toBe(true);
      // Gegenprobe: über einem anderen String darf sie NICHT tragen — sonst
      // misst die Prüfung darüber gar nichts.
      expect(b.traegtUeberFremdem).toBe(false);
    });
  });
}
