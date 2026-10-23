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
 * am DOM. Die Prüfungen des Bausteins selbst hält `tests/space-site-store.smoke.mjs`.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import WebsiteSection from '@/app/components/spaces/WebsiteSection';
import type { SiteBlockPayload } from '@/app/lib/space-site-publish';

export const HOST_ID = 'website-section-test-host';

/**
 * Was wirklich abgelegt wurde — für die Prüfung im Spec. Seit 3400cy geht ein
 * Baustein nicht mehr zum Server, sondern in den Speicher des Gründer-Geräts
 * (`space-site-store.ts`, Schlüssel `aregoland_house_site`); jede neue oder
 * geänderte Zeile dort erscheint hier in der Form, die der Spec schon kennt.
 */
export const gesendet: Array<{ url: string; body: unknown }> = [];

const SITE_KEY = 'aregoland_house_site';
let siteBelauscht = false;
/** Hört auf `aregoland_house_site` und meldet jede neue oder geänderte Baustein-Zeile. */
function siteBelauschen(): void {
  if (siteBelauscht) return;
  siteBelauscht = true;
  const echt = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key: string, value: string) {
    if (this === localStorage && key === SITE_KEY) {
      const vorher = new Map<string, string>();
      try { for (const e of JSON.parse(localStorage.getItem(SITE_KEY) ?? '[]')) vorher.set(e.id, JSON.stringify(e)); } catch { /* leer */ }
      try {
        for (const e of JSON.parse(value) as Array<{ id: string; blockId: string; enabled?: boolean; payload?: unknown }>) {
          if (e.blockId === '#page' || vorher.get(e.id) === JSON.stringify(e)) continue;
          gesendet.push({ url: '/site-block', body: { block_id: e.blockId, enabled: !!e.enabled, payload_json: JSON.stringify(e.payload ?? {}) } });
        }
      } catch { /* kein JSON: nichts zu melden */ }
    }
    return echt.call(this, key, value);
  };
}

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

export type Zustand = 'leer' | 'teils';

/**
 * 3400cx: der Knoten, auf dem die Seite liegt — was `/space-nodes` antwortet.
 * `kaputt`: die Liste lässt sich nicht lesen (500).
 */
export type KnotenLage = 'online' | 'offline' | 'ohne-adresse' | 'keiner' | 'kaputt';

/** Wie oft „Zur Knoten-Sektion" gedrückt wurde. */
export let zuKnoten = 0;

function knotenAntwort(lage: KnotenLage): Response {
  if (lage === 'kaputt') return new Response('{}', { status: 500 });
  const knoten = (pageUrl: string | null, online: boolean) => ({
    id: 'node-abc', space_id: SPACE_ID, public_key: '{}', label: 'Werkstatt-Pi', scoped_rooms: [],
    status: 'active', registered_at: new Date().toISOString(), last_seen_at: null, revoked_at: null,
    revoked_by: null, is_online: online, page_url: pageUrl,
  });
  const nodes = lage === 'keiner' ? []
    : lage === 'ohne-adresse' ? [knoten(null, true)]
    : [knoten('https://tischlerei-vogt.de', lage === 'online')];
  return new Response(JSON.stringify({ nodes }), { status: 200 });
}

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

function Huelle({ start }: { start: Stand }) {
  const [stand, setStand] = useState<Stand>(start);
  nachladenFn = () => setStand(standAusGesendet(start));
  return React.createElement(WebsiteSection, {
    spaceId: SPACE_ID,
    bausteine: stand,
    // Der Schnappschuss aus dem Adress-Antrag — er füllt das Impressum-Blatt
    // vor, solange der Gründer es nie angefasst hat.
    impressumSchnappschuss: { name: 'Tischlerei Vogt', address: 'Am Mühlgraben 14', contact: '05624 / 91 44 08' },
    onZuKnoten: () => { zuKnoten += 1; },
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
  knoten: KnotenLage = 'online',
): Promise<void> {
  gesendet.length = 0;
  zuKnoten = 0;
  await legeKontoAn();
  localStorage.removeItem(SITE_KEY);
  siteBelauschen();

  const echtesFetch = window.fetch.bind(window);
  window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof eingabe === 'string' ? eingabe : String((eingabe as Request).url ?? eingabe);
    // 3400cx: the node list behind the three states of „Webseite".
    if (url.includes('/space-nodes')) return knotenAntwort(knoten);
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
  createRoot(host).render(
    React.createElement(Huelle, { start: zustand === 'teils' ? TEILS : LEER }),
  );
  await new Promise((r) => setTimeout(r, 250));
}
