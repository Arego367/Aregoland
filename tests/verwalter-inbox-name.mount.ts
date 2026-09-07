/**
 * Test-Helfer zu `verwalter-inbox-name.spec.ts` (1714bt, Fall C).
 *
 * Haengt den ECHTEN Familien-Reiter in seiner Uebersicht ein und legt ihm eine
 * Fremd-Anfrage und eine abgelegte Entscheidung unter — ueber die ECHTEN
 * Ablage-Funktionen (`addPendingChildRequest`, `addChildDecisionNotice`), nicht
 * durch Schreiben in den Speicher. Gemessen wird genau das, was ein Verwalter
 * liest: Namens-Zeile, Kreis-Buchstabe und die Zeile darunter.
 *
 * Warum kein echter Relay-Durchlauf: gemessen wird eine ANZEIGE-Frage, und die
 * Server-Strecke dorthin ist bereits gefahren (Pruefer, 1714ax). Zwei echte
 * Geraete mit Verwalter-Verknuepfung aufzusetzen misst dieselbe Zeile ein
 * zweites Mal und die Strecke ein zweites Mal.
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert. Vorbild: `child-audit-entries.mount.ts`.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import FamilyTab from '@/app/components/settings/FamilyTab';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { addPendingChildRequest } from '@/app/lib/parent-inbox';
import { addChildDecisionNotice } from '@/app/lib/child-decision-log';
import { saveContact } from '@/app/auth/contacts';
import { saveContactNote } from '@/app/lib/contact-notes';

export const HOST_ID = 'verwalter-inbox-host';
export const GUARDIAN_ID = 'AL-TEST-MAMA-0001';
export const CHILD_ID = 'AL-TEST-KIND-0009';
export const CHILD_NAME = 'Mia Wilkat';

/**
 * Der Anklopfende — eine ROHE Geraete-Kennung im Format, das `isDeviceId`
 * erkennt (24 Hex). Genau die stand bis 1714bt als Name auf dem Schirm, und ihr
 * erster Buchstabe im Kreis (Pruefer, 1714ag).
 */
export const FREMD_ID = 'aabbccddeeff00112233aabb';

/**
 * Was der Absender auf die Leitung legt.
 *
 * `""` ist NICHT der Randfall, sondern der Normalfall bei einem frisch
 * angelegten Konto: das Onboarding fragt nicht nach einem Namen, und
 * `createSharePayload` LEERT den Namen sogar absichtlich, wenn er die rohe
 * Kennung waere (711/Forgejo #59). Das Anlegen in `use-child-actions.ts` setzt
 * daraus `fromId` ein — daher die Kennung auf dem Schirm.
 */
export type Fall =
  /** A — der Verwalter hat dem Anklopfenden selbst einen Spitznamen gegeben. */
  | 'spitzname'
  /** B — nur der Kontaktspeicher kennt ihn. */
  | 'kontakt'
  /** C — niemand kennt ihn, der Absender ist namenlos. Der Fall dieser Messung. */
  | 'unbekannt'
  /** D — der Absender hat sich selbst einen Namen gegeben. */
  | 'selbstname'
  /**
   * A+D zugleich — der Absender nennt sich `rita_w`, ICH nenne ihn
   * „Tante Rita". Nur DIESE Verfassung misst 732 (Forgejo #70): mein eigener
   * Spitzname schlaegt den Namen, den der Kontakt selbst fuehrt.
   *
   * Ohne sie bleibt ein Mutant gruen, der die Spitznamen-Zeile aus der Kette
   * nimmt — `resolveKnownSenderName` findet ihn dann NAEMLICH TROTZDEM, nur
   * eine Stufe spaeter und damit erst NACH dem Selbst-Namen. Der Schaden
   * entsteht also nur, wenn beide da sind (gemessen: 1 von 10 Mutanten blieb
   * daran zuerst gruen).
   */
  | 'beides';

const KEYS = [
  'aregoland_identity',
  'aregoland_al_id',
  'aregoland_contacts',
  'aregoland_contact_notes',
  'aregoland_linked_children',
  'aregoland_parent_inbox',
  'aregoland_child_decision_log',
  'aregoland_shared_contact_profiles',
  'aregoland_chats',
];

let root: Root | null = null;
let originalFetch: typeof window.fetch | null = null;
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

/**
 * @param mitAlId  Traegt der Kontakt eine bekannte AL-ID? Nur so hat die Zeile
 *   unter dem Namen ueberhaupt etwas anzuzeigen — die Gegenprobe zu Fall C.
 */
export async function mountInbox(fall: Fall, mitAlId = false): Promise<void> {
  unmountInbox();
  for (const k of KEYS) localStorage.removeItem(k);

  // Ohne geladenes Sprachpaket rendert der Schirm die Schluessel-Namen statt
  // der deutschen Texte — dann misst der Lauf etwas, das kein Nutzer sieht.
  await i18n.changeLanguage('de');

  const identity = await ensureIdentity();
  localStorage.setItem('aregoland_identity', JSON.stringify(identity));
  localStorage.setItem('aregoland_al_id', GUARDIAN_ID);
  localStorage.setItem('aregoland_contacts', JSON.stringify([]));
  localStorage.setItem(
    'aregoland_linked_children',
    JSON.stringify([{
      // `displayName` MUSS dastehen, sonst faellt die Zeile aus dem Cache-Filter
      // (`typeof c.displayName === 'string'`) und das Kind gibt es gar nicht
      // (1714bb/1714bc — sieht sonst wie der Namens-Befund aus und ist keiner).
      childId: CHILD_ID, alId: CHILD_ID, fsk_stufe: 6, groupId: CHILD_ID,
      displayName: CHILD_NAME, firstName: 'Mia', lastName: 'Wilkat',
    }]),
  );

  if (fall === 'kontakt' || fall === 'beides') {
    saveContact({
      deviceId: FREMD_ID, displayName: 'Rita Wilkat',
      publicKeyJwk: {} as JsonWebKey, addedAt: '2026-01-01T08:00:00.000Z',
      ...(mitAlId ? { alId: 'AL-102J8' } : {}),
    });
  }
  if (fall === 'spitzname' || fall === 'beides') {
    saveContactNote(FREMD_ID, { nickname: 'Tante Rita' });
  }

  // Der Umschlag, wie ihn `handleStrangerRequest` anlegt: faellt der
  // Leitungs-Name leer aus, steht dort die rohe Kennung.
  const leitungsName = fall === 'selbstname' || fall === 'beides' ? 'rita_w' : FREMD_ID;
  addPendingChildRequest({
    childId: CHILD_ID, fromDeviceId: FREMD_ID, fromDisplayName: leitungsName,
    kind: 'connect', id: 'req-1714bt', receivedAt: Date.UTC(2026, 8, 1, 10, 0, 0),
  });
  addChildDecisionNotice({
    childId: CHILD_ID, fromDeviceId: FREMD_ID, fromDisplayName: leitungsName,
    decision: 'rejected', id: 'dec-1714bt', decidedAt: Date.UTC(2026, 8, 1, 9, 0, 0),
  });

  originalFetch ??= window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/whoami') || url.includes('/child-settings/')) {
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
      onBack: noop, onOpenProfile: noop, onOpenQRCode: noop,
      onOpenSettings: noop, onOpenHelp: noop, onOpenSearch: noop,
    } as never),
  );
}

export function unmountInbox(): void {
  if (originalFetch) { window.fetch = originalFetch; originalFetch = null; }
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = '';
}
