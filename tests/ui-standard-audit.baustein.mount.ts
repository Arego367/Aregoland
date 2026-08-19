/**
 * Faelle des UI-Standard-Pruefers — Bereich BAUSTEIN (App-weite Bausteine aus
 * `0 App Modul.md` 0.1, die in mehreren Modulen stecken und darum keinem
 * einzelnen gehoeren).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues, je mit einem
 * vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';
import { Trash2, Pencil, Share2 } from 'lucide-react';

import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';

import { makeCaseApi, NOOP, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  // Punkt-Menue (0.1.33) — steckt in Haus, Wolke, Welt und Chat.
  'baustein/punkt-menue': {
    deck: '0.1.33',
    // Ein Menue haengt erst am Dokument-Rumpf, wenn es aufgeklappt ist — der
    // Ausloeser muss also gedrueckt werden, sonst gibt es keine Portal-Ebene.
    open: ['[aria-label="Menue zu Urlaubsbilder-2026.zip"]'],
    render: () =>
      React.createElement(
        'div',
        { style: { padding: 24 } },
        React.createElement(AppMenu, {
          label: 'Datei',
          trigger: React.createElement(AppMenuDotsButton, { 'aria-label': 'Menue zu Urlaubsbilder-2026.zip' }),
          actions: [
            { id: 'rename', label: 'Umbenennen', icon: Pencil, onClick: NOOP },
            { id: 'share', label: 'Teilen', icon: Share2, onClick: NOOP },
            { id: 'delete', label: 'Loeschen', icon: Trash2, onClick: NOOP, danger: true, separatorBefore: true },
          ],
        } as never),
      ),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
