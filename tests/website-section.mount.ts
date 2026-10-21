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
import type { SiteBlockPayload, HausAdresse } from '@/app/lib/space-site-publish';

export const HOST_ID = 'website-section-test-host';

/** Was wirklich zum Server gegangen ist — für die Prüfung im Spec. */
export const gesendet: Array<{ url: string; body: unknown }> = [];

type Stand = Record<string, { enabled: boolean; payload: SiteBlockPayload }>;

const SPACE_ID = 'space-1';

/** Alles aus — der Zustand einer frisch freigeschalteten Adresse. */
const LEER: Stand = {};

/**
 * Ein paar Bausteine an, mit Inhalt — und einer, der Inhalt trägt und trotzdem
 * AUS ist (1435). Diesen Zustand konnte die Sektion bis dahin gar nicht sehen:
 * `/public-space/<kürzel>` erwähnt einen ausgeschalteten Baustein nicht, also
 * stand in seiner Zeile „Noch nichts eingetragen" und ein Einschalten hätte den
 * Text überschrieben. Seit 1435 liest der Gründer seinen eigenen Stand.
 */
const TEILS: Stand = {
  impressum: { enabled: true, payload: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14' } },
  willkommen: { enabled: true, payload: { heading: 'Holz, das bleibt', text: 'Seit 1998.' } },
  'recht:datenschutz': { enabled: true, payload: { text: 'A'.repeat(11_240) } },
  kontakt: { enabled: false, payload: { address: 'Am Mühlgraben 14', phone: '', email: '', hours: '' } },
};

export type Zustand = 'leer' | 'teils' | 'ruht' | 'laeuft-aus' | 'abgelaufen';

/**
 * Ein echtes Konto auf diesem „Gerät" (1435).
 *
 * Ohne es kommt `publishSiteBlock` gar nicht bis zum Server — es signiert mit
 * dem Geräteschlüssel und prüft vorher, ob dieses Gerät der GRÜNDER des Hauses
 * ist. Genau das ist aber der Weg, den 1435 beweisen soll: ein Gründer trägt
 * etwas ein, und es geht wirklich hinaus. Also legen wir hier ein Konto an und
 * tragen dasselbe Gerät als Gründer des Hauses ein — echte ECDSA-P-256-Schlüssel
 * wie in der App, keine ausgedachte Kennung.
 */
async function legeKontoAn(): Promise<void> {
  const paar = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  ) as CryptoKeyPair;
  const deviceId = 'AL-TEST-1435';
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId,
    keyType: 'jwk',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
    createdAt: new Date().toISOString(),
  }));
  localStorage.setItem('aregoland_spaces', JSON.stringify([
    { id: SPACE_ID, name: 'Tischlerei Vogt', founderId: deviceId, role: 'founder', fsk: 18 },
  ]));
}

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

/**
 * Was der Server nach allem, was abgeschickt wurde, zurückgäbe.
 *
 * Ein winziger Server statt eines Neuzeichnens mit demselben Stand: sonst
 * bliebe nach dem Speichern im Blatt dasselbe „Noch nichts eingetragen" stehen,
 * und der Test könnte gar nicht sehen, ob das Eingetragene ankommt.
 */
function standAusGesendet(start: Stand): Stand {
  const stand: Stand = { ...start };
  for (const g of gesendet) {
    const body = g.body as { block_id?: string; enabled?: boolean; payload_json?: string } | null;
    if (!body?.block_id || typeof body.payload_json !== 'string') continue;
    try {
      stand[body.block_id] = { enabled: !!body.enabled, payload: JSON.parse(body.payload_json) };
    } catch { /* kaputter Rumpf: dann bleibt der alte Stand */ }
  }
  return stand;
}

/**
 * Den Stand nachladen — von Hand, nicht von selbst.
 *
 * Der echte `onGeaendert` stösst ein Nachlesen BEIM SERVER an; bis dessen
 * Antwort da ist, hält die Sektion noch den alten Stand. Würde der Helfer ihn
 * synchron mitziehen, entstünde genau das Fenster nie, in dem der Fehler lebt:
 * ein Einschalten unmittelbar nach dem Speichern schickte dann den alten,
 * leeren Stand hinaus und niemand sähe es. (Gemessen: mit synchronem Nachziehen
 * rutschte die Mutation „Einschalten ohne den frischen Stand" 3 von 3 Läufen
 * durch.) Wer die Server-Antwort sehen will, holt sie hier ausdrücklich.
 */
let nachladenFn: (() => void) | null = null;
export function nachladen(): void { nachladenFn?.(); }

function Huelle({ start, laeuftBis, ruht, adressen }: {
  start: Stand; laeuftBis: string | null; ruht: boolean; adressen?: HausAdresse[];
}) {
  const [stand, setStand] = useState<Stand>(start);
  nachladenFn = () => setStand(standAusGesendet(start));
  return React.createElement(WebsiteSection, {
    spaceId: SPACE_ID,
    slug: 'tischlerei-vogt',
    // 1545: Was der Server über die Adressen des Hauses sagt. Nicht gesetzt =
    // der Server hat nichts gesagt; dann muss die Sektion auf `slug` zurückfallen.
    adressen,
    bausteine: stand,
    // Der Schnappschuss aus dem Adress-Antrag — er füllt das Impressum-Blatt
    // vor, solange der Gründer es nie angefasst hat.
    impressumSchnappschuss: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14', contact: '05624 / 91 44 08' },
    laeuftBis,
    ruht,
    // Nur ein Neuzeichnen — den neuen Stand bringt erst `nachladen()`, so wie
    // in der App erst die Antwort des Servers.
    onGeaendert: () => setStand({ ...stand }),
  });
}

/**
 * Baut die Sektion auf und gibt die Laufzeit zurück, die sie bekommen hat —
 * damit der Spec das gerenderte Datum gegen den echten Wert prüfen kann, statt
 * eines mitzuraten.
 */
export async function mount(
  zustand: Zustand = 'leer',
  adressen?: HausAdresse[],
): Promise<{ laeuftBis: string | null }> {
  gesendet.length = 0;
  await legeKontoAn();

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
    // 3400cw: only the write; the founder's read (`/site-blocks`) is no send.
    if (/\/site-block$/.test(url)) {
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
      adressen,
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
  return { laeuftBis };
}
