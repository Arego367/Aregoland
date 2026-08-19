/**
 * Faelle des UI-Standard-Pruefers — Bereich WELT (Modul-Deckblatt 915).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import WorldFilterEditor from '@/app/components/WorldFilterEditor';
import WorldListEditor from '@/app/components/WorldListEditor';
import WorldContentView from '@/app/components/WorldContentView';
import WorldScreen from '@/app/components/WorldScreen';

import { makeCaseApi, NAV, NOOP, type AuditCases } from './ui-standard-audit.base';

const WORLD_FILTER = {
  id: 'filter-1',
  kind: 'filter',
  name: 'Nachrichten',
  icon: 'Newspaper',
  tone: 'blue',
  source: 'ard-zdf',
  broadcasters: ['das-erste'],
  categories: ['news'],
  shows: [],
  hideKeywords: ['Werbung'],
  hideSeen: true,
  sort: 'newest',
  contentTypes: [],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
};

const WORLD_LIST = {
  id: 'list-w1',
  kind: 'list',
  name: 'Fuer spaeter',
  icon: 'Bookmark',
  tone: 'violet',
  sort: 'newest',
  contentTypes: [],
  hideSeen: false,
  itemIds: ['item-a', 'item-b'],
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
};

export const CASES: AuditCases = {
  'welt/filter-editor': {
    deck: '915',
    render: () => React.createElement(WorldFilterEditor, { filter: WORLD_FILTER, onClose: NOOP } as never),
  },
  // Der Sendungs-Bereich des Filters, in seinen ZWEI Zustaenden. Der Fall oben
  // misst ihn nie: `WORLD_FILTER` fuehrt keine Sendung, dort steht nur der
  // Hinweissatz. Genau hier sassen die zwei Eigenbauten — die gewaehlte
  // Trefferzeile und das gewaehlte Schildchen, beide in der vollen
  // Akzent-Flaeche (Lautstaerke der Haupt-Aktion, 0.1.7).
  'welt/filter-sendungen': {
    deck: '915',
    // Leeres Suchfeld → die gewaehlten Sendungen stehen als Schildchen (0.1.39)
    // mit Entfernen-Kreuz.
    render: () =>
      React.createElement(WorldFilterEditor, {
        filter: { ...WORLD_FILTER, shows: ['tagesschau', 'tatort'] },
        onClose: NOOP,
      } as never),
  },
  'welt/filter-sendungssuche': {
    deck: '915',
    // Suchfeld gefuellt → die Treffer stehen als Mehrfachauswahl (0.1.38).
    open: [{ fill: 'input[placeholder="Sendung oder Person hinzufügen"]', text: 'ta' }],
    render: () =>
      React.createElement(WorldFilterEditor, {
        filter: { ...WORLD_FILTER, shows: ['tagesschau'] },
        onClose: NOOP,
      } as never),
  },
  'welt/listen-editor': {
    deck: '915',
    render: () => React.createElement(WorldListEditor, { list: WORLD_LIST, onClose: NOOP } as never),
  },
  'welt/inhalte': {
    deck: '915',
    open: ['[aria-label^="Zu Liste"]'],
    render: () =>
      React.createElement(WorldContentView, {
        ...NAV,
        entity: WORLD_FILTER,
        onEdit: NOOP,
      } as never),
  },
  'welt/neu-anlegen': {
    deck: '915',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Filter oder Liste anlegen")'],
    render: () => React.createElement(WorldScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
