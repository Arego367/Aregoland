/**
 * Test-Helfer zu `link-safety-settings.spec.ts` (Aufgabe 866). Liegt bewusst
 * unter tests/ (nicht src/), wird aber vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein. Vorbild: `app-lock-settings.mount.ts`.
 *
 * Der Netz-Abruf wird ersetzt: der Test soll das GERÜST prüfen (Schalter →
 * Laden → Ablage → Anzeige → Löschen), nicht die Erreichbarkeit fremder Server.
 * Ein Test, der wirklich ein paar MB bei GitHub zieht, wäre langsam, wackelig
 * und würde bei jedem Lauf fremde Last erzeugen.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import SecuritySettingsTab from '@/app/components/settings/SecuritySettingsTab';
import i18n from '@/i18n/i18n';
import { LINK_SAFETY_SOURCES, downloadLinkSafetyLists } from '@/app/lib/link-safety-lists';
import { whenCards } from '@/app/lib/core/app-core';

export const HOST_ID = 'link-safety-settings-host';

export interface MountOptions {
  language: string;
  /** Schalter „Links auf Gefahren prüfen" startet an. */
  enabled?: boolean;
  /** Wie der Listen-Abruf ausgeht. */
  fetchOutcome?: 'ok' | 'fail';
  /** Listen vorab laden (Zustand „liegt schon da"). */
  withLists?: boolean;
  /** Bestand künstlich altern lassen (866c), Alter in Tagen. */
  ageDays?: number;
}

/** Attrappen-Listen — klein, aber im Format der echten Quellen. */
const FAKE_LISTS: Record<string, string> = {
  'phishing-database': [
    'boese-eins.example',
    'boese-zwei.example',
    'phish.beispiel.de',
  ].join('\n'),
  urlhaus: [
    '# Title: Online Malicious Domains Blocklist',
    '# Updated: 2026-07-28T12:10:08Z',
    'schad.example',
    '203.0.113.7',
  ].join('\n'),
};

/** Jede Adresse, nach der die Seite gefragt hat — auch die, die nicht kommen sollen. */
const fetched: string[] = [];

export function getFetchedUrls(): string[] {
  return [...fetched];
}

/**
 * `fetch` durch die Attrappe ersetzen und dabei alles mitschreiben. Nur die zwei
 * Listen-Adressen werden nachgebildet; alles andere (die laufende App im
 * Hintergrund) geht unverändert durch, sonst zerschösse der Test die Seite.
 *
 * Die Attrappe setzt auch `content-length`, damit der Zweig „echte Übertragungs-
 * Größe aus dem Kopf" mitläuft und nicht nur der Ersatz über die entpackten Bytes.
 */
function installFetch(outcome: 'ok' | 'fail'): void {
  const original = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    fetched.push(url);
    const source = LINK_SAFETY_SOURCES.find(s => s.url === url);
    if (!source) return original(input, init);
    if (outcome === 'fail') return Promise.reject(new Error('kein Netz im Test'));
    const body = FAKE_LISTS[source.id] ?? '';
    return Promise.resolve(
      new Response(body, {
        status: 200,
        headers: { 'content-length': String(body.length) },
      }),
    );
  }) as typeof fetch;
}

/** Alles wegräumen, was ein vorheriger Lauf liegen gelassen hat. */
async function resetState(): Promise<void> {
  localStorage.removeItem('aregoland_link_safety');
  localStorage.removeItem('aregoland_link_safety_lists');
  await new Promise<void>(resolve => {
    const req = indexedDB.deleteDatabase('aregoland-link-safety');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

export async function mountLinkSafetySettings(opts: MountOptions): Promise<void> {
  // 3642t: Schalter und Listen liegen im Karten-Modul des Kerns. Die App zeigt
  // die Einstellungen erst, wenn es steht (SCREEN_CHUNKS.settings) — hier ebenso.
  await whenCards();
  await resetState();
  if (opts.enabled) localStorage.setItem('aregoland_link_safety', '1');
  fetched.length = 0;
  installFetch(opts.fetchOutcome ?? 'ok');

  if (opts.withLists) await downloadLinkSafetyLists();
  if (opts.withLists && opts.ageDays) {
    const raw = localStorage.getItem('aregoland_link_safety_lists');
    if (raw) {
      const back = opts.ageDays * 24 * 60 * 60 * 1000;
      const aged = (JSON.parse(raw) as { fetchedAt: number }[]).map(entry => ({
        ...entry,
        fetchedAt: entry.fetchedAt - back,
      }));
      localStorage.setItem('aregoland_link_safety_lists', JSON.stringify(aged));
    }
  }

  await i18n.changeLanguage(opts.language);

  // Die echte App aus dem Weg räumen: sonst hängt die Seite unter ihr und liegt
  // außerhalb des sichtbaren Bereichs — Playwright kann dann nicht klicken.
  // Ausblenden statt entfernen, damit die laufende App nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  // Die Seite ist ein Vollbild-Layout (flex h-full) und braucht darum eine Höhe.
  // GENAU das Fenster, nicht mehr: bei einer festen 900-px-Höhe ragt der untere
  // Teil der Seite unter den Fensterrand, und Playwright scrollt zwar den
  // inneren Bereich, bekommt eine tiefstehende Karte aber nie ins Bild
  // („element is outside of the viewport"). Genau daran starb dieser Test, als
  // die Sicherheits-Seite mit 1011b um drei Karten länger wurde — an der Länge
  // der Seite, nicht an der Sache, die hier gemessen wird.
  host.style.height = '100vh';
  document.body.appendChild(host);

  const noop = () => {};
  createRoot(host).render(
    React.createElement(SecuritySettingsTab, {
      t: ((key: string, o?: Record<string, unknown>) => i18n.t(key, o) as string),
      onBack: noop,
      onOpenProfile: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
      onOpenSearch: noop,
    }),
  );
  await new Promise(resolve => setTimeout(resolve, 60));
}

/** Was liegt nach dem Laden wirklich auf dem Gerät? (Ablage, nicht Anzeige.) */
export async function readStoredLists(): Promise<{ ids: string[]; totalSlots: number }> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('aregoland-link-safety');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    if (!db.objectStoreNames.contains('lists')) return { ids: [], totalSlots: 0 };
    const rows = await new Promise<{ id: string; table: Uint32Array }[]>((resolve, reject) => {
      const tx = db.transaction('lists', 'readonly');
      const req = tx.objectStore('lists').getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });
    return {
      ids: rows.map(r => r.id).sort(),
      totalSlots: rows.reduce((n, r) => n + (r.table?.length ?? 0), 0),
    };
  } finally {
    db.close();
  }
}
