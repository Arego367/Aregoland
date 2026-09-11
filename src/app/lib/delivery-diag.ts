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
 * gar nicht erst gelesen. Kennungen stehen nur als `device=` im Text, und genau
 * dieses Feld nimmt die Redigierung für den Support-Ausgang heraus.
 *
 * DIE TÜR WARTET AUF NICHTS VON HIER. Alles, was Zeit kostet (Weg-Messung,
 * Antwort auf den Weckruf, Quittung), läuft neben der Zustellung her und
 * schreibt, wenn es da ist. Eine eingeschaltete Sonde ändert also weder die
 * Reihenfolge noch die Dauer einer Zustellung.
 */

import { isProbeEnabled, logDiag, shortId } from "@/app/lib/diagnostics";
import { connectionTypeLabel, networkTypeLabel } from "@/app/lib/network-type";
// Nur Typen — die Tür importiert dieses Modul, ein Wert-Import zurück wäre ein Kreis.
import type { AskOutcome } from "@/app/lib/contact-delivery";
import type {
  AckId,
  DeliveryKind,
  DeliveryRule,
  DeliveryTarget,
  WakeInstruction,
} from "@/app/lib/delivery-pipeline";

const PROBE = "delivery" as const;

/**
 * Die festen Wendungen, an denen ein Leser — und der Prüflauf — eine Aussage
 * erkennt. An EINER Stelle, damit `tests/delivery-diag.smoke.mjs` nach der
 * Wendung fragt statt nach einem abgeschriebenen Wortlaut: wer eine davon
 * umformuliert, macht damit nichts rot, solange sie verschieden bleiben.
 * Alles andere in den Zeilen ist erklärende Prosa und darf sich frei ändern.
 */
export const PROBE_TEXT = {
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
  receiptExpected: "Quittung erwartet",
  receiptSortNo: "diese Sorte quittiert nicht",
  receiptPeerNo: "diese Gegenseite quittiert Dateien nicht (ältere Fassung)",
  redelivered: "aus der Warteschlange nachgeliefert",
  late: "(spät)",
  wake: "Weckruf:",
  wakeUnmeasured: "das Ergebnis wird hier nicht gemessen",
  deviceNet: "Netz dieses Geräts:",
  lineNet: "Leitung über",
  // Fragen statt neu senden (1816, Card 0.69).
  ask: "Nachfrage vor dem Nachsenden",
  askAsked: "gefragt",
  askHave: "dort schon quittiert",
  askMissing: "fehlt dort",
  askNoAnswer: "keine Antwort",
  receiptFromAsk: "aus der Nachfrage: dort schon quittiert",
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
  "group-message": "Kreis-Nachricht",
  "group-file": "Kreis-Datei",
  "group-timeline": "Kreis-Lebenslauf",
  "group-area": "Kreis-Bereich",
  "group-moment": "Kreis-Moment",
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
export function selectedPairFromStats(report: StatsLike): RoutePair | null {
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
export function routeUsesRelay(pair: RoutePair): boolean {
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

/** Den Weg zu einem Paar-Raum nachsehen. Wirft nie. */
export async function readDeliveryRoute(roomId: string): Promise<DeliveryRoute> {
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
export function routeText(route: DeliveryRoute): string {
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
  // Chrome meldet hier oft `unknown` — das ist keine Auskunft und bleibt weg.
  if (p.local.networkType && p.local.networkType !== "unknown") {
    parts.push(`${T.lineNet} ${connectionTypeLabel(p.local.networkType)}`);
  }
  return parts.join(" · ");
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
export function wakeResultText(result: string): string {
  if (/^\d{3}$/.test(result)) {
    const code = Number(result);
    if (code >= 200 && code < 300) return `vom Server angenommen (${result})`;
    if (code === 429) return `vom Server abgewiesen: zu viele Weckrufe (${result})`;
    return `vom Server abgewiesen (${result})`;
  }
  switch (result) {
    case "gedrosselt":
      return "nicht gesendet: gedrosselt, kurz davor ging schon ein Weckruf an dieses Gerät";
    case "Haus-Kontingent":
      return "nicht gesendet: das Weck-Kontingent für Häuser ist aufgebraucht";
    case "Netzfehler":
      return "nicht gesendet: Netzfehler";
    default:
      return `Ergebnis: ${result}`;
  }
}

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
  if (awaiting.size === 0) return;
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const key = awaitKey(roomId, id);
    const a = awaiting.get(key);
    if (!a) continue;
    dropAwaiting(key);
    const ms = Date.now() - a.t0;
    const how = via === "ask" ? `${T.receiptFromAsk} · ` : a.live ? "" : `${T.redelivered} · `;
    const late = a.late ? ` ${T.late}` : "";
    void a.line.then(() => logDiag(PROBE, `${a.prefix} Quittung`, `${how}nach ${fmtMs(ms)}${late}`));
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
        `${fmtMs(RECEIPT_MISSING_MS)} nach dem Senden noch keine Quittung — die Leitung hat angenommen, das Gerät hat nichts bestätigt`,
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
  /** Nein — diese Gegenseite quittiert die Sorte nicht (Datei an eine ältere Fassung). */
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
  /** Nach dem Senden (und nach einem Vormerken wegen Fehlschlags). */
  sent(target: DeliveryTarget, ok: boolean, parked: boolean): void;
  /** Direkt vor einem Weck-Aufruf — die Marke für {@link woke}. */
  wakeMark(): number;
  /** Direkt nach einem Weck-Aufruf, im selben synchronen Zug. */
  woke(target: DeliveryTarget, how: WakeInstruction, mark: number): void;
  /** Am Ende der Zustellung. */
  close(out: DeliveryProbeClose): void;
}

let deliveryNo = 0;

/** Kurze Zeit-Angabe in deutscher Schreibweise. */
export function fmtMs(ms: number): string {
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
        });
      }
    },

    sent(target, ok, parked) {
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
        logDiag(
          PROBE,
          prefix(target),
          [head, who, T.attempt, parkText(ok, parked), receiptText(exp), routeText(route)].join(" · "),
        );
      });
      if (note) void done.then(note.line.resolve);
      lines.push(done);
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
      const result: Promise<string> = ticket
        ? withTimeout(ticket, WAKE_RESULT_TIMEOUT_MS).then(
            (r) => (r === "timeout"
              ? `keine Antwort binnen ${fmtMs(WAKE_RESULT_TIMEOUT_MS)}`
              : `${wakeResultText(r)} · nach ${fmtMs(Date.now() - began)}`),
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
      const text = [
        `${total} ${total === 1 ? T.target : T.targets}`,
        `${delivered.size} ${T.accepted}`,
        `${total - delivered.size} ${T.notReached}`,
        `${parked} vorgemerkt`,
        `${T.wake} ${wake}`,
        `${T.deviceNet} ${networkTypeLabel()}`,
        `an der Tür ${fmtMs(Date.now() - started)}`,
      ].join(" · ");
      void Promise.all(lines).then(() => {
        logDiag(PROBE, `#${no} ${label} fertig`, text);
        summary.resolve();
      });
    },
  };
}
