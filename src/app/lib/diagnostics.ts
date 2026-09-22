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
 *   • guardian   — Verwalter-Brücke (2025, Card 11.45): die Bitten eines Kindes an
 *                  seine Verwalter und ihr Weg. Antwortet auf „mein Kind sagt, ich
 *                  müsse bestätigen, aber bei mir kommt nichts an" — Support #128
 *                  war genau das, und es gab keine Sonde, die BEIDE Seiten zeigt:
 *                  vom Verwalter-Gerät aus sah niemand, ob je eine Bitte ankam, vom
 *                  Kind-Gerät aus niemand, ob je eine rausging. Läuft auf beiden
 *                  Geräten und schreibt nur Sorte, Richtung und Ergebnis mit —
 *                  je Seite eine Sonde (`logGuardianOut` beim Kind,
 *                  `logGuardianIn` beim Verwalter, `guardian-bridge-diag.ts`).
 *   • delivery   — die Zustell-Tür (1825, Card 0.68): je Sendung an einen anderen
 *                  Menschen, was sie wirklich getan hat — Ziele, angenommen oder
 *                  nicht, Weckruf samt Antwort, direkt oder über den Notweg (aus
 *                  dem GEWÄHLTEN Kandidatenpaar), Netzart, Zeit bis zur Quittung.
 *                  Eigenes Modul (`delivery-diag.ts`), schreibt aber hier hinein.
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
import { rewriteForBackend } from "@/app/lib/server-base";
import { notifCapability, wakeChannelText } from "@/app/lib/notif-capability";
import { appStateLabel } from "@/app/lib/app-state";
import { getStoragePersistState } from "@/app/lib/storage-persist";
import { nativeFreshnessLine } from "@/app/lib/version-sync";
import { NOTIFICATION_TAP_PROBE_EVENT } from "@/app/lib/notification-target";
import {
  isCallDiagnosticsEnabled,
  setCallDiagnosticsEnabled,
  getCallDiagnosticsTextSince,
  callDiagnosticsCountSince,
  clearCallDiagnostics,
} from "@/app/lib/call-diagnostics";
// 959 — Quellen des Einstellungs-Sammlers ({@link getSettingsInfo}). Bewusst die
// vorhandenen Loader, nicht roher localStorage-Zugriff: sie kennen Standardwerte,
// Normalisierung und Verwalter-Vorrang (z.B. getRoomFloatingSettings, areLinksAllowed).
import { loadNotifSettings, type NotifSettings } from "@/app/lib/notif-settings";
import { loadPushTriggerSettings, type PushTriggerKey } from "@/app/lib/push-triggers";
import { getRoomFloatingSettings } from "@/app/lib/menschen-rooms";
import { getHelperConfig, listEnabledHelperSpaces } from "@/app/lib/space-helper";
import { areLinksAllowed } from "@/app/lib/allow-links";
// Effektiv-Leser der drei Zustände, die ein Verwalter setzen KANN. Bewusst nur
// diese drei und NICHT `isChildAccount`/`loadFskLevel`: sie liefern für jedes
// Konto ohne Verwalter-Vorgabe den erlaubenden Wert, verraten also den Konto-Typ
// nicht — anders als ein Merkmal, das es nur bei Kind-Konten gibt.
import { areChildCallsBlocked, areChildRoomLikesBlocked, loadChildWorldMode } from "@/app/lib/child-lock";
import { isLinkSafetyEnabled } from "@/app/lib/link-safety";
import { loadDiscoverableFields, DISCOVERABLE_KEY } from "@/app/lib/directory";
import { loadStorageLimit, formatBytes } from "@/app/lib/storage-limit";
import { loadTheme } from "@/app/lib/theme";
import { loadDashboardTilePrefs } from "@/app/lib/dashboard-tiles";
import { LANGUAGE_CODES, LANGUAGES } from "@/app/lib/languages";
import i18n, { UNCHOSEN_LANGUAGE, languageLoadFailed } from "@/i18n/i18n";
import { writeLocal, readLocal, localKey, localWriteRefusals, type LocalKey, localKeyFamily } from "@/app/lib/local-store";

// Von vite.config.ts via `define` injiziert (siehe call-diagnostics / SettingsScreen).
declare const __BUILD_DATE__: string;

/** Kennung einer Sonde. Neue Sonden hier ergänzen + in {@link DIAG_PROBES}. */
export type ProbeId =
  | "connection"
  | "delivery"
  | "push"
  | "sync"
  | "day"
  | "guardian"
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
  "delivery",
  "push",
  "sync",
  "day",
  "guardian",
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

// Die Sonden-Schlüssel sind EINE Familie (1685): Mitschnitt, Schalter und
// Wasserzeichen bleiben alle auf diesem Gerät.
const diagKey = localKeyFamily("aregoland_diag_", {
  stays: "diagnostics",
  why: "Mitschnitte der Diagnose-Sonden dieses Geräts samt Schaltern und Sende-Wasserzeichen.",
});
const storageKey = (id: ProbeId) => diagKey(id);
const enabledKey = (id: ProbeId) => diagKey(`${id}_enabled`);
// 619: „bereits gesendet"-Wasserzeichen je Sonde. Statt nach dem Senden ALLES zu
// löschen (Alt-Verhalten 569b), merkt sich das Gerät den Zeitstempel des zuletzt
// an den Support gesendeten Ereignisses. Beim nächsten Senden geht nur NEUES
// (t > Wasserzeichen) mit — der Nutzer muss nichts löschen oder markieren, schon
// gesendete Schritte tauchen kein zweites Mal im Support auf. Aras (619): „bereits
// gesendete Daten nicht mehr mitsenden".
const sentUntilKey = (id: ProbeId) => diagKey(`${id}_sent_until`);
// Anruf-Diagnose hat ein eigenes Modul (call-diagnostics.ts); ihr Wasserzeichen
// liegt aber hier mit, weil das Support-Bündel an EINER Stelle gebaut wird.
const CALL_SENT_KEY = localKey("aregoland_call_diag_sent_until", {
  stays: "diagnostics",
  why: "Wasserzeichen, bis wohin die Anruf-Diagnose dieses Geräts schon an den Support ging.",
});

function readSentUntil(key: string): number {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

function writeSentUntil(key: LocalKey, t: number): void {
  writeLocal(key, String(t));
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
    writeLocal(storageKey(id), JSON.stringify(buffers[id] ?? []));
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
  writeLocal(enabledKey(id), on ? "true" : "false");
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
  lines.push(`Stand der App: ${appStateLabel()}`);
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
  watermarks: Array<{ key: LocalKey; t: number }>;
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
  const watermarks: Array<{ key: LocalKey; t: number }> = [];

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
export function commitSupportDiagnosticsSent(watermarks: Array<{ key: LocalKey; t: number }>): void {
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
    appVersion: appStateLabel(),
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
    `Stand der App: ${ti.appVersion}`,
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

/* ══════════════════════════════════════════════════════════════════════════════
 * 959 — „Meine Einstellungen beilegen": die Schalter-Stellungen des Nutzers
 * ══════════════════════════════════════════════════════════════════════════════
 *
 * Zweiter Sammler neben {@link getTechInfo}/{@link buildTechInfoBlock}. Anlass
 * (Aras): Sind bei jemandem z.B. die Nachrichten-Benachrichtigungen aus und er
 * weiß es nicht, sieht der Support das heute nicht — die Schalter-Stellung
 * erklärt einen großen Teil der Anliegen.
 *
 * POSITIV-LISTE, KEIN NEGATIV-FILTER. Jede Zeile steht unten einzeln und
 * ausbuchstabiert im Code. Was hier nicht steht, geht NIE mit — eine später
 * dazukommende Einstellung kann also nicht versehentlich mit rausrutschen. Eine
 * neue Einstellung mitzuschicken heißt: hier bewusst eine Zeile ergänzen.
 *
 * NIE MIT REIN: Anzeigename, Spitzname, Profilbild, AL-ID, Geräte-ID/-Name,
 * Cloud-Zugang (Konto, URL, Bucket, Beschriftung), Kontakt-/Haus-/Verwalter-/
 * Kind-Namen, eigene Kachel-Beschriftungen, irgendein Freitext. Wo eine
 * Einstellung an konkreten Häusern/Räumen hängt, geht nur die ANZAHL mit, nie
 * welche. Streng kennungsfrei wie {@link getTechInfo}.
 *
 * DEUTSCH HARTKODIERT — wie {@link buildTechInfoBlock} und {@link getProbeText}:
 * Das hier ist der Inhalt, der ins Anliegen geht, kein UI-Chrome. Die Liste unter
 * dem Schalter im Support-Chat zeigt exakt diese Zeilen; nur so heißt „du siehst,
 * was mitgeht" wirklich, was es sagt. Über i18n übersetzte Labels würden die
 * Vorschau vom tatsächlich Gesendeten trennen — und der Support liest deutsch.
 *
 * NUR DER WERT, NIE DAS WER/WARUM (Aras: „Diese einstellung ist an/aus. Wer oder
 * warum oder wie sollte uns doch egal sein"). Eine Zeile ist Label + Wert, sonst
 * nichts. Auch eine Einstellung, die ein Verwalter für ein Kind gesperrt hat,
 * steht mit ihrem Wert drin — sie SOLL drinstehen, denn genau sie erklärt „bei mir
 * geht Anrufen nicht". Nur der Zusatz fehlt: kein „gesperrt", kein „vom Verwalter",
 * kein „(Standard)". Auch „Standard" ist ein Warum — darum trägt keine Zeile mehr
 * eine solche Marke.
 *
 * Gelesen wird immer der EFFEKTIVE Zustand, nie der Konto-Typ. Die Leser
 * (`areChildCallsBlocked`, `loadChildWorldMode`, `areChildRoomLikesBlocked`,
 * `areLinksAllowed`) liefern für ein Konto ohne Verwalter-Vorgabe von selbst den
 * erlaubenden Wert — deshalb braucht keine Zeile ein `if`. Draußen bleiben
 * FSK-Stufe und „Kind-Konto ja/nein": das sind keine Einstellungen, sondern
 * Konto-Merkmale, an denen man ein Kind erkennt (Aras).
 *
 * Das Heikle dabei: ABWESENHEIT verrät genauso viel wie ein Wert. Eine Zeile, die
 * nur bei Erwachsenen steht (oder nur bei Kindern), sagt dasselbe wie ihr Inhalt.
 * Der Block hat darum bei JEDEM Konto denselben Zeilen-Aufbau — gleiche Gruppen,
 * gleiche Zeilen, gleiche Reihenfolge; nur die Werte dürfen sich unterscheiden.
 * Eine neue Zeile also NIE in ein `if` hängen, und keine Zeile aus etwas bauen,
 * das es nur bei einem Konto-Typ gibt.
 *
 * KEIN NETZ, KEIN SERVER: alles kommt aus dem localStorage dieses Geräts bzw. aus
 * Browser-Zuständen (Berechtigung, Hülle). Der Sammler schreibt nichts.
 */

/** Marker-/Trenn-Kopf des Einstellungs-Blocks (auch De-Dupe-Marker). */
export const SETTINGS_INFO_MARKER = "════ Meine Einstellungen (ohne persönliche Kennungen) ════";

// Schlüssel, die hier roh gelesen werden (ihr Modul führt keine exportierte
// Konstante). Wird einer davon umbenannt, meldet die Liste still den Standard —
// die Herkunft steht deshalb dabei.
/** Profil-Sichtbarkeit (`MenschenSettingsTab.tsx`, `loadPrivacyVisibility`). */
const PRIVACY_VISIBILITY_KEY = "aregoland_privacy_visibility";
/** Wolke-Sicherung an/aus (`cloud-backup-engine.ts`, `isCloudBackupEnabled`). */
const CLOUD_BACKUP_ENABLED_KEY = "aregoland_cloud_backup_enabled";
/** Wolke-Anbieter-Verzeichnis (`cloud-index-sync.ts`, Datensatz-Art `providerAccountRef`). */
const CLOUD_PROVIDERS_KEY = "aregoland_cloud_index_providers";
/** Häuser-Liste — nur für die id, um Stumm-Stellungen zu zählen (`menschen-rooms.ts`). */
const SPACES_KEY = "aregoland_spaces";
/** UI-Sprache (`AppSettingsTab.tsx` / `guardian-settings.ts`). */
const LANGUAGE_KEY = "aregoland_language";
/** Startbildschirm (`StartScreenSettingsTab.tsx` / `App.tsx`). */
const START_SCREEN_KEY = "aregoland_start_screen";

/** Gliederung der Werte-Liste. Reihenfolge = Anzeige- und Block-Reihenfolge. */
export type SettingsGroupId =
  | "notifications"
  | "calls"
  | "content"
  | "visibility"
  | "storage"
  | "display";

/** Überschriften der Gruppen, in Anzeige-Reihenfolge. */
export const SETTINGS_GROUPS: ReadonlyArray<{ id: SettingsGroupId; title: string }> = [
  { id: "notifications", title: "Benachrichtigungen" },
  { id: "calls", title: "Anrufe & Netz" },
  { id: "content", title: "Inhalte" },
  { id: "visibility", title: "Sichtbarkeit" },
  { id: "storage", title: "Speicher & Wolke" },
  { id: "display", title: "Darstellung" },
];

export interface SettingsInfoRow {
  group: SettingsGroupId;
  /** Deutsches Label — steht so in der Liste UND im gesendeten Block. */
  label: string;
  /** Fertiger Wert-Text ("an", "aus", "2 von 7 Häusern stumm"). */
  value: string;
}

const onOff = (on: boolean) => (on ? "an" : "aus");

/** Gespeichertes JSON-Objekt eines Schlüssels roh lesen — Basis der Standard-Erkennung. */
function readStoredObject(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Kompakte Zeile für eine Gruppe gleichartiger Schalter: nennt nur die
 * AUSgeschalteten. Alles an → „alle an". So bleibt die Liste lesbar, ohne dass
 * eine abgeschaltete Meldungs-Art untergeht.
 */
function offListValue(labels: ReadonlyArray<[label: string, on: boolean]>): string {
  const off = labels.filter(([, on]) => !on).map(([label]) => label);
  if (off.length === 0) return "alle an";
  if (off.length === labels.length) return "alle aus";
  return `aus: ${off.join(", ")}`;
}

/** „in keinem Haus" / „in 1 Haus" / „in 3 Häusern" — immer nur die Anzahl, nie welche. */
function inHouses(n: number): string {
  if (n === 0) return "in keinem Haus";
  return n === 1 ? "in 1 Haus" : `in ${n} Häusern`;
}

/** Zählt Häuser/Räume mit einer bestimmten Benachrichtigungs-Stellung — nur die Anzahl, nie welche. */
function countSpacesWithMutedNotifications(): { muted: number; total: number } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SPACES_KEY) ?? "[]");
    if (!Array.isArray(raw)) return { muted: 0, total: 0 };
    // Bewusst NUR die id jedes Hauses anfassen (für die Stellung), nie Name/Bild.
    const ids = raw
      .map((s) => (s && typeof s === "object" ? (s as { id?: unknown }).id : null))
      .filter((id): id is string => typeof id === "string");
    // Über den Loader, nicht roh: `getRoomFloatingSettings` normalisiert einen alten
    // "all"-Wert ohne `modeChosen` still auf "mentions" — ein roher Parse läge falsch.
    // Je Haus einzeln absichern: ein kaputter Eintrag darf nicht die ganze
    // Zählung auf „0 von 0" fallen lassen (das läse sich wie „keine Häuser").
    let muted = 0;
    for (const id of ids) {
      try {
        if (getRoomFloatingSettings(id).notifications === "muted") muted++;
      } catch {
        /* unlesbare Stellung — zählt als nicht stumm */
      }
    }
    return { muted, total: ids.length };
  } catch {
    return { muted: 0, total: 0 };
  }
}

/** Anbieter-ARTEN der Wolke-Sicherung — nur die Art, nie Konto, Beschriftung, URL oder Bucket. */
function cloudProviderKinds(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CLOUD_PROVIDERS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const kinds = new Set<string>();
    for (const rec of raw) {
      // Positiv-Liste auch hier: aus dem Datensatz wird AUSSCHLIESSLICH das Feld
      // `provider` gelesen. `id`, `label` und `config` tragen Konto/Endpunkt.
      const p = rec && typeof rec === "object" ? (rec as { provider?: unknown }).provider : null;
      const kind = typeof p === "string" ? labelFrom(CLOUD_PROVIDER_LABELS, p) : null;
      if (kind) kinds.add(kind);
    }
    return [...kinds];
  } catch {
    return [];
  }
}

/**
 * Wert aus einer Positiv-Liste holen. Bewusst über `hasOwnProperty` statt eines
 * direkten Zugriffs: Ein im Speicher stehendes `"__proto__"`/`"constructor"`
 * träfe sonst die Prototyp-Kette und lieferte ein OBJEKT bzw. eine FUNKTION
 * statt eines Textes. Die Wächter `?? …`/`|| …` greifen dabei nicht (beides ist
 * weder null noch falsy) — in der Werte-Liste des Support-Chats wäre das ein
 * Absturz („Objects are not valid as a React child"), also genau dort, wo der
 * Nutzer sein Problem melden will; im gesendeten Block stünde Unsinn.
 * Kein Treffer = null → der Aufrufer nimmt den Standard.
 */
function labelFrom(table: Record<string, string>, key: string | null | undefined): string | null {
  if (!key || !Object.prototype.hasOwnProperty.call(table, key)) return null;
  const value = table[key];
  return typeof value === "string" ? value : null;
}

/** Bekannte Anbieter-Arten. Was nicht drin steht, geht nicht mit (Positiv-Liste). */
const CLOUD_PROVIDER_LABELS: Record<string, string> = {
  "google-drive": "Google Drive",
  nextcloud: "Nextcloud",
  "custom-s3": "S3",
  // Alt-Kennung desselben Anbieters (cloud-storage-adapter.ts bedient sie weiter).
  s3: "S3",
  webdav: "WebDAV",
  onedrive: "OneDrive",
  "aregoland-desktop": "Aregoland-PC",
};

/** Start-Bildschirm: Positiv-Liste. Ein unbekannter Wert wird nicht ausgegeben. */
const START_SCREEN_LABELS: Record<string, string> = {
  dashboard: "Startseite",
  menschen: "Menschen",
  calendar: "Alltag",
  spaces: "Haus",
  discover: "Entdecken",
  world: "Welt",
  cloud: "Wolke",
  // Alt-Werte, die die Boot-Migration in App.tsx umschreibt. Sie können eine
  // Sitzung überleben (die Migration kehrt vorher zurück, wenn eine gemerkte
  // Stelle den Bildschirm beansprucht) — ohne sie meldete der Block „Startseite".
  community: "Haus",
  chatList: "Menschen",
  chats: "Menschen",
  people: "Menschen",
  contacts: "Menschen",
  calls: "Menschen",
  connect: "Entdecken",
};

/** Kacheln der Startseite — feste Modul-Namen, keine eigenen Beschriftungen. */
const TILE_LABELS: Record<string, string> = {
  menschen: "Menschen",
  calendar: "Alltag",
  kreis: "Kreis",
  community: "Haus",
  world: "Welt",
  discover: "Entdecken",
  money: "Geld",
  cloud: "Wolke",
  diary: "Tagebuch",
};

/** Schriftgrößen-Stufen (theme.ts `FontSize`) auf deutsch. */
const FONT_SIZE_LABELS: Record<string, string> = {
  small: "klein",
  normal: "normal",
  large: "groß",
  xlarge: "sehr groß",
};

/** Sprach-Code plus Eigenname — der Code allein ist für den Support mehrdeutig. */
function languageLabel(code: string): string {
  const name = LANGUAGES.find((l) => l.code === code)?.name;
  return name ? `${code} — ${name}` : code;
}

/** Profil-Sichtbarkeit: nur die Stufe, nie die gewählten Kontakt-Kategorien. */
const VISIBILITY_LABELS: Record<string, string> = {
  all: "alle",
  custom: "ausgewählte",
  none: "niemand",
};

/**
 * Die Werte-Liste für die Anzeige unter dem Schalter — und zugleich die Quelle
 * des gesendeten Blocks ({@link buildSettingsBlock}). Rein lesend.
 */
export function getSettingsInfo(): SettingsInfoRow[] {
  const rows: SettingsInfoRow[] = [];
  // Eine Zeile ist NUR Label + Wert. Kein „Standard", kein „gesperrt", kein „vom
  // Verwalter" — jede solche Beifügung ist ein Warum, und das geht den Support
  // nichts an (Aras: „Wer oder warum oder wie sollte uns doch egal sein").
  const add = (group: SettingsGroupId, label: string, value: string) =>
    rows.push({ group, label, value });

  // ── Benachrichtigungen ──────────────────────────────────────────────────────
  const notif = loadNotifSettings();
  add("notifications", "Push (Hauptschalter)", onOff(notif.push));
  add("notifications", "Nachrichten", onOff(notif.messages));
  add("notifications", "Anrufe", onOff(notif.calls));
  add("notifications", "Ton", onOff(notif.sounds));
  const wakeKinds: ReadonlyArray<[string, keyof NotifSettings]> = [
    ["Kontakte", "contact"],
    ["Kalender", "calendar"],
    ["Aufgaben", "task"],
    ["Listen", "list"],
    ["Dateien", "files"],
    ["Kreis-Momente", "moments"],
    ["Familie/Verwalter", "family"],
    ["Haus/Raum", "spaces"],
    ["Erinnerungen", "reminders"],
  ];
  add("notifications", "Weck-Meldung je Art", offListValue(wakeKinds.map(([l, k]) => [l, notif[k]])));
  add("notifications", "Erinnerung nennt den Termin", onOff(notif.reminderTitle));

  const triggers = loadPushTriggerSettings();
  const triggerLabels: ReadonlyArray<[string, PushTriggerKey]> = [
    ["Aufgabe erledigt", "task_member_done"],
    ["Aufgabe verschoben", "task_member_snoozed"],
    ["Listen-Punkt erledigt", "list_item_member_done"],
    ["Schwelle erreicht", "task_threshold_reached"],
    ["Oberaufgabe automatisch fertig", "task_parent_auto_done"],
    ["Aufgabe gemeldet", "task_member_reported"],
    ["Freigabe entschieden", "task_approval_decided"],
  ];
  add(
    "notifications",
    "Push-Trigger (Aufgaben & Listen)",
    offListValue(triggerLabels.map(([l, k]) => [l, triggers[k]])),
  );

  add("notifications", "System-Berechtigung", notificationPermission());
  add("notifications", "Weck-Kanal", wakeChannelLabel());
  // 1336: Was das Gerät WIRKLICH kann. Die Schalter darüber sind der gespeicherte
  // Wunsch des Nutzers — sie stehen auf „an", auch wenn das Betriebssystem alles
  // abweist. Genau so war der Mitschnitt von Aras' PC zu lesen: sechs Schalter
  // „an", und angekommen ist nie etwas. Ohne diese zwei Zeilen muss jeder Leser
  // sich das aus „System-Berechtigung" selbst zusammenreimen — und wer es
  // übersieht, sucht den Fehler im Versand statt am Gerät.
  const cap = notifCapability();
  add("notifications", "Meldungen möglich", cap.systemNotifications ? "ja" : "nein");
  add("notifications", "Wecken bei geschlossener App", cap.wakeWhenClosed ? "ja" : "nein");

  const spaces = countSpacesWithMutedNotifications();
  add("notifications", "Häuser stummgeschaltet", `${spaces.muted} von ${spaces.total}`);

  // ── Anrufe & Netz ───────────────────────────────────────────────────────────
  // Der EFFEKTIVE Zustand, nicht der Konto-Typ: `areChildCallsBlocked` liefert für
  // jedes Konto ohne Verwalter-Vorgabe schlicht „nicht gesperrt" → „an". Deshalb
  // steht die Zeile bei JEDEM Konto und braucht kein `if`.
  add("calls", "Anrufen erlaubt", onOff(!areChildCallsBlocked()));
  const helperSpaces = listEnabledHelperSpaces();
  add("calls", "Netzwerk-Helfer aktiv", inHouses(helperSpaces.length));
  // Nur die ANZAHL der Häuser mit erlaubtem Mobilfunk-Relay, nie welche.
  const relaySpaces = helperSpaces.filter((id) => getHelperConfig(id).mobileData);
  add("calls", "Mobilfunk-Relay erlaubt", inHouses(relaySpaces.length));

  // ── Inhalte ─────────────────────────────────────────────────────────────────
  // Alle vier über ihren Effektiv-Leser: welche Quelle den Wert liefert (Selbst-
  // Wahl oder Verwalter-Vorgabe), entscheiden die Leser intern — nach außen ist
  // es einfach der Zustand der Einstellung.
  add("content", "Links erlauben", onOff(areLinksAllowed()));
  add("content", "Links auf Gefahren prüfen", onOff(isLinkSafetyEnabled()));
  const world = loadChildWorldMode();
  // Drei Stufen statt zwei: „eingeschränkt" als „aus" zu melden wäre falsch (die
  // Welt läuft ja), als „an" ebenso (sie läuft eben nicht ganz) — und genau danach
  // fragt der Support.
  add("content", "Welt", world === "off" ? "aus" : world === "limited" ? "eingeschränkt" : "an");
  add("content", "Gefällt-mir", onOff(!areChildRoomLikesBlocked()));

  // ── Sichtbarkeit ────────────────────────────────────────────────────────────
  add("visibility", "Im Verzeichnis auffindbar", onOff(readFlag(DISCOVERABLE_KEY, "true")));
  const fields = loadDiscoverableFields();
  add(
    "visibility",
    "Auffindbar über",
    // Nur WELCHE Feld-ARTEN freigegeben sind — nie deren Inhalt (Name, Spitzname, AL-ID).
    offListValue([
      ["AL-ID", fields.alId],
      ["Vorname", fields.firstName],
      ["Nachname", fields.lastName],
      ["Spitzname", fields.nickname],
    ]),
  );
  const privacy = readStoredObject(PRIVACY_VISIBILITY_KEY);
  // Nur die Stufe je Bereich; die `*Cats`-Listen (gewählte Kontakt-Kategorien)
  // bleiben bewusst draußen. Die Vorgaben decken sich mit loadPrivacyVisibility.
  const privacyAreas: ReadonlyArray<[string, string, string]> = [
    ["Persönliches", "personal", "all"],
    ["Adresse", "address", "custom"],
    ["Kontakt", "contact", "custom"],
    ["Sozial", "social", "all"],
  ];
  add(
    "visibility",
    "Profil sichtbar für",
    privacyAreas
      .map(([title, field, fallback]) => {
        const v = privacy?.[field];
        const level = (typeof v === "string" ? labelFrom(VISIBILITY_LABELS, v) : null) ?? VISIBILITY_LABELS[fallback];
        return `${title}: ${level}`;
      })
      .join(" · "),
  );

  // ── Speicher & Wolke ────────────────────────────────────────────────────────
  const limit = loadStorageLimit();
  add("storage", "Speicher-Limit", limit === null ? "unbegrenzt" : formatBytes(limit));
  add("storage", "Wolke-Sicherung", onOff(readFlag(CLOUD_BACKUP_ENABLED_KEY, "true")));
  const providers = cloudProviderKinds();
  add("storage", "Wolke-Anbieter-Art", providers.length ? providers.join(", ") : "keiner eingerichtet");

  // 2079l: did the key store refuse anything? The storage line above comes from
  // `navigator.storage.estimate()`, which counts the key store NOT AT ALL — so
  // the dump attached to #135 could neither confirm nor refute the premise our
  // own explanation rests on. Here stands the bare fact: whether a write was
  // refused, whether a stand is still waiting, and who can resolve it. No key
  // names and no values (**R10**).
  //
  // The line stands ALWAYS. „nichts abgelehnt" answers the same question as a
  // refusal does, and only a line that is always there makes the silence
  // readable — a row that appears solely in the bad case is one a reader cannot
  // tell from a row that was never built.
  const refusals = localWriteRefusals();
  add(
    "storage",
    "Schlüssel-Speicher",
    refusals.session === 0 && refusals.shelved === 0
      ? "nichts abgelehnt"
      : [
          `${refusals.session} Ablehnung${refusals.session === 1 ? "" : "en"} seit dem Start`,
          `${refusals.shelved} auf dem Nachhol-Brett`,
          refusals.reason === "full"
            ? "gerade voll"
            : refusals.reason === "blocked"
              ? "Browser lässt uns nicht schreiben"
              : "gerade wieder schreibbar",
        ].join(" · "),
  );

  // ── Darstellung ─────────────────────────────────────────────────────────────
  // Without a choice of their own the language chooser comes at the start
  // (hasChosenLanguage in i18n.ts reads this key only, no device language).
  const storedLang = readLocal(LANGUAGE_KEY);
  add("display", "Sprache", languageLabel(storedLang && LANGUAGE_CODES.has(storedLang) ? storedLang : "de"));
  // 2079: … and beside it, WHAT the app is really running on. The two can drift
  // apart, and exactly then the person sees a half-translated screen. In
  // Support #135 this line read „Sprache: de — Deutsch" while the app was
  // running on the first-start vocabulary — the report hid the very state it
  // was about.
  //
  // 2079i: AND THE LANGUAGE CODE ALONE DOES NOT SEPARATE THE TWO STATES. There
  // is a second, reachable one in which the choice IS in the store, the start
  // binds it, and the language file then fails to load: `i18n.language` stands
  // on „de" while every text comes out of the first-start vocabulary. Measured
  // (every locale request aborted, cold start): `i18n.language=de`,
  // `common.retry`=„Retry", and the drift line silent, because both sides read
  // „de". The next such report would have hidden the state exactly as #135 did.
  // What separates them is not the code but whether the running language really
  // carries its language file — `languageLoadFailed()` knows it.
  //
  // Three outcomes, and they are three different states with three different
  // people who can resolve them: nothing to say · the start never applied the
  // choice (ours) · the choice was applied but its file is not there (needs
  // internet once, and the notice at the start says so).
  const runningLang = i18n.language;
  const fileMissing = languageLoadFailed(runningLang);
  if (runningLang !== storedLang || fileMissing) {
    add(
      "display",
      "Sprache läuft auf",
      fileMissing
        ? "Erst-Start-Wortschatz (Sprachdatei nicht geladen)"
        : runningLang === UNCHOSEN_LANGUAGE
          ? "Erst-Start-Wortschatz (Wahl nicht angewendet)"
          : languageLabel(runningLang),
    );
  }

  const theme = loadTheme();
  add("display", "Erscheinungsbild", theme.dark ? "dunkel" : "hell");
  add("display", "Schriftgröße", labelFrom(FONT_SIZE_LABELS, theme.fontSize) ?? FONT_SIZE_LABELS.normal);
  add("display", "Bewegung reduziert", onOff(theme.reduceMotion));
  add(
    "display",
    "Startbildschirm",
    labelFrom(START_SCREEN_LABELS, readStoredValue(START_SCREEN_KEY)) ?? START_SCREEN_LABELS.dashboard,
  );
  // Nur die festen Modul-Namen der ausgeblendeten Kacheln — eigene Beschriftungen
  // (`customLabel`) sind Freitext und bleiben draußen.
  const hidden = loadDashboardTilePrefs()
    .filter((pref) => !pref.visible)
    .map((pref) => labelFrom(TILE_LABELS, pref.id))
    .filter((label): label is string => !!label);
  add("display", "Ausgeblendete Module", hidden.length ? hidden.join(", ") : "keine");

  return rows;
}

/** Einzelnen String-Wert roh lesen (nur für Schlüssel, die keinen Loader haben). */
function readStoredValue(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Schalter, der als String abgelegt ist ("1"/"true") — an, wenn er genau so dasteht. */
function readFlag(key: string, onValue: string): boolean {
  return readStoredValue(key) === onValue;
}

/**
 * Den Einstellungs-Block als anhängbaren Text bauen. Deutsche Labels wie in
 * {@link buildTechInfoBlock}. Geht nur mit, wenn der Nutzer den Schalter
 * „Meine Einstellungen beilegen" eingeschaltet hat.
 */
export function buildSettingsBlock(): string {
  const rows = getSettingsInfo();
  const lines: string[] = [SETTINGS_INFO_MARKER];
  for (const group of SETTINGS_GROUPS) {
    const groupRows = rows.filter((r) => r.group === group.id);
    if (!groupRows.length) continue;
    lines.push(`— ${group.title} —`);
    for (const r of groupRows) lines.push(`${r.label}: ${r.value}`);
  }
  return lines.join("\n");
}

/**
 * Einmal-Schnappschuss des Push-Zustands — beim EINschalten der Push-Sonde
 * aufgerufen (ProbeSection), damit gleich oben im Mitschnitt steht, ob die
 * Berechtigung erteilt ist und ob die Hülle überhaupt einen Weck-Kanal hat. Genau
 * das ist die erste Frage bei „ich werde nicht benachrichtigt".
 */
export function snapshotPushState(): void {
  logDiag("push", "Zustand beim Einschalten", `Berechtigung=${notificationPermission()} Weck-Kanal=${wakeChannelLabel()}`);
}

/** Roher Stand der System-Berechtigung fürs Benachrichtigen ("granted"/"denied"/"default"). */
function notificationPermission(): string {
  try {
    if (typeof Notification !== "undefined") return Notification.permission;
  } catch {
    /* kein Notification-API (alte WebView) — bleibt unbekannt */
  }
  return "unbekannt";
}

/**
 * Über welchen Kanal kann dieses Gerät bei geschlossener App geweckt werden?
 *
 * 1336: Kommt jetzt aus `notif-capability.ts` — derselben Stelle, aus der auch
 * der sichtbare Hinweis in den Einstellungen stammt. Vorher rechnete diese Zeile
 * es selbst aus und sagte für ALLES, was keine native Hülle ist, „Web-Push/PWA".
 * Für die PC-App stimmte das nicht: Sie liegt auf `tauri.localhost`, bekommt dort
 * keinen Service Worker (siehe `main-app.tsx`) und hat damit gar keinen Kanal.
 * Der Mitschnitt behauptete also einen Weck-Weg, den es nicht gab — und wer ihn
 * las, suchte den Fehler anschließend an der falschen Stelle.
 */
function wakeChannelLabel(): string {
  return wakeChannelText();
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
      // 2043: Den Ort protokollieren, an den die Anfrage WIRKLICH geht. Diese Sonde
      // liegt als äußerste Schicht über dem Bundle-Wrapper (Reihenfolge oben) — sie
      // sieht den Pfad also VOR dem Backend-Rewrite. In der eingebetteten Hülle stand
      // damit bei JEDEM Server-Aufruf `host=tauri.localhost`, obwohl er über den
      // nativen Weg an `app.aregoland.eu` ging: die Sonde zeigte auf das lokale
      // Bundle und der Status auf den echten Server, und eine Ferndiagnose las daraus
      // einen Fehler im lokalen Bundle (2043, aufgefallen bei Support #129). Der
      // Rewrite ist reine Adress-Rechnung ohne Nebenwirkung, die Anfrage selbst
      // bleibt unberührt — hier wird nur die Anzeige geradegerückt.
      const u = new URL(rewriteForBackend(raw), window.location.href);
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
const NATIVE_PUSH_WATERMARK_KEY = localKey("aregoland_diag_native_push_seen", {
  stays: "diagnostics",
  why: "Wasserstand der schon übernommenen nativen Push-Zeilen dieses Geräts.",
});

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
    writeLocal(NATIVE_PUSH_WATERMARK_KEY, String(newest));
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
  // 2037c: the line hangs on the inbox's DECISION, no longer on the raw
  // `aregolandnative:notification-clicked`. It used to stand once per delivery
  // and carried nothing but the target — in Support #129 that was 38 times for
  // two real taps, and the dump did not say whether the app jumped 38 times or
  // once. Now it carries which tap it was (`tid`, shortened) and whether that
  // moved the app (`sprung`). `nachgereicht` says whether the delivery came out
  // of the shell's buffer instead of from the tap itself — only a shell that
  // knows the flag reports it, until then it is silently absent.
  //
  // Only the screen is written down, never the id behind it — the screen says
  // "a chat", not "which". The `tid` is a running number of this device, cut to
  // its last four digits: it tells two taps apart and carries nothing else.
  // The text of the line stays German: it is what the user reads in the
  // shareable diagnosis.
  window.addEventListener(NOTIFICATION_TAP_PROBE_EVENT, (e) => {
    const d = (e as CustomEvent<{
      screen?: string | null;
      tid?: number | null;
      outcome?: string;
      replayed?: boolean | null;
    }>).detail;
    const tid = typeof d?.tid === "number" ? String(d.tid).slice(-4) : "?";
    const replay = d?.replayed === true ? " nachgereicht=ja" : d?.replayed === false ? " nachgereicht=nein" : "";
    // 2037p: four outcomes, because „it arrived" and „the app jumped" are not
    // the same thing and the difference is where a tap used to get lost.
    const outcome =
      d?.outcome === "delivered" ? "ja"
      : d?.outcome === "buffered" ? "noch nicht (App startet)"
      : d?.outcome === "duplicate" ? "nein (schon behandelt)"
      : d?.outcome === "undecodable" ? "nein (Ziel unlesbar — App zu alt?)"
      : "?";
    logDiag("push", "notification-clicked", `ziel=${d?.screen ?? "?"} tid=${tid} sprung=${outcome}${replay}`);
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
