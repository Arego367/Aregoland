/**
 * Test helper for `storage-unreadable.spec.ts` (0 App Module.md 0.1.69, 2786f) —
 * the notice „Wenn das Gerät nicht nachsehen konnte" on the real rendered
 * building block and on the real diary screen. Lives under tests/: the dev
 * server serves it, the production build never sees it. Model:
 * `storage-failure-notice.mount.ts`.
 *
 * The diary's media store is IndexedDB. `installDiaryMediaPlan` (run as an
 * init script, before any app code) puts a stand-in in front of exactly the
 * diary-media database: per media id a delay and an outcome — the rest of the
 * app keeps the browser's own IndexedDB.
 */
import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { StorageCheckNotice } from '@/app/components/MissingMediaNotice';
import DiaryScreen from '@/app/components/DiaryScreen';
import type { StorageReadFailure } from '@/app/lib/storage-read';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642y: card 12 lives in the core's cards module (card 0.134.5); the app
// opens its screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'storage-unreadable-host';

let root: Root | null = null;

function host(): HTMLElement {
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
  const el = document.createElement('div');
  el.id = HOST_ID;
  el.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--background);z-index:9999';
  document.body.appendChild(el);
  return el;
}

/** The notice with a re-check that answers after `answerMs` with `next`. */
export async function mountNotice(failure: StorageReadFailure, next: StorageReadFailure | null, answerMs: number): Promise<void> {
  await i18n.changeLanguage('de');
  function Probe() {
    const [current, setCurrent] = useState<StorageReadFailure | null>(failure);
    const [busy, setBusy] = useState(false);
    return React.createElement(StorageCheckNotice, {
      failure: current,
      question: 'Ob das Foto auf diesem Gerät liegt, konnte die App nicht nachsehen.',
      notThere: 'Das Foto liegt nicht auf diesem Gerät.',
      busy,
      onRetry: () => {
        setBusy(true);
        setTimeout(() => { setCurrent(next); setBusy(false); }, answerMs);
      },
    });
  }
  root = createRoot(host());
  root.render(React.createElement(Probe));
  await new Promise((r) => setTimeout(r, 100));
}

export interface DiaryFixtureEntry { id: string; text: string; photos: string[] }

/** The real diary screen over the given entries. */
export async function mountDiary(entries: DiaryFixtureEntry[]): Promise<void> {
  await i18n.changeLanguage('de');
  const now = new Date().toISOString();
  localStorage.setItem('aregoland_diary_entries', JSON.stringify(entries.map((e, i) => ({
    id: e.id, date: `2026-09-${String(10 + i).padStart(2, '0')}`, text: e.text, mood: null,
    photos: e.photos, voices: [], createdAt: now, updatedAt: now,
  }))));
  const noop = () => {};
  root = createRoot(host());
  root.render(React.createElement(DiaryScreen, { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop }));
  await new Promise((r) => setTimeout(r, 250));
}
