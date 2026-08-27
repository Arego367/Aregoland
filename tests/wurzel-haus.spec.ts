import { test, expect, type Page } from '@playwright/test';

/**
 * Welches Haus auf der Wurzel steht — `aregoland.eu`, `.de`, `.com`
 * (Deckblatt 1420, Card 6.106).
 *
 * Warum es diesen Test gibt: die Wurzel trägt das Impressum und die
 * Datenschutz-Angaben, und sie zeigt sie über ein Haus, das verschwinden kann.
 * Eine Haus-Adresse darf ruhen (1421l), ein Haus kann aus dem Verzeichnis
 * fallen — dann antwortet `/public-space/<kürzel>` ohne Haus, und `PublicSpace`
 * schriebe „Diese Seite existiert nicht" auf DREI Wurzel-Domains. Genau davor
 * steht die zweite Frage in `rootSpaceSlug()`, und ohne Prüflauf verschwindet
 * sie beim nächsten Aufräumen als scheinbar doppelte Abfrage.
 *
 * Am Server sieht man von alldem nichts: `/public-root` gibt in jedem Fall
 * dieselbe Zeile aus der nginx-Konfiguration zurück. Was daraus wird,
 * entscheidet allein die Seite — darum wird hier sie gemessen.
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

const KUERZEL = 'tischlerei-vogt';
const HAUS_ADRESSE = `/public-space/${KUERZEL}`;

/** Ein Haus, dessen Seite trägt. */
const LEBENDIG = {
  status: 200,
  body: { slug: KUERZEL, space: { id: 'space-1', name: 'Tischlerei Vogt' } },
};

async function frage(
  page: Page,
  antworten: Record<string, unknown>,
): Promise<{ ergebnis: string | null; angefragt: string[] }> {
  await page.goto('/');
  return page.evaluate(async (a) => {
    const m = await import('/tests/wurzel-haus.mount.ts');
    const ergebnis = await m.frage(a as Record<string, never>);
    return { ergebnis, angefragt: [...m.angefragt] };
  }, antworten);
}

test.describe('Das Haus auf der Wurzel', () => {
  test('ohne Eintrag bleibt die Wurzel die App', async ({ page }) => {
    const { ergebnis, angefragt } = await frage(page, {
      '/public-root': { status: 200, body: { slug: '' } },
    });
    expect(ergebnis).toBeNull();
    // Kein zweiter Griff: ohne Eintrag gibt es nichts nachzuschlagen.
    expect(angefragt).toEqual(['/public-root']);
  });

  test('ein eingetragenes, lebendiges Haus wird gezeigt', async ({ page }) => {
    const { ergebnis, angefragt } = await frage(page, {
      '/public-root': { status: 200, body: { slug: KUERZEL } },
      [HAUS_ADRESSE]: LEBENDIG,
    });
    expect(ergebnis).toBe(KUERZEL);
    // Genau die Adresse, die `PublicSpace` gleich darauf selbst holt — so
    // kommt sie dort aus dem Zwischenspeicher statt ein zweites Mal übers Netz.
    expect(angefragt).toEqual(['/public-root', HAUS_ADRESSE]);
  });

  test('eine ruhende Seite schickt die Wurzel zurück in die App', async ({ page }) => {
    const { ergebnis } = await frage(page, {
      '/public-root': { status: 200, body: { slug: KUERZEL } },
      // Was der Server bei einer ruhenden Adresse wirklich schickt (1421l):
      // 200, aber ohne Haus.
      [HAUS_ADRESSE]: { status: 200, body: { slug: KUERZEL, dormant: true } },
    });
    expect(ergebnis).toBeNull();
  });

  test('ein verschwundenes Haus schickt die Wurzel zurück in die App', async ({ page }) => {
    const { ergebnis } = await frage(page, {
      '/public-root': { status: 200, body: { slug: KUERZEL } },
      [HAUS_ADRESSE]: { status: 404, body: { error: 'not_found' } },
    });
    expect(ergebnis).toBeNull();
  });

  test('ein kaputter Eintrag wandert nicht in eine zweite Anfrage', async ({ page }) => {
    const { ergebnis, angefragt } = await frage(page, {
      // Ein Tippfehler in der nginx-Zeile. Er soll hier enden und nicht als
      // Pfad in die nächste Anfrage gehen.
      '/public-root': { status: 200, body: { slug: '../admin/space-url-activate' } },
      [HAUS_ADRESSE]: LEBENDIG,
    });
    expect(ergebnis).toBeNull();
    expect(angefragt).toEqual(['/public-root']);
  });

  test('ein Netzfehler schickt die Wurzel zurück in die App', async ({ page }) => {
    const { ergebnis } = await frage(page, { '/public-root': 'netzfehler' });
    expect(ergebnis).toBeNull();
  });
});
