/**
 * Faelle des UI-Standard-Pruefers — Bereich WOLKE (Modul-Deckblatt 916).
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

import CloudScreen from '@/app/components/CloudScreen';
import FileTagsSheet from '@/app/components/FileTagsSheet';
import FileVersionsSheet from '@/app/components/FileVersionsSheet';
import FolderOffloadSheet from '@/app/components/FolderOffloadSheet';
import { ProviderChainSheet } from '@/app/components/ProviderChainSheet';
import { CloudProviderSettingsSheet } from '@/app/components/CloudProviderSettingsSheet';
import { CloudFolderGalleryView } from '@/app/components/CloudFolderGalleryView';

import { makeCaseApi, IDENTITY, NAV, NOOP, type AuditCases } from './ui-standard-audit.base';

/** 1x1-Pixel-PNG — reicht der Galerie als echter Bild-Inhalt. */
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const VERSIONS = [
  { id: 'v3', size_bytes: 2_400_000, created_at: '2026-03-04T10:00:00.000Z', archived_at: '', is_current: true },
  { id: 'v2', size_bytes: 2_100_000, created_at: '2026-02-28T10:00:00.000Z', archived_at: '2026-03-04T10:00:00.000Z', is_current: false },
  { id: 'v1', size_bytes: 1_800_000, created_at: '2026-02-20T10:00:00.000Z', archived_at: '2026-02-28T10:00:00.000Z', is_current: false },
];

/** Die Bild-Kacheln der Galerie — zweimal gebraucht, einmal geschrieben. */
const GALERIE_DATEIEN = [
  { id: 'f1', name: 'Strandfoto.jpg', mime: 'image/png', createdAt: '2026-07-14T12:00:00.000Z', tags: ['urlaub'] },
  { id: 'f2', name: 'Sonnenuntergang.jpg', mime: 'image/png', createdAt: '2026-07-14T19:30:00.000Z' },
];

/** Ein winziges echtes Bild — die Galerie baut daraus ihre Object-URL. */
async function ladeBild(): Promise<Blob> {
  const png = Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0));
  return new Blob([png], { type: 'image/png' });
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Der Datei-Schirm selbst — Pfadleiste, Werkzeug-Zeile, Ordner- und
   * Datei-Liste. Bis 1172 stand davon nichts in einer Messung: der Bereich
   * kannte nur seine acht Portal-Faelle.
   *
   * Ohne Server bleibt die Liste leer; gemessen wird dann der Leer-Zustand
   * samt Kopf und Werkzeugen. Das ist keine Notloesung, sondern genau der
   * Schirm, den ein frisches Konto sieht — und er war nie vermessen.
   */
  'wolke/uebersicht': {
    deck: '916',
    modus: 'ansicht',
    render: () => React.createElement(CloudScreen, NAV as never),
  },
  /**
   * Die Geraete-Verwaltung (`nestView: 'home'`) — der Schirm, auf dem die
   * Geraete des Kontos stehen. Erreichbar ueber „Mein Konto -> Geraete"; er
   * gehoert zu diesem Modul, nicht zu `konto`.
   */
  'wolke/geraete': {
    deck: '916',
    modus: 'ansicht',
    render: () =>
      React.createElement(CloudScreen, { ...NAV, initialNestView: 'home' } as never),
  },
  /**
   * Die Galerie als ANSICHT — das Kachel-Raster selbst. Der Portal-Fall
   * daneben misst nur das Vollbild darueber; das Raster mit seinen Kacheln,
   * Schildchen und Namen war nie vermessen.
   */
  'wolke/galerie-ansicht': {
    deck: '916',
    modus: 'ansicht',
    render: () =>
      React.createElement(CloudFolderGalleryView, {
        files: GALERIE_DATEIEN,
        mode: 'gallery',
        loadBlob: ladeBild,
      } as never),
  },
  /**
   * Die VIDEO-Form desselben Rasters (`mode: 'video-gallery'`) — die zweite und
   * einzige andere Form, die der Baustein kennt. Sie zeichnet ihre Kacheln
   * anders (Abspiel-Marke, Dauer) und war darum ungemessen.
   *
   * Die Eigenschaften gehen als `as never` hinein, und das ist hier eine Falle,
   * die einmal zugeschnappt ist: ein erfundenes `mode: 'list'` faellt beim
   * Uebersetzen NICHT auf, der Baustein behandelt es wie „nicht Video" — der
   * Fall mass dann stumm dasselbe wie der darueber. Was ein Fall hineingibt,
   * muss also am Typ des Bausteins nachgesehen sein (`GalleryMode`), nicht
   * geraten.
   */
  'wolke/galerie-video': {
    deck: '916',
    modus: 'ansicht',
    render: () =>
      React.createElement(CloudFolderGalleryView, {
        files: [
          { id: 'v1', name: 'Strandtag.mp4', mime: 'video/mp4', createdAt: '2026-07-14T12:00:00.000Z', tags: ['urlaub'] },
          { id: 'v2', name: 'Wellen.mp4', mime: 'video/mp4', createdAt: '2026-07-14T19:30:00.000Z' },
        ],
        mode: 'video-gallery',
        loadBlob: ladeBild,
      } as never),
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  'wolke/neuer-ordner': {
    deck: '916',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Neuer Ordner")'],
    render: () => React.createElement(CloudScreen, NAV as never),
  },
  'wolke/anbieter-verwalten': {
    deck: '916',
    render: () =>
      React.createElement(CloudProviderSettingsSheet, {
        open: true,
        owner: IDENTITY.deviceId,
        signingKey: null,
        onClose: NOOP,
      } as never),
  },
  'wolke/schildchen-blatt': {
    deck: '916',
    render: () =>
      React.createElement(FileTagsSheet, {
        open: true,
        fileName: 'Urlaubsbilder-2026.zip',
        initialTags: ['urlaub', 'familie'],
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onSave: NOOP,
      } as never),
  },
  'wolke/versionen-blatt': {
    deck: '916',
    render: () =>
      React.createElement(FileVersionsSheet, {
        open: true,
        fileName: 'Steuererklaerung.pdf',
        versions: VERSIONS,
        retention: { mode: 'count', value: 5, source: 'default' },
        fileRetentionMode: null,
        fileRetentionValue: null,
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onRestore: NOOP,
        onDelete: NOOP,
        onChangeRetention: NOOP,
        onUploadNewVersion: NOOP,
      } as never),
  },
  'wolke/auslagern-blatt': {
    deck: '916',
    render: () =>
      React.createElement(FolderOffloadSheet, {
        open: true,
        folderName: 'Fotos',
        initialFilter: { kinds: ['image'], extensions: ['raw', 'heic'] },
        hasProvider: true,
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onSave: NOOP,
      } as never),
  },
  'wolke/anbieter-kette': {
    deck: '916',
    render: () =>
      React.createElement(ProviderChainSheet, {
        open: true,
        folderName: 'Fotos',
        chain: [
          { position: 0, provider: 'nextcloud', config: { url: 'https://wolke.example.org' } },
          { position: 1, provider: 's3', config: { bucket: 'aregoland-test' } },
        ],
        acceptedProviders: ['nextcloud', 's3', 'onedrive', 'google-drive'],
        busy: false,
        errorMessage: null,
        onClose: NOOP,
        onSave: NOOP,
      } as never),
  },
  'wolke/galerie': {
    deck: '916',
    // Antippen einer Kachel oeffnet das Vollbild (CenteredDialog).
    open: ['[aria-label="Bild Strandfoto.jpg ansehen"]'],
    render: () =>
      React.createElement(CloudFolderGalleryView, {
        files: GALERIE_DATEIEN,
        mode: 'gallery',
        loadBlob: ladeBild,
      } as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
