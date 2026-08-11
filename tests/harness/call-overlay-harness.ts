/**
 * Test-Harness: mountet das ECHTE CallOverlay.
 *
 * Warum es das gibt: Die Anruf-UI liess sich aus einer Spec heraus nicht
 * anfassen. Ein `import('react')` in `page.evaluate` scheitert („Failed to
 * resolve module specifier 'react'") — roher Browser-Code laeuft nicht durch
 * Vites Import-Aufloesung. Genau daran starben die Vorgaenger dieser Datei: statt
 * die Komponente zu laden, bauten sie das Overlay per `document.createElement`
 * von Hand nach und prueften ihr eigenes Handwerk zurueck. CallOverlay.tsx war in
 * keinem Test geladen — man konnte die Datei loeschen, alles blieb gruen.
 *
 * Dieses Modul liegt unter tests/ und wird vom Vite-Dev-Server ausgeliefert und
 * transformiert (Vite-Root = Projekt-Wurzel). Damit loesen `react`, `@/...` und
 * die i18n-JSONs hier genauso auf wie im App-Code — die Spec importiert nur noch
 * `/tests/harness/call-overlay-harness.ts` und bekommt die ECHTE Komponente.
 * Nichts davon landet je im Produktiv-Bundle: den Pfad kennt nur der Dev-Server,
 * und Tests laufen ausschliesslich gegen den.
 *
 * Bewusst KEIN neues Fremd-Paket (kein @playwright/experimental-ct-react): React,
 * react-dom und der Dev-Server liegen ohnehin im Projekt.
 *
 * Geprueft wird damit der Vertrag der Komponente — Zustand rein, Oberflaeche
 * raus. NICHT geprueft ist die Verdrahtung darueber (ChatScreen haelt den
 * CallOrchestrator in einem useRef; von aussen kaeme man da nur ueber einen
 * React-Fiber-Griff ran, der bei jedem Umbau bricht).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '@/i18n/i18n';
import i18n from 'i18next';
// Dieselbe Stil-Wurzel, die auch main.tsx laedt (Tailwind + theme.css). Ohne sie
// haetten die Knoepfe keine Groesse — die Touch-Ziel-Pruefung (EAA, >= 44 px) misst
// die ECHTEN Klassen des Overlays, nicht nackte Knoepfe.
import '@/styles/index.css';
import CallOverlay, { type CallState, type CallType } from '@/app/components/CallOverlay';

/** Container, in den das Overlay gemountet wird. */
const HOST_ID = 'call-overlay-host';

export interface MountProps {
  callState: CallState;
  callType: CallType;
  contactName?: string;
  cameraUnavailable?: boolean;
  /** Echter Kamera-/Mikrofon-Stream (Chromium-Fake-Geraete) als lokaler Stream. */
  withLocalStream?: boolean;
  /** Echter Stream als Gegenseiten-Bild — traegt Bild UND Ton wie im Anruf. */
  withRemoteStream?: boolean;
  /** Schaltet den „Teilnehmer hinzufuegen"-Knopf frei (nur im aktiven Anruf). */
  withAddParticipant?: boolean;
  /** Sprache vor dem Mounten setzen — belegt, dass die Labels aus i18n stammen. */
  language?: string;
}

export interface OverlayProbe {
  mount(props: MountProps): Promise<void>;
  unmount(): void;
  /** Rueckrufe, die das Overlay ausgeloest hat — in Reihenfolge. */
  events(): string[];
  /** Liegt GENAU der uebergebene Remote-Stream am <video>? (CallOverlay bindet ihn per srcObject.) */
  remoteStreamBound(): boolean;
  /**
   * Ist die lokale Mikrofon-Spur an? CallOverlay.toggleMute schaltet `track.enabled`
   * — daran haengt, ob die Gegenseite wirklich nichts mehr hoert. Ohne diesen Blick
   * belegte ein Stummschalt-Test nur den Wechsel der Aufschrift.
   */
  localAudioEnabled(): boolean | null;
}

declare global {
  interface Window {
    __overlayProbe?: OverlayProbe;
  }
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let events: string[] = [];
let localStream: MediaStream | null = null;
let remoteStream: MediaStream | null = null;

/**
 * Echter MediaStream aus den Chromium-Fake-Geraeten (playwright.config.ts:
 * --use-fake-device-for-media-stream). Kein Canvas-Nachbau: so traegt der Stream
 * dieselben Track-Eigenschaften wie im echten Anruf — genau die liest CallOverlay
 * aus (`getVideoTracks()`, `readyState === 'live'`, `enabled`).
 */
async function realStream(video: boolean): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: true, video });
}

function stopStream(s: MediaStream | null) {
  s?.getTracks().forEach((t) => t.stop());
}

function cleanup() {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  stopStream(localStream);
  stopStream(remoteStream);
  localStream = null;
  remoteStream = null;
}

const probe: OverlayProbe = {
  async mount(props: MountProps) {
    cleanup();
    events = [];

    // Card 0.31: Ohne Wahl startet die App ohne Sprachdatei — der Prüfstand
    // misst deutsche Beschriftungen, also ist Deutsch der Standard hier.
    await i18n.changeLanguage(props.language ?? 'de');

    // Video-Spur nur, wo der Anruf sie haette: das Overlay entscheidet ueber
    // getVideoTracks(), ein Audio-Anruf mit Kamera-Spur waere kein echter Fall.
    if (props.withLocalStream) localStream = await realStream(props.callType === 'video');
    if (props.withRemoteStream) remoteStream = await realStream(props.callType === 'video');

    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    root = createRoot(host);

    root.render(
      React.createElement(CallOverlay, {
        callState: props.callState,
        callType: props.callType,
        contactName: props.contactName ?? 'Test Partner',
        contactAvatar: '',
        onAccept: () => events.push('accept'),
        onReject: () => events.push('reject'),
        onHangup: () => events.push('hangup'),
        localStream,
        remoteStream,
        cameraUnavailable: props.cameraUnavailable,
        onAddParticipant: props.withAddParticipant ? () => events.push('addParticipant') : undefined,
      }),
    );

    // Zwei Bilder abwarten: React committet, dann laufen die Effekte
    // (srcObject-Bindung, Timer-Start). Ohne das misst die Spec den Zustand
    // VOR den Effekten.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  },

  unmount: cleanup,

  events: () => [...events],

  remoteStreamBound() {
    const el = document.querySelector<HTMLVideoElement>(`#${HOST_ID} video`);
    // Identitaets-Vergleich, nicht „irgendein Stream": nur so belegt der Test,
    // dass GENAU der uebergebene Stream durchgereicht wurde.
    return !!el && !!remoteStream && el.srcObject === remoteStream;
  },

  localAudioEnabled() {
    const track = localStream?.getAudioTracks()[0];
    return track ? track.enabled : null;
  },
};

window.__overlayProbe = probe;

export default probe;
