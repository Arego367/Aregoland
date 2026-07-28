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
 *   • day        — Alltag-Modul (Kalender-Abgleich, Aufgaben-Sync, Erinnerungs-
 *                  Planung). Antwortet auf „Termin/Aufgabe fehlt auf dem anderen
 *                  Gerät" bzw. „meine Erinnerung kam nicht".
 *
 * 571 — „Diagnose andersrum": dieselbe Mechanik, aber dem Nutzer als TRANSPARENZ-
 * Einblick. Er schaltet selbst ein und sieht roh, was die App TUT und SENDET — der
 * Beleg für „Server speichert nichts / alles P2P". Fünf weitere Sonden, jede einzeln
 * zuschaltbar, alle nur lokal:
 *   • chat       — Chat-Versand (direkt P2P / lokal gepuffert weil Gegenseite offline
 *                  / Nachsenden beim Verbinden). Belegt: nichts liegt am Server.
 *   • cloud      — Wolke-Sicherung (verschlüsselt in die EIGENE Cloud; der Server
 *                  sieht nur Metadaten). Belegt: dein Inhalt geht an deinen Speicher.
 *   • discover   — Welt/Entdecken (welche öffentliche Suche an den Server geht; der
 *                  Server beantwortet nur die Suche, speichert sie nicht).
 *   • network    — ALLE Server-/Netz-Anfragen roh (Adresse + Pfad + Methode + Status
 *                  + gesendete Bytes; NIE Inhalt, NIE Query mit Token/Signatur). Das
 *                  zentrale „was kontaktiert die App?"-Fenster — über einen einmal um
 *                  window.fetch gelegten Mithörer (kein zentraler fetch-Wrapper im
 *                  Code, darum hier; {@link installNetworkProbe}).
 *   • sensors    — Sensor-Zugriffe (Kamera / Mikrofon / Standort an und wieder aus).
 *
 * EISERNE REGEL (gilt für JEDE Sonde, auch künftige — Deckblatt 564):
 *   • LOKAL: alles bleibt im localStorage des Geräts, nichts geht von allein an
 *     einen Server (passt zur Server-speichert-nichts-Regel).
 *   • STANDARDMÄSSIG AUS: erst wenn der Nutzer die Sonde bewusst einschaltet, wird
 *     überhaupt etwas mitgeschrieben. 569a: jeder Nutzer schaltet selbst, auch
 *     Kind-Konten — die Sonden enthalten keinerlei Info über das Kind.
 *   • MANUELLES TEILEN: auf der Diagnose-Seite liest der Nutzer den Text und
 *     kopiert/teilt ihn SELBST (kein Auto-Upload). 619: Im Support-Chat dürfen
 *     eingeschaltete Sonden beim Senden automatisch beigelegt werden — aber nur,
 *     wenn der Nutzer die Sonde per dauerhaftem Schalter selbst vorgewählt hat, den
 *     fertigen Text in der Vorschau sieht und die Nachricht selbst abschickt. Es
 *     verlässt also weiterhin nichts das Gerät ohne bewusste Geste.
 *   • KEIN INHALT: nur technische Phasen/Zustände, niemals Gesprächsinhalte;
 *     Raum-/Geräte-IDs sind opak und werden gekürzt ({@link shortId}).
 *   • KEINE SCHNAPPSCHÜSSE: die App macht unter keinen Umständen ein Bild.
 *
 * Hinweis: Im Produktions-Build entfernt esbuild alle `console.*` aus dem
 * App-Quelltext — nur dort, der Dev-Server liefert sie aus (`esbuild.drop` hängt
 * in vite.config an `command === 'build'`). Dieser Mitschnitt ist davon
 * UNABHÄNGIG — genau dafür da, im echten Build etwas in der Hand zu haben. Pro
 * Sonde ein Ringpuffer (max. MAX_ENTRIES) im localStorage, der den Kaltstart der
 * WebView überlebt.
 */

import { getShellInfo, isNativeShell } from "@/app/lib/native/bridge";
import { getStoragePersistState } from "@/app/lib/storage-persist";
import { nativeFreshnessLine } from "@/app/lib/version-sync";
import { decodeNotificationTarget } from "@/app/lib/notification-target";
import {
  isCallDiagnosticsEnabled,
  setCallDiagnosticsEnabled,
  getCallDiagnosticsTextSince,
  callDiagnosticsCountSince,
  clearCallDiagnostics,
} from "@/app/lib/call-diagnostics";

// Von vite.config.ts via `define` injiziert (siehe call-diagnostics / SettingsScreen).
declare const __BUILD_DATE__: string;

/** Kennung einer Sonde. Neue Sonden hier ergänzen + in {@link DIAG_PROBES}. */
export type ProbeId =
  | "connection"
  | "push"
  | "sync"
  | "day"
  | "chat"
  | "cloud"
  | "discover"
  | "network"
  | "sensors";

/**
 * Sonden-Register. Reihenfolge = Bündel-Reihenfolge im Support-Block; die Anzeige-
 * Reihenfolge setzt die Diagnose-Seite selbst (DiagnosticsTab). Titel/Beschreibung
 * kommen aus i18n (`settings.diagnostics.<id>.*`), das Icon setzt die UI (lucide).
 * Eine neue Sonde besteht aus: Eintrag hier + i18n-Strings + den logDiag(id, …)-
 * Aufrufen an den passenden Code-Stellen (die `network`-Sonde braucht keine
 * Einhäng-Punkte — sie hört zentral an window.fetch mit, {@link installNetworkProbe}).
 */
export const DIAG_PROBES: readonly ProbeId[] = [
  "connection",
  "push",
  "sync",
  "day",
  "chat",
  "cloud",
  "discover",
  "network",
  "sensors",
];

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
// 619: „bereits gesendet"-Wasserzeichen je Sonde. Statt nach dem Senden ALLES zu
// löschen (Alt-Verhalten 569b), merkt sich das Gerät den Zeitstempel des zuletzt
// an den Support gesendeten Ereignisses. Beim nächsten Senden geht nur NEUES
// (t > Wasserzeichen) mit — der Nutzer muss nichts löschen oder markieren, schon
// gesendete Schritte tauchen kein zweites Mal im Support auf. Aras (619): „bereits
// gesendete Daten nicht mehr mitsenden".
const sentUntilKey = (id: ProbeId) => `aregoland_diag_${id}_sent_until`;
// Anruf-Diagnose hat ein eigenes Modul (call-diagnostics.ts); ihr Wasserzeichen
// liegt aber hier mit, weil das Support-Bündel an EINER Stelle gebaut wird.
const CALL_SENT_KEY = "aregoland_call_diag_sent_until";

function readSentUntil(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function writeSentUntil(key: string, t: number): void {
  try {
    localStorage.setItem(key, String(t));
  } catch {
    /* Speicher gesperrt — Wasserzeichen ist best-effort. */
  }
}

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

/**
 * 637 — Sammel-Zustand über ALLE Diagnose-Kategorien (die Sonden {@link DIAG_PROBES}
 * plus die Anruf-Diagnose als eigenes Modul). Für den Master-Schalter im Diagnose-
 * Bereich: `on === 0` → alles aus, `on === total` → alles an, sonst teilweise.
 */
export function diagnosticsEnabledSummary(): { on: number; total: number } {
  let on = 0;
  for (const id of DIAG_PROBES) if (isProbeEnabled(id)) on++;
  if (isCallDiagnosticsEnabled()) on++;
  return { on, total: DIAG_PROBES.length + 1 };
}

/**
 * 637 — Master-Schalter: ALLE Diagnose-Kategorien auf einen Schlag ein-/ausschalten
 * (jede Sonde plus die Anruf-Diagnose). Steuert wie die Einzel-Schalter nur das
 * Opt-in-Flag — es wird nichts gelöscht und nichts von allein gesendet (eiserne
 * Regel bleibt). Beim EINschalten der Push-Sonde wird — genau wie beim Einzel-
 * Schalter — einmalig der Push-Zustand vermerkt ({@link snapshotPushState}).
 */
export function setAllDiagnosticsEnabled(on: boolean): void {
  for (const id of DIAG_PROBES) {
    const was = isProbeEnabled(id);
    setProbeEnabled(id, on);
    if (on && !was && id === "push") snapshotPushState();
  }
  setCallDiagnosticsEnabled(on);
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
 * 619 — Anzahl NEUER Ereignisse seit dem letzten Senden an den Support (für die
 * Beilegen-Liste im Support-Chat: „nichts Neues" vs. „X neu"). Ereignisse bis zum
 * Wasserzeichen wurden bereits gesendet und gehen kein zweites Mal mit.
 */
export function probeNewCount(id: ProbeId): number {
  const since = readSentUntil(sentUntilKey(id));
  return getBuffer(id).reduce((n, e) => (e.t > since ? n + 1 : n), 0);
}

/** 619 — wie {@link probeNewCount}, aber für die Anruf-Diagnose (eigenes Modul,
 *  Wasserzeichen liegt hier). Für die Beilegen-Liste im Support-Chat. */
export function callDiagnosticsNewCount(): number {
  return callDiagnosticsCountSince(readSentUntil(CALL_SENT_KEY));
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
  return buildProbeText(title, getBuffer(id));
}

/** Den Mitschnitt aus einer konkreten Ereignis-Liste bauen (gemeinsame Basis für
 *  den vollen Mitschnitt {@link getProbeText} und den „nur Neues"-Block, 619). */
function buildProbeText(title: string, entries: DiagEntry[]): string {
  const info = getShellInfo();
  const platform = info
    ? `Android-Hülle ${info.versionName} (Build ${info.versionCode})`
    : isNativeShell()
      ? "native Hülle"
      : "Browser/PWA";

  const lines: string[] = [];
  // 658b: oberste Zeile = Aktualität der nativen Hülle (aktuell / VERALTET), damit
  // beim Lesen sofort klar ist, ob der Mitschnitt von einer alten App-Version kommt.
  lines.push(nativeFreshnessLine());
  lines.push(`Aregoland — ${title}`);
  lines.push(`App-Version: ${__APP_VERSION__} (${__GIT_HASH__}) — ${__BUILD_DATE__}`);
  lines.push(`Plattform: ${platform}`);
  if (info?.deviceModel) lines.push(`Gerät: ${info.deviceModel}`);
  lines.push(`Erstellt: ${clockTime(Date.now())}  (${new Date().toISOString()})`);
  lines.push(`Einträge: ${entries.length}`);
  lines.push("──────────────────────────────");

  if (entries.length === 0) {
    lines.push("(noch keine Ereignisse aufgezeichnet)");
    return lines.join("\n");
  }

  let prev = entries[0].t;
  for (const e of entries) {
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

// 571: lange, opake Segmente in den `path=`-Werten der Netz-Sonde stutzen. Ein
// Pfad wie /spaces/<spaceId> oder /join-requests/<gruenderId> trägt sonst eine
// identifizierende Kennung ins (private) Support-Issue. Kurze, sprechende
// Segmente (/push/call, /spaces, /turn-credentials, /user-cloud-file) bleiben —
// nur Segmente ab 16 ID-Zeichen werden auf „/…" gekürzt.
const PUBLIC_PATH_ID_RE = /\/[A-Za-z0-9_-]{16,}/g;

/**
 * Identifizierende Felder aus einem Diagnose-Text entfernen, bevor er in ein
 * ÖFFENTLICHES Issue wandert: Raum-/Geräte-IDs (auch gekürzte) raus, dazu lange
 * ID-Segmente in den Netz-Pfaden (571); alles Übrige (technische Schritte, Zeiten,
 * Version/Plattform, Host + sprechender Pfad) bleibt. IP-Adressen und Query-Teile
 * führt der Mitschnitt ohnehin nicht (die Netz-Sonde lässt die Query bewusst weg).
 */
export function redactDiagnosticsForPublic(text: string): string {
  return text
    .replace(PUBLIC_REDACT_RE, (_m, key) => `${key}=…`)
    .replace(/\bpath=(\S+)/g, (_m, p) => `path=${p.replace(PUBLIC_PATH_ID_RE, "/…")}`);
}

/**
 * 619 — Ergebnis von {@link buildSupportDiagnostics}: der fertige (kennungs-freie)
 * Block plus die Wasserzeichen, die NACH bestätigtem Versand zu setzen sind
 * ({@link commitSupportDiagnosticsSent}). `text` ist `null`, wenn keine
 * eingeschaltete Diagnose etwas NEUES seit dem letzten Senden hat.
 */
export interface SupportDiagnosticsBuild {
  text: string | null;
  /** Pro Quelle (Sonde/Anruf) das höchste mitgesendete Zeitstempel-Wasserzeichen. */
  watermarks: Array<{ key: string; t: number }>;
}

/**
 * Alle EINGESCHALTETEN Diagnosen (Anruf + Sonden) zu einem öffentlich teilbaren
 * Block bündeln — fürs automatische Beilegen beim Senden im Support-Chat (619: kein
 * eigener Knopf mehr). Es geht NUR mit, was seit dem letzten Senden NEU dazukam
 * (Wasserzeichen je Quelle); schon gesendete Schritte tauchen kein zweites Mal auf.
 * Liefert `text: null`, wenn nichts Neues anliegt. Der Block ist bereits von
 * Kennungen befreit ({@link redactDiagnosticsForPublic}); der Nutzer sieht ihn vor
 * dem Senden in der Beilegen-Vorschau. `probeTitle` löst den i18n-Titel je Sonde auf.
 */
export function buildSupportDiagnostics(probeTitle: (id: ProbeId) => string): SupportDiagnosticsBuild {
  const blocks: string[] = [];
  const watermarks: Array<{ key: string; t: number }> = [];

  if (isCallDiagnosticsEnabled()) {
    const since = readSentUntil(CALL_SENT_KEY);
    const part = getCallDiagnosticsTextSince(since);
    if (part.count > 0) {
      blocks.push(part.text);
      watermarks.push({ key: CALL_SENT_KEY, t: part.maxT });
    }
  }
  for (const id of DIAG_PROBES) {
    if (!isProbeEnabled(id)) continue;
    const since = readSentUntil(sentUntilKey(id));
    const fresh = getBuffer(id).filter((e) => e.t > since);
    if (fresh.length === 0) continue;
    blocks.push(buildProbeText(probeTitle(id), fresh));
    watermarks.push({ key: sentUntilKey(id), t: fresh.reduce((m, e) => Math.max(m, e.t), since) });
  }
  if (blocks.length === 0) return { text: null, watermarks: [] };
  return {
    text: `${SUPPORT_DIAG_MARKER}\n${redactDiagnosticsForPublic(blocks.join("\n\n"))}`,
    watermarks,
  };
}

/**
 * 619 — Wasserzeichen setzen, NACHDEM der Support-Versand bestätigt ist. Ab jetzt
 * gelten die mitgesendeten Schritte als „bereits gesendet" und gehen beim nächsten
 * Mal nicht erneut mit. Bei Sende-Fehler wird dies NICHT gerufen — dann darf der
 * Nutzer erneut senden, und dieselben Schritte gehen wieder mit. Die Mitschriebe
 * bleiben auf dem Gerät (kein Löschen mehr) — der Diagnose-Bereich zeigt sie weiter.
 */
export function commitSupportDiagnosticsSent(watermarks: Array<{ key: string; t: number }>): void {
  for (const w of watermarks) writeSentUntil(w.key, w.t);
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
export function getTechInfo(): {
  os: string;
  deviceType: "mobile" | "desktop";
  deviceModel: string | null;
  appVersion: string;
  platform: string;
  storagePersisted: boolean | null;
  storageUsageMb: number | null;
  storageQuotaMb: number | null;
} {
  const storage = getStoragePersistState();
  const toMb = (n: number | null) => (n === null ? null : Math.round(n / (1024 * 1024)));
  return {
    os: detectOs(),
    deviceType: detectDeviceType(),
    // 658b: konkretes Handy-Modell (Hersteller + Modell) aus der nativen Hülle —
    // hilft bei gerätespezifischen Fehlern. Fehlt im Browser/auf älteren Hüllen.
    deviceModel: getShellInfo()?.deviceModel ?? null,
    appVersion: `${__APP_VERSION__} (${__GIT_HASH__})`,
    platform: platformLabel(),
    // 799: Dauerhaft-Zusage + Belegung des Origin-Speichers — erste Frage bei
    // „meine Daten sind weg". Kennungsfrei (nur ja/nein + gerundete MB).
    storagePersisted: storage.persisted,
    storageUsageMb: toMb(storage.usageBytes),
    storageQuotaMb: toMb(storage.quotaBytes),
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
    ...(ti.deviceModel ? [`Handy-Modell: ${ti.deviceModel}`] : []),
    `App-Version: ${ti.appVersion}`,
    `Plattform: ${ti.platform}`,
    // 799: Speicher-Zusage + Belegung — erste Frage bei „meine Daten sind weg".
    `Speicher: ${storagePersistLine()}`,
  ].join("\n");
}

/** Speicher-Zeile für die Technischen Infos: Dauerhaft-Zusage + Belegung. */
function storagePersistLine(): string {
  const ti = getTechInfo();
  const grant =
    ti.storagePersisted === true
      ? "dauerhaft zugesichert"
      : ti.storagePersisted === false
        ? "KEINE Dauerhaft-Zusage"
        : "Zusage unbekannt";
  if (ti.storageUsageMb === null || ti.storageQuotaMb === null) return grant;
  return `${grant} · ${ti.storageUsageMb} MB von ${ti.storageQuotaMb} MB belegt`;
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
/**
 * 571 — grobe Größe eines Request-Bodys, NUR als Zahl (nie der Inhalt). Genug, um
 * „da gingen ~2 MB raus" zu zeigen, ohne irgendetwas vom Inhalt zu führen. Unbekannte
 * Body-Typen (Stream/FormData) liefern 0 → kein Größen-Hinweis.
 */
function estimateBodySize(body: BodyInit | null | undefined): number {
  try {
    if (!body) return 0;
    if (typeof body === "string") return body.length;
    if (body instanceof Blob) return body.size;
    if (body instanceof ArrayBuffer) return body.byteLength;
    if (ArrayBuffer.isView(body)) return body.byteLength;
    if (body instanceof URLSearchParams) return body.toString().length;
  } catch {
    /* egal — Größe ist nur ein Hinweis */
  }
  return 0;
}

/**
 * 571 — „Server-/Netz-Anfragen"-Sonde: legt EINMAL einen Mithörer um window.fetch,
 * der jede ausgehende Anfrage roh protokolliert — Methode, Host, Pfad, Status,
 * gesendete Bytes, Dauer. NIE der Inhalt, und ausdrücklich OHNE Query-Teil: dort
 * stecken Token, Signaturen und device_id (siehe spaces-api/cloud-api) — die bleiben
 * draußen. So sieht der Nutzer vollständig, WOHIN die App spricht und WOFÜR (Pfad),
 * ohne dass ein Kennungs-/Inhalts-Leck entsteht. Ist die Sonde aus, reicht der
 * Mithörer 1:1 durch (eine boolesche Prüfung Overhead).
 *
 * Reihenfolge: läuft in initDiagnosticsProbes NACH installBundleIntegrityHeader
 * (main.tsx) — window.fetch ist dann bereits der Bundle-Header-Wrapper; wir legen
 * uns als äußerste Schicht darüber und reichen an ihn durch.
 */
function installNetworkProbe(): void {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;
  const orig = window.fetch.bind(window);

  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!isProbeEnabled("network")) return orig(input as RequestInfo, init);

    let host = "?";
    let path = "?";
    let method = "GET";
    try {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : (input as Request).url;
      const u = new URL(raw, window.location.href);
      host = u.host; // KEIN u.search — Query trägt Token/Signatur/device_id
      path = u.pathname;
      method = (
        init?.method ?? (input instanceof Request ? input.method : "GET") ?? "GET"
      ).toUpperCase();
    } catch {
      /* nicht parsebar — best effort */
    }

    const t0 = Date.now();
    // Nur init.body wird vermessen — einen Request-Stream lesen wir NICHT (das
    // würde ihn verbrauchen). Größe ist ohnehin nur ein grober Hinweis.
    const sent = estimateBodySize(init?.body);
    const sentNote = sent > 0 ? ` sent=${sent}B` : "";

    return orig(input as RequestInfo, init).then(
      (res) => {
        logDiag(
          "network",
          `${method} ${res.status}`,
          `host=${host} path=${path}${sentNote} +${Date.now() - t0}ms`,
        );
        return res;
      },
      (err: unknown) => {
        logDiag("network", `${method} FAILED`, `host=${host} path=${path} ${String(err).slice(0, 60)}`);
        throw err;
      },
    );
  }) as typeof fetch;
}

/** Wasserstand der schon übernommenen nativen Push-Zeilen (ms). */
const NATIVE_PUSH_WATERMARK_KEY = "aregoland_diag_native_push_seen";

/**
 * Übernimmt die `fcm:push`-Zeilen aus dem persistenten nativen Mitschnitt in die
 * Push-Sonde. Die Hülle reicht den GANZEN Mitschnitt bei jedem Aufwachen erneut
 * durch — ein Wasserstand (jüngster schon übernommener Zeitstempel, in
 * localStorage, damit er einen WebView-Neustart übersteht) verhindert Doppel.
 *
 * Inhaltsfrei: die native Zeile trägt nur Typ, gekürzten Raum und ob die App
 * sichtbar war — keine Kennung, kein Inhalt.
 */
function mirrorNativePushEntries(raw: unknown): void {
  if (!isProbeEnabled("push")) return;
  let entries: { t?: unknown; ev?: unknown; d?: unknown }[];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return;
    entries = parsed as typeof entries;
  } catch {
    return;
  }
  let seenUpTo = 0;
  try { seenUpTo = Number(localStorage.getItem(NATIVE_PUSH_WATERMARK_KEY) ?? 0) || 0; } catch { /* egal */ }
  let newest = seenUpTo;
  for (const e of entries) {
    if (typeof e?.t !== "number" || typeof e?.ev !== "string") continue;
    if (e.t <= seenUpTo) continue;
    if (e.ev !== "fcm:push") continue; // nur die Push-Ankünfte, nicht der Anruf-Rest
    logDiag("push", "［nativ］ Push angekommen", typeof e.d === "string" ? e.d : undefined);
    if (e.t > newest) newest = e.t;
  }
  if (newest > seenUpTo) {
    try { localStorage.setItem(NATIVE_PUSH_WATERMARK_KEY, String(newest)); } catch { /* egal */ }
  }
}

export function initDiagnosticsProbes(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;

  // 571: Netz-Sonde — Mithörer um window.fetch (zentral, deckt alle Server-Kontakte).
  installNetworkProbe();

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
    // Nur der Screen wird protokolliert, nie die Kennung dahinter — der Screen
    // sagt „ein Chat", nicht „welcher". `decodeNotificationTarget` deckt beide
    // Transportformen ab: der native Weg trägt das Ziel als JSON-String
    // (Intent-Extras sind flach), andere als Objekt.
    const d = (e as CustomEvent<{ target?: unknown }>).detail;
    logDiag("push", "notification-clicked", `ziel=${decodeNotificationTarget(d?.target)?.screen ?? "?"}`);
  });
  // Sende-Seite: geht ein Weck-Ruf überhaupt raus, und was antwortet der Server?
  // Ohne diese Zeile ließ sich „beim Empfänger kommt nichts an" nicht von „es wurde
  // nie einer gesendet" unterscheiden. Inhaltsfrei — nur Typ + Ergebnis.
  window.addEventListener("aregoland-wakeup-sent", (e) => {
    const d = (e as CustomEvent<{ kind?: string; result?: string }>).detail;
    logDiag("push", "wakeup gesendet", `typ=${d?.kind ?? "?"} ergebnis=${d?.result ?? "?"}`);
  });
  // Registrierung der nativen Ereignis-Brücke — schlägt sie fehl, kommt vom
  // Gerät NIE ein `push-wakeup` an, und vorher sah man das nirgends.
  window.addEventListener("aregoland-native-bridge", (e) => {
    const d = (e as CustomEvent<{ event?: string; ok?: boolean }>).detail;
    logDiag("push", d?.ok ? "Brücke verbunden" : "BRÜCKE FEHLGESCHLAGEN", `ereignis=${d?.event ?? "?"}`);
  });
  // Angekommene Pushes aus dem PERSISTENTEN nativen Mitschnitt übernehmen.
  //
  // Warum das nötig ist: `aregolandnative:push-wakeup` wird IN die WebView
  // geschickt. Bei geschlossener App ist die WebView aber tot — also genau dann,
  // wenn ein Weck-Ruf überhaupt Sinn hat. Die Push-Sonde konnte einen solchen
  // Weck-Ruf deshalb NIE belegen, und ihr Schweigen sah fälschlich aus wie
  // „nichts angekommen". Die Hülle protokolliert jeden eingehenden FCM-Push
  // dagegen dauerhaft (`fcm:push`, überlebt die tote WebView) und reicht den
  // Mitschnitt beim nächsten Aufwachen durch — wir sortieren die Push-Zeilen
  // hier in die Push-Sonde ein (bisher landeten sie nur in der Anruf-Sonde).
  window.addEventListener("aregolandnative:call-native-diag", (e) => {
    const detail = (e as CustomEvent<{ entries?: unknown }>).detail;
    mirrorNativePushEntries(detail?.entries);
  });
  // Token-Registrierung beim Signaling-Server (von bridge.ts gefeuert, 564b).
  window.addEventListener("aregoland-push-register", (e) => {
    const ok = (e as CustomEvent<{ ok?: boolean }>).detail?.ok;
    logDiag("push", ok ? "token registered (Server)" : "token register FAILED");
  });
}
