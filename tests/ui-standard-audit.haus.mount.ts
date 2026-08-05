/**
 * Faelle des UI-Standard-Pruefers — Bereich HAUS (Modul-Deckblatt 911).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import AddParticipantSheet from '@/app/components/AddParticipantSheet';
import { EntityManagerSheet } from '@/app/components/EntityManagerSheet';
import RoomTaskTemplatesSection from '@/app/components/RoomTaskTemplatesSection';
import SpaceCloudTab from '@/app/components/SpaceCloudTab';

import { makeCaseApi, IDENTITY, NOOP, SPACE, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  'haus/teilnehmer-blatt': {
    deck: '911',
    render: () => React.createElement(AddParticipantSheet, { open: true, onClose: NOOP, onSelect: NOOP } as never),
  },
  'haus/verwalter-blatt': {
    deck: '911',
    render: () =>
      React.createElement(EntityManagerSheet, {
        title: 'Raeume verwalten',
        addLabel: 'Raum hinzufuegen',
        hint: 'Raeume ordnen die Gespraeche im Haus.',
        onAddClick: NOOP,
        onClose: NOOP,
        children: React.createElement('p', { className: 'text-sm text-fg-muted' }, 'Wohnzimmer, Kueche, Garten'),
      } as never),
  },
  'haus/wolke-rechte': {
    deck: '911',
    // Nur `aria-label`, kein Text — `has-text` findet diese Knoepfe nie.
    open: ['[aria-label="Verwalter-Rechte"]'],
    render: () =>
      React.createElement(SpaceCloudTab, {
        spaceId: 'space-1',
        spaceName: 'Familie Wilkat',
        actorDeviceId: IDENTITY.deviceId,
        signingKey: null,
        canRead: true,
        canWrite: true,
        canDelete: true,
        isFounder: true,
        spaceMembers: SPACE.members,
      } as never),
  },
  'haus/aufgaben-vorlagen': {
    deck: '911',
    // Erst den Vorlagen-Bereich aufklappen, dann die Vorlage anwenden.
    open: ['button:has-text("Vorlagen")', 'button:has-text("Anwenden")'],
    render: () =>
      React.createElement(RoomTaskTemplatesSection, {
        spaceId: 'space-1',
        myDeviceId: IDENTITY.deviceId,
        members: [
          { deviceId: 'AL-TEST-SELBST-0001', displayName: 'Ich selbst', role: 'founder' },
          { deviceId: 'AL-TEST-ANNA-0002', displayName: 'Anna Bergmann', role: 'member' },
        ],
        customRoleNames: ['Kassenwart'],
        canManage: true,
      } as never),
  },
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
