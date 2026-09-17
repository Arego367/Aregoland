/**
 * Faelle des UI-Standard-Pruefers — Bereich ENTDECKEN (Modul-Deckblatt 8).
 *
 * Ein NEUER Bereich seit 1172: das Modul hatte bis dahin gar keinen — weder
 * Portal- noch Ansichts-Faelle.
 *
 * Zwei Sorten in EINER Datei (Doku 0.1.8):
 *   - `modus: 'ansicht'` — der Schirm selbst, ueber den Einhaeng-Punkt gemessen.
 *   - `modus: 'portal'` (Standard) — Dialoge, Blaetter und Menues, ueber `open`
 *     aufgeklappt. Seit 1258 auch hier; bis dahin trug die Datei nur Ansichten.
 *
 * WAS ENTDECKEN AN PORTALEN HAT — die kurze Liste, und warum sie kurz ist:
 * Das Konto-Menue am Avatar ist das EINZIGE. `DiscoverScreen.tsx` baut sich aus
 * Karten, Zeilen, Feldern und Hinweis-Kaesten (0 App Module.md) und macht selbst
 * nichts auf: kein Dialog, kein Blatt, kein Punkt-Menue. Die Anlege-Maske sieht
 * zwar aus wie ein aufgeklapptes Etwas, ist aber ein Schirm-Wechsel im Schirm
 * (`view: 'create'`) und liegt darum als ANSICHT unten.
 *
 * Nachgesehen, nicht vermutet: eine handgebaute Ueberlagerung (`fixed inset-0`
 * ohne Dialog-Rolle — die tueckischste Blindstelle aus 0.1.8, weil sie durch
 * jede Messung faellt, ohne dass ein Fall rot wird) steht in diesem Modul
 * nirgends.
 *
 * Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht nur, was
 * DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import DiscoverScreen from '@/app/components/DiscoverScreen';

import { makeCaseApi, NAV, type AuditCases } from './ui-standard-audit.base';

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Die Uebersicht: die fuenf Kategorie-Karten (Dating, Freundschaften,
   * Reisen, Veranstaltungen, Netzwerken) je mit eigenem Palette-Ton, darunter
   * der Schalter „nur bestaetigte" und der Anlege-Knopf.
   *
   * Fuenf verschiedene Toene auf einem Schirm sind fuer die Kontrast-Messung
   * der ergiebigste Fall des Moduls: ein Ton, der knapp danebenliegt, faellt
   * nur da auf, wo er auch wirklich steht.
   */
  'entdecken/uebersicht': {
    deck: '8',
    modus: 'ansicht',
    render: () => React.createElement(DiscoverScreen, NAV as never),
  },
  /**
   * Die Anlege-Maske (`view: 'create'`) — ein eigener Schirm im Schirm mit
   * Name, Kategorie-Wahl und Beschreibung. Innerer Zustand, kein Aufruf-Wert:
   * der Weg dorthin ist derselbe Knopf, den auch der Nutzer drueckt.
   */
  'entdecken/anlegen': {
    deck: '8',
    modus: 'ansicht',
    open: ['button:has-text("Neues Connect-Haus erstellen")'],
    render: () => React.createElement(DiscoverScreen, NAV as never),
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  /**
   * Das Konto-Menue am Avatar — Profil, QR-Code, Einstellungen, Hilfe.
   *
   * Der Kopf haengt es ueber den gemeinsamen Menue-Baustein (0.1.33) an den
   * Dokument-Rumpf; gemessen wird die aufgeklappte Ebene, nicht der Kopf.
   * Ausloeser ist der Avatar selbst — er IST der Knopf (0.1.1), ein zweites
   * Kopf-Menue gibt es nicht.
   *
   * Es ist die EINZIGE Portal-Ebene dieses Moduls. Der Fall steht trotzdem hier
   * und nicht nur einmal app-weit: `AppHeader` baut die Liste aus den Konto-
   * Wegen PLUS den Seiten-Aktionen des jeweiligen Schirms zusammen. Entdecken
   * gibt heute keine mit — kommt hier je eine dazu, wird sie ab diesem Tag
   * gemessen, ohne dass jemand daran denken muss.
   */
  'entdecken/kopf-menue': {
    deck: '8',
    open: ['[aria-label="Menü"]'],
    render: () => React.createElement(DiscoverScreen, NAV as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
