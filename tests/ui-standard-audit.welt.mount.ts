/**
 * Faelle des UI-Standard-Pruefers — Bereich WELT (Modul-Deckblatt 915).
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

import WorldFilterEditor from '@/app/components/WorldFilterEditor';
import WorldListEditor from '@/app/components/WorldListEditor';
import WorldContentView from '@/app/components/WorldContentView';
import WorldScreen from '@/app/components/WorldScreen';
import WorldSettingsTab from '@/app/components/settings/WorldSettingsTab';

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

/** Filter und Liste im Bestand — sonst steht der Schirm mit dem Leer-Hinweis da. */
function seedWelt(): void {
  localStorage.setItem('aregoland_world_filters', JSON.stringify([WORLD_FILTER]));
  localStorage.setItem('aregoland_world_lists', JSON.stringify([WORLD_LIST]));
  // Der Schirm legt beim ersten Aufschlagen Beispiel-Filter an
  // (`ensureWorldSeeded`). Fuer eine Messung ist das schaedlich: was dasteht,
  // haenge dann davon ab, wie viele Beispiele die Vorlage gerade fuehrt. Der
  // Erst-Lauf-Merker ist darum gesetzt — gemessen wird genau der Bestand oben.
  localStorage.setItem('aregoland_world_seeded_v1', '1');
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Die Uebersicht: die Karten der eigenen Filter und Listen. Bis 1172 stand
   * davon nichts in einer Messung — der Bereich kannte nur seine sechs
   * Portal-Faelle, und die messen alle nur, was UEBER dem Schirm liegt.
   */
  'welt/uebersicht': {
    deck: '915',
    modus: 'ansicht',
    render: () => React.createElement(WorldScreen, NAV as never),
    seed: seedWelt,
  },
  /**
   * Der Leer-Zustand: ein Konto ohne Filter und ohne Liste. Ganz andere
   * Oberflaeche als die volle Uebersicht, darum ein eigener Fall.
   */
  'welt/leer': {
    deck: '915',
    modus: 'ansicht',
    render: () => React.createElement(WorldScreen, NAV as never),
    seed: () => {
      localStorage.setItem('aregoland_world_filters', '[]');
      localStorage.setItem('aregoland_world_lists', '[]');
      localStorage.setItem('aregoland_world_seeded_v1', '1');
    },
  },
  /**
   * Die Inhalts-Ansicht eines Filters — der Schirm hinter einer Karte. Der
   * Portal-Fall `welt/inhalte` misst nur sein „Zu Liste"-Menue; der Schirm
   * darunter mit Kopf, Werkzeug-Zeile und Treffer-Karten war nie vermessen.
   */
  'welt/inhalte-ansicht': {
    deck: '915',
    modus: 'ansicht',
    render: () =>
      React.createElement(WorldContentView, {
        ...NAV,
        entity: WORLD_FILTER,
        onEdit: NOOP,
      } as never),
    seed: seedWelt,
  },
  /**
   * Dieselbe Ansicht fuer eine LISTE statt eines Filters. Eigener Fall, weil
   * die Liste ihre Eintraege aus dem eigenen Bestand nimmt statt aus einer
   * Quelle — und weil sie ohne Eintraege ihren eigenen Hinweis zeigt.
   */
  'welt/inhalte-liste': {
    deck: '915',
    modus: 'ansicht',
    render: () =>
      React.createElement(WorldContentView, {
        ...NAV,
        entity: WORLD_LIST,
        onEdit: NOOP,
      } as never),
    seed: seedWelt,
  },
  /**
   * Die Einstellungs-Seite des Moduls (Struktur A, 0.1.5) — zugeklappt, wie
   * sie aufschlaegt.
   */
  'welt/einstellungen': {
    deck: '915',
    modus: 'ansicht',
    render: () =>
      React.createElement(WorldSettingsTab, {
        onBack: NOOP,
        onOpenProfile: NOOP,
        onOpenQRCode: NOOP,
        onOpenSettings: NOOP,
        onOpenHelp: NOOP,
        onOpenSearch: NOOP,
      } as never),
    seed: seedWelt,
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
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
