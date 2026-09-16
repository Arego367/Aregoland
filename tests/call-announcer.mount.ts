/**
 * Test-Helfer zu `call-announcer.spec.ts` (Deckblatt 1745at, Card 0.1.64).
 *
 * Nachgestellt wird die Lage in der App: die Ansage-Stelle `CallAnnouncer` steht
 * an der Wurzel, das Anruf-Fenster `CallOverlay` wird erst eingehängt, wenn der
 * Anruf beginnt — genau wie in `ChatScreen` und `App.tsx`. Gemessen wird am
 * DOM, ob der Anruf-Text in einer Live-Region landet, die VORHER schon stand.
 *
 * `mitAnsager: false` ist die Eichung: ohne die stehende Stelle muss dieselbe
 * Messung „nicht angesagt" sagen. So sah es vor 1745at aus — der einzige
 * Ansage-Bereich saß im Fenster und kam mit ihm herein.
 */
import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';

import CallAnnouncer from '@/app/components/CallAnnouncer';
import CallOverlay, { type CallState, type CallType } from '@/app/components/CallOverlay';
import SpaceCallOverlay from '@/app/components/SpaceCallOverlay';
import type { SpaceCallState } from '@/app/lib/space-call-manager';
import { NOTIF_CONTENT_KEY, loadNotifContentSettings, saveNotifContentSettings } from '@/app/lib/notif-content';
import de from '@/i18n/locales/de.json';

const HOST_ID = 'call-announcer-host';
const MARKE = 'data-probe1745at';
const SEL = '[role="status"],[role="alert"],[aria-live]';
export const NAME = 'Anna Prüfanruf';
/** Der Gruppen- bzw. Hausname im Gruppenanruf (1745ay). */
export const GRUPPE = 'Haus Prüfgruppe';
const C = (de as { call: Record<string, string> }).call;
const G = (de as { spaceCall: Record<string, string> }).spaceCall;
export const TEXTE = {
  incomingAudio: C.incomingAudio,
  incomingVideo: C.incomingVideo,
  dialing: C.dialing,
  connecting: C.connecting,
  groupJoining: G.joining,
  groupJoined: G.joined,
  groupLeaving: G.leaving,
};

let root: Root | null = null;
let setzen: ((s: CallState) => void) | null = null;
let setzenGruppe: ((s: SpaceCallState) => void) | null = null;

const nichts = () => {};

function Wirt({ mitAnsager, locked, callType }: { mitAnsager: boolean; locked: boolean; callType: CallType }) {
  const [state, setState] = useState<CallState>('idle');
  const [gruppe, setGruppe] = useState<SpaceCallState>('idle');
  setzen = (s) => flushSync(() => setState(s));
  setzenGruppe = (s) => flushSync(() => setGruppe(s));
  return React.createElement(
    React.Fragment,
    null,
    mitAnsager ? React.createElement(CallAnnouncer, { locked }) : null,
    // Wie in App.tsx: das Gruppen-Fenster kommt erst mit dem Gruppenanruf.
    gruppe !== 'idle'
      ? React.createElement(SpaceCallOverlay, {
          callState: gruppe,
          mediaType: 'audio',
          spaceName: GRUPPE,
          participants: [],
          localStream: null,
          localScreenStream: null,
          moderatorIds: [],
          myDeviceId: 'ich',
          isScreenSharing: false,
          getDisplayName: (id: string) => id,
          onLeave: nichts,
          onToggleMic: () => true,
          onToggleCamera: () => true,
          onSwitchCamera: nichts,
          onToggleScreenShare: nichts,
          onMuteRemote: nichts,
          onKick: nichts,
          locked,
        })
      : null,
    // Wie in ChatScreen: das Fenster kommt erst mit dem Anruf.
    state !== 'idle'
      ? React.createElement(CallOverlay, {
          callState: state,
          callType,
          contactName: NAME,
          contactAvatar: '',
          onAccept: () => {},
          onReject: () => {},
          onHangup: () => {},
          localStream: null,
          remoteStream: null,
          soundEnabled: false,
          locked,
          instant: true,
        })
      : null,
  );
}

function host(): HTMLElement {
  return document.getElementById(HOST_ID) as HTMLElement;
}

export async function aufbauen(p: { mitAnsager: boolean; locked: boolean; namenErlaubt: boolean; callType?: CallType }): Promise<number> {
  abraeumen();
  if (p.namenErlaubt) saveNotifContentSettings({ ...loadNotifContentSettings(), caller_name: true });
  else localStorage.removeItem(NOTIF_CONTENT_KEY);
  const el = document.createElement('div');
  el.id = HOST_ID;
  document.body.appendChild(el);
  root = createRoot(el);
  flushSync(() => root!.render(React.createElement(Wirt, { mitAnsager: p.mitAnsager, locked: p.locked, callType: p.callType ?? 'audio' })));
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  const regionen = host().querySelectorAll(SEL);
  regionen.forEach((r) => r.setAttribute(MARKE, '1'));
  return regionen.length;
}

/** Den Anruf mitten in der Sitzung beginnen bzw. weiterschalten. */
export async function zustand(s: CallState): Promise<void> {
  setzen?.(s);
  // Der Effekt im Fenster meldet nach dem Zeichnen; bis der Ansager neu gezeichnet
  // hat, auf den Baum warten statt eine feste Zeit zu raten.
  for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
}

/** Den Gruppenanruf mitten in der Sitzung beginnen bzw. weiterschalten (1745ay). */
export async function gruppenZustand(s: SpaceCallState): Promise<void> {
  setzenGruppe?.(s);
  for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
}

/**
 * Welcher Text steht in einer Live-Region, die VOR dem Anruf schon im Baum stand
 * und ihre Rolle noch trägt — getrennt nach Rolle.
 */
export function angesagt(): { alert: string; status: string; sichtbar: string } {
  const lesen = (rolle: string) =>
    [...host().querySelectorAll(`[${MARKE}][role="${rolle}"]`)]
      .map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join(' | ');
  return { alert: lesen('alert'), status: lesen('status'), sichtbar: (host().textContent ?? '').replace(/\s+/g, ' ') };
}

export function abraeumen(): void {
  if (root) { flushSync(() => root!.unmount()); root = null; }
  setzen = null;
  setzenGruppe = null;
  document.getElementById(HOST_ID)?.remove();
  localStorage.removeItem(NOTIF_CONTENT_KEY);
}
