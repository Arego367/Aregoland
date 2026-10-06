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
import i18n from '@/i18n/i18n';
// Dieselbe Stil-Wurzel, die auch main.tsx laedt (Tailwind + theme.css). Ohne sie
// haetten die Knoepfe keine Groesse — die Touch-Ziel-Pruefung (EAA, >= 44 px) misst
// die ECHTEN Klassen des Overlays, nicht nackte Knoepfe.
import '@/styles/index.css';
import CallOverlay, { type CallState, type CallType } from '@/app/components/CallOverlay';
import {
  saveNotifContentSettings,
  loadNotifContentSettings,
  NOTIF_CONTENT_DEFAULTS,
  NOTIF_CONTENT_KEY,
} from '@/app/lib/notif-content';

/** Container, in den das Overlay gemountet wird. */
const HOST_ID = 'call-overlay-host';

/**
 * Ein winziges, gueltiges Bild als Daten-URI. Es muss WIRKLICH laden — ein
 * kaputtes oder leeres `src` laesst `ImageWithFallback` auf seinen Platzhalter
 * umschalten, und dann gibt es kein `<img>` mehr im Baum.
 */
const AVATAR_DATEN_URI =
  'data:image/svg+xml;base64,' +
  btoa('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#888"/></svg>');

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
  /** Deckt eine Vollbild-Sperre den Schirm (1605o)? */
  locked?: boolean;
  /**
   * Ein ECHTES Avatar-Bild mitgeben. Ohne das gibt es nie ein `<img>`: bei
   * leerem `src` schlaegt `ImageWithFallback` sofort auf seinen Platzhalter um
   * (ein `<svg>`), und eine Pruefung „kein Bild da" waere trivial wahr — sie
   * bestuende auch dann, wenn der Riegel gar nichts tut. Gemessen: mit leerem
   * Avatar blieb der Mutant „Bild trotz verborgenem Namen" 5 von 5 GRUEN.
   */
  withAvatar?: boolean;
  /**
   * Schalter „Anruf: wer anruft" — nur noetig, wenn `locked` gesetzt ist.
   *   true/false — ueber den echten Speicher-Weg gesetzt.
   *   null       — UNBERUEHRT: Eintrag weggeraeumt, es gilt die Vorgabe (AN).
   * Ganz weggelassen heisst: der Pruefstand ruehrt den Schalter nicht an.
   */
  callerName?: boolean | null;
  /** Sprache vor dem Mounten setzen — belegt, dass die Labels aus i18n stammen. */
  language?: string;
}

export interface OverlayProbe {
  mount(props: MountProps): Promise<void>;
  /**
   * 2958im: change the call state of the MOUNTED overlay (same instance, as in
   * a real call: incoming -> active). A fresh mount would hide state carried
   * over from the earlier phase.
   */
  setCallState(callState: CallState): Promise<void>;
  unmount(): void;
  /** Rueckrufe, die das Overlay ausgeloest hat — in Reihenfolge. */
  events(): string[];
  /** Liegt GENAU der uebergebene Remote-Stream am <video>? (CallOverlay bindet ihn per srcObject.) */
  remoteStreamBound(): boolean;
  /** Der sichtbare Text des Overlays, zusammengezogen. */
  text(): string;
  /** Steht der Schalter wirklich so, wie der Aufbau ihn wollte? */
  settingIsSet(): boolean;
  /** Liegt ein echtes Avatar-Bild im Overlay? (Ohne Namen darf keins dastehen.) */
  hasAvatarImage(): boolean;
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
let gewollt: boolean | null | undefined;
let renderWith: ((callState: CallState) => void) | null = null;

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
  renderWith = null;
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

    // Schalter „Anruf: wer anruft" ueber den Weg der Einstellungs-Seite setzen,
    // nicht ueber den rohen Schluessel. `null` heisst: Eintrag WEGRAEUMEN, dann
    // greift die Vorgabe — der haeufigste Zustand ueberhaupt und der einzige, den
    // ein Aufbau, der immer schreibt, nie zu Gesicht bekommt.
    gewollt = props.callerName;
    if (props.callerName === null) {
      localStorage.removeItem(NOTIF_CONTENT_KEY);
    } else if (props.callerName !== undefined) {
      saveNotifContentSettings({ ...loadNotifContentSettings(), caller_name: props.callerName });
    }

    // Video-Spur nur, wo der Anruf sie haette: das Overlay entscheidet ueber
    // getVideoTracks(), ein Audio-Anruf mit Kamera-Spur waere kein echter Fall.
    if (props.withLocalStream) localStream = await realStream(props.callType === 'video');
    if (props.withRemoteStream) remoteStream = await realStream(props.callType === 'video');

    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    root = createRoot(host);

    renderWith = (callState: CallState) => root?.render(
      React.createElement(CallOverlay, {
        callState,
        callType: props.callType,
        contactName: props.contactName ?? 'Test Partner',
        contactAvatar: props.withAvatar ? AVATAR_DATEN_URI : '',
        onAccept: () => events.push('accept'),
        onReject: () => events.push('reject'),
        onHangup: () => events.push('hangup'),
        localStream,
        remoteStream,
        cameraUnavailable: props.cameraUnavailable,
        onAddParticipant: props.withAddParticipant ? () => events.push('addParticipant') : undefined,
        locked: props.locked ?? false,
      }),
    );
    renderWith(props.callState);

    // Zwei Bilder abwarten: React committet, dann laufen die Effekte
    // (srcObject-Bindung, Timer-Start). Ohne das misst die Spec den Zustand
    // VOR den Effekten.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  },

  async setCallState(callState: CallState) {
    renderWith?.(callState);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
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

  // Der Platzhalter ist ein Symbol, kein <img>. Gefragt wird darum nach einem
  // echten Bild — ein Gesicht sagt dasselbe wie ein Name, und ein Riegel, der
  // nur die Ueberschrift leert, saehe von aussen wie Schutz aus und waere keiner.
  hasAvatarImage: () => !!document.querySelector(`#${HOST_ID} img`),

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
