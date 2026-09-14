/**
 * Aregoland — Galerie-Berechtigung anfragen (Aufgabe 945a, Card 10.15).
 *
 * Die native Seite kann alles (Plugin-Befehl, Rust-Weg, Kotlin-Callback), nur
 * der Anstoß aus dem Web fehlte: `requestMediaPermissions()` hatte keinen
 * Aufrufer. Auf einem frisch eingerichteten Gerät war `hasMediaPermissions()`
 * darum immer falsch, und beide Nutzer des geteilten Beobachters
 * (`media-observer-coordinator.ts`) liefen still ins Leere.
 *
 * WANN darf der System-Dialog aufgehen? NUR auf eine Nutzer-Handlung hin — beim
 * Umlegen eines Schalters ist er erwartbar, beim App-Start wäre er Zumutung.
 * Darum ruft diesen Weg ausschließlich der Einschalt-Pfad
 * (`nest-capture-manager.enableNestAutoCapture`, `photo-backup-manager
 * .setPhotoBackupEnabled`); der Start-Pfad belegt den Beobachter weiterhin
 * stumm über den Koordinator.
 *
 * Antwort-Wege (in dieser Reihenfolge, der erste gewinnt):
 *   1. das Ergebnis-Event der Hülle — der Normalfall, trägt auch die Stufe
 *      (`full`/`partial`/`none`, siehe {@link MediaAccessMode});
 *   2. Rückkehr in die App mit inzwischen erteilter Berechtigung — greift, wenn
 *      der Nutzer den Weg über die Android-Einstellungen nimmt (Stufe unbekannt);
 *   3. eine großzügige Frist als Notnagel — danach entscheidet der tatsächliche
 *      Stand (`hasMediaPermissions()`), nicht die Annahme „abgelehnt".
 *
 * Die zuletzt gesehene Stufe liegt in localStorage, damit die Oberfläche den
 * Teil-Zugriff auch nach einem Neustart erklären kann (ohne ihn wäre die App
 * beim Nutzer scheinbar grundlos still). Sie hängt am Gerät/der Installation,
 * nicht am Konto — darum ohne `deviceId` im Schlüssel.
 */

import {
  addPermissionResultListener,
  hasMediaPermissions,
  isPhotoBackupAvailable,
  requestMediaPermissions,
  type MediaAccessMode,
} from '@/app/lib/native/photo-backup-bridge';
import { writeLocal, localKey } from "@/app/lib/local-store";

export interface MediaPermissionOutcome {
  granted: boolean;
  /** Zugriffs-Stufe; `null` heißt „unbekannt" (kein Dialog-Ergebnis gesehen). */
  mode: MediaAccessMode | null;
  /** Nur gesetzt, wenn es GAR KEINE Nutzer-Antwort gab — `unavailable`: hier
   *  gibt es keine Galerie-Brücke (Browser/PC), `timeout`: keine Antwort in der
   *  Frist. Beides ist KEIN Nein. */
  reason?: 'unavailable' | 'timeout';
}

const LAST_MODE_KEY = localKey("aregoland.mediaAccess.mode.v1", {
  stays: "device",
  why: "Zuletzt gesehene Galerie-Berechtigung des Betriebssystems dieser Installation.",
});

/** Feuert, wenn sich die bekannte Zugriffs-Stufe geändert hat (UI hört darauf). */
export const MEDIA_ACCESS_CHANGED_EVENT = 'aregoland-media-access-changed';

/** Frist für den Notnagel-Weg. Großzügig: der Dialog liegt über der App, und
 *  wer währenddessen in die Android-Einstellungen abbiegt, ist länger weg —
 *  eine kurze Frist würde einen gerade erteilten Zugriff als „abgelehnt"
 *  verbuchen und den Schalter unter der Hand zurückstellen. */
const RESULT_TIMEOUT_MS = 120_000;

/** Zuletzt gesehene Zugriffs-Stufe (überlebt den Neustart). `null` = unbekannt. */
export function getLastMediaAccessMode(): MediaAccessMode | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_MODE_KEY);
    return raw === 'full' || raw === 'partial' || raw === 'none' ? raw : null;
  } catch {
    return null;
  }
}

/** Stufe merken (oder bei `null` vergessen — Unbekanntes darf keine alte
 *  Aussage weitertragen) + die Oberfläche wecken. */
function rememberMode(mode: MediaAccessMode | null): void {
  if (typeof localStorage !== 'undefined') {
    try {
      if (mode) writeLocal(LAST_MODE_KEY, mode);
      else localStorage.removeItem(LAST_MODE_KEY);
    } catch { /* Quota — der Merker ist nicht die Wahrheit, nur ihr Echo */ }
  }
  try { window.dispatchEvent(new Event(MEDIA_ACCESS_CHANGED_EVENT)); } catch { /* SSR/Tests */ }
}

/**
 * Die Anschlüsse nach außen — nur als Test-Naht ausgelagert, damit der Ablauf
 * (Ergebnis, Rückkehr, Frist) ohne Android geprüft werden kann. Produktiv-Code
 * ruft {@link ensureMediaPermission} immer ohne Argument.
 */
export interface MediaPermissionPorts {
  available: () => boolean;
  has: () => Promise<boolean>;
  request: () => void;
  onResult: (listener: (r: { granted: boolean; mode: MediaAccessMode | null }) => void) => () => void;
  onReturn: (listener: () => void) => () => void;
  timeoutMs: number;
}

const defaultPorts: MediaPermissionPorts = {
  available: isPhotoBackupAvailable,
  has: hasMediaPermissions,
  request: requestMediaPermissions,
  onResult: addPermissionResultListener,
  onReturn: (listener) => {
    if (typeof document === 'undefined') return () => {};
    const handler = () => { if (document.visibilityState === 'visible') listener(); };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  },
  timeoutMs: RESULT_TIMEOUT_MS,
};

/** Läuft gerade eine Anfrage? Zwei Schalter (Fotos + Videos) kurz nacheinander
 *  sollen EINEN Dialog auslösen, nicht zwei. */
let inFlight: Promise<MediaPermissionOutcome> | null = null;

/**
 * Berechtigung sicherstellen: fragen, auf die Antwort warten, Stufe merken.
 * Öffnet den System-Dialog — also nur auf eine Nutzer-Handlung hin aufrufen.
 *
 * Kein Kurzschluss über `hasMediaPermissions()`: die Hülle überspringt den
 * Dialog von sich aus, wenn beide Familien voll erlaubt sind, und öffnet ihn
 * beim Teil-Zugriff bewusst erneut (Androids Wiederauswahl). Nur so erfährt die
 * App überhaupt die Stufe — `hasMediaPermissions()` sagt nur „irgendetwas".
 */
export function ensureMediaPermission(ports: MediaPermissionPorts = defaultPorts): Promise<MediaPermissionOutcome> {
  if (!ports.available()) {
    return Promise.resolve({ granted: false, mode: 'none', reason: 'unavailable' });
  }
  if (inFlight) return inFlight;
  const run = requestOnce(ports).finally(() => { inFlight = null; });
  inFlight = run;
  return run;
}

function requestOnce(ports: MediaPermissionPorts): Promise<MediaPermissionOutcome> {
  return new Promise<MediaPermissionOutcome>((resolve) => {
    let done = false;
    let offResult = () => {};
    let offReturn = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: MediaPermissionOutcome) => {
      if (done) return;
      done = true;
      offResult();
      offReturn();
      if (timer !== null) clearTimeout(timer);
      // Nur bei erteiltem Zugriff mit bekannter Stufe etwas merken; sonst
      // vergessen — sonst erklärt die App morgen einen Teil-Zugriff, den es
      // längst nicht mehr gibt.
      rememberMode(outcome.granted ? outcome.mode : null);
      resolve(outcome);
    };

    offResult = ports.onResult((r) => finish({ granted: r.granted, mode: r.mode }));
    // Rückkehr in die App: nur ein JA kann hier entstehen (der Nutzer war in den
    // Android-Einstellungen). Ein NEIN bleibt offen — der Dialog kann noch laufen.
    offReturn = ports.onReturn(() => {
      void ports.has().then((has) => { if (has) finish({ granted: true, mode: null }); });
    });
    timer = setTimeout(() => {
      void ports.has().then((has) => finish({ granted: has, mode: null, reason: 'timeout' }));
    }, ports.timeoutMs);

    ports.request();
  });
}

/**
 * Hat der Nutzer wirklich NEIN gesagt? Nur dann darf ein gerade umgelegter
 * Schalter zurückgestellt werden. „Hier gibt es keine Galerie-Brücke"
 * (Browser/PC) ist kein Nein — dort trägt der Schalter nur die Absicht, genau
 * wie im Bereich Dokumente.
 */
export function isMediaAccessDenied(outcome: MediaPermissionOutcome): boolean {
  return !outcome.granted && outcome.reason !== 'unavailable';
}
