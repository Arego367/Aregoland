/**
 * Anruf-Diagnose — geräte-lokaler Mitschnitt des Anruf-Ablaufs (Aufgabe 558k).
 *
 * Warum: Der Anruf-Bug aus 538/550/558 zeigt sich NUR auf echten Geräten am
 * Sperrbildschirm bzw. bei geschlossener App — kein automatischer Test stellt
 * das nach. Damit wir aufhören zu raten, schreibt das Gerät selbst Schritt für
 * Schritt mit, an WELCHER Stelle ein Anruf hängt (Push angekommen? „Annehmen"
 * durchgereicht? Mikro freigegeben? Verbindung da? Ton-Pakete angekommen?). Nach
 * einem kaputten Anruf öffnet der Nutzer die Diagnose-Karte in den
 * App-Einstellungen und teilt/kopiert den Text — dann sehen wir den echten
 * Geräte-Ablauf.
 *
 * EISERNE REGEL: Alles bleibt REIN LOKAL. Nichts geht an einen Server — der Text
 * wird nur in localStorage geführt und erst auf Knopfdruck vom Nutzer SELBST
 * geteilt (System-Teilen/Zwischenablage). Inhaltsfrei: protokolliert werden
 * Phasen/Zustände, keine Gesprächsinhalte; Raum-IDs sind opak und werden gekürzt.
 *
 * Ringpuffer (max. MAX_ENTRIES): die jeweils letzten Ereignisse überleben auch
 * den Kaltstart der WebView (App geschlossen → Push → neu geladen), weil sie in
 * localStorage liegen. So ist der Ablauf des fehlgeschlagenen Anrufs noch da,
 * wenn der Nutzer die App danach öffnet.
 *
 * Hinweis: Im Produktions-Build entfernt esbuild alle `console.*` (vite.config).
 * Dieser Mitschnitt ist davon UNABHÄNGIG — er ist genau dafür da, im echten Build
 * etwas in der Hand zu haben.
 */

import { getShellInfo, isNativeShell } from "@/app/lib/native/bridge";

// Von vite.config.ts via `define` injiziert (siehe SettingsScreen/AppSecurityStatusBlock).
declare const __BUILD_DATE__: string;

const STORAGE_KEY = "aregoland_call_diag";
const MAX_ENTRIES = 240;

interface DiagEntry {
  /** epoch ms */
  t: number;
  /** kurzes Ereignis-Label, technisch (englisch wie der Code). */
  ev: string;
  /** optionales Detail. */
  d?: string;
}

let buffer: DiagEntry[] = loadBuffer();
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let listenersAttached = false;

function loadBuffer(): DiagEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DiagEntry[]).slice(-MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

/** Schreiben gebündelt (während eines Anrufs feuern ICE-Kandidaten o.ä. häufig). */
function scheduleWrite(): void {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(buffer));
    } catch {
      /* localStorage voll/abgeschaltet — Diagnose ist best-effort. */
    }
  }, 250);
}

/** Kürzt eine opake Raum-/Geräte-ID auf einen lesbaren Anfang. */
export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

/**
 * Ein Anruf-Ereignis protokollieren. Sehr billig (Array-Push + gebündelter
 * localStorage-Write). `ev` kurz und technisch halten; `detail` für Zustände.
 */
export function logCallDiag(ev: string, detail?: string): void {
  buffer.push({ t: Date.now(), ev, d: detail });
  if (buffer.length > MAX_ENTRIES) buffer = buffer.slice(-MAX_ENTRIES);
  scheduleWrite();
}

/** Mitschnitt leeren (Knopf „Diagnose leeren"). */
export function clearCallDiagnostics(): void {
  buffer = [];
  if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* egal */ }
}

/** Anzahl gespeicherter Ereignisse (für die UI: „leer" vs. „X Einträge"). */
export function callDiagnosticsCount(): number {
  return buffer.length;
}

function two(n: number): string { return n < 10 ? `0${n}` : String(n); }
function three(n: number): string { return n < 10 ? `00${n}` : n < 100 ? `0${n}` : String(n); }

function clockTime(ms: number): string {
  const dt = new Date(ms);
  return `${two(dt.getHours())}:${two(dt.getMinutes())}:${two(dt.getSeconds())}.${three(dt.getMilliseconds())}`;
}

/**
 * Den Mitschnitt als teilbaren Text bauen — mit Versions-/Plattform-Kopf, damit
 * wir beim Lesen wissen, welche App-Version und welche Hülle das Gerät fährt.
 */
export function getCallDiagnosticsText(): string {
  const info = getShellInfo();
  const platform = info
    ? `Android-Hülle ${info.versionName} (Build ${info.versionCode})`
    : isNativeShell()
      ? "native Hülle"
      : "Browser/PWA";

  const lines: string[] = [];
  lines.push("Aregoland — Anruf-Diagnose");
  lines.push(`App-Version: ${__APP_VERSION__} (${__GIT_HASH__}) — ${__BUILD_DATE__}`);
  lines.push(`Plattform: ${platform}`);
  lines.push(`Erstellt: ${clockTime(Date.now())}  (${new Date().toISOString()})`);
  lines.push(`Einträge: ${buffer.length}`);
  lines.push("──────────────────────────────");

  if (buffer.length === 0) {
    lines.push("(noch keine Anruf-Ereignisse aufgezeichnet)");
    return lines.join("\n");
  }

  const start = buffer[0].t;
  let prev = start;
  for (const e of buffer) {
    const sincePrev = e.t - prev;
    prev = e.t;
    const delta = sincePrev > 0 ? `+${sincePrev}ms` : "+0ms";
    const detail = e.d ? `  ${e.d}` : "";
    lines.push(`${clockTime(e.t)}  ${delta.padStart(8)}  ${e.ev}${detail}`);
  }
  return lines.join("\n");
}

/**
 * Einmalig beim App-Start aufrufen (main.tsx). Hängt Mithörer an die nativen
 * Anruf-Ereignisse (Sperrbildschirm/Hintergrund), damit der Mitschnitt auch die
 * Phase VOR dem Web-Anruf-Pfad abdeckt — genau dort hängt der Bug. Die Web-Phasen
 * (Mikro, WebRTC, Ton) protokollieren call-manager und media-stream-manager
 * selbst über {@link logCallDiag}.
 */
export function initCallDiagnostics(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;

  const roomOf = (e: Event): string =>
    shortId((e as CustomEvent<{ room?: string }>).detail?.room);

  window.addEventListener("aregolandnative:push-wakeup", (e) => {
    const detail = (e as CustomEvent<{ _t?: string; room?: string }>).detail;
    logCallDiag("native:push-wakeup", `type=${detail?._t ?? "?"} room=${shortId(detail?.room)}`);
  });
  window.addEventListener("aregolandnative:call-incoming", (e) => {
    logCallDiag("native:call-incoming", `room=${roomOf(e)}`);
  });
  window.addEventListener("aregolandnative:call-accepted", (e) => {
    logCallDiag("native:call-accepted (Annehmen am Gerät)", `room=${roomOf(e)}`);
  });
  window.addEventListener("aregolandnative:call-rejected", (e) => {
    logCallDiag("native:call-rejected (Ablehnen am Gerät)", `room=${roomOf(e)}`);
  });
  document.addEventListener("visibilitychange", () => {
    logCallDiag("app:visibility", document.visibilityState);
  });
}
