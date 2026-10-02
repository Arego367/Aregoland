/**
 * Test-Helfer zu `held-back-card.spec.ts` (2757, 0.1.72). Gemountet wird die
 * ECHTE Karte „Beim Verbinden zurückgelassen" mit einer Wahl, die schon steht —
 * wie nach einer Kopplung, bei der Tagebuch und Kreise abgewählt wurden und der
 * Zeitraum 30 Tage war. Vorbild: `restore-choice-dialog.mount.ts`.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import HeldBackCard from '@/app/components/settings/HeldBackCard';
import i18n from '@/i18n/i18n';
import { beginRestoreChoice, completeRestore, getRestorePhase, loadRestoreChoice, saveRestoreChoice } from '@/app/lib/restore-choice';

export const HOST_ID = 'held-back-host';

export interface MountOptions {
  /** Namen der Geschwister, die sich gerade melden. */
  siblings: string[];
  /** Die Gruppen, die beim Verbinden angehakt blieben. */
  groups?: string[];
  days?: number | null;
}

export async function mountHeldBack(opts: MountOptions): Promise<void> {
  for (const key of ['aregoland_restore_phase', 'aregoland_restore_choice', 'aregoland_restore_offers', 'aregoland_restore_floor', 'aregoland_sync_peer_seq']) {
    localStorage.removeItem(key);
  }
  localStorage.setItem('aregoland_sync_peer_seq', JSON.stringify({ 'handy-1': 42 }));
  beginRestoreChoice();
  saveRestoreChoice(opts.groups ?? ['calendar'], opts.days === undefined ? 30 : opts.days);
  completeRestore();
  await i18n.changeLanguage('de');

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  const t = (key: string, o?: Record<string, unknown>) => i18n.t(key, o) as string;
  createRoot(host).render(React.createElement(HeldBackCard, { t, siblingsOnline: opts.siblings }));
  await new Promise(resolve => setTimeout(resolve, 80));
}

/** Eine Zustands-Antwort eines Geschwisters ist ganz übernommen (wie `applyState`). */
export function answerArrives(): void {
  completeRestore();
}

export function readState(): { phase: string; groups: string[]; fetching: string[]; peerSeq: string | null } {
  const choice = loadRestoreChoice();
  return {
    phase: getRestorePhase(),
    groups: choice?.groups ?? [],
    fetching: choice?.fetching ?? [],
    peerSeq: localStorage.getItem('aregoland_sync_peer_seq'),
  };
}
