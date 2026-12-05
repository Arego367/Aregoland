/**
 * Die Sonde an der Zustell-Tür — was eine Zustellung wirklich getan hat
 * (Deckblatt 1825, Card 0.68).
 *
 * WARUM HIER. Jede Sendung an einen anderen Menschen geht durch EINE Stelle,
 * {@link deliver}. Bis hierher mass diese Stelle gar nichts (0 `logDiag`-
 * Aufrufe), und zwei Entscheidungen des Zustell-Umbaus hängen an Zahlen, die es
 * nirgends gab: wie viel über den Notweg läuft und was ein Gerät kostet, das
 * nicht da ist. Am Server gibt es sie mit Absicht nicht (**S2**: `coturn`
 * schreibt nichts mit), am Gerät gab es sie nicht, weil niemand gefragt hat
 * (`getStats` kam im Produktivcode nicht vor). Eine Sonde an der Tür deckt jede
 * Sorte, die durch sie geht — statt einer Streustelle je Feature.
 *
 * WAS SIE MITSCHREIBT, je Zustellung eine kleine Gruppe Zeilen mit einer
 * laufenden Nummer (`#12`), damit sich zwei gleichzeitige Zustellungen nicht
 * vermischen:
 *
 *  - je Ziel eine Zeile: angenommen oder nicht, nach wie vielen ms, vorgemerkt
 *    oder nicht, ob eine Quittung zu erwarten ist, und der WEG (direkt oder
 *    über den Notweg, ICE-Zustand, Laufzeit, über welches Netz die Leitung
 *    läuft);
 *  - eine Schluss-Zeile: Zahl der Ziele, wie viele angenommen, vorgemerkt,
 *    geweckt, die Netzart des Geräts und die Dauer an der Tür;
 *  - je Weckruf eine Zeile mit der Antwort des Servers;
 *  - je Quittung eine Zeile mit der Zeit seit dem Senden — auch dann, wenn sie
 *    erst nach einem Nachsenden aus der Warteschlange kommt.
 *
 * DER NOTWEG NUR AUS DEM GEWÄHLTEN KANDIDATENPAAR. Die Verbindungs-Sonde
 * schreibt schon beim SAMMELN eines Relay-Kandidaten „ICE relay" — das heißt
 * „ein Notweg wäre möglich", nicht „es lief darüber". Hier zählt allein das
 * Paar, das die Leitung wirklich benutzt (`transport.selectedCandidatePairId`,
 * bei Firefox `selected`). Findet sich keines, steht „unbekannt" da, nie ein
 * Nein und nie ein Ja (**P16**).
 *
 * WAS SIE NICHT SIEHT, benannt statt verschwiegen: das NACHSENDEN. Die Tür
 * sendet je Ziel genau einmal; was danach liegen bleibt, schickt die
 * Warteschlange beim nächsten Verbinden — und die geht nicht durch die Tür.
 * Darum steht bei jedem Ziel „Versuch 1", und die Quittung sagt, wann es am
 * Ende angekommen ist („aus der Warteschlange nachgeliefert").
 *
 * DIE EISERNEN REGELN DER SONDEN GELTEN UNVERÄNDERT (`diagnostics.ts`):
 * standardmäßig AUS, nur auf dem Gerät, kein Inhalt. Ist die Sonde aus, kostet
 * sie an der Tür eine einzige Abfrage des Schalters — kein `getStats`, kein
 * Merker, keine Uhr. Nichts davon geht irgendwohin: `getStats` fragt die
 * eigene Leitung, und Adressen, Ports und Server-Adressen der Kandidaten werden
 * gar nicht erst gelesen. Kennungen stehen nur gekürzt als `device=` im Text.
 *
 * DIE TÜR WARTET AUF NICHTS VON HIER. Alles, was Zeit kostet (Weg-Messung,
 * Antwort auf den Weckruf, Quittung), läuft neben der Zustellung her und
 * schreibt, wenn es da ist. Eine eingeschaltete Sonde ändert also weder die
 * Reihenfolge noch die Dauer einer Zustellung.
 */

import { isProbeEnabled, logDiag, shortId } from "@/app/lib/diagnostics";
import { connectionTypeLabel, networkTypeLabel, NETWORK_UNKNOWN } from "@/app/lib/network-type";
import { loadIdentity } from "@/app/auth/identity";
import { onWakeSeriesEnd, wakeSeriesOf, WAKE_FIRST_WINDOW_MS, type WakeSeriesSnapshot } from "@/app/lib/signal/push-wakeup";
// Nur Typen — die Tür importiert dieses Modul, ein Wert-Import zurück wäre ein Kreis.
import type { AskOutcome } from "@/app/lib/contact-delivery";
import type {
  AckId,
  DeliveryKind,
  DeliveryRule,
  DeliveryTarget,
  WakeInstruction,
} from "@/app/lib/delivery-pipeline";
import { diagErrorName } from "@/app/lib/diag-error";

const PROBE = "delivery" as const;

/**
 * Die festen Wendungen, an denen ein Leser — und der Prüflauf — eine Aussage
 * erkennt. An EINER Stelle, damit `tests/delivery-diag.smoke.mjs` nach der
 * Wendung fragt statt nach einem abgeschriebenen Wortlaut: wer eine davon
 * umformuliert, macht damit nichts rot, solange sie verschieden bleiben.
 * Alles andere in den Zeilen ist erklärende Prosa und darf sich frei ändern.
 */
export const PROBE_TEXT = { // test seam (2943l)
  target: "Ziel",
  targets: "Ziele",
  accepted: "angenommen",
  notReached: "nicht erreicht",
  attempt: "Versuch 1",
  route: "Weg:",
  noLine: "keine Leitung zu diesem Gerät",
  relayYes: "Notweg (Relay): JA",
  relayNo: "Notweg (Relay): nein",
  relayUnknown: "Notweg (Relay): unbekannt",
  parkedUntilReceipt: "vorgemerkt bis zur Quittung",
  parkedForResend: "vorgemerkt — geht beim nächsten Verbinden raus",
  notParked: "nicht vorgemerkt",
  parkedNowhere: "NICHT vorgemerkt — liegt nirgends",
  keptNowhere: "wird nicht aufgehoben (die Sorte hält nichts vor)",
  held: "zurückgehalten — ein anderes Gerät dieses Menschen bekommt es und gibt es weiter",
  heldWaitsFor: "wartet auf den Beleg von",
  releasedFiled: "freigegeben: der Anker hat belegt, der Eintrag faellt weg",
  releasedSent: "ohne Beleg nachgesendet: angenommen",
  releasedNotReached: "ohne Beleg nachgesendet: nicht erreicht",
  receiptExpected: "Quittung erwartet",
  receiptSortNo: "diese Sorte quittiert nicht",
  receiptPeerNo: "diese Gegenseite quittiert diese Sorte nicht (ältere Fassung)",
  // 2076: whether the other side acknowledges is read off its line — with no
  // line there is no answer, and „ältere Fassung" / „hier kommt keine Quittung"
  // printed a default as if it were one.
  receiptPeerUnknown: "Quittung: unbekannt — ob die Gegenseite quittiert, weiß erst die Leitung, und hier stand keine",
  redelivered: "aus der Warteschlange nachgeliefert",
  late: "(spät)",
  wake: "Weckruf:",
  wakeUnmeasured: "das Ergebnis wird hier nicht gemessen",
  // Das Nachlassen der Weckrufe (1924): wo in der Serie ein Weckruf lag, und
  // wann ein Ziel zurückkam.
  series: "Serie:",
  seriesEnd: "Ziel zurück",
  paused: "nicht gesendet: Pause im Nachlassen",
  deviceNet: "Netz dieses Geräts:",
  lineNet: "Leitung über",
  // Der Ausweis (Card 0.57): wurde er dem Sende-Weg vorgelegt? (1825z)
  ticketUnused: "abgewiesen: der Weg hat den Ausweis dieser Tür nicht vorgelegt",
  fanout: "Live-Fanout",
  fanoutNote: "Ausweise ausgestellt, ohne durch die Zustell-Tür zu gehen",
  // Fragen statt neu senden (1816, Card 0.69).
  ask: "Nachfrage vor dem Nachsenden",
  askAsked: "gefragt",
  askHave: "dort schon quittiert",
  askMissing: "fehlt dort",
  askNoAnswer: "keine Antwort",
  receiptFromAsk: "aus der Nachfrage: dort schon quittiert",
  // Der Empfänger hält seine Quittung zurück (2042).
  receiptWithheld: "Quittung zurückgehalten",
  receiptWithheldNote: "nicht abgelegt, ein späterer Anlauf kann anders ausgehen — keine Quittung an den Absender, er sendet weiter",
  // 5599: ein Paket, das vor jedem Urteil verworfen wurde — ohne Quittung, ohne Grund vom Handler.
  frameDropped: "Paket verworfen",
  frameDroppedNote: "nicht geöffnet oder nicht verarbeitet — keine Quittung an den Absender, er sendet weiter",
  // Nachsenden aus einer Warteschlange (1825d).
  resend: "Nachsenden",
  resendAttempt: "Versuch",
  viaQueue: "aus der Warteschlange",
  viaDelta: "Nachlieferung auf Anfrage der Gegenseite (was kam seit X — ohne Zähler)",
  receiptNone: "ohne Quittungs-Kennung — hier kommt keine Quittung",
  sinceResend: "nach dem letzten Nachsenden",
  wave: "Welle",
  waveStart: "beginnt",
  waveEnd: "fertig",
  waveSent: "nachgesendet",
  waveRelay: "über den Notweg",
  waveDirect: "direkt",
  waveRouteUnknown: "Weg unbekannt",
  waveRejected: "Versuche, die die Leitung nicht nahm",
  notSent: "keine Bytes gelaufen (nicht angenommen)",
  belongsTo: "gehört zu",
  // Die Netzart des Geräts, wenn der Browser sie nicht nennt, die Leitung aber schon (1825f).
  lineNetPointer: "die Leitung selbst läuft über",
} as const;
const T = PROBE_TEXT;

/**
 * Lesbarer Name je Sorte. Ein `Record` und keine Liste: kommt eine Sorte an der
 * Tür dazu, übersetzt dieses Modul erst, wenn sie hier einen Namen hat — sie
 * meldet also von Anfang an dasselbe wie alle anderen (**P5**).
 */
const KIND_LABEL: Record<DeliveryKind, string> = {
  message: "Nachricht",
  file: "Datei",
  calendar: "Termin",
  "calendar-revoke": "Termin-Absage",
  task: "Aufgabe",
  "task-list": "Liste",
  "task-revoke": "Aufgaben-Rückzug",
  "task-list-revoke": "Listen-Rückzug",
  call: "Anruf",
  "group-call": "Kreis-Klingeln",
  space: "Haus-Beitrag",
  "space-leave": "Haus-Austritt",
  "group-message": "Kreis-Nachricht",
  "group-file": "Kreis-Datei",
  "group-timeline": "Kreis-Lebenslauf",
  "group-area": "Kreis-Bereich",
  "group-moment": "Kreis-Moment",
  "meal-suggestion": "Geteilte Mahlzeiten",
  "group-area-switch": "Kreis-Bereichs-Schalter",
  "message-edit": "Nachricht bearbeitet",
  "message-delete": "Nachricht gelöscht",
  "chat-clear": "Chat für beide gelöscht",
  "history-restore-ask": "Verlauf-Rückholung: Frage",
  "history-restore-grant": "Verlauf-Rückholung: Verlauf",
  "calendar-resync": "Gemeinsame Termine zurück",
  booking: "Haus-Buchung",
  absence: "Haus-Abwesenheit",
  "room-task": "Raum-Aufgabe",
  "room-task-revoke": "Raum-Aufgabe entfernt",
  "shopping-list": "Einkaufsliste",
  "pocket-money": "Taschengeld",
  "family-round": "Familien-Runde",
  "nest-invite": "Nest-Einladung",
  "nest-invite-answer": "Antwort auf eine Nest-Einladung",
  "space-file-copy": "Haus-Datei an ein Mitglied",
  "profile-share": "Profil an einen Kontakt",
  "device-roster": "Geräte-Liste an einen Kontakt",
  "contact-request": "Kontakt-Anfrage",
  "contact-share": "Kontakt-Empfehlung",
  // 1874: die zwölf Sorten, die seither eine Zeile tragen. Ihr Transport läuft
  // weiter beim Feature, aber der Name gehört hierher — sonst übersetzt dieses
  // Modul nicht, und genau das soll der `Record` erzwingen.
  "task-status": "Aufgaben-Status",
  "task-list-item-status": "Listen-Eintrag",
  "task-decline": "Aufgaben-Austritt",
  "task-approval-report": "Erledigungs-Meldung",
  "task-approval-decision": "Freigabe-Entscheidung",
  "family-reward": "Familien-Punkt",
  "calendar-rsvp": "Termin-Antwort",
  "calendar-proposal": "Termin-Wunsch",
  "calendar-proposal-response": "Antwort auf den Termin-Wunsch",
  "calendar-counter": "Termin-Gegenvorschlag",
};

/** So lange darf die Weg-Messung dauern, dann steht „nicht ermittelt" da. */
const ROUTE_TIMEOUT_MS = 3_000;
/** So lange wird auf die Antwort des Servers zum Weckruf gewartet. */
const WAKE_RESULT_TIMEOUT_MS = 15_000;
/**
 * Nach so langer Zeit ohne Quittung steht bei einem Ziel, das die Sendung
 * angenommen hat, „noch keine Quittung". Großzügig über den eigenen Fristen der
 * Leitung (6 s Text, 30 s Datei), damit hier nur steht, was wirklich hängt.
 */
const RECEIPT_MISSING_MS = 60_000;
/** Höchstzahl offener Quittungs-Erwartungen im Speicher; die ältesten fallen raus. */
const MAX_AWAITING = 500;

/* ────────────────────────────────────────────────────────────────────────────
 * Der Weg — das gewählte Kandidatenpaar
 * ──────────────────────────────────────────────────────────────────────────── */

/** Eine Seite des gewählten Paares — nur die Art, NIE Adresse, Port oder Server. */
export interface RouteCandidate {
  /** `host` | `srflx` | `prflx` | `relay` */
  type: string;
  /** `udp` | `tcp` */
  protocol: string | null;
  /** Nur bei `relay`: wie die Seite mit dem Relay spricht (`udp`/`tcp`/`tls`). */
  relayProtocol: string | null;
  /** Nur manche Plattformen: über welches Netz die Seite läuft (`wifi`, `cellular` …). */
  networkType: string | null;
}

/** Das Paar, über das die Leitung wirklich läuft. */
export interface RoutePair {
  local: RouteCandidate;
  remote: RouteCandidate;
  /** Laufzeit hin und zurück in ms, wenn die Plattform sie meldet. */
  rttMs: number | null;
}

/** Was über den Weg zu einem Ziel bekannt ist. */
export interface DeliveryRoute {
  /** Ist überhaupt eine Verbindungs-Verwaltung angemeldet? (Nicht in Node-Läufen.) */
  measurable: boolean;
  /** Gibt es eine Leitung (Peer-Verbindung) zu diesem Ziel? */
  line: boolean;
  /** `iceConnectionState` der Leitung, sonst `null`. */
  ice: string | null;
  /** Das gewählte Paar — `null`, wenn keines gemeldet wurde. */
  pair: RoutePair | null;
  /** Warum kein Paar da ist, obwohl es eine Leitung gibt. */
  error: "timeout" | "stats-failed" | null;
}

/** Was die Sonde von einer Stats-Liste braucht — `RTCStatsReport` oder eine `Map`. */
interface StatsLike {
  forEach(cb: (value: unknown) => void): void;
}

type StatRecord = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/**
 * Das gewählte Kandidatenpaar aus einer Stats-Liste lesen.
 *
 * Gewählt heißt: das Paar, auf das der `transport` zeigt (Chrome/WebView,
 * Standard) — oder das mit `selected: true` (Firefox). EIN NOMINIERTES ODER
 * ERFOLGREICHES PAAR GENÜGT NICHT: davon kann es mehrere geben, und genau diese
 * Verwechslung wäre die zwischen „möglich" und „benutzt". Fehlt beides, ist die
 * Antwort `null` — „unbekannt", nicht „direkt".
 */
export function selectedPairFromStats(report: StatsLike): RoutePair | null { // test seam (2943l)
  const byId = new Map<string, StatRecord>();
  const all: StatRecord[] = [];
  report.forEach((v) => {
    if (!v || typeof v !== "object") return;
    const s = v as StatRecord;
    all.push(s);
    const id = str(s.id);
    if (id) byId.set(id, s);
  });

  let pair: StatRecord | undefined;
  for (const s of all) {
    const pairId = s.type === "transport" ? str(s.selectedCandidatePairId) : null;
    if (pairId && byId.get(pairId)?.type === "candidate-pair") {
      pair = byId.get(pairId);
      break;
    }
  }
  if (!pair) pair = all.find((s) => s.type === "candidate-pair" && s.selected === true);
  if (!pair) return null;

  const side = (id: unknown): RouteCandidate | null => {
    const c = byId.get(str(id) ?? "");
    const type = c ? str(c.candidateType) : null;
    if (!c || !type) return null;
    return {
      type,
      protocol: str(c.protocol),
      relayProtocol: str(c.relayProtocol),
      networkType: str(c.networkType),
    };
  };
  const local = side(pair.localCandidateId);
  const remote = side(pair.remoteCandidateId);
  if (!local || !remote) return null;
  const rtt = typeof pair.currentRoundTripTime === "number" ? Math.round(pair.currentRoundTripTime * 1000) : null;
  return { local, remote, rttMs: rtt };
}

/** Lief die Leitung über den Notweg? Nur aus dem gewählten Paar (**P16**). */
function routeUsesRelay(pair: RoutePair): boolean {
  return pair.local.type === "relay" || pair.remote.type === "relay";
}

/** Woher die Sonde die Leitung zu einem Paar-Raum bekommt. */
type LineLookup = (roomId: string) => RTCPeerConnection | null | undefined;
let lineLookup: LineLookup | null = null;

/**
 * Die Verbindungs-Verwaltung meldet sich hier an, damit die Sonde den Weg eines
 * Ziels nachsehen kann. Gerufen vom {@link P2PManager} beim Anlegen — die Tür
 * selbst kennt keine Leitungen und soll es auch nicht.
 */
export function registerDeliveryLineLookup(fn: LineLookup): void {
  lineLookup = fn;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
    unrefTimer(timer);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e: unknown) => { clearTimeout(timer); reject(e); },
    );
  });
}

/** Uhren dieser Sonde halten einen Node-Lauf nicht am Leben. */
function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as unknown as { unref?: () => void }).unref?.();
}

/** 2076: measured, and there was no connection to this device at all. */
function noLine(route: DeliveryRoute): boolean {
  return route.measurable && !route.line;
}

/** Den Weg zu einem Paar-Raum nachsehen. Wirft nie. */
async function readDeliveryRoute(roomId: string): Promise<DeliveryRoute> {
  if (!lineLookup) return { measurable: false, line: false, ice: null, pair: null, error: null };
  let pc: RTCPeerConnection | null | undefined;
  try {
    pc = lineLookup(roomId);
  } catch {
    pc = null;
  }
  if (!pc) return { measurable: true, line: false, ice: null, pair: null, error: null };
  const ice = typeof pc.iceConnectionState === "string" ? pc.iceConnectionState : null;
  try {
    const report = await withTimeout(pc.getStats(), ROUTE_TIMEOUT_MS);
    if (report === "timeout") return { measurable: true, line: true, ice, pair: null, error: "timeout" };
    return { measurable: true, line: true, ice, pair: selectedPairFromStats(report), error: null };
  } catch {
    return { measurable: true, line: true, ice, pair: null, error: "stats-failed" };
  }
}

/**
 * 5285 — does the line to this pair room run direct now (ICE stands, the
 * selected pair has no relay end)? The 1:1 call then starts with every
 * candidate type instead of relay-only (call-path.ts). False when nothing is
 * measurable, no line stands or no pair is selected. Never throws.
 */
export async function deliveryLineIsDirect(roomId: string): Promise<boolean> {
  const route = await readDeliveryRoute(roomId);
  if (!route.pair || (route.ice !== "connected" && route.ice !== "completed")) return false;
  return !routeUsesRelay(route.pair);
}

const ICE_LABEL: Record<string, string> = {
  new: "noch nicht begonnen",
  checking: "sucht einen Weg",
  connected: "verbunden",
  completed: "verbunden",
  failed: "kein Weg gefunden",
  disconnected: "unterbrochen",
  closed: "geschlossen",
};

function iceText(ice: string | null): string {
  if (!ice) return "ICE: —";
  const label = Object.prototype.hasOwnProperty.call(ICE_LABEL, ice) ? ICE_LABEL[ice] : null;
  return label ? `ICE: ${label} (${ice})` : `ICE: ${ice}`;
}

function candidateText(c: RouteCandidate): string {
  const proto = c.protocol ? `/${c.protocol}` : "";
  const relay = c.type === "relay" && c.relayProtocol ? ` zum Relay über ${c.relayProtocol}` : "";
  return `${c.type}${proto}${relay}`;
}

/** Der Weg als lesbarer Text — die eine Stelle, an der „Notweg ja/nein" entsteht. */
export function routeText(route: DeliveryRoute): string { // test seam (2943l)
  if (!route.measurable) return `${T.route} nicht messbar (hier läuft keine Verbindungs-Verwaltung)`;
  if (!route.line) return `${T.route} ${T.noLine}`;
  if (!route.pair) {
    const why = route.error === "timeout"
      ? "die Messung dauerte zu lange"
      : route.error === "stats-failed"
        ? "die Messung schlug fehl"
        : "die Leitung meldet kein gewähltes Kandidatenpaar";
    return `${T.route} unbekannt (${why}) · ${T.relayUnknown} · ${iceText(route.ice)}`;
  }
  const p = route.pair;
  const relay = routeUsesRelay(p);
  const how = relay
    ? "über den Notweg — die Bytes laufen durch unseren Relay-Server"
    : p.local.type === "host" && p.remote.type === "host"
      ? "direkt, beide im selben Netz"
      : "direkt über das Internet";
  const parts = [
    `${T.route} ${how}`,
    relay ? T.relayYes : T.relayNo,
    `eigene Seite ${candidateText(p.local)}, Gegenseite ${candidateText(p.remote)}`,
    iceText(route.ice),
  ];
  if (p.rttMs !== null) parts.push(`Laufzeit hin und zurück ${p.rttMs} ms`);
  const net = lineNetOf(route);
  if (net) parts.push(`${T.lineNet} ${net}`);
  return parts.join(" · ");
}

/**
 * Der Weg einer Sendung, die die Leitung NICHT genommen hat (Befund des Prüfers,
 * 1825i): dort sind keine Bytes gelaufen, also gibt es keinen Weg, über den sie
 * gelaufen wären — weder „direkt" noch „über den Notweg". Gelesen wird die
 * Leitung ja erst NACH dem Versuch; stand sie inzwischen, sagte ihr gewähltes
 * Paar etwas über die nächste Sendung, nicht über diese. Was bleibt, ist der
 * ICE-Zustand — der sagt, warum es nicht ging.
 */
function routeTextNotSent(route: DeliveryRoute): string {
  if (!route.measurable) return `${T.route} nicht messbar (hier läuft keine Verbindungs-Verwaltung)`;
  if (!route.line) return `${T.route} ${T.noLine}`;
  return `${T.route} ${T.notSent} · ${iceText(route.ice)}`;
}

/**
 * Über welches Netz die Leitung läuft, wie der gewählte Kandidat es selbst
 * meldet — `null`, wenn er es nicht meldet. Chrome meldet dort oft `unknown`;
 * das ist keine Auskunft und bleibt weg.
 */
function lineNetOf(route: DeliveryRoute): string | null {
  const t = route.pair?.local.networkType;
  return t && t !== "unknown" ? connectionTypeLabel(t) : null;
}

/**
 * Die Netzart dieses Geräts — und, wenn der BROWSER sie nicht nennt, die
 * Leitung aber schon, der Verweis darauf (Befund des Prüfers, 1825f).
 *
 * Ohne den Verweis stünden in derselben Zustellung „Leitung über Kabel" und
 * „Netz dieses Geräts: unbekannt" — beides wahr, zusammen gelesen ein
 * Widerspruch. Die Browser-Schnittstelle schweigt, das Gerät nicht.
 */
function deviceNetText(lineNets: ReadonlySet<string>): string {
  const own = networkTypeLabel();
  if (own !== NETWORK_UNKNOWN || lineNets.size === 0) return `${T.deviceNet} ${own}`;
  return `${T.deviceNet} ${own} — ${T.lineNetPointer} ${[...lineNets].join(", ")}`;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Die Antwort auf den Weckruf
 * ──────────────────────────────────────────────────────────────────────────── */

let wakeSeq = 0;
let wakeSlot: { seq: number; result: Promise<string> } | null = null;

/**
 * Wer einen Weckruf losschickt (`delivery-push.ts`), legt hier das Versprechen
 * auf dessen Ergebnis ab. Die Tür holt es SOFORT nach ihrem Weck-Aufruf wieder
 * ab — beides läuft im selben synchronen Zug, also kann kein anderer Weckruf
 * dazwischen liegen. Die Zählmarke sorgt dafür, dass ein liegengebliebenes
 * Ergebnis (ein Weckruf ohne Tür, etwa beim Anruf) nie einem Ziel zugeordnet
 * wird, dem es nicht galt.
 */
export function offerWakeResult(result: Promise<string>): void {
  wakeSlot = { seq: ++wakeSeq, result };
}

function wakeMark(): number {
  return wakeSeq;
}

function takeWakeResultSince(mark: number): Promise<string> | null {
  const slot = wakeSlot;
  if (!slot || slot.seq <= mark) return null;
  wakeSlot = null;
  return slot.result;
}

/** Die Antwort auf einen Weckruf in Worten. Angenommen heißt: beim SERVER, nicht beim Gerät. */
export function wakeResultText(result: string): string { // test seam (2943l)
  if (/^\d{3}$/.test(result)) {
    const code = Number(result);
    if (code >= 200 && code < 300) return `vom Server angenommen (${result})`;
    if (code === 429) return `vom Server abgewiesen: zu viele Weckrufe (${result})`;
    return `vom Server abgewiesen (${result})`;
  }
  switch (result) {
    case "gedrosselt":
      return "nicht gesendet: gedrosselt, kurz davor ging schon ein Weckruf an dieses Gerät";
    case "pausiert":
      return `${T.paused} — dieses Gerät wacht seit einer Weile nicht auf, ein Nachschlag klopft wenn die Pause abläuft`;
    case "Haus-Kontingent":
      return "nicht gesendet: das Weck-Kontingent für Häuser ist aufgebraucht";
    case "Netzfehler":
      return "nicht gesendet: Netzfehler";
    default:
      return `Ergebnis: ${result}`;
  }
}

/**
 * Wo in der Serie an ein Ziel ein Zeitpunkt liegt (1924) — nur Zähler und
 * Zeiten: wie viele Weckrufe bisher rausgingen, wie viele Anlässe eine Pause zurückhielt, wie
 * lange seit dem ersten, und ob das in den ersten fünf Minuten, in einer Pause
 * oder nach ihr lag.
 */
export function wakeSeriesText(s: WakeSeriesSnapshot): string { // test seam (2943l)
  // 4965c: pause 0 past the first five minutes is a series that sent no call
  // after them (no occasion came) — #260 read „31 h 9 min … in den ersten
  // fünf Minuten" for a target that was back only after a day and a half.
  const where = s.pauseNo === 0
    ? (s.sinceFirstMs < WAKE_FIRST_WINDOW_MS ? "in den ersten fünf Minuten" : "nach den ersten fünf Minuten, ohne weiteren Anlass")
    : s.inPause ? `in Pause ${s.pauseNo}` : `nach Pause ${s.pauseNo}`;
  return `${s.sent} Weckrufe gesendet · ${s.held} in Pausen zurückgehalten · ${fmtMs(s.sinceFirstMs)} seit dem ersten · ${where}`;
}

/*
 * Das Ende einer Serie: das Ziel hat ein Lebenszeichen gegeben. Daraus liest
 * die Messung (1924c), nach wie vielen Weckrufen und nach welcher Zeit ein Ziel
 * zurückkam und in welcher Pause der Kurve das lag. Standardmäßig aus wie
 * jede Zeile hier (`logDiag` fragt den Schalter); die Kennung steht nur
 * gekürzt als `device=`.
 */
onWakeSeriesEnd((targetDeviceId, s) => {
  logDiag(PROBE, T.seriesEnd, `${wakeSeriesText(s)} · device=${shortId(targetDeviceId)}`);
});

/* ────────────────────────────────────────────────────────────────────────────
 * Die Quittung
 * ──────────────────────────────────────────────────────────────────────────── */

interface Awaiting {
  line: Promise<void>;
  prefix: string;
  t0: number;
  /** Hat die Tür die Sendung live losbekommen? Sonst kann eine Quittung nur nachgeliefert sein. */
  live: boolean;
  late: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** Das letzte Nachsenden dieser Sendung aus einer Warteschlange, falls es eines gab (1825d). */
  lastResend: { at: number; attempt: number | null } | null;
}

/** Offene Quittungs-Erwartungen. Schlüssel: Paar-Raum + Quittungs-Kennung. */
const awaiting = new Map<string, Awaiting>();

const awaitKey = (roomId: string, id: string) => `${roomId}\n${id}`;

function dropAwaiting(key: string): void {
  const a = awaiting.get(key);
  if (a?.timer) clearTimeout(a.timer);
  awaiting.delete(key);
}

/**
 * Eine Quittung ist angekommen. Gerufen aus dem Empfangs-Zweig der Leitung —
 * für `msg_ack` (Text und Datei, quittiert auf die msgId) und für `pkt_ack`
 * (die Kennung der Tür). Ohne offene Erwartung kostet der Aufruf einen Blick
 * auf eine leere Liste.
 *
 * `via: "ask"` — die Bestätigung kam nicht als Quittung, sondern als Antwort
 * auf die Nachfrage vor dem Nachsenden (1816): die Gegenseite hatte die Sendung
 * schon. Dann steht das so da und nicht „nachgeliefert" — nachgeliefert wurde
 * gerade nichts.
 */
export function noteDeliveryReceipts(roomId: string, ids: readonly string[], via: "ack" | "ask" = "ack"): void {
  // 3630e: the other side already had it — its room is settled, not silent.
  if (via === "ask" && ids.length > 0) {
    const w = waveOfRoom(roomId);
    if (w) w.settledRooms.add(roomId);
  }
  if (awaiting.size === 0) return;
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const key = awaitKey(roomId, id);
    const a = awaiting.get(key);
    if (!a) continue;
    dropAwaiting(key);
    const now = Date.now();
    const ms = now - a.t0;
    const how = via === "ask"
      ? `${T.receiptFromAsk} · `
      : a.live && !a.lastResend ? "" : `${T.redelivered} · `;
    const late = a.late ? ` ${T.late}` : "";
    // Kam dazwischen ein Nachsenden, steht auch die Zeit seit dem letzten da —
    // wer nur die Zeit seit dem ersten Senden liest, sähe drei Tage Leitung, wo
    // es drei Tage Warten und 400 ms Leitung waren.
    const since = a.lastResend && a.lastResend.at > a.t0
      ? ` · ${fmtMs(now - a.lastResend.at)} ${T.sinceResend}${a.lastResend.attempt !== null ? ` (${T.resendAttempt} ${a.lastResend.attempt})` : ""}`
      : "";
    void a.line.then(() => logDiag(PROBE, `${a.prefix} Quittung`, `${how}nach ${fmtMs(ms)}${since}${late}`));
  }
}

/**
 * Eine Nachfrage vor dem Nachsenden ist ausgegangen (1816, Card 0.69) — eine
 * Zeile je Frage: wie viele Einträge gefragt, wie viele lagen dort schon, wie
 * viele fehlen, und wie lange die Antwort brauchte. Ohne Antwort steht „keine
 * Antwort" da, und alles ging raus wie vor der Frage.
 *
 * Nur Zahlen und `device=` — keine Kennung einer Sendung, kein Raum. Kostet bei
 * ausgeschalteter Sonde eine Abfrage des Schalters.
 */
export function noteHaveAsk(peerDeviceId: string | null, outcome: AskOutcome): void {
  if (!isProbeEnabled(PROBE)) return;
  const who = `device=${shortId(peerDeviceId)}`;
  const text = outcome.answered
    ? `${who} · ${outcome.asked} ${T.askAsked} · ${outcome.have} ${T.askHave} · ${outcome.asked - outcome.have} ${T.askMissing} · Antwort nach ${fmtMs(outcome.ms)}`
    : outcome.why === "timeout"
      ? `${who} · ${outcome.asked} ${T.askAsked} · ${T.askNoAnswer} nach ${fmtMs(outcome.ms)} — alles geht raus wie ohne Frage`
      : `${who} · ${outcome.asked} ${T.askAsked} · die Frage ging nicht hinaus — alles geht raus wie ohne Frage`;
  logDiag(PROBE, T.ask, text);
}

/**
 * 2042: the same line of withheld receipts once per room and reason within
 * this span. The sender's resends arrive every few seconds at worst; one line
 * per burst says everything, nine identical ones bury the rest of the probe.
 */
const WITHHELD_REPEAT_MS = 60_000;
const withheldAt = new Map<string, number>();

/**
 * 2042: THIS device received a packet, did not file it, and therefore sends
 * no receipt (`not-yet`, `receipt-verdict.ts`) — one line on the RECEIVER,
 * with the handler's sentence saying why.
 *
 * Until here that sentence was built by every handler and then dropped: the
 * sender saw „Quittung fehlt" run after run, the receiver's own probe said
 * nothing, and from a dump on either side it could not be read whether a
 * receipt had never been sent or had been lost on its way (Support #129).
 * The sentence stays on this device like the rest of the probe (**P9**: the
 * sender learns whether it arrived, never why not); it carries no identifier —
 * every `why` is a fixed text, and the peer stands as `device=` like
 * everywhere in this probe.
 */
export function noteReceiptWithheld(roomId: string, ids: readonly string[], why: string): void {
  if (!isProbeEnabled(PROBE)) return;
  const now = Date.now();
  const key = `${roomId}\n${why}`;
  const last = withheldAt.get(key);
  if (last !== undefined && now - last < WITHHELD_REPEAT_MS) return;
  withheldAt.set(key, now);
  if (withheldAt.size > MAX_AWAITING) {
    const oldest = withheldAt.keys().next().value;
    if (oldest !== undefined) withheldAt.delete(oldest);
  }
  logDiag(
    PROBE,
    T.receiptWithheld,
    `device=${shortId(peerOfRoom(roomId))} · ${ids.length} ${ids.length === 1 ? "Sendung" : "Sendungen"} · ${T.receiptWithheldNote} · Grund: ${why}`,
  );
}

/**
 * 5599: THIS device threw a packet away before any handler gave a verdict —
 * it did not open (decryption), or a step of the receive path threw. No
 * receipt goes out, and until 5599 nothing said so either: the sender saw
 * „Quittung fehlt" and the receiver's probe stayed empty (Support #334).
 * One line on the RECEIVER per room and stage within a minute, like
 * {@link noteReceiptWithheld}; it carries the stage and the error's class
 * name only — never its message, which can quote the packet (**P9**).
 */
export function noteFrameDropped(roomId: string, stage: string, err: unknown): void {
  if (!isProbeEnabled(PROBE)) return;
  const now = Date.now();
  const key = `${roomId}\n#drop ${stage}`;
  const last = withheldAt.get(key);
  if (last !== undefined && now - last < WITHHELD_REPEAT_MS) return;
  withheldAt.set(key, now);
  if (withheldAt.size > MAX_AWAITING) {
    const oldest = withheldAt.keys().next().value;
    if (oldest !== undefined) withheldAt.delete(oldest);
  }
  const kind = diagErrorName(err);
  logDiag(
    PROBE,
    T.frameDropped,
    `device=${shortId(peerOfRoom(roomId))} · ${T.frameDroppedNote} · Stelle: ${stage} · Fehlerart: ${kind}`,
  );
}

function expectReceipt(key: string, entry: Awaiting): void {
  dropAwaiting(key);
  awaiting.set(key, entry);
  while (awaiting.size > MAX_AWAITING) {
    const oldest = awaiting.keys().next().value;
    if (oldest === undefined) break;
    dropAwaiting(oldest);
  }
}

/** Die Uhr für „noch keine Quittung" — nur für eine Sendung, die live angenommen wurde. */
function armMissingReceipt(key: string, entry: Awaiting): void {
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry.timer = null;
    if (awaiting.get(key) !== entry) return;
    entry.late = true;
    void entry.line.then(() =>
      logDiag(
        PROBE,
        `${entry.prefix} Quittung fehlt`,
        `${fmtMs(RECEIPT_MISSING_MS)} nach dem letzten Senden noch keine Quittung — die Leitung hat angenommen, das Gerät hat nichts bestätigt · warum, steht nur im Bericht des Empfängers („${T.receiptWithheld}" oder „${T.frameDropped}")`,
      ),
    );
  }, RECEIPT_MISSING_MS);
  unrefTimer(entry.timer);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Die Sonde je Zustellung
 * ──────────────────────────────────────────────────────────────────────────── */

/** Kommt für dieses Ziel eine Quittung zurück? */
export type ReceiptExpectation =
  /** Ja — die Zeile räumt über die Empfangs-Quittung. */
  | "yes"
  /** Nein — die Zeile räumt über den eigenen Sende-Erfolg (`own-send-ok`). */
  | "sort-no"
  /** Nein — diese Gegenseite quittiert die Sorte nicht (eine ältere Fassung, `ack-if-acknowledged`). */
  | "peer-no";

/** Was die Tür am Ende über die ganze Zustellung weiß. */
export interface DeliveryProbeClose {
  parkedDeviceIds: string[];
  wokenDeviceIds: string[];
  /** Die Weck-Anweisung der Zeile — `null`, wenn diese Sendung nicht weckt. */
  how: WakeInstruction | null;
  /** Hat der Aufrufer überhaupt einen Weck-Griff? */
  canWake: boolean;
  /** So viele Ziele hätte die Zeile geweckt, bevor der Deckel griff. */
  wakeAudience: number;
  /** Der Deckel der Zeile (Weckrufe je Sendung), `null` ohne Deckel. */
  wakeCap: number | null;
}

/** Die Griffe, die die Tür während einer Zustellung ruft. */
export interface DeliveryProbe {
  /** Direkt vor dem Senden an ein Ziel. `receipt` ist die Kennung, auf die die Gegenseite quittiert. */
  sending(target: DeliveryTarget, receipt: AckId, expectation: ReceiptExpectation): void;
  /**
   * Nach dem Senden (und nach einem Vormerken wegen Fehlschlags).
   *
   * `ticketUnused`: der Weg hat den Ausweis dieses Ziels nie vorgelegt — dann
   * ist nichts hinausgegangen, WEIL er abgewiesen wurde, und nicht, weil die
   * Leitung die Bytes nicht nahm (1825z).
   */
  sent(target: DeliveryTarget, ok: boolean, parked: boolean, ticketUnused?: boolean): void;
  /** Direkt vor einem Weck-Aufruf — die Marke für {@link woke}. */
  wakeMark(): number;
  /** Direkt nach einem Weck-Aufruf, im selben synchronen Zug. */
  woke(target: DeliveryTarget, how: WakeInstruction, mark: number): void;
  /**
   * 1818: Dieses Ziel wurde ZURÜCKGEHALTEN — nicht angestossen, nicht gesendet,
   * nicht geweckt, aber vorgemerkt. `anker` ist das Gerät, auf dessen Beleg der
   * Halt wartet.
   */
  held(target: DeliveryTarget, anker: DeliveryTarget): void;
  /**
   * 1818: Der Halt dieses Ziels ist zu Ende. `beleg` sagt, ob der Anker belegt
   * hat (dann fällt der Eintrag weg und `ok` ist `null`); sonst steht in `ok`,
   * ob die nachträgliche Sendung angenommen wurde.
   *
   * Die Zeile kommt NACH der Zusammenfassung dieser Zustellung — der Halt endet
   * bis zu einem Quittungs-Fenster später, und der Absender wartet darauf nicht.
   * Sie trägt dieselbe Nummer, damit sie sich zuordnen lässt.
   */
  released(target: DeliveryTarget, beleg: boolean, ok: boolean | null): void;
  /** Am Ende der Zustellung. */
  close(out: DeliveryProbeClose): void;
}

let deliveryNo = 0;

/** Kurze Zeit-Angabe in deutscher Schreibweise. */
function fmtMs(ms: number): string {
  if (ms < 1_000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1).replace(".", ",")} s`;
  const s = Math.round(ms / 1_000);
  if (s < 3_600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3_600)} h ${Math.floor((s % 3_600) / 60)} min`;
}

/** Ein Versprechen, das von außen erfüllt wird — für die Reihenfolge der Zeilen. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

/** Was die Sonde je Ziel zwischen `sending` und `sent` festhält. */
interface TargetNote {
  t0: number;
  expectation: ReceiptExpectation;
  /** Die Quittungs-Erwartung, falls eine eingetragen wurde. */
  receiptKey: string | null;
  /** Erfüllt, sobald die Ziel-Zeile geschrieben ist — die Quittung kommt danach. */
  line: { promise: Promise<void>; resolve: () => void };
}

/**
 * Eine Zustellung beginnt. `null`, wenn die Sonde aus ist — dann tut die Tür
 * genau das, was sie ohne Sonde täte, und hier passiert nichts weiter.
 *
 * DIE REIHENFOLGE DER ZEILEN IST FEST, auch wenn die Messungen durcheinander
 * fertig werden: erst die Ziel-Zeilen, dann die Schluss-Zeile, dann die
 * Weckruf-Antworten; eine Quittung steht immer nach der Zeile ihres Ziels.
 * Die Zeiten IN den Zeilen sind gemessen, nicht aus der Log-Zeit abgeleitet.
 */
export function openDeliveryProbe(
  kind: DeliveryKind,
  rule: DeliveryRule,
  targets: readonly DeliveryTarget[],
): DeliveryProbe | null {
  if (!isProbeEnabled(PROBE)) return null;

  const no = ++deliveryNo;
  const label = `${KIND_LABEL[kind]} (${kind})`;
  const started = Date.now();
  const total = targets.length;
  const indexOf = new Map<string, number>();
  targets.forEach((t, i) => indexOf.set(t.deviceId, i + 1));
  const prefix = (t: DeliveryTarget) => `#${no} ${label} → ${indexOf.get(t.deviceId) ?? "?"}/${total}`;

  const notes = new Map<string, TargetNote>();
  const lines: Promise<void>[] = [];
  const delivered = new Set<string>();
  const lineNets = new Set<string>();
  const summary = deferred();

  const parkText = (ok: boolean, parked: boolean): string => {
    if (rule.durability.parkAt === "none") return T.keptNowhere;
    if (parked) return ok ? T.parkedUntilReceipt : T.parkedForResend;
    return ok ? T.notParked : T.parkedNowhere;
  };
  const receiptText = (e: ReceiptExpectation): string =>
    e === "yes" ? T.receiptExpected : e === "sort-no" ? T.receiptSortNo : T.receiptPeerNo;

  return {
    sending(target, receipt, expectation) {
      const note: TargetNote = { t0: Date.now(), expectation, receiptKey: null, line: deferred() };
      notes.set(target.deviceId, note);
      // Die Erwartung steht VOR dem Senden: eine schnelle Gegenseite quittiert
      // sonst, bevor jemand auf die Quittung wartet.
      if (expectation === "yes" && receipt) {
        note.receiptKey = awaitKey(target.roomId, receipt);
        expectReceipt(note.receiptKey, {
          line: note.line.promise,
          prefix: prefix(target),
          t0: note.t0,
          live: true,
          late: false,
          timer: null,
          lastResend: null,
        });
      }
    },

    sent(target, ok, parked, ticketUnused) {
      const note = notes.get(target.deviceId);
      const tookMs = Date.now() - (note?.t0 ?? started);
      if (ok) delivered.add(target.deviceId);
      if (note?.receiptKey) {
        const a = awaiting.get(note.receiptKey);
        // Live losbekommen: ab jetzt läuft die Uhr für „noch keine Quittung".
        // Nicht losbekommen: eine Quittung kann dann nur nachgeliefert sein,
        // und „fehlt nach 60 s" wäre keine Aussage.
        if (a && ok) armMissingReceipt(note.receiptKey, a);
        if (a && !ok) a.live = false;
      }
      const exp = note?.expectation ?? "sort-no";
      const head = ok ? `${T.accepted} nach ${fmtMs(tookMs)}` : T.notReached;
      const who = `device=${shortId(target.deviceId)} · ${target.isAnchor ? "Anker" : "weiteres Gerät"}${target.isMain ? " · Hauptgerät" : ""}`;
      const done = readDeliveryRoute(target.roomId).then((route) => {
        // Nur eine angenommene Sendung hat einen Weg (1825i).
        const net = ok ? lineNetOf(route) : null;
        if (net) lineNets.add(net);
        logDiag(
          PROBE,
          prefix(target),
          [head, who, T.attempt, parkText(ok, parked), (noLine(route) || !ok) && exp === "peer-no" ? T.receiptPeerUnknown : receiptText(exp),
            ok ? routeText(route) : routeTextNotSent(route),
            ...(ticketUnused ? [T.ticketUnused] : [])].join(" · "),
        );
      });
      if (note) void done.then(note.line.resolve);
      lines.push(done);
    },

    held(target, anker) {
      logDiag(
        PROBE,
        prefix(target),
        [T.held, `device=${shortId(target.deviceId)}`, `${T.heldWaitsFor} ${shortId(anker.deviceId)}`].join(" · "),
      );
    },

    released(target, beleg, ok) {
      const seit = fmtMs(Date.now() - started);
      const was = beleg ? T.releasedFiled : ok === true ? T.releasedSent : T.releasedNotReached;
      logDiag(PROBE, prefix(target), [`${was} nach ${seit}`, `device=${shortId(target.deviceId)}`].join(" · "));
    },

    wakeMark,

    woke(target, how, mark) {
      const ticket = how.via === "call-push" ? null : takeWakeResultSince(mark);
      const began = Date.now();
      // Beim Doppel (Anruf-Push + Weckruf) ist das gemessene Ergebnis das des
      // WECKRUFS — der Anruf-Push daneben wird nicht gemessen, und das steht so da,
      // statt dass eine Zeile „Anruf-Push + Weckruf: angenommen" beides behauptet.
      const channel = how.via === "call-push" ? "Anruf-Push" : "Weckruf";
      const beside = how.via === "call-push+wakeup" ? `Anruf-Push daneben: angestoßen, ${T.wakeUnmeasured} · Weckruf ` : "";
      // 1924: Wo dieser Weckruf in der Serie an das Ziel lag — gelesen im selben
      // synchronen Zug wie der Aufruf, also genau der Stand, den er gesehen hat.
      const series = ticket ? wakeSeriesOf(target.deviceId, began) : null;
      const inSeries = series ? ` · ${T.series} ${wakeSeriesText(series)}` : "";
      const result: Promise<string> = ticket
        ? withTimeout(ticket, WAKE_RESULT_TIMEOUT_MS).then(
            (r) => (r === "timeout"
              ? `keine Antwort binnen ${fmtMs(WAKE_RESULT_TIMEOUT_MS)}${inSeries}`
              : `${wakeResultText(r)} · nach ${fmtMs(Date.now() - began)}${inSeries}`),
            () => "Ergebnis nicht lesbar",
          )
        : Promise.resolve(`angestoßen · ${T.wakeUnmeasured}`);
      void Promise.all([summary.promise, result]).then(([, text]) =>
        logDiag(PROBE, `${prefix(target)} ${channel}`, `${beside}${text}`),
      );
    },

    close(out) {
      const parked = out.parkedDeviceIds.length;
      const woken = out.wokenDeviceIds.length;
      let wake: string;
      if (!out.how) wake = "keiner (diese Sendung weckt nicht)";
      else if (!out.canWake) wake = "keiner (der Aufrufer hat keinen Weck-Griff)";
      else if (out.wakeAudience === 0) wake = "nicht nötig";
      else {
        wake = `an ${woken}`;
        const over = out.wakeAudience - woken;
        if (out.wakeCap !== null && over > 0) wake += `, ${over} über dem Deckel (${out.wakeCap} je Sendung)`;
      }
      const atDoor = fmtMs(Date.now() - started);
      // Erst NACH den Ziel-Zeilen gebaut: die Netz-Angabe verweist auf das, was
      // die Leitungen dort gemeldet haben.
      void Promise.all(lines).then(() => {
        const text = [
          `${total} ${total === 1 ? T.target : T.targets}`,
          `${delivered.size} ${T.accepted}`,
          `${total - delivered.size} ${T.notReached}`,
          `${parked} vorgemerkt`,
          `${T.wake} ${wake}`,
          deviceNetText(lineNets),
          `an der Tür ${atDoor}`,
        ].join(" · ");
        logDiag(PROBE, `#${no} ${label} fertig`, text);
        summary.resolve();
      });
    },
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Das Nachsenden aus einer Warteschlange (1825d)
 * ──────────────────────────────────────────────────────────────────────────── */

/** Woher ein Nachsenden kommt. */
let fanoutNo = 0;

/**
 * EIN LIVE-FANOUT hat Ausweise bekommen, ohne durch die Zustell-Tür zu gehen.
 *
 * Das gibt es an EINER Stelle (Klingeln eines Gruppen-Anrufs,
 * `DIRECT_FANOUT_KINDS`; das Gruppen-Ereignis geht seit 1758m durch die Tür),
 * und es steht hier, damit die Regel gilt: wer einen Ausweis bekommt, steht in
 * der Karte. Ohne diese Zeile wäre ein Weg, der sich Ausweise holt und sendet,
 * für Aras unsichtbar — genau der Fall aus 1825y. Kennungen stehen keine drin,
 * nur wie viele Ziele es waren.
 */
export function noteDirectFanout(kind: DeliveryKind, targets: ReadonlyArray<{ deviceId: string }>): void {
  if (!isProbeEnabled(PROBE)) return;
  const no = ++fanoutNo;
  logDiag(PROBE, `${T.fanout} #${no} · ${KIND_LABEL[kind]} (${kind})`,
    `${targets.length} ${T.targets} · ${T.fanoutNote}`);
}

export type ResendVia =
  /** Die Warteschlange beim (Wieder-)Verbinden. */
  | "queue"
  /** Der Delta-Nachlieferer auf „was kam seit X?" der Gegenseite. */
  | "delta";

/** Was die Nachsende-Tür (`delivery-resend.ts`) über EIN Nachsenden weiß. */
export interface ResendNoteRequest {
  kind: DeliveryKind;
  roomId: string;
  /** Die Kennung, auf die die Gegenseite quittiert — `null`, wenn keine kommt. */
  receipt: string | null;
  /** Kommt für dieses Nachsenden eine Quittung zurück? Rechnet die Nachsende-Tür aus der Zeile aus. */
  expectation: ReceiptExpectation | "none";
  /** Die Nummer dieses Versuchs (die Tür war 1) — `null`, wenn der Weg nicht zählt. */
  attempt: number | null;
  via: ResendVia;
}

/** Der Griff, den die Nachsende-Tür nach dem Senden ruft. */
export interface ResendNote {
  /**
   * `ticketUnused`: der Rückruf hat den Ausweis der Nachsende-Tür nie vorgelegt
   * (er sendete mit etwas anderem und wurde abgewiesen) — siehe
   * {@link sendRoomWasUsed} und 1825z.
   */
  done(ok: boolean, ticketUnused?: boolean): void;
}

let resendNo = 0;

/** Die Gegenseite eines Paar-Raums — für `device=`, nie mehr als das. */
function peerOfRoom(roomId: string): string | null {
  const me = loadIdentity()?.deviceId ?? null;
  const parts = roomId.split(":");
  if (parts.length !== 2) return null;
  return parts.find((p) => p !== me) ?? null;
}

/**
 * Ein Nachsenden beginnt. `null`, wenn die Sonde aus ist.
 *
 * Eine Zeile je Nachsenden, mit denselben Feldern wie die Tür: Sorte, Ziel
 * (`device=`), Versuchs-Nummer, angenommen oder nicht, Quittung erwartet, der
 * Weg (Notweg nur aus dem GEWÄHLTEN Kandidatenpaar) und die Netzart. Gehört der
 * Raum zu einer laufenden Welle, steht ihre Nummer dabei, und die Welle zählt
 * mit. Erwartet die Sorte eine Quittung, wird sie derselben Erwartung
 * zugeordnet wie an der Tür — kam die Tür-Zeile in dieser Sitzung, zählt die
 * Zeit bis zur Quittung ab dort, und die seit dem letzten Nachsenden steht daneben.
 */
export function openResendNote(req: ResendNoteRequest): ResendNote | null {
  if (!isProbeEnabled(PROBE)) return null;
  const no = ++resendNo;
  const t0 = Date.now();
  const label = `${KIND_LABEL[req.kind]} (${req.kind})`;
  const prefix = `${T.resend} #${no} · ${label}`;
  const wave = waveOfRoom(req.roomId);
  if (wave) wave.pending++;
  const line = deferred();

  let key: string | null = null;
  // Zu welcher Zustellung gehört dieses Nachsenden? Die Sitzung weiß es, solange
  // die Quittungs-Erwartung der Tür (oder eines früheren Nachsendens) noch
  // liegt — sie trägt deren Zeilen-Anfang (1825k). Nach einem Neustart oder bei
  // einer Sorte ohne Quittung steht nichts da.
  let gehoertZu: string | null = null;
  if (req.expectation === "yes" && req.receipt) {
    key = awaitKey(req.roomId, req.receipt);
    const known = awaiting.get(key);
    if (known) {
      gehoertZu = known.prefix;
      known.lastResend = { at: t0, attempt: req.attempt };
    } else {
      expectReceipt(key, {
        line: line.promise,
        prefix,
        t0,
        live: false,
        late: false,
        timer: null,
        lastResend: { at: t0, attempt: req.attempt },
      });
    }
  }

  const attemptText = req.via === "delta"
    ? T.viaDelta
    : `${T.resendAttempt} ${req.attempt ?? "?"} · ${T.viaQueue}`;
  const receiptText = req.expectation === "yes"
    ? T.receiptExpected
    : req.expectation === "sort-no"
      ? T.receiptSortNo
      : req.expectation === "peer-no"
        ? T.receiptPeerNo
        : T.receiptNone;

  return {
    done(ok, ticketUnused) {
      const tookMs = Date.now() - t0;
      if (key && ok) {
        const a = awaiting.get(key);
        if (a) armMissingReceipt(key, a);
      }
      void readDeliveryRoute(req.roomId).then((route) => {
        // Nur eine angenommene Sendung hat einen Weg (1825i).
        const net = ok ? lineNetOf(route) : null;
        const parts = [
          ok ? `${T.accepted} nach ${fmtMs(tookMs)}` : T.notReached,
          `device=${shortId(peerOfRoom(req.roomId))}`,
          attemptText,
        ];
        if (gehoertZu) parts.push(`${T.belongsTo} ${gehoertZu}`);
        // 4720c: a line that took nothing has not heard the peer either — „peer-no"
        // is then the default before its handshake, not „ältere Fassung" (#227).
        const peerUnknown = (noLine(route) || !ok) && (req.expectation === "peer-no" || req.expectation === "none");
        parts.push(peerUnknown ? T.receiptPeerUnknown : receiptText, ok ? routeText(route) : routeTextNotSent(route));
        // Die Netzart einmal, nicht zweimal: steht „Leitung über …" schon da und
        // schweigt der Browser, sagt der Satz über das Gerät nichts Neues (1825k).
        if (!(net && networkTypeLabel() === NETWORK_UNKNOWN)) parts.push(deviceNetText(new Set()));
        if (ticketUnused) parts.push(T.ticketUnused);
        if (wave) parts.push(`${T.wave} #${wave.no}`);
        logDiag(PROBE, prefix, parts.join(" · "));
        line.resolve();
        if (wave) countInWave(wave, req.roomId, ok, route, req.kind, net);
      });
    },
  };
}

/* ── Die Welle ───────────────────────────────────────────────────────────── */

/** Nach so viel Ruhe ohne Nachsenden gilt eine Welle als durch. */
const WAVE_QUIET_MS = 15_000;
/** Kam nach dem Anstoß gar nichts, schließt sie nach dieser Zeit. */
const WAVE_IDLE_MS = 30_000;
/**
 * Solange ein Raum, der erst verbinden musste, noch gar nichts nachgesendet
 * hat, wartet sie so lange auf ihn — ein Aufbau über den Notweg dauert. Ohne
 * das schlösse sie nach fünfzehn Sekunden Ruhe, und genau die langsamen Räume
 * stünden danach ohne Wellen-Nummer da.
 */
const WAVE_WAIT_LINE_MS = 60_000;
/** Spätestens nach dieser Zeit schließt sie, auch wenn noch nachgesendet wird. */
const WAVE_MAX_MS = 120_000;
/** 5245d: a close this much past the limit means the page slept through it. */
const WAVE_OVERSLEPT_MS = 10_000;

/**
 * 2076: Is the other device of a pair room on the signaling line? Answered by
 * `P2PManager.peerPresence`. `own-only` = the room holds only an own second
 * line (tab, zombie); `unknown` = nobody said.
 */
export type PeerPresence = "present" | "absent" | "own-only" | "unknown";

/**
 * 2076: For the rooms a wave could not reach, the end line says why as far as
 * the line knows it. Without it, „6 davon ohne Nachsenden" was the same line
 * whether the six other devices were not there at all or were there and the
 * connection failed — two causes with two different owners.
 */
const PRESENCE_TEXT: Record<PeerPresence, string> = {
  absent: "Gegenseite nicht auf der Leitung",
  present: "Gegenseite da, keine Verbindung",
  "own-only": "nur eine eigene Leitung im Raum",
  unknown: "unbekannt",
};
const PRESENCE_ORDER: PeerPresence[] = ["absent", "present", "own-only", "unknown"];

/** Wodurch eine Welle angestoßen wurde — in Worten, für die Zeile. */
export type WaveReason = "online" | "visible" | "unlocked" | "start" | "wake" | "other";

const WAVE_REASON_TEXT: Record<WaveReason, string> = {
  online: "Netz wieder da",
  visible: "App wieder vorn",
  unlocked: "Handy entsperrt",
  start: "App gestartet",
  wake: "geweckt",
  other: "Rückkehr",
};

interface Wave {
  no: number;
  t0: number;
  reasons: Set<string>;
  rooms: Set<string>;
  /** Räume, die beim Anstoß erst verbinden mussten. */
  needRooms: Set<string>;
  /** Räume, aus denen in dieser Welle schon etwas nachgesendet wurde. */
  seenRooms: Set<string>;
  /** 3630e: rooms whose waiting items the other side already had (the ask before resending). */
  settledRooms: Set<string>;
  linesUp: number;
  needLine: number;
  /** Nachsenden, deren Zeile noch nicht geschrieben ist. */
  pending: number;
  /** Alle Versuche, auch die, die die Leitung nicht nahm. */
  sent: number;
  /** Was die Leitung wirklich genommen hat — nur das hat einen Weg (1825i). */
  accepted: number;
  relay: number;
  direct: number;
  routeUnknown: number;
  byKind: Map<string, number>;
  lineNets: Set<string>;
  /** 2076: asked at the END, for the rooms that sent nothing — joins take time. */
  presenceOf: ((roomId: string) => PeerPresence) | null;
  timer: ReturnType<typeof setTimeout> | null;
  maxTimer: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

let waveNo = 0;
let openWave: Wave | null = null;

function waveOfRoom(roomId: string): Wave | null {
  return openWave && !openWave.closed && openWave.rooms.has(roomId) ? openWave : null;
}

function armWaveTimer(w: Wave, ms: number): void {
  if (w.timer) clearTimeout(w.timer);
  w.timer = setTimeout(() => closeWave(w), ms);
  unrefTimer(w.timer);
}

function countInWave(w: Wave, roomId: string, ok: boolean, route: DeliveryRoute, kind: DeliveryKind, net: string | null): void {
  w.pending = Math.max(0, w.pending - 1);
  w.seenRooms.add(roomId);
  w.sent++;
  // Der Weg zählt nur, wo Bytes gelaufen sind. Ein Versuch, den die Leitung
  // nicht nahm, ist nicht über den Notweg gegangen — auch wenn die Leitung
  // danach über ihn stand (gemessen vom Prüfer, 1825i: 7 „über den Notweg“
  // bei 3 angenommenen).
  if (ok) {
    w.accepted++;
    if (route.pair) {
      if (routeUsesRelay(route.pair)) w.relay++;
      else w.direct++;
    } else {
      w.routeUnknown++;
    }
    w.byKind.set(KIND_LABEL[kind], (w.byKind.get(KIND_LABEL[kind]) ?? 0) + 1);
  }
  if (net) w.lineNets.add(net);
  if (!w.closed) armWaveTimer(w, WAVE_QUIET_MS);
}

function closeWave(w: Wave): void {
  if (w.closed) return;
  // Stehen noch Zeilen aus, wird kurz nachgewartet — die Weg-Messung ist nach
  // höchstens drei Sekunden fertig. Die harte Grenze gilt trotzdem.
  const elapsed = Date.now() - w.t0;
  if (w.pending > 0 && elapsed < WAVE_MAX_MS) {
    armWaveTimer(w, ROUTE_TIMEOUT_MS + 500);
    return;
  }
  const waitingFor = [...w.needRooms].filter((r) => !w.seenRooms.has(r) && !w.settledRooms.has(r)).length;
  if (waitingFor > 0 && elapsed < WAVE_WAIT_LINE_MS) {
    armWaveTimer(w, Math.min(WAVE_QUIET_MS, WAVE_WAIT_LINE_MS - elapsed));
    return;
  }
  w.closed = true;
  if (w.timer) clearTimeout(w.timer);
  if (w.maxTimer) clearTimeout(w.maxTimer);
  if (openWave === w) openWave = null;
  const kinds = [...w.byKind.entries()].map(([k, n]) => `${k} ${n}`).join(", ");
  // Vorn steht, was hinausging — und nur das hat einen Weg. Die Versuche, die
  // die Leitung nicht nahm, stehen daneben, ohne Weg.
  const parts = [
    `${w.accepted} ${T.waveSent}`,
    `davon ${T.waveRelay} ${w.relay}`,
    `${T.waveDirect} ${w.direct}`,
    `${T.waveRouteUnknown} ${w.routeUnknown}`,
    `${w.sent - w.accepted} ${T.waveRejected}`,
  ];
  if (kinds) parts.push(`Sorten: ${kinds}`);
  // 3630e: a room the ask settled sent nothing because nothing was missing
  // there (#135: „2 davon ohne Nachsenden · Gegenseite da, keine Verbindung 2"
  // while both lines stood and both items were already receipted).
  const settled = [...w.rooms].filter((r) => !w.seenRooms.has(r) && w.settledRooms.has(r)).length;
  for (const r of w.settledRooms) w.seenRooms.add(r);
  const silent = [...w.rooms].filter((r) => !w.seenRooms.has(r)).length;
  // „Ohne Nachsenden" heißt: dort lag nur Wartendes OHNE Zeile, oder die
  // Leitung kam in der Frist nicht zustande — beides steht so nicht fest, also
  // wird nur gezählt, nicht gedeutet.
  parts.push(`${w.rooms.size} Räume mit Wartendem · ${silent} davon ohne Nachsenden`);
  if (settled > 0) parts.push(`${settled} dort schon quittiert`);
  if (silent > 0 && w.presenceOf) {
    parts.push(presenceText(w, w.presenceOf));
    const absent = absentPeersText(w, w.presenceOf);
    if (absent) parts.push(absent);
  }
  parts.push(deviceNetText(w.lineNets));
  // 5245d: closed later than its limit = the page slept through the timer;
  // the wave itself ended at the limit, the delay is the sleep.
  const took = Date.now() - w.t0;
  parts.push(took > WAVE_MAX_MS + WAVE_OVERSLEPT_MS
    ? `Dauer ${fmtMs(WAVE_MAX_MS)} (Grenze) · Schluss erst nach ${fmtMs(took)} geschrieben — die Seite schlief`
    : `Dauer ${fmtMs(took)}`);
  logDiag(PROBE, `${T.wave} #${w.no} ${T.waveEnd}`, parts.join(" · "));
}

/** 3630e: at most this many absent devices are named in the end line. */
const ABSENT_NAMED_MAX = 8;

/**
 * 3630e: WHICH devices were not on the line. AL-Arego's phone ended every wave
 * for two days with „7 Räume mit Wartendem · davon Gegenseite nicht auf der
 * Leitung 7" (#116/#118/#125, 22.10.) — a count alone does not tell a phone
 * that is off from a device that will never come back (a reinstall, a test
 * device). The short ids are the ones the resend lines already show
 * (`device=…`), so a reader can follow one device across the report.
 */
function absentPeersText(w: Wave, presenceOf: (roomId: string) => PeerPresence): string | null {
  const me = loadIdentity()?.deviceId;
  const peers: string[] = [];
  for (const r of w.rooms) {
    if (w.seenRooms.has(r)) continue;
    let p: PeerPresence;
    try { p = presenceOf(r); } catch { continue; }
    if (p !== "absent") continue;
    const parts = r.split(":");
    const peer = parts.length === 2 ? (parts[0] === me ? parts[1] : parts[0]) : r;
    peers.push(shortId(peer));
  }
  if (peers.length === 0) return null;
  const more = peers.length > ABSENT_NAMED_MAX ? ` +${peers.length - ABSENT_NAMED_MAX}` : "";
  return `nicht auf der Leitung: ${peers.slice(0, ABSENT_NAMED_MAX).join(", ")}${more}`;
}

/** 2076: the silent rooms, counted by what the line knows about their other side. */
function presenceText(w: Wave, presenceOf: (roomId: string) => PeerPresence): string {
  const counts = new Map<PeerPresence, number>();
  for (const r of w.rooms) {
    if (w.seenRooms.has(r)) continue;
    let p: PeerPresence;
    try { p = presenceOf(r); } catch { p = "unknown"; }
    if (!PRESENCE_TEXT[p]) p = "unknown";
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  const named = PRESENCE_ORDER.filter((p) => counts.has(p)).map((p) => `${PRESENCE_TEXT[p]} ${counts.get(p)}`);
  return `davon ${named.join(", ")}`;
}

/**
 * Ein Wiederverbinden stößt das Nachsenden in mehreren Räumen an — eine WELLE.
 * Gerufen aus `flushAllPending` (`use-p2p-handlers.ts`), bevor die Räume
 * nachsenden. `rooms` sind die Räume mit Wartendem; `lineUp`, ob die Leitung
 * dort schon steht.
 *
 * Läuft schon eine Welle, zählt ein neuer Anstoß zu ihr (Entsperren feuert
 * „sichtbar" und „entsperrt" fast zugleich — das ist eine Rückkehr, nicht zwei).
 * Jedes Nachsenden in einem ihrer Räume, egal auf welchem Weg, zählt mit; ist
 * es fünfzehn Sekunden still, steht ihre Schluss-Zeile da: wie viele Einträge
 * nachgesendet wurden und wie viele davon über den Notweg liefen.
 */
export function openResendWave(
  reason: WaveReason,
  rooms: ReadonlyArray<{ roomId: string; lineUp: boolean }>,
  presenceOf?: (roomId: string) => PeerPresence,
): void {
  if (!isProbeEnabled(PROBE)) return;
  // Lag beim Anstoß nichts, gibt es keine Welle und keine Zeile (1825k). Sonst
  // schriebe jeder App-Wechsel zwei leere Zeilen — auf Android kommt die App bei
  // jedem Wechsel „wieder vorn" —, schöbe echte Zustellungen aus dem Puffer von
  // 240 Einträgen und hielte eine leere Welle offen, die den Anlass der
  // nächsten, echten verschluckt. Eine Welle MIT Räumen und ohne Nachsenden
  // bleibt: die sagt etwas („davon ohne Nachsenden").
  if (rooms.length === 0) return;
  // 5245d: the hard limit is a timer, and a sleeping page (Android WebView in
  // the background) runs no timers. #297 woke ten times in seven hours and
  // every wake joined wave #4 („wieder angestoßen"), which ended only when
  // the app came back — „Dauer 6 h 56 min", read as a stalled delivery. A
  // wave past its limit is closed here, before the new nudge opens the next.
  if (openWave && !openWave.closed && Date.now() - openWave.t0 >= WAVE_MAX_MS) {
    openWave.pending = 0;
    closeWave(openWave);
  }
  let w = openWave && !openWave.closed ? openWave : null;
  const fresh = !w;
  if (!w) {
    w = {
      no: ++waveNo,
      t0: Date.now(),
      reasons: new Set(),
      rooms: new Set(),
      needRooms: new Set(),
      seenRooms: new Set(),
      settledRooms: new Set(),
      linesUp: 0,
      needLine: 0,
      pending: 0,
      sent: 0,
      accepted: 0,
      relay: 0,
      direct: 0,
      routeUnknown: 0,
      byKind: new Map(),
      lineNets: new Set(),
      presenceOf: null,
      timer: null,
      maxTimer: null,
      closed: false,
    };
    openWave = w;
    const wave = w;
    wave.maxTimer = setTimeout(() => { wave.pending = 0; closeWave(wave); }, WAVE_MAX_MS);
    unrefTimer(wave.maxTimer);
  }
  w.reasons.add(WAVE_REASON_TEXT[reason]);
  if (presenceOf) w.presenceOf = presenceOf;
  let addUp = 0;
  let addNeed = 0;
  for (const r of rooms) {
    if (w.rooms.has(r.roomId)) continue;
    w.rooms.add(r.roomId);
    if (r.lineUp) addUp++;
    else { addNeed++; w.needRooms.add(r.roomId); }
  }
  w.linesUp += addUp;
  w.needLine += addNeed;
  const detail = [
    [...w.reasons].join(", "),
    `${rooms.length} Räume mit Wartendem`,
    `${addUp} mit stehender Leitung`,
    `${addNeed} müssen verbinden`,
    deviceNetText(new Set()),
  ].join(" · ");
  logDiag(PROBE, `${T.wave} #${w.no} ${fresh ? T.waveStart : "wieder angestoßen"}`, detail);
  if (w.sent === 0 && w.pending === 0) armWaveTimer(w, WAVE_IDLE_MS);
}
