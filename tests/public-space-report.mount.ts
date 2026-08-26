/**
 * Test-Helfer zu `public-space-report.spec.ts` (Deckblatt 1421, Card 6.103).
 *
 * Gemountet wird die echte öffentliche Haus-Seite mit einer vorgetäuschten
 * Server-Antwort — der Melde-Weg in ihrer Fußzeile ist das, was gemessen wird.
 * Er muss auf JEDER Seite stehen, auch auf der fast leeren, ohne Konto gehen
 * und niemanden nach dem Alter fragen (DSA Art. 16, **R12**).
 *
 * `fetch` wird ersetzt statt einen Server zu starten: die Zusicherungen hängen
 * am DOM, nicht an der Leitung. Die Leitung selbst prüft
 * `signaling-server/public-space-report.smoke.mjs`.
 *
 * Liegt bewusst unter tests/ (nicht src/) — der Vite-Dev-Server liefert und
 * übersetzt es, so lösen die nackten Import-Namen (react, @/…) auf wie im
 * echten App-Code. Vorbild: `collapsible-header.mount.ts`.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import PublicSpace from '@/app/components/PublicSpace';

export const HOST_ID = 'public-space-report-test-host';

/** Was der Melde-Weg wirklich abgeschickt hat — für die Prüfung im Spec. */
export const gesendet: Array<{ url: string; body: unknown }> = [];

/** Wie der vorgetäuschte Server auf die Meldung antwortet. */
let antwort: 'ok' | 'fehler' = 'ok';

/** Eine Seite, auf der FAST NICHTS eingeschaltet ist — der Normalfall am ersten Tag. */
const FAST_LEER = {
  slug: 'tischlerei-vogt',
  space: {
    id: 'space-1', name: 'Tischlerei Vogt', description: '', language: 'de',
    tags: [], member_count: 4, created_at: '2026-05-12T10:00:00.000Z',
  },
  impressum: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14', contact: 'kontakt@example.org' },
  granted_at: '2026-05-12T10:00:00.000Z',
  events: [],
  downloads: [],
  site: { blocks: {} },
  show_member_count: false,
  news: { available: false, items: [] },
  channels: { available: false, items: [] },
};

export function setzeAntwort(a: 'ok' | 'fehler'): void {
  antwort = a;
}

export async function mount(): Promise<void> {
  gesendet.length = 0;
  antwort = 'ok';

  const echtesFetch = window.fetch.bind(window);
  window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof eingabe === 'string' ? eingabe : String((eingabe as Request).url ?? eingabe);
    if (url.includes('/report')) {
      gesendet.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (antwort === 'fehler') {
        return new Response(JSON.stringify({ error: 'report_failed' }), { status: 502 });
      }
      return new Response(JSON.stringify({ ok: true, reference: 'M-42' }), { status: 200 });
    }
    if (url.includes('/public-space/')) {
      return new Response(JSON.stringify(FAST_LEER), { status: 200 });
    }
    return echtesFetch(eingabe as RequestInfo, init);
  }) as typeof window.fetch;

  // Die App-Wurzel muss weg, bevor die Seite gemountet wird: sie bringt einen
  // bildschirmfüllenden Rumpf mit, und der schiebt
  // die Fußzeile aus dem sichtbaren Bereich — Playwright meldet dann „element
  // is outside of the viewport", obwohl der Knopf da ist. Gemessen werden soll
  // die öffentliche Seite allein; im Ernstfall ist sie ohnehin ein eigenes
  // Bündel ohne App-Code (Deckblatt 1163). Versteckt statt entfernt: die App
  // sucht ihr Wurzel-Element beim Nachladen wieder, und ohne es wirft React
  // „Target container is not a DOM element" in die Konsole.
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';

  // Und die Scroll-Sperre der App-Hülle lösen: sie setzt `body { overflow:
  // hidden }` für ihr eigenes Scroll-Modell. Gemessen: der Melde-Weg endet bei
  // 1486 px, das Fenster ist 720 px hoch — ohne diese Zeile kommt Playwright
  // nicht an die unteren Felder und meldet „element is outside of the
  // viewport", obwohl sie da sind. Im Ernstfall gibt es das Problem nicht: die
  // öffentliche Seite ist ein eigenes Bündel und bringt diese Stile nicht mit.
  document.body.style.overflow = 'auto';

  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
  }
  createRoot(host).render(React.createElement(PublicSpace, { slug: 'tischlerei-vogt' }));
  await new Promise((r) => setTimeout(r, 250));
}
