/**
 * Faelle des UI-Standard-Pruefers — Bereich WOLKE (Modul-Deckblatt 916).
 *
 * Gemessen werden die ECHTEN Dialoge, Blaetter und Menues des Moduls, je mit
 * einem vorbereiteten Zustand, der die Oberflaeche fuellt (leere Listen messen
 * nichts). Der Grund-Bestand kommt aus `ui-standard-audit.base.ts` — hier steht
 * nur, was DIESEN Bereich betrifft. Ablauf und Regeln: `ui-standard-audit.suite.ts`.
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

export const CASES: AuditCases = {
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
        files: [
          { id: 'f1', name: 'Strandfoto.jpg', mime: 'image/png', createdAt: '2026-07-14T12:00:00.000Z', tags: ['urlaub'] },
          { id: 'f2', name: 'Sonnenuntergang.jpg', mime: 'image/png', createdAt: '2026-07-14T19:30:00.000Z' },
        ],
        mode: 'gallery',
        // Ein winziges echtes Bild — die Galerie baut daraus ihre Object-URL.
        loadBlob: async () => {
          const png = Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0));
          return new Blob([png], { type: 'image/png' });
        },
      } as never),
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
