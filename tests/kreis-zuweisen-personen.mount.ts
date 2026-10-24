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
 *
 * Die Gruppen-Kennung kommt aus `bindeGrundGruppe()` und ist GEBUNDEN — warum
 * das keine Kosmetik ist, steht dort und bei `gruppenId` weiter unten.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import KreisScreen from '@/app/components/KreisScreen';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { bindeGrundGruppe, IDENTITY, NAV, seedStorage } from './ui-standard-audit.base';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

const HOST_ID = 'zuweisen-host';

/**
 * Die Kennung der Testgruppe: GEBUNDEN (`group-g<Anker><Zufall>`) und pro Lauf
 * neu, nicht mehr die feste `group-1` alter Sorte. Warum das nicht kosmetisch
 * ist, steht bei `bindeGrundGruppe()` — kurz: die echte App laeuft unsichtbar
 * daneben und zoege eine Kennung alter Sorte beim Start um (Umzug, 1414), womit
 * `initialOpenGroupId` ins Leere zeigte und es kein „+ Termin" zu klicken gaebe
 * (7 von 7 Faellen im Zeitablauf, Deckblaetter 1448/1449).
 *
 * Der Waechter aus 11.29 bleibt dabei scharf: die Karte steht NUR offen, weil
 * `initialOpenGroupId` greift; bricht das, laeuft der Klick wieder in den
 * Zeitablauf (nachgemessen). Wer hier auf eine feste `group-…`-Kennung
 * zurueckgeht, holt den roten Lauf zurueck.
 */
let gruppenId = '';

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
function seedMitgliederFallen(gruppe: string): void {
  // Die Gruppen-Karte im Kreis kommt aus den CHATS, nicht aus dem Gruppen-Topf.
  localStorage.setItem(
    'aregoland_chats',
    JSON.stringify([{
      id: gruppe, name: 'Wandergruppe', avatarUrl: '', isGroup: true,
      lastMessage: '', roomId: gruppe, time: '10:00',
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
      [gruppe]: [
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
      [gruppe]: { groupId: gruppe, enabled: ['events'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: IDENTITY.deviceId },
    }),
  );
}

/** Der Kreis mit aufgeklappter Gruppen-Karte — bereit fürs „+ Termin". */
export type Variante = 'spitzname' | 'kontaktAmZweitgeraet';

export const SPITZNAME = 'Emi';

/**
 * Wie ich Anna bei MIR kenne — die beiden Fälle aus der Umbenennungs-Regel
 * (1326d): jeder darf einen anderen umbenennen, aber nur für sich, und zwar
 * über den Kontakt, der bei einem selbst liegt.
 *
 *  - `spitzname`: ich habe sie in meiner Kontakt-Liste umbenannt.
 *  - `kontaktAmZweitgeraet`: ich habe sie über ihr ZWEITgerät aufgenommen —
 *    ihre kanonische Kennung (das Hauptgerät) kennt bei mir also niemand.
 *    Der Name muss trotzdem gefunden werden, sonst hinge er daran, mit welchem
 *    ihrer Geräte ich sie zufällig eingetragen habe.
 */
function seedVariante(variante: Variante, gruppe: string): void {
  if (variante === 'spitzname') {
    localStorage.setItem(
      'aregoland_contact_notes',
      JSON.stringify({ [ANNA_HAUPT]: { nickname: SPITZNAME } }),
    );
    return;
  }
  // Kontakt NUR am Zweitgerät: der Eintrag zum Hauptgerät fällt weg.
  const contacts = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]') as Array<{ deviceId: string }>;
  localStorage.setItem(
    'aregoland_contacts',
    JSON.stringify([
      ...contacts.filter((c) => c.deviceId !== ANNA_HAUPT),
      { deviceId: ANNA_ZWEIT, displayName: 'Anna Bergmann', addedAt: '2026-02-01T08:00:00.000Z', alId: ANNA_ZWEIT },
    ]),
  );
  // Und die Mitglieder-Liste darf hier NICHTS beisteuern: stünde dort weiter
  // „Anna Bergmann", käme der Name auch ohne die Geräte-Suche zustande und der
  // Prüflauf bewiese nichts (gemessen: die Suche liesse sich dann spurlos
  // ausbauen). Ihr Hauptgerät trägt darum eine Kennung als „Name" — den weist
  // die Liste ab, also bleibt allein der Kontakt am Zweitgerät als Quelle.
  const members = JSON.parse(localStorage.getItem('aregoland_group_members') ?? '{}') as Record<string, Array<{ deviceId: string; displayName: string }>>;
  for (const m of members[gruppe] ?? []) {
    if (m.deviceId === ANNA_HAUPT) m.displayName = 'AC-BE-EF-00-11';
  }
  localStorage.setItem('aregoland_group_members', JSON.stringify(members));
}

export async function mountKreisMitGruppe(variante?: Variante): Promise<void> {
  await ensureRealKeyPair();
  seedStorage();
  gruppenId = await bindeGrundGruppe();
  seedMitgliederFallen(gruppenId);
  if (variante) seedVariante(variante, gruppenId);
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
      initialOpenGroupId: gruppenId,
    } as never),
  );
  await new Promise((r) => setTimeout(r, 400));
}
