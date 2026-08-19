/**
 * Test-Helfer zu `child-audit-entries.spec.ts` (Aufgabe 1180).
 *
 * Haengt den ECHTEN Familien-Reiter in seiner Kind-Detailansicht ein und
 * schiebt ihm einen vorbereiteten Aenderungsverlauf unter. Gemessen wird
 * genau das, was ein Verwalter sieht: die Art-Beschriftung je Zeile und die
 * „von …"-Zeile darunter.
 *
 * Warum ein eigener Verlauf statt eines echten Servers: die Zeilen entstehen
 * verstreut ueber ein halbes Dutzend Endpunkte (Kontakt-Freigabe, Kalender,
 * Haus-Beitritt, neun Einstellungs-Kategorien, Konto-Anker, „Kind entfernt
 * seinen Verwalter"). Sie alle einmal echt auszuloesen waere ein halber Tag
 * Aufbau fuer eine reine ANZEIGE-Frage. Der Verlauf hier traegt darum je Art
 * genau eine Zeile — die Werte sind woertlich die, die `server.js` schreibt.
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so loesen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Vorbild: `guardian-lock-notice.mount.ts`.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import FamilyTab from '@/app/components/settings/FamilyTab';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { GUARDIAN_SETTING_CATEGORIES } from '@/app/lib/guardian-settings';

export const HOST_ID = 'child-audit-host';

/** Der Verwalter, der zusieht. */
export const GUARDIAN_ID = 'AL-TEST-MAMA-0001';
/** SEIN ZWEITES Geraet — derselbe Mensch, andere Kennung. */
export const GUARDIAN_ID_MEIN_2 = 'AL-TEST-MAMA-0002';
/** Das Kind, dessen Verlauf offen ist. */
export const CHILD_ID = 'AL-TEST-KIND-0009';
/** Ein ZWEITES Geraet desselben Kind-Menschen (gleiche group_id). */
export const CHILD_ID_2 = 'AL-TEST-KIND-0010';
/** Der zweite Verwalter — er hat einiges gesetzt, und ich bin er nicht. */
export const OTHER_GUARDIAN_ID = 'AL-TEST-PAPA-0002';
export const CHILD_NAME = 'Mia Wilkat';

/**
 * Eine Zeile des Verlaufs, genau wie `GET /child-settings/audit/:child_id`
 * sie ausliefert: `id`, `guardian_id`, `aktion`, `kategorie`, `zeitstempel` —
 * KEIN `child_id` (deshalb muss die Oberflaeche den Handelnden anders erkennen).
 */
interface AuditRow {
  id: number;
  guardian_id: string;
  aktion: string;
  kategorie: string;
  zeitstempel: string;
}

/**
 * Die Zeilen, die `server.js` mit FESTER Kategorie schreibt — Werte wörtlich
 * wie dort. Neueste zuerst, wie der Server sie liefert.
 */
const FESTE_ZEILEN: Omit<AuditRow, 'id' | 'zeitstempel'>[] = [
  // Das Kind selbst — traegt SEINE Kennung im Feld `guardian_id`.
  { guardian_id: CHILD_ID, aktion: 'removed_by_child', kategorie: 'guardian_link' },
  // Dieselbe Selbst-Handlung vom ZWEITEN Geraet des Kindes.
  { guardian_id: CHILD_ID_2, aktion: 'removed_by_child', kategorie: 'guardian_link' },
  // Konto-Anker: einmal angelegt (von mir), einmal nur gelesen (vom anderen).
  { guardian_id: GUARDIAN_ID, aktion: 'account_anchor_created', kategorie: 'konto' },
  { guardian_id: OTHER_GUARDIAN_ID, aktion: 'account_anchor_read', kategorie: 'konto' },
  // Die drei Freigaben. Die mittlere kommt von MEINEM zweiten Geraet —
  // derselbe Mensch, also weiterhin „von dir".
  { guardian_id: GUARDIAN_ID, aktion: 'approve_contact', kategorie: 'contact_approval' },
  { guardian_id: GUARDIAN_ID_MEIN_2, aktion: 'approve_calendar_sub', kategorie: 'calendar_sub_approval' },
  { guardian_id: GUARDIAN_ID, aktion: 'approve_space_join', kategorie: 'space_join_approval' },
  // Der Verwalter-Datenexport (nur unter FSK 12).
  { guardian_id: OTHER_GUARDIAN_ID, aktion: 'art20_export', kategorie: 'export' },
];

/**
 * Der ganze Vorrat: die festen Zeilen plus je EINE pro Verwalter-Einstellung.
 *
 * Die elf Einstellungen laufen alle durch `/child-settings/update`, das seine
 * Kategorie aus dem Auftrag uebernimmt — welche es gibt, sagt allein die
 * App-Liste. Sie wird darum ERZEUGT und nicht abgeschrieben: kommt eine
 * Einstellung dazu, steht sie von selbst in diesem Verlauf, und der Lauf faellt
 * ueber ihre fehlende Beschriftung, statt sie zu uebersehen.
 *
 * Zeitstempel aus dem Index (kein `Date.now()`) — der Lauf soll an jedem Tag
 * dasselbe messen.
 */
export const AUDIT_ROWS: AuditRow[] = [
  ...FESTE_ZEILEN,
  ...GUARDIAN_SETTING_CATEGORIES.map((kategorie) => ({
    guardian_id: GUARDIAN_ID, aktion: 'update', kategorie,
  })),
].map((z, i) => ({
  ...z,
  id: i + 1,
  // Absteigend ab dem 18.8.2026, 12:00 — eine Stunde je Zeile.
  zeitstempel: new Date(Date.UTC(2026, 7, 18, 10, 0, 0) - i * 3_600_000).toISOString(),
}));

const KEYS = [
  'aregoland_identity',
  'aregoland_linked_children',
  'aregoland_child_profiles',
  'aregoland_contacts',
  'aregoland_al_id',
  'aregoland_device_sync_known_devices',
];

let root: Root | null = null;
let originalFetch: typeof window.fetch | null = null;

/** Einmal je Seite erzeugt — Schluessel sind teuer. Ohne privaten Teil bricht
 *  `loadAuditLog` beim Signieren ab und die Liste bliebe leer. */
let identityReady: Promise<Record<string, unknown>> | null = null;
function ensureIdentity(): Promise<Record<string, unknown>> {
  identityReady ??= (async () => {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    return {
      deviceId: GUARDIAN_ID,
      displayName: 'Mama',
      publicKeyJwk,
      privateKeyJwk,
      createdAt: '2026-01-01T08:00:00.000Z',
      keyType: 'jwk',
    };
  })();
  return identityReady;
}

export interface MountOptions {
  /** Traegt das Kind einen Namen? Ohne Namen faellt die Anzeige auf die AL-ID
   *  zurueck — die „von …"-Zeile muss auch dann noch wahr sein. */
  named?: boolean;
}

export async function mountChildAudit(opts: MountOptions = {}): Promise<void> {
  unmountChildAudit();
  for (const k of KEYS) localStorage.removeItem(k);

  // Ohne geladenes Sprachpaket rendert der Schirm die Schluessel-Namen statt
  // der deutschen Texte — dann misst der Lauf etwas, das kein Nutzer sieht.
  await i18n.changeLanguage('de');

  const identity = await ensureIdentity();
  localStorage.setItem('aregoland_identity', JSON.stringify(identity));
  localStorage.setItem('aregoland_al_id', GUARDIAN_ID);
  localStorage.setItem('aregoland_contacts', JSON.stringify([]));
  // Die eigenen weiteren Geraete, wie der Geraete-Abgleich sie hinterlegt.
  localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify([GUARDIAN_ID_MEIN_2]));
  // Zwei Geraete DESSELBEN Kind-Menschen (gleiche group_id) — der Verwalter
  // sieht eine Karte, der Verlauf kann aber unter beiden Kennungen schreiben.
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([
      {
        childId: CHILD_ID, alId: CHILD_ID, fsk_stufe: 12, groupId: CHILD_ID,
        // `displayName` MUSS dastehen, sonst faellt die Zeile aus dem Cache-Filter
        // (`typeof c.displayName === 'string'`) und das Kind gibt es gar nicht.
        ...(opts.named === false
          ? { displayName: '' }
          : { displayName: CHILD_NAME, firstName: 'Mia', lastName: 'Wilkat' }),
      },
      {
        childId: CHILD_ID_2, alId: CHILD_ID_2, fsk_stufe: 12, groupId: CHILD_ID,
        // `displayName` MUSS dastehen, sonst faellt die Zeile aus dem Cache-Filter
        // (`typeof c.displayName === 'string'`) und das Kind gibt es gar nicht.
        ...(opts.named === false
          ? { displayName: '' }
          : { displayName: CHILD_NAME, firstName: 'Mia', lastName: 'Wilkat' }),
      },
    ]),
  );

  // Der Verlauf kommt vom Server — hier abgefangen. Alles andere laeuft
  // unveraendert weiter (der Schirm holt beim Aufbau auch /whoami).
  originalFetch ??= window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/child-settings/audit/')) {
      return new Response(JSON.stringify({ audits: AUDIT_ROWS }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/whoami')) {
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch!(input, init);
  }) as typeof window.fetch;

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  // Die echte App im #root wuerde sonst mitmessen (Kopf, Menue).
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';

  const noop = (): void => undefined;
  root = createRoot(host);
  root.render(
    React.createElement(FamilyTab, {
      t: i18n.t.bind(i18n),
      initialChildId: CHILD_ID,
      onBack: noop,
      onOpenProfile: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
      onOpenHelp: noop,
      onOpenSearch: noop,
    } as never),
  );
}

export function unmountChildAudit(): void {
  if (originalFetch) { window.fetch = originalFetch; originalFetch = null; }
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = '';
}
