/**
 * Faelle des UI-Standard-Pruefers — Bereich KREIS (Modul-Deckblatt 918).
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm bzw. die Liste selbst, ueber den
 *     Einhaeng-Punkt gemessen.
 *   - `modus: 'portal'` (Standard) — die ECHTEN Dialoge, Blaetter und Menues,
 *     ueber `open` aufgeklappt.
 *
 * Beides je mit einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere
 * Listen messen nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts`
 * — hier steht nur, was DIESEN Bereich betrifft. Ablauf und Regeln:
 * `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import KreisScreen from '@/app/components/KreisScreen';

import { bindeGrundGruppe, makeCaseApi, IDENTITY, NAV, type AuditCases } from './ui-standard-audit.base';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

/**
 * Die Gruppen-Karte im Kreis kommt aus den CHATS, nicht aus dem Gruppen-Topf
 * des Grund-Bestands (`loadKreisGroupChats`). Ohne diesen Eintrag steht im
 * Kreis gar keine Gruppe — nur der Leer-Hinweis.
 */
/**
 * Die Kennung der Gruppe DIESES Laufs — gebunden, nicht ausgedacht (1472).
 *
 * Die Aufbauten saeten frueher die alte Kennung `group-1`. Die haelt heute
 * nicht mehr still: die echte App laeuft im ausgeblendeten `#root` weiter und
 * zieht so eine Kennung beim Start um. Gemessen lief das bisher gut — der Umzug
 * schrieb Mitglieder, Meta, Chats UND den Bereichs-Schalter gemeinsam um, und
 * die Faelle blieben gruen. Verlassen kann man sich darauf aber nicht: welcher
 * Topf mitgezogen wird, entscheidet der Umzug, nicht dieser Aufbau. Faellt ein
 * Topf einmal heraus, zeigt der Bereichs-Schalter ins Leere und der reichste
 * Fall misst still eine halbe Oberflaeche — gruen, aber wertlos.
 *
 * Eine gebundene Kennung laesst der Umzug in Ruhe (`isBoundGroupId`), womit die
 * Reihenfolge ganz wegfaellt statt nur gut auszugehen.
 */
// Startwert ohne Bedeutung: jeder Fall setzt ihn ueber `seedGruppenChat()`,
// bevor er ihn liest. Bewusst NICHT `group-1` — waere es das, wuerde ein Fall,
// der das Saeen vergisst, still die alte Kennung wiederbeleben und genau den
// Umzug einladen, gegen den das hier gebaut ist.
let gruppenId = '(ungebunden)';

async function seedGruppenChat(): Promise<void> {
  gruppenId = await bindeGrundGruppe();
  localStorage.setItem(
    'aregoland_chats',
    JSON.stringify([
      {
        id: gruppenId, name: 'Wandergruppe', avatarUrl: '', isGroup: true,
        lastMessage: '', roomId: gruppenId, time: '10:00',
        sortKey: 1_772_000_000_000, unreadCount: 0,
      },
    ]),
  );
}

/**
 * Alle neun Bereiche einer Gruppen-Karte eingeschaltet.
 *
 * Ein eingeschalteter Bereich steht auch OHNE Inhalt da — mit seinem
 * Leer-Zustand und seinem Anlege-Knopf. Genau darum werden sie hier
 * eingeschaltet statt gefuellt: die Oberflaeche ist vollstaendig, ohne dass
 * neun verschiedene Bestands-Formen nachgebaut werden muessten (die liefen
 * garantiert irgendwann an ihren echten Typen vorbei — siehe TASK in der Base).
 */
async function seedAlleBereiche(): Promise<void> {
  await seedGruppenChat();
  localStorage.setItem(
    'aregoland_group_area_config',
    JSON.stringify({
      [gruppenId]: {
        groupId: gruppenId,
        enabled: ['events', 'tasks', 'lists', 'moments', 'pinboard', 'costs', 'budget', 'polls', 'bring'],
        updatedAt: '2026-03-01T09:00:00.000Z',
        setBy: IDENTITY.deviceId,
      },
    }),
  );
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Der Schirm, wie er aufschlaegt: die Gruppen-Zeile, die Kinder-Zeile und
   * darunter die Anlege-Karten „+ Gruppe"/„+ Kind" (3110). Bis 1172 war davon nichts gemessen — der Bereich
   * kannte nur seine drei Portal-Faelle.
   */
  'kreis/uebersicht': {
    deck: '918',
    modus: 'ansicht',
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
    seed: seedGruppenChat,
  },
  /**
   * Das Gruppen-Fenster (3110) mit ALLEN neun Bereichen als eigene Karten — die inhaltlich
   * reichste Ansicht des Moduls und die mit den meisten kleinen Knoepfen
   * (Anlegen, Ausblenden, Verwalten je Bereich).
   */
  'kreis/gruppe-offen': {
    deck: '918',
    modus: 'ansicht',
    open: ['button:has-text("Wandergruppe")'],
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
    seed: seedAlleBereiche,
  },
  /**
   * Das Kinder-Fenster (3110): je verknuepftem Kind die Taschengeld-Spur
   * und „Verwalten". Der Grund-Bestand bringt zwei Kinder mit.
   */
  'kreis/kinder-offen': {
    deck: '918',
    modus: 'ansicht',
    open: ['button:has-text("Kinder")'],
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
    seed: seedGruppenChat,
  },
  /**
   * Der Leer-Zustand: ein Konto ohne Gruppe und ohne Kind. Eigener Fall, weil
   * er eine ganz andere Oberflaeche ist als der volle Schirm — ein Hinweis-Feld
   * statt Karten, und genau die Sorte Text, die gern zu blass gerat.
   */
  'kreis/leer': {
    deck: '918',
    modus: 'ansicht',
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
    seed: () => {
      localStorage.removeItem('aregoland_chats');
      localStorage.removeItem('aregoland_linked_children');
    },
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  'kreis/gruppe-erstellen': {
    deck: '918',
    // Seit 3110 die Karte „+ Gruppe" unter der Liste, nicht mehr das Kopf-Menü.
    open: ['button[aria-label="Gruppe erstellen"]'],
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
  /**
   * „Mitglied zuweisen" (11.13) — die Ankreuz-Liste beim Anlegen eines Termins
   * in einer Gruppe. Ganz oben steht seit 5.66 meine EIGENE Zeile, mit der ich
   * mich austragen kann; sie wird hier mitgemessen.
   *
   * Der Grund-Bestand kennt die Gruppe nur als Meta + Mitglieder — die Karte im
   * Kreis kommt aber aus den CHATS (`loadKreisGroupChats`), und ihre Bereiche
   * stehen erst da, wenn sie eingeschaltet sind (11.17). Beides gehoert darum
   * in den Fall-Nachschlag, sonst steht der „+ Termin"-Knopf gar nicht erst da.
   */
  'kreis/mitglied-zuweisen': {
    deck: '918',
    // Erst das Gruppen-Fenster oeffnen (3110), dann der Anlege-Knopf im
    // Termin-Bereich — der steht sonst gar nicht im Baum.
    open: ['button:has-text("Wandergruppe")', 'button[aria-label="Termin in Wandergruppe anlegen"]'],
    seed: async () => {
      await seedGruppenChat();
      localStorage.setItem(
        'aregoland_group_area_config',
        JSON.stringify({ [gruppenId]: { groupId: gruppenId, enabled: ['events', 'tasks', 'lists'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: IDENTITY.deviceId } }),
      );
    },
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
  /**
   * „Gruppe verwalten" (11.17/11.26) — das Blatt mit den Bereichs-Schaltern UND
   * ganz unten „Gruppe entfernen". Gemessen wird es, seit dort eine GEFAHR-
   * Aktion steht: ein zu kleiner oder zu blasser Rot-Knopf ist genau der Fall,
   * der niemandem auffaellt, bis er danebengeht. Wie oben braucht die Karte
   * ihren Chat-Eintrag, sonst steht sie gar nicht erst da.
   */
  'kreis/gruppe-verwalten': {
    deck: '1188',
    open: ['button:has-text("Wandergruppe")', 'button[aria-label="Gruppe Wandergruppe verwalten"]'],
    seed: seedGruppenChat,
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
  /**
   * Die Vollansicht eines FREMDEN Moments, gesehen vom Gruenderauge (11.27).
   * Nur hier steht „Moment entfernen" — eine Gefahr-Aktion an einem fremden
   * Beitrag, also dieselbe Klasse wie „Gruppe entfernen" oben: ein zu kleiner
   * oder zu blasser Rot-Knopf faellt niemandem auf, bis er danebengeht.
   * Der Grund-Bestand fuehrt mich in `group-1` schon als `owner` und Anna als
   * Mitglied — es fehlt nur der Moment selbst und der eingeschaltete Bereich.
   */
  'kreis/moment-entfernen': {
    deck: '1323',
    open: ['button:has-text("Wandergruppe")', 'button[aria-label="Beitrag von Anna Bergmann öffnen"]'],
    seed: async () => {
      await seedAlleBereiche();
      localStorage.setItem(
        'aregoland_moments',
        JSON.stringify([
          {
            id: 'moment-audit-1',
            authorDeviceId: 'AL-TEST-ANNA-0002',
            authorName: 'Anna Bergmann',
            text: 'Oben am Gipfel war es klar und windstill.',
            createdAt: '2026-03-01T09:00:00.000Z',
            updatedAt: '2026-03-01T09:00:00.000Z',
            groupId: gruppenId,
            // BEGLAUBIGT (11.27) — ohne die Marke stuende der Entfernen-Knopf gar
            // nicht da und der Fall maesse still eine Vollansicht ohne ihn.
            groupIdVetted: true,
            // Wen der AUTOR als Moderation anerkennt (11.27) — beide Quellen
            // muessen zustimmen, sonst gibt es den Knopf nicht.
            moderators: [IDENTITY.deviceId],
            recipients: [
              { deviceId: IDENTITY.deviceId, name: 'Ich selbst' },
              { deviceId: 'AL-TEST-BENE-0003', name: 'Bene Christensen' },
            ],
          },
        ]),
      );
    },
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
  /**
   * Die Rueckfrage vor dem Entfernen (11.27) — eine Gefahr-Bestaetigung, also
   * dieselbe Klasse wie oben.
   *
   * Sie traegt hier doppelte Last: der letzte `open`-Schritt klickt den
   * Entfernen-Knopf, und ein Klick auf etwas, das nicht da ist, laeuft in einen
   * Fehler. Damit ist dieser Fall der POSITIVE Nachweis, dass der Knopf ueberhaupt
   * steht — ohne ihn koennte `kreis/moment-entfernen` still eine Vollansicht ganz
   * ohne Knopf messen und trotzdem gruen bleiben (z.B. wenn die Beglaubigung im
   * Nachschlag fehlt).
   */
  'kreis/moment-entfernen-rueckfrage': {
    deck: '1323',
    open: [
      'button:has-text("Wandergruppe")',
      'button[aria-label="Beitrag von Anna Bergmann öffnen"]',
      'button[aria-label="Moment von Anna Bergmann aus der Gruppe entfernen"]',
    ],
    seed: async () => {
      await seedAlleBereiche();
      localStorage.setItem(
        'aregoland_moments',
        JSON.stringify([
          {
            id: 'moment-audit-1',
            authorDeviceId: 'AL-TEST-ANNA-0002',
            authorName: 'Anna Bergmann',
            text: 'Oben am Gipfel war es klar und windstill.',
            createdAt: '2026-03-01T09:00:00.000Z',
            updatedAt: '2026-03-01T09:00:00.000Z',
            groupId: gruppenId,
            groupIdVetted: true,
            // Wen der AUTOR als Moderation anerkennt (11.27) — beide Quellen
            // muessen zustimmen, sonst gibt es den Knopf nicht.
            moderators: [IDENTITY.deviceId],
            recipients: [
              { deviceId: IDENTITY.deviceId, name: 'Ich selbst' },
              { deviceId: 'AL-TEST-BENE-0003', name: 'Bene Christensen' },
            ],
          },
        ]),
      );
    },
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
  /**
   * Die Gegenseite desselben Vorgangs (11.27): mein EIGENER Moment, den der
   * Gruender entfernt hat. Statt Inhalt steht dort die nuechterne Zeile und
   * „Wegraeumen" — eine Oberflaeche, die es NUR in diesem Zustand gibt und die
   * sonst nirgends gemessen wuerde. Genau die Sorte Text, die gern zu blass
   * gerat (ein Hinweis-Feld in gedaempfter Farbe).
   */
  'kreis/moment-entfernt': {
    deck: '1323',
    open: ['button:has-text("Wandergruppe")', 'button[aria-label="Von Anna Bergmann entfernt"]'],
    seed: async () => {
      await seedAlleBereiche();
      localStorage.setItem(
        'aregoland_moments',
        JSON.stringify([
          {
            id: 'moment-audit-2',
            authorDeviceId: IDENTITY.deviceId,
            authorName: 'Ich selbst',
            text: '',
            createdAt: '2026-03-01T09:00:00.000Z',
            updatedAt: '2026-03-02T09:00:00.000Z',
            groupId: gruppenId,
            recipients: [{ deviceId: 'AL-TEST-ANNA-0002', name: 'Anna Bergmann' }],
            removedBy: { name: 'Anna Bergmann', at: '2026-03-02T09:00:00.000Z' },
          },
        ]),
      );
    },
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
