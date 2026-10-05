import { writeLocal, localKey } from "@/app/lib/local-store";

// ── Gossip Protocol für Space-Nachrichten und Settings-Sync ──

export const MAX_HOP_COUNT = 3;
export const BACKFILL_MAX = 50;
export const BACKFILL_DELAY_MIN = 100;
export const BACKFILL_DELAY_MAX = 500;

// ── Rollen-Hierarchie ──
// founder > admin > member/custom-roles > guest. Reguläre Mitglieder und
// Custom-Rollen (SpaceSyncPayload.customRoles) liegen über 'guest' und unter
// 'admin'. Nicht gelistete Rollen (= Custom-Rollen) erben DEFAULT_ROLE_PRIORITY,
// also denselben Rang wie 'member'.

export const ROLE_PRIORITY: Record<string, number> = {
  founder: 4,
  admin: 3,
  member: 2,
  guest: 1,
};

/** Rang für nicht gelistete Rollen (Custom-Rollen) — gleich 'member'. */
export const DEFAULT_ROLE_PRIORITY = 2;

export function rolePriority(role: string): number {
  return ROLE_PRIORITY[role] ?? DEFAULT_ROLE_PRIORITY;
}

// ── SpaceVersionMeta ──

export interface SpaceVersionMeta {
  version: number;
  lastChangedBy: string;
  lastChangedRole: string;
  lastChangedAt: string;
}

// ── Konfliktauflösung ──

export function resolveConflict(
  local: SpaceVersionMeta,
  incoming: SpaceVersionMeta,
): "accept" | "reject" {
  if (incoming.version > local.version) return "accept";
  if (incoming.version < local.version) return "reject";
  // Gleiche Version — höhere Rolle gewinnt
  const localPrio = rolePriority(local.lastChangedRole);
  const incomingPrio = rolePriority(incoming.lastChangedRole);
  if (incomingPrio > localPrio) return "accept";
  if (incomingPrio < localPrio) return "reject";
  // Gleiche Rolle — neuerer Timestamp gewinnt
  return incoming.lastChangedAt > local.lastChangedAt ? "accept" : "reject";
}

// ── SeenSet — Deduplizierung von Nachrichten ──

const SEEN_LIMIT = 500;

export class SeenSet {
  private ids: Set<string>;

  constructor() {
    this.ids = new Set();
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  add(id: string): void {
    this.ids.add(id);
    // Limit: älteste Einträge verwerfen wenn über Limit
    if (this.ids.size > SEEN_LIMIT) {
      const arr = Array.from(this.ids);
      this.ids = new Set(arr.slice(arr.length - SEEN_LIMIT));
    }
  }

  /**
   * 2013: Wieder vergessen — für eine Nachricht, deren Ablage gescheitert ist.
   * Sonst hielte „gesehen" eine Wiederanlieferung auf, obwohl hier nichts liegt.
   */
  delete(id: string): void {
    this.ids.delete(id);
  }

  /** Hydrate aus existierenden Nachrichten (z.B. aus localStorage) */
  hydrate(messageIds: string[]): void {
    for (const id of messageIds) {
      this.ids.add(id);
    }
    if (this.ids.size > SEEN_LIMIT) {
      const arr = Array.from(this.ids);
      this.ids = new Set(arr.slice(arr.length - SEEN_LIMIT));
    }
  }
}

// ── SpaceVersionStore — Versionierung pro Space ──

const VERSION_KEY = localKey("aregoland_space_versions", {
  stays: "transport",
  why: "Versions-Stand je Haus für die Reihenfolge des Haus-Abgleichs.",
});

/**
 * 2945 (2943c): a counter no honest house reaches. Each local change adds one,
 * an accepted sync at most `MAX_PRIVILEGED_VERSION_JUMP`; a million changes is
 * far beyond any real house. A larger stored value is a leftover from before
 * the receive bound (one member's `version: 1e9` kept as it came) — with it
 * every honest sync stayed "stale" on this device for good.
 */
export const MAX_PLAUSIBLE_STORED_VERSION = 1_000_000;

function plausibleStoredMeta(meta: unknown): boolean {
  const v = (meta as { version?: unknown } | null)?.version;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= MAX_PLAUSIBLE_STORED_VERSION;
}

function loadVersions(): Record<string, SpaceVersionMeta> {
  let all: Record<string, SpaceVersionMeta>;
  try {
    const parsed = JSON.parse(localStorage.getItem(VERSION_KEY) ?? "{}");
    all = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
  // Repair on load: a poisoned or broken entry is dropped, so the house starts
  // from 0 again and the next sync of any member is accepted (and bounded).
  let repaired = false;
  for (const id of Object.keys(all)) {
    if (!plausibleStoredMeta(all[id])) { delete all[id]; repaired = true; }
  }
  if (repaired) saveVersions(all);
  return all;
}

function saveVersions(v: Record<string, SpaceVersionMeta>): void {
  writeLocal(VERSION_KEY, JSON.stringify(v));
}

export const SpaceVersionStore = {
  get(spaceId: string): SpaceVersionMeta {
    const all = loadVersions();
    return all[spaceId] ?? { version: 0, lastChangedBy: "", lastChangedRole: "member", lastChangedAt: "" };
  },

  increment(spaceId: string, changerDeviceId: string, changerRole: string): SpaceVersionMeta {
    const all = loadVersions();
    const current = all[spaceId] ?? { version: 0, lastChangedBy: "", lastChangedRole: "member", lastChangedAt: "" };
    const updated: SpaceVersionMeta = {
      version: current.version + 1,
      lastChangedBy: changerDeviceId,
      lastChangedRole: changerRole,
      lastChangedAt: new Date().toISOString(),
    };
    all[spaceId] = updated;
    saveVersions(all);
    return updated;
  },

  set(spaceId: string, meta: SpaceVersionMeta): void {
    const all = loadVersions();
    all[spaceId] = meta;
    saveVersions(all);
  },

  shouldAccept(spaceId: string, incoming: SpaceVersionMeta): boolean {
    const local = this.get(spaceId);
    return resolveConflict(local, incoming) === "accept";
  },
};

// ── Incoming version meta: validated, bounded, role from the local roster ──
//
// `versionMeta` is written by the sender. Stored as it came, one member could
// send `version: 1e15`: every receiver kept it, every later honest sync was
// "stale" and rejected, and the poisoned devices passed the number on in their
// own payloads. An equal version with `lastChangedRole: 'founder'` won the
// tie-break as well. Three rules close that:
//   1. The meta must be well-formed (non-negative safe integer, strings).
//   2. What gets STORED never jumps further than `local + bound` — a far-ahead
//      honest device still converges (each sync moves the counter on), a
//      forged number moves it by the bound at most. Non-privileged senders
//      move it by one per sync, privileged ones (founder/admin/own devices)
//      by `MAX_PRIVILEGED_VERSION_JUMP`.
//   3. `lastChangedRole`/`lastChangedBy` come from the authenticated sender and
//      the LOCAL roster, never from the wire; `lastChangedAt` is capped at now.

/** Largest counter step a founder/admin/own-device sync may store at once. */
export const MAX_PRIVILEGED_VERSION_JUMP = 64;
/** Largest counter step any other member's sync may store at once. */
export const MAX_MEMBER_VERSION_JUMP = 1;

/** `null` = malformed (treat as stale); otherwise the meta with checked types. */
export function sanitizeIncomingVersionMeta(raw: unknown): SpaceVersionMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const version = o.version;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) return null;
  return {
    version,
    lastChangedBy: typeof o.lastChangedBy === "string" ? o.lastChangedBy.slice(0, 200) : "",
    lastChangedRole: typeof o.lastChangedRole === "string" ? o.lastChangedRole.slice(0, 100) : "member",
    lastChangedAt: typeof o.lastChangedAt === "string" ? o.lastChangedAt.slice(0, 40) : "",
  };
}

/**
 * The meta to STORE after an accepted sync (see rule 2/3 above). The
 * acceptance decision itself uses the sanitized incoming meta; only what lands
 * in the store is bounded.
 */
export function boundedVersionMeta(
  local: SpaceVersionMeta,
  incoming: SpaceVersionMeta,
  sender: { deviceId: string; role: string; privileged: boolean },
  nowMs: number = Date.now(),
): SpaceVersionMeta {
  const jump = sender.privileged ? MAX_PRIVILEGED_VERSION_JUMP : MAX_MEMBER_VERSION_JUMP;
  const version = Math.max(local.version, Math.min(incoming.version, local.version + jump));
  const nowIso = new Date(nowMs).toISOString();
  const at = incoming.lastChangedAt && incoming.lastChangedAt <= nowIso ? incoming.lastChangedAt : nowIso;
  return {
    version,
    lastChangedBy: sender.deviceId,
    lastChangedRole: sender.role || "guest",
    lastChangedAt: at,
  };
}

// ── Gossip Message Types für Status & Buchung ──

export type GossipMessageType =
  | 'absence_status'
  | 'timetable_status'
  | 'chat'
  | 'settings';

export interface GossipEnvelope {
  id: string;
  type: GossipMessageType;
  spaceId: string;
  senderDeviceId: string;
  senderRole: string;
  timestamp: string;
  hop: number;
  payload: unknown;
}

/** Absence-Status Gossip — Krankmeldung an alle Space-Mitglieder verteilen */
export interface AbsenceGossipPayload {
  memberId: string;
  absenceType: 'sick' | 'vacation' | 'homeoffice' | 'other';
  label?: string;
  startDate: string;
  endDate?: string;
  visibility: 'full' | 'limited' | 'none';
}

/** Timetable-Status Gossip — Stundenplan-Änderungen (Ausfall/Vertretung) verteilen */
export interface TimetableStatusGossipPayload {
  entryId: string;
  spaceId: string;
  subject: string;
  weekday: number;
  startTime: string;
  endTime: string;
  newStatus: 'normal' | 'cancelled' | 'substitution';
  substituteTeacherName?: string;
  substituteRoom?: string;
  statusNote?: string;
  changedBy: string;
}

/** Offline-Queue für Abwesenheitsmeldungen (IndexedDB-kompatibel) */
const OFFLINE_QUEUE_KEY = localKey("aregoland_gossip_offline_queue", {
  stays: "transport",
  why: "Offline-Warteschlange für Haus-Umschläge bis zum nächsten Senden.",
});

export const OfflineGossipQueue = {
  enqueue(envelope: GossipEnvelope): void {
    const queue = this.getAll();
    queue.push(envelope);
    // Max 100 queued messages
    const trimmed = queue.slice(-100);
    writeLocal(OFFLINE_QUEUE_KEY, JSON.stringify(trimmed));
  },

  getAll(): GossipEnvelope[] {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) ?? '[]');
    } catch {
      return [];
    }
  },

  flush(): GossipEnvelope[] {
    const queue = this.getAll();
    localStorage.removeItem(OFFLINE_QUEUE_KEY);
    return queue;
  },

  size(): number {
    return this.getAll().length;
  },
};

// ── Digest + Backfill Helpers ──

export interface ChatDigest {
  channelId: string;
  lastMessageId: string | null;
  lastMessageTimestamp: string | null;
  messageCount: number;
  requesterId: string;
  /** 1646be: Abdruecke ueber die Kennungen dessen, was dieses Geraet hat. */
  have?: string;
  /** 1646be: Untergrenze dessen, was gewuenscht ist (nicht: was vorhanden ist). */
  wantFrom?: string | null;
}

export function buildDigest(
  channelId: string,
  messages: { id: string; timestamp: string }[],
  requesterId: string,
  /**
   * 1646be: Die Luecken-faehige Haelfte. Fehlt sie, entsteht der Digest von
   * frueher — die alten Felder stehen unveraendert daneben, damit ein
   * Empfaenger auf altem Stand weiter antworten kann.
   */
  gap?: { held: readonly { id: string; timestamp: string }[]; wantFrom: string | null },
): ChatDigest {
  const last = messages.length > 0 ? messages[messages.length - 1] : null;
  const digest: ChatDigest = {
    channelId,
    lastMessageId: last?.id ?? null,
    lastMessageTimestamp: last?.timestamp ?? null,
    messageCount: messages.length,
    requesterId,
  };
  if (gap) {
    digest.have = buildHaveSketch(gap.held);
    digest.wantFrom = gap.wantFrom;
  }
  return digest;
}

export function computeBackfill<T extends { id: string; timestamp: string }>(
  myMessages: T[],
  afterTimestamp: string | null,
): T[] {
  if (!afterTimestamp) {
    // Requester hat keine Nachrichten → sende die neuesten
    return myMessages.slice(-BACKFILL_MAX);
  }
  const missing = myMessages.filter(m => m.timestamp > afterTimestamp);
  return missing.slice(0, BACKFILL_MAX);
}

export function randomBackfillDelay(): number {
  return BACKFILL_DELAY_MIN + Math.random() * (BACKFILL_DELAY_MAX - BACKFILL_DELAY_MIN);
}

// ── Nachfragen nach Kennung statt nach Stand (1646be) ───────────────────────
//
// Die Hochwasser-Marke oben (`computeBackfill`) beantwortet „was ist juenger als
// X?". Eine Marke ist eine ZAHL, und eine Zahl kann keine Luecke ausdruecken: hat
// ein Geraet 1..200 und 601, sagt seine Marke „601" und alles dazwischen ist fuer
// immer weg. Gemessen (1641u): 500 Verpasste → die AELTESTEN 50 kommen, die
// neuesten 450 fehlen; es heilt ueber wiederholtes Oeffnen, bis EINE Live-
// Nachricht dazwischenkommt — dann steht es. Und der Ungelesen-Punkt geht in
// genau dem Moment aus, in dem der Verlust endgueltig wird (**P16**).
//
// Der Umbau tauscht die Frage aus, nicht die Zahl: der Anfragende sagt nicht
// mehr, WIE WEIT er ist, sondern WAS er hat — eine Liste von Abdruecken ueber die
// Nachrichten-Kennungen. Der Antwortende schickt, was in dieser Liste FEHLT.
// Abwesenheit ist damit die Frage, und Abwesenheit kann eine Luecke ausdruecken,
// egal wo sie liegt und was seither live ankam.
//
// DREI SACHEN FALLEN DAMIT ZUSAMMEN WEG, alle drei am selben Ort gemessen:
//  (1) Die Luecke in der Mitte — sie steht schlicht nicht in der Liste.
//  (2) Der ausgelassene Beitrag (fehlender Sender-Schluessel beim Antwortenden,
//      `buildBackfillWire` → null): es gibt keine Marke mehr, die darueber
//      hinwegruecken koennte. Er bleibt fehlend, bis ein Mitglied mit dem
//      Schluessel antwortet.
//  (3) Die vom Nutzer gewaehlte Verlaufs-Grenze behauptete „habe ich schon" und
//      verdeckte damit 300 Beitraege dauerhaft. Sie ist jetzt `wantFrom` — eine
//      Untergrenze dessen, was GEWUENSCHT ist, und keine Behauptung mehr darueber,
//      was vorhanden ist.
//
// **S15 ohne Umzug.** Die Abdruecke rechnen ueber die `id`, die JEDE gespeicherte
// Nachricht schon traegt. Kein neues Feld am Beitrag, keine Wanderung, kein
// Schnitt: was heute auf einem Geraet liegt, nimmt ab dem ersten Start teil.
//
// **Alt und neu nebeneinander.** Der Digest traegt die alten Felder unveraendert
// weiter; ein Empfaenger auf altem Stand antwortet wie bisher (seine Antwort ist
// hoechstens ueberfluessig, der Empfangsweg entdoppelt ueber die `id`). Ein
// Empfaenger auf neuem Stand nimmt `have`, wenn es da ist, und faellt sonst auf
// die Marke zurueck. Kein Stichtag.

/** Hex-Zeichen je Abdruck — 12 = 48 Bit. */
export const HAVE_FP_CHARS = 12;

/**
 * Obergrenze fuer die Zahl der Abdruecke in einem Digest.
 *
 * Bewusst ueber dem, was ein Geraet je halten kann: der Kanal-Verlauf ist lokal
 * auf `SPACE_CHAT_HISTORY_KEEP` (500) gedeckelt, dazu der Warte-Puffer. Der
 * Deckel hier ist also ein Ventil gegen einen Rahmen von draussen, keine Grenze,
 * die im Betrieb beisst — 1000 Abdruecke sind 12 000 Zeichen.
 */
export const DIGEST_HAVE_MAX = 1000;

// Der Abstand zwischen zwei Nachfragen (`DIGEST_FOLLOWUP_MS`) haengt an der
// Sperrzeit der Backfill-Bremse und steht darum bei ihr (weiter unten).

/**
 * Wie oft eine Leitung hoechstens nachfragt.
 *
 * `DIGEST_MAX_ROUNDS * BACKFILL_MAX` liegt ueber dem lokalen Verlaufs-Deckel —
 * mehr als das kann ein Geraet ohnehin nicht halten. Der Deckel ist der Riegel
 * gegen eine Endlos-Schleife an einem Gegenueber, das immer dasselbe schickt;
 * dass ueberhaupt nachgefragt wird, haengt zusaetzlich am Fortschritt (der
 * Aufrufer fragt nur weiter, wenn wirklich etwas dazugekommen ist).
 */
export const DIGEST_MAX_ROUNDS = 12;

/** FNV-1a, 32 Bit, mit waehlbarem Startwert. */
function fnv1a32(input: string, basis: number): number {
  let h = basis >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Der Abdruck einer Nachrichten-Kennung — 48 Bit als 12 Hex-Zeichen.
 *
 * Zwei FNV-1a-Laeufe mit verschiedenem Startwert, davon 32 + 16 Bit. Kein
 * Krypto-Hash und keiner noetig: der Abdruck schuetzt nichts, er spart Bytes.
 * Was er koennen muss, ist NICHT zufaellig „du hast das schon" zu sagen — die
 * Zahl dazu ist die Wahrscheinlichkeit, dass eine bestimmte FEHLENDE Nachricht
 * auf einen der hoechstens 1000 gemeldeten Abdruecke faellt: 1000 / 2^48, also
 * rund 4 * 10^-12. Die Geburtstags-Schranke ist hier die falsche Zahl — eine
 * Kollision ZWEIER gehaltener Nachrichten kostet nichts, sie meldet nur denselben
 * Abdruck doppelt.
 *
 * Synchron und ohne `crypto.subtle`: das hier laeuft ueber den ganzen Verlauf bei
 * jedem Kanal-Oeffnen (**P10**), und `crypto.subtle.digest` ist asynchron.
 */
export function haveFingerprint(id: string): string {
  const a = fnv1a32(id, 0x811c9dc5);
  const b = fnv1a32(id, 0x9e3779b9);
  return a.toString(16).padStart(8, "0") + (b & 0xffff).toString(16).padStart(4, "0");
}

/**
 * Die Abdrucks-Liste ueber das, was dieses Geraet HAT — Verlauf UND Warte-Puffer.
 *
 * Der Warte-Puffer gehoert dazu: eine Nachricht, die angekommen ist, deren
 * Sender-Schluessel aber noch fehlt, IST da. Ohne sie wuerde sie bei jeder
 * Nachfrage erneut angefordert und blockierte die 50 Plaetze fuer immer.
 *
 * Ueber dem Deckel bleiben die JUENGSTEN — das ist die Haelfte, die ein
 * Zurueckkehrender sucht, und die einzige, die sein Speicher auch halten kann.
 */
export function buildHaveSketch(held: readonly { id: string; timestamp: string }[]): string {
  const newestFirst = [...held].sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
  const seen = new Set<string>();
  for (const m of newestFirst) {
    if (seen.size >= DIGEST_HAVE_MAX) break;
    seen.add(haveFingerprint(m.id));
  }
  return [...seen].join("");
}

/**
 * Die Abdrucks-Liste eines fremden Digests lesen — oder `null`, wenn sie fehlt
 * oder nicht passt (dann faellt der Aufrufer auf die alte Marke zurueck).
 *
 * `data.have` kommt ungeprueft von draussen: der Relay reicht Digest-Frames roh
 * an alle Raum-Peers durch. Die Laengen-Pruefung steht VOR dem Zerlegen — ein
 * Rahmen darf bis an die Relay-Decke (~100 MiB) reichen, und daraus eine Menge
 * zu bauen waere genau die Rechen-Bombe, gegen die die Empfangs-Bremse daneben
 * steht. `.length` kostet nichts.
 */
export function parseHaveSketch(raw: unknown): Set<string> | null {
  // Die LEERE Liste ist eine Aussage und kein Fehlen: „ich habe nichts". Sie
  // muss von „kein Digest-Teil dabei" (Anfragender auf altem Stand → `null`,
  // alte Marke) unterscheidbar bleiben, sonst bekaeme ein frisches Geraet die
  // Antwort der alten Bauform statt der neuen.
  if (typeof raw !== "string") return null;
  if (raw.length > DIGEST_HAVE_MAX * HAVE_FP_CHARS) return null;
  if (raw.length % HAVE_FP_CHARS !== 0) return null;
  if (!/^[0-9a-f]*$/.test(raw)) return null;
  const out = new Set<string>();
  for (let i = 0; i < raw.length; i += HAVE_FP_CHARS) out.add(raw.slice(i, i + HAVE_FP_CHARS));
  return out;
}

/** Die `wantFrom`-Untergrenze eines fremden Digests lesen. */
export function parseWantFrom(raw: unknown): string | null {
  // Ein ISO-Zeitstempel ist keine 40 Zeichen lang; alles darueber ist kein
  // Zeitpunkt, sondern eine Zeichenkette, die je Nachricht verglichen wuerde.
  return typeof raw === "string" && raw.length > 0 && raw.length <= 40 ? raw : null;
}

/**
 * Die Untergrenze dessen, was dieses Geraet ueberhaupt WILL.
 *
 * Zwei Gruende, und beide sind keine Behauptung ueber Vorhandenes:
 *  * Der Nutzer hat eine Verlaufs-Grenze gewaehlt (`floor`) — darunter soll
 *    nichts kommen. Frueher wurde sie in die Marke gefaltet und behauptete damit
 *    „habe ich schon"; das war der dritte Verlust-Weg.
 *  * Das Geraet ist am lokalen Verlaufs-Deckel. Was unter seiner aeltesten
 *    gehaltenen Nachricht liegt, kann es gar nicht behalten — es anzufordern
 *    hiesse, bei jeder Runde 50 zu holen und 50 andere zu verlieren.
 *
 * Unter dem Deckel steht KEINE Untergrenze aus dem Bestand: ein Geraet, das
 * wenig hat, soll ueber wiederholtes Fragen ruecklaeufig auffuellen duerfen.
 */
export function gapWantFrom(
  held: readonly { timestamp: string }[],
  floor: string | null,
  keepLimit: number,
): string | null {
  let from: string | null = null;
  if (held.length >= keepLimit) {
    for (const m of held) if (from === null || m.timestamp < from) from = m.timestamp;
  }
  if (floor && (from === null || floor > from)) from = floor;
  return from;
}

// ── Der Ausloeser: fragen, wenn jemand da ist, der hoeren kann (1646bf) ─────
//
// Eine Marke, die eine Luecke ausdruecken kann, nuetzt nichts, solange sie
// niemand hoert. GEMESSEN (1641u/1646ah): der Digest geht 300 ms nach der
// Kanal-Anmeldung GENAU EINMAL hinaus. Wer den Kanal oeffnet, waehrend sonst
// niemand drin ist, ruft in einen leeren Raum und fragt auf dieser Leitung nie
// wieder — er heilt erst beim naechsten Oeffnen, und auch nur, wenn dann jemand
// da ist. Wer als Zweiter kommt, ist versorgt. Kaputt ist nicht das Rechnen,
// kaputt ist der Ausloeser.
//
// WARUM NICHT BEI JEDEM ZUGANG. Der naheliegende Griff — auf jedes
// `peer_joined` nachfragen — ist genau der Sturm, vor dem der Auftrag warnt, und
// er ist quadratisch: tritt EINER einem Raum mit P Mitgliedern bei, fragen alle
// P nach, und der Relay faechert jede dieser Nachfragen wieder an alle P. Aus
// einem einzigen Beitritt werden P² Zustellungen. In einem Haus mit 200
// Mitgliedern sind das 40 000 Rahmen, weil jemand einen Kanal aufgemacht hat.
//
// DER AUSLOESER IST DARUM DIE STELLE, AN DER DER BEFUND SITZT: der Uebergang von
// „ich bin allein" zu „jemand ist da". Nur eine Leitung, deren Ruf ins Leere
// ging, ruft noch einmal. In einem belebten Raum ist niemand je allein, also
// fragt auch niemand nach — das Quadrat kann gar nicht erst entstehen. Das ist
// kein Deckel auf einem Sturm, es ist eine Bauform, in der er nicht vorkommt
// (**S12**).
//
// UND DER STURM-FALL, DER UEBRIG BLEIBT, RECHNET SICH SELBST KLEIN: damit der
// Uebergang wiederholt feuert, muss der Raum immer wieder LEER werden — es kann
// also hoechstens der eine andere sein, der auf- und zuklappt. Meine Nachfrage
// erreicht dann genau ihn. Sein Auf und Zu kostet mich schon zwei Rahmen je
// Runde (`peer_joined`/`peer_left`), und er kann schneller klappen als der
// Mindestabstand unten erlaubt. Was ich beitrage, ist damit strikt weniger als
// das, was er ohnehin ausloest — ein harter Deckel obendrauf wuerde nur den
// ehrlichen Fall treffen (ein Kanal, der den Tag ueber offen steht und dessen
// Raum sich mehrfach leert und wieder fuellt) und dort still wieder Verlauf
// verlieren. Genau das ist die Sorte Riegel, die dieses Deckblatt abschafft.
//
// Der Server liefert die Anwesenheit mit: `joined` traegt `peers` (die Antwort
// auf den EIGENEN Beitritt — ein Grundstand, kein Zugang), `peer_joined` und
// `peer_left` tragen die neue Zahl aus Sicht des Empfaengers. Gezaehlt sind
// LEITUNGEN einschliesslich der eigenen; eine zweite eigene Leitung zaehlt also
// mit — und das ist richtig herum: das eigene Zweitgeraet kann antworten, und
// eine zu hohe Zahl laesst mich hoechstens SCHWEIGEN, wo ich haette fragen
// koennen. Der umgekehrte Fehler waere der laute.

/** Wie viele ANDERE `peers` meldet — oder `null`, wenn die Zahl nicht taugt. */
function othersFromPeers(peers: unknown): number | null {
  if (typeof peers !== "number" || !Number.isFinite(peers)) return null;
  return Math.max(0, Math.trunc(peers) - 1);
}

/**
 * Die Entscheidung „jetzt noch einmal fragen?" — als Zustand, nicht als
 * Verdrahtung.
 *
 * Sie sitzt HIER und nicht im Bildschirm, damit sie gefahren werden kann. Der
 * alte Befund (1646ah) wurde an einer von Hand nachgebauten Ausloeser-Logik
 * gemessen, und der Nachbau las die Zeilen im ersten Anlauf falsch ab — er
 * erzeugte gar kein `peer_joined`, und der Mutant, der das haette auffliegen
 * lassen sollen, blieb gruen. Ein Nachbau misst sich selbst. Was der Bildschirm
 * behaelt, sind Zeitgeber und WebSocket; die Entscheidung ist ein Wert.
 */
export class DigestTrigger {
  private others = 0;
  private lastAskAt: number | null = null;
  private waiting = false;

  /** Wie viele ANDERE gerade im Raum sind (Diagnose/Test). */
  get othersPresent(): number { return this.others; }

  /** Ob eine Nachfrage vorgemerkt ist (Diagnose/Test). */
  get askPending(): boolean { return this.waiting; }

  /**
   * Der Grundstand aus `joined` — die Antwort auf den eigenen Beitritt. Sie
   * setzt nur, wie viele sonst da sind, und loest NIE aus: der erste Digest
   * steht ohnehin gleich an und erreicht jeden, der jetzt schon sitzt.
   */
  noteRoomBaseline(peers: unknown): void {
    const others = othersFromPeers(peers);
    if (others !== null) this.others = others;
  }

  /**
   * Ein Zu- oder Abgang (`peer_joined`/`peer_left`). Liefert die Wartezeit in
   * ms bis zur Nachfrage — oder `null`, wenn nicht nachgefragt wird.
   *
   * Gefragt wird nur beim Uebergang 0 → mehr als 0, und nur, wenn schon einmal
   * gefragt WURDE: steht die erste Nachfrage noch aus, erreicht sie den Neuen
   * von selbst.
   *
   * Der Mindestabstand ist `DIGEST_FOLLOWUP_MS` — dieselbe Begruendung wie beim
   * Nachfassen: schneller wuerde ein Mitglied, das eben erst geantwortet hat,
   * es an seiner Sperrzeit verwerfen. Der eben Beigetretene hat eine FRISCHE
   * Sperrzeit und antwortet ohnehin; der Abstand kostet also nichts, was
   * ankaeme.
   */
  notePeerChange(peers: unknown, now: number): number | null {
    const others = othersFromPeers(peers);
    if (others === null) return null;
    const wasAlone = this.others === 0;
    this.others = others;
    if (!wasAlone || others === 0) return null;
    if (this.lastAskAt === null) return null;
    if (this.waiting) return null;
    this.waiting = true;
    return Math.max(0, DIGEST_FOLLOWUP_MS - (now - this.lastAskAt));
  }

  /**
   * Der vorgemerkte Zeitpunkt ist da: darf wirklich gefragt werden?
   *
   * Nein, wenn der Raum inzwischen wieder leer ist — in einen leeren Raum zu
   * rufen ist genau der Befund, den dieser Ausloeser abstellt. Die Vormerkung
   * faellt dabei so oder so; kommt gleich darauf wieder jemand, ist das der
   * naechste Uebergang und wird neu vorgemerkt.
   */
  mayAskNow(): boolean {
    this.waiting = false;
    return this.others > 0;
  }

  /** Eine Nachfrage ist WIRKLICH hinausgegangen. */
  noteAsked(now: number): void {
    this.lastAskAt = now;
  }
}

/**
 * Was dem Anfragenden fehlt — JUENGSTE zuerst ausgewaehlt, aelteste zuerst
 * geschickt.
 *
 * Die Auswahl laeuft von hinten: ein Zurueckkehrender will das Neueste zuerst,
 * und genau das war der gemessene Fehler der Marke (bei 500 Verpassten kamen die
 * AELTESTEN 50, was aussah wie „danach hat halt keiner mehr geschrieben").
 * Geschickt wird die Auswahl dann in Zeitfolge, damit der Verlauf beim
 * Empfaenger in Ordnung waechst.
 *
 * WAS MIT UNVERSIEGELBAREN IST. Der Sendeweg laesst aus, was er nicht versiegeln
 * kann (fehlender Sender-Schluessel → `buildBackfillWire` gibt `null`); die
 * Auswahl hier weiss davon nichts. Ein solcher Beitrag kostet also einen der 50
 * Plaetze — aber er BLOCKIERT nichts: es gibt keine Marke mehr, die ueber ihn
 * hinwegrueckt, er bleibt fehlend und wird bei jeder Runde wieder gefunden. Die
 * naechste Runde bringt die uebrigen; geschlossen wird die Stelle, sobald ein
 * Mitglied mit dem Schluessel antwortet. Ein Vorrat ueber dem Deckel waere die
 * naheliegende Abkuerzung und ist bewusst NICHT gebaut: er muesste entweder
 * aelter-zuerst verschickt werden (dann bekommt ein Zurueckkehrender wieder das
 * Falsche zuerst) oder 50 versiegelte Nachrichten im Speicher halten (der
 * Sendeweg haelt mit Absicht nur eine).
 */
export function computeGapBackfill<T extends { id: string; timestamp: string }>(
  mine: readonly T[],
  have: ReadonlySet<string>,
  wantFrom: string | null,
  max: number,
): T[] {
  const sorted = [...mine].sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  const picked: T[] = [];
  for (let i = sorted.length - 1; i >= 0 && picked.length < max; i--) {
    const m = sorted[i];
    // Sortiert: ab hier ist alles aelter als die Untergrenze.
    if (wantFrom !== null && m.timestamp < wantFrom) break;
    if (have.has(haveFingerprint(m.id))) continue;
    picked.push(m);
  }
  return picked.reverse();
}

/**
 * Dieselbe Auswahl — und dazu die Antwort auf „ist da noch mehr?" (1646bg).
 *
 * WOZU. Der Ungelesen-Punkt ging in genau dem Moment aus, in dem der Verlust
 * endgueltig wurde: die App sagte „nichts Neues", waehrend 400 Beitraege fehlten
 * (**P16**). Damit sie das nicht mehr sagt, muss sie ueberhaupt WISSEN, dass
 * etwas fehlt — und das weiss nur die Gegenseite. Hier entsteht die Auskunft.
 *
 * WARUM NICHT „der Schub war voll". Ein Schub von genau `max` kann heissen „es
 * gibt mehr" oder „es waren zufaellig genau so viele". Gezaehlt wird darum
 * EINER MEHR als geschickt wird: `more` ist wahr, wenn es wirklich mehr gibt,
 * und sonst nicht. Ein Hinweis, der auf einer Vermutung steht, waere genau die
 * Sorte Behauptung, gegen die dieses Deckblatt angeht.
 *
 * UND DIE JUENGSTEN BLEIBEN DIE JUENGSTEN. Der eine zusaetzliche Kandidat ist
 * der AELTESTE der Auswahl (sie kommt juengste-zuerst zustande und wird in
 * Zeitfolge zurueckgegeben) — er faellt darum vorn weg, nicht hinten.
 */
// ── Ankunft statt Laenge (1646bm) ───────────────────────────────────────────
//
// DER FEHLER, UND ER IST DERSELBE WIE DER DES GANZEN DECKBLATTS, nur eine
// Etage tiefer: die Nachfass-Kette fragte „ist mein Bestand LAENGER geworden?".
// Eine Zahl kann das nicht beantworten, sobald der Bestand gedeckelt ist — der
// Kanal-Verlauf haelt hoechstens `SPACE_CHAT_HISTORY_KEEP` (500), also legt
// `saveSpaceChatMessage` 50 neue ab und `slice(-500)` wirft vorn dieselbe Zahl
// wieder heraus. 500 <= 500, und die Kette brach ab, waehrend der Antwortende
// im selben Rahmen gerade `more: true` gesagt hatte.
//
// GEMESSEN (Pruefer, 1646bm, gegen `4813ee23`): Geraet am Deckel, 500 verpasst →
// 1 Runde je Kanal-Besuch, 50 Beitraege je Besuch, **10 Besuche**. Dasselbe
// Geraet mit Platz laeuft in **einem** Besuch durch. Fuer genau das Geraet, fuer
// das die Kette gebaut wurde — den Rueckkehrer in einem lebhaften Kanal, und der
// steht am Deckel — blieb damit die Heilungs-Geschwindigkeit des Ausgangsstands
// stehen (**P5**), und der Satz im Kanal wurde unwahr (**P14**).
//
// DIE ANTWORT IST DIESELBE WIE OBEN: nicht zaehlen, sondern die MENGE
// vergleichen. Eine Kennung, die vorher nicht da war, ist angekommen —
// gleichgueltig, wie viele dafuer hinten heruntergefallen sind.

/** Der Bestand beim Fragen, als Menge von Kennungen. */
export function heldIdSet(held: readonly { id: string }[]): Set<string> {
  return new Set(held.map((m) => m.id));
}

/**
 * Ist seit dem Fragen wirklich etwas angekommen?
 *
 * Bricht beim ersten Fund ab — der Bestand ist gedeckelt, der Vergleich kostet
 * also hoechstens einen Durchgang ueber ein paar hundert Kennungen (**P10**).
 *
 * Eine Verdraengung allein kann das nicht ausloesen: verdraengt wird nur beim
 * Ablegen, und was abgelegt wurde, ist genau die neue Kennung.
 */
export function somethingArrivedSince(
  before: ReadonlySet<string>,
  now: readonly { id: string }[],
): boolean {
  for (const m of now) if (!before.has(m.id)) return true;
  return false;
}

/**
 * Die Auskunft „da ist noch mehr" eines Antwortenden in den Runden-Stand
 * einrechnen (1646bg).
 *
 * Drei Faelle, und jeder hat seinen Grund:
 *  * `true` GEWINNT und bleibt stehen — einer, der noch etwas fuer mich hat,
 *    widerlegt jede Entwarnung daneben. Von P Antwortenden kann einer mehr
 *    haben als alle anderen.
 *  * `false` entwarnt nur, solange kein `true` kam.
 *  * Alles andere (Feld fehlt, Absender auf altem Stand, Unsinn von draussen)
 *    ist KEINE Auskunft und aendert nichts (**S10**). Eine Unbekannte als
 *    Entwarnung zu zaehlen waere genau die Luege, gegen die der Merker steht.
 *
 * Als Wert und nicht als drei Zeilen im Bildschirm, damit es gefahren werden
 * kann — dieselbe Ueberlegung wie beim `DigestTrigger`.
 */
export function mergeGapReport(current: boolean | null, reported: unknown): boolean | null {
  if (reported === true) return true;
  if (reported === false && current !== true) return false;
  return current;
}

export function computeGapAnswer<T extends { id: string; timestamp: string }>(
  mine: readonly T[],
  have: ReadonlySet<string>,
  wantFrom: string | null,
  max: number,
): { send: T[]; beyond: boolean } {
  const picked = computeGapBackfill(mine, have, wantFrom, max + 1);
  const beyond = picked.length > max;
  return { send: beyond ? picked.slice(1) : picked, beyond };
}

// ── Was die Auskunft BEDEUTET (1646bp) ──────────────────────────────────────
//
// DAS FELD HIESS `more` UND BEANTWORTETE DIE FALSCHE FRAGE. `computeGapAnswer`
// rechnet ueber die AUSWAHL — es sagt „habe ich noch etwas, das ich auswaehlen
// koennte". Der Aufrufer liest daraus „fehlt dir noch etwas". Dazwischen liegt
// der Sendeweg, und der laesst aus, was er nicht versiegeln kann.
//
// GEMESSEN (Pruefer, 1646bp, gegen `409c623e`, echtes Versiegeln): Verlauf 60
// Beitraege, 20 davon von einem Autor, dessen Sender-Schluessel dem Antwortenden
// fehlt. In Runde 2 waehlt er 27 aus, schickt 7, laesst 20 aus — und meldet
// `more: false`. Der Anfragende loescht daraufhin seinen Luecken-Merker, und die
// App meldet Ruhe, waehrend 20 Beitraege fehlen. Das ist derselbe **P16**-Bruch,
// den 1646bg geschlossen hat, nur durch die andere Tuer.
//
// DER GRIFF IST DARUM NICHT AM PUNKT, SONDERN AN DER AUSKUNFT (**A20** — der
// Punkt waere die dritte Reparatur am selben Ort). Drei Aenderungen, und sie
// haengen zusammen:
//
//  (1) Das Feld heisst hier jetzt `beyond` — „ueber diese Auswahl hinaus gibt es
//      noch mehr". Das ist, was die Funktion WEISS, und der Name sagt es. Etwas
//      namens `more` gibt es an dieser Stelle nicht mehr, also kann es auch
//      niemand mehr versehentlich hinausschicken (**S12**).
//  (2) Die ehrliche Auskunft entsteht erst, wenn beides bekannt ist — was
//      darueber hinaus liegt UND was der Sendeweg ausgelassen hat. Das ist
//      `gapStillMissing`, und frueher als am Ende der Schleife geht es nicht.
//  (3) Sie reist darum NICHT mehr an den Nachrichten-Rahmen mit (die gehen
//      waehrend der Schleife hinaus, da ist sie noch nicht bekannt), sondern in
//      einem eigenen kleinen Rahmen danach: `BACKFILL_END_TYPE`. Nebenbei loest
//      das den zweiten Teil des Befunds — geht KEIN Nachrichten-Rahmen hinaus
//      (alles ausgelassen), ging bisher auch gar keine Auskunft hinaus, und die
//      falsche Entwarnung der Vorrunde blieb unwidersprochen stehen.

/** Der Rahmen, der eine Nachhol-Antwort abschliesst und ihr Urteil traegt. */
export const BACKFILL_END_TYPE = "space-chat-backfill-end";

/**
 * Fehlt dem Anfragenden nach diesem Schub noch etwas, das dieser Antwortende
 * kennt?
 *
 * `beyond` ist die Auswahl-Seite (es lag mehr an, als in einen Schub passt),
 * `skipped` die Sendeweg-Seite (ausgewaehlt, aber nicht versiegelbar — kein
 * Sender-Schluessel, kanal-fremd, Medien-Bytes weg, oder der bedingungslose
 * `catch`). Beides fehlt dem Anfragenden gleichermassen; nur zusammen ergeben
 * sie die Frage, die der Empfaenger wirklich stellt.
 */
export function gapStillMissing(beyond: boolean, skipped: number): boolean {
  return beyond || skipped > 0;
}

// ── Backfill-Bremse ──
//
// Ein `space-chat-digest` eines Peers stoesst einen vollen Backfill-Bau an: bis
// zu BACKFILL_MAX lokale Nachrichten neu versiegeln — je Medien-Nachricht ein
// IndexedDB-Lesevorgang plus AES-GCM ueber die vollen Bytes. `randomBackfillDelay`
// streut nur gegen Sync-Stuerme ueber den Server, es bremst NICHT wiederholte
// Anfragen desselben Peers. Zwei Grenzen fangen die Wiederhol-Last:
//
//  (1) Sperrzeit je Anfragendem — derselbe requesterId loest hoechstens einen
//      Bau je BACKFILL_COOLDOWN_MS aus (deckt den Burst eines einzelnen Peers).
//  (2) Globaler In-Flight-Deckel — `requesterId` ist ein reines Payload-Feld:
//      der Relay reicht Digest-Frames roh an alle Raum-Peers durch und prueft
//      den Absender nicht, ein Angreifer kann es also je Frame faelschen und (1)
//      pro-Key umgehen. Der Deckel begrenzt die Zahl gleichzeitig laufender
//      Bau-Vorgaenge hart, unabhaengig vom Key.
//
// Die Sperrzeit-Map ist auf BACKFILL_PEER_LIMIT gedeckelt (Verdraengung in
// Einfuege-Reihenfolge), damit gefaelschte IDs sie nicht unbegrenzt fuellen.
export const BACKFILL_COOLDOWN_MS = 5000;
/**
 * 1646be: Abstand zwischen zwei Nachfragen derselben Leitung.
 *
 * Steht HIER und nicht beim Digest, weil er von der Sperrzeit abhaengt und
 * ueber ihr liegen MUSS: jeder Antwortende verwirft einen zweiten Digest
 * desselben Anfragenden innerhalb seiner Sperrzeit — eine schnellere Nachfrage
 * wuerde von allen verworfen und waere damit keine.
 */
export const DIGEST_FOLLOWUP_MS = BACKFILL_COOLDOWN_MS + 1000;
export const BACKFILL_MAX_IN_FLIGHT = 8;
export const BACKFILL_PEER_LIMIT = 512;

export class BackfillThrottle {
  private lastServed = new Map<string, number>();
  private inFlight = 0;

  /**
   * Reserviert einen Bau-Slot fuer `requesterId`, falls die Sperrzeit abgelaufen
   * und der globale Deckel frei ist. Bei `true` ist ein In-Flight-Slot belegt und
   * die Sperrzeit gesetzt — der Aufrufer MUSS nach dem Bau (Erfolg wie Abbruch)
   * `release()` rufen. Bei `false` wird der Digest verworfen (kein Bau).
   */
  tryAcquire(requesterId: string, now: number): boolean {
    const servedAt = this.lastServed.get(requesterId);
    if (servedAt !== undefined && now - servedAt < BACKFILL_COOLDOWN_MS) return false;
    if (this.inFlight >= BACKFILL_MAX_IN_FLIGHT) return false;
    if (!this.lastServed.has(requesterId) && this.lastServed.size >= BACKFILL_PEER_LIMIT) {
      const oldest = this.lastServed.keys().next().value; // Map haelt Einfuege-Reihenfolge
      if (oldest !== undefined) this.lastServed.delete(oldest);
    }
    this.lastServed.set(requesterId, now);
    this.inFlight++;
    return true;
  }

  /** Gibt den mit `tryAcquire()` belegten Slot wieder frei. */
  release(): void {
    if (this.inFlight > 0) this.inFlight--;
  }

  /** Aktuell laufende Bau-Vorgaenge (Diagnose/Test). */
  get pending(): number {
    return this.inFlight;
  }

  /** Zahl der aktuell mit einer Sperrzeit gemerkten Peers (Diagnose/Test). */
  get trackedPeers(): number {
    return this.lastServed.size;
  }
}

// ── Backfill-Empfangs-Bremse ──
//
// Spiegelbild der Sende-Bremse (BackfillThrottle) auf dem EMPFANGS-Pfad. Ein
// `space-chat-backfill`-Frame traegt ein voll angreifer-kontrolliertes
// `messages`-Array; der Relay reicht ihn roh an alle Raum-Peers durch (kein
// Rate-Limit, KEIN vertrauenswuerdiger Absender im Frame — nur `targetId` =
// Empfaenger). `acceptIncomingWire` deckelt nur die Groesse EINER Nachricht,
// nicht die Anzahl im Array: ein einzelner ~100-MiB-Frame (Relay-`maxPayload`)
// fasst grob ~1600 x 64-KB-Nachrichten. Roh verarbeitet gaebe das ~1600
// nebenlaeufige Decrypts + ~100 MB synchrone base64-Arbeit aus EINEM Frame, und
// mit variierender `msg.id` (SeenSet blind) beliebig wiederholbar — der Tab des
// Opfers rechnet sich fest.
//
// Drei Grenzen fangen das ab; die Verbindung ist die einzige ehrliche
// Granularitaet (der Frame hat keinen pruefbaren Absender):
//
//  (1) Serialisierung — hoechstens EINE Backfill-Nachricht wird gleichzeitig
//      verarbeitet, ueber ALLE Frames dieser Verbindung (eine Promise-Kette,
//      kein fire-and-forget). Das ist der eigentliche DoS-Riegel: kein Fluten des
//      Main-Threads mit N nebenlaeufigen Decrypts, egal wie viele Frames kommen.
//  (2) Anzahl-Deckel (BACKFILL_RECV_MAX_QUEUE) — begrenzt die Zahl noch nicht
//      verarbeiteter Nachrichten (auch winzige/leere Bomben, die kaum Bytes, aber
//      viele Objekte kosten).
//  (3) Byte-Deckel (BACKFILL_RECV_MAX_QUEUE_BYTES) — begrenzt den gepufferten
//      Ciphertext (grosse `enc.ct`/`mls.msg`), damit wenige Riesen-Nachrichten
//      keinen unbegrenzten Speicher-Puffer aufbauen.
//
// Fortschritts-Garantie: ist die Schlange LEER, wird IMMER angenommen (auch ein
// grosser Batch) — sonst koennte eine einzelne, legitime, aber uebergrosse
// Nachricht nie nachgeliefert werden und die Verbindung stuende nie wieder an.
// Weil ein Frame durch die Relay-Decke (~100 MiB) und den Handler-Cap auf
// BACKFILL_MAX begrenzt ist, haelt diese Ausnahme hoechstens EINEN Frame; danach
// greifen (2)/(3) fuer alles Weitere. Ueber dem Deckel wird der GANZE Batch
// verworfen — Backfill ist best-effort (wie die 831-Sende-Bremse): der naechste
// Kanal-Reconnect fragt erneut an, und der Live-Gossip deckt neue Nachrichten.
//
// Die Laengen-Grenze pro Frame (auf BACKFILL_MAX kappen) sitzt im Handler
// (SpacesScreen.tsx) direkt vor `enqueue` — kein legitimer Sender ueberschreitet
// sie je (`computeBackfill` deckelt darauf, der Sendepfad verschickt sogar EINE
// Nachricht pro Frame). Die Deckel sind bewusst grosszuegig: ein legitimer
// Nachhol-Schub (mehrere Peers, je hoechstens BACKFILL_MAX, ueberwiegend kleine
// Text-Nachrichten) liegt weit darunter und wird vollstaendig verarbeitet.
export const BACKFILL_RECV_MAX_QUEUE = 1024;
export const BACKFILL_RECV_MAX_QUEUE_BYTES = 16 * 1024 * 1024;

// ── Gossip-Weiterleitungs-Bremse (Reflexion/Verstaerkung) ───────────────────
//
// Ein eingehender Chat-Frame wird per `space-chat-gossip` an alle Raum-Peers
// weitergereicht. Der Relay faechert JEDEN Frame an ALLE Peers des Raums
// (`server.js`: `for (const peer of room) peer.send(text)`) — aus EINER
// Weiterleitung werden also N Zustellungen, und jeder Empfaenger leitet erneut
// weiter, bis MAX_HOP_COUNT. Aus einem einzigen eingeschleusten Frame wird so
// ein Sturm der Groessenordnung O(Peers^Hops), plus je ein Decrypt-Versuch auf
// jedem Peer. Der Weiterleiter ist damit ein Verstaerker, den ein Fremder
// fernsteuern kann.
//
// Die frueheren zwei Daempfer trugen beide nicht, weil der Absender sie steuert:
//   * Der SeenSet haengt an `msg.id` — und die `id` ist NICHT signatur-gedeckt
//     (`signaturePayload` deckt senderDeviceId/channelId/timestamp/contentHash).
//     Ein Nur-Lese-Mitglied kann eine fremde, ECHT signierte Nachricht mit einer
//     FRISCHEN id erneut einwerfen: die Signatur bleibt gueltig, der SeenSet
//     jedes Opfers ist blind, alle leiten weiter.
//   * `hopCount` begrenzt nur die Tiefe, nicht die Zahl der Frames — und ein
//     negativer/nicht-ganzzahliger Wert von draussen hob den Deckel ganz auf
//     (`-1000 < 3` ist wahr, das Feld wurde ungeprueft uebernommen).
//
// Diese Bremse haengt darum an Dingen, die ein Angreifer NICHT frisch machen kann:
//
//  (1) Hop-Deckel, aber mit geprueftem Wert — nur eine ganze Zahl >= 0 unter
//      MAX_HOP_COUNT wird weitergeleitet, alles andere faellt (fail-closed).
//  (2) Weiterleit-Gedaechtnis auf der SIGNATUR statt der id: dieselbe signierte
//      Nachricht traegt immer dieselben `sig`-Bytes — ein Weiterleiter kann sie
//      nur kopieren, nicht neu rechnen (dafuer braeuchte er den Private-Key des
//      Autors). Ein Replay mit frischer id trifft damit trotzdem das Gedaechtnis.
//      Unsignierte Bestands-/WebAuthn-Nachrichten fallen auf die id zurueck (wie
//      bisher — fuer sie traegt (3)).
//  (3) Token-Eimer je VERBINDUNG — die einzige ehrliche Granularitaet, solange
//      der Frame keinen pruefbaren Absender hat. Er deckelt, WIE VIEL dieser
//      Client ueberhaupt weiterleitet, unabhaengig von jedem Feld im Frame: auch
//      wer hunderte verschiedene echte Nachrichten sammelt und im Wechsel
//      zurueckwirft (damit (2) je Key durchrutscht), bekommt in der Dauer nicht
//      mehr als GOSSIP_FORWARD_REFILL_PER_SEC Verstaerkung pro Sekunde.
//
// KEIN Zustell-Risiko: der Relay hat den Original-Frame ohnehin schon an JEDEN
// Peer des Raums geliefert — die Weiterleitung ist reine Redundanz, keine
// Zustellstrecke. Was hier ausfaellt, hat der Empfaenger bereits direkt bekommen;
// wer beim Senden gar nicht verbunden war, holt ueber Digest/Backfill nach.
// Die Grenzen sind darum bewusst so gesetzt, dass ein legitimer Betrieb sie im
// Alltag nicht spuert, und selbst wenn: es faellt nur Redundanz aus.

/** Burst-Vorrat: so viele Weiterleitungen ohne Wartezeit (deckt Foto-Serien/Stosszeiten). */
export const GOSSIP_FORWARD_BURST = 60;
/** Dauerrate: nachfliessende Weiterleitungen je Sekunde. */
export const GOSSIP_FORWARD_REFILL_PER_SEC = 6;
/** Wie viele bereits weitergeleitete Nachrichten sich eine Verbindung merkt. */
export const GOSSIP_FORWARD_MEMORY = 512;

/**
 * Der Schluessel des Weiterleit-Gedaechtnisses. Bewusst NICHT `msg.id`: die ist
 * frei setzbar und nicht signatur-gedeckt. `sig` ist die einzige Kennung, die
 * eine Nachricht ueber jeden Replay hinweg behaelt.
 */
export function gossipForwardKey(msg: { id: string; sig?: string }): string {
  return msg.sig ? `s:${msg.sig}` : `i:${msg.id}`;
}

/**
 * Der weitergereichte `originPeerId` ist ein reines Wire-Feld — niemand liest
 * ihn, aber die Weiterleitung schrieb ihn ungeprueft in den eigenen Frame und
 * spiegelte damit beliebige fremde Daten an alle Raum-Peers (ein Megabyte
 * `originPeerId` wurde N-fach vom Relay verteilt). Nur eine Zeichenkette in
 * Geraete-ID-Laenge reist weiter, alles andere faellt weg.
 */
export function sanitizeOriginPeerId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : undefined;
}

/** Nur ein sauberer Hop unter dem Deckel darf weiter — sonst `null` (fail-closed). */
function forwardableHop(hop: unknown): number | null {
  return typeof hop === "number" && Number.isInteger(hop) && hop >= 0 && hop < MAX_HOP_COUNT
    ? hop
    : null;
}

export class GossipForwardGate {
  private forwarded = new Set<string>();
  private tokens = GOSSIP_FORWARD_BURST;
  private lastRefillAt: number | null = null;

  /**
   * Liefert den hopCount, mit dem dieser Frame weitergereicht werden darf —
   * oder `null`, wenn nicht weitergeleitet wird. `incomingHop` ist der hopCount
   * des EMPFANGENEN Frames (ein direkter `space-chat-msg` ist Hop 0) und kommt
   * ungeprueft von draussen; nur eine ganze Zahl >= 0 unter MAX_HOP_COUNT
   * passiert. Eine Zahl im Ergebnis verbraucht ein Token und merkt die Nachricht
   * vor — der Aufrufer MUSS dann auch wirklich senden.
   *
   * Aufzurufen erst NACH bestandener Zugangs-Pruefung (`admitToPendingDecrypt`):
   * diese Bremse deckelt die Menge, sie ersetzt die Berechtigungs-Frage nicht.
   */
  nextForwardHop(msg: { id: string; sig?: string }, incomingHop: unknown, now: number): number | null {
    const hop = forwardableHop(incomingHop);
    if (hop === null) return null;
    const key = gossipForwardKey(msg);
    // Zuerst das Gedaechtnis: eine Wiederholung kostet kein Token — sonst
    // koennte ein Replay-Sturm den Eimer leeren und die legitime Weiterleitung
    // mit aushungern.
    if (this.forwarded.has(key)) return null;
    this.refill(now);
    if (this.tokens < 1) return null;
    this.tokens -= 1;
    this.remember(key);
    return hop + 1;
  }

  private refill(now: number): void {
    if (this.lastRefillAt === null) { this.lastRefillAt = now; return; }
    // Rueckwaerts springende Uhr (Zeitzonen-/NTP-Korrektur) darf nicht
    // nachfuellen und den Eimer auch nicht einfrieren: Zeitpunkt mitziehen,
    // Gutschrift nur fuer echt vergangene Zeit.
    const elapsed = now - this.lastRefillAt;
    this.lastRefillAt = now;
    if (elapsed <= 0) return;
    this.tokens = Math.min(
      GOSSIP_FORWARD_BURST,
      this.tokens + (elapsed * GOSSIP_FORWARD_REFILL_PER_SEC) / 1000,
    );
  }

  private remember(key: string): void {
    this.forwarded.add(key);
    if (this.forwarded.size > GOSSIP_FORWARD_MEMORY) {
      const oldest = this.forwarded.keys().next().value; // Set haelt Einfuege-Reihenfolge
      if (oldest !== undefined) this.forwarded.delete(oldest);
    }
  }

  /** Verbleibende Weiterleitungen im Eimer (Diagnose/Test). */
  get tokensLeft(): number {
    return this.tokens;
  }

  /** Zahl der gemerkten Weiterleitungen (Diagnose/Test). */
  get remembered(): number {
    return this.forwarded.size;
  }
}

export class BackfillReceiveLimiter {
  private queued = 0;
  private queuedBytes = 0;
  private chain: Promise<void> = Promise.resolve();

  /** Noch nicht verarbeitete (wartende + laufende) Nachrichten (Diagnose/Test). */
  get pending(): number {
    return this.queued;
  }

  /** Noch nicht verarbeitete Ciphertext-Bytes (Diagnose/Test). */
  get pendingBytes(): number {
    return this.queuedBytes;
  }

  /**
   * Reiht einen Backfill-Batch zur SEQUENZIELLEN Verarbeitung ein (hinter allen
   * bereits eingereihten). `process` wird je Element genau einmal, eines nach dem
   * anderen aufgerufen. `sizeOf` liefert die Puffer-Groesse eines Elements (die
   * Ciphertext-Bytes) fuer den Byte-Deckel. Liefert `false`, wenn Anzahl- ODER
   * Byte-Deckel ueberschritten waere — dann wird der GANZE Batch verworfen (nicht
   * teilweise eingereiht); bei LEERER Schlange wird immer angenommen (Fortschritts-
   * Garantie). Leerer Batch = No-Op (`true`). Ein im `process` geworfener Fehler
   * bricht die Kette nicht ab, und die Kette kann strukturell nicht vergiftet
   * werden (Buchfuehrung im `finally`, terminierender `catch`).
   */
  enqueue<T>(
    batch: readonly T[],
    sizeOf: (item: T) => number,
    process: (item: T) => Promise<void>,
  ): boolean {
    if (batch.length === 0) return true;
    const sizes = batch.map(sizeOf);
    let batchBytes = 0;
    for (const s of sizes) batchBytes += s;
    // Bei leerer Schlange immer annehmen; sonst am Anzahl- ODER Byte-Deckel
    // abweisen. `queued === 0` heisst auch `queuedBytes === 0` (Buchfuehrung
    // haengt zusammen) — die Fortschritts-Garantie greift also byte-seitig mit.
    if (this.queued > 0 &&
        (this.queued + batch.length > BACKFILL_RECV_MAX_QUEUE ||
         this.queuedBytes + batchBytes > BACKFILL_RECV_MAX_QUEUE_BYTES)) {
      return false;
    }
    this.queued += batch.length;
    this.queuedBytes += batchBytes;
    this.chain = this.chain
      .then(async () => {
        for (let i = 0; i < batch.length; i++) {
          try {
            await process(batch[i]);
          } catch {
            // Eine fehlgeschlagene Nachricht darf die Kette nicht abreissen — die
            // naechsten Backfill-Nachrichten muessen trotzdem drankommen.
          } finally {
            // Buchfuehrung IMMER zuruecknehmen, auch bei einem Wurf — sonst
            // leckt der Deckel nach oben und die Schlange bliebe fuer immer
            // "voll" (dauerhaft verklemmter Empfang).
            this.queued--;
            this.queuedBytes -= sizes[i];
          }
        }
      })
      // Sicherheitsnetz: die Kette darf NIE rejecten, sonst ueberspraenge sie
      // alle nachfolgend eingereihten Batches. Der `finally` oben faengt bereits
      // alles; dies deckt selbst einen voellig unerwarteten Wurf ausserhalb der
      // Schleife ab, damit `this.chain` strukturell immer resolved bleibt.
      .catch(() => {});
    return true;
  }
}
