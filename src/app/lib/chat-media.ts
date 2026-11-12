/**
 * Chat-Medien — Bilder, Videos, Sprachnachrichten und Anhänge der Chats.
 *
 * IndexedDB statt localStorage, aus demselben Grund wie beim Tagebuch
 * (`diary-media.ts`): Medien sprengen das ~5-MB-Limit. Vorher steckten sie als
 * Base64 IN der Nachricht — ein einziges Foto konnte damit den gesamten
 * Verlauf-Speicher eines Raums füllen, und `saveHistory` scheiterte still am
 * Quota. Die Nachricht hält jetzt nur noch die Medien-Id (`mediaId`) und bleibt
 * klein; die Bytes liegen hier.
 *
 * WIRE-FORMAT BLEIBT UNBERÜHRT: Was zwischen Geräten läuft — die P2P-Datei-
 * Chunks und der signierte/verschlüsselte Haus-Chat-Payload — trägt weiterhin
 * `fileData`. Getrennt wird erst an der Speicher-Grenze (`saveHistory`,
 * `saveSpaceChatMessage`). Sonst wäre der `contentHash` der Haus-Chat-Signatur
 * eine andere Zahl und Geräte mit unterschiedlichem Stand könnten sich
 * gegenseitig nicht mehr verifizieren.
 *
 * Eiserne Regel: Nichts davon geht je an einen SERVER — kein Upload, kein
 * Index, keine Liste. Die EIGENE CLOUD des Nutzers ist kein Server in diesem
 * Sinne: dorthin sichert er seine Chat-Medien, wenn er es will
 * (`chatMediaBinarySource`, unten) — client-direkt und auf diesem Gerät
 * verschlüsselt, abwählbar über die Kachel-Zeile „Menschen" im Sicherungs-Umfang.
 */

import type { BinarySource, BinaryMediaKind } from "@/app/lib/cloud-backup-engine";
import type { CloudBackupCategoryId } from "@/app/lib/cloud-backup-scope";
import { makePreviewFromDataUrl, makePreview, dataUrlToBlob, shouldMakePreview } from "@/app/lib/media-preview";
import { mayReplaceOriginalWithPreview } from "@/app/lib/media-reduce-consent";
import { bytesToBase64 } from "@/app/lib/file-chunk-store";
import { logDiag } from "@/app/lib/diagnostics";
import { sealText, openText, sealBlob, openBlob, isSealedBytes, type SealedBytes } from "@/app/lib/media-at-rest";
import { writeLocal, writeLocalBackground, localKey, movedLocalKey, localStorageKeys, readLocal } from "@/app/lib/local-store";

/**
 * Ab welcher Größe ein Medium roh als Blob liegt statt als DataURL.
 *
 * Unterhalb bleibt alles beim bewährten Weg: DataURL, Spiegelbild-Reduzierung,
 * Sicherung als Text, Geräte-Spiegel mit Bytes. Der Blob-Weg ist NUR für das
 * gedacht, was als Zeichenkette gar nicht mehr geht — sonst würde ein Foto von
 * 200 KB ohne Not durch einen zweiten Apparat laufen.
 *
 * 8 MiB: deutlich über allem, was Kamera und Sprachaufnahme erzeugen, und weit
 * unter der Zeichenketten-Grenze — dazwischen ist der alte Weg unbedenklich.
 */
export const BLOB_MEDIA_MIN_BYTES = 8 * 1024 * 1024;

/** Rohe Bytes zu einer DataURL — nur für Medien unter {@link BLOB_MEDIA_MIN_BYTES}. */
async function blobToDataUrl(blob: Blob, mime?: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return `data:${mime || blob.type || "application/octet-stream"};base64,${bytesToBase64(bytes)}`;
}

const DB_NAME = "aregoland-chat-media";
const STORE = "media";
/** 1: Store mit `storedAt`-Index — Auflisten ohne Laden der Medien-Bytes. */
const DB_VERSION = 1;

/**
 * `photo` deckt Bilder UND Videos ab — der Nutzer sieht dafür einen Schalter
 * („Fotos & Videos"), also ist es hier auch eine Einheit. `voice` ist die
 * aufgenommene Sprachnachricht, `file` jeder sonstige Anhang (PDF, ZIP …).
 * Ein angehängtes MP3 ist `file`, keine `voice`: der Unterschied kommt vom
 * Nachrichten-Typ, nicht vom MIME — darum wird `kind` beim Ablegen gesetzt und
 * nicht geraten.
 */
export type ChatMediaKind = BinaryMediaKind;

/**
 * Woher das Medium stammt — und damit, zu WELCHER Kachel es gehört: ein Bild aus
 * einem 1:1-Chat hängt an „Menschen", eines aus einem Haus-Chat an „Haus". Ohne
 * diese Trennung würde ein Nutzer, der „Haus" abwählt, seine Haus-Bilder
 * trotzdem sichern — „Sichern Haus heißt alles was da drin ist" wäre gelogen.
 * Beide liegen im selben Speicher; getrennt wird über den Index.
 */
export type ChatMediaOrigin = "direct" | "space";

/** Ein Medium einer Chat-Nachricht. `id` ist der Primärschlüssel. */
export interface ChatMedia {
  id: string;
  kind: ChatMediaKind;
  origin: ChatMediaOrigin;
  /**
   * Vollständige DataURL (`data:<mime>;base64,…`) — der MIME steckt im Kopf.
   * LEER (`""`) auf einem „nur Vorschau"-Gerät (Aufgabe 851, Stufe 2): das
   * Volloriginal wurde aufs `preview`-Spiegelbild reduziert und liegt an einem
   * erreichbaren Behalten-Ort (eigene Cloud). „Original laden" holt es zurück.
   *
   * Auch LEER bei einem großen Medium: dann liegen die Bytes roh in {@link blob}
   * (siehe dort) und `mime` sagt, was es ist.
   */
  dataUrl: string;
  /**
   * ROHE Bytes statt DataURL — der Weg für große Dateien/Medien.
   *
   * Eine DataURL ist eine Zeichenkette: sie muss als Ganzes in den
   * Arbeitsspeicher, fasst rund 512 MB und bläht die Bytes um ein Drittel auf.
   * Damit war jede Datei jenseits einiger hundert MB unmöglich, ohne dass
   * irgendwo eine Grenze stand. Ein Blob liegt beim Browser auf der Platte, wird
   * nie am Stück in den Speicher gelesen und hat keine Größen-Grenze — er kommt
   * gestückelt an (`file-chunk-store.ts`) und geht gestückelt wieder raus.
   *
   * Gesetzt ⟹ `dataUrl === ""`. Angezeigt wird über eine Objekt-Adresse
   * (`URL.createObjectURL`), die genauso in ein `<img src>` oder einen
   * Download-Verweis passt wie die frühere DataURL.
   */
  blob?: Blob;
  /** MIME der {@link blob}-Bytes (bei der DataURL steckt er in deren Kopf). */
  mime?: string;
  /**
   * Kleines Spiegelbild (verkleinerte JPEG-DataURL, {@link makePreviewFromDataUrl}) —
   * nur bei großen Foto/Video-Medien und nur auf einem reduzierten Gerät gesetzt.
   * ZUSÄTZLICH zum Original, ersetzt es nie: das signatur-relevante `dataUrl`
   * bleibt unangetastet (der `contentHash` der Nachricht hasht die Original-Bytes).
   */
  preview?: string;
  storedAt: string;
}

/** Zu welcher Sicherungs-Kategorie gehört eine Herkunft (für den Cloud-Rückholweg). */
function categoryForOrigin(origin: ChatMediaOrigin): CloudBackupCategoryId {
  return origin === "direct" ? "chatMedia" : "spaceChatMedia";
}

// ── At rest: sealed, not plaintext (2943 I) ─────────────────────────────────
//
// What lies in the store is a {@link StoredChatMedia}: `id`, `kind`, `origin`
// and `storedAt` stay readable (they ARE the index — the backup engine lists
// media by key cursor without opening a single record), everything that is
// the medium itself (DataURL, preview, MIME, raw bytes) is sealed with the
// device's non-extractable at-rest key (`media-at-rest.ts`). Every reader goes
// through {@link getChatMedia}, which opens it — so backup, export, retrieval
// and display get plaintext exactly as before.
//
// Records written before 2943 are plaintext; they are read as they are and
// re-written sealed in the background on first read ({@link resealLegacy}).

/** Sealed part of a stored record. */
interface SealedChatMedia {
  v: 1;
  /** JSON `{ dataUrl, mime, preview }`. */
  head: SealedBytes;
  /** Raw bytes of a large medium, segment-sealed (`sealBlob`). */
  blob?: Blob;
  /** Plaintext size as {@link sumChatMediaBytes} counts it — without opening. */
  bytes: number;
}

/** A record as it lies in IndexedDB: sealed (`sealed` set) or legacy plaintext. */
type StoredChatMedia =
  Pick<ChatMedia, "id" | "kind" | "origin" | "storedAt">
  & Partial<Omit<ChatMedia, "id" | "kind" | "origin" | "storedAt">>
  & { sealed?: SealedChatMedia };

const aadOf = (id: string, part: "head" | "blob") => `aregoland-chat-media|${id}|${part}`;

function plainBytesOf(m: Pick<ChatMedia, "blob" | "dataUrl">): number {
  return m.blob ? m.blob.size : new Blob([m.dataUrl ?? ""]).size;
}

async function sealChatMedia(m: ChatMedia): Promise<StoredChatMedia> {
  const head = await sealText(
    JSON.stringify({ dataUrl: m.dataUrl, mime: m.mime, preview: m.preview }),
    aadOf(m.id, "head"),
  );
  const sealed: SealedChatMedia = { v: 1, head, bytes: plainBytesOf(m) };
  if (m.blob) sealed.blob = await sealBlob(m.blob, aadOf(m.id, "blob"));
  return { id: m.id, kind: m.kind, origin: m.origin, storedAt: m.storedAt, sealed };
}

/**
 * Open a stored record. `null` when it cannot be opened (at-rest key lost,
 * record tampered with): that reads as "not here", and the retrieval path
 * fetches the medium again — never a half-open medium.
 */
async function openChatMedia(r: StoredChatMedia): Promise<ChatMedia | null> {
  if (!r.sealed) {
    // Legacy plaintext record.
    return { ...r, dataUrl: r.dataUrl ?? "" } as ChatMedia;
  }
  try {
    if (!isSealedBytes(r.sealed.head)) return null;
    const head = JSON.parse(await openText(r.sealed.head, aadOf(r.id, "head"))) as {
      dataUrl?: string; mime?: string; preview?: string;
    };
    const out: ChatMedia = {
      id: r.id, kind: r.kind, origin: r.origin, storedAt: r.storedAt,
      dataUrl: head.dataUrl ?? "",
    };
    if (head.mime !== undefined) out.mime = head.mime;
    if (head.preview !== undefined) out.preview = head.preview;
    if (r.sealed.blob) {
      out.blob = await openBlob(r.sealed.blob, aadOf(r.id, "blob"), head.mime || "application/octet-stream");
    }
    return out;
  } catch (err) {
    console.warn("[chat-media] sealed record could not be opened", r.id, err);
    return null;
  }
}

/**
 * N4 (cover 3501, card 0.132): a stored record in its opened form for the
 * handover file — the at-rest key cannot leave this browser, the native app
 * gets the medium as `ChatMedia` (blob decrypted). `null` = does not open.
 */
export function openChatMediaForHandover(_key: IDBValidKey, stored: unknown): Promise<ChatMedia | null> {
  return openChatMedia(stored as StoredChatMedia);
}

/**
 * Opened large media, by id: opening a blob means decrypting all of it, and
 * the display asks for the same medium again and again. Cleared on every put
 * and delete of that id in this tab.
 */
const openedBlobMedia = new Map<string, ChatMedia>();

/** Ids whose legacy record is being re-sealed right now. */
const resealing = new Set<string>();

/**
 * Re-write a legacy plaintext record sealed — compare-and-swap: only if the
 * record still is EXACTLY the plaintext that was read. A put in between (a
 * reduction to the preview, a re-store) wins; this never writes old content
 * over a newer one.
 */
async function resealLegacy(legacy: ChatMedia): Promise<void> {
  if (resealing.has(legacy.id)) return;
  resealing.add(legacy.id);
  try {
    const sealed = await sealChatMedia(legacy);
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const os = tx.objectStore(STORE);
      const req = os.get(legacy.id);
      req.onsuccess = () => {
        const cur = req.result as StoredChatMedia | undefined;
        if (
          cur && !cur.sealed
          && (cur.dataUrl ?? "") === legacy.dataUrl
          && cur.preview === legacy.preview
          && cur.mime === legacy.mime
          && (cur.blob?.size ?? -1) === (legacy.blob?.size ?? -1)
        ) {
          os.put(sealed);
        }
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
    });
  } catch {
    // Best effort: the next read tries again.
  } finally {
    resealing.delete(legacy.id);
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Gleiches Muster wie `diary-media.ts`: ein anderer Tab mit der alten
    // Fassung darf die Versions-Anhebung nicht ewig blockieren — sonst wartet
    // der Sicherungs-Motor auf `list()`, hält sich dauerhaft für „läuft noch"
    // und sichert danach GAR NICHTS mehr, auch Profil und Kontakte nicht.
    req.onblocked = () => reject(new Error("chat_media_db_blocked"));
    req.onupgradeneeded = () => {
      // 2912w: scheitert die Versions-Anhebung, endet auch das Öffnen mit einem
      // Fehler — nicht mit einem ewig offenen Versprechen.
      const upgrade = req.transaction;
      if (upgrade) upgrade.onabort = () => reject(upgrade.error ?? new Error("chat_media_upgrade_aborted"));
      const db = req.result;
      const os = db.objectStoreNames.contains(STORE)
        ? req.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: "id" });
      // Zusammengesetzt aus Herkunft + Art + Zeitstempel: ein Schlüssel-Cursor
      // über einen Herkunfts-Bereich liefert Id (`primaryKey`), Art und
      // „zuletzt gespeichert" (`key`) in EINEM Lauf — ohne eine einzige DataURL
      // anzufassen. Genau das braucht der Sicherungs-Motor je Kachel, und nur das.
      if (!os.indexNames.contains("originKindStoredAt")) {
        os.createIndex("originKindStoredAt", ["origin", "kind", "storedAt"], { unique: false });
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      // 4483: closed by the browser (storage cleared, disk error) — opened anew next time.
      req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  const opening = dbPromise;
  // Ein gescheiterter Versuch darf nicht für immer hängen bleiben.
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/** Neue Medien-Id. Der Aufrufer legt die Bytes selbst ab. */
export function newChatMediaId(): string {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `cm-${Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Leitet `kind` aus dem Nachrichten-Typ ab. `image` deckt beim Chat auch Videos
 * ab (beide reisen als `type: 'image'`/`'file'` mit einem `video/*`-MIME) —
 * darum entscheidet zusätzlich der MIME, ob ein `file` in Wahrheit ein Video
 * und damit ein „Foto & Video" ist.
 */
export function chatMediaKindOf(type: string | undefined, mime: string | undefined): ChatMediaKind {
  if (type === "audio") return "voice";
  if (type === "image") return "photo";
  if (mime?.startsWith("image/") || mime?.startsWith("video/")) return "photo";
  return "file";
}

/**
 * Wer wissen muss, ob die Bytes eines Mediums HIER liegen (1830: der
 * Halter-Topf, `media-holders.ts`). Ein Anschluss statt eines Imports, aus
 * demselben Grund wie `setHistoryMirror` in `chats.ts`: der Speicher-Punkt
 * meldet jede Änderung selbst, damit kein Schreiber sie vergessen kann — und
 * `chat-media.ts` zieht den Geräte-Verteiler nicht mit in die Node-Smokes.
 * `held` heißt: das Volloriginal liegt da. Ein aufs Spiegelbild reduziertes
 * Medium hält es nicht mehr.
 */
type ChatMediaHoldingListener = (id: string, held: boolean) => void;
let holdingListener: ChatMediaHoldingListener | null = null;

export function setChatMediaHoldingListener(fn: ChatMediaHoldingListener | null): void {
  holdingListener = fn;
}

function notifyHolding(id: string, held: boolean): void {
  try { holdingListener?.(id, held); } catch { /* der Speicher ist geschrieben — die Meldung ist Nebensache */ }
}

/** Legt ein Medium ab (idempotent — gleiche Id überschreibt sich selbst). */
export async function putChatMedia(media: ChatMedia): Promise<void> {
  // Sealed BEFORE the transaction: an `await` inside it would let it commit.
  const stored = await sealChatMedia(media);
  openedBlobMedia.delete(media.id);
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(stored);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    // 2912w: Ein Abbruch beim Festschreiben (Speicher voll, Tab zu) meldet sich
    // als `abort`, nicht zwingend als `error` — ohne diesen Zweig hinge das
    // Versprechen für immer, und der Aufrufer fiele nie auf das Inline-Ablegen
    // zurück.
    tx.onabort = () => reject(tx.error ?? new Error("chat_media_tx_aborted"));
  });
  notifyHolding(media.id, !!(media.blob || media.dataUrl));
}

/**
 * Legt ein großes Medium als rohe Bytes ab (der Weg ohne Größen-Grenze).
 * `mime` wird mitgeführt, weil rohe Bytes — anders als eine DataURL — nicht
 * sagen, was sie sind.
 */
async function putChatMediaBlob(args: {
  id: string;
  kind: ChatMediaKind;
  origin: ChatMediaOrigin;
  blob: Blob;
  mime?: string;
  storedAt?: string;
}): Promise<void> {
  await putChatMedia({
    id: args.id,
    kind: args.kind,
    origin: args.origin,
    dataUrl: "",
    blob: args.blob,
    mime: args.mime || args.blob.type || "application/octet-stream",
    storedAt: args.storedAt ?? new Date().toISOString(),
  });
}

/**
 * Die rohen Bytes eines Mediums — egal in welcher Form es liegt. Für den
 * Sende-Pfad: er stückelt daraus und darf die Datei nie am Stück anfassen.
 * `null`, wenn nichts (mehr) hier liegt oder das Medium aufs Spiegelbild
 * reduziert ist.
 */
export async function getChatMediaBlob(id: string): Promise<Blob | null> {
  const media = await getChatMedia(id);
  if (!media) return null;
  if (media.blob) return media.blob;
  if (!media.dataUrl) return null;
  const info = dataUrlToBlob(media.dataUrl);
  return info?.blob ?? null;
}

/**
 * Holt ein Medium oder `null` — immer im Klartext (2943: geöffnet aus dem
 * versiegelten Datensatz). Jeder Leser geht hier durch.
 */
export async function getChatMedia(id: string): Promise<ChatMedia | null> {
  const cached = openedBlobMedia.get(id);
  if (cached) return cached;
  const db = await openDb();
  const stored = await new Promise<StoredChatMedia | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted")); // 2943: an aborted read never fired req.onerror — the caller hung
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as StoredChatMedia | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  if (!stored) return null;
  const media = await openChatMedia(stored);
  if (!media) return null;
  if (!stored.sealed && (media.blob || media.dataUrl || media.preview)) void resealLegacy(media);
  if (stored.sealed && media.blob) openedBlobMedia.set(id, media);
  return media;
}

/**
 * Objekt-Adressen der blob-gestützten Medien, eine je Medien-Id.
 *
 * Ohne diesen Merker gäbe jeder Aufruf eine NEUE Adresse aus, und jede davon
 * hält den Blob am Leben, bis sie freigegeben wird — bei einem Verlauf voller
 * großer Videos wächst das ungebremst. Eine Adresse je Medium ist so teuer wie
 * die frühere DataURL im Speicher und gilt, solange die Seite offen ist.
 */
const objectUrls = new Map<string, string>();

function urlForBlob(id: string, blob: Blob): string {
  const known = objectUrls.get(id);
  if (known) return known;
  const url = URL.createObjectURL(blob);
  objectUrls.set(id, url);
  return url;
}

function releaseObjectUrl(id: string): void {
  const url = objectUrls.get(id);
  if (!url) return;
  objectUrls.delete(id);
  try { URL.revokeObjectURL(url); } catch { /* schon weg */ }
}

/**
 * Die anzeigbare Adresse eines Mediums — DataURL beim kleinen, Objekt-Adresse
 * beim großen (blob-gestützten). Beide passen gleichermaßen in ein `<img src>`
 * oder einen Download-Verweis.
 */
async function getChatMediaUrl(id: string): Promise<string | null> {
  const media = await getChatMedia(id);
  if (media?.blob) return urlForBlob(id, media.blob);
  // `|| null`, nicht `?? null`: ein aufs Spiegelbild reduziertes Medium trägt
  // `dataUrl === ""` (Behalten je Gerät) — das ist KEINE nutzbare URL. So bekommt
  // jeder Verbraucher (auch ein künftiger mit `?? fallback`) sauber `null` statt
  // eines leeren Strings, den er für ein Bild halten könnte.
  return media?.dataUrl || null;
}

/** Liegt dieses Medium hier? Fragt gezielt, ohne die Bytes zu laden. */
export async function hasChatMedia(id: string): Promise<boolean> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted")); // 2943: as getChatMedia
    const req = tx.objectStore(STORE).getKey(id);
    req.onsuccess = () => resolve(req.result !== undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Ein Medium ohne seine Bytes. */
export interface ChatMediaMeta {
  id: string;
  kind: ChatMediaKind;
  storedAt: string;
}

/**
 * Zählt die Medien EINER Herkunft auf — ohne eine einzige DataURL zu laden.
 * Anders als beim Tagebuch braucht der Sicherungs-Motor hier auch `kind`: er
 * filtert danach, wenn der Nutzer „Fotos & Videos" oder „Sprachnachrichten"
 * abgewählt hat. Der zusammengesetzte Index liefert Herkunft, Art und
 * Zeitstempel als Schlüssel, die Id als Primärschlüssel — ein Cursor-Lauf über
 * einen Bereich, keine Bytes.
 */
export async function listChatMediaMeta(origin: ChatMediaOrigin): Promise<ChatMediaMeta[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted")); // 2943: as getChatMedia
    // Nur der Bereich dieser Herkunft: von [origin] bis [origin, …] — die
    // offenen Enden decken jede Art und jeden Zeitstempel darunter ab.
    const range = IDBKeyRange.bound([origin], [origin, []], false, false);
    const req = tx.objectStore(STORE).index("originKindStoredAt").openKeyCursor(range);
    const out: ChatMediaMeta[] = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      const [, kind, storedAt] = cur.key as [ChatMediaOrigin, ChatMediaKind, string];
      out.push({ id: String(cur.primaryKey), kind, storedAt });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Summe der abgelegten Medien-Bytes EINER Herkunft — für die Speicher-Anzeige
 * (`CloudSettingsTab`), die sonst nur den localStorage zählt und die
 * ausgelagerten Bilder/Videos übersieht: ein 5-MB-Foto zählte gar nicht mehr
 * mit, seit die Bytes hier statt im Verlauf liegen.
 *
 * Anders als `listChatMediaMeta` MUSS das die DataURLs anfassen — die Größe
 * steht nur in den Bytes selbst, nicht im Index. Damit nie ein ganzer
 * Medien-Berg gleichzeitig im Speicher liegt (ein Verlauf kann hunderte MB
 * Fotos halten), läuft ein Cursor über den Herkunfts-Bereich und summiert
 * Medium für Medium; immer nur eines ist geladen. Gemessen wird die DataURL als
 * UTF-8-Bytes (`new Blob([…]).size`) — dasselbe Maß wie beim localStorage-
 * Vergleich in `CloudSettingsTab`.
 */
export async function sumChatMediaBytes(origin: ChatMediaOrigin): Promise<number> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted")); // 2943: as getChatMedia
    const range = IDBKeyRange.bound([origin], [origin, []], false, false);
    const req = tx.objectStore(STORE).index("originKindStoredAt").openCursor(range);
    let total = 0;
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(total); return; }
      const m = cur.value as StoredChatMedia;
      // Versiegelt (2943): die Klartext-Größe steht offen daneben — gezählt
      // wird ohne zu entschlüsseln. Alt-Datensatz: ein blob-gestütztes Medium
      // trägt seine Größe direkt; nur die DataURL muss dafür als UTF-8
      // vermessen werden (dasselbe Maß wie beim localStorage-Vergleich in
      // `CloudSettingsTab`).
      total += m.sealed ? m.sealed.bytes : plainBytesOf({ blob: m.blob, dataUrl: m.dataUrl ?? "" });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Ids of sealed records of ONE origin whose head does not open (at-rest key
 * lost, record tampered with) — they lie in the store, but {@link getChatMedia}
 * reads them as absent. Only the small head is tried, never the blob: a lost
 * key fails there already. The heads are collected in the cursor and opened
 * after it, so no decrypt runs inside the transaction.
 */
async function unopenableChatMediaIds(origin: ChatMediaOrigin): Promise<Set<string>> {
  const db = await openDb();
  const heads = await new Promise<{ id: string; head: unknown }[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted")); // 2943: as getChatMedia
    const range = IDBKeyRange.bound([origin], [origin, []], false, false);
    const req = tx.objectStore(STORE).index("originKindStoredAt").openCursor(range);
    const out: { id: string; head: unknown }[] = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      const m = cur.value as StoredChatMedia;
      if (m.sealed) out.push({ id: m.id, head: m.sealed.head });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
  const bad = new Set<string>();
  for (const { id, head } of heads) {
    try {
      if (!isSealedBytes(head)) throw new Error("not sealed bytes");
      await openText(head, aadOf(id, "head"));
    } catch {
      bad.add(id);
    }
  }
  return bad;
}

/**
 * The version a record that does not open reports to the backup engine: older
 * than any backup, so a restore fetches the medium again (the engine skips a
 * candidate that is not newer than the local version).
 */
const UNOPENABLE_VERSION = new Date(0).toISOString();

// ── Die Speicher-Grenze: hier wird getrennt ─────────────────────────────────

/**
 * Eine Nachricht, so wie sie über die Leitung kommt (mit Bytes) bzw. lokal
 * liegt (mit Id). Absichtlich strukturell getippt: 1:1-Chats
 * (`StoredMessage`) und Haus-Chats (`SpaceChatMessage`) sind verschiedene
 * Typen, aber an dieser Grenze verhalten sie sich gleich.
 */
interface MediaCarrier {
  type?: string;
  fileData?: string;
  /**
   * Rohe Bytes statt `fileData` — so kommt eine große Datei an (gestückelt
   * empfangen, nie am Stück im Speicher). Reist NICHT über die Leitung und wird
   * NICHT gespeichert: `externalizeMedia` legt sie im Medien-Speicher ab und
   * ersetzt sie durch die `mediaId`.
   */
  fileBlob?: Blob;
  fileMime?: string;
  mediaId?: string;
}

/**
 * 3435l: a medium the store refused stays at its message and is never parked
 * for resending — so the refusal is written to the „Chat-Versand" probe,
 * by its error name and message only (no file name, no content). The Mac app
 * refused every medium in the filehost run and nothing said why.
 */
function noteStoreRefused(err: unknown): void {
  const e = err as { name?: unknown; message?: unknown } | null;
  const name = typeof e?.name === "string" ? e.name : typeof err;
  const message = typeof e?.message === "string" ? e.message.slice(0, 160) : "";
  logDiag("chat", "media store refused", message ? `${name}: ${message}` : name);
}

/**
 * Nimmt die Bytes aus der Nachricht und legt sie in den Medien-Speicher — zurück
 * kommt dieselbe Nachricht, die statt `fileData` nur noch `mediaId` trägt.
 *
 * DAS IST DIE EINZIGE STELLE, an der die Trennung passiert. Alles davor (P2P-
 * Chunks, Haus-Chat-Payload, Signatur) arbeitet unverändert mit `fileData`,
 * alles danach (localStorage, Anzeige) mit `mediaId`. Jede Stelle, die eine
 * Nachricht mit Bytes speichern will, ruft das hier zuerst auf.
 *
 * Schlägt das Ablegen fehl (Datenbank zu, Platte voll), bleibt `fileData`
 * stehen und die Nachricht wird wie früher inline gespeichert: lieber ein Bild
 * im engen localStorage als eine Nachricht, die auf ein Medium zeigt, das es
 * nicht gibt.
 */
export async function externalizeMedia<T extends MediaCarrier>(
  msg: T,
  origin: ChatMediaOrigin,
): Promise<T> {
  // Die Bytes liegen als Blob bei (so kommt jede gestückelt übertragene Datei
  // an). GROSSE werden roh abgelegt — eine DataURL daraus zu bauen hieße, die
  // ganze Datei als eine Zeichenkette in den Speicher zu holen, und genau das
  // ist die Grenze, die hier fällt. KLEINE gehen weiter den bewährten Weg, damit
  // Spiegelbild-Reduzierung, Sicherung und Geräte-Spiegel unverändert greifen.
  if (msg.fileBlob && !msg.mediaId) {
    if (msg.fileBlob.size < BLOB_MEDIA_MIN_BYTES) {
      const small = { ...msg, fileData: await blobToDataUrl(msg.fileBlob, msg.fileMime) };
      delete small.fileBlob;
      return externalizeMedia(small, origin);
    }
    const id = newChatMediaId();
    try {
      await putChatMediaBlob({
        id,
        kind: chatMediaKindOf(msg.type, msg.fileMime ?? msg.fileBlob.type),
        origin,
        blob: msg.fileBlob,
        mime: msg.fileMime ?? msg.fileBlob.type,
      });
    } catch (err) {
      noteStoreRefused(err);
      return msg; // Bytes bleiben am Blob hängen — der Aufrufer entscheidet
    }
    const out = { ...msg, mediaId: id };
    delete out.fileBlob;
    return out;
  }
  if (!msg.fileData || msg.mediaId) return msg;
  const id = newChatMediaId();
  const dataUrl = msg.fileData.startsWith("data:")
    ? msg.fileData
    : `data:${msg.fileMime ?? "application/octet-stream"};base64,${msg.fileData}`;
  try {
    await putChatMedia({
      id,
      kind: chatMediaKindOf(msg.type, msg.fileMime),
      origin,
      dataUrl,
      storedAt: new Date().toISOString(),
    });
  } catch (err) {
    noteStoreRefused(err);
    return msg; // Bytes bleiben in der Nachricht — wie vor der Trennung
  }
  const out = { ...msg, mediaId: id };
  delete out.fileData;
  return out;
}

/**
 * Gegenstück zu `externalizeMedia` für eine Nachricht, die MIT Bytes UND einer
 * schon vergebenen `mediaId` ankommt: der Chat-Spiegel zwischen den EIGENEN
 * Geräten. Die Bytes werden unter GENAU DIESER Id abgelegt, damit die Nachricht
 * auf beiden Geräten auf dasselbe Medium zeigt.
 *
 * `externalizeMedia` kann das nicht und darf es auch nicht: es vergibt eine neue
 * Id und lässt eine Nachricht mit `mediaId` unangetastet — die mitgereisten
 * Bytes fielen weg und die Blase zeigte auf dem Schwestergerät ins Leere. Genau
 * das ist der Unterschied zwischen den beiden Wegen: was vom KONTAKT kommt,
 * bekommt hier eine frische Id (`externalizeMedia`), was vom EIGENEN Gerät
 * gespiegelt wird, behält seine (hier).
 *
 * Scheitert das Ablegen, bleibt `fileData` inline stehen — wie bei
 * `externalizeMedia`: lieber ein Bild im engen localStorage als ein Verweis ins
 * Leere.
 */
export async function internalizeMedia<T extends MediaCarrier>(
  msg: T,
  origin: ChatMediaOrigin,
): Promise<T> {
  if (msg.fileBlob) {
    if (!msg.mediaId) return externalizeMedia(msg, origin);
    // Kleines Medium: wie beim Erst-Ablegen zurück auf den DataURL-Weg.
    if (msg.fileBlob.size < BLOB_MEDIA_MIN_BYTES) {
      const small = { ...msg, fileData: await blobToDataUrl(msg.fileBlob, msg.fileMime) };
      delete small.fileBlob;
      return internalizeMedia(small, origin);
    }
    try {
      await putChatMediaBlob({
        id: msg.mediaId,
        kind: chatMediaKindOf(msg.type, msg.fileMime ?? msg.fileBlob.type),
        origin,
        blob: msg.fileBlob,
        mime: msg.fileMime ?? msg.fileBlob.type,
      });
    } catch (err) {
      noteStoreRefused(err);
      return msg;
    }
    const out = { ...msg };
    delete out.fileBlob;
    return out;
  }
  if (!msg.fileData) return msg;
  if (!msg.mediaId) return externalizeMedia(msg, origin);
  try {
    await putChatMedia({
      id: msg.mediaId,
      kind: chatMediaKindOf(msg.type, msg.fileMime),
      origin,
      dataUrl: msg.fileData.startsWith("data:")
        ? msg.fileData
        : `data:${msg.fileMime ?? "application/octet-stream"};base64,${msg.fileData}`,
      storedAt: new Date().toISOString(),
    });
  } catch (err) {
    noteStoreRefused(err);
    return msg; // Bytes bleiben in der Nachricht — wie vor der Trennung
  }
  const out = { ...msg };
  delete out.fileData;
  return out;
}

/**
 * Das Gegenstück zu `externalizeMedia` für den Weg zurück nach DRAUSSEN: holt
 * die ausgelagerten Bytes in die Nachricht zurück, sodass wieder genau die Form
 * dasteht, die vor dem Speichern signiert und versiegelt wurde.
 *
 * Wer eine GESPEICHERTE Nachricht neu versiegelt, muss hier durch — sonst geht
 * sie kaputt raus, und zwar leise. Die gespeicherte Form trägt nur noch
 * `mediaId`; ihre Signatur deckt aber `fileData`, weil der `contentHash` die
 * Bytes mit hasht. Ohne sie versiegelt der Sende-Pfad `fileData: undefined`,
 * der Empfänger rechnet den Hash über `""` und verwirft die Nachricht als
 * `invalid`. Sie käme also nicht etwa ohne Bild an — sie käme gar nicht an.
 *
 * `null` heißt: die Bytes liegen nicht (mehr) hier — Aufräum-Lauf, verdrängte
 * IndexedDB, oder eine Rückholung, bei der die Chat-Medien abgewählt waren.
 * Dann darf die Nachricht NICHT raus, und zwar aus zwei verschiedenen Gründen:
 * eine SIGNIERTE wäre ohnehin Müll (der Empfänger rechnet den Hash ohne die
 * Bytes und verwirft sie), eine UNSIGNIERTE käme sogar an — aber als leere
 * Blase, denn eine Bild-Nachricht hat keinen Text. Ein Bild ohne Bild ist nicht
 * die Nachricht, die jemand geschrieben hat. Auslassen ist beide Male die
 * ehrlichere Antwort — dieselbe Linie wie „verworfen, nicht gekürzt" an der
 * Größen-Grenze in `space-chats.ts`.
 *
 * Hash-treu ist das, solange `fileData` eine DataURL war: dann legt
 * `externalizeMedia` sie unverändert ab und hier kommt dieselbe Zeichenkette
 * zurück. Unser Sende-Pfad erzeugt sie immer so (`readAsDataURL`). Käme von
 * einem fremden Client nacktes Base64, hätte `externalizeMedia` es beim
 * Ablegen zur DataURL normalisiert — dann weicht der Hash ab und die Nachricht
 * fällt beim Empfänger durch. Das ist fail-closed und trifft nur genau diese
 * eine Nachricht.
 */
export async function inlineMediaForWire<T extends MediaCarrier>(msg: T): Promise<T | null> {
  // Kein Verweis: entweder reiner Text oder eine Bestands-Nachricht, die ihre
  // Bytes noch inline trägt — beides ist schon die signierte Form.
  if (!msg.mediaId) return msg;
  const dataUrl = await resolveMediaDataUrl(msg);
  if (!dataUrl) return null;
  const out = { ...msg, fileData: dataUrl };
  delete out.mediaId;
  return out;
}

/**
 * Die Bytes einer Nachricht ALS DATAURL — der Weg nach DRAUSSEN (Leitung,
 * Signatur, Geräte-Spiegel).
 *
 * Der Unterschied zu {@link resolveMediaUrl} ist der ganze Punkt: dort darf eine
 * Objekt-Adresse (`blob:…`) herauskommen, weil sie nur angezeigt wird. HIER
 * niemals — eine Objekt-Adresse gilt allein in diesem Fenster; drüben wäre sie
 * eine tote Zeichenkette, die aussieht wie ein Bild. Ein blob-gestütztes (großes)
 * Medium liefert darum `null`: es reist NICHT als Zeichenkette, sondern
 * gestückelt (`file-chunk-store.ts`).
 */
export async function resolveMediaDataUrl(msg: MediaCarrier): Promise<string | null> {
  if (msg.mediaId) {
    const media = await getChatMedia(msg.mediaId);
    if (!media || media.blob) return null;
    return media.dataUrl || null;
  }
  if (!msg.fileData) return null;
  return msg.fileData.startsWith("data:")
    ? msg.fileData
    : `data:${msg.fileMime ?? "application/octet-stream"};base64,${msg.fileData}`;
}

/**
 * Die Bytes einer Nachricht zum ANZEIGEN — egal ob sie schon getrennt ist
 * (`mediaId`), roh als Blob vorliegt oder noch aus der Zeit davor stammt
 * (`fileData` inline). Gibt eine DataURL oder eine Objekt-Adresse zurück; beide
 * passen in `<img src>`/`href`. `null`, wenn das Medium (noch) nicht hier liegt.
 *
 * NICHT für den Weg nach draußen — dafür {@link resolveMediaDataUrl}.
 */
export async function resolveMediaUrl(msg: MediaCarrier): Promise<string | null> {
  if (msg.mediaId) return getChatMediaUrl(msg.mediaId);
  if (msg.fileBlob) return URL.createObjectURL(msg.fileBlob);
  if (!msg.fileData) return null;
  return msg.fileData.startsWith("data:")
    ? msg.fileData
    : `data:${msg.fileMime ?? "application/octet-stream"};base64,${msg.fileData}`;
}

// ── Fehlende Bytes nachtragen (1830) ────────────────────────────────────────

/**
 * Feuert, sobald die Bytes eines Mediums nachträglich HIER angekommen sind —
 * zurückgeholt von einem eigenen Gerät oder durch ein Nachsenden gefüllt. Die
 * Anzeige-Haken (`use-chat-media.ts`) lesen dann neu; ohne das bliebe eine
 * offene Blase leer, bis der Chat neu geöffnet wird.
 */
export const CHAT_MEDIA_ARRIVED_EVENT = "aregoland-chat-media-arrived";

function announceArrived(id: string): void {
  try {
    window.dispatchEvent(new CustomEvent(CHAT_MEDIA_ARRIVED_EVENT, { detail: { mediaId: id } }));
  } catch { /* kein window (Node-Smoke) */ }
}

/**
 * Liegt zu dieser Id GAR NICHTS hier — weder Volloriginal noch Spiegelbild?
 * Nur dann ist ein Nachtragen richtig: ein Spiegelbild steht mit Erlaubnis
 * dieses Geräts da (940), und ein Nachtragen hebelte diese Wahl still aus.
 */
export async function isChatMediaAbsent(id: string): Promise<boolean> {
  return !(await getChatMedia(id));
}

/**
 * Legt Bytes, die ein EIGENES Gerät geschickt hat, unter DERSELBEN Id ab (1830,
 * Rückholweg ohne Nest). Dieselbe Größen-Weiche wie beim ersten Ablegen: klein
 * als DataURL, groß roh als Blob. `kind` kommt aus Nachrichten-Typ und MIME —
 * das Gerät, das holt, hatte den Eintrag nie im Speicher und kann ihn nicht
 * nachlesen.
 */
export async function storeRetrievedChatMedia(args: {
  id: string;
  type?: string;
  mime: string;
  origin: ChatMediaOrigin;
  bytes: Uint8Array;
}): Promise<void> {
  const mime = args.mime || "application/octet-stream";
  const blob = new Blob([args.bytes as BlobPart], { type: mime });
  const kind = chatMediaKindOf(args.type, mime);
  if (blob.size >= BLOB_MEDIA_MIN_BYTES) {
    await putChatMediaBlob({ id: args.id, kind, origin: args.origin, blob, mime });
  } else {
    await putChatMedia({
      id: args.id, kind, origin: args.origin,
      dataUrl: await blobToDataUrl(blob, mime),
      storedAt: new Date().toISOString(),
    });
  }
  announceArrived(args.id);
}

/**
 * 4352c: the same as {@link storeRetrievedChatMedia} for bytes handed over as a
 * Blob — the way for a medium of any size (a sister device fetching the bytes
 * of a waiting file). Big ones are filed as the Blob itself, never read whole.
 */
export async function storeRetrievedChatMediaBlob(args: {
  id: string;
  type?: string;
  mime: string;
  origin: ChatMediaOrigin;
  blob: Blob;
}): Promise<void> {
  const mime = args.mime || args.blob.type || "application/octet-stream";
  const kind = chatMediaKindOf(args.type, mime);
  if (args.blob.size >= BLOB_MEDIA_MIN_BYTES) {
    await putChatMediaBlob({ id: args.id, kind, origin: args.origin, blob: args.blob, mime });
  } else {
    await putChatMedia({
      id: args.id, kind, origin: args.origin,
      dataUrl: await blobToDataUrl(args.blob, mime),
      storedAt: new Date().toISOString(),
    });
  }
  announceArrived(args.id);
}

/**
 * Füllt einen Verlaufs-Eintrag, der ohne Bytes dasteht, aus einer zweiten
 * Zustellung derselben Nachricht (1830c). Der Empfang entdoppelt an der msgId —
 * ohne diesen Weg ginge ein Nachsenden des Absenders vollständig über die Leitung
 * und würde dann verworfen.
 *
 * REIHENFOLGE wie beim Empfang: erst geprüft (Eintrag hat eine `mediaId`, hier
 * liegt zu ihr nichts, die zweite Zustellung trägt Bytes), DANN abgelegt — und
 * zwar unter der Id des VORHANDENEN Eintrags. So entsteht nie ein Medium ohne
 * Nachricht. `true`, wenn gefüllt wurde.
 *
 * Wer füllen darf, prüft der Aufrufer: beim Empfang vom
 * Kontakt nur ein Eintrag, den dieser Kontakt geschrieben hat — sonst füllte
 * er über eine geratene msgId die Blase einer EIGENEN Nachricht mit fremden
 * Bytes.
 */
export async function fillMissingChatMedia<T extends MediaCarrier>(
  existing: MediaCarrier | undefined,
  incoming: T,
  origin: ChatMediaOrigin,
): Promise<boolean> {
  if (!existing?.mediaId) return false;
  if (!incoming.fileData && !incoming.fileBlob) return false;
  if ((existing.type ?? "text") !== (incoming.type ?? "text")) return false;
  if (!(await isChatMediaAbsent(existing.mediaId))) return false;
  const stored = await internalizeMedia({ ...incoming, mediaId: existing.mediaId }, origin);
  // Ablegen gescheitert → die Bytes hängen noch an der Nachricht; nichts gefüllt.
  if (stored.fileData || stored.fileBlob) return false;
  announceArrived(existing.mediaId);
  return true;
}

/** Trägt die Nachricht überhaupt ein Medium? (ohne es zu laden) */
export function hasMedia(msg: MediaCarrier): boolean {
  // `||`, nicht `??`: eine gestückelt reisende Datei trägt `fileData: ""` —
  // `??` bliebe an dem leeren String hängen und sähe den Blob nie (2912w).
  return !!(msg.mediaId || msg.fileData || msg.fileBlob);
}

// ── Umzug der Bestands-Nachrichten ──────────────────────────────────────────

const MIGRATION_KEY = localKey("aregoland_chat_media_migrated", {
  stays: "marker",
  why: "Einmal-Merker: der Umzug der Chat-Medien aus den Verläufen ist auf diesem Gerät gelaufen.",
});

/**
 * Holt die Bytes aus den Nachrichten, die vor der Trennung entstanden sind:
 * jede `fileData` wandert in den Medien-Speicher, die Nachricht behält die
 * `mediaId`. Läuft einmal pro Gerät, danach steht die Marke.
 *
 * REIHENFOLGE IST HIER DIE GANZE SICHERHEIT: erst werden ALLE Bytes eines Raums
 * abgelegt, dann wird der Verlauf EINMAL neu geschrieben. Schreibt der Lauf den
 * Verlauf schon nach jedem einzelnen Medium um und stirbt dann (Tab zu, Absturz),
 * bleibt der Rest unangetastet und der nächste Lauf macht dort weiter — nie
 * zeigt eine Nachricht auf Bytes, die nicht abgelegt sind.
 *
 * Scheitert das Ablegen eines Mediums, bleibt SEINE Nachricht unverändert
 * (Bytes inline) statt auf ein Medium zu zeigen, das es nicht gibt. Sie wird
 * beim nächsten Lauf erneut versucht — die Marke fällt dann nicht.
 */
export async function migrateInlineChatMedia(): Promise<void> {
  if (readLocal(MIGRATION_KEY)) return;
  let complete = true;

  // 1:1-/Gruppen-Verläufe: ein localStorage-Schlüssel je Raum.
  for (const key of localStorageKeys()) {
    if (!key.startsWith("aregoland_msg_")) continue;
    try {
      const msgs = JSON.parse(readLocal(key) ?? "[]") as MediaCarrier[];
      if (!Array.isArray(msgs) || !msgs.some((m) => m?.fileData)) continue;
      const movedById = new Map<string, MediaCarrier>();
      for (const m of msgs) {
        if (!m?.fileData) continue;
        const moved = await externalizeMedia(m, "direct");
        if (moved.fileData) { complete = false; continue; } // Ablegen scheiterte — nächster Lauf
        const id = (m as { id?: unknown }).id;
        // Without an id it cannot be matched again — it stays inline (the
        // stored copy is swept as an orphan); retrying would only copy again.
        if (typeof id === "string") movedById.set(id, moved);
      }
      // 2943 (I LOW 7): the awaits above are a window in which new messages
      // land in this very history. Writing the snapshot back would drop them —
      // so the moved ones are laid onto the CURRENT history by id.
      const fresh = JSON.parse(readLocal(key) ?? "[]") as MediaCarrier[];
      if (!Array.isArray(fresh)) continue;
      const next: MediaCarrier[] = fresh.map((m) => {
        const id = (m as { id?: unknown })?.id;
        return m?.fileData && typeof id === "string" && movedById.has(id) ? movedById.get(id)! : m;
      });
      // 1445: Nicht abgelegt heißt nicht umgezogen — sonst fiele die Marke,
      // und der Umzug liefe nie wieder an.
      // Ein Umzug der BYTES, der Schlüssel bleibt, wie er ist (1685): ob ein
      // Verlauf reist, steht in `chats.ts`. Ein Import von dort ginge hier im
      // Kreis — `chats.ts` zieht diese Datei selbst.
      if (!writeLocal(movedLocalKey(key), JSON.stringify(next))) complete = false;
    } catch {
      complete = false; // kaputter Verlauf — nicht als erledigt abhaken
    }
  }

  // Haus-Chats: alle Kanäle liegen unter EINEM Schlüssel.
  try {
    const raw = readLocal("aregoland_space_chats");
    if (raw) {
      const all = JSON.parse(raw) as Record<string, MediaCarrier[]>;
      let touched = false;
      for (const [channelId, msgs] of Object.entries(all)) {
        if (!Array.isArray(msgs) || !msgs.some((m) => m?.fileData)) continue;
        const next: MediaCarrier[] = [];
        for (const m of msgs) {
          const moved = await externalizeMedia(m, "space");
          if (moved.fileData) complete = false;
          next.push(moved);
        }
        all[channelId] = next;
        touched = true;
      }
      if (touched && !writeLocal(movedLocalKey("aregoland_space_chats"), JSON.stringify(all))) complete = false;
    }
  } catch {
    complete = false;
  }

  // Die Marke fällt nur, wenn wirklich alles umgezogen ist. Ein halber Umzug
  // wird beim nächsten Start fortgesetzt; schon umgezogene Nachrichten haben
  // kein `fileData` mehr und werden dabei übersprungen.
  if (complete) {
    // Bleibt bewusst blind (1445): eine gefallene Marke ist kein Inhalt. Geht sie
    // verloren, läuft der Umzug beim nächsten Start noch einmal — er überspringt
    // dabei alles Umgezogene. Und sie darf den Merker für die Anzeige nicht
    // setzen: das hier läuft im Hintergrund, nicht an einer Stelle, an der ein
    // Mensch gerade etwas ablegen wollte.
    writeLocalBackground(MIGRATION_KEY, new Date().toISOString());
  }
}

// ── Aufräumen: Bytes ohne Nachricht ─────────────────────────────────────────

/** Wann zuletzt aufgeräumt wurde. */
const SWEEP_KEY = localKey("aregoland_chat_media_swept", {
  stays: "device",
  why: "Wann DIESES Gerät zuletzt Medien ohne Nachricht aufgeräumt hat.",
});
/** Medien ohne Nachricht — Id → wann sie zum ersten Mal so gesehen wurde (ms). */
const ORPHAN_KEY = localKey("aregoland_chat_media_orphans", {
  stays: "device",
  why: "Medien ohne Nachricht, die DIESES Gerät gesehen hat, samt Frist bis zum Löschen.",
});
/** Höchstens einmal am Tag: ein Lauf liest jeden Verlauf einmal ganz. */
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/**
 * Wie lange ein Medium ohne Nachricht liegen bleibt, bevor es fällt.
 *
 * Großzügig, weil die Frist der einzige Schutz ist, der IMMER greift — die
 * Quellen-Sperre unten deckt nur den Total-Ausfall. Wer aus der Sicherung
 * zurückholt und dabei seine Verläufe NICHT zurückbekommt (die Medien kommen
 * unabhängig davon), hat damit einen Monat Zeit, es zu wiederholen, bevor die
 * Bilder fallen. Länger liegen zu lassen kostet nur Platz im großzügigen
 * Medien-Speicher; zu früh zu löschen kostet die Bilder endgültig.
 */
const ORPHAN_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

interface ReferenceScan {
  ids: Set<string>;
  /** Steht die Verlaufs-Quelle dieser Herkunft überhaupt da? */
  hasDirectSource: boolean;
  hasSpaceSource: boolean;
}

/**
 * Sammelt jede `mediaId`, auf der eine Nachricht steht.
 *
 * DIESE LISTE IST DIE GANZE SICHERHEIT des Aufräumens: jede vergessene Quelle
 * ist ein Bild, das gelöscht wird, obwohl eine Nachricht noch darauf zeigt.
 * Darum wird hier selbst geparst und bei kaputtem JSON GEWORFEN, statt wie
 * `loadHistory` still auf `[]` auszuweichen — ein unlesbarer Verlauf sähe sonst
 * aus wie „referenziert nichts" und nähme seine Bilder mit.
 *
 * - `aregoland_msg_*` — 1:1- UND Gruppen-Verläufe. Der Präfix-Vergleich fasst
 *   beide: ein Gruppen-Raum (`group-…`/`fg-…`, siehe `room-id.ts`) hat kein `:`.
 * - `aregoland_space_chats` — alle Haus-Kanäle unter einem Schlüssel.
 * - `aregoland_space_chat_pending_decrypt` — der Warte-Puffer des Haus-Chats,
 *   für Nachrichten, deren Schlüssel noch fehlt. Neu ankommende tragen keine
 *   `mediaId` mehr: sie steht nicht in `WIRE_FIELDS` (`space-chats.ts`) und
 *   fällt damit auf beiden Seiten weg — der Absender legt sie nicht mehr in den
 *   Klartext-Rahmen, und was doch eine mitschickt, verwirft `acceptIncomingWire`
 *   beim Empfang, bevor gepuffert wird. BESTANDS-Einträge
 *   tragen sie weiter; die zeigt zwar meist ins Leere (es ist die lokale Id des
 *   Absenders), kann aber die eigene sein — die Id lief über den Klartext-
 *   Rahmen, konnte also auf dem Umweg über einen Peer zurückkommen.
 *   Mitzulesen kostet nichts und macht nur vorsichtiger.
 *
 * Nur die beiden ECHTEN Verläufe zählen als „Quelle steht da" (`has…Source`) —
 * der Warte-Puffer ausdrücklich NICHT. Er ist ein Seiten-Puffer, der schon von
 * einer einzigen unentschlüsselbaren Live-Nachricht angelegt wird, und
 * `removePendingDecrypt` lässt sein leeres `{}` für immer liegen. Sein bloßes
 * Dasein als „die Haus-Verläufe sind da" zu lesen, hebelte die Sperre genau
 * dann aus, wenn sie gebraucht wird.
 */
function collectReferencedMediaIds(): ReferenceScan {
  const ids = new Set<string>();
  let hasDirectSource = false;
  let hasSpaceSource = false;

  const take = (msgs: unknown) => {
    if (!Array.isArray(msgs)) return;
    for (const m of msgs as MediaCarrier[]) if (m?.mediaId) ids.add(m.mediaId);
  };

  for (const key of localStorageKeys()) {
    if (!key.startsWith("aregoland_msg_")) continue;
    hasDirectSource = true;
    take(JSON.parse(readLocal(key) ?? "[]"));
  }

  // 4352b: a waiting file names its medium in its order in the travelling pot
  // (`chats.ts`, family `file`) — a file parked with bare bytes has no history
  // entry pointing at its medium, only the order. Read raw here (no import of
  // the queue: this file stays free of the device sync); broken JSON throws
  // like the histories above.
  const queue = readLocal("aregoland_delivery_queue");
  if (queue) {
    const orders = JSON.parse(queue) as unknown;
    if (Array.isArray(orders)) {
      for (const o of orders as Array<{ family?: unknown; order?: { mediaId?: unknown } }>) {
        if (o?.family === "file" && typeof o.order?.mediaId === "string" && o.order.mediaId) ids.add(o.order.mediaId);
      }
    }
  }

  for (const key of ["aregoland_space_chats", "aregoland_space_chat_pending_decrypt"]) {
    const raw = readLocal(key);
    if (!raw) continue;
    // Nur der echte Verlauf zählt als Quelle — der Warte-Puffer daneben nicht.
    if (key === "aregoland_space_chats") hasSpaceSource = true;
    for (const msgs of Object.values(JSON.parse(raw) as Record<string, unknown>)) take(msgs);
  }

  return { ids, hasDirectSource, hasSpaceSource };
}

/**
 * Wirft die Medien weg, auf die keine Nachricht mehr zeigt.
 *
 * Nötig, seit die Bytes nicht mehr IN der Nachricht stecken: fällt eine
 * Nachricht aus dem Verlauf (500er-Deckel, Notfall-Kürzen am vollen Speicher,
 * einzeln gelöscht), fällt nur noch der VERWEIS — die Bytes blieben für immer
 * liegen. Sie überlebten sogar „Chatverlauf löschen" (`clearChatLocal` kennt nur
 * die Ids AUS dem Verlauf) und wanderten weiter in die Sicherung.
 *
 * WARUM ZWEI LÄUFE MIT ABSTAND und nicht sofort: ein Medium wird abgelegt,
 * BEVOR seine Nachricht im Verlauf steht — dazwischen liegt je nach Weg ein
 * `await` oder ein ganzer React-Effekt. Ein Lauf, der einfach löscht, was er
 * gerade nicht referenziert sieht, erwischt genau das gerade eintreffende Bild.
 * Darum zählt nicht, wie ALT ein Medium ist, sondern wie lange es schon OHNE
 * Nachricht dasteht: der erste Lauf merkt es nur vor, erst ein Lauf nach der
 * Frist löscht. Ist die Nachricht bis dahin da, fällt der Vermerk weg.
 *
 * Auf `storedAt` darf sich das ausdrücklich NICHT stützen, so nahe es liegt:
 * aus der Sicherung zurückgeholte Medien tragen den ALTEN Zeitstempel von
 * damals (`chatMediaBinarySource.write`). Eine Alters-Schonfrist träfe also
 * ausgerechnet sie — die Medien, deren Verläufe womöglich noch gar nicht
 * zurückgeschrieben sind.
 *
 * Fehlt die Verlaufs-Quelle einer Herkunft GANZ, bleibt diese Herkunft
 * unangetastet: „nichts gelesen" ist von „nichts referenziert" nicht zu
 * unterscheiden, und ein Zurückholen, dessen Verläufe scheitern (die Medien
 * kommen unabhängig davon), sähe sonst aus wie „alles verwaist". Was hier
 * fälschlich fällt, ist endgültig weg — der nächste Sicherungs-Lauf räumt es
 * binnen Minuten auch aus der Cloud, und ein Server, der es zurückgäbe, ist
 * nicht vorgesehen (eiserne Regel).
 */
export async function sweepOrphanedChatMedia(): Promise<void> {
  const now = Date.now();
  const last = Date.parse(readLocal(SWEEP_KEY) ?? "");
  if (Number.isFinite(last) && now - last < SWEEP_INTERVAL_MS) return;

  // Wirft bei einem unlesbaren Verlauf — dann wird lieber gar nicht geräumt.
  const scan = collectReferencedMediaIds();
  // 2943 (I LOW 7): a broken marker must not stop the sweep for good — losing
  // it only restarts the grace period (the safe direction).
  let seen: Record<string, number> = {};
  try {
    const parsed = JSON.parse(readLocal(ORPHAN_KEY) ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) seen = parsed as Record<string, number>;
  } catch { seen = {}; }
  const next: Record<string, number> = {};
  const doomed: string[] = [];

  for (const origin of ["direct", "space"] as const) {
    if (!(origin === "direct" ? scan.hasDirectSource : scan.hasSpaceSource)) continue;
    // Nur die Ids, ohne eine einzige DataURL anzufassen. Ein Medium, dessen
    // Herkunft fehlt, steht in keinem der beiden Läufe und bleibt damit liegen —
    // die sichere Richtung.
    for (const meta of await listChatMediaMeta(origin)) {
      if (scan.ids.has(meta.id)) continue;
      const since = seen[meta.id] ?? now;
      if (now - since >= ORPHAN_GRACE_MS) doomed.push(meta.id);
      else next[meta.id] = since;
    }
  }

  await deleteChatMedia(doomed);

  // Erst nach dem Löschen: scheitert das, steht die Marke nicht und der nächste
  // Lauf nimmt denselben Stand noch einmal vor.
  //
  // Zwei getrennte `try`, Marke zuerst — und das ist kein Schönheitsgriff: in
  // EINEM Block reißt die volle Merkliste die Marke mit, und ohne Marke fährt
  // JEDER App-Start wieder den vollen Scan über alle Verläufe. Ausgerechnet am
  // vollen Speicher wäre das Aufräumen dann dauerhaft teuer.
  writeLocalBackground(SWEEP_KEY, new Date(now).toISOString());
  // Passt die Merkliste nicht mehr, fängt jede Frist beim nächsten Lauf neu an:
  // es wird dann nichts gelöscht, statt zu früh. Die sichere Richtung — und der
  // Platz gehört ohnehin erst den Verläufen (die Liste ist um Größenordnungen
  // kleiner als ein einziges Bild, aber sie hat keinen Vorrang).
  writeLocalBackground(ORPHAN_KEY, JSON.stringify(next));
}

/** Löscht Medien restlos (beim Löschen eines Verlaufs — nichts bleibt liegen). */
export async function deleteChatMedia(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  // Erst die Objekt-Adressen freigeben: sonst hielte jede noch offene Adresse
  // ihren Blob am Leben, obwohl das Medium weg ist.
  for (const id of ids) { releaseObjectUrl(id); openedBlobMedia.delete(id); }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    for (const id of ids) os.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("chat_media_tx_aborted")); // 2912w, s. putChatMedia
  });
  for (const id of ids) notifyHolding(id, false);
}

// ── Sicherung in die eigene Cloud ────────────────────────────────────────────

/**
 * Die Binär-Quelle der Chat-Medien EINER Herkunft für den Sicherungs-Motor
 * (angemeldet in `cloud-backup-sources.ts`: `direct` an der Kachel „Menschen",
 * `space` an der Kachel „Haus").
 *
 * Erst durch die Trennung von Nachricht und Bytes gibt es hier überhaupt etwas
 * anzumelden: vorher steckten die Medien inline in `aregoland_msg_*` und reisten
 * stumm mit der Kategorie `chats` mit — der Schalter „Chat-Medien" war deshalb
 * wirkungslos. Jetzt ist er echt.
 *
 * BYTE-FORMAT: die DataURL, wie sie hier liegt. `kind` kommt beim Sichern aus
 * dem Store und beim Zurückholen aus dem Pfad — geraten wird nur bei Objekten
 * aus der Zeit vor der Trennung (dann sagt der DataURL-Kopf das Nötige).
 *
 * `updatedAt` ist `storedAt`: ein Medium wird angelegt und gelöscht, nie
 * verändert — der Motor lädt es genau einmal hoch.
 */
export function chatMediaBinarySource(origin: ChatMediaOrigin): BinarySource {
  return {
    // Wirft bei Datenbank-Fehlern durch (Vertrag des Motors): nie still eine
    // leere Liste liefern — der Motor läse daraus „alles gelöscht" und räumte
    // die Sicherung weg.
    //
    // 2943: a sealed record that does not open stays in the list (dropping it
    // would read as "deleted here" and clear its backup — maybe the only good
    // copy), but with the oldest possible version: the restore then takes the
    // cloud copy over it, and the backup run finds no bytes and leaves it be.
    list: async () => {
      const metas = await listChatMediaMeta(origin);
      const unopenable = await unopenableChatMediaIds(origin);
      return metas.map((m) => ({
        id: m.id,
        updatedAt: unopenable.has(m.id) ? UNOPENABLE_VERSION : m.storedAt,
        kind: m.kind,
      }));
    },
    read: async (id) => {
      const media = await getChatMedia(id);
      if (!media) return null;
      // Großes Medium: die rohen Bytes mit einem kurzen Kopf davor, damit beim
      // Zurückholen klar ist, WAS da liegt (rohe Bytes sagen das nicht selbst,
      // eine DataURL schon). Der Kopf ist eine Zeile; die Bytes bleiben ein Blob
      // und werden dabei nie am Stück in den Speicher gelesen.
      if (media.blob) return blobWithRawHeader(media.blob, media.mime);
      // `dataUrl === ""` heißt „aufs Spiegelbild reduziert" (Stufe 2): dann liegt
      // hier KEIN Original mehr. `null` zurückgeben, NICHT ein leeres Blob — sonst
      // lüde der Motor die leere Hülle unter dem Geräte-Pfad hoch und überschriebe
      // beim Zurückholen (neuester Zeitstempel) womöglich das echte Original.
      // Der Motor überspringt ein `null`-`read` sauber (das Element bleibt im
      // `list()`, damit ein Voll-Abgleich es nicht als „lokal fehlt" neu zieht).
      return media.dataUrl ? new Blob([media.dataUrl]) : null;
    },
    has: (id) => hasChatMedia(id),
    write: async (item, blob) => {
      const raw = await readRawHeader(blob);
      if (raw) {
        await putChatMediaBlob({
          id: item.id,
          kind: item.kind ?? kindForMime(raw.mime),
          origin,
          blob: raw.body,
          mime: raw.mime,
          storedAt: item.updatedAt,
        });
        return;
      }
      const dataUrl = await blob.text();
      const kind: ChatMediaKind =
        item.kind ??
        (dataUrl.startsWith("data:audio")
          ? "voice"
          : dataUrl.startsWith("data:image") || dataUrl.startsWith("data:video")
            ? "photo"
            : "file");
      await putChatMedia({ id: item.id, kind, origin, dataUrl, storedAt: item.updatedAt });
    },
  };
}

/**
 * Kennung des Roh-Byte-Umschlags in der Sicherung. Absichtlich eine feste
 * ASCII-Zeile: eine DataURL beginnt IMMER mit `data:`, also kann ein Objekt aus
 * der Zeit davor nie mit dieser Kennung verwechselt werden.
 */
const RAW_MAGIC = "AREGO-RAW1\n";

/** Rohe Bytes + Kopfzeile (MIME) als EIN Blob — ohne die Bytes anzufassen. */
function blobWithRawHeader(body: Blob, mime?: string): Blob {
  const head = `${RAW_MAGIC}${JSON.stringify({ mime: mime || body.type || "application/octet-stream" })}\n`;
  return new Blob([head, body]);
}

/**
 * Liest den Roh-Umschlag zurück, wenn es einer ist. Es werden nur die ersten
 * Bytes angefasst; der Rumpf bleibt ein Blob-Ausschnitt (keine Kopie).
 */
async function readRawHeader(blob: Blob): Promise<{ mime: string; body: Blob } | null> {
  // Kopfzeile großzügig deckeln: Kennung + kurzes JSON, nie mehr.
  const probe = await blob.slice(0, RAW_MAGIC.length + 512).text();
  if (!probe.startsWith(RAW_MAGIC)) return null;
  const end = probe.indexOf("\n", RAW_MAGIC.length);
  if (end < 0) return null;
  let mime = "application/octet-stream";
  try {
    const parsed = JSON.parse(probe.slice(RAW_MAGIC.length, end)) as { mime?: string };
    if (parsed.mime) mime = parsed.mime;
  } catch { /* Kopf unlesbar → Standard-MIME, die Bytes stimmen trotzdem */ }
  // `end` zählt Zeichen der reinen ASCII-Kopfzeile — hier gleich Bytes.
  const body = blob.slice(end + 1);
  return { mime, body: new Blob([body], { type: mime }) };
}

/** Art eines Mediums allein aus dem MIME (rohe Bytes tragen keinen Typ-Hinweis). */
function kindForMime(mime: string): ChatMediaKind {
  if (mime.startsWith("audio/")) return "voice";
  if (mime.startsWith("image/") || mime.startsWith("video/")) return "photo";
  return "file";
}

// ── Behalten je Gerät: Spiegelbild statt Vollbild ───────────────────────────

/**
 * Wie ein Medium DIESEM Gerät gerade vorliegt: `full` = Volloriginal da (Behalten-
 * Gerät oder frisch empfangen), `preview` = nur das kleine Spiegelbild (reduziert).
 * Beide `null` → gar nichts hier (Gerät hat das Medium nie empfangen; „Original
 * laden" holt es aus der Cloud). Für die Anzeige-Nahtstelle (`useChatMediaView`).
 */
export async function getChatMediaView(id: string): Promise<{ full: string | null; preview: string | null } | null> {
  const media = await getChatMedia(id);
  if (!media) return null;
  // Großes Medium: das Volloriginal ist der Blob, angezeigt über seine
  // Objekt-Adresse. Ist es reduziert, ist der Blob weg und nur das Spiegelbild
  // steht da — genau wie beim DataURL-Weg.
  if (media.blob) return { full: urlForBlob(id, media.blob), preview: media.preview ?? null };
  return { full: media.dataUrl || null, preview: media.preview ?? null };
}

/**
 * Reduziert ein großes Chat-Foto/-Video lokal auf sein Spiegelbild: erzeugt (falls
 * nötig) das kleine Vorschaubild und leert das Volloriginal (`dataUrl = ""`). Das
 * signatur-relevante Original wird damit lokal aufgegeben — der Aufrufer MUSS
 * daher vorher sichergestellt haben, dass es an einem erreichbaren Behalten-Ort
 * liegt (eiserne Regel „nie das einzige Exemplar wegwerfen", 851ag;
 * `listOwnBinaryItemIdsInCloud`). Ohne diese Zusage NICHT aufrufen.
 *
 * Rückgabe: die lokal FREIGEMACHTEN Bytes (Original-DataURL minus Spiegelbild) —
 * für die Speicher-Limit-Kopplung (851s), die kalt-zuerst reduziert, bis genug
 * frei ist. `0`, wenn nichts zu tun ist (schon reduziert, zu klein/kein Foto/Video,
 * oder das Spiegelbild ließ sich nicht erzeugen — dann bleibt das Vollbild lieber
 * liegen, als einen toten Zustand ohne Anzeigbares zu hinterlassen).
 */
export async function reduceChatMediaToPreview(id: string): Promise<number> {
  // 940: Ohne ausdrückliche Erlaubnis dieses Geräts wird NICHTS ersetzt. Der
  // Riegel sitzt bewusst hier unten am Ersetzer und nicht nur beim Aufrufer —
  // so kommt auch ein künftiger Weg nicht daran vorbei.
  if (!mayReplaceOriginalWithPreview()) return 0;
  const media = await getChatMedia(id);
  // Großes Medium: das Spiegelbild entsteht direkt aus den rohen Bytes
  // (`makePreview` nimmt einen Blob). Sonst gälte „Behalten je Gerät"
  // ausgerechnet für die größten Medien nicht — also für die, bei denen es am
  // meisten bringt.
  if (media?.blob) {
    const info = { mime: media.mime || media.blob.type, sizeBytes: media.blob.size };
    if (!shouldMakePreview(info.mime, info.sizeBytes)) return 0;
    const preview = media.preview ?? (await makePreview(media.blob, info.mime));
    if (!preview) return 0; // nicht vorschaubar → Original NICHT wegwerfen
    const freedBytes = media.blob.size - new Blob([preview]).size;
    const next: ChatMedia = { ...media, dataUrl: "", preview };
    delete next.blob;
    await putChatMedia(next);
    releaseObjectUrl(id); // die alte Adresse hielte sonst den Blob am Leben
    return Math.max(0, freedBytes);
  }
  if (!media || !media.dataUrl) return 0; // weg oder schon reduziert
  const info = dataUrlToBlob(media.dataUrl);
  if (!info || !shouldMakePreview(info.mime, info.sizeBytes)) return 0;
  // Bilder UND Videos (851ai): das Video-Spiegelbild ist ein Poster-Standbild
  // (`makeVideoPreview`). Beide werden auf einem Vorschau-Gerät angezeigt — das Bild
  // inline (`ImageBubble`), das Video als Poster-Kachel in der Datei-Zeile
  // (`VideoFileBubble`), beide mit „Original laden". `shouldMakePreview` hat schon
  // auf Foto/Video ≥ 512 KB gefiltert; ein Dokument käme hier gar nicht an.
  const preview = media.preview ?? (await makePreviewFromDataUrl(media.dataUrl));
  if (!preview) return 0; // nicht vorschaubar → Original NICHT wegwerfen
  // Freigemachte Bytes = Original-DataURL minus Spiegelbild (beide als gespeicherte
  // UTF-8-Bytes gemessen, dasselbe Maß wie `sumChatMediaBytes`).
  const freedBytes = new Blob([media.dataUrl]).size - new Blob([preview]).size;
  await putChatMedia({ ...media, dataUrl: "", preview });
  return Math.max(0, freedBytes);
}

/**
 * Holt das Volloriginal eines reduzierten Chat-Mediums aus der eigenen Cloud —
 * der „Original laden"-Weg (851ag, Cloud-Variante). Gibt die DataURL zurück, die
 * der Aufrufer NUR zum Anzeigen hält (kein erneutes Ablegen: das Gerät bleibt ein
 * Vorschau-Gerät, nichts oszilliert zwischen voll und reduziert). `null`, wenn die
 * Cloud gerade nicht erreichbar ist oder nichts dort liegt — dann bleibt es beim
 * Spiegelbild (ausdrücklich in Ordnung, Nutzersache: „Cloud gerade weg = kein
 * Zugriff", 851f). Kein Aregoland-Server im Pfad.
 */
export async function fetchChatMediaOriginal(id: string, origin: ChatMediaOrigin): Promise<string | null> {
  // Dynamischer Import: der Sicherungs-Motor zieht eine schwere, browser-gebundene
  // Abhängigkeits-Kette (Push/Signal) — die soll erst laden, wenn dieser Weg
  // wirklich läuft (im Browser, auf Antippen), nicht schon beim Modul-Laden. So
  // bleibt `chat-media.ts` in den Node-Smoke-Tests importierbar.
  const { fetchBinaryItemFromCloud } = await import("@/app/lib/cloud-backup-engine");
  const blob = await fetchBinaryItemFromCloud(categoryForOrigin(origin), id);
  if (!blob) return null;
  // Großes Medium: rohe Bytes im Umschlag — als Objekt-Adresse anzeigen, NICHT
  // erst zu einer Zeichenkette machen (genau das ginge bei der Größe nicht).
  const raw = await readRawHeader(blob);
  if (raw) return URL.createObjectURL(raw.body);
  const dataUrl = await blob.text();
  return dataUrl.startsWith("data:") ? dataUrl : null;
}
