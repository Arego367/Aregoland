/**
 * Test-Helfer zu `link-safety-check.spec.ts` (Aufgabe 866b) — rendert die
 * zentrale Link-Fläche {@link ContentLink} mit einer gelisteten und einer
 * harmlosen Adresse nebeneinander.
 *
 * Die Listen werden über den ECHTEN Weg gefüllt (`downloadLinkSafetyLists` mit
 * Attrappen-Antwort), damit auch Ablage und Wieder-Einlesen mitlaufen — ein Test,
 * der das Feld von Hand in den Speicher schiebt, prüft die halbe Kette nicht.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import ContentLink from '@/app/components/ContentLink';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { LINK_SAFETY_SOURCES, downloadLinkSafetyLists } from '@/app/lib/link-safety-lists';
import { resetLinkSafetyRefreshAsk } from '@/app/hooks/use-link-safety';

export const HOST_ID = 'link-safety-check-host';
/** Eigener Toast-Host: der der echten App liegt im ausgeblendeten Wurzel-Knoten. */
export const TOAST_HOST_ID = 'link-safety-check-toast-host';

/** Die gelistete Adresse aus der Attrappen-Liste. */
export const RISKY_URL = 'https://boese-eins.example/anmelden?a=1';
/** Eine Adresse auf demselben Eltern-Namen — darf NICHT mitgerissen werden. */
export const SIBLING_URL = 'https://harmlos.example/seite';
/** Ganz normale Adresse. */
export const SAFE_URL = 'https://tagesschau.de/inland';

const FAKE_LISTS: Record<string, string> = {
  'phishing-database': ['boese-eins.example', 'phish.harmlos.example'].join('\n'),
  urlhaus: ['# Title: Online Malicious Domains Blocklist', 'schad.example'].join('\n'),
};

export interface MountOptions {
  language: string;
  /** Schalter „Links auf Gefahren prüfen". */
  safetyOn: boolean;
  /** Schalter „Links erlauben" (838). Vorgabe: an. */
  linksAllowed?: boolean;
  /** Listen wirklich laden (sonst bleibt das Gerät ohne Liste). */
  withLists?: boolean;
  /**
   * Bestand künstlich altern lassen (866c): Alter in Tagen. Die Übersicht wird
   * nach dem Laden zurückdatiert — echte Zeit lässt sich im Test nicht abwarten.
   */
  ageDays?: number;
}

/** Adressen, die über `window.open` geöffnet wurden. */
const opened: string[] = [];
export function getOpenedUrls(): string[] {
  return [...opened];
}

async function resetState(): Promise<void> {
  localStorage.removeItem('aregoland_link_safety');
  localStorage.removeItem('aregoland_link_safety_lists');
  localStorage.removeItem('aregoland_allow_links');
  await new Promise<void>(resolve => {
    const req = indexedDB.deleteDatabase('aregoland-link-safety');
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

export async function mountLinkSafetyCheck(opts: MountOptions): Promise<void> {
  await resetState();
  opened.length = 0;

  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    const source = LINK_SAFETY_SOURCES.find(s => s.url === url);
    if (!source) return originalFetch(input, init);
    return Promise.resolve(new Response(FAKE_LISTS[source.id] ?? ''));
  }) as typeof fetch;

  window.open = ((url?: string | URL) => {
    opened.push(String(url ?? ''));
    return null;
  }) as typeof window.open;

  if (opts.linksAllowed !== false) localStorage.setItem('aregoland_allow_links', '1');
  if (opts.safetyOn) localStorage.setItem('aregoland_link_safety', '1');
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
  resetLinkSafetyRefreshAsk();

  await i18n.changeLanguage(opts.language);

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  for (const id of [HOST_ID, TOAST_HOST_ID]) document.getElementById(id)?.remove();

  const toastHost = document.createElement('div');
  toastHost.id = TOAST_HOST_ID;
  document.body.appendChild(toastHost);
  createRoot(toastHost).render(React.createElement(AppToastHost));

  renderLinks();
  // Die Felder werden beim ersten Rendern nachgeladen (Effekt + Event) — kurz warten.
  await new Promise(resolve => setTimeout(resolve, 300));
}

/**
 * Nochmal rendern, OHNE Zustand oder Sitzungs-Merke zu leeren — bildet nach,
 * dass der Nutzer einen weiteren Bildschirm mit Links öffnet.
 */
export async function remountWithoutReset(): Promise<void> {
  renderLinks();
  await new Promise(resolve => setTimeout(resolve, 300));
}

function renderLinks(): void {
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(
    React.createElement(
      'div',
      { style: { padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' } },
      React.createElement(
        ContentLink,
        { key: 'risky', href: RISKY_URL, className: 'text-accent underline' },
        'gelistete Adresse',
      ),
      React.createElement(
        ContentLink,
        { key: 'sibling', href: SIBLING_URL, className: 'text-accent underline' },
        'Geschwister-Adresse',
      ),
      React.createElement(
        ContentLink,
        { key: 'safe', href: SAFE_URL, className: 'text-accent underline' },
        'harmlose Adresse',
      ),
    ),
  );
}
