/**
 * Diagnose-Sonden — geräte-lokaler Mitschnitt häufiger Fehlerquellen (Aufgabe 564b).
 *
 * Schwester der Anruf-Diagnose (call-diagnostics.ts), aber generisch: ein kleines
 * Sonden-Register, in das beliebige Sonden eingehängt werden. Jede Sonde schreibt
 * Schritt für Schritt mit, an WELCHER Stelle etwas hängt — die erste Welle deckt
 * die drei häufigsten „geht nicht"-Klassen ab:
 *   • connection — Verbindung (Signaling-Socket, Peer-Verbindung, ICE-Weg (6377: aus dem gewählten Paar),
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
 * Sonde ein Ringpuffer (max. 240, im Kern) im localStorage, der den Kaltstart der
 * WebView überlebt.
 */

import { getShellInfo, isNativeShell, nativeDeviceLog } from "@/app/lib/native/bridge";
import { rewriteForBackend } from "@/app/lib/server-base";
import { wakeChannelText } from "@/app/lib/notif-capability";
import { appStateLabel } from "@/app/lib/app-state";
import { nativeFreshnessLine } from "@/app/lib/version-sync";
import { pcEditionLabel, primePcEdition } from "@/app/lib/edition-version";
import { isAppleApp } from "@/app/lib/apple-app";
import { NOTIFICATION_TAP_PROBE_EVENT, NOTIFICATION_TAP_CLAIM_EVENT, NOTIFICATION_TARGET_RESOLVED_EVENT } from "@/app/lib/notification-target";
import { isCallDiagnosticsEnabled, setCallDiagnosticsEnabled } from "@/app/lib/call-diagnostics";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { REPORT_ZONE } from "@/app/lib/diag-time";
import { DEVELOPMENT_PHASE } from "@/app/lib/development-phase";
import { isPlaygroundHost } from "@/app/lib/playground-host";
import { TEST_APP } from "@/app/lib/test-app";
// 3642bk: the rules below run in the core (`core/src/cards/app/diag.rs`): the
// switches, the ring of every probe (load, repeat collapse, cap, what the
// batched write stores), the native push mirror, what a line may carry (ids,
// paths, hosts, refusal codes) and the shareable text. This file keeps the
// declarations, the reasons, the window listeners, the fetch wrapper, the
// write timer and the platform's inputs.
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

/** One action of the core's diagnostics part. */
function diagAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.App, { diag: action });
}

/** One question to the core's diagnostics part. */
function diagAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { diag: question });
}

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
  | "sensors"
  | "speed";

/**
 * Sonden-Register (the core holds the same list, `DIAG_PROBES` in diag.rs:
 * change both together). Die Anzeige-Reihenfolge setzt die Diagnose-Seite selbst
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
  "speed",
];

/**
 * 3630j — a line that comes again within {@link REPEAT_WINDOW_MS} and among the
 * last {@link REPEAT_LOOKBACK} entries is counted on its first entry instead of
 * taking a new one (the rule and its reasons: `count_repeat` in the core). The
 * core's values: change both together.
 */
export const REPEAT_WINDOW_MS = 10 * 60_000;
export const REPEAT_LOOKBACK = 3;

// Die Sonden-Schlüssel sind EINE Familie (1685): Mitschnitt und Schalter bleiben
// beide auf diesem Gerät.
const diagKey = localKeyFamily("aregoland_diag_", {
  stays: "diagnostics",
  why: "Mitschnitte der Diagnose-Sonden dieses Geräts samt Schaltern und dem Stand von „Automatisch senden“.",
});
export { diagKey };
// Pro Sonde: der Ring (lazy aus dem Speicher geladen) lebt im Kern; hier nur
// der gebündelte Write.
const writeTimers: Partial<Record<ProbeId, ReturnType<typeof setTimeout> | null>> = {};
let listenersAttached = false;

/** Schreiben gebündelt (Verbindungs-/ICE-Ereignisse feuern häufig): the core stores the ring when the timer fires. */
function scheduleWrite(id: ProbeId): void {
  if (writeTimers[id]) return;
  writeTimers[id] = setTimeout(() => {
    writeTimers[id] = null;
    diagAct({ op: "flush", probe: id });
  }, 250);
}

/** An action that recorded a line: the batched write follows. */
function recorded(id: ProbeId, done: { write: boolean }): void {
  if (done.write) scheduleWrite(id);
}

/**
 * Ist die Sonde eingeschaltet? Standard: AUS — in der Entwicklungsphase AN
 * (2166, {@link DEVELOPMENT_PHASE}); ein gespeichertes „false" gilt immer.
 * Ist sie aus, schreibt {@link logDiag} nichts mit.
 */
export function isProbeEnabled(id: ProbeId): boolean {
  return diagAsk<boolean>({ q: "enabled", phase: DEVELOPMENT_PHASE, probe: id });
}

/**
 * Opt-in-Schalter einer Sonde setzen. Steuert nur, OB aufgezeichnet wird — geteilt
 * wird weiterhin nur manuell. 569a: jeder Nutzer (auch Kind-Konten) schaltet selbst.
 */
export function setProbeEnabled(id: ProbeId, on: boolean): void {
  diagAct({ op: "setEnabled", probe: id, on });
}

/**
 * 637 — Sammel-Zustand über ALLE Diagnose-Kategorien (die Sonden {@link DIAG_PROBES}
 * plus die Anruf-Diagnose als eigenes Modul). Für den Master-Schalter im Diagnose-
 * Bereich: `on === 0` → alles aus, `on === total` → alles an, sonst teilweise.
 */
export function diagnosticsEnabledSummary(): { on: number; total: number } {
  return diagAsk<{ on: number; total: number }>({ q: "summary", phase: DEVELOPMENT_PHASE, call: isCallDiagnosticsEnabled() });
}

/**
 * 637 — Master-Schalter: ALLE Diagnose-Kategorien auf einen Schlag ein-/ausschalten
 * (jede Sonde plus die Anruf-Diagnose). Steuert wie die Einzel-Schalter nur das
 * Opt-in-Flag — es wird nichts gelöscht und nichts von allein gesendet (eiserne
 * Regel bleibt). Beim EINschalten der Push-Sonde wird — genau wie beim Einzel-
 * Schalter — einmalig der Push-Zustand vermerkt ({@link snapshotPushState}).
 */
export function setAllDiagnosticsEnabled(on: boolean): void {
  // The core answers whether the push probe went from off to on.
  if (diagAct<{ snapshot: boolean }>({ op: "setAll", phase: DEVELOPMENT_PHASE, on }).snapshot) snapshotPushState();
  setCallDiagnosticsEnabled(on);
}

/** Kürzt eine opake Raum-/Geräte-ID auf einen lesbaren Anfang (kein Inhalt). */
export function shortId(id: string | null | undefined): string {
  return diagAsk<string>({ q: "shortId", id });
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
  // 4355ah: in the phone TEST app the delivery probe's lines go there too, as
  // `AregoPage delivery <line>` — the Diagnose box cuts long lines at its edge,
  // and a check (card 10 P324) needs the whole line of one contact: adb-steps
  // `logcat-start` / `logcat-dump` reads them in full. Content-free (the same
  // lines the Diagnose upload carries); only the test app's bundle (`TEST_APP`).
  if (TEST_APP && id === "delivery") nativeDeviceLog(`delivery ${ev}${detail ? " " + detail : ""}`);
  // standardmäßig AUS, erst opt-in: the core records nothing while the probe is off.
  recorded(id, diagAct({ op: "log", phase: DEVELOPMENT_PHASE, probe: id, ev, detail }));
}

/** Mitschnitt einer Sonde leeren (Knopf „Diagnose leeren"). */
export function clearProbe(id: ProbeId): void {
  const timer = writeTimers[id];
  if (timer) {
    clearTimeout(timer);
    writeTimers[id] = null;
  }
  diagAct({ op: "clear", probe: id });
}

/**
 * Anzahl gespeicherter Ereignisse (für die UI: „leer" vs. „X Einträge"); mit
 * `since` nur die danach entstandenen (2166, das tägliche Senden).
 */
export function probeCount(id: ProbeId, since = 0): number {
  return diagAsk<number>({ q: "count", probe: id, since });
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

/**
 * 7054: the mark to take BEFORE something whose lines are read back with
 * {@link getProbeText} / {@link probeCount} (or the call diagnosis). `since`
 * keeps only lines later than itself, so a line written in the same
 * millisecond as a bare `Date.now()` was lost: `connection.inbox-line` read
 * „no line" on every fast device.
 */
export function probeMark(): number {
  return Date.now() - 1;
}

export function getProbeText(id: ProbeId, title: string, since = 0): string {
  // 6398: the text may leave the device — its times stand in UTC, the zone stays here.
  return diagAsk<string>({ q: "text", probe: id, title, since, header: probeTextHeader(), zone: REPORT_ZONE });
}

/** The head of a shareable text as this platform knows it (other modules' answers). */
function probeTextHeader(): Record<string, unknown> {
  return {
    // 658b: oberste Zeile = Aktualität der nativen Hülle (aktuell / VERALTET), damit
    // beim Lesen sofort klar ist, ob der Mitschnitt von einer alten App-Version kommt.
    freshness: nativeFreshnessLine(),
    appState: appStateLabel(),
    shell: getShellInfo() ?? null,
    nativeShell: isNativeShell(),
    // 3832b: the PC shell has no ShellInfo — without this the Windows app's
    // head read „Browser/PWA" (#141).
    // 4306c: the Mac app has no ShellInfo either and read „Browser/PWA" (#172);
    // the iPhone carries its own ShellInfo.
    pcShell: pcEditionLabel() ?? (isAppleApp() && !getShellInfo() ? "Mac-App" : null),
    heap: webHeapLine(),
    // 3390d: a browser driven by a test run (Playwright, WebDriver) says so — the
    // CEO's daily round puts such reports behind the real ones as „Testlauf"
    // (CC `diagnoseTestkonten.ts`); its reloads and clock jumps read like storms.
    driven: typeof navigator !== "undefined" && navigator.webdriver === true,
  };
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
  return diagAsk<string>({ q: "maskPath", path });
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
export function diagHostLabel(url: URL, appHostname: string = typeof window !== "undefined" ? window.location.hostname : ""): { host: string; own: boolean } {
  return diagAsk<{ host: string; own: boolean }>({ q: "hostLabel", hostname: url.hostname, host: url.host, app: appHostname });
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
  return diagAsk<string | null>({ q: "refusal", error: await refusalError(res) });
}

/** The raw `error` of a JSON answer, read from a copy; the core checks its shape. */
async function refusalError(res: Response): Promise<unknown> {
  try {
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) return undefined;
    const body = (await res.clone().json()) as { error?: unknown } | null;
    return body?.error;
  } catch {
    return undefined;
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

    // What the core builds the line from — the address's pieces, never its query.
    let url: { hostname: string; host: string; path: string; app: string } | undefined;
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
      // Host nur als Art, sein Pfad gar nicht (diagHostLabel, in the core's line).
      url = { hostname: u.hostname, host: u.host, path: u.pathname, app: window.location.hostname };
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

    return orig(input as RequestInfo, init).then(
      (res) => {
        const request = { op: "request", phase: DEVELOPMENT_PHASE, url, method, status: res.status, sent, ms: Date.now() - t0 };
        // 3359: a refusal names its reason code (`err=invalid_signature`) — a
        // bare „403" left the cause to guessing (#15 /push/reminders).
        if (res.status >= 400 && res.status < 500) {
          void refusalError(res).then((refusal) => recorded("network", diagAct({ ...request, refusal })));
        } else {
          recorded("network", diagAct(request));
        }
        return res;
      },
      (err: unknown) => {
        recorded("network", diagAct({ op: "requestFailed", phase: DEVELOPMENT_PHASE, url, method, error: String(err) }));
        throw err;
      },
    );
  }) as typeof fetch;
}

/** Wasserstand der schon übernommenen nativen Push-Zeilen (ms). */
export const NATIVE_PUSH_WATERMARK_KEY = localKey("aregoland_diag_native_push_seen", {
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
  recorded("push", diagAct({ op: "native", phase: DEVELOPMENT_PHASE, entries: raw }));
}

export function initDiagnosticsProbes(): void {
  if (listenersAttached || typeof window === "undefined") return;
  listenersAttached = true;
  primePcEdition();

  // 571: Netz-Sonde — Mithörer um window.fetch (zentral, deckt alle Server-Kontakte).
  installNetworkProbe();

  // 6283: in the test app's bundle on dev only (`__TEST_APP__`, card 0.130), a
  // browser member's probe texts for the tester's readout
  // (devices/browser-roles.ps1 `read`, through the laptop's loopback debug
  // port). The same content-free text „Kopieren" gives; the store bundle and
  // live never lay the global.
  if (TEST_APP && isPlaygroundHost()) {
    (window as unknown as { __aregolandProbeText?: (id: ProbeId, since?: number) => string }).__aregolandProbeText =
      (id, since = 0) => (DIAG_PROBES.includes(id) ? getProbeText(id, id, since) : "");
  }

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
    const d = (e as CustomEvent<{ kind?: string; result?: string; why?: string }>).detail;
    // 5102e: „Netzfehler" means „not sent"; a locked phone that could not sign says so.
    const result = d?.why === "device_locked" ? "nicht gesendet, Gerät gesperrt (keine Unterschrift)"
      // 5207h: locked, so sent over the proven line instead of the signed request.
      : d?.why === "line" ? `${d?.result ?? "?"} über die Leitung (Gerät gesperrt)`
      : d?.result ?? "?";
    logDiag("push", "wakeup gesendet", `typ=${d?.kind ?? "?"} ergebnis=${result}`);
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
    const d = (e as CustomEvent<{ ok?: boolean; why?: string }>).detail;
    // 5102e: a locked phone cannot sign — not a fault of the line; retried at the unlock.
    logDiag("push", d?.ok ? "token registered (Server)" : "token register FAILED",
      d?.ok ? undefined : d?.why === "device_locked" ? "grund=Gerät gesperrt (keine Unterschrift) · nach dem Entsperren erneut" : undefined);
  });
}
