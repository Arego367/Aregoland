/**
 * Test-Helfer zu `wurzel-haus.spec.ts` (Deckblatt 1420, Card 6.106).
 *
 * Gemessen wird die Entscheidung, die `src/public-root.ts` für die Wurzel-
 * Domains trifft: zeigt `aregoland.de` das eingetragene Haus — oder geht es
 * weiter in die App? Beides sieht am Server gleich aus; die Antwort auf
 * `/public-root` ist in allen Fällen dieselbe Zeile aus der nginx-Konfiguration.
 *
 * `fetch` wird ersetzt statt einen Server zu starten: gemessen wird, was die
 * Seite AUS den Antworten macht, nicht die Leitung. Vorbild:
 * `public-space-report.mount.ts`.
 */
import { rootSpaceSlug, seitenZiel } from '@/public-root';

/** Was der vorgetäuschte Server auf eine Adresse antwortet. */
export type Antwort = { status: number; body?: unknown } | 'netzfehler';

/** Welche Adressen wirklich abgefragt wurden — in der Reihenfolge. */
export const angefragt: string[] = [];

/**
 * Fragt `rootSpaceSlug()` mit vorgegebenen Server-Antworten.
 * Nicht aufgeführte Adressen antworten mit 404.
 */
export async function frage(antworten: Record<string, Antwort>): Promise<string | null> {
  angefragt.length = 0;
  const echterFetch = window.fetch;
  window.fetch = (async (eingabe: RequestInfo | URL) => {
    const adresse =
      typeof eingabe === 'string'
        ? eingabe
        : eingabe instanceof URL
          ? eingabe.toString()
          : eingabe.url;
    angefragt.push(adresse);
    const antwort = antworten[adresse];
    if (!antwort) return new Response('', { status: 404 });
    if (antwort === 'netzfehler') throw new TypeError('Failed to fetch');
    return new Response(antwort.body === undefined ? '' : JSON.stringify(antwort.body), {
      status: antwort.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof window.fetch;
  try {
    return await rootSpaceSlug();
  } finally {
    window.fetch = echterFetch;
  }
}

/**
 * Dasselbe für die ganze Weg-Entscheidung: WELCHES Haus und steht es auf der
 * Wurzel? Der Einstieg reicht das Ergebnis nur noch als Ganzes weiter, also
 * hängt hier auch die `vonWurzel`-Flagge dran.
 */
export async function frageZiel(
  pfad: string, antworten: Record<string, Antwort>,
): Promise<{ slug: string; vonWurzel: boolean } | null> {
  angefragt.length = 0;
  const echterFetch = window.fetch;
  window.fetch = (async (eingabe: RequestInfo | URL) => {
    const adresse =
      typeof eingabe === 'string' ? eingabe
        : eingabe instanceof URL ? eingabe.toString() : eingabe.url;
    angefragt.push(adresse);
    const antwort = antworten[adresse];
    if (!antwort) return new Response('', { status: 404 });
    if (antwort === 'netzfehler') throw new TypeError('Failed to fetch');
    return new Response(antwort.body === undefined ? '' : JSON.stringify(antwort.body), {
      status: antwort.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof window.fetch;
  try {
    return await seitenZiel(pfad);
  } finally {
    window.fetch = echterFetch;
  }
}
