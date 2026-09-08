/**
 * Test-Harness: mountet das ECHTE `SpaceCallOverlay`.
 *
 * Gleiche Bauart und gleicher Grund wie `call-overlay-harness.ts`: aus einer
 * Spec heraus ist eine React-Komponente nicht anzufassen, und ein echter
 * Gruppen-Anruf braeuchte mehrere echte Gegenstellen samt WebRTC. Gemessen wird
 * hier der VERTRAG der Komponente — Zustand rein, Oberflaeche raus.
 *
 * Gebraucht wird er fuer EINE Zusicherung (1605o): hinter einer Vollbild-Sperre
 * richtet sich auch das Gruppen-Anruf-Fenster nach „Anruf: wer anruft". Ein
 * Gruppen-Anruf verraet dabei mehr als ein Zweier-Gespraech — nicht nur WER
 * anruft, sondern mit WEM jemand zusammen ist.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '@/i18n/i18n';
import '@/styles/index.css';
import SpaceCallOverlay from '@/app/components/SpaceCallOverlay';
import type { SpaceCallState, CallMediaType } from '@/app/lib/space-call-manager';
import {
  saveNotifContentSettings,
  loadNotifContentSettings,
  NOTIF_CONTENT_DEFAULTS,
  NOTIF_CONTENT_KEY,
} from '@/app/lib/notif-content';

const HOST_ID = 'space-call-overlay-host';

/** Die Namen, die der Prueflauf im Baum sucht — hier an EINER Stelle. */
export const HAUS_NAME = 'Familie Beispiel';
export const TEILNEHMER: Record<string, string> = {
  'dev-anna': 'Anna Beispiel',
  'dev-bert': 'Bert Beispiel',
};

export interface MountProps {
  callState?: SpaceCallState;
  mediaType?: CallMediaType;
  /** Deckt eine Vollbild-Sperre den Schirm? */
  locked?: boolean;
  /** Schalter „Anruf: wer anruft". `null` = unberuehrt (Vorgabe gilt). */
  callerName?: boolean | null;
  language?: string;
}

export interface SpaceProbe {
  mount(props: MountProps): Promise<void>;
  unmount(): void;
  /** Rueckrufe, die das Fenster ausgeloest hat. */
  events(): string[];
  /** Der sichtbare Text, zusammengezogen. */
  text(): string;
  /** Steht der Schalter wirklich so, wie der Aufbau ihn wollte? */
  settingIsSet(): boolean;
}

declare global {
  interface Window {
    __spaceCallProbe?: SpaceProbe;
  }
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let events: string[] = [];
let gewollt: boolean | null | undefined;

function cleanup() {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
}

const probe: SpaceProbe = {
  async mount(props: MountProps) {
    cleanup();
    events = [];
    await i18n.changeLanguage(props.language ?? 'de');

    gewollt = props.callerName;
    if (props.callerName === null) {
      localStorage.removeItem(NOTIF_CONTENT_KEY);
    } else if (props.callerName !== undefined) {
      saveNotifContentSettings({ ...loadNotifContentSettings(), caller_name: props.callerName });
    }

    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    root = createRoot(host);
    root.render(
      React.createElement(SpaceCallOverlay, {
        callState: props.callState ?? 'active',
        mediaType: props.mediaType ?? 'audio',
        spaceName: HAUS_NAME,
        // Ohne echte Medien-Spuren: gemessen wird, WAS dasteht, nicht das Bild.
        participants: Object.keys(TEILNEHMER).map((deviceId) => ({
          deviceId, stream: null, screenStream: null,
        })),
        localStream: null,
        localScreenStream: null,
        moderatorIds: [],
        myDeviceId: 'dev-ich',
        isScreenSharing: false,
        getDisplayName: (deviceId: string) => TEILNEHMER[deviceId] ?? deviceId,
        onLeave: () => events.push('leave'),
        onToggleMic: () => { events.push('toggleMic'); return false; },
        onToggleCamera: () => { events.push('toggleCamera'); return false; },
        onSwitchCamera: () => events.push('switchCamera'),
        onToggleScreenShare: () => events.push('toggleScreenShare'),
        onMuteRemote: (id: string) => events.push(`muteRemote:${id}`),
        onKick: (id: string) => events.push(`kick:${id}`),
        locked: props.locked ?? false,
      }),
    );
    await new Promise<void>((fertig) =>
      requestAnimationFrame(() => requestAnimationFrame(() => fertig())),
    );
  },
  unmount: cleanup,
  events: () => [...events],
  text: () => (host?.textContent ?? '').replace(/\s+/g, ' ').trim(),
  settingIsSet() {
    if (gewollt === undefined) return true;
    if (gewollt === null) {
      return (
        localStorage.getItem(NOTIF_CONTENT_KEY) === null &&
        loadNotifContentSettings().caller_name === NOTIF_CONTENT_DEFAULTS.caller_name
      );
    }
    return loadNotifContentSettings().caller_name === gewollt;
  },
};

window.__spaceCallProbe = probe;
export default probe;
