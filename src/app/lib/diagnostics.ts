/**
 * Diagnose-Sonden — geräte-lokaler Mitschnitt häufiger Fehlerquellen (Aufgabe 564b).
 *
 * Schwester der Anruf-Diagnose (call-diagnostics.ts), aber generisch: ein kleines
 * Sonden-Register, in das beliebige Sonden eingehängt werden. Jede Sonde schreibt
 * Schritt für Schritt mit, an WELCHER Stelle etwas hängt — die erste Welle deckt
 * die drei häufigsten „geht nicht"-Klassen ab:
 *   • connection — Verbindung (Signaling-Socket, Peer-Verbindung, ICE/TURN-Notweg,
 *                  Datenkanal). Antwortet auf „Nachrichten/Anrufe kommen nicht an".
 *   • push       — Push-Zustellung (Weck-Ruf, Token-Registrierung, Berechtigung).
 *                  Antwortet auf „ich werde nicht benachrichtigt".
 *   • sync       — Geräte-Abgleich (Senden/Empfangen/Quittung der eigenen Geräte).
 *                  Antwortet auf „auf dem zweiten Gerät fehlt etwas".
 *
 * EISERNE REGEL (gilt für JEDE Sonde, auch künftige — Deckblatt 564):
 *   • LOKAL: alles bleibt im localStorage des Geräts, nichts geht von allein an
 *     einen Server (passt zur Server-speichert-nichts-Regel).
 *   • STANDARDMÄSSIG AUS: erst wenn der Nutzer die Sonde bewusst einschaltet, wird
 *     überhaupt etwas mitgeschrieben. 569a: jeder Nutzer schaltet selbst, auch
 *     Kind-Konten — die Sonden enthalten keinerlei Info über das Kind.
 *   • MANUELLES TEILEN: der Nutzer liest den Text und kopiert/teilt ihn SELBST.
 *     Kein Auto-Senden, kein Auto-Anhängen.
 *   • KEIN INHALT: nur technische Phasen/Zustände, niemals Gesprächsinhalte;
 *     Raum-/Geräte-IDs sind opak und werden gekürzt ({@link shortId}).
 *   • KEINE SCHNAPPSCHÜSSE: die App macht unter keinen Umständen ein Bild.
 *
 * Hinweis: Im Produktions-Build entfernt esbuild alle `console.*` (vite.config).
 * Dieser Mitschnitt ist davon UNABHÄNGIG — genau dafür da, im echten Build etwas
 * in der Hand zu haben. Pro Sonde ein Ringpuffer (max. MAX_ENTRIES) im
 * localStorage, der den Kaltstart der WebView überlebt.
 */

import { getShellInfo, isNativeShell } from "@/app/lib/native/bridge";
import {
  isCallDiagnosticsEnabled,
  getCallDiagnosticsText,
  clearCallDiagnostics,
} from "@/app/lib/call-diagnostics";

// Von vite.config.ts via `define` injiziert (siehe call-diagnostics / SettingsScreen).
declare const __BUILD_DATE__: string;

/** Kennung einer Sonde. Neue Sonden hier ergänzen + in {@link DIAG_PROBES}. */
export type ProbeId = "connection" | "push" | "sync";

/**
 * Sonden-Register. Reihenfolge = Anzeige-Reihenfolge in der Diagnose-Seite. Titel/
 * Beschreibung kommen aus i18n (`settings.diagnostics.<id>.*`), das Icon setzt die
 * UI (lucide). Eine neue Sonde besteht aus: Eintrag hier + i18n-Strings + den
 * logDiag(id, …)-Aufrufen an den passenden Code-Stellen.
 */
export const DIAG_PROBES: readonly ProbeId[] = ["connection", "push", "sync"];

interface DiagEntry {
  /** epoch ms */
  t: number;
  /** kurzes Ereignis-Label, technisch (englisch wie der Code). */
  ev: string;
  /** optionales Detail. */
  d?: string;
}

const MAX_ENTRIES = 240;

const storageKey = (id: ProbeId) => `aregoland_diag_${id}`;
const enabledKey = (id: ProbeId) => `aregoland_diag_${id}_enabled`;

// Pro Sonde: in-Memory-Puffer (lazy aus localStorage geladen) + gebündelter Write.
const buffers: Partial<Record<ProbeId, DiagEntry[]>> = {};
const writeTimers: Partial<Record<ProbeId, ReturnType<typeof setTimeout> | null>> = {};
let listenersAttached = false;

function loadBuffer(id: ProbeId): DiagEntry[] {
  try {
    const raw = localStorage.getItem(storageKey(id));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DiagEntry[]).slice(-MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

function getBuffer(id: ProbeId): DiagEntry[] {
  let b = buffers[id];
  if (!b) {
    b = loadBuffer(id);
    buffers[id] = b;
  }
  return b;
}

/** Schreiben gebündelt (Verbindungs-/ICE-Ereignisse feuern häufig). */
function scheduleWrite(id: ProbeId): void {
  if (writeTimers[id]) return;
  writeTimers[id] = setTimeout(() => {
    writeTimers[id] = null;
    try {
      localStorage.setItem(storageKey(id), JSON.stringify(buffers[id] ?? []));
    } catch {
      /* localStorage voll/abgeschaltet — Diagnose ist best-effort. */
    }
  }, 250);
}

/**
 * Ist die Sonde eingeschaltet? Standard: AUS. Ohne „true" schreibt {@link logDiag}
 * nichts mit.
 */
export function isProbeEnabled(id: ProbeId): boolean {
  try {
    return localStorage.getItem(enabledKey(id)) === "true";
  } catch {
    return false;
  }
}

/**
 * Opt-in-Schalter einer Sonde setzen. Steuert nur, OB aufgezeichnet wird — geteilt
 * wird weiterhin nur manuell. 569a: jeder Nutzer (auch Kind-Konten) schaltet selbst.
 */
export function setProbeEnabled(id: ProbeId, on: boolean): void {
  try {
    localStorage.setItem(enabledKey(id), on ? "true" : "false");
  } catch {
    /* Speicher gesperrt — Schalter ist best-effort, Default bleibt AUS. */
  }
}

/** Kürzt eine opake Raum-/Geräte-ID auf einen lesbaren Anfang (kein Inhalt). */
export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

/**
 * Ein Sonden-Ereignis protokollieren. Sehr billig (Array-Push + gebündelter
 * Write); ist die Sonde aus, sofortiger Return. `ev` kurz und technisch halten,
 * `detail` für Zustände — niemals Gesprächsinhalte.
 */
export function logDiag(id: ProbeId, ev: string, detail?: string): void {
  if (!isProbeEnabled(id)) return; // standardmäßig AUS, erst opt-in
  const b = getBuffer(id);
  b.push({ t: Date.now(), ev, d: detail });
  if (b.length > MAX_ENTRIES) buffers[id] = b.slice(-MAX_ENTRIES);
  scheduleWrite(id);
}

/** Mitschnitt einer Sonde leeren (Knopf „Diagnose leeren"). */
export function clearProbe(id: ProbeId): void {
  buffers[id] = [];
  const timer = writeTimers[id];
  if (timer) {
    clearTimeout(timer);
    writeTimers[id] = null;
  }
  try {
    localStorage.removeItem(storageKey(id));
  } catch {
    /* egal */
  }
}

/** Anzahl gespeicherter Ereignisse (für die UI: „leer" vs. „X Einträge"). */
export function probeCount(id: ProbeId): number {
  return getBuffer(id).length;
}

/**
 * 569b — ALLE Diagnose-Mitschriebe auf einen Schlag leeren: jede Sonde plus die
 * Anruf-Diagnose. Aufgerufen NUR nach erfolgreichem Senden des Diagnose-Anhangs an
 * den Support (SpacesScreen) — der Mitschrieb hat dann seinen Zweck erfüllt, passt
 * zur Datensparsamkeit. Schlägt das Senden fehl, wird das hier NICHT gerufen, damit
 * der Nutzer erneut senden kann. Das bloße Kopieren/Teilen einer einzelnen Karte
 * löst dies ebenfalls nicht aus. Der manuelle „Leeren"-Knopf je Karte bleibt davon
 * unberührt ({@link clearProbe}).
 */
export function clearAllDiagnostics(): void {
  for (const id of DIAG_PROBES) clearProbe(id);
  clearCallDiagnostics();
}

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
function three(n: number): string {
  return n < 10 ? `00${n}` : n < 100 ? `0${n}` : String(n);
}
function clockTime(ms: number): string {
  const dt = new Date(ms);
  return `${two(dt.getHours())}:${two(dt.getMinutes())}:${two(dt.getSeconds())}.${three(dt.getMilliseconds())}`;
}

/**
 * Den Mitschnitt einer Sonde als teilbaren Text bauen — mit Versions-/Plattform-
 * Kopf, damit wir beim Lesen wissen, welche App-Version und welche Hülle das Gerät
 * fährt. Wortgleicher Aufbau wie die Anruf-Diagnose, nur mit Sonden-Titel.
 */
export function getProbeText(id: ProbeId, title: string): string {
  const info = getShellInfo();
  const platform = info
    ? `Android-Hülle ${info.versionName} (Build ${info.versionCode})`
    : isNativeShell()
      ? "native Hülle"
      : "Browser/PWA";

  const buffer = getBuffer(id);
  const lines: string[] = [];
  lines.push(`Aregoland — ${title}`);
  lines.push(`App-Version: ${__APP_VERSION__} (${__GIT_HASH__}) — ${__BUILD_DATE__}`);
  lines.push(`Plattform: ${platform}`);
  lines.push(`Erstellt: ${clockTime(Date.now())}  (${new Date().toISOString()})`);
  lines.push(`Einträge: ${buffer.length}`);
  lines.push("──────────────────────────────");

  if (buffer.length === 0) {
    lines.push("(noch keine Ereignisse aufgezeichnet)");
    return lines.join("\n");
  }

  let prev = buffer[0].t;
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
 * 565b — Diagnose an den Support-Chat anhängen.
 *
 * NICHT OFFENSICHTLICH, aber zentral: Der Support-Chat legt ein Forgejo-Issue an.
 * Seit 565e ist das Support-Repo PRIVAT (nur Team, nicht mehr weltweit lesbar) —
 * trotzdem bleibt die Linie: KEINE stabile Nutzer-/Geräte-Kennung im angehängten
 * Block. Der lokale Mitschnitt führt zwar nur gekürzte, opake IDs ({@link shortId}:
 * Raum-/Geräte-ID auf 12 Zeichen) — für das lokale Kopieren/Teilen (bewusste Geste)
 * ist das in Ordnung, fürs Support-Issue ist selbst der Anfang einer Raum-/Geräte-ID
 * identifizierend. Darum wird der an den Support angehängte Block über
 * {@link redactDiagnosticsForPublic} von genau diesen Feldern befreit. Alles andere
 * (Versions-/Plattform-Kopf, technische Phasen, Zeit-Deltas) bleibt — das sind die
 * „technischen Schritte wie bisher"; OS/Plattform/Version sind im privaten Repo
 * ausdrücklich erwünscht.
 */

/** Markierungs-/Trenn-Kopf des Support-Diagnose-Blocks (auch De-Dupe-Marker). */
export const SUPPORT_DIAG_MARKER = "════ Diagnose (technisch, ohne persönliche Kennungen) ════";

// Feld-Namen in Detail-Texten, deren Wert eine (gekürzte) Raum-/Geräte-ID ist.
// Wert = alles bis zum nächsten Leerzeichen; der Rest des Details (z.B.
// „reconnect#2", „kind=move") bleibt erhalten. Liste bewusst eng auf die heute
// geführten Kennungs-Felder; eine künftige Sonde mit eigenem ID-Feld hier ergänzen.
const PUBLIC_REDACT_RE = /\b(room|from|peer|sender|device|id)=\S+/g;

/**
 * Identifizierende Felder aus einem Diagnose-Text entfernen, bevor er in ein
 * ÖFFENTLICHES Issue wandert: Raum-/Geräte-IDs (auch gekürzte) raus, alles Übrige
 * (technische Schritte, Zeiten, Version/Plattform) bleibt. IP-Adressen führt der
 * Mitschnitt ohnehin nicht.
 */
export function redactDiagnosticsForPublic(text: string): string {
  return text.replace(PUBLIC_REDACT_RE, (_m, key) => `${key}=…`);
}

/**
 * Alle EINGESCHALTETEN Diagnosen (Anruf + Sonden) zu einem öffentlich teilbaren
 * Block bündeln — für den „Diagnose anhängen"-Knopf im Support-Chat. Liefert `null`,
 * wenn keine Diagnose eingeschaltet ist (dann gibt es nichts anzuhängen). Der Block
 * ist bereits von Kennungen befreit ({@link redactDiagnosticsForPublic}); der Nutzer
 * sieht ihn vor dem Senden im Feld und sendet selbst (bewusste Geste, kein
 * Auto-Senden). `probeTitle` löst den i18n-Titel je Sonde auf.
 */
export function buildSupportDiagnostics(probeTitle: (id: ProbeId) => string): string | null {
  const blocks: string[] = [];
  if (isCallDiagnosticsEnabled()) blocks.push(getCallDiagnosticsText());
  for (const id of DIAG_PROBES) {
    if (isProbeEnabled(id)) blocks.push(getProbeText(id, probeTitle(id)));
  }
  if (blocks.length === 0) return null;
  return `${SUPPORT_DIAG_MARKER}\n${redactDiagnosticsForPublic(blocks.join("\n\n"))}`;
}

/**
 * 565f — separater, transparenter „Technische Infos beilegen"-Block.
 *
 * Aras-Verfeinerung (präzisiert 565e): OS/Plattform/Version sollen NICHT mehr
 * automatisch an den Support gehen, sondern hinter einem EIGENEN, standardmäßig
 * AUSgeschalteten Schalter mit sichtbarer Liste. Dieser Block ist klar abgegrenzt
 * vom Diagnose-Mitschrieb ({@link buildSupportDiagnostics}) und kommt nur mit, wenn
 * der Nutzer den Schalter bewusst einschaltet (kein Auto-Senden).
 *
 * Inhalt bewusst eng: Betriebssystem + Version, Geräte-Typ (Handy/PC), App-Version,
 * Plattform (Browser/native Hülle). KEINE Nutzer-Kennung (AL-ID), KEINE Geräte-ID,
 * KEINE IP — diese Felder führt der Block ohnehin nicht.
 */

/** Marker-/Trenn-Kopf des Technische-Infos-Blocks (auch De-Dupe-Marker). */
export const TECH_INFO_MARKER = "════ Technische Infos (ohne persönliche Kennungen) ════";

/** OS + Version aus dem User-Agent ableiten (rein technisch, nicht identifizierend). */
function detectOs(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  let m: RegExpMatchArray | null;
  if ((m = ua.match(/Android\s+([\d.]+)/))) return `Android ${m[1]}`;
  if ((m = ua.match(/(?:iPhone|iPad|iPod)[^)]*?OS\s+([\d_]+)/))) return `iOS ${m[1].replace(/_/g, ".")}`;
  if (ua.match(/Windows NT\s+10\.0/)) return "Windows 10/11"; // NT 10.0 deckt 10 und 11 ab (UA unterscheidet nicht)
  if ((m = ua.match(/Windows NT\s+([\d.]+)/))) return `Windows (NT ${m[1]})`;
  if ((m = ua.match(/Mac OS X\s+([\d_]+)/))) return `macOS ${m[1].replace(/_/g, ".")}`;
  if (/Linux/.test(ua)) return "Linux";
  return "unbekannt";
}

/** Geräte-Typ grob: Handy vs. PC (nur für den Support-Hinweis, nicht identifizierend). */
function detectDeviceType(): "mobile" | "desktop" {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ? "mobile" : "desktop";
}

/** Plattform-Text wie im Diagnose-Kopf (Android-Hülle … / native Hülle / Browser/PWA). */
function platformLabel(): string {
  const info = getShellInfo();
  return info
    ? `Android-Hülle ${info.versionName} (Build ${info.versionCode})`
    : isNativeShell()
      ? "native Hülle"
      : "Browser/PWA";
}

/**
 * Roh-Werte für die sichtbare Liste unter dem Schalter. Die UI setzt die Labels
 * (i18n) davor; {@link buildTechInfoBlock} baut daraus den teilbaren Text-Block.
 */
export function getTechInfo(): { os: string; deviceType: "mobile" | "desktop"; appVersion: string; platform: string } {
  return {
    os: detectOs(),
    deviceType: detectDeviceType(),
    appVersion: `${__APP_VERSION__} (${__GIT_HASH__})`,
    platform: platformLabel(),
  };
}

/**
 * Den Technische-Infos-Block als anhängbaren Text bauen. Deutsche Labels hartcodiert
 * — wie der Diagnose-Block ({@link getProbeText}) ist das technischer Inhalt, kein
 * UI-Chrome. Wird über den „Diagnose anhängen"-Knopf nur dann ins Feld gehängt, wenn
 * der Nutzer den Schalter eingeschaltet hat.
 */
export function buildTechInfoBlock(): string {
  const ti = getTechInfo();
  return [
    TECH_INFO_MARKER,
    `Betriebssystem: ${ti.os}`,
    `Geräte-Typ: ${ti.deviceType === "mobile" ? "Handy" : "PC"}`,
    `App-Version: ${ti.appVersion}`,
    `Plattform: ${ti.platform}`,
  ].join("\n");
}

/**
 * Einmal-Schnappschuss des Push-Zustands — beim EINschalten der Push-Sonde
 * aufgerufen (ProbeSection), damit gleich oben im Mitschnitt steht, ob die
 * Berechtigung erteilt ist und ob die Hülle überhaupt einen Weck-Kanal hat. Genau
 * das ist die erste Frage bei „ich werde nicht benachrichtigt".
 */
export function snapshotPushState(): void {
  const info = getShellInfo();
  let perm = "unbekannt";
  try {
    if (typeof Notification !== "undefined") perm = Notification.permission;
  } catch {
    /* kein Notification-API (alte WebView) — bleibt unbekannt */
  }
  const wake = info ? (info.fcmAvailable ? "FCM" : "keiner") : isNativeShell() ? "nativ" : "Web-Push/PWA";
  logDiag("push", "Zustand beim Einschalten", `Berechtigung=${perm} Weck-Kanal=${wake}`);
}

/**
 * Einmalig beim App-Start aufrufen (main.tsx). Hängt die Mithörer der Push-Sonde
 * an die nativen Push-/Weck-Ereignisse (window-Events) — so ist die Push-Sonde
 * selbst-enthalten und braucht keine Eingriffe in die Push-Behandlung. Die
 * Verbindungs- und Abgleich-Sonden protokollieren direkt aus p2p-manager bzw.
 * device-sync über {@link logDiag} (dort gibt es keine window-Events).
 */
export function initDiagnosticsProbes(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;

  // Push-Sonde: Weck-Rufe und Token-/Berechtigungs-Wechsel der nativen Hülle.
  window.addEventListener("aregolandnative:push-wakeup", (e) => {
    const d = (e as CustomEvent<{ _t?: string; room?: string }>).detail;
    logDiag("push", "push-wakeup", `type=${d?._t ?? "?"} room=${shortId(d?.room)}`);
  });
  window.addEventListener("aregolandnative:fcm-token-changed", (e) => {
    const d = (e as CustomEvent<{ token?: string }>).detail;
    logDiag("push", "fcm-token-changed", d?.token ? "Token erneuert" : "Token leer");
  });
  window.addEventListener("aregolandnative:notification-clicked", (e) => {
    const d = (e as CustomEvent<{ type?: string }>).detail;
    logDiag("push", "notification-clicked", `type=${d?.type ?? "?"}`);
  });
  window.addEventListener("aregolandnative:user-unlocked", () => {
    logDiag("push", "user-unlocked (Gerät entsperrt)");
  });
  // Token-Registrierung beim Signaling-Server (von bridge.ts gefeuert, 564b).
  window.addEventListener("aregoland-push-register", (e) => {
    const ok = (e as CustomEvent<{ ok?: boolean }>).detail?.ok;
    logDiag("push", ok ? "token registered (Server)" : "token register FAILED");
  });
}
