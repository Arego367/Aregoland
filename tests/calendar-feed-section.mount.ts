/**
 * Test helper for `calendar-feed-section.spec.ts` (3791, card 6.54).
 *
 * Mounts the Kalender-Abo section of the house settings. `fetch` is replaced
 * instead of starting a server: the node list (`/space-nodes`) gives the
 * three node states. Notice A reads only this device's marker, laid here as
 * the case says; a call to the old feed address (`/caldav-token`, gone with
 * 3791q) is counted — the section must never make one.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import CalendarFeedSection from '@/app/components/spaces/CalendarFeedSection';

export const HOST_ID = 'calendar-feed-section-test-host';

const SPACE_ID = 'space-1';

/** What `/space-nodes` answers. `kaputt`: the list cannot be read (500). */
export type KnotenLage = 'online' | 'offline' | 'ohne-adresse' | 'keiner' | 'kaputt';
/** This device's marker for notice A: stands, acknowledged, old feed was off, or never asked. */
export type AlterFeed = 'pending' | 'seen' | 'none' | 'kein';

export const aufrufe = { caldav: 0, nodes: 0 };
export let zuKnoten = 0;
export let zuWebseite = 0;

function knotenAntwort(lage: KnotenLage): Response {
  if (lage === 'kaputt') return new Response('{}', { status: 500 });
  const knoten = (pageUrl: string | null, online: boolean) => ({
    id: 'node-abc', space_id: SPACE_ID, public_key: '{}', label: 'Vereinsheim', scoped_rooms: [],
    status: 'active', registered_at: new Date().toISOString(), last_seen_at: null, revoked_at: null,
    revoked_by: null, is_online: online, page_url: pageUrl,
  });
  const nodes = lage === 'keiner' ? []
    : lage === 'ohne-adresse' ? [knoten(null, true)]
    : [knoten('https://tsv-lindenau.de', lage === 'online')];
  return new Response(JSON.stringify({ nodes }), { status: 200 });
}

/** A real founder account on this „device" — the section signs its one question. */
async function legeKontoAn(): Promise<void> {
  const paar = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  ) as CryptoKeyPair;
  const deviceId = 'AL-TEST-3791';
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId,
    keyType: 'jwk',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
    createdAt: new Date().toISOString(),
  }));
  localStorage.setItem('aregoland_spaces', JSON.stringify([
    { id: SPACE_ID, name: 'TSV Lindenau', founderId: deviceId, role: 'founder', fsk: 18 },
  ]));
}

let root: Root | null = null;
let lage: KnotenLage = 'online';
let fetchErsetzt = false;

/**
 * Mounts (or re-mounts) the section. `frisch: false` keeps this device's
 * storage — a second opening of the same house.
 */
export async function mount(k: KnotenLage, termineAn: boolean, alterFeed: AlterFeed, frisch = true): Promise<void> {
  lage = k;
  if (frisch) {
    aufrufe.caldav = 0; aufrufe.nodes = 0;
    zuKnoten = 0; zuWebseite = 0;
    const merker = `aregoland_calendar_feed_moved_${SPACE_ID}`;
    if (alterFeed === 'kein') localStorage.removeItem(merker);
    else localStorage.setItem(merker, alterFeed);
    await legeKontoAn();
  }
  if (!fetchErsetzt) {
    fetchErsetzt = true;
    const echtesFetch = window.fetch.bind(window);
    window.fetch = (async (eingabe: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof eingabe === 'string' ? eingabe : String((eingabe as Request).url ?? eingabe);
      if (url.includes('/space-nodes')) { aufrufe.nodes += 1; return knotenAntwort(lage); }
      if (url.includes('/caldav-token')) { aufrufe.caldav += 1; return new Response('{}', { status: 404 }); }
      return echtesFetch(eingabe as RequestInfo, init);
    }) as typeof window.fetch;
  }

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
  root?.unmount();
  root = createRoot(host);
  root.render(React.createElement(CalendarFeedSection, {
    spaceId: SPACE_ID,
    termineAn,
    onZuKnoten: () => { zuKnoten += 1; },
    onZuWebseite: () => { zuWebseite += 1; },
  }));
  await new Promise((r) => setTimeout(r, 250));
}
