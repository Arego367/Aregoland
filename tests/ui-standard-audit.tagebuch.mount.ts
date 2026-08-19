/**
 * Faelle des UI-Standard-Pruefers — Bereich TAGEBUCH (Modul-Deckblatt 918).
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'portal'` (Standard) — die ECHTEN Dialoge, Blaetter und Menues,
 *     ueber `open` aufgeklappt.
 *   - `modus: 'ansicht'` — der Schirm bzw. die Liste selbst, ueber den
 *     Einhaeng-Punkt gemessen. Das ist die Sorte, die es bis 1172 gar nicht gab.
 *
 * Beides je mit einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere
 * Listen messen nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts`
 * — hier steht nur, was DIESEN Bereich betrifft. Ablauf und Regeln:
 * `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import DiaryScreen from '@/app/components/DiaryScreen';

import { heute, makeCaseApi, NAV, type AuditCases } from './ui-standard-audit.base';

/**
 * Derselbe Tag, aber ein Jahr zurueck — der Ausloeser fuer „An diesem Tag".
 *
 * `entriesOnThisDay` (diary.ts) vergleicht Monat und Tag gegen HEUTE und
 * verlangt ein frueheres Jahr. Ein fest eingetragenes Datum im Bestand traefe
 * das an 364 von 365 Tagen nicht, der Rueckblick-Bereich stuende gar nicht da
 * und blieb ungemessen — dieselbe Falle wie beim faelligen Datum der
 * Tages-Ansicht (siehe `heute()` in der Base).
 */
function heuteVorEinemJahr(): string {
  const [y, rest] = [Number(heute().slice(0, 4)), heute().slice(4)];
  return `${y - 1}${rest}`;
}

/** Ein Eintrag von heute — fuellt Liste UND Stimmungs-Verlauf. */
const EINTRAG_HEUTE = {
  id: 'diary-heute',
  date: heute(),
  title: 'Heute',
  text: 'Kurz notiert: der Tag war ruhig, abends noch eine Runde um den See.',
  mood: 4,
  photos: [],
  voices: [],
  createdAt: '2026-01-01T19:00:00.000Z',
  updatedAt: '2026-01-01T19:00:00.000Z',
};

/** Ein Eintrag von heute vor einem Jahr — fuellt „An diesem Tag". */
const EINTRAG_RUECKBLICK = {
  id: 'diary-rueckblick',
  date: heuteVorEinemJahr(),
  title: 'Vor einem Jahr',
  text: 'Damals war hier noch Baustelle.',
  mood: 3,
  photos: [],
  voices: [],
  createdAt: '2025-01-01T19:00:00.000Z',
  updatedAt: '2025-01-01T19:00:00.000Z',
};

/**
 * Voller Schirm: Eintraege-Liste, Stimmungs-Verlauf und Rueckblick stehen alle
 * da. Ohne diesen Nachschlag zeigt der Schirm nur die Liste — die beiden
 * anderen Bereiche haengen an Daten, die der Grund-Bestand nicht hat, und was
 * nicht dasteht, wird auch nicht gemessen.
 */
function seedVollerSchirm(): void {
  const grund = JSON.parse(localStorage.getItem('aregoland_diary_entries') ?? '[]') as unknown[];
  localStorage.setItem(
    'aregoland_diary_entries',
    JSON.stringify([EINTRAG_HEUTE, EINTRAG_RUECKBLICK, ...grund]),
  );
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  'tagebuch/uebersicht': {
    deck: '918',
    modus: 'ansicht',
    render: () => React.createElement(DiaryScreen, NAV as never),
    seed: seedVollerSchirm,
  },
  'tagebuch/schreiben': {
    deck: '918',
    modus: 'ansicht',
    // Der Schreiber ist eine ANSICHT, kein Dialog: er klappt an Ort und Stelle
    // im Schirm auf (`writing`), haengt also nicht per Portal am Rumpf. Genau
    // die Sorte Oberflaeche, die der Portal-Modus nie zu sehen bekam.
    open: ['button[aria-label="Neuen Tagebuch-Eintrag schreiben"]'],
    render: () => React.createElement(DiaryScreen, NAV as never),
    seed: seedVollerSchirm,
  },
  'tagebuch/eigene-fragen': {
    deck: '918',
    modus: 'ansicht',
    // Der Fragen-Bereich ist als einziger zugeklappt (freiwillig, opt-in) —
    // aufgeklappt zeigt er Hinweis, Schalter, die Fragen-Liste und den
    // Anlege-Knopf.
    open: ['button:has-text("Deine täglichen Fragen")'],
    render: () => React.createElement(DiaryScreen, NAV as never),
    seed: () => {
      seedVollerSchirm();
      localStorage.setItem(
        'aregoland_diary_settings',
        JSON.stringify({
          questionsEnabled: true,
          questions: [
            { id: 'frage-1', text: 'Wofuer bin ich heute dankbar?' },
            { id: 'frage-2', text: 'Was hat mich heute geaergert?' },
          ],
          updatedAt: '2026-01-01T08:00:00.000Z',
        }),
      );
    },
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  'tagebuch/eintrag-lesen': {
    deck: '918',
    open: ['button:has-text("Ein langer Tag")'],
    render: () => React.createElement(DiaryScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
