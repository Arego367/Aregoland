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
 * Hinweis: Im Produktions-Build entfernt esbuild alle `console.*` aus dem
 * App-Quelltext — nur dort, der Dev-Server liefert sie aus (`esbuild.drop` hängt
 * in vite.config an `command === 'build'`). Dieser Mitschnitt ist davon
 * UNABHÄNGIG — er ist genau dafür da, im echten Build etwas in der Hand zu haben.
 */

import { getShellInfo, isNativeShell, nativeDeviceLog, nativeSetCallDiag } from "@/app/lib/native/bridge";
import { nativeFreshnessLine } from "@/app/lib/version-sync";
import { pcEditionLabel } from "@/app/lib/edition-version";
import { appStateLabel } from "@/app/lib/app-state";
import { isAppleApp } from "@/app/lib/apple-app";
import { writeLocal, readLocal, dropLocal, localKey } from "@/app/lib/local-store";
import { clockTime, entryLines } from "@/app/lib/diag-time";
import { DEVELOPMENT_PHASE } from "@/app/lib/development-phase";
import { TEST_APP } from "@/app/lib/test-app";

// Von vite.config.ts via `define` injiziert (siehe SettingsScreen/AppSecurityStatusBlock).
declare const __BUILD_DATE__: string;

const STORAGE_KEY = localKey("aregoland_call_diag", {
  stays: "diagnostics",
  why: "Ringpuffer des Anruf-Ablaufs dieses Geräts; geht per Teilen hinaus, in der Entwicklungsphase auch täglich automatisch (2166).",
});
// 558m: Zeitpunkt des letzten „Diagnose leeren". Die nativen Breadcrumbs liegen in
// einem eigenen Ringpuffer der Hülle (überlebt tote WebView) und werden bei jedem
// Aufwachen ERNEUT durchgereicht — ohne diesen Filter tauchten gelöschte Zeilen beim
// nächsten Aufwachen wieder auf. Wir merken den Lösch-Zeitpunkt und ignorieren native
// Zeilen davor (kein nativer Lösch-Befehl nötig → keine Tauri-Befehl-/ACL-Plumbing).
const CLEARED_AT_KEY = localKey("aregoland_call_diag_cleared_at", {
  stays: "diagnostics",
  why: "Lösch-Zeitpunkt der Anruf-Diagnose dieses Geräts.",
});
// 564a: Opt-in-Schalter (2166: in der Entwicklungsphase standardmäßig AN, siehe
// isCallDiagnosticsEnabled). Die Diagnose ist standardmäßig AUS — erst wenn der Nutzer
// sie bewusst einschaltet, wird überhaupt etwas mitgeschrieben (569a: jeder Nutzer
// schaltet selbst, auch Kind-Konten). Aras' Linie für JEDE Diagnose-Sonde: lokal,
// standardmäßig aus, manuelles Teilen.
const ENABLED_KEY = localKey("aregoland_call_diag_enabled", {
  stays: "diagnostics",
  why: "Ob DIESES Gerät die Anruf-Diagnose mitschreibt.",
});
const MAX_ENTRIES = 240;
// Markiert eine aus der nativen Hülle stammende Zeile (vs. Web-Phase).
const NATIVE_PREFIX = "［nativ］";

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
// 558m: bereits eingespielte native Zeilen (Dedupe-Schlüssel t|ev|d), damit die
// wiederholte Durchreichung desselben nativen Mitschnitts nichts doppelt.
const nativeSeen = new Set<string>();

function loadBuffer(): DiagEntry[] {
  try {
    const raw = readLocal(STORAGE_KEY);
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
    writeLocal(STORAGE_KEY, JSON.stringify(buffer));
  }, 250);
}

/**
 * Ist die Anruf-Diagnose eingeschaltet? Standard: AUS (564a). Ohne „true" wird
 * nichts mitgeschrieben — weder Web-Phasen noch native Breadcrumbs werden in den
 * Mitschnitt übernommen.
 */
export function isCallDiagnosticsEnabled(): boolean {
  // 2166: in der Entwicklungsphase AN, wo der Nutzer nie gewählt hat.
  const stored = readLocal(ENABLED_KEY);
  return stored === null ? DEVELOPMENT_PHASE : stored === "true";
}

/**
 * Opt-in-Schalter setzen (564a). Beim EINschalten wird der Stichtag „ab jetzt"
 * gesetzt: ältere, noch im nativen Ringpuffer der Hülle liegende Zeilen aus der
 * Zeit VOR dem Einschalten werden beim Durchreichen ignoriert (gleicher Filter wie
 * „Diagnose leeren"). So taucht nichts auf, das vor der bewussten Einwilligung
 * entstanden ist. Geteilt wird weiterhin nur manuell — dieser Schalter steuert nur,
 * OB überhaupt aufgezeichnet wird.
 */
export function setCallDiagnosticsEnabled(on: boolean): void {
  // 2941i: Der Stichtag gehört zum EINschalten, nicht zu jedem Setzen auf „an".
  // Der Haupt-Schalter (setAllDiagnosticsEnabled) setzt alle Sonden — war die
  // Anruf-Diagnose schon an, rückte er den Stichtag vor und warf die seither
  // gesammelten nativen Zeilen beim nächsten Durchreichen weg.
  const wasOn = isCallDiagnosticsEnabled();
  try {
    writeLocal(ENABLED_KEY, on ? "true" : "false");
    if (on && !wasOn) {
      // Stichtag setzen: nur ab jetzt entstandene native Zeilen dürfen surfacen.
      writeLocal(CLEARED_AT_KEY, String(Date.now()));
    }
  } catch {
    /* Speicher gesperrt — Schalter ist best-effort, Default bleibt AUS. */
  }
  // 4998: the shell's own call recorder follows the same switch (off empties it).
  nativeSetCallDiag(on);
}

/**
 * 4998: hand the switch to the shell once it is known (main-app.tsx, after
 * initNativeBridge). The shell records nothing until the page has said "on" —
 * this covers the default (2166) and a switch set before the shell knew it.
 */
export function mirrorCallDiagnosticsSwitch(): void {
  nativeSetCallDiag(isCallDiagnosticsEnabled());
}

/** 5204: when the shell last reported a system call ring (`callIncoming`) to this page. */
let nativeCallIncomingAt = 0;

/**
 * 5204: did the shell report a system call ring (CallKit's on the iPhone)
 * since `since`? Over a running group call it means iOS took the microphone
 * (5155); the test mode's send state names it.
 */
export function nativeCallIncomingSince(since: number): boolean {
  return nativeCallIncomingAt >= since && nativeCallIncomingAt > 0;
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
  if (!isCallDiagnosticsEnabled()) return; // 564a: standardmäßig AUS, erst opt-in
  buffer.push({ t: Date.now(), ev, d: detail });
  if (buffer.length > MAX_ENTRIES) buffer = buffer.slice(-MAX_ENTRIES);
  scheduleWrite();
  // 5060z: the same line on the phone shell's device log (`AregoPage call …` —
  // the iPhone's console, Android's logcat), so a device check reads a call's
  // course over the cable: the recording itself lies sealed in the device
  // vault and cannot be read off the device. Only while the person switched
  // the recording on; content-free like the recording (same text).
  // 5104: only in the test app's bundle (dev, `__TEST_APP__`) — the system log
  // is not cleared with the switch or „Diagnose leeren", so the store bundle
  // (what people run) keeps the recording in the app's own store alone, as the
  // privacy statement §11 says.
  if (TEST_APP) nativeDeviceLog(`call ${ev}${detail ? ` ${detail}` : ""}`);
}

/** Mitschnitt leeren (Knopf „Diagnose leeren"). */
export function clearCallDiagnostics(): void {
  buffer = [];
  nativeSeen.clear();
  if (writeTimer) { clearTimeout(writeTimer); writeTimer = null; }
  dropLocal(STORAGE_KEY);
  // Lösch-Zeitpunkt merken: später erneut durchgereichte native Zeilen, die ÄLTER
  // sind, werden ignoriert (der native Ringpuffer der Hülle behält sie sonst).
  writeLocal(CLEARED_AT_KEY, String(Date.now()));
}

/**
 * 558m: Native Anruf-Breadcrumbs der Hülle (Sperrbildschirm/geschlossen) in den
 * Mitschnitt einsortieren. Die Hülle reicht ihren persistenten Mitschnitt bei jedem
 * Aufwachen erneut durch — wir deduplizieren über t|ev|d und ignorieren Zeilen vor
 * dem letzten „Diagnose leeren". Gemeinsame Epoch-ms-Uhr (System.currentTimeMillis ↔
 * Date.now()), also reiht sich alles korrekt zwischen die Web-Phasen ein.
 */
function ingestNativeCallDiag(raw: unknown): void {
  if (!isCallDiagnosticsEnabled()) return; // 564a: aus = nichts aus der Hülle übernehmen
  let entries: DiagEntry[];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return;
    entries = parsed as DiagEntry[];
  } catch {
    return;
  }
  const clearedAt = Number(readLocal(CLEARED_AT_KEY) ?? 0) || 0;

  // Dedupe-Set aus dem (nach WebView-Reload aus localStorage geladenen) Puffer
  // auffrischen: sonst würden bereits gespeicherte native Zeilen beim nächsten
  // Durchreichen erneut angehängt (nativeSeen ist nach einem Reload leer).
  for (const b of buffer) {
    if (b.ev.startsWith(NATIVE_PREFIX)) {
      nativeSeen.add(`${b.t}|${b.ev.slice(NATIVE_PREFIX.length)}|${b.d ?? ""}`);
    }
  }

  let added = false;
  for (const e of entries) {
    if (!e || typeof e.t !== "number" || typeof e.ev !== "string") continue;
    if (e.t < clearedAt) continue;
    const key = `${e.t}|${e.ev}|${e.d ?? ""}`;
    if (nativeSeen.has(key)) continue;
    nativeSeen.add(key);
    // Mit ［nativ］ markieren, damit beim Lesen klar ist: das kam aus der Hülle,
    // nicht aus der WebView (genau die Phase, die am Sperrbildschirm sonst fehlt).
    buffer.push({ t: e.t, ev: `${NATIVE_PREFIX}${e.ev}`, d: e.d });
    added = true;
  }
  if (!added) return;
  // Nach Zeitstempel sortieren, damit native + Web-Phasen in echter Reihenfolge stehen.
  buffer.sort((a, b) => a.t - b.t);
  if (buffer.length > MAX_ENTRIES) buffer = buffer.slice(-MAX_ENTRIES);
  scheduleWrite();
}

/** Anzahl gespeicherter Ereignisse (für die UI: „leer" vs. „X Einträge"). */
export function callDiagnosticsCount(since = 0): number {
  return since > 0 ? buffer.filter((e) => e.t > since).length : buffer.length;
}


/**
 * 3766: a call's ICE candidates counted by type — the media path's raw
 * material, which the trail leaves out (one line per candidate floods it).
 * Logged once when the call is cleaned up (`ICE_TALLY_EVENT`), read by the
 * test scenarios beside the trail: a red „connectionState failed" then says
 * whether a side had no TURN relay, or the other side's candidates never came.
 * Types and counts only, never an address; `mdns` counts remote host
 * candidates hidden behind a `.local` name.
 */
export const ICE_TALLY_EVENT = "ICE-Bilanz";

export interface IceTally {
  /** The setup asked for a TURN server (credentials in the configuration). */
  turn: boolean | null;
  local: Record<string, number>;
  remote: Record<string, number>;
  mdns: number;
  /**
   * 4487: own candidates still in the send queue when the call ended — they
   * never left on any way (no relay room, no open data channel). „fern keine"
   * on the other side then reads as this side's path, not as a loss in transit.
   */
  unsent: number;
  /**
   * 6493: the gatherer's own errors (`icecandidateerror`) by code. „lokal
   * keine" alone did not say why: kind (a starved emulator) could not resolve
   * relay.aregoland.eu (701, „STUN host lookup received error."), so not one
   * candidate came while every other device called fine.
   */
  errors: Record<string, number>;
  /** The first error's text, kept to name it (no address). */
  errorText: string;
  /**
   * 6664f: the errors by the family of the LOCAL address the gatherer tried
   * (`IPv4`, `IPv6`, `?` when the browser hides it) — never the address. #431
   * carried „701×4" while every other candidate came: both coturn names have no
   * IPv6 address, so a lookup from an IPv6 interface fails by design. This
   * says whether that was it.
   */
  errorFamilies?: Record<string, number>;
}

export function newIceTally(): IceTally {
  return { turn: null, local: {}, remote: {}, mdns: 0, unsent: 0, errors: {}, errorText: "", errorFamilies: {} };
}

/** 6493: counts one `icecandidateerror` (code and text only — never the address or URL; 6664f: the address's family). */
export function tallyIceError(t: Pick<IceTally, "errors" | "errorText" | "errorFamilies">, e: { errorCode?: number; errorText?: string; address?: string | null }): void {
  const code = String(e.errorCode ?? "?");
  t.errors[code] = (t.errors[code] ?? 0) + 1;
  if (!t.errorText && e.errorText) t.errorText = e.errorText.slice(0, 60);
  const fam = iceAddressFamily(e.address);
  const into = (t.errorFamilies ??= {});
  into[fam] = (into[fam] ?? 0) + 1;
}

/** 6664f: `IPv6` / `IPv4` / `?` — the family of a local ICE address, the address itself goes nowhere. */
export function iceAddressFamily(address: string | null | undefined): string {
  if (typeof address !== "string" || !address) return "?";
  if (address.includes(":")) return "IPv6";
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(address) ? "IPv4" : "?";
}

/** 6493: „, Sammelfehler 701×8 (STUN host lookup received error.) · lokal IPv6×8" or "". */
export function iceErrorText(t: Pick<IceTally, "errors" | "errorText" | "errorFamilies">): string {
  const codes = Object.keys(t.errors);
  if (!codes.length) return "";
  const list = codes.map((c) => `${c}×${t.errors[c]}`).join(" ");
  const fams = Object.keys(t.errorFamilies ?? {}).sort();
  const famText = fams.length ? ` · lokal ${fams.map((f) => `${f}×${t.errorFamilies![f]}`).join(" ")}` : "";
  return `, Sammelfehler ${list}${t.errorText ? ` (${t.errorText})` : ""}${famText}`;
}

/** Counts one candidate line (`candidate:… typ host …`, with or without `a=`); true for a `.local` address. */
export function tallyCandidate(into: Record<string, number>, line: string): boolean {
  const f = line.replace(/^a=/, "").trim().split(/\s+/);
  const at = f.indexOf("typ");
  const type = at > 0 && f[at + 1] ? f[at + 1] : "?";
  into[type] = (into[type] ?? 0) + 1;
  return (f[4] ?? "").endsWith(".local");
}

/** Counts the candidates written into a remote SDP. */
export function tallyRemoteSdp(t: IceTally, sdp: string | null | undefined): void {
  for (const line of (sdp ?? "").split(/\r?\n/)) {
    if (line.startsWith("a=candidate:") && tallyCandidate(t.remote, line)) t.mdns++;
  }
}

function tallyPart(c: Record<string, number>): string {
  const types = ["host", "srflx", "prflx", "relay"].filter((k) => c[k]).concat(Object.keys(c).filter((k) => !["host", "srflx", "prflx", "relay"].includes(k)));
  return types.length ? types.map((k) => `${k} ${c[k]}`).join(" ") : "keine";
}

/**
 * 3884: with `gathering` (iceGatheringState) the tally also says whether this
 * side gathered at all — „lokal keine" with „Sammlung new" is an offer that
 * was never set, with „Sammlung complete" a device without any network path.
 */
export function iceTallyText(t: IceTally, iceState: string, gathering?: string): string {
  const turn = t.turn === null ? "?" : t.turn ? "ja" : "nein";
  const unsent = t.unsent ? ` (${t.unsent} nie gesendet)` : "";
  return `TURN ${turn}, lokal ${tallyPart(t.local)}${unsent}, fern ${tallyPart(t.remote)}${t.mdns ? ` (mdns ${t.mdns})` : ""}, Netzpfad ${iceState}${gathering ? `, Sammlung ${gathering}` : ""}${iceErrorText(t)}`;
}

/** 3884 — how long the caller's offer may stay unmade before the trail names it. */
export const OFFER_PENDING_NOTE_MS = 8000;

/**
 * 3884 — the caller's side of „getUserMedia wartet": an offer that is not made
 * and set after `waitMs` writes one line with the step it hangs in
 * (`createOffer`/`setLocalDescription`). grosseltern (Mac) once rang kind2 for
 * 60 s with its connection built and not one local candidate, and kind2 saw no
 * call signal at all — the cut trail could not say whether the offer was ever made.
 */
export function notePendingOffer(pending: Promise<unknown>, step: () => string, waitMs: number = OFFER_PENDING_NOTE_MS): void {
  let settled = false;
  const done = () => { settled = true; clearTimeout(timer); };
  pending.then(done, done);
  const timer = setTimeout(() => {
    if (!settled) logCallDiag("Offer-Aufbau wartet", `seit ${Math.round(waitMs / 1000)} s, Schritt=${step()}`);
  }, waitMs);
}

/**
 * 3766: the candidate pairs of a failed line, by type and state — which paths
 * ICE checked and how far each got. One side „connected" while the other
 * „failed" (the Mac and the Linux VM behind the laptop's NAT) is a pair one
 * side saw succeed and the other did not; the counts say which. `stats` is a
 * getStats() report by id. Types and states only, never an address.
 */
export const ICE_PAIRS_EVENT = "ICE-Paare";

/**
 * 6093: a participant's leave came over one way and was dropped as the copy of
 * one the other way brought first (house-call-line.ts `HouseCallDedupe`).
 * kind2 still saw grosseltern in the call 60 s after it hung up; whether its
 * leave came and went as a copy, the callee's watch counts these.
 */
export const LEFT_COPY_DROPPED = "Haus-Anruf Abgang als Kopie verworfen";
/** 6093: a participant's leave was taken — the „Teilnehmer gegangen" entry may follow (only with a line). */
export const LEFT_TAKEN = "Haus-Anruf Abgang angekommen";

export function pairTallyText(stats: Map<string, Record<string, unknown>>): string {
  const counts = new Map<string, number>();
  for (const r of stats.values()) {
    if (r.type !== "candidate-pair") continue;
    const local = stats.get(String(r.localCandidateId))?.candidateType ?? "?";
    const remote = stats.get(String(r.remoteCandidateId))?.candidateType ?? "?";
    const key = `${String(local)}/${String(remote)} ${String(r.state ?? "?")}${r.nominated ? " gewählt" : ""}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts.size ? [...counts].map(([k, n]) => `${k} ${n}`).join(", ") : "keine Paare";
}

/**
 * 6027: the candidates each side had, by type — „lokal host 2 srflx 1, fern
 * keine" says the other side's candidates never arrived; no relay among the
 * own ones says the relay was not reached. Types only, never an address.
 */
export function candidateTypesText(stats: Map<string, Record<string, unknown>>): string {
  const side = (type: string) => {
    const counts = new Map<string, number>();
    for (const r of stats.values()) {
      if (r.type !== type) continue;
      const k = String(r.candidateType ?? "?");
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts.size ? [...counts].map(([k, n]) => `${k} ${n}`).join(" ") : "keine";
  };
  return `lokal ${side("local-candidate")}, fern ${side("remote-candidate")}`;
}

/**
 * 3766: the lines of a call that say where it broke — a signal lost on the
 * way (3721), a failed or ignored accept, whether the answer went out — one
 * of each with how often, in order. They stand in the middle of a trail, the
 * part the 500-character error cuts away; the scenarios put them beside the
 * ICE tally instead.
 */
const CALL_KEY_EVENTS = [
  "Anruf-Signal nicht",
  "FEHLER",
  "acceptCall IGNORIERT",
  "acceptCall abgebrochen",
  "Answer erstellt+gesendet",
  // 3884: the caller's offer went out — or the step it hangs in.
  "Offer erstellt+gesendet",
  "Offer-Aufbau wartet",
  "Angenommen (Angerufener",
  "Verbindungsaufbau-Timeout",
  // 3766h: a setup 'failed' handed to the watchdog instead of hanging up.
  "Verbindung failed im Aufbau",
  // 3766: which path a line took, and the pairs of one that failed.
  "Medienweg",
  // 5285: how the call started (relay first) and the direct-way search in the call.
  "Anruf-Weg beim Start",
  "Direktweg",
  ICE_PAIRS_EVENT,
  // 3766: an accept that stops before its answer — the microphone that never
  // came (3572) or the connection it waited for.
  "getUserMedia wartet",
  "acceptCall wartet",
  "Offer-Aufbau abgebrochen",
  // 3894: why this side ended a call itself (3795) — in the middle of the
  // caller's trail, where the 500-character cut took it off a red.
  "Anruf hier beendet",
];

export function callKeyLinesSince(since: number): string | null {
  const seen = new Map<string, { text: string; n: number }>();
  for (const e of buffer) {
    if (e.t < since || !CALL_KEY_EVENTS.some((k) => e.ev.startsWith(k))) continue;
    const key = e.ev.startsWith("Anruf-Signal nicht") ? `${e.ev}|${e.d ?? ""}` : e.ev;
    const had = seen.get(key);
    if (had) had.n++;
    else seen.set(key, { text: e.d ? `${e.ev}: ${e.d}` : e.ev, n: 1 });
  }
  if (!seen.size) return null;
  return [...seen.values()].map((v) => (v.n > 1 ? `${v.text} ×${v.n}` : v.text)).join(" › ");
}

/**
 * The newest ICE tally logged at or after `since`, or null. 3985: `until`
 * bounds it to one call — a callee's next caller's tally is not this one's.
 */
export function iceTallySince(since: number, until = Infinity): string | null {
  for (let i = buffer.length - 1; i >= 0; i--) {
    const e = buffer[i];
    if (e.t < since) break;
    if (e.t <= until && e.ev === ICE_TALLY_EVENT) return e.d ?? null;
  }
  return null;
}

/**
 * 3483: the call's own steps since `since` in one short line — for a red test
 * scenario (testmode/catalog.ts), so its error says how far the call got (did
 * it ring at the other end, was it taken, did the line come up). Phases only,
 * as everything here; the local ICE candidates are left out.
 */
/**
 * 3483: a trail cut to `room` characters keeps its END — where a call went
 * wrong stands last; the start (dialled, microphone, offer) is the same every
 * time. Without it the error's own cut took the end off.
 */
export function trailTail(trail: string, room: number): string {
  if (trail.length <= room) return trail;
  return `…${trail.slice(trail.length - Math.max(0, room - 1))}`;
}

/**
 * 6087: how often the event `ev` was recorded since `since` — a callee's group
 * watch says how often its call's server line closed under the call (the
 * caller read „Teilnehmer gegangen" while the callee's own steps stood cut off
 * at the end of the 500-character red).
 */
export function callDiagCount(since: number, ev: string): number {
  return buffer.filter((e) => e.t >= since && e.ev === ev).length;
}

export function callDiagnosticsTrail(since: number): string {
  return buffer
    .filter((e) => e.t >= since && !e.ev.startsWith("ICE-Kandidat") && e.ev !== ICE_TALLY_EVENT)
    .map((e) => (e.d ? `${e.ev}: ${e.d}` : e.ev))
    .join(" › ");
}

/**
 * Den Mitschnitt als teilbaren Text bauen — mit Versions-/Plattform-Kopf, damit
 * wir beim Lesen wissen, welche App-Version und welche Hülle das Gerät fährt.
 */
export function getCallDiagnosticsText(since = 0): string {
  const entries = since > 0 ? buffer.filter((e) => e.t > since) : buffer;
  const info = getShellInfo();
  const pc = pcEditionLabel();
  const platform = info
    ? `${info.platform === 'ios' ? 'iPhone-App' : 'Android-Hülle'} ${info.versionName} (Build ${info.versionCode})`
    : isNativeShell()
      ? "native Hülle"
      : pc
        ? `PC-Hülle ${pc}`
        // 4343c: the Mac app reports no shell_info — its head said „Browser/PWA" (#179).
        : isAppleApp()
          ? "Mac-App"
          : "Browser/PWA";

  const lines: string[] = [];
  // 658b: oberste Zeile = Aktualität der nativen Hülle (aktuell / VERALTET), damit
  // beim Lesen sofort klar ist, ob der Mitschnitt von einer alten App-Version kommt.
  lines.push(nativeFreshnessLine());
  lines.push("Aregoland — Anruf-Diagnose");
  lines.push(`Stand der App: ${appStateLabel()}`);
  lines.push(`Plattform: ${platform}`);
  if (info?.deviceModel) lines.push(`Gerät: ${info.deviceModel}`);
  lines.push(`Erstellt: ${clockTime(Date.now())}  (${new Date().toISOString()})`);
  lines.push(`Einträge: ${entries.length}`);
  lines.push("──────────────────────────────");

  if (entries.length === 0) {
    lines.push("(noch keine Anruf-Ereignisse aufgezeichnet)");
    return lines.join("\n");
  }

  lines.push(...entryLines(entries));
  return lines.join("\n");
}

/** 2943 (F): the listeners of {@link initCallDiagnostics}, for undoing them. */
let listenerAbort: AbortController | null = null;

/** 2943 (F): takes the listeners off again; a later init attaches them anew. */
export function stopCallDiagnostics(): void {
  listenerAbort?.abort();
  listenerAbort = null;
  listenersAttached = false;
}

// 2943 (F): the listeners live as long as the page. The only way this module is
// thrown away while the page stays is the dev server's hot reload — then the
// fresh copy starts with `listenersAttached = false` and would attach a second
// set next to the old one. Take the old set off before the swap.
if (import.meta.hot) import.meta.hot.dispose(() => stopCallDiagnostics());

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
  // 2943 (F): every listener hangs on one signal, so the start can be undone
  // (`stopCallDiagnostics`: dev hot reload, tests) instead of stacking up.
  const ctrl = new AbortController();
  listenerAbort = ctrl;
  const opts: AddEventListenerOptions = { signal: ctrl.signal };

  const roomOf = (e: Event): string =>
    shortId((e as CustomEvent<{ room?: string }>).detail?.room);

  window.addEventListener("aregolandnative:push-wakeup", (e) => {
    const detail = (e as CustomEvent<{ _t?: string; room?: string; replayed?: boolean }>).detail;
    // 3536h: a copy the shell handed in again from its store says so — the
    // report counted them as fresh wakes (#106: 14 instead of 7).
    logCallDiag("native:push-wakeup", `type=${detail?._t ?? "?"} room=${shortId(detail?.room)}${detail?.replayed ? " nachgereicht" : ""}`);
  }, opts);
  window.addEventListener("aregolandnative:call-incoming", (e) => {
    nativeCallIncomingAt = Date.now();
    logCallDiag("native:call-incoming", `room=${roomOf(e)}`);
  }, opts);
  window.addEventListener("aregolandnative:call-accepted", (e) => {
    logCallDiag("native:call-accepted (Annehmen am Gerät)", `room=${roomOf(e)}`);
  }, opts);
  window.addEventListener("aregolandnative:call-rejected", (e) => {
    logCallDiag("native:call-rejected (Ablehnen am Gerät)", `room=${roomOf(e)}`);
  }, opts);
  // 558m: persistenter nativer Mitschnitt der Hülle (überlebt tote WebView am
  // Sperrbildschirm) — bei jedem Aufwachen durchgereicht, hier einsortiert.
  window.addEventListener("aregolandnative:call-native-diag", (e) => {
    const detail = (e as CustomEvent<{ entries?: unknown }>).detail;
    ingestNativeCallDiag(detail?.entries);
  }, opts);
  document.addEventListener("visibilitychange", () => {
    logCallDiag("app:visibility", document.visibilityState);
  }, opts);
}
