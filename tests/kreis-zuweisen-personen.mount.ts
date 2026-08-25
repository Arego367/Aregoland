/**
 * Test-Helfer zu `kreis-zuweisen-personen.spec.ts` — das Zuweisungs-Blatt im
 * Kreis zeigt MENSCHEN, nicht Geräte (11.30).
 *
 * Der Kreis wird mit einer Gruppe aufgebaut, in der jede der vier Fallen genau
 * einmal steckt (siehe `seedMitgliederFallen`). Gemessen wird am ECHTEN
 * `KreisScreen`: die Liste entsteht in einem `useMemo` dieses Schirms, und
 * genau dort lag der Fehler.
 *
 * Liegt bewusst unter tests/ (nicht src/): der Dev-Server liefert und
 * transformiert es, in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import KreisScreen from '@/app/components/KreisScreen';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { IDENTITY, NAV, seedStorage } from './ui-standard-audit.base';

const HOST_ID = 'zuweisen-host';
export const GRUPPE = 'group-1';

/** Mein zweites Gerät — steht in der Gruppe, gehört aber MIR. */
export const MEIN_ZWEITGERAET = 'AL-TEST-SELBST-0077';
/** Annas Hauptgerät (ist mein Kontakt) und ihr Zweitgerät (ist es nicht). */
export const ANNA_HAUPT = 'AL-TEST-ANNA-0002';
export const ANNA_ZWEIT = 'AL-64-ANNA-ZWEIT';
/** Jemand, den ich AUSSCHLIESSLICH aus dieser Gruppe kenne. */
export const NUR_GRUPPE = 'AL-TEST-NURGRUPPE-0055';
export const NUR_GRUPPE_NAME = 'Nur aus der Gruppe';
/** Ein Mitglied, dessen Name in der Mitglieder-Liste eine Geräte-Kennung IST. */
export const NAMENLOS = 'AL-TEST-NAMENLOS-0066';
export const NAMENLOS_ALS_NAME = 'AC-DE-AD-BE-EF';

let root: Root | null = null;

/**
 * Der Kreis holt sich beim Aufbau den Signatur-Schlüssel und rendert ohne
 * privaten Teil GAR NICHTS (siehe `ui-standard-audit.base.ts`).
 */
let keyPairReady: Promise<void> | null = null;
function ensureRealKeyPair(): Promise<void> {
  keyPairReady ??= (async () => {
    const pair = await generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
    IDENTITY.publicKeyJwk = publicKeyJwk;
    IDENTITY.privateKeyJwk = privateKeyJwk;
  })();
  return keyPairReady;
}

/**
 * Die vier Fallen in EINER Gruppe — so misst ein Lauf alle Wege durch dieselbe
 * Liste, statt vier fast gleiche Aufbauten zu bauen.
 */
function seedMitgliederFallen(): void {
  // Die Gruppen-Karte im Kreis kommt aus den CHATS, nicht aus dem Gruppen-Topf.
  localStorage.setItem(
    'aregoland_chats',
    JSON.stringify([{
      id: GRUPPE, name: 'Wandergruppe', avatarUrl: '', isGroup: true,
      lastMessage: '', roomId: GRUPPE, time: '10:00',
      sortKey: 1_772_000_000_000, unreadCount: 0,
    }]),
  );
  // (1) Mein Zweitgerät steht in MEINER Konto-Liste — das ist die belegte
  //     Quelle für „das bin ich", nicht der Personen-Index.
  localStorage.setItem(
    'aregoland_account_devices',
    JSON.stringify({
      [MEIN_ZWEITGERAET]: { deviceId: MEIN_ZWEITGERAET, isMain: false, updatedAt: '2026-03-01T09:00:00.000Z' },
    }),
  );
  // (2) Annas geteilte Geräte-Liste — daraus weiss der Personen-Index, dass
  //     ihre beiden Kennungen EIN Mensch sind.
  localStorage.setItem(
    'aregoland_contact_device_rosters',
    JSON.stringify({
      [ANNA_HAUPT]: {
        updatedAt: '2026-03-01T09:00:00.000Z',
        devices: [
          { deviceId: ANNA_HAUPT, isMain: true, updatedAt: '2026-03-01T09:00:00.000Z' },
          { deviceId: ANNA_ZWEIT, isMain: false, updatedAt: '2026-03-01T09:00:00.000Z' },
        ],
      },
    }),
  );
  localStorage.setItem(
    'aregoland_group_members',
    JSON.stringify({
      [GRUPPE]: [
        { deviceId: IDENTITY.deviceId, displayName: 'Ich selbst', role: 'owner' },
        // (1) Mein Zweitgerät, mit meinem Klarnamen aus der Zeit des Beitritts.
        { deviceId: MEIN_ZWEITGERAET, displayName: 'Aras Wilkat' },
        // (2) Anna zweimal — einmal als Mensch, einmal als nackte Kennung.
        { deviceId: ANNA_HAUPT, displayName: 'Anna Bergmann' },
        { deviceId: ANNA_ZWEIT, displayName: ANNA_ZWEIT },
        // (3) Nur über diese Gruppe bekannt: die Namens-Kaskade kennt ihn nicht,
        //     sein Gruppen-Name ist das Einzige, was es über ihn gibt.
        { deviceId: NUR_GRUPPE, displayName: NUR_GRUPPE_NAME },
        // (4) Sein „Name" IST eine Geräte-Kennung — die darf nie in die Liste.
        { deviceId: NAMENLOS, displayName: NAMENLOS_ALS_NAME },
      ],
    }),
  );
  // Ohne eingeschalteten Bereich trägt die Karte kein „+ Termin", und ohne den
  // gibt es das Zuweisungs-Blatt nicht zu öffnen.
  localStorage.setItem(
    'aregoland_group_area_config',
    JSON.stringify({
      [GRUPPE]: { groupId: GRUPPE, enabled: ['events'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: IDENTITY.deviceId },
    }),
  );
}

/** Der Kreis mit aufgeklappter Gruppen-Karte — bereit fürs „+ Termin". */
export async function mountKreisMitGruppe(): Promise<void> {
  await ensureRealKeyPair();
  seedStorage();
  seedMitgliederFallen();
  await i18n.changeLanguage('de'); // Card 0.31: ohne Wahl gibt es keine Sprachdatei

  // Die laufende App im `#root` würde sonst mitmessen — sie liegt darunter und
  // bringt dieselben Beschriftungen mit.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  if (root) { root.unmount(); root = null; }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  // Dieselbe Höhen-Bindung, die die echte App ihrem `#root` gibt.
  host.style.height = '100%';
  host.style.overflow = 'hidden';
  document.body.appendChild(host);

  root = createRoot(host);
  root.render(
    React.createElement(KreisScreen, {
      ...NAV,
      identity: IDENTITY,
      // Die Karte steht damit schon offen (11.29) — spart den Aufklapp-Tipp.
      initialOpenGroupId: GRUPPE,
    } as never),
  );
  await new Promise((r) => setTimeout(r, 400));
}
