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
 */

import type { SendRoom } from "@/app/lib/send-room";
import { writeLocal } from "@/app/lib/local-store";
const HIST_PREFIX = 'aregoland_contact_hist_';
const PEER_SEQ_KEY = 'aregoland_contact_peer_seq';

/** Kappe der Historie pro Pair-Room: ab MAX wird auf KEEP (die neuesten) gestutzt. */
const HIST_CAP_MAX = 500;
const HIST_CAP_KEEP = 400;

/** Höchstzahl Pakete in EINER Delta-Antwort (Rest holt die nächste Anfrage). */
export const DELIVERY_BATCH_MAX = 50;

/**
 * Deckel gegen Endlos-Resends: eine Gegenseite, die trotz mehrfacher ERFOLGREICHER
 * Zustellung nie quittiert (still blockiert / verwirft vor der Quittung), würde die
 * Warteschlange sonst ewig füllen. Nach so vielen erfolgreichen Sende-Durchläufen
 * ohne Quittung gilt der Eintrag als bedient und fliegt aus Queue + Historie.
 * Offline-Fehlversuche zählen NICHT (reines Warten bleibt unbegrenzt, eiserne Regel).
 */
export const MAX_UNACKED_SEND_ATTEMPTS = 8;

const DELIVERY_STATE_THROTTLE_MS = 60_000;
const RESEND_THROTTLE_MS = 15_000;

/** Ein Sende-Historie-Eintrag: eine Entität, die raus ist, aber noch unbestätigt. */
export interface ContactHistEntry {
  /** Monotone lokale Sequenz (`max(prev+1, Date.now())`), treibt den Peer-Cursor. */
  seq: number;
  /** Paket-Art, z.B. `msg`, `file`, `task_invite`, `task_list_item_status`. */
  kind: string;
  /** Domänen-Schlüssel der Entität, z.B. `<msgId>` oder `<listId>:<taskId>`. */
  domKey: string;
}

interface ContactHist {
  /** Zuletzt vergebene Sequenz (Höchststand) — bleibt erhalten, auch wenn `entries` leer ist. */
  seq: number;
  /** Niedrigste noch gehaltene Sequenz (rein informativ, wächst beim Kappen). */
  start: number;
  entries: ContactHistEntry[];
}

function histKey(roomId: string): string {
  return HIST_PREFIX + roomId;
}

function loadHist(roomId: string): ContactHist {
  try {
    const raw = localStorage.getItem(histKey(roomId));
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
  kept.push({ seq, kind, domKey });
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
  try {
    localStorage.removeItem(histKey(roomId));
  } catch {
    /* egal */
  }
}

/** Aktueller Höchststand der Historie eines Rooms (für Debug/Delta-Bootstrap). */
export function contactHistMaxSeq(roomId: string): number {
  return loadHist(roomId).seq;
}

// ── Peer-Cursor: „bis wohin bin ich mit dem, was DIESER Peer mir schickt, aufgeschlossen" ──

function loadPeerSeqMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(PEER_SEQ_KEY);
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
  const beyond = hist.entries.filter((e) => e.seq > since).sort((a, b) => a.seq - b.seq);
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
   * Der Paar-Raum, an den nachgeliefert wird — mit der SENDE-MARKE (1661,
   * Schritt E). Ein Rebuilder ist per Definition die Wiederholung einer
   * Zustellung, die schon durch die Tür ging: den Raum hat nicht er gewählt,
   * sondern der Peer, der die Nachlieferung anfordert. Die Marke steht darum im
   * VERTRAG und nicht in jedem einzelnen Rebuilder — sonst müsste jeder von
   * ihnen sie sich selbst geben, und genau das ist die Liste statt der Tür.
   */
  roomId: SendRoom,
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

/** Schlüssel für die Resend-Drossel (ein Paket = Room + Art + Entität). */
export function packetKey(roomId: string, kind: string, domKey: string): string {
  return `${roomId}|${kind}|${domKey}`;
}

/** Merkt: dieses Paket ging gerade raus (Quittung steht noch aus). */
export function markPacketSent(key: string): void {
  recentSends.set(key, Date.now());
}

/** Ging dieses Paket in den letzten RESEND_THROTTLE_MS schon raus? (dann nicht erneut). */
export function wasRecentlySent(key: string): boolean {
  const t = recentSends.get(key);
  if (t == null) return false;
  if (Date.now() - t >= RESEND_THROTTLE_MS) {
    recentSends.delete(key);
    return false;
  }
  return true;
}
