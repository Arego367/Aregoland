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

/**
 * Die ganze Weg-Entscheidung (1420am) — welches Haus, und steht es auf der
 * Wurzel? Der Einstieg reicht sie als Ganzes an `PublicSpace` weiter.
 *
 * Warum das hier steht: die Seiten-Spec mountet `PublicSpace` mit der Flagge
 * DIREKT und misst darum nie, ob der Einstieg sie überhaupt setzt. Genau diese
 * Mutation lief grün durch, bevor die Entscheidung hierher gezogen wurde.
 */
test.describe('Was die Seite zeigen soll', () => {
  async function ziel(page: Page, pfad: string, antworten: Record<string, unknown>) {
    await page.goto('/');
    return page.evaluate(async ([pf, a]) => {
      const m = await import('/tests/wurzel-haus.mount.ts');
      return m.frageZiel(pf as string, a as Record<string, never>);
    }, [pfad, antworten]) as Promise<{ slug: string; vonWurzel: boolean } | null>;
  }

  test('ein Kürzel im Pfad ist NICHT die Wurzel', async ({ page }) => {
    const z = await ziel(page, 'tischlerei-vogt', {});
    expect(z).toEqual({ slug: 'tischlerei-vogt', vonWurzel: false });
  });

  test('der leere Pfad ist die Wurzel — und sagt das auch', async ({ page }) => {
    const z = await ziel(page, '', {
      '/public-root': { status: 200, body: { slug: KUERZEL } },
      [HAUS_ADRESSE]: LEBENDIG,
    });
    // `vonWurzel` ist das Feld, an dem die Kürzel-Zeile im Kopf hängt.
    expect(z).toEqual({ slug: KUERZEL, vonWurzel: true });
  });

  test('nichts zu zeigen bleibt null', async ({ page }) => {
    const z = await ziel(page, '', { '/public-root': { status: 200, body: { slug: '' } } });
    expect(z).toBeNull();
  });
});

/**
 * Die Adresse, wie ein Mensch sie abschreibt (Deckblatt 1545).
 *
 * Jedes Haus bekommt seine AL-H-ID als Adresse, und die steht überall in der App
 * GROSS — `aregoland.eu/AL-H-1001D`. `SLUG_FORMAT` kennt nur Kleinbuchstaben,
 * also fiel genau diese Schreibweise durch und `seitenZiel()` gab `null`.
 *
 * Der Fehler ist dabei still und sieht aus wie ein anderer: `null` heißt
 * „nichts zu zeigen", die Seite geht in die App, und am HTTP-Kopf steht 200.
 * Wer nur das Ergebnis misst, sieht eine funktionierende Weiterleitung.
 * Darum steht hier NEBEN dem Ergebnis die zweite Messung: es darf gar nicht
 * erst nach der Wurzel gefragt werden — ein Kürzel im Pfad ist die Antwort.
 */
test.describe('Grossgeschriebene Adressen', () => {
  async function zielMitAnfragen(page: Page, pfad: string) {
    await page.goto('/');
    return page.evaluate(async (pf) => {
      const m = await import('/tests/wurzel-haus.mount.ts');
      const ziel = await m.frageZiel(pf as string, {});
      return { ziel, angefragt: [...m.angefragt] };
    }, pfad) as Promise<{
      ziel: { slug: string; vonWurzel: boolean } | null;
      angefragt: string[];
    }>;
  }

  test('die AL-H-ID gross geschrieben oeffnet dasselbe Haus', async ({ page }) => {
    const { ziel, angefragt } = await zielMitAnfragen(page, 'AL-H-1001D');
    expect(ziel).toEqual({ slug: 'al-h-1001d', vonWurzel: false });
    // Der Kern: NICHT in die Wurzel-Abfrage durchgefallen. Vor 1545 stand hier
    // `null` und daneben ein `/public-root` in dieser Liste.
    expect(angefragt).toEqual([]);
  });

  test('gemischte Schreibweise wird gefaltet, nicht abgewiesen', async ({ page }) => {
    const { ziel } = await zielMitAnfragen(page, 'Tischlerei-Vogt');
    expect(ziel).toEqual({ slug: 'tischlerei-vogt', vonWurzel: false });
  });

  test('kleingeschrieben bleibt unveraendert', async ({ page }) => {
    const { ziel } = await zielMitAnfragen(page, 'al-h-1001d');
    expect(ziel).toEqual({ slug: 'al-h-1001d', vonWurzel: false });
  });

  test('Falten macht nichts gueltig, was es nicht ist', async ({ page }) => {
    // Zwei Zeichen bleiben zwei Zeichen — `al` ist unter der Mindestlaenge und
    // darf nie ein Kuerzel werden (sonst kollidierte es mit `aregoland.de/al`).
    const { ziel } = await zielMitAnfragen(page, 'AL');
    expect(ziel).toBeNull();
  });
});
