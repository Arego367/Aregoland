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

function loadVersions(): Record<string, SpaceVersionMeta> {
  try {
    return JSON.parse(localStorage.getItem(VERSION_KEY) ?? "{}");
  } catch {
    return {};
  }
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
}

export function buildDigest(
  channelId: string,
  messages: { id: string; timestamp: string }[],
  requesterId: string,
): ChatDigest {
  const last = messages.length > 0 ? messages[messages.length - 1] : null;
  return {
    channelId,
    lastMessageId: last?.id ?? null,
    lastMessageTimestamp: last?.timestamp ?? null,
    messageCount: messages.length,
    requesterId,
  };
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
