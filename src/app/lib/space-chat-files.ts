/**
 * 870 — Große Dateien im Haus-Chat: gestückelt, wiederaufnehmbar, ohne
 * Größen-Grenze.
 *
 * WAS VORHER WAR: eine Haus-Chat-Datei reiste als EIN Stück in der Nachricht
 * (`fileData` als DataURL, versiegelt im Ciphertext). Damit hing an ihr die
 * ganze Kette der Grenzen — eine JS-Zeichenkette fasst rund 512 MB, der
 * versiegelte Block ist auf 90 MB gedeckelt (`MAX_SEALED_CHARS`), der Relay
 * lässt keinen Frame über 100 MiB durch. Und der Backfill (Verlauf
 * zurückholen) erbte alles davon.
 *
 * WAS JETZT IST: bei einer großen Datei trägt die Nachricht nur noch die
 * Kopfdaten — Name, Art, Größe und den FINGER-ABDRUCK der Bytes
 * (`fileFingerprint`, file-chunk-store). Die Bytes kommen hinterher, Stück für
 * Stück, in eigenen Frames. Eine Nachricht ist dadurch immer klein, egal ob die
 * Datei 3 MB oder 1 TB hat — live wie im Backfill, es ist derselbe Weg.
 *
 * TORRENT-ARTIG heißt hier zweierlei:
 *  1. Wiederaufnahme. Der Empfänger legt die Stücke in ~4-MB-Teilen ab
 *     (`file-chunk-store.ts`) und sagt beim nächsten Anlauf, ab welchem Stück er
 *     weitermachen will. Ein Abbruch bei 900 GB kostet höchstens den letzten
 *     Teil.
 *  2. Jeder darf ausliefern. Wer die Datei hat, kann sie schicken — nicht nur
 *     der Absender. Das ist sicher, weil der Abdruck in der Nachricht steht und
 *     die SIGNATUR DES AUTORS ihn deckt (`canonicalContent`): der Empfänger
 *     rechnet ihn über das Zusammengesetzte neu und vergleicht. Schickt jemand
 *     andere Bytes, fällt es auf und alles fliegt weg. Das Vertrauen hängt an
 *     der Datei, nicht am Ausliefernden.
 *
 * EISERNE REGEL: Der Server bleibt ein blinder Bote. Er bekommt keinen neuen
 * Endpunkt, kein Verzeichnis, keinen Puffer — die Stück-Frames laufen durch
 * dasselbe blinde Weiterleiten wie jede andere Kanal-Nachricht, und jedes Stück
 * ist einzeln versiegelt (Sender-Key bzw. MLS). Er sieht Chiffrat und sonst
 * nichts. Wer ausliefert und wer bekommt, steht zwar im Frame (`senderId`/
 * `targetId`) — das sind Geräte-Ids, die der Relay im selben Raum ohnehin sieht;
 * gespeichert wird davon nichts.
 *
 * WARUM HIER UND NICHT IM BILDSCHIRM: damit der Smoke-Test den echten Pfad
 * prüft und nicht einen Nachbau davon — dieselbe Begründung wie bei
 * `buildBackfillWire` (space-chats.ts).
 */

import { encryptWithSenderKey, decryptWithSenderKey } from "@/app/auth/crypto";
import { loadOwnSenderKey, loadReceivedSenderKey } from "./sender-keys";
import { externalizeMedia, getChatMediaBlob } from "./chat-media";
import { mayAutoFetch } from "./auto-fetch-limit";
import { storageFitBlocker, type StorageFitBlocker } from "./storage-limit";
import { refreshStorageEstimate } from "./storage-persist";
import {
  base64ToBytes,
  beginIncoming,
  appendIncomingChunk,
  chunkCountForSize,
  dropIncoming,
  fileFingerprint,
  finishIncoming,
  incomingNextIndex,
  incomingStoredBytes,
  isIncomingComplete,
  readChunkBase64,
  PART_CHUNKS,
  WIRE_CHUNK_B64,
} from "./file-chunk-store";
import {
  attachSpaceChatMedia,
  findSpaceChatMessage,
  type SpaceChatMessage,
} from "./space-chats";
import { localKey } from "@/app/lib/local-store";
import { houseRoles, houseRolesAct, houseText } from "@/app/lib/core/house-core";
// 4014d (N2, 3642s): the doors, the transfer id, the wanted transfers, the
// consent and whether to fetch by itself run in the core
// (`core/src/cards/house/chat_files.rs`, part `roles` of the start module);
// the transport (lines, timers, buffers, sealing) and the stores' bytes stay here.
function fask<R>(op: string, args: Record<string, unknown>, rules?: Record<string, (...a: never[]) => unknown>): R {
  return houseRoles<R>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])), rules as never);
}
function fact(op: string, args: Record<string, unknown>): void {
  houseRolesAct<unknown>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));
}

import { judgeChannelSender, channelSenderIsOutsider } from "./space-member-gate";

export const FILE_WANT_TYPE = "space-chat-file-want";
export const FILE_CHUNK_TYPE = "space-chat-file-chunk";

/**
 * Ab dieser Größe reist eine Datei gestückelt statt in der Nachricht. Bewusst
 * derselbe Wert, an dem der Medien-Speicher zwischen DataURL und rohen Bytes
 * trennt (`BLOB_MEDIA_MIN_BYTES` in `chat_media_form.rs`): darunter ist der eingespielte Weg schneller
 * und einfacher, darüber wäre die Datei als Zeichenkette ohnehin ein Problem.
 *
 * KEINE OBERGRENZE — das hier ist eine Weiche, keine Schranke.
 */
export const CHUNKED_MIN_BYTES = 8 * 1024 * 1024;

/** Geräte-Ids und Nachrichten-Ids sind kurz — alles darüber ist Müll. */

/**
 * 5201g: the transfer's times and caps are the core's (`chat_files.rs`):
 * 8 s without a chunk asks again, 3 times before it gives up, the same want
 * served once in 2 s (256 remembered), 32 wants waiting, the send buffer
 * paused above 4 MiB until below 1 MiB.
 */
type TransferPolicy = { idleRetryMs: number; maxRetries: number; serveCooldownMs: number; sendHigh: number; sendLow: number };
let transferPolicy: TransferPolicy | null = null;
const policy = (): TransferPolicy => (transferPolicy ??= fask<TransferPolicy>("transferPolicy", {}));

// The send buffer's marks (policy above): without them a 1-TB file fills the
// sender's memory instead of the receiver's store.

/**
 * Sperrzeit für DENSELBEN Wunsch (gleicher Fragender, gleiche Nachricht). Sie
 * bremst eine enge Wiederhol-Schleife, ohne einem Mitglied im Weg zu stehen,
 * das mehrere Dateien nacheinander holt oder eine abgerissene fortsetzt — beides
 * ist der Normalfall beim Kanal-Öffnen.
 *
 * Bewusst NICHT die Backfill-Bremse aus `gossip.ts`: deren Sperrzeit gilt je
 * FRAGENDEM (5 s) und träfe damit genau den Normalfall — die zweite Datei
 * desselben Mitglieds fiele in die Sperre und käme erst über den Nachfrage-
 * Wecker, acht Sekunden später. Hier ist die eigentliche Bremse ohnehin eine
 * andere: es läuft immer nur EINE Auslieferung, mehr als unsere Leitung hergibt
 * kann niemand herausziehen.
 */

/**
 * How many chunks one requester gets in a row while others wait. A `want`
 * frame carries no proof of who sent it (`requesterId` is a payload field), so
 * one member could otherwise keep this device busy with whole-file uploads to
 * made-up targets and starve every real requester. Served in turns of one
 * part (the resume granularity of the receiver), nobody waits longer than one
 * part per other requester.
 */
const SERVE_SLICE_CHUNKS = PART_CHUNKS;

// ── Draht-Formen ────────────────────────────────────────────────────────────

/** Der versiegelte Block eines Stücks — genau eine der beiden Varianten. */
export interface SealedChunk {
  enc?: { algo: "aes-gcm-v1"; iv: string; ct: string };
  mls?: { algo: "mls-rfc9420-v1"; msg: string; epoch: number };
}

export interface FileWantFrame {
  type: typeof FILE_WANT_TYPE;
  channelId: string;
  msgId: string;
  /** Der Abdruck, den der Anfragende erwartet — wer etwas anderes hat, schweigt. */
  fileHash: string;
  /** Ab welchem Stück (Wiederaufnahme-Punkt des Anfragenden). */
  fromIdx: number;
  requesterId: string;
}

export interface FileChunkFrame extends SealedChunk {
  type: typeof FILE_CHUNK_TYPE;
  channelId: string;
  msgId: string;
  /** Für wen — der Relay streut den Frame an alle im Raum. */
  targetId: string;
  /** Wer ausliefert — bestimmt, mit welchem Sender-Key aufgemacht wird. */
  senderId: string;
  idx: number;
}




/**
 * Nimmt einen Wunsch-Frame von DRAUSSEN an — oder verwirft ihn. Dieselbe Linie
 * wie `acceptIncomingWire`: der Kanal wird gebunden (der Frame gehört in den
 * Kanal, aus dessen WS-Raum er kam), jedes Feld wird geprüft, nichts wird
 * übernommen, was nicht in der Form steht.
 */
export function acceptFileWant(raw: unknown, channelId: string): FileWantFrame | null {
  return fask("acceptFileWant", { raw, channelId });
}

/**
 * Nimmt einen Stück-Frame von DRAUSSEN an — oder verwirft ihn. Zusätzlich zur
 * Kanal-Bindung zwei Dinge:
 *  * er muss an MICH gerichtet sein (der Relay streut an alle im Raum),
 *  * der versiegelte Block hat eine Decke. Ohne sie wäre der Stück-Kanal ein
 *    Weg, an jeder Größen-Prüfung des Verlaufs vorbei Speicher zu füllen.
 */
export function acceptFileChunk(raw: unknown, channelId: string, myDeviceId: string): FileChunkFrame | null {
  return fask("acceptFileChunk", { raw, channelId, myDeviceId });
}

// ── Versiegeln und Aufmachen ────────────────────────────────────────────────

/** Was zum Versiegeln gebraucht wird — Sender-Keys ODER MLS, nie Klartext. */
export interface SealContext {
  channelId: string;
  /** Gesetzt, wenn der Raum auf MLS gelockt ist. */
  mlsSpaceId?: string;
  /** Nur für Tests: sonst wird sie beim ersten Stück selbst geholt (gecacht). */
  registrationId?: number;
}

async function mlsRegistration(ctx: SealContext): Promise<number> {
  if (typeof ctx.registrationId === "number") return ctx.registrationId;
  if (!ctx.mlsSpaceId) throw new Error("space_chat_files_no_mls_space");
  const mls = await import("./mls");
  return mls.getMlsRegistrationId(ctx.mlsSpaceId);
}

/**
 * Versiegelt ein Stück. `null` heißt fail-closed: ohne Schlüssel wird nicht
 * ausgeliefert — es geht nie Klartext über den Relay (eiserne Regel, gleiche
 * Linie wie `encryptSpaceChatMessage`).
 */
export async function sealChunk(plain: string, ctx: SealContext): Promise<SealedChunk | null> {
  if (ctx.mlsSpaceId) {
    try {
      const mls = await import("./mls");
      const registrationId = await mlsRegistration(ctx);
      if (!(await mls.hasGroupForSpace(ctx.mlsSpaceId, registrationId))) return null;
      const { messageBytes, epoch } = await mls.encryptApplicationMessage({
        spaceId: ctx.mlsSpaceId,
        registrationId,
        plaintext: plain,
      });
      return { mls: { algo: "mls-rfc9420-v1", msg: mls.bytesToBase64(messageBytes), epoch } };
    } catch {
      return null;
    }
  }
  const own = loadOwnSenderKey(ctx.channelId);
  if (!own) return null;
  try {
    const { iv, ct } = await encryptWithSenderKey(own.keyBase64, plain);
    return { enc: { algo: "aes-gcm-v1", iv, ct } };
  } catch {
    return null;
  }
}

/**
 * Macht ein Stück auf. `null` heißt: nicht lesbar (Schlüssel fehlt, Auth-Tag
 * passt nicht) — der Aufrufer verwirft das Stück. Ein manipuliertes Stück fällt
 * spätestens am Abdruck der ganzen Datei auf.
 */
export async function openChunk(frame: FileChunkFrame, ctx: SealContext): Promise<string | null> {
  if (frame.mls) {
    if (!ctx.mlsSpaceId) return null;
    try {
      const mls = await import("./mls");
      const registrationId = await mlsRegistration(ctx);
      if (!(await mls.hasGroupForSpace(ctx.mlsSpaceId, registrationId))) return null;
      const result = await mls.decryptApplicationMessage({
        spaceId: ctx.mlsSpaceId,
        registrationId,
        encodedMessage: frame.mls.msg,
      });
      return result ? result.plaintext : null;
    } catch {
      return null;
    }
  }
  if (!frame.enc) return null;
  // Der Schlüssel des AUSLIEFERNDEN — nicht der des Autors. Bei einer Datei, die
  // ein anderes Mitglied weitergibt, sind das verschiedene Leute; genau das ist
  // der torrent-artige Teil. Der Rückfall auf den eigenen Schlüssel deckt das
  // eigene Zweitgerät ab (gleiche Überlegung wie in `decryptSpaceChatMessage`).
  const received = loadReceivedSenderKey(frame.senderId, ctx.channelId);
  const keys = [received?.keyBase64, loadOwnSenderKey(ctx.channelId)?.keyBase64].filter(Boolean) as string[];
  for (const key of keys) {
    try {
      return await decryptWithSenderKey(key, frame.enc.iv, frame.enc.ct);
    } catch {
      /* nächster Schlüssel */
    }
  }
  return null;
}

// ── Übertragungs-Kennung ────────────────────────────────────────────────────

/**
 * Die Kennung im Stück-Speicher. Der Kanal steckt mit drin, damit dieselbe
 * Nachrichten-Id in zwei Kanälen nie auf denselben halb gefüllten Topf trifft.
 */
export function fileTransferId(channelId: string, msgId: string): string {
  return fask("fileTransferId", { channelId, msgId });
}

/** Trägt diese Nachricht eine gestückelt reisende Datei? */
export function isChunkedFileMessage(msg: SpaceChatMessage): boolean {
  return fask("isChunkedFileMessage", { msg });
}

/**
 * Wie viel dieser Datei schon auf der Platte liegt (0 = noch gar nichts).
 * Bewusst mit Id und Größe statt der ganzen Nachricht: der Aufrufer ist eine
 * Oberfläche, die sonst bei jedem Neuzeichnen erneut nachsehen müsste.
 */
export function storedBytesFor(channelId: string, msgId: string, fileSize: number): Promise<number> {
  return incomingStoredBytes(fileTransferId(channelId, msgId), fileSize);
}

/**
 * Alle Übertragungen, die dieses Gerät noch WILL — der Schutz vor dem
 * Aufräum-Lauf des Stück-Speichers (`sweepStaleIncoming`).
 *
 * Gewollt heißt: die Nachricht steht noch im Verlauf und ihre Bytes fehlen
 * noch. Aufgegeben ist alles andere — die Nachricht ist aus dem Verlauf
 * gefallen (er hält 500 pro Kanal) oder die Bytes sind längst da. Beides ist
 * der richtige Zeitpunkt zum Wegräumen: ohne die Nachricht fehlt der
 * signatur-gedeckte Abdruck, an dem die Teile geprüft würden — sie wären gar
 * nicht mehr verwendbar.
 *
 * Bewusst als MENGE fertiger Kennungen statt als Prüf-Funktion über eine
 * zerlegte Kennung: `fileTransferId` setzt Kanal und Nachricht mit einem
 * Trennzeichen zusammen, und beide dürfen es theoretisch selbst enthalten —
 * eine Zerlegung wäre eine Fehlerquelle, wo Zusammensetzen eindeutig ist.
 */
export function collectWantedFileTransfers(): Set<string> {
  return new Set(fask<string[]>("collectWantedFileTransfers", {}));
}

// ── Das Ja des Nutzers ──────────────────────────────────────────────────────
//
// Eine Datei über der Selbst-Hol-Schwelle holt sich das Gerät erst, wenn der
// Nutzer sie angetippt hat. Dieses Ja muss den App-Neustart überleben: wer eine
// 2-GB-Datei angetippt, 1,9 GB gezogen und dann die App geschlossen hat, wird
// sonst beim nächsten Öffnen wieder gefragt, als hätte er nie zugestimmt — und
// die Blase sähe aus, als finge alles von vorn an. Ein zweites Mal zu fragen ist
// dann nicht „vorher fragen", sondern Vergessen.
//
// Rein lokal, wie alles hier: das Ja gilt für DIESES Gerät und geht nirgendwo hin.

const CONSENT_KEY = localKey("aregoland_space_file_consent", {
  stays: "device",
  why: "Das Ja zum Herunterladen einer großen Datei gilt nur für DIESES Gerät.",
});
// The newest 200 yeses are kept, each for 30 days (`CONSENT_MAX`, `CONSENT_TTL_MS` in the core).



void CONSENT_KEY;

/** Merkt sich, dass der Nutzer diese Datei haben will. */
export function rememberFileConsent(channelId: string, msgId: string): void {
  fact("rememberFileConsent", { channelId, msgId });
}

/** Zusage abräumen — die Datei ist da (oder soll nicht mehr geholt werden). */
export function forgetFileConsent(channelId: string, msgId: string): void {
  fact("forgetFileConsent", { channelId, msgId });
}

/**
 * Soll dieses Gerät die Bytes von selbst holen?
 *
 * Zwei Gründe, sonst nicht: die Datei bleibt unter der Schwelle, die der Nutzer
 * für dieses Gerät gesetzt hat (`mayAutoFetch`, `auto-fetch-limit.ts` — „nie
 * fragen" eingeschlossen, Voreinstellung 64 MB) — ODER er hat sie schon einmal
 * angefordert. Der zweite Fall ist die Fortsetzung nach einem Abbruch oder
 * App-Neustart.
 *
 * Die Schwelle ist KEINE Zustell-Grenze: eine größere Datei kommt vollständig
 * an, nur eben erst auf Antippen.
 */
export function shouldAutoRequest(channelId: string, msg: SpaceChatMessage): boolean {
  return shouldAutoRequestFrom(channelId, msg, (size) => mayAutoFetch(size));
}

/** {@link shouldAutoRequest} with the device's limit handed in. */
export function shouldAutoRequestFrom(channelId: string, msg: SpaceChatMessage, mayFetch: (size: number) => boolean): boolean {
  return fask("shouldAutoRequestFrom", { channelId, msg }, { mayAutoFetch: (size: number) => mayFetch(size) });
}

// ── Der Verkehr ─────────────────────────────────────────────────────────────

/** Was eine Anforderung braucht — auch als Warteschlangen-Eintrag. */
interface StartArgs {
  msgId: string;
  fileHash: string;
  fileSize: number;
  fileName: string;
  fileMime: string;
  tries: number;
  /**
   * Peers whose bytes failed the whole-file fingerprint in an earlier attempt —
   * their chunks are ignored for the rest of this transfer.
   */
  excluded?: readonly string[];
  /** How often the assembled file failed its fingerprint (bounded by the retries). */
  fingerprintFailures?: number;
}

interface Incoming {
  msgId: string;
  tid: string;
  totalChunks: number;
  fileHash: string;
  fileSize: number;
  fileName: string;
  fileMime: string;
  received: number;
  /**
   * Wer gerade ausliefert — the first peer whose chunk DECRYPTED. Pinned only
   * then: a frame that merely names itself first (any participant sees the
   * `want`) must not lock out the real holder with garbage.
   */
  servingPeer: string | null;
  /** Peers excluded for this transfer (fingerprint failure in an earlier attempt). */
  excluded: Set<string>;
  /** Peers whose chunks were stored in THIS attempt — blamed on a fingerprint failure. */
  contributors: Set<string>;
  fingerprintFailures: number;
  lastChunkAt: number;
  /** Zuletzt gemeldeter ganzer Prozentwert — dämpft die Fortschritts-Meldung. */
  lastPct: number;
  tries: number;
  timer: ReturnType<typeof setTimeout> | null;
  done: boolean;
}

export interface SpaceFileTransportOptions {
  channelId: string;
  myDeviceId: string;
  /** Frame in den WS-Raum des Kanals geben. `false` = Leitung zu. */
  send: (frame: unknown) => boolean;
  /** Füllstand der WS-Sende-Schlange, für die Bremse beim Ausliefern. */
  bufferedAmount?: () => number;
  seal: SealContext;
  onProgress?: (msgId: string, receivedChunks: number, totalChunks: number) => void;
  /** Bytes sind da, geprüft und im Medien-Speicher abgelegt. */
  onComplete?: (msgId: string) => void;
  /** Endgültig nicht bekommen (niemand hat sie, oder sie kamen kaputt an). */
  onFailed?: (msgId: string) => void;
  /**
   * Passt auf dieses Gerät gar nicht — größer als das gesetzte Limit oder als
   * der Platz, den der Browser der App überhaupt gibt. Kein Fehler im Ablauf,
   * sondern eine Tatsache, die dem Nutzer gesagt werden muss.
   */
  onTooBig?: (msgId: string, blocker: StorageFitBlocker) => void;
  /**
   * Nur für Tests: die drei Zeiten kleiner drehen. Im Betrieb gelten die
   * Konstanten oben — ein Test, der auf echte Sekunden warten muss, wird
   * entweder unerträglich langsam oder (schlimmer) gar nicht erst geschrieben.
   */
  timing?: { idleRetryMs?: number; maxRetries?: number; serveCooldownMs?: number };
}

// ── The same file over a line (7197) ────────────────────────────────────────
//
// The bytes of a file also come over the line of its author's device
// (`house-chat-media.ts`), into the same place of the piece store. Only one of
// the two ways writes there: a member who delivers in the open chat goes first,
// a chat that only asks and hears nothing gives way.

const transports = new Set<SpaceFileTransport>();
let lineRuns: (tid: string) => boolean = () => false;

/** Is a member delivering this file in the open chat right now, or is it being put together? */
export const channelTransferServes = (channelId: string, msgId: string): boolean =>
  [...transports].some((t) => t.isFor(channelId) && t.isServed(msgId));

/** The line starts to bring it: the open chat stops asking. */
export function yieldChannelTransfer(channelId: string, msgId: string): void {
  for (const t of transports) if (t.isFor(channelId)) t.cancel(msgId);
}

export function registerLineTransfers(runs: (tid: string) => boolean): void {
  lineRuns = runs;
}
export const lineTransferRuns = (tid: string): boolean => lineRuns(tid);

/**
 * Der Stück-Verkehr eines offenen Kanals: fragt Dateien an, nimmt Stücke
 * entgegen, liefert Stücke aus. Eine Instanz je offenem Kanal; `dispose()`
 * beim Schließen.
 */
export class SpaceFileTransport {
  private readonly opts: SpaceFileTransportOptions;
  private readonly incoming = new Map<string, Incoming>();
  /** Angefangene, noch nicht eingetragene Anforderungen (Doppel-Start-Riegel). */
  private readonly starting = new Set<string>();
  /**
   * Wartende Anforderungen. Es läuft immer nur EINE Übertragung: die Gegenseite
   * liefert ebenfalls nur eine auf einmal aus, mehrere gleichzeitig anzufragen
   * hieße also, dass alle bis auf eine ins Leere laufen und nach ein paar
   * Versuchen aufgeben.
   */
  private readonly queue: StartArgs[] = [];
  /** Läuft gerade eine Auslieferung? Immer nur EINE je Kanal. */
  private serving = false;
  /** Zuletzt bedient: `<requesterId>|<msgId>` → Zeitpunkt (Sperrzeit unten). */
  private readonly servedAt = new Map<string, number>();
  /** Wants that arrived while serving — served in turns (`SERVE_SLICE_CHUNKS`). */
  private readonly wantQueue: FileWantFrame[] = [];
  private disposed = false;
  /** Whole files being checked and stored. */
  private readonly finishing = new Set<string>();

  private readonly idleRetryMs: number;
  private readonly maxRetries: number;
  private readonly serveCooldownMs: number;

  constructor(opts: SpaceFileTransportOptions) {
    this.opts = opts;
    this.idleRetryMs = opts.timing?.idleRetryMs ?? policy().idleRetryMs;
    this.maxRetries = opts.timing?.maxRetries ?? policy().maxRetries;
    this.serveCooldownMs = opts.timing?.serveCooldownMs ?? policy().serveCooldownMs;
    transports.add(this);
  }

  isFor(channelId: string): boolean {
    return this.opts.channelId === channelId;
  }

  /** Pieces came from a member, or all are here (7197). */
  isServed(msgId: string): boolean {
    return this.finishing.has(msgId) || !!this.incoming.get(msgId)?.servingPeer;
  }

  /** Läuft für diese Nachricht gerade eine Übertragung? */
  isRunning(msgId: string): boolean {
    return this.incoming.has(msgId);
  }

  /**
   * Fordert die Bytes einer Nachricht an — oder setzt eine abgebrochene
   * Übertragung fort. Mehrfaches Aufrufen für dieselbe Nachricht ist harmlos.
   */
  async request(msg: SpaceChatMessage): Promise<void> {
    if (!isChunkedFileMessage(msg)) return;
    const args: StartArgs = {
      msgId: msg.id,
      fileHash: msg.fileHash!,
      fileSize: msg.fileSize ?? 0,
      fileName: msg.fileName ?? "",
      fileMime: msg.fileMime ?? "",
      tries: 0,
    };
    // 5201g: one transfer at a time; a request while one runs waits once (the core's).
    const place = fask<string>("transferPlace", {
      busy: this.incoming.size > 0 || this.starting.size > 0,
      known: this.incoming.has(args.msgId) || this.queue.some(q => q.msgId === args.msgId),
    });
    if (place === "skip") return;
    if (place === "queue") {
      this.queue.push(args);
      return;
    }
    await this.start(args);
  }

  /** Holt die nächste wartende Anforderung, sobald nichts mehr läuft. */
  private next(): void {
    if (this.disposed || this.incoming.size > 0 || this.starting.size > 0) return;
    const args = this.queue.shift();
    if (args) void this.start(args);
  }

  /**
   * Starts (or resumes) one transfer. Never rejects: a thrown store or network
   * error ends this transfer with `onFailed` and turns the queue on, instead of
   * an unhandled rejection that leaves the bar standing and the queue stuck.
   */
  private async start(args: StartArgs): Promise<void> {
    try {
      await this.startUnguarded(args);
    } catch (err) {
      console.warn("[space-chat] starting a file transfer failed", { msgId: args.msgId, err });
      this.starting.delete(args.msgId);
      const entry = this.incoming.get(args.msgId);
      if (entry) {
        entry.done = true;
        if (entry.timer) clearTimeout(entry.timer);
        this.incoming.delete(args.msgId);
      }
      if (!this.disposed) this.opts.onFailed?.(args.msgId);
      this.next();
    }
  }

  private async startUnguarded(args: StartArgs): Promise<void> {
    if (this.disposed) return;
    // Der zweite Riegel neben `incoming`: zwischen dem Blick und dem Eintragen
    // liegt ein `await` auf den Stück-Speicher, in dem ein zweiter Aufruf
    // durchkäme — und zwei Übertragungen auf denselben Topf rissen ihn.
    if (this.incoming.has(args.msgId) || this.starting.has(args.msgId)) {
      this.next(); // schon unterwegs — die Warteschlange trotzdem weiterdrehen
      return;
    }
    // 7197: it is on its way over the line of its author's device.
    if (lineRuns(fileTransferId(this.opts.channelId, args.msgId))) {
      this.next();
      return;
    }
    this.starting.add(args.msgId);
    // Passt sie hier überhaupt hin? Eine Datei, die größer ist als die
    // Obergrenze dieses Geräts, kann NIE fertig werden. Sie trotzdem zu
    // beginnen hieße: die App räumt Platz frei — am Ende bis hin zum
    // Verkleinern behaltener Fotos — und zwar für nichts. Fortschritt ist
    // billiger als Inhalt, aber unmöglicher Fortschritt ist gar nichts wert.
    //
    // Erst den Schätz-Stand frisch ziehen: die zugeteilte Menge wächst mit der
    // Nutzung, eine alte Zahl könnte eine Datei fälschlich abweisen.
    await refreshStorageEstimate().catch(() => {});
    const blocker = storageFitBlocker(args.fileSize);
    if (blocker) {
      this.starting.delete(args.msgId);
      this.opts.onTooBig?.(args.msgId, blocker);
      this.next();
      return;
    }
    const totalChunks = chunkCountForSize(args.fileSize);
    const tid = fileTransferId(this.opts.channelId, args.msgId);
    let fromIdx: number;
    try {
      // Der Wiederaufnahme-Punkt: was von einem früheren Anlauf abgelegt ist,
      // wird nicht noch einmal geholt.
      fromIdx = await beginIncoming({
        tid,
        fileName: args.fileName,
        fileMime: args.fileMime,
        size: args.fileSize,
        totalChunks,
      });
    } catch {
      // Stück-Speicher nicht zu öffnen: diese Datei kommt nicht, aber die
      // Warteschlange darf daran nicht hängen bleiben.
      this.starting.delete(args.msgId);
      this.opts.onFailed?.(args.msgId);
      this.next();
      return;
    }
    this.starting.delete(args.msgId);
    if (this.disposed) return;
    const entry: Incoming = {
      msgId: args.msgId,
      tid,
      totalChunks,
      fileHash: args.fileHash,
      fileSize: args.fileSize,
      fileName: args.fileName,
      fileMime: args.fileMime,
      received: fromIdx,
      servingPeer: null,
      excluded: new Set(args.excluded ?? []),
      contributors: new Set(),
      fingerprintFailures: args.fingerprintFailures ?? 0,
      lastChunkAt: Date.now(),
      lastPct: -1,
      tries: args.tries,
      timer: null,
      done: false,
    };
    this.incoming.set(args.msgId, entry);
    this.report(entry, true);
    // Eine leere Datei (oder eine, die schon vollständig abgelegt war) braucht
    // kein einziges Stück mehr — direkt abschließen.
    if (fromIdx >= totalChunks) {
      await this.complete(entry);
      return;
    }
    this.ask(entry);
  }

  /** Bricht die Übertragung ab; die abgelegten Teile bleiben für später liegen. */
  cancel(msgId: string): void {
    const queued = this.queue.findIndex(q => q.msgId === msgId);
    if (queued >= 0) this.queue.splice(queued, 1);
    const entry = this.incoming.get(msgId);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    this.incoming.delete(msgId);
    this.next();
  }

  dispose(): void {
    this.disposed = true;
    transports.delete(this);
    this.wantQueue.length = 0;
    for (const entry of this.incoming.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    this.incoming.clear();
    this.starting.clear();
    this.queue.length = 0;
  }

  private ask(entry: Incoming): void {
    if (this.disposed || entry.done) return;
    // Der Wiederaufnahme-Punkt kommt aus dem Stück-Speicher, nicht aus der
    // höchsten angekommenen Nummer: Stücke können sich überholen, dann läge
    // eine höhere schon da, während eine niedrigere noch fehlt — mit ihr zu
    // fragen überspränge die Lücke.
    const fromIdx = incomingNextIndex(entry.tid) ?? entry.received;
    const want: FileWantFrame = {
      type: FILE_WANT_TYPE,
      channelId: this.opts.channelId,
      msgId: entry.msgId,
      fileHash: entry.fileHash,
      fromIdx,
      requesterId: this.opts.myDeviceId,
    };
    if (!this.opts.send(want)) {
      this.fail(entry);
      return;
    }
    this.armRetry(entry);
  }

  /**
   * Der Nachfrage-Wecker. Er schlägt nur an, wenn seit dem Stellen WIRKLICH
   * nichts kam — bei einer laufenden Übertragung wird er nur neu gestellt.
   * Sonst würfe jede Nachfrage den angefangenen Teil weg (Wiederaufnahme setzt
   * an der Teil-Grenze auf), und eine langsame Leitung käme nie ans Ziel.
   */
  private armRetry(entry: Incoming): void {
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      if (this.disposed || entry.done) return;
      // 5201g: re-arm while chunks come, else one more try up to the last (the core's).
      const idle = fask<{ action: string; tries: number }>("transferIdle", {
        sinceChunk: Date.now() - entry.lastChunkAt, idleMs: this.idleRetryMs, tries: entry.tries, max: this.maxRetries,
      });
      if (idle.action === "rearm") {
        this.armRetry(entry);
        return;
      }
      entry.tries = idle.tries;
      if (idle.action === "fail") {
        this.fail(entry);
        return;
      }
      // Der bisherige Ausliefernde ist weg — der Nächste darf.
      entry.servingPeer = null;
      this.ask(entry);
    }, this.idleRetryMs);
  }

  /**
   * Meldet den Stand — aber nur, wenn sich der ganze Prozentwert geändert hat.
   * Ohne diese Dämpfung löste jedes einzelne Stück eine Oberflächen-Aktualisierung
   * aus; bei einer großen Datei sind das Millionen für einen Balken, der sich
   * hundertmal bewegt.
   */
  private report(entry: Incoming, force: boolean): void {
    if (!this.opts.onProgress) return;
    // 5201g: only when the whole percent changed (the core's).
    const r = fask<{ report: boolean; done: number; pct: number }>("transferReport", {
      received: entry.received, total: entry.totalChunks, lastPct: entry.lastPct, force,
    });
    if (!r.report) return;
    entry.lastPct = r.pct;
    this.opts.onProgress(entry.msgId, r.done, entry.totalChunks);
  }

  private fail(entry: Incoming): void {
    entry.done = true;
    if (entry.timer) clearTimeout(entry.timer);
    this.incoming.delete(entry.msgId);
    this.opts.onFailed?.(entry.msgId);
    this.next();
  }

  /** The args to start this transfer again (same exclusions, same counters). */
  private restartArgs(entry: Incoming, tries: number): StartArgs {
    return {
      msgId: entry.msgId,
      fileHash: entry.fileHash,
      fileSize: entry.fileSize,
      fileName: entry.fileName,
      fileMime: entry.fileMime,
      tries,
      excluded: [...entry.excluded],
      fingerprintFailures: entry.fingerprintFailures,
    };
  }

  /**
   * Ein Stück ist angekommen. Never rejects: a failing chunk store (IndexedDB
   * quota, closed database) ends this transfer with `onFailed` and turns the
   * queue on — the call site can drop the promise.
   */
  async handleChunk(frame: FileChunkFrame): Promise<void> {
    if (this.disposed) return;
    const entry = this.incoming.get(frame.msgId);
    if (!entry || entry.done) return;
    try {
      await this.takeChunk(entry, frame);
    } catch (err) {
      console.warn("[space-chat] receiving a file chunk failed", { msgId: entry.msgId, err });
      if (this.incoming.get(entry.msgId) === entry && !entry.done) this.fail(entry);
    }
  }

  private async takeChunk(entry: Incoming, frame: FileChunkFrame): Promise<void> {
    // 5201g (the core's): not from a peer whose bytes already failed this
    // file's fingerprint; once a peer is pinned, only it (two streams would
    // mix); only a member of the channel's house (same gate as messages).
    if (!fask<boolean>("transferChunkGate", {
      excluded: entry.excluded.has(frame.senderId), pinned: entry.servingPeer, sender: frame.senderId,
      outsider: channelSenderIsOutsider(judgeChannelSender(this.opts.channelId, frame.senderId)),
    })) return;
    const plain = await openChunk(frame, this.opts.seal);
    if (plain === null) return;
    // Larger than a chunk can be (the core's).
    if (!fask<boolean>("transferChunkBody", { length: plain.length, max: WIRE_CHUNK_B64 })) return;
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(plain);
    } catch {
      return;
    }
    if (this.disposed || entry.done || this.incoming.get(entry.msgId) !== entry) return;
    // Pin only NOW: this peer's chunk opened under a channel key. A peer that
    // answered first with garbage never gets here and locks nobody out.
    const pin = fask<{ take: boolean; pin: string | null }>("transferPin", { pinned: entry.servingPeer, sender: frame.senderId });
    if (!pin.take) return;
    entry.servingPeer = pin.pin;
    // Der abgelegte Stand VOR diesem Stück — lückenlos, nicht die höchste
    // angekommene Nummer (die Teil-Grenze darunter).
    const storedBefore = incomingNextIndex(entry.tid) ?? entry.received;
    const ok = await appendIncomingChunk(entry.tid, frame.idx, bytes);
    if (this.disposed || entry.done) return;
    if (!ok) {
      // Gerissen (zu große Lücke) — der nächste Anlauf setzt am letzten
      // abgelegten Teil auf. Genau dafür ist die Ablage da.
      const tries = entry.tries + 1;
      if (entry.timer) clearTimeout(entry.timer);
      entry.done = true;
      this.incoming.delete(entry.msgId);
      if (fask<string>("transferGap", { tries, max: this.maxRetries }) === "fail") {
        this.opts.onFailed?.(entry.msgId);
        this.next();
        return;
      }
      await this.start(this.restartArgs(entry, tries));
      return;
    }
    entry.contributors.add(frame.senderId);
    entry.lastChunkAt = Date.now();
    if (frame.idx >= entry.received) entry.received = frame.idx + 1;
    const storedAfter = incomingNextIndex(entry.tid) ?? entry.received;
    // Es ging voran: die Nachfrage-Versuche zählen je Stockung, nicht über die
    // ganze Übertragung. Sonst risse eine lange Datei an der vierten kurzen
    // Stockung irgendwo auf dem Weg, obwohl jede davon sich selbst erholt hat
    // (2490d: unter Last riss so die erste Übertragung bei 341 von 406).
    if (storedAfter > storedBefore) entry.tries = 0;
    // An der Teil-Grenze noch einmal hinsehen: der Nutzer kann sein Limit
    // mitten in der Übertragung heruntersetzen. Dann ist sie ab sofort
    // unmöglich und muss anhalten, statt weiter Platz zu fressen, den der
    // Druck-Lauf hinterher anderen wegnimmt. Nur an der Grenze, nicht je Stück:
    // die Zahlen stehen im Speicher, aber millionenfach fragen kostet trotzdem.
    // Die Grenze zählt, wenn DIESES Stück sie im Speicher überschritten hat —
    // nicht `received`: Stücke überholen sich (das Entschlüsseln endet nicht in
    // Reihenfolge), dann sprang `received` über die Grenze, ohne je genau auf
    // ihr zu stehen, und die Prüfung fiel aus. Wer die Grenze überschreitet,
    // hat den Teil auch abgelegt (`appendIncomingChunk` wartet darauf).
    if (fask<boolean>("transferPartCrossed", { before: storedBefore, after: storedAfter, part: PART_CHUNKS })) {
      const nowBlocked = storageFitBlocker(entry.fileSize);
      if (nowBlocked) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.done = true;
        this.incoming.delete(entry.msgId);
        this.opts.onTooBig?.(entry.msgId, nowBlocked);
        this.next();
        return;
      }
    }
    this.report(entry, false);
    if (isIncomingComplete(entry.tid)) {
      await this.complete(entry);
    }
    // Kein Neustellen des Weckers hier: er läuft schon und stellt sich selbst
    // neu, solange `lastChunkAt` frisch ist. Ihn je Stück neu zu stellen wären
    // bei einer 1-TB-Datei hundert Millionen Timer-Wechsel für nichts.
  }

  /**
   * Alle Stücke da: zusammensetzen, gegen den signatur-gedeckten Abdruck
   * prüfen und erst dann ablegen. Passt der Abdruck nicht, fliegt ALLES weg —
   * dann hat jemand andere Bytes geschickt, als der Autor unterschrieben hat.
   */
  private async complete(entry: Incoming): Promise<void> {
    entry.done = true;
    if (entry.timer) clearTimeout(entry.timer);
    this.incoming.delete(entry.msgId);
    this.finishing.add(entry.msgId);
    try {
      await this.completeUnguarded(entry);
    } catch (err) {
      // Assembling, hashing or storing threw (IndexedDB quota, closed store).
      // Without this the bar stood at 100 % and the queue never moved again.
      console.warn("[space-chat] finishing a received file failed", { msgId: entry.msgId, err });
      this.opts.onFailed?.(entry.msgId);
      this.next();
    } finally {
      this.finishing.delete(entry.msgId);
    }
  }

  private async completeUnguarded(entry: Incoming): Promise<void> {
    const blob = await finishIncoming(entry.tid);
    if (!blob) {
      this.opts.onFailed?.(entry.msgId);
      this.next();
      return;
    }
    const fingerprint = await fileFingerprint(blob);
    if (fingerprint !== entry.fileHash) {
      console.warn("[space-chat] discarding received file — fingerprint mismatch", {
        msgId: entry.msgId,
      });
      await dropIncoming(entry.tid);
      // Somebody delivered other bytes than the author signed. The peers that
      // delivered in this attempt are not heard again for this file, and the
      // next attempt asks the room afresh — another holder can answer.
      const failures = entry.fingerprintFailures + 1;
      if (fask<string>("transferFingerprint", { failures, max: this.maxRetries, disposed: this.disposed }) === "restart") {
        for (const peer of entry.contributors) entry.excluded.add(peer);
        entry.fingerprintFailures = failures;
        await this.start(this.restartArgs(entry, 0));
        return;
      }
      this.opts.onFailed?.(entry.msgId);
      this.next();
      return;
    }
    // 3425bh: the parts go only after the media store holds the bytes — the
    // assembled blob reads from them in WebKit (`finishIncoming`).
    let stored: boolean;
    try {
      stored = await this.store(entry, blob);
    } finally {
      await dropIncoming(entry.tid);
    }
    if (!stored) {
      this.opts.onFailed?.(entry.msgId);
      this.next();
      return;
    }
    forgetFileConsent(this.opts.channelId, entry.msgId);
    this.opts.onComplete?.(entry.msgId);
    this.next();
  }

  /** Bytes in den Medien-Speicher und den Verweis an die Nachricht. */
  private async store(entry: Incoming, blob: Blob): Promise<boolean> {
    const msg = findSpaceChatMessage(this.opts.channelId, entry.msgId);
    if (!msg) return false;
    const carrier: { type?: string; fileBlob?: Blob; fileMime?: string; mediaId?: string } = {
      type: msg.type,
      fileBlob: blob,
      fileMime: msg.fileMime,
    };
    const withBytes = await externalizeMedia(carrier, "space");
    if (!withBytes.mediaId) return false;
    return attachSpaceChatMedia(this.opts.channelId, entry.msgId, withBytes.mediaId);
  }

  /**
   * Jemand fragt nach einer Datei. Ausgeliefert wird nur, was
   *  * wirklich im eigenen Verlauf dieses Kanals steht,
   *  * denselben Abdruck trägt, den der Fragende erwartet, und
   *  * als Bytes auf diesem Gerät liegt.
   *
   * Sonst wird geschwiegen. Kein „gibt es nicht"-Frame: eine Antwort auf jede
   * Frage wäre ein Weg, das Vorhandensein einer Datei abzufragen, und der
   * Fragende hat ohnehin seinen eigenen Wecker.
   *
   * Immer nur EINE Auslieferung gleichzeitig. Ein zweiter Wunsch, während eine
   * 1-TB-Datei läuft, wird übergangen — der Fragende bekommt sie von einem
   * anderen Mitglied oder fragt später erneut.
   */
  async handleWant(frame: FileWantFrame): Promise<void> {
    if (this.disposed) return;
    // 5201g (the core's): never this device's own want, only members of the
    // channel's house. `requesterId` is a payload field nobody authenticates —
    // this keeps made-up and removed ids out; the turns below keep a member
    // with forged ids from starving the others.
    if (frame.requesterId === this.opts.myDeviceId) return; // eigener Wunsch — before the house gate is asked
    if (!fask<boolean>("transferWantGate", {
      requester: frame.requesterId, me: this.opts.myDeviceId,
      outsider: channelSenderIsOutsider(judgeChannelSender(this.opts.channelId, frame.requesterId)),
    })) return;
    // `requesterId` ist ein reines Payload-Feld (der Relay prüft keinen
    // Absender), taugt also nur als Dämpfung — die harte Grenze ist das EINE
    // gleichzeitige Ausliefern darüber, in Runden je Fragendem. The cooldown
    // also applies to wants that only get queued.
    if (!this.mayServe(frame)) return;
    if (this.serving) {
      this.enqueueWant(frame);
      return;
    }
    // Sperre VOR dem ersten `await`: alles danach ist asynchron, und zwei
    // Wünsche im selben Zug lieferten sonst beide aus.
    this.serving = true;
    try {
      let current: FileWantFrame | undefined = frame;
      while (current && !this.disposed) {
        const rest = await this.serveSlice(current);
        if (rest) this.enqueueWant(rest, true);
        current = this.wantQueue.shift();
      }
    } finally {
      this.serving = false;
    }
  }

  /**
   * Keeps a want for later. The same requester and file keep ONE place (the
   * newest resume point wins); a full queue drops its oldest entry.
   */
  private enqueueWant(frame: FileWantFrame, continuation = false): void {
    // 5201g: where it goes is the core's — a fresh ask of the requester itself
    // is the better resume point than our own continuation.
    const place = fask<{ replace: number | null; push: boolean; dropOldest: boolean }>("transferWantPlace", {
      queue: this.wantQueue.map(w => [w.requesterId, w.msgId]), requester: frame.requesterId, msgId: frame.msgId, continuation,
    });
    if (place.replace !== null) this.wantQueue[place.replace] = frame;
    if (!place.push) return;
    if (place.dropOldest) this.wantQueue.shift();
    this.wantQueue.push(frame);
  }

  /**
   * Serves one turn: up to `SERVE_SLICE_CHUNKS` chunks, or all of them when
   * nobody else waits. Returns the remainder as a want when the turn ended
   * with chunks left, `null` when done or not servable.
   */
  private async serveSlice(frame: FileWantFrame): Promise<FileWantFrame | null> {
    try {
      const msg = findSpaceChatMessage(this.opts.channelId, frame.msgId);
      // 5201g: the history's message with this fingerprint and its bytes (the core's).
      if (!msg || !fask<boolean>("transferServe", { msg, fileHash: frame.fileHash })) return null;
      const blob = await getChatMediaBlob(msg.mediaId as string);
      if (!blob || this.disposed) return null;
      const totalChunks = chunkCountForSize(blob.size);
      if (frame.fromIdx >= totalChunks) return null;
      const nextIdx = await this.streamTo(frame, blob, totalChunks);
      if (nextIdx === null || nextIdx >= totalChunks) return null;
      return { ...frame, fromIdx: nextIdx };
    } catch {
      /* Leitung weg oder Schlüssel fehlt — der Fragende versucht es erneut. */
      return null;
    }
  }

  /** Sperrzeit für denselben Wunsch — the core's `transferCooldown` (5201g). */
  private mayServe(frame: FileWantFrame): boolean {
    const key = `${frame.requesterId}|${frame.msgId}`;
    const now = Date.now();
    // 5201g: the cooldown and the memory's cap are the core's; the oldest key
    // goes (the Map keeps insertion order) so made-up ids cannot fill it.
    const gate = fask<{ serve: boolean; evict: boolean }>("transferCooldown", {
      last: this.servedAt.get(key), now, cooldown: this.serveCooldownMs, size: this.servedAt.size, known: this.servedAt.has(key),
    });
    if (!gate.serve) return false;
    if (gate.evict) {
      const oldest = this.servedAt.keys().next().value;
      if (oldest !== undefined) this.servedAt.delete(oldest);
    }
    this.servedAt.set(key, now);
    return true;
  }

  /**
   * Streams from `frame.fromIdx`. Returns the next index still to send when
   * the turn ended because others wait, `null` when it stopped for good
   * (done, line closed, no key).
   */
  private async streamTo(frame: FileWantFrame, blob: Blob, totalChunks: number): Promise<number | null> {
    for (let idx = frame.fromIdx; idx < totalChunks; idx++) {
      if (this.disposed) return null;
      if (fask<boolean>("transferTurnEnds", { idx, from: frame.fromIdx, slice: SERVE_SLICE_CHUNKS, waiting: this.wantQueue.length > 0 })) return idx;
      const data = await readChunkBase64(blob, idx);
      const sealed = await sealChunk(data, this.opts.seal);
      if (!sealed) return null; // fail-closed: ohne Schlüssel kein Klartext
      const chunk: FileChunkFrame = {
        type: FILE_CHUNK_TYPE,
        channelId: this.opts.channelId,
        msgId: frame.msgId,
        targetId: frame.requesterId,
        senderId: this.opts.myDeviceId,
        idx,
        ...sealed,
      };
      if (!this.opts.send(chunk)) return null;
      await this.waitForDrain();
    }
    return null;
  }

  /** Bremse: erst weiterschicken, wenn die Sende-Schlange wieder abgeflossen ist. */
  private async waitForDrain(): Promise<void> {
    const buffered = this.opts.bufferedAmount;
    const { sendHigh, sendLow } = policy();
    if (!buffered || buffered() < sendHigh) return;
    for (let i = 0; i < 600; i++) {
      if (this.disposed) return;
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
      if (buffered() < sendLow) return;
    }
  }
}
