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
 *     kopiert/teilt ihn SELBST (kein Auto-Upload).
 *   • AUSNAHME NUR IN DER ENTWICKLUNGSPHASE (2166, Aras): solange
 *     `DEVELOPMENT_PHASE` steht, ist jede Sonde AN, wo der Nutzer nie gewählt
 *     hat, und „Automatisch senden" schickt die Mitschnitte einmal am Tag an die
 *     Entwickler (diagnostics-auto-send.ts). Ein bewusstes „aus" bleibt aus. Die
 *     Seite sagt das offen; was nach der Phase zurück muss: Card 2.3.6.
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

import { getShellInfo, isNativeShell, nativeDeviceLog } from "@/app/lib/native/bridge";
import { rewriteForBackend } from "@/app/lib/server-base";
import { wakeChannelText } from "@/app/lib/notif-capability";
import { appStateLabel } from "@/app/lib/app-state";
import { nativeFreshnessLine } from "@/app/lib/version-sync";
import { NOTIFICATION_TAP_PROBE_EVENT, NOTIFICATION_TAP_CLAIM_EVENT, NOTIFICATION_TARGET_RESOLVED_EVENT } from "@/app/lib/notification-target";
import { isCallDiagnosticsEnabled, setCallDiagnosticsEnabled } from "@/app/lib/call-diagnostics";
import { writeLocal, readLocal, dropLocal, localKey, localKeyFamily } from "@/app/lib/local-store";
import { clockTime, entryLines } from "@/app/lib/diag-time";
import { DEVELOPMENT_PHASE } from "@/app/lib/development-phase";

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
 * Sonden-Register. Die Anzeige-Reihenfolge setzt die Diagnose-Seite selbst
 * (DiagnosticsTab). Titel/Beschreibung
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
  /** 3630j: how often this line came in a row (absent = once). */
  n?: number;
  /** 3630j: when it came the last time (epoch ms; absent = `t`). */
  tl?: number;
}

const MAX_ENTRIES = 240;

/**
 * 3630j — a line that comes again within {@link REPEAT_WINDOW_MS} and among the
 * last {@link REPEAT_LOOKBACK} entries is counted on its first entry instead of
 * taking a new one. The 240 entries of a probe were spent on noise: 30×
 * „reminder scheduled kind=event count=0" in one millisecond, eight identical
 * „ICE relay" lines per setup, `identity/list` + `revocation-check` +
 * `suspension-check` every minute (#132: 233 entries were one hour), and the
 * useful older lines were cut. Three steps back, so a pair or trio that takes
 * turns collapses too; identical means identical — a changed detail is a new
 * line, only a request's trailing duration (` +885ms`) does not count.
 */
export const REPEAT_WINDOW_MS = 10 * 60_000;
export const REPEAT_LOOKBACK = 3;

/** The time an entry last stood — what „since" filters compare. */
const lastAt = (e: DiagEntry) => e.tl ?? e.t;

/** A request's duration (` +885ms` at the end, the network probe) is no new content. */
const sameDetail = (a: string | undefined, b: string | undefined) =>
  a === b || (a !== undefined && b !== undefined && a.replace(/ \+\d+ms$/, "") === b.replace(/ \+\d+ms$/, ""));

/** 3630j: count a repeat on its earlier entry; false = it is a new line. */
export function countRepeat(b: DiagEntry[], ev: string, d: string | undefined, now: number): boolean {
  for (let i = b.length - 1; i >= 0 && i >= b.length - REPEAT_LOOKBACK; i--) {
    const e = b[i];
    if (e.ev !== ev || !sameDetail(e.d, d)) continue;
    if (now - lastAt(e) > REPEAT_WINDOW_MS) return false;
    e.n = (e.n ?? 1) + 1;
    e.tl = now;
    return true;
  }
  return false;
}

// Die Sonden-Schlüssel sind EINE Familie (1685): Mitschnitt und Schalter bleiben
// beide auf diesem Gerät.
const diagKey = localKeyFamily("aregoland_diag_", {
  stays: "diagnostics",
  why: "Mitschnitte der Diagnose-Sonden dieses Geräts samt Schaltern und dem Stand von „Automatisch senden“.",
});
export { diagKey };
const storageKey = (id: ProbeId) => diagKey(id);
const enabledKey = (id: ProbeId) => diagKey(`${id}_enabled`);
// Pro Sonde: in-Memory-Puffer (lazy aus localStorage geladen) + gebündelter Write.
const buffers: Partial<Record<ProbeId, DiagEntry[]>> = {};
const writeTimers: Partial<Record<ProbeId, ReturnType<typeof setTimeout> | null>> = {};
let listenersAttached = false;

function loadBuffer(id: ProbeId): DiagEntry[] {
  try {
    const raw = readLocal(storageKey(id));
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
 * Ist die Sonde eingeschaltet? Standard: AUS — in der Entwicklungsphase AN
 * (2166, {@link DEVELOPMENT_PHASE}); ein gespeichertes „false" gilt immer.
 * Ist sie aus, schreibt {@link logDiag} nichts mit.
 */
export function isProbeEnabled(id: ProbeId): boolean {
  const stored = readLocal(enabledKey(id));
  return stored === null ? DEVELOPMENT_PHASE : stored === "true";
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
  // 3495bs: the push probe's lines also go into the Android shell's device log
  // (logcat AregoPage), switched on or not — a device check reads them by adb,
  // where the Diagnose upload may never arrive and the probe is off by default.
  // Content-free by design (they are the same lines a Diagnose upload carries).
  if (id === "push") nativeDeviceLog(`${ev}${detail ? " " + detail : ""}`);
  if (!isProbeEnabled(id)) return; // standardmäßig AUS, erst opt-in
  const b = getBuffer(id);
  const now = Math.round(Date.now()); // 3390: whole ms (diag-time.ts)
  if (!countRepeat(b, ev, detail, now)) b.push({ t: now, ev, d: detail });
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
  dropLocal(storageKey(id));
}

/**
 * Anzahl gespeicherter Ereignisse (für die UI: „leer" vs. „X Einträge"); mit
 * `since` nur die danach entstandenen (2166, das tägliche Senden).
 */
export function probeCount(id: ProbeId, since = 0): number {
  const b = getBuffer(id);
  return since > 0 ? b.filter((e) => lastAt(e) > since).length : b.length;
}


/**
 * Den Mitschnitt einer Sonde als teilbaren Text bauen — mit Versions-/Plattform-
 * Kopf, damit wir beim Lesen wissen, welche App-Version und welche Hülle das Gerät
 * fährt. Wortgleicher Aufbau wie die Anruf-Diagnose, nur mit Sonden-Titel.
 */
/**
 * 3630h: how much the web layer holds right now — Chromium (Android WebView,
 * Windows WebView2, Chrome) tells it in `performance.memory`, the others do
 * not, and then the line is left out. A report after `ende=speicher` (#116,
 * 22.10.) could not say whether the app had grown big or Android simply
 * evicted a cached process.
 */
export function webHeapLine(): string | null {
  const mem = (globalThis.performance as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } } | undefined)?.memory;
  const used = mem?.usedJSHeapSize;
  if (typeof used !== "number" || !(used > 0)) return null;
  const mb = (n: number) => Math.round(n / (1024 * 1024));
  const limit = typeof mem?.jsHeapSizeLimit === "number" && mem.jsHeapSizeLimit > 0 ? ` von höchstens ${mb(mem.jsHeapSizeLimit)} MB` : "";
  return `Speicher der Web-Schicht: ${mb(used)} MB belegt${limit}`;
}

export function getProbeText(id: ProbeId, title: string, since = 0): string {
  const entries = since > 0 ? getBuffer(id).filter((e) => lastAt(e) > since) : getBuffer(id);
  const info = getShellInfo();
  const platform = info
    ? `${info.platform === 'ios' ? 'iPhone-App' : 'Android-Hülle'} ${info.versionName} (Build ${info.versionCode})`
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
  const heap = webHeapLine();
  if (heap) lines.push(heap);
  // 3390d: a browser driven by a test run (Playwright, WebDriver) says so — the
  // CEO's daily round puts such reports behind the real ones as „Testlauf"
  // (CC `diagnoseTestkonten.ts`); its reloads and clock jumps read like storms.
  if (typeof navigator !== "undefined" && navigator.webdriver === true) lines.push("Gesteuert: ja (automatisierter Browser)");
  lines.push(`Erstellt: ${clockTime(Date.now())}  (${new Date().toISOString()})`);
  lines.push(`Einträge: ${entries.length}`);
  lines.push("──────────────────────────────");

  if (entries.length === 0) {
    lines.push("(noch keine Ereignisse aufgezeichnet)");
    return lines.join("\n");
  }

  lines.push(...entryLines(entries));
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
 * 2941i — Der Pfad, wie er in den teilbaren Mitschnitt darf: die Gestalt des
 * Wegs, ohne die Kennungen darin.
 *
 * Der Mitschnitt ist zum Weitergeben gebaut (Support, Chat). Im Pfad standen
 * aber genau die Werte, die die Sonde aus der Query heraushält: der Kurzcode
 * (`/code/K7M2XQ` — fünf Minuten lang der Schlüssel zum eigenen Kontakt),
 * Einladungs-Codes (`/invite/…`), Aregoland-IDs (`/whoami/AC-…`), Haus- und
 * Datei-Kennungen. Stehen bleibt ein Abschnitt nur, wenn er wie ein Wegname
 * aussieht — Kleinbuchstaben, Wörter mit Bindestrich/Unterstrich, keine Ziffer
 * (`spaces`, `space-sync`, `push`, `mine`). Alles andere wird `…`. Codes und IDs
 * tragen Großbuchstaben oder Ziffern und fallen damit sicher heraus; ein Wegname
 * mit Ziffer (`v1`) verliert man dabei — er sagt ohnehin nichts über den Fehler.
 */
export function maskDiagPath(path: string): string {
  return path
    .split("/")
    .map((part) => (part === "" || (part.length <= 40 && /^[a-z]+(?:[-_][a-z]+)*$/.test(part)) ? part : "…"))
    .join("/");
}

/**
 * 3396 — Welcher Host in den Mitschnitt darf. Der Mitschnitt geht in der
 * Entwicklungsphase einmal am Tag mit der AL-ID an uns (diagnostics-auto-send.ts),
 * und die Erklärung (§11) verspricht gekürzte Kennungen. Ein fremder Host ist
 * aber oft genau so eine Kennung: der eigene S3-/WebDAV-Server einer Person
 * (Bucket-Namen stehen klein im Host oder Pfad, cloud-storage-adapter.ts), ihre
 * Heim-IP, ihr DynDNS-Name. Darum steht ein Host nur bei Aregolands eigenen
 * Servern (und dem Ort, von dem die App selbst geladen ist) im Klartext; jeder
 * andere nur als Art: `google`, `lan` (Heimnetz, localhost, `.local`), `ip`
 * (eine andere IP-Adresse), `public` (die wenigen öffentlichen Dienste, die die
 * App von sich aus fragt — Wetter, Sperrlisten) und sonst `own-storage`.
 * `path` ist bei allem, was nicht uns gehört, ganz `…` (diagHostLabel → `own: false`).
 */
const OWN_DOMAINS = ["aregoland.eu", "aregoland.de", "aregoland.com"];
const GOOGLE_DOMAINS = ["google.com", "googleapis.com", "gstatic.com", "googleusercontent.com"];
const PUBLIC_DOMAINS = ["open-meteo.com", "gitlab.io", "githubusercontent.com", "github.com"];

function underDomain(hostname: string, domains: readonly string[]): boolean {
  return domains.some((d) => hostname === d || hostname.endsWith(`.${d}`));
}

function isPrivateIpv4(h: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

export function diagHostLabel(url: URL, appHostname: string = typeof window !== "undefined" ? window.location.hostname : ""): { host: string; own: boolean } {
  const h = url.hostname.toLowerCase();
  if (underDomain(h, OWN_DOMAINS) || (appHostname !== "" && h === appHostname.toLowerCase())) return { host: url.host, own: true };
  if (underDomain(h, GOOGLE_DOMAINS)) return { host: "google", own: false };
  const bare = h.replace(/^\[|\]$/g, "");
  if (bare === "localhost" || h.endsWith(".local") || isPrivateIpv4(h) || bare === "::1" || /^f[cd][0-9a-f]{2}:/.test(bare) || /^fe80:/.test(bare)) return { host: "lan", own: false };
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || bare.includes(":")) return { host: "ip", own: false };
  if (underDomain(h, PUBLIC_DOMAINS)) return { host: "public", own: false };
  return { host: "own-storage", own: false };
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
/**
 * 3359: The `error` code of a refused answer, read from a copy (the caller
 * still reads the body). Only a plain code (`invalid_signature`,
 * `fsk_zu_niedrig`) is taken — never a message text, which could carry a name
 * or an id. `null` when there is none.
 */
export async function refusalCode(res: Response): Promise<string | null> {
  try {
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) return null;
    const body = (await res.clone().json()) as { error?: unknown } | null;
    const code = body?.error;
    return typeof code === "string" && /^[a-z][a-z0-9_]{0,47}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

/**
 * 3360 — Ist das ein Aufruf über die IPC-Brücke der PC-App statt ins Netz?
 *
 * Tauri reicht jedes `invoke` als fetch durch: unter Windows an
 * `http://ipc.localhost/<befehl>`, auf macOS/Linux an `ipc://localhost/<befehl>`.
 * Die Netz-Sonde schrieb diese Aufrufe mit — auch `app_storage_write`, mit dem der
 * Speicher-Spiegel den Mitschnitt selbst auf die Platte legt. Jede Zeile löste so
 * einen Spiegel-Schreibvorgang aus, der wieder eine Zeile schrieb: auf dem
 * Windows-Gerät aus #17 lief das ohne Ende, alle ~1,8 s ein Schreibvorgang. Die
 * Brücke verlässt das Gerät nicht — sie gehört nicht in diese Sonde.
 */
export function isTauriIpcUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "ipc:" || u.hostname === "ipc.localhost";
  } catch {
    return false;
  }
}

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
      if (isTauriIpcUrl(raw)) return orig(input as RequestInfo, init);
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
      // KEIN u.search — Query trägt Token/Signatur/device_id. 3396: ein fremder
      // Host nur als Art, sein Pfad gar nicht (diagHostLabel).
      const label = diagHostLabel(u);
      host = label.host;
      path = label.own ? maskDiagPath(u.pathname) : "…";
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
        const line = `host=${host} path=${path}${sentNote} +${Math.round(Date.now() - t0)}ms`;
        // 3359: a refusal names its reason code (`err=invalid_signature`) — a
        // bare „403" left the cause to guessing (#15 /push/reminders).
        if (res.status >= 400 && res.status < 500) {
          void refusalCode(res).then((code) =>
            logDiag("network", `${method} ${res.status}`, code ? `${line} err=${code}` : line));
        } else {
          logDiag("network", `${method} ${res.status}`, line);
        }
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
 *
 * 3360: Jede Zeile behält die Zeit, zu der die Hülle den Push bekam (`e.t`,
 * dieselbe Epoch-ms-Uhr wie Date.now()), und wird an ihrer Stelle einsortiert.
 * Vorher bekam sie die Zeit der Übernahme — ein Rückstand von bis zu 120 Pushes
 * stand dann in derselben Millisekunde (Support #15/#21: „25–90 gleiche Zeilen
 * auf einmal"), als wäre ein Sturm gekommen. Und der Wasserstand rückt auch bei
 * ausgeschalteter Sonde vor: sonst lud das Einschalten den ganzen nativen Ring
 * auf einmal nach — lauter Pushes von vor dem Einschalten.
 */
function mirrorNativePushEntries(raw: unknown): void {
  let entries: { t?: unknown; ev?: unknown; d?: unknown }[];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return;
    entries = parsed as typeof entries;
  } catch {
    return;
  }
  const enabled = isProbeEnabled("push");
  const seenUpTo = Number(readLocal(NATIVE_PUSH_WATERMARK_KEY) ?? 0) || 0;
  let newest = seenUpTo;
  let added = false;
  for (const e of entries) {
    if (typeof e?.t !== "number" || typeof e?.ev !== "string") continue;
    if (e.t <= seenUpTo) continue;
    if (e.ev !== "fcm:push") continue; // nur die Push-Ankünfte, nicht der Anruf-Rest
    if (e.t > newest) newest = e.t;
    if (!enabled) continue;
    getBuffer("push").push({ t: e.t, ev: "［nativ］ Push angekommen", d: typeof e.d === "string" ? e.d : undefined });
    added = true;
  }
  if (added) {
    const b = getBuffer("push").sort((a, b2) => a.t - b2.t);
    buffers.push = b.length > MAX_ENTRIES ? b.slice(-MAX_ENTRIES) : b;
    scheduleWrite("push");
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
  // 3495bs: where a coarse tap went (counts only).
  window.addEventListener(NOTIFICATION_TARGET_RESOLVED_EVENT, (e) => {
    const d = (e as CustomEvent<{ fresh?: number; to?: string }>).detail;
    logDiag("push", "notification-target-resolved", `frisch-ungelesen=${d?.fresh ?? "?"} → ${d?.to ?? "?"}`);
  });
  // 3495be: did a message redeem the tapped notice (and open its chat), or had
  // the tap lapsed before the message came? „Tap landed on the list" reads
  // apart from „the message came too late" only with this line.
  window.addEventListener(NOTIFICATION_TAP_CLAIM_EVENT, (e) => {
    const d = (e as CustomEvent<{ outcome?: string; ageS?: number; coarse?: boolean }>).detail;
    const o = d?.outcome ?? "";
    // 3522bc: also the reservation itself, its drop and a file head that could not redeem it.
    const outcome = o === "claimed" ? "eingelöst (Chat öffnet)"
      : o === "expired" ? "zu spät (Vormerkung abgelaufen)"
      : o === "other-chat" ? "anderer Chat"
      : o === "noted" ? "vorgemerkt"
      : o.startsWith("dropped:") ? `verworfen (${o.slice(8)})`
      : o.startsWith("not-here:") ? `Datei-Kopf, nicht eingelöst (${o.slice(9)})`
      : "?";
    logDiag("push", "notification-tap-claim", `${outcome} nach=${d?.ageS ?? "?"}s ziel=${d?.coarse ? "grob" : "chat"}`);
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
