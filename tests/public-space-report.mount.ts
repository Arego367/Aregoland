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

/**
 * Eine Seite, auf der FAST NICHTS eingeschaltet ist — der Normalfall am ersten
 * Tag. Kein Baustein, keine Mitglieder-Zahl; genau der Zustand, in dem eine
 * Seite leicht nach Baustelle aussieht und in dem ein Melde-Weg leicht
 * verlorengeht.
 */
const FAST_LEER = {
  slug: 'tischlerei-vogt',
  space: {
    id: 'space-1', name: 'Tischlerei Vogt', description: '', language: 'de',
    tags: [], created_at: '2026-05-12T10:00:00.000Z', al_h_id: 'AL-H-4192',
  },
  impressum: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14', contact: 'kontakt@example.org' },
  granted_at: '2026-05-12T10:00:00.000Z',
  events: [],
  downloads: [],
  site: { blocks: {} },
  show_member_count: false,
};

const LANGER_TEXT = Array.from({ length: 14 }, (_, i) =>
  `Absatz ${i + 1}. Verantwortlich für die Verarbeitung personenbezogener Daten auf dieser `
  + 'Seite ist die Tischlerei Vogt. Wir setzen keine Cookies und binden keine Dienste Dritter ein.',
).join('\n\n');

/** Dieselbe Seite mit allem an — für die Bausteine, die Reihenfolge und das Siegel. */
const VOLL = {
  ...FAST_LEER,
  space: { ...FAST_LEER.space, member_count: 4 },
  // 1435: Die Umsatzsteuer-Angabe eines kleinen Hauses ist eine VERNEINUNG, kein
  // Nummernblock — genau das musste die Überschrift auf der Seite tragen.
  impressum: {
    ...FAST_LEER.impressum,
    vertretung: 'Anna Vogt',
    register: 'Amtsgericht Kassel, HRB 12345',
    ustid: 'Kleinunternehmer nach § 19 UStG — keine Umsatzsteuer-Identifikationsnummer',
  },
  show_member_count: true,
  events: [{
    post_id: 'e1', title: 'Tag der offenen Werkstatt', event_date: '2026-09-14',
    event_time: '10:00', event_location: 'Am Mühlgraben 14', event_end_time: '16:00',
    description: 'Hobeln, sägen, fragen.', rrule: null, updated_at: '2026-08-01T10:00:00.000Z',
  }],
  downloads: [{
    entry_id: 'd1', title: 'Preisliste 2026', description: 'Stundensätze', version: null,
    file_name: 'preisliste-2026.pdf', size_bytes: 188_600,
    content_hash: '9f2c4b18ae0d7315c6ab84e2f0d91c73be5a2f88d417609ecb3a5d21f8470b6e',
    public_url: 'https://example.org/p.pdf',
    // Im Siegel steht die GERÄTE-Kennung des Gründers — sie darf auf der Seite
    // nicht auftauchen; dort gehört die AL-H-ID des Hauses hin.
    seal_json: JSON.stringify({ founder_id: 'GERAETE-KENNUNG-DES-GRUENDERS' }),
    updated_at: '2026-08-01T10:00:00.000Z',
  }],
  site: {
    blocks: {
      kopf: {},
      willkommen: { heading: 'Holz, das bleibt', text: 'Seit 1998 bauen wir Möbel nach Maß.' },
      angebot: { items: [{ title: 'Möbel nach Maß', text: 'Geplant für Ihren Raum.' }] },
      kontakt: { address: 'Am Mühlgraben 14', phone: '05624 / 91 44 08', email: 'kontakt@example.org', hours: 'Mo–Do 7:30–17:00' },
      news: { items: [{ title: 'Betriebsurlaub', text: 'Die Werkstatt bleibt zu.', date: '2026-08-18' }] },
      termine: {},
      dateien: {},
      'recht:datenschutz': { text: LANGER_TEXT },
      impressum: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14', contact: 'kontakt@example.org' },
    },
  },
};

/** Welcher Zustand gemountet wird. */
let zustand: 'leer' | 'voll' = 'leer';

export function setzeAntwort(a: 'ok' | 'fehler'): void {
  antwort = a;
}

export function setzeZustand(z: 'leer' | 'voll'): void {
  zustand = z;
}

export async function mount(
  z: 'leer' | 'voll' = 'leer',
  /**
   * Wie die Seite steht: unter ihrem Kürzel (`kuerzel`, der Normalfall) oder
   * auf einer Wurzel-Domain (`wurzel`, `aregoland.de` ohne Pfad). Im
   * Wurzel-Fall lässt der Kopf die Kürzel-Zeile weg (1420am).
   */
  wo: 'kuerzel' | 'wurzel' = 'kuerzel',
): Promise<void> {
  gesendet.length = 0;
  antwort = 'ok';
  zustand = z;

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
      return new Response(JSON.stringify(zustand === 'voll' ? VOLL : FAST_LEER), { status: 200 });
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
  createRoot(host).render(React.createElement(PublicSpace, {
    slug: 'tischlerei-vogt', vonWurzel: wo === 'wurzel',
  }));
  await new Promise((r) => setTimeout(r, 250));
}
