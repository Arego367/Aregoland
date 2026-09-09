/**
 * Test-Harness: mountet den ECHTEN `IncomingCallBanner`.
 *
 * Gleiche Bauart und gleicher Grund wie `call-overlay-harness.ts`: aus einer
 * Spec heraus ist eine React-Komponente nicht anzufassen (`import('react')` in
 * `page.evaluate` scheitert an Vites Import-Auflösung). Dieses Modul liegt unter
 * `tests/` und wird vom Dev-Server mitgeliefert und übersetzt — `react`, `@/…`
 * und die Sprachdateien lösen hier auf wie im App-Code. Ins ausgelieferte
 * Bündel kommt nichts davon: den Pfad kennt nur der Dev-Server.
 *
 * WARUM NICHT AN DER ECHTEN APP GEMESSEN WIRD. Ein eingehender Anruf entsteht
 * aus einem P2P-Signal; ihn von außen herzustellen hieße, eine zweite echte
 * Gegenstelle aufzubauen (`call-2ctx-e2e.spec.ts` tut das und braucht dafür
 * WebRTC und Minuten). Gemessen wird hier der VERTRAG der Komponente: Zustand
 * rein, Oberfläche raus — und genau daran hängt die Zusage aus 1605g.
 *
 * Der Schalter „Anruf: wer anruft" wird über denselben Weg gesetzt, den die
 * Einstellungs-Seite nimmt (`saveNotifContentSettings`), nicht über einen von
 * Hand getippten Speicher-Schlüssel: sonst prüfte der Lauf seine eigene
 * Schreibweise statt die der App.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '@/i18n/i18n';
// Dieselbe Stil-Wurzel wie main.tsx — ohne sie haetten die Knoepfe keine Groesse.
import '@/styles/index.css';
import IncomingCallBanner, { type IncomingCallInfo } from '@/app/components/IncomingCallBanner';
import {
  saveNotifContentSettings,
  loadNotifContentSettings,
  NOTIF_CONTENT_DEFAULTS,
  NOTIF_CONTENT_KEY,
} from '@/app/lib/notif-content';

const HOST_ID = 'incoming-call-host';

export interface MountProps {
  /** Deckt gerade eine Vollbild-Sperre den Schirm? */
  locked: boolean;
  /**
   * Schalter „Anruf: wer anruft".
   *   true/false — über den echten Speicher-Weg gesetzt (`saveNotifContentSettings`).
   *   null       — UNBERÜHRT: der Eintrag wird weggeräumt, es gilt die Vorgabe.
   *                Das ist der häufigste Zustand überhaupt und der einzige, den
   *                ein Aufbau, der immer schreibt, nie zu Gesicht bekommt.
   *   'kaputt'   — unlesbarer Speicher. Der EINZIGE Weg, auf dem
   *                `NOTIF_CONTENT_DEFAULTS` im Browser wirklich gelesen wird
   *                (`loadNotifContentSettings` fällt in den `catch`). Bewusst roh
   *                geschrieben und nicht über den Weg der Einstellungs-Seite —
   *                einen kaputten Stand schreibt die App ja gerade nicht.
   */
  callerName: boolean | null | 'kaputt';
  chatName?: string;
  callType?: 'audio' | 'video';
  /** Aufbau-Modus (739): an der System-Meldung schon angenommen. */
  connecting?: boolean;
  language?: string;
}

export interface BannerProbe {
  mount(props: MountProps): Promise<void>;
  /**
   * Nur `locked` umlegen und NEU ZEICHNEN — dieselbe React-Wurzel, derselbe
   * Baum, der Zustand des Streifens bleibt also erhalten. Genau das braucht die
   * eine Zusicherung, die ein frisches Mounten nicht stellen kann: die Sperre
   * geht zu, WÄHREND die Vorlagen-Liste offen steht (`useAutoLock`). Ein
   * Mounten mit `locked: true` fängt bei zugeklappter Liste an und misst den
   * Fall gar nicht.
   */
  setLocked(locked: boolean): Promise<void>;
  unmount(): void;
  /** Rueckrufe, die das Banner ausgeloest hat — in Reihenfolge. */
  events(): string[];
  /** Der sichtbare Text des Banners, zusammengezogen. */
  text(): string;
  /**
   * Steht der Schalter wirklich so, wie der Aufbau ihn wollte? Beim unberührten
   * Fall heißt das zweierlei: der Eintrag ist WIRKLICH weg, und die Vorgabe
   * greift. Ohne die erste Hälfte würde ein liegengebliebener Eintrag aus einem
   * früheren Fall den Halt still zu einem anderen machen.
   */
  settingIsSet(): boolean;
}

declare global {
  interface Window {
    __bannerProbe?: BannerProbe;
  }
}

/** Was zuletzt gezeichnet wurde — Grundlage für `setLocked`. */
let letzte: { incomingCall: IncomingCallInfo; locked: boolean } | null = null;

function baue(p: { incomingCall: IncomingCallInfo; locked: boolean }) {
  return React.createElement(IncomingCallBanner, {
    incomingCall: p.incomingCall,
    locked: p.locked,
    onAccept: () => events.push('accept'),
    onReject: () => events.push('reject'),
    onRejectWithMessage: (t: string) => events.push(`rejectWithMessage:${t}`),
  });
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let events: string[] = [];
let gewollt: boolean | null | 'kaputt' = false;

function cleanup() {
  root?.unmount();
  root = null;
  host?.remove();
  host = null;
  letzte = null;
}

const probe: BannerProbe = {
  async mount(props: MountProps) {
    cleanup();
    events = [];
    await i18n.changeLanguage(props.language ?? 'de');

    // Über den Weg der Einstellungs-Seite, nicht über den rohen Schlüssel — der
    // Lauf soll die Schreibweise der App prüfen und nicht die eigene.
    // `null` heißt: gar nichts schreiben, sondern den Eintrag WEGRÄUMEN. Dann
    // greift die Vorgabe, und die ist das, was fast jeder Mensch anliegen hat.
    gewollt = props.callerName;
    if (props.callerName === 'kaputt') {
      localStorage.setItem(NOTIF_CONTENT_KEY, '{das ist kein JSON');
    } else if (props.callerName === null) {
      localStorage.removeItem(NOTIF_CONTENT_KEY);
    } else {
      saveNotifContentSettings({ ...loadNotifContentSettings(), caller_name: props.callerName });
    }

    const incomingCall: IncomingCallInfo = {
      roomId: 'raum-1',
      chatId: 'chat-1',
      chatName: props.chatName ?? 'Anna Beispiel',
      chatAvatar: '',
      callType: props.callType ?? 'audio',
      // Kein Klingelton und keine Vibration im Pruefstand: beides braucht eine
      // Nutzer-Geste bzw. echte Hardware und sagt ueber die Zusage nichts.
      soundEnabled: false,
      vibrationEnabled: false,
      ...(props.connecting ? { connecting: true } : {}),
    };

    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    root = createRoot(host);
    letzte = { incomingCall, locked: props.locked };
    root.render(baue(letzte));
    // Auf den ersten Anstrich warten, damit die Spec nicht in einen leeren
    // Wirt greift — dasselbe Anker-Denken wie in `lock-shield.spec.ts`.
    await new Promise<void>((fertig) =>
      requestAnimationFrame(() => requestAnimationFrame(() => fertig())),
    );
  },
  async setLocked(locked: boolean) {
    if (!root || !letzte) throw new Error('setLocked ohne mount');
    letzte = { ...letzte, locked };
    root.render(baue(letzte));
    await new Promise<void>((fertig) =>
      requestAnimationFrame(() => requestAnimationFrame(() => fertig())),
    );
  },
  unmount: cleanup,
  events: () => [...events],
  text: () => (host?.textContent ?? '').replace(/\s+/g, ' ').trim(),
  settingIsSet: () => {
    const wirksam = loadNotifContentSettings().caller_name;
    const roh = localStorage.getItem(NOTIF_CONTENT_KEY);
    // Bei „unberührt" und „kaputt" muss ZWEIERLEI stimmen: der Speicher ist
    // wirklich in der gewollten Verfassung, UND die Vorgabe greift. Ohne die
    // erste Hälfte würde ein liegengebliebener Eintrag aus einem früheren Fall
    // den Halt still zu einem anderen machen.
    if (gewollt === null) {
      return roh === null && wirksam === NOTIF_CONTENT_DEFAULTS.caller_name;
    }
    if (gewollt === 'kaputt') {
      let lesbar = true;
      try { JSON.parse(roh ?? ''); } catch { lesbar = false; }
      return roh !== null && !lesbar && wirksam === NOTIF_CONTENT_DEFAULTS.caller_name;
    }
    return wirksam === gewollt;
  },
};

window.__bannerProbe = probe;
export default probe;
