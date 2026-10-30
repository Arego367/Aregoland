/**
 * Empfangs-Bestätigung zwischen Personen (802 / Card 4.77).
 *
 * Überträgt das Muster des Geräte-Abgleichs (2.7.2/2.7.12) auf die 1:1-Kontakt-
 * Leitung: eine **Sende-Historie pro Pair-Room**, ein **Peer-Cursor** und das
 * Delta **„was kam seit X?"** beim (Wieder-)Verbinden. Alles rein lokal
 * (localStorage) + über die bestehende E2E-Signal-Leitung — der Server erfährt
 * NICHTS. Für den Nutzer unsichtbar (kein „zugestellt"/„gelesen").
 *
 * Kernidee (Outbox-first): Ein gesendetes Paket bleibt in seiner Warteschlange,
 * bis die Empfangs-Quittung der Gegenseite es räumt. Diese Historie hält nur
 * „gesendet, aber noch unbestätigt": {@link forgetContactSend} löscht den Eintrag,
 * sobald die Quittung kam — bestätigt = angekommen = nie wieder nachliefern.
 *
 * Diese Datei hält NUR die Buchhaltung (Historie, Cursor, Delta-Berechnung,
 * Drosseln, Rebuilder-Registry). Das eigentliche Nachliefern (Pakete aus den
 * Domänen-Stores rekonstruieren + senden) machen die registrierten Rebuilder in
 * use-p2p-handlers (Text/Datei) und task-invitations (Aufgaben/Listen).
 *
 * SEIT 1816 AUCH DIE ANDERE RICHTUNG: „was hast du schon?" (Card 0.69). Bis
 * dahin HOLTE der Rückkehrer („was kam seit X?") und der Absender schickte seine
 * Warteschlange blind hinterher. Jetzt fragt der Absender, bevor er nachsendet,
 * und die Gegenseite antwortet mit genau der Quittung, die das Nachsenden bei
 * ihr ausgelöst hätte. Hier steht davon nur die Buchhaltung (die offenen
 * Fragen, das Prüfen der Antwort, das Quittungs-Gedächtnis des Empfängers); WER
 * fragt und woraus geantwortet wird, steht in `delivery-ask.ts` und in der Spalte
 * `ask` der Zustell-Tür.
 *
 * KEIN ZWEITER MERKER BEIM ABSENDER. Ein „habe ich" räumt über denselben Weg wie
 * die Quittung (`msg_ack` → Text-/Datei-Warteschlange, `pkt_ack` →
 * Aufgaben-/Termin-Warteschlange, beide samt {@link forgetContactSend}). Eine
 * Menge „was die Gegenseite hat" neben der Sende-Historie hätte jeder Aufräum-
 * Stelle ein zweites Mal gebraucht — räumt eine Seite und die andere nicht,
 * sendet es endlos nach (1801t §4). Das Quittungs-Gedächtnis unten liegt auf der
 * ANDEREN Seite, beim Empfänger, und kann nur in eine Richtung irren: fehlt ein
 * Eintrag, heißt die Antwort „fehlt", und es wird nachgesendet wie vorher.
 */

import { readLocal, writeLocal, dropLocal, localKey, localKeyFamily, type LocalKey, localStorageKeys } from "@/app/lib/local-store";
import { longestDeadlineMs } from "@/app/lib/delivery-pipeline";
import { RESEND_SPACING_MAX_MS, RESEND_THROTTLE_MS, forgetFreshDoorSends, resendSpacingMs } from "@/app/lib/resend-spacing";
const HIST_PREFIX = 'aregoland_contact_hist_';
const PEER_SEQ_KEY = localKey("aregoland_contact_peer_seq", {
  stays: "transport",
  why: "Zeiger je Gegenseite für die Frage „was kam seit X?“.",
});

/** Kappe der Historie pro Pair-Room: ab MAX wird auf KEEP (die neuesten) gestutzt. */
const HIST_CAP_MAX = 500;
const HIST_CAP_KEEP = 400;

/** Höchstzahl Pakete in EINER Delta-Antwort (Rest holt die nächste Anfrage). */
export const DELIVERY_BATCH_MAX = 50;

/**
 * DER DECKEL STEHT NICHT MEHR HIER (1831).
 *
 * Er war eine Zahl für alle Sorten, neben der Zustell-Tabelle — und er hing
 * nicht an der Sorte, sondern an `clearedBy: "ack"`: die fünf Kreis-Sorten auf
 * `own-send-ok` fielen schon nach EINEM Versuch heraus, der Delta-Nachlieferer
 * gar nicht. Drei Verhalten, ein Name. Jetzt ist er ein Spalten-WERT
 * (`expiry.quietAfter`, `delivery-pipeline.ts`): jede Zeile sagt selbst, ob er
 * für sie gilt — und er wirft nichts mehr weg, er beendet nur das Versuchen
 * (**A20**, **P16**).
 */

const DELIVERY_STATE_THROTTLE_MS = 60_000;

/** Ein Sende-Historie-Eintrag: eine Entität, die raus ist, aber noch unbestätigt. */
export interface ContactHistEntry {
  /** Monotone lokale Sequenz (`max(prev+1, Date.now())`), treibt den Peer-Cursor. */
  seq: number;
  /** Paket-Art, z.B. `msg`, `file`, `task_invite`, `task_list_item_status`. */
  kind: string;
  /** Domänen-Schlüssel der Entität, z.B. `<msgId>` oder `<listId>:<taskId>`. */
  domKey: string;
  /**
   * 1831: wann der Eintrag gebucht wurde (ms). Ein eigenes Feld und nicht
   * `seq`: die Sequenz ist eine MONOTONE Zahl, die nur meistens wie eine Uhr
   * aussieht (`max(prev+1, Date.now())`) — eine Frist darauf zu gründen hieße,
   * eine Uhr aus einem Zähler zu machen.
   *
   * Wozu: Der Delta-Nachlieferer liest aus DIESER Liste, nicht aus den
   * Warteschlangen. Ohne das Feld schickte er weiter, was dort längst
   * abgelaufen ist — er war die eine ungedeckelte Bahn (1801t §6).
   */
  at?: number;
}

interface ContactHist {
  /** Zuletzt vergebene Sequenz (Höchststand) — bleibt erhalten, auch wenn `entries` leer ist. */
  seq: number;
  /** Niedrigste noch gehaltene Sequenz (rein informativ, wächst beim Kappen). */
  start: number;
  entries: ContactHistEntry[];
}

const histKeyOf = localKeyFamily(HIST_PREFIX, {
  stays: "transport",
  why: "Sende-Historie „raus, aber unbestätigt“ je Leitung.",
});

function histKey(roomId: string): LocalKey {
  return histKeyOf(roomId);
}

function loadHist(roomId: string): ContactHist {
  try {
    const raw = readLocal(histKey(roomId));
    if (!raw) return { seq: 0, start: 0, entries: [] };
    const parsed = JSON.parse(raw) as Partial<ContactHist>;
    return {
      seq: typeof parsed.seq === 'number' ? parsed.seq : 0,
      start: typeof parsed.start === 'number' ? parsed.start : 0,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return { seq: 0, start: 0, entries: [] };
  }
}

function saveHist(roomId: string, hist: ContactHist): void {
  writeLocal(histKey(roomId), JSON.stringify(hist));
}

/**
 * Trägt einen gesendeten Eintrag in die Historie ein (LWW: der neueste Stand pro
 * Entität überschreibt den alten). Gibt die vergebene Sequenz zurück — der Aufrufer
 * kann sie ignorieren; sie treibt nur den Peer-Cursor der Gegenseite.
 */
export function recordContactSend(roomId: string, kind: string, domKey: string): number {
  const hist = loadHist(roomId);
  const seq = Math.max(hist.seq + 1, Date.now());
  hist.seq = seq;
  // LWW pro Entität: alten Eintrag derselben Entität verwerfen, neuen anhängen.
  const kept = hist.entries.filter((e) => !(e.kind === kind && e.domKey === domKey));
  kept.push({ seq, kind, domKey, at: Date.now() });
  // Kappe: die neuesten HIST_CAP_KEEP behalten (die ältesten unbestätigten fallen raus).
  if (kept.length > HIST_CAP_MAX) {
    kept.sort((a, b) => a.seq - b.seq);
    kept.splice(0, kept.length - HIST_CAP_KEEP);
    hist.start = kept[0]?.seq ?? hist.start;
  }
  hist.entries = kept;
  saveHist(roomId, hist);
  return seq;
}

/**
 * Entfernt den Historie-Eintrag einer Entität (die Empfangs-Quittung kam — der
 * Eintrag wird nie wieder nachgeliefert). `hist.seq` bleibt bewusst erhalten,
 * damit der Cursor-Bootstrap der Gegenseite weiter den richtigen Höchststand kennt.
 */
export function forgetContactSend(roomId: string, kind: string, domKey: string): void {
  const hist = loadHist(roomId);
  const remaining = hist.entries.filter((e) => !(e.kind === kind && e.domKey === domKey));
  if (remaining.length === hist.entries.length) return;
  hist.entries = remaining;
  saveHist(roomId, hist);
}

/** Löscht die gesamte Sende-Historie eines Rooms (Chat gelöscht). */
export function clearContactHistory(roomId: string): void {
  dropLocal(histKey(roomId));
  // 2943 (H LOW): the peer cursor of the same room went nowhere — one leftover
  // number per removed contact, forever, and a stale "caught up to N" if the
  // pair room ever came back. Gone with the history; `null` = fresh bootstrap.
  const map = loadPeerSeqMap();
  if (roomId in map) {
    delete map[roomId];
    if (Object.keys(map).length === 0) dropLocal(PEER_SEQ_KEY);
    else writeLocal(PEER_SEQ_KEY, JSON.stringify(map));
  }
}

// ── Peer-Cursor: „bis wohin bin ich mit dem, was DIESER Peer mir schickt, aufgeschlossen" ──

function loadPeerSeqMap(): Record<string, number> {
  try {
    const raw = readLocal(PEER_SEQ_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Der zuletzt vom Peer gemeldete Stand (`null` = noch nie etwas gehört → frisch). */
export function loadContactPeerSeq(roomId: string): number | null {
  const v = loadPeerSeqMap()[roomId];
  return typeof v === 'number' ? v : null;
}

/** Setzt den Peer-Cursor — NUR monoton aufwärts (ein alter/kleinerer Wert wird ignoriert). */
export function saveContactPeerSeq(roomId: string, seq: number): void {
  const map = loadPeerSeqMap();
  const cur = map[roomId];
  if (typeof cur === 'number' && cur >= seq) return;
  map[roomId] = seq;
  writeLocal(PEER_SEQ_KEY, JSON.stringify(map));
}

// ── Delta „was kam seit X?" ──

export interface ContactDelta {
  /** Die (gedeckelten) Einträge mit Sequenz > since, aufsteigend. */
  entries: ContactHistEntry[];
  /**
   * Der Stand, den der Frager übernehmen darf, WENN alle `entries` wirklich raus
   * gingen. Bei `since: null` (Bootstrap) nur der Höchststand ohne Einträge; bei
   * Deckelung nur bis zum letzten gelieferten Eintrag. Die Handler-Seite meldet am
   * Ende NUR bis zum letzten ERFOLG — ein gescheitertes Nachsenden drückt den
   * gemeldeten Stand zurück.
   */
  maxSeq: number;
  /** Es gab mehr als DELIVERY_BATCH_MAX Einträge; der Rest kommt bei der nächsten Anfrage. */
  capped: boolean;
}

/**
 * Baut die Nachliefer-Kandidaten für eine `delivery_state_request { since }`.
 *
 * **Bewusst KEIN Voll-Stand zwischen Personen:** `since: null` (frisches Gerät/
 * Konto) bekommt NUR den Sequenz-Höchststand als Cursor-Bootstrap zurück, nie den
 * Verlauf — zwischen zwei Personen wird zugestellt, nicht gespiegelt.
 */
export function buildContactDelta(roomId: string, since: number | null): ContactDelta {
  const hist = loadHist(roomId);
  if (since === null) {
    return { entries: [], maxSeq: hist.seq, capped: false };
  }
  // 1831: Was älter ist als die längste Frist der Zustell-Tabelle, wird nicht
  // mehr nachgeliefert. Der Nachlieferer war die eine Bahn ohne jedes Ende: er
  // kennt den Versuchs-Zähler nicht und liest aus der Historie statt aus den
  // Warteschlangen, in denen die Frist steht. Die Zahl wird aus der Tabelle
  // GEHOLT, nicht danebengeschrieben — sonst liefen zwei Fristen auseinander
  // (**A20**). Einträge ohne Zeitstempel sind Bestand aus der Zeit davor; sie
  // bleiben, bis ihre Warteschlange sie beim nächsten Durchgang wegnimmt.
  const olderThan = Date.now() - longestDeadlineMs();
  const beyond = hist.entries
    .filter((e) => e.seq > since && !(typeof e.at === "number" && e.at < olderThan))
    .sort((a, b) => a.seq - b.seq);
  const capped = beyond.length > DELIVERY_BATCH_MAX;
  const entries = capped ? beyond.slice(0, DELIVERY_BATCH_MAX) : beyond;
  // Bei Deckelung nur bis zum letzten gelieferten Eintrag; sonst der volle Höchststand
  // (auch wenn zwischen `since` und `hist.seq` schon quittierte Einträge fehlen — die
  // sind bestätigt, also beim Peer sicher da).
  const maxSeq = capped && entries.length > 0 ? entries[entries.length - 1].seq : hist.seq;
  return { entries, maxSeq, capped };
}

// ── Rebuilder-Registry: pro Paket-Art die Funktion, die das Paket rekonstruiert + sendet ──

/** Ergebnis eines Nachliefer-Versuchs. */
export type RebuildResult =
  /** rekonstruiert und erfolgreich nachgesendet */
  | 'sent'
  /** Entität existiert nicht mehr (gelöscht) → gilt als abgedeckt, kein Nachliefern nötig */
  | 'gone'
  /** Senden gescheitert (Leitung zu, fail-closed) → die Delta-Runde bricht hier ab */
  | 'failed';

export type ContactRebuilder = (
  /**
   * Der Paar-Raum, an den nachgeliefert wird. Den hat nicht der Rebuilder
   * gewählt, sondern der Peer, der die Nachlieferung anfordert.
   *
   * SEIT 1825d OHNE SENDE-MARKE. Bis dahin stand sie hier im Vertrag, und jeder
   * Rebuilder sendete damit direkt — an der Diagnose vorbei. Jetzt holt sich ein
   * Rebuilder, der eine Sorte mit Zeile nachliefert, den markierten Raum in der
   * Nachsende-Tür (`resendFromQueue`, `delivery-resend.ts`), und die meldet es.
   * Einen anderen Weg zur Marke gibt es nicht; ein Rebuilder, der sie
   * vergisst, übersetzt nicht.
   */
  roomId: string,
  domKey: string,
  peerDeviceId: string,
  entry: ContactHistEntry,
) => Promise<RebuildResult>;

const rebuilders = new Map<string, ContactRebuilder>();

/** Registriert den Rebuilder für eine Paket-Art (z.B. `msg`, `task_invite`). Idempotent. */
export function registerContactRebuilder(kind: string, fn: ContactRebuilder): void {
  rebuilders.set(kind, fn);
}

/** Der Rebuilder für eine Paket-Art, oder `null` (dann gilt der Eintrag als abgedeckt). */
export function getContactRebuilder(kind: string): ContactRebuilder | null {
  return rebuilders.get(kind) ?? null;
}

// ── Drosseln ──

const lastRequestAt = new Map<string, number>();
const lastAnswerAt = new Map<string, number>();

/** 60 s/Room gedrosselt: nicht bei jedem Reconnect-Zucken eine Delta-Anfrage stellen. */
export function shouldRequestDeliveryState(roomId: string): boolean {
  const now = Date.now();
  const last = lastRequestAt.get(roomId) ?? 0;
  if (now - last < DELIVERY_STATE_THROTTLE_MS) return false;
  lastRequestAt.set(roomId, now);
  return true;
}

/** 60 s/Room gedrosselt: eine hereinschneiende Anfrage-Flut nicht mehrfach beantworten. */
export function shouldAnswerDeliveryState(roomId: string): boolean {
  const now = Date.now();
  const last = lastAnswerAt.get(roomId) ?? 0;
  if (now - last < DELIVERY_STATE_THROTTLE_MS) return false;
  lastAnswerAt.set(roomId, now);
  return true;
}

// ── Resend-Drossel: ein Paket, dessen Quittung noch unterwegs ist, nicht doppelt senden ──

const recentSends = new Map<string, number>();

/**
 * 3362: the marks set on a RESEND — one whose spacing had already let up
 * because the line took the entry unacknowledged before. A closing line
 * forgets only the others (see {@link forgetFreshSendsOfClosedLine}).
 */
const letUpSends = new Set<string>();

/** Schlüssel für die Resend-Drossel (ein Paket = Room + Art + Entität). */
export function packetKey(roomId: string, kind: string, domKey: string): string {
  return `${roomId}|${kind}|${domKey}`;
}

/**
 * Merkt: dieses Paket ging gerade raus (Quittung steht noch aus).
 *
 * 3362: `unackedBefore` is the queue's counter the spacing is read off — pass
 * it where the mark is set for a resend from the queue.
 */
export function markPacketSent(key: string, unackedBefore = 0): void {
  recentSends.set(key, Date.now());
  if (unackedBefore > 0) letUpSends.add(key);
  else letUpSends.delete(key);
}

/**
 * Nimmt die Marke zurück — für einen Sende-Weg, der sie VOR dem Senden setzt
 * und dessen Senden dann scheitert. Vor dem Senden gesetzt wird sie, damit zwei
 * Nachsende-Wege, die im selben Takt loslaufen, nicht beide senden: seit 1816
 * warten Flush und Delta-Antwort auf dieselbe Nachfrage und laufen zugleich an
 * (Befund der Korrektheits-Prüfung). Scheitert der Versuch, darf die Marke den
 * nächsten nicht 15 s lang aufhalten.
 */
export function unmarkPacketSent(key: string): void {
  recentSends.delete(key);
  letUpSends.delete(key);
}

/**
 * 2943dl: the data channel of this pair room closed. A send younger than the
 * plain throttle went into that channel and nothing can come back over it:
 * either it arrived, and the ask on the next line clears it (1816), or it was
 * lost with the line. Both throttles forget it, so the resend right after the
 * reconnect is not held back as „receipt still on its way". Measured on dev:
 * a group message sent the moment the receiver reloaded was asked for on the
 * new line, reported missing there, and then waited unsent until the next
 * reconnect, because the throttles still counted it as in flight.
 */
export function forgetFreshSendsOfClosedLine(roomId: string, now: number = Date.now()): void {
  const prefix = `${roomId}|`;
  for (const [k, t] of recentSends) {
    // 3362: a resend whose spacing had let up keeps it. On a line that drops
    // every few seconds, forgetting it too sent the same text again on every
    // reconnect (support #22: every 5-60 s for 7 min) and burnt the cap of
    // eight runs in minutes instead of the twenty its let-up gives the peer.
    if (letUpSends.has(k)) continue;
    if (k.startsWith(prefix) && now - t < RESEND_THROTTLE_MS) recentSends.delete(k);
  }
  forgetFreshDoorSends(roomId, now);
}

// 2042: the spacing between two resends of the same entry stands in
// `resend-spacing.ts` (2148b), read there by the resend door as well.
export { RESEND_SPACING_MAX_MS, resendSpacingMs };

/**
 * Ging dieses Paket gerade schon raus? (dann nicht erneut).
 *
 * 2042: „gerade" is {@link resendSpacingMs} of the entry's unacknowledged
 * runs — the flat 15 s for an entry nothing has refused yet, longer for one
 * the line keeps taking without a receipt.
 */
export function wasRecentlySent(key: string, unackedBefore = 0): boolean {
  const t = recentSends.get(key);
  if (t == null) return false;
  if (Date.now() - t >= resendSpacingMs(unackedBefore)) {
    recentSends.delete(key);
    letUpSends.delete(key);
    return false;
  }
  return true;
}

/** 4126: how long until {@link wasRecentlySent} lets this packet go again — 0 when it does now. */
export function packetDueInMs(key: string, unackedBefore = 0, now: number = Date.now()): number {
  const t = recentSends.get(key);
  return t == null ? 0 : Math.max(0, t + resendSpacingMs(unackedBefore) - now);
}

// ── Fragen statt neu senden (1816, Card 0.69): die Buchhaltung ──

/**
 * Unter welcher Kennung gefragt wird — und damit, welche Quittung die Antwort
 * ersetzt. Die Zuordnung Sorte → Kennung steht in der Spalte `ask` der
 * Zustell-Tür, nicht hier.
 *
 *  - `msg` — die msgId einer 1:1-Nachricht oder -Datei; räumt wie `msg_ack`.
 *  - `pkt` — die Quittungs-Kennung der Tür (`_ob`); räumt wie `pkt_ack`.
 *
 * Geantwortet wird bei BEIDEN allein aus dem Gedächtnis der Quittungen, die die
 * Gegenseite in diesem Raum schon ausgestellt hat — nie aus ihrem Verlauf.
 */
export type HaveKey = "msg" | "pkt";

/** Ein Eintrag der Frage: „das habe ich für dich — hast du es schon?". */
export interface HaveItem {
  k: HaveKey;
  id: string;
}

/**
 * Höchstzahl Einträge in EINER Frage. Was darüber hinaus wartet, wird nicht
 * gefragt und geht wie bisher raus — die Frage kappt, sie verschluckt nichts.
 * Dieselbe Obergrenze gilt beim Empfänger für das, was er überhaupt liest.
 */
export const ASK_MAX_ITEMS = 200;

/**
 * So lange wartet der Absender auf die Antwort. Danach gilt „keine Antwort ist
 * ein Nein" (**S10**): alles geht raus wie vor 1816. Derselbe Wert wie beim
 * Wiederaufnahme-Punkt einer großen Datei (`FILE_RESUME_TIMEOUT_MS`) — es kostet
 * einmal Hin und Zurück. Dieselbe Frist begrenzt auch das Räumen nach der
 * Antwort und das Einsammeln davor: keine der drei Stufen darf die
 * Nachsende-Wege des Raums länger aufhalten.
 */
export const ASK_TIMEOUT_MS = 5_000;

/**
 * Nach so langer Zeit wird nach derselben Kennung wieder gefragt. Vorher nicht:
 * was gerade als „fehlt" beantwortet wurde, ist unmittelbar danach nachgesendet
 * worden, und eine zweite Frage käme vor der Quittung an. Derselbe Takt wie die
 * Delta-Anfrage.
 */
export const ASK_REPEAT_MS = 60_000;

/**
 * Höchstens eine Antwort je Raum in diesem Abstand. Die Antwort ist billig (ein
 * Blick ins Gedächtnis), aber eine Gegenseite, die Fragen in Serie schickt,
 * bekommt dafür keine Serie Antworten. Ein ehrlicher Absender stellt je
 * Rückkehr EINE Frage für alle Nachsende-Wege; wird eine zweite verschluckt,
 * läuft seine Uhr ab und er sendet nach wie vorher — der sichere Ausgang.
 */
const ASK_ANSWER_THROTTLE_MS = 2_000;

/** Längste Kennung, die eine Frage tragen darf (Schutz gegen aufgeblähte Pakete). */
const ASK_MAX_ID_LENGTH = 128;

const ISSUED_ACK_PREFIX = "aregoland_contact_acked_";

/**
 * So viele ausgestellte Quittungen merkt sich der Empfänger je Raum (die
 * neuesten). Gefragt wird nach Einträgen, deren Quittung verlorenging — das
 * passiert, wenn die Leitung reißt; danach kommt über denselben Raum nichts mehr
 * nach, bis der Absender wieder verbindet und fragt. Wenige Einträge genügen
 * also, und fällt einer heraus, heißt die Antwort „fehlt" und es wird
 * nachgesendet wie vorher. Kosten: Kennungen ohne Inhalt.
 */
const ISSUED_ACK_KEEP = 200;

/**
 * Die feste Frist des Gedächtnisses (**R6**): nach 30 Tagen fällt ein Eintrag
 * heraus — für jeden gleich, unabhängig davon, was der Mensch getan hat.
 *
 * BEWUSST KEIN AUFRÄUMEN BEIM CHAT-LÖSCHEN ODER KONTAKT-ENTFERNEN. Jede
 * Aufräum-Stelle, die an einer Handlung des Menschen hängt, machte die Antwort
 * zum Orakel über diese Handlung: fragt der Kontakt danach wieder, hieße es
 * „fehlt", wo es vorher „liegt hier" hieß — er erführe, dass gelöscht wurde
 * (**P9**, Befund der Sicherheits-Prüfung in 1816). Eine Frist, die für alle
 * gleich abläuft, verrät nichts.
 */
const ISSUED_ACK_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Höchstens so oft wird über ALLE Räume nach Abgelaufenem gesehen. */
const ISSUED_ACK_SWEEP_MS = 60 * 60 * 1000;
let lastIssuedSweep = 0;

const issuedKeyOf = localKeyFamily(ISSUED_ACK_PREFIX, {
  stays: "transport",
  why: "Gedächtnis des Empfängers, was er schon quittiert hat.",
});

function issuedKey(roomId: string): LocalKey {
  return issuedKeyOf(roomId);
}

/** Die noch gültigen Einträge eines Raums: `[Kennung, ausgestellt-um]`. */
function loadIssued(roomId: string): Array<[string, number]> {
  try {
    const raw = readLocal(issuedKey(roomId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (x): x is [string, number] =>
        Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number" && now - x[1] < ISSUED_ACK_KEEP_MS,
    );
  } catch {
    return [];
  }
}

function saveIssued(roomId: string, entries: Array<[string, number]>): void {
  if (entries.length === 0) {
    dropLocal(issuedKey(roomId));
    return;
  }
  writeLocal(issuedKey(roomId), JSON.stringify(entries));
}

/** Räumt die Frist über alle Räume — höchstens einmal je {@link ISSUED_ACK_SWEEP_MS}. */
function sweepIssued(now: number): void {
  if (now - lastIssuedSweep < ISSUED_ACK_SWEEP_MS) return;
  lastIssuedSweep = now;
  try {
    for (const key of localStorageKeys()) {
      if (!key.startsWith(ISSUED_ACK_PREFIX)) continue;
      const roomId = key.slice(ISSUED_ACK_PREFIX.length);
      const raw = readLocal(key);
      const all = raw ? (JSON.parse(raw) as unknown) : [];
      const kept = loadIssued(roomId);
      if (!Array.isArray(all) || kept.length !== all.length) saveIssued(roomId, kept);
    }
  } catch {
    /* die Frist greift beim nächsten Lesen ohnehin */
  }
}

/**
 * Der Empfänger hat für diese Kennungen gerade eine Quittung ausgestellt —
 * `msg_ack` (Text, Datei) oder `pkt_ack` (Tür-Kennung). Geschrieben dort, wo die
 * Quittung entsteht, und erst NACHDEM der Empfangs-Handler das Paket verarbeitet
 * hat: stürbe die App dazwischen, stünde im Gedächtnis ein „liegt hier" für
 * etwas, das nie abgelegt wurde, und die Frage machte den Verlust endgültig.
 *
 * Aufgeschrieben wird unabhängig davon, WOHIN der Handler das Paket gelegt hat
 * (in den Verlauf, in die Zustimmungs-Warteschlange, an den Verwalter): das ist
 * genau die Aussage der Quittung selbst, und alles Feinere wäre ein Orakel über
 * den Empfänger (**P9**) — etwa, ob er ein Kind-Konto ist.
 *
 * **Seit 1844 aber nur, wenn es überhaupt eine Quittung gibt.** Hat der Handler
 * das Paket nicht abgelegt und kann ein späterer Anlauf anders ausgehen, geht
 * keine Quittung hinaus, und dann steht hier auch keine: das Gedächtnis ist die
 * Zweitschrift der ausgestellten Quittung, nie mehr als sie. Die Frage stellt
 * `receipt-verdict.ts`, die Antwort führt `P2PManager.ackWhenFiled` aus.
 */
export function recordIssuedAcks(roomId: string, ids: readonly string[]): void {
  if (!roomId.includes(":")) return;
  const fresh = ids.filter((id) => typeof id === "string" && id.length > 0 && id.length <= ASK_MAX_ID_LENGTH);
  if (fresh.length === 0) return;
  const now = Date.now();
  const set = new Set(fresh);
  const kept = loadIssued(roomId).filter(([id]) => !set.has(id));
  for (const id of fresh) kept.push([id, now]);
  saveIssued(roomId, kept.slice(-ISSUED_ACK_KEEP));
  sweepIssued(now);
}

/** Hat dieses Gerät in diesem Raum für die Kennung schon eine Quittung ausgestellt? */
export function hasIssuedAck(roomId: string, id: string): boolean { // test seam (2943l)
  return loadIssued(roomId).some(([x]) => x === id);
}

/**
 * Liest die Frage der Gegenseite — nur, was die Form erfüllt, höchstens
 * {@link ASK_MAX_ITEMS}. Eine fremde Form ist keine Frage.
 */
export function parseHaveItems(raw: unknown): HaveItem[] {
  if (!Array.isArray(raw)) return [];
  const out: HaveItem[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (out.length >= ASK_MAX_ITEMS) break;
    const k = (x as { k?: unknown })?.k;
    const id = (x as { id?: unknown })?.id;
    if (k !== "msg" && k !== "pkt") continue;
    if (typeof id !== "string" || id.length === 0 || id.length > ASK_MAX_ID_LENGTH) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ k, id });
  }
  return out;
}

/**
 * Die Antwort des Empfängers: welche der gefragten Kennungen hat dieses Gerät in
 * DIESEM Raum schon quittiert?
 *
 * ALLEIN AUS DEM QUITTUNGS-GEDÄCHTNIS, NIE AUS DEM VERLAUF — und das ist der
 * Kern der Zusage „die Antwort sagt nur Zustellung" (**P9**). Die erste Fassung
 * beantwortete Text und Datei aus dem Verlauf; die Sicherheits-Prüfung hat
 * gezeigt, was das verrät: ein Kontakt konnte jederzeit fragen, ob eine seiner
 * Nachrichten noch dasteht (gelöscht? Chat geleert?), und ein Fremder erkannte
 * ein Kind-Konto daran, dass seine Nachricht dort in die Verwalter-Inbox statt in
 * den Verlauf geht — quittiert wird in beiden Fällen. Das Gedächtnis sagt genau,
 * was die Quittung gesagt hat, nicht mehr.
 *
 * Zurück kommt eine TEILMENGE der Frage: gefragt werden kann nur nach Kennungen
 * aus dem Raum des Fragenden, und das sind Kennungen dessen, was ER geschickt hat.
 */
export function answerHaveItems(roomId: string, items: readonly HaveItem[]): string[] {
  const issued = new Set(loadIssued(roomId).map(([id]) => id));
  return items.slice(0, ASK_MAX_ITEMS).filter((item) => issued.has(item.id)).map((item) => item.id);
}

const lastHaveAnswerAt = new Map<string, number>();

/** Darf dieser Raum jetzt eine Antwort bekommen ({@link ASK_ANSWER_THROTTLE_MS})? */
export function shouldAnswerHaveRequest(roomId: string): boolean {
  const now = Date.now();
  const last = lastHaveAnswerAt.get(roomId) ?? 0;
  if (now - last < ASK_ANSWER_THROTTLE_MS) return false;
  lastHaveAnswerAt.set(roomId, now);
  return true;
}

/** Wie eine Frage ausgegangen ist — für die Sonde und für den Prüflauf. */
export type AskOutcome =
  | { answered: true; asked: number; have: number; ms: number }
  | { answered: false; asked: number; why: "timeout" | "not-sent"; ms: number };

interface OpenAsk {
  pid: string;
  items: Map<string, HaveKey>;
  t0: number;
  done: Promise<AskOutcome>;
  finish: (o: AskOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Je Raum höchstens EINE offene Frage — die übrigen Nachsende-Wege warten auf sie. */
const openAsks = new Map<string, OpenAsk>();
const askedAt = new Map<string, number>();

function askedKey(roomId: string, id: string): string {
  return `${roomId}|${id}`;
}

/** Die offene Frage in diesem Raum, oder `null`. */
export function openHaveAsk(roomId: string): Promise<AskOutcome> | null {
  return openAsks.get(roomId)?.done ?? null;
}

/** Wurde nach dieser Kennung in diesem Raum gerade erst gefragt ({@link ASK_REPEAT_MS})? */
export function wasAskedRecently(roomId: string, id: string): boolean {
  const t = askedAt.get(askedKey(roomId, id));
  if (t == null) return false;
  if (Date.now() - t >= ASK_REPEAT_MS) {
    askedAt.delete(askedKey(roomId, id));
    return false;
  }
  return true;
}

/**
 * Legt die Frage an: vergibt die Kennung, merkt die Einträge und stellt die Uhr.
 * `done` löst sich spätestens nach {@link ASK_TIMEOUT_MS} — ohne Antwort mit
 * `answered: false`, und dann räumt niemand etwas.
 */
export function beginHaveAsk(roomId: string, items: readonly HaveItem[]): { pid: string; done: Promise<AskOutcome> } {
  const prior = openAsks.get(roomId);
  if (prior) return { pid: prior.pid, done: prior.done };
  const pid = `ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const map = new Map<string, HaveKey>();
  for (const item of items.slice(0, ASK_MAX_ITEMS)) map.set(item.id, item.k);
  let finish!: (o: AskOutcome) => void;
  const done = new Promise<AskOutcome>((resolve) => { finish = resolve; });
  const now = Date.now();
  // Abgelaufene Merker räumen, bevor neue dazukommen: ein Eintrag fällt sonst nur
  // dann heraus, wenn nach GENAU dieser Kennung noch einmal gefragt wird — und
  // nach einer quittierten Kennung fragt niemand mehr. Ohne das wüchse die Menge
  // über eine lange Sitzung mit jeder gefragten Kennung.
  if (askedAt.size > ASK_MAX_ITEMS * 4) {
    for (const [key, t] of askedAt) if (now - t >= ASK_REPEAT_MS) askedAt.delete(key);
  }
  for (const id of map.keys()) askedAt.set(askedKey(roomId, id), now);
  const timer = setTimeout(
    () => settleHaveAsk(roomId, pid, { answered: false, asked: map.size, why: "timeout", ms: Date.now() - now }),
    ASK_TIMEOUT_MS,
  );
  // Die Uhr hält einen Node-Prozess (Prüflauf) nicht am Leben.
  (timer as { unref?: () => void }).unref?.();
  openAsks.set(roomId, { pid, items: map, t0: now, done, finish, timer });
  return { pid, done };
}

/**
 * Schließt die Frage ab (Antwort, Uhr abgelaufen oder nicht hinausgegangen).
 *
 * Ging sie gar nicht hinaus, werden ihre Einträge wieder frei: sonst hielte das
 * „gerade erst gefragt" eine Frage auf, die nie gestellt wurde.
 */
export function settleHaveAsk(roomId: string, pid: string, outcome: AskOutcome): void {
  const open = openAsks.get(roomId);
  if (!open || open.pid !== pid) return;
  clearTimeout(open.timer);
  openAsks.delete(roomId);
  if (!outcome.answered && outcome.why === "not-sent") {
    for (const id of open.items.keys()) askedAt.delete(askedKey(roomId, id));
  }
  open.finish(outcome);
}

/** Die Einträge, die eine Antwort räumen darf — getrennt nach dem Weg, über den sie räumen. */
export interface HaveReceipts {
  /** msgIds (Text und Datei) — räumen wie `msg_ack`. */
  messageIds: string[];
  /** Tür-Kennungen — räumen wie `pkt_ack`. */
  packetIds: string[];
}

/**
 * Prüft eine Antwort und räumt über die übergebenen Quittungs-Wege, dann ist
 * die Frage abgeschlossen. Gibt zurück, ob die Antwort zu einer offenen Frage
 * gehörte.
 *
 * GEZÄHLT WIRD NUR, WONACH GEFRAGT WURDE. Eine Kennung, die nicht in der
 * offenen Frage dieses Raums stand, wird verworfen — eine Antwort kann nur
 * bestätigen, nie etwas behaupten, das niemand wissen wollte (**S17**). Eine
 * Antwort zu einer fremden oder abgelaufenen Frage räumt gar nichts; dann ist
 * schon nachgesendet worden, und das ist der sichere Ausgang.
 *
 * `sinks` sind die Räum-Wege der Quittungen selbst; der Empfangs-Zweig der
 * Leitung reicht sie herein. Sie werden abgewartet, bevor die Frage als erledigt
 * gilt — sonst liefe das Nachsenden los, während der Eintrag gerade erst
 * geräumt wird, und schickte ihn doch. Abgewartet wird aber höchstens
 * {@link ASK_TIMEOUT_MS}: ein hängendes Räumen (IndexedDB) hielte sonst jeden
 * Nachsende-Weg dieses Raums bis zum Neustart an. Läuft die Frist ab, wird
 * nachgesendet — das doppelt schlimmstenfalls, und die Gegenseite räumt das
 * Doppel beim Ablegen weg.
 */
export async function applyHaveAnswer(
  roomId: string,
  pid: unknown,
  have: unknown,
  sinks: {
    messages: (ids: string[]) => void | Promise<void>;
    packets: (ids: string[]) => void | Promise<void>;
  },
): Promise<boolean> {
  const open = openAsks.get(roomId);
  if (!open || typeof pid !== "string" || open.pid !== pid) return false;
  const receipts: HaveReceipts = { messageIds: [], packetIds: [] };
  if (Array.isArray(have)) {
    const seen = new Set<string>();
    for (const id of have) {
      if (typeof id !== "string" || seen.has(id)) continue;
      const k = open.items.get(id);
      if (!k) continue;
      seen.add(id);
      if (k === "pkt") receipts.packetIds.push(id);
      else receipts.messageIds.push(id);
    }
  }
  // Die Antwort ist da — die Uhr der Frage darf jetzt nicht mehr dazwischenfahren.
  // Liefe sie während des Räumens ab, begänne das Nachsenden, bevor der Eintrag
  // weg ist, und schickte ihn doch. An ihre Stelle tritt die Frist fürs Räumen.
  clearTimeout(open.timer);
  const raeumen = (async () => {
    // Beide Wege laufen, auch wenn der erste wirft — der zweite hat mit ihm nichts zu tun.
    if (receipts.messageIds.length) await Promise.resolve(sinks.messages(receipts.messageIds)).catch(() => undefined);
    if (receipts.packetIds.length) await Promise.resolve(sinks.packets(receipts.packetIds)).catch(() => undefined);
  })();
  let frist: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    raeumen,
    new Promise<void>((resolve) => {
      frist = setTimeout(resolve, ASK_TIMEOUT_MS);
      (frist as { unref?: () => void }).unref?.();
    }),
  ]);
  if (frist) clearTimeout(frist);
  settleHaveAsk(roomId, pid, {
    answered: true,
    asked: open.items.size,
    have: receipts.messageIds.length + receipts.packetIds.length,
    ms: Date.now() - open.t0,
  });
  return true;
}
