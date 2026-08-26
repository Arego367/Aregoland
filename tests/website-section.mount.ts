/**
 * Test-Helfer zu `website-section.spec.ts` (Deckblatt 1421k, Card 6.102).
 *
 * Gemountet wird die Webseite-Sektion aus den Haus-Einstellungen — die Stelle,
 * an der der Gründer entscheidet, was von seinem Haus im offenen Internet
 * steht. Gemessen werden die drei Sätze, die sie trägt: nichts ist von allein
 * an (**P16**), der erste Druck fragt (**S6**), und beim Ausschalten steht die
 * Wahrheit da.
 *
 * `fetch` wird ersetzt statt einen Server zu starten: die Zusicherungen hängen
 * am DOM. Die Leitung selbst prüft `signaling-server/space-site-blocks.smoke.mjs`.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import WebsiteSection from '@/app/components/spaces/WebsiteSection';
import type { SiteBlockPayload } from '@/app/lib/space-site-publish';

export const HOST_ID = 'website-section-test-host';

/** Was wirklich zum Server gegangen ist — für die Prüfung im Spec. */
export const gesendet: Array<{ url: string; body: unknown }> = [];

type Stand = Record<string, { enabled: boolean; payload: SiteBlockPayload }>;

/** Alles aus — der Zustand einer frisch freigeschalteten Adresse. */
const LEER: Stand = {};

/** Ein paar Bausteine an, mit Inhalt. */
const TEILS: Stand = {
  impressum: { enabled: true, payload: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14' } },
  willkommen: { enabled: true, payload: { heading: 'Holz, das bleibt', text: 'Seit 1998.' } },
  'recht:datenschutz': { enabled: true, payload: { text: 'A'.repeat(11_240) } },
};

export type Zustand = 'leer' | 'teils' | 'ruht' | 'laeuft-aus' | 'abgelaufen';

const TAG = 24 * 60 * 60 * 1000;

/**
 * Die Laufzeit je Zustand — **relativ zu jetzt, nie ein festes Datum**.
 *
 * Vorher stand hier der 24.12.2026. Seit die Sektion in den letzten 30 Tagen
 * warnt (1421u), wäre das eine Zeitbombe gewesen: am 24.11.2026 wäre dieselbe
 * Laufzeit ins Warnfenster gerutscht, die Karte hätte „läuft in … Tagen ab"
 * gezeigt statt „Läuft bis" — und der Test wäre rot geworden, ohne dass jemand
 * eine Zeile Code angefasst hat.
 *
 *   * 120 Tage → weit außerhalb des Fensters (der Normalfall)
 *   *   9 Tage → mitten im Fenster
 *   *  -2 Tage → abgelaufen, aber der stündliche Takt war noch nicht da
 *
 * Gemessen wird damit die AUSGELIEFERTE Grenze (`SITE_WARN_DAYS`), nicht eine
 * fürs Testen verkleinerte.
 */
function laufzeitFuer(zustand: Zustand): string | null {
  // Eine ruhende Seite hat keine laufende Laufzeit mehr — sie hat einen
  // Zurückholen-Knopf.
  if (zustand === 'ruht') return null;
  const tage = zustand === 'laeuft-aus' ? 9 : zustand === 'abgelaufen' ? -2 : 120;
  return new Date(Date.now() + tage * TAG).toISOString();
}

function Huelle({ start, laeuftBis, ruht }: { start: Stand; laeuftBis: string | null; ruht: boolean }) {
  const [stand, setStand] = useState<Stand>(start);
  return React.createElement(WebsiteSection, {
    spaceId: 'space-1',
    slug: 'tischlerei-vogt',
    bausteine: stand,
    laeuftBis,
    ruht,
    onGeaendert: () => setStand({ ...stand }),
  });
}

/**
 * Baut die Sektion auf und gibt die Laufzeit zurück, die sie bekommen hat —
 * damit der Spec das gerenderte Datum gegen den echten Wert prüfen kann, statt
 * eines mitzuraten.
 */
export async function mount(zustand: Zustand = 'leer'): Promise<{ laeuftBis: string | null }> {
  gesendet.length = 0;

  const echtesFetch = window.fetch.bind(window);
  window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof eingabe === 'string' ? eingabe : String((eingabe as Request).url ?? eingabe);
    if (url.includes('/site-renew')) {
      gesendet.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({
        ok: true, slug: 'tischlerei-vogt',
        laeuft_bis: new Date(Date.now() + 365 * TAG).toISOString(),
        aufgeweckt: zustand === 'ruht',
      }), { status: 200 });
    }
    if (url.includes('/site-block')) {
      gesendet.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return echtesFetch(eingabe as RequestInfo, init);
  }) as typeof window.fetch;

  // Wie bei der öffentlichen Seite: App-Wurzel verstecken (nicht entfernen —
  // React sucht sie beim Nachladen wieder) und die Scroll-Sperre der Hülle
  // lösen, damit Playwright an die unteren Zeilen kommt.
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  document.body.style.overflow = 'auto';

  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.padding = '24px';
    host.style.maxWidth = '520px';
    document.body.appendChild(host);
  }
  const laeuftBis = laufzeitFuer(zustand);
  createRoot(host).render(
    React.createElement(Huelle, {
      start: zustand === 'teils' ? TEILS : LEER,
      laeuftBis,
      ruht: zustand === 'ruht',
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
  return { laeuftBis };
}
