/**
 * Faelle des UI-Standard-Pruefers — Bereich KREIS (Modul-Deckblatt 918).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import KreisScreen from '@/app/components/KreisScreen';

import { makeCaseApi, IDENTITY, NAV, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  'kreis/gruppe-erstellen': {
    deck: '918',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Gruppe erstellen")'],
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
    // Erst die Gruppen-Karte aufklappen (sie startet zu), dann der Anlege-Knopf
    // im Termin-Bereich — der steht sonst gar nicht im Baum.
    open: ['button:has-text("Wandergruppe")', 'button[aria-label="Termin in Wandergruppe anlegen"]'],
    seed: () => {
      localStorage.setItem(
        'aregoland_chats',
        JSON.stringify([
          {
            id: 'group-1', name: 'Wandergruppe', avatarUrl: '', isGroup: true,
            lastMessage: '', roomId: 'group-1', time: '10:00',
            sortKey: 1_772_000_000_000, unreadCount: 0,
          },
        ]),
      );
      localStorage.setItem(
        'aregoland_group_area_config',
        JSON.stringify({ 'group-1': { groupId: 'group-1', enabled: ['events', 'tasks', 'lists'], updatedAt: '2026-03-01T09:00:00.000Z', setBy: IDENTITY.deviceId } }),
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
    seed: () => {
      localStorage.setItem(
        'aregoland_chats',
        JSON.stringify([
          {
            id: 'group-1', name: 'Wandergruppe', avatarUrl: '', isGroup: true,
            lastMessage: '', roomId: 'group-1', time: '10:00',
            sortKey: 1_772_000_000_000, unreadCount: 0,
          },
        ]),
      );
    },
    render: () => React.createElement(KreisScreen, { ...NAV, identity: IDENTITY } as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
