/**
 * cloud-transfer-engine.ts — Wiederaufnehmbarer, gestückelter Direkt-Transfer-
 * Motor für die Wolke (Aufgabe 524, Baustein 1; Aras 524p „wie Torrent", CEO 524aj).
 *
 * WARUM: Aras' Wunsch (524p): beliebig große Dateien direkt zwischen Gerät und
 * Speicher schieben, OHNE Angst vor Unterbrechung — nach einem Abbruch dort
 * weitermachen, wo es aufgehört hat. Dieser Motor treibt die Eigenbau-Adapter
 * (Baustein 0, `cloud-storage-adapter.ts`) und legt das Stückeln, das
 * Fortschritts-Tracking, die Wiederaufnahme und die Drossel darüber.
 *
 * KEIN SERVER-STATE: Der Fortschritt liegt rein lokal (localStorage), pro
 * Transfer ein Eintrag. Bei S3 hält der Anbieter selbst die offene Multipart-
 * Sitzung (uploadId) — wir merken sie uns lokal und setzen nach Abbruch genau
 * dort fort. Kein Byte und kein Index landet beim Aregoland-Server.
 *
 * STRATEGIE pro Anbieter (aus den Adapter-Fähigkeiten):
 *   • resumableUpload (S3): Multipart — pro Teil ein Upload, ETag + Teil-Hash
 *     lokal gemerkt. Abbruch → Wiederaufnahme ab dem letzten bestätigten Teil.
 *   • sonst (WebDAV/Google Drive): Voll-PUT. Bei Abbruch Neustart des Objekts
 *     (kein Anbieter-seitiger Teil-Upload). Ehrliche Grenze, dokumentiert.
 *   • Download: Range-GET in Stücken, wenn der Adapter es kann und die Größe
 *     bekannt ist — sonst Voll-GET.
 *
 * DROSSEL (Baustein 2, 524z; Download 579): Sende- UND Empfangspfad ziehen jeden
 * Chunk durch einen Token-Bucket (`transfer-throttle.ts`). Die Pacing-Granularität
 * ist die Teil-Größe (Multipart-Upload / Range-Download) bzw. die ganze Datei
 * (Voll-PUT / Voll-GET, dann Vor-Verzug). Up- und Download haben je eine eigene
 * Rate (`UploadOptions.rateBytesPerSec` / `DownloadOptions.rateBytesPerSec`).
 *
 * INTEGRITÄT: Pro hochgeladenem Teil ein SHA-256. Bei der Wiederaufnahme wird der
 * neu geschnittene Teil gehasht und gegen den gemerkten Hash geprüft — stimmt er
 * nicht (Quelle hat sich geändert), wird der Transfer von vorn begonnen.
 */

import { createTokenBucket, type TokenBucket } from '@/app/lib/transfer-throttle';
import {
  throughTransferGate,
  type TransferKind,
  type TransferPass,
} from '@/app/lib/transfer-gate';
import type { MultipartSession, StorageAdapter } from '@/app/lib/cloud-storage-adapter';
import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

/**
 * Bedingter Schreibvorgang abgewiesen, weil das Objekt schon existiert (HTTP 412).
 * Per Enten-Typ geprüft (`status === 412`), damit der Motor NICHT den Adapter zur
 * Laufzeit importieren muss — der zieht native HTTP/OAuth-Abhängigkeiten nach, die
 * der reine Transport-Motor nicht braucht. (`StorageAdapterError` trägt `status`.)
 */
function isAlreadyExists(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { status?: number }).status === 412;
}

/** Standard-Chunk-Größe: 8 MiB (über S3-Mindest-Teilgröße 5 MiB). */
export const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
const PROGRESS_PREFIX = 'aregoland_cloud_transfer_';

// ── Fortschritts-Ablage (lokal, kein Server) ────────────────────────────────────

interface UploadProgress {
  v: 1;
  key: string;
  size: number;
  chunkSize: number;
  uploadId: string;
  parts: Array<{ partNumber: number; etag: string; sha256: string }>;
  updatedAt: number;
}

const progressKeyOf = localKeyFamily(PROGRESS_PREFIX, {
  stays: "transport",
  why: "Fortschritt eines geteilten Hochladens, um es auf diesem Gerät fortzusetzen.",
});

function progressKey(transferId: string): LocalKey {
  return progressKeyOf(transferId);
}

function readProgress(transferId: string): UploadProgress | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(progressKey(transferId));
    return raw ? (JSON.parse(raw) as UploadProgress) : null;
  } catch {
    return null;
  }
}

function writeProgress(transferId: string, p: UploadProgress): void {
  if (typeof localStorage === 'undefined') return;
  writeLocal(progressKey(transferId), JSON.stringify(p));
}

function clearProgress(transferId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(progressKey(transferId));
  } catch {
    /* ignorieren */
  }
}

// ── Hilfen ──────────────────────────────────────────────────────────────────────

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function toBytes(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  const view = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < view.length; i++) out += view[i].toString(16).padStart(2, '0');
  return out;
}

/** Zerlegt eine Größe in [start,end]-Stücke (end inklusive). Exportiert für Tests. */
export function planChunks(size: number, chunkSize: number): Array<{ index: number; start: number; end: number }> {
  const out: Array<{ index: number; start: number; end: number }> = [];
  if (size <= 0) return out;
  const cs = Math.max(1, chunkSize);
  let index = 0;
  for (let start = 0; start < size; start += cs) {
    const end = Math.min(start + cs, size) - 1;
    out.push({ index, start, end });
    index += 1;
  }
  return out;
}

// ── Optionen ──────────────────────────────────────────────────────────────────

export interface UploadOptions {
  /** Stabiler Schlüssel für die Wiederaufnahme (Default: der storage_key). */
  transferId?: string;
  contentType?: string;
  chunkSize?: number;
  /** Max. Upload-Rate in Bytes/Sekunde (0 = unbegrenzt). Drossel (524z). */
  rateBytesPerSec?: number;
  /** Vorgefertigter Token-Bucket (z.B. für Tests / geteilte Drossel). */
  tokenBucket?: TokenBucket;
  signal?: AbortSignal;
  /** Fortschritts-Rückruf (hochgeladene Bytes, Gesamt-Bytes). */
  onProgress?: (uploaded: number, total: number) => void;
  /**
   * Dopplungsfreier Upload (577e): erst beim Anbieter fragen „schon da?" (HEAD),
   * sonst bedingt schreiben (If-None-Match). Liegt das Objekt schon (oder gewinnt
   * ein anderes Gerät das Rennen → 412), wird NICHT erneut hochgeladen
   * (`{ deduped: true }`). Für das Mehr-Geräte-Auslagern desselben Ordners ohne
   * Koordinations-Server — der Object-Storage entscheidet selbst, erster gewinnt.
   */
  conditional?: boolean;
  /**
   * Art der Übertragung für die gemeinsame Schleuse (894, `transfer-gate.ts`) —
   * sie entscheidet Vorrang und Tempo. Vorgabe `cloud`; die Haus-Wege reichen
   * `community` durch, damit ein Haus-Anhang nicht hinter einer Wolke-Sicherung
   * ansteht.
   */
  kind?: TransferKind;
}

/** Ergebnis eines Uploads. `deduped` = die Bytes lagen schon in der Wolke. */
export interface UploadResult {
  deduped: boolean;
}

export interface DownloadOptions {
  size?: number;
  chunkSize?: number;
  signal?: AbortSignal;
  /** Erwarteter SHA-256 der ganzen Datei (hex) — wenn gesetzt, wird verifiziert. */
  expectedSha256?: string;
  signalCheck?: () => void;
  onProgress?: (downloaded: number, total: number) => void;
  /** 579 — max. Download-Rate in Bytes/Sekunde (0 = unbegrenzt). Drossel. */
  rateBytesPerSec?: number;
  /** Vorgefertigter Token-Bucket (z.B. für Tests / geteilte Drossel). */
  tokenBucket?: TokenBucket;
  /** Art der Übertragung für die gemeinsame Schleuse (894). Vorgabe `cloud`. */
  kind?: TransferKind;
}

// ── Upload ──────────────────────────────────────────────────────────────────────

/**
 * Lädt `data` direkt über den Adapter zum Speicher hoch — wiederaufnehmbar (S3
 * Multipart) bzw. als Voll-PUT (sonst). Wirft `AbortError` bei Abbruch und LÄSST
 * den Fortschritt stehen, damit ein erneuter Aufruf fortsetzt. Erst nach
 * erfolgreichem Abschluss wird der Fortschritt gelöscht.
 *
 * Mit `opts.conditional` dopplungsfrei (577e): liegt das Objekt schon, wird es
 * NICHT erneut geschrieben (`{ deduped: true }`).
 */
export async function uploadFile(
  adapter: StorageAdapter,
  key: string,
  data: Uint8Array | ArrayBuffer,
  opts: UploadOptions = {},
): Promise<UploadResult> {
  // Durch die gemeinsame Schleuse (894): sie ordnet den Vorrang und hält das
  // app-weite Tempo. Der Rahmen gibt den Platz auch bei Abbruch/Fehler frei —
  // der Rumpf hat mehrere Ausgänge (dedupe, 412, Abbruch).
  return throughTransferGate(opts.kind ?? 'cloud', 'send', (pass) =>
    uploadThroughGate(pass, adapter, key, data, opts),
  );
}

async function uploadThroughGate(
  pass: TransferPass,
  adapter: StorageAdapter,
  key: string,
  data: Uint8Array | ArrayBuffer,
  opts: UploadOptions,
): Promise<UploadResult> {
  const body = toBytes(data);
  const size = body.length;
  const chunkSize = Math.max(1, opts.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const transferId = opts.transferId ?? key;
  const contentType = opts.contentType ?? 'application/octet-stream';
  const bucket = opts.tokenBucket ?? createTokenBucket(opts.rateBytesPerSec ?? 0);
  const signal = opts.signal;
  const checkAbort = () => { if (signal?.aborted) throw abortError(); };
  const cond = opts.conditional ? { ifNoneMatch: true } : undefined;

  // Dopplungs-Vorabfrage (577e): Liegt das Objekt schon beim Anbieter, sparen wir
  // den ganzen Upload. Das ist der „schon da?"-Pfad ohne Koordinations-Server —
  // der Storage selbst antwortet. (Das Wett-Rennen zweier gleichzeitiger Geräte
  // fängt zusätzlich der bedingte Schreibvorgang unten ab.)
  if (cond && adapter.exists) {
    checkAbort();
    try {
      if (await adapter.exists(key, signal)) { opts.onProgress?.(size, size); return { deduped: true }; }
    } catch { /* Vorabfrage unsicher → regulär weiter, der bedingte Write entscheidet */ }
  }

  // Voll-PUT-Weg: kleine Dateien ODER Adapter ohne Multipart.
  if (!adapter.capabilities.resumableUpload || size <= chunkSize ||
      !adapter.createMultipart || !adapter.uploadPart || !adapter.completeMultipart) {
    checkAbort();
    await pass.bytes(size);
    await bucket.take(size);
    checkAbort();
    try {
      await adapter.putWhole(key, body, contentType, signal, cond);
    } catch (e) {
      if (cond && isAlreadyExists(e)) {
        clearProgress(transferId);
        opts.onProgress?.(size, size);
        return { deduped: true }; // anderes Gerät war zuerst
      }
      throw e;
    }
    clearProgress(transferId);
    opts.onProgress?.(size, size);
    return { deduped: false };
  }

  // Multipart-Weg (wiederaufnehmbar).
  const plan = planChunks(size, chunkSize);
  const hashes: string[] = [];
  for (const chunk of plan) hashes.push(await sha256Hex(body.subarray(chunk.start, chunk.end + 1)));

  const freshSession = async (): Promise<{ session: MultipartSession; progress: UploadProgress }> => {
    checkAbort();
    const created = await adapter.createMultipart!(key, contentType, signal);
    const fresh: UploadProgress = { v: 1, key, size, chunkSize, uploadId: created.uploadId, parts: [], updatedAt: Date.now() };
    writeProgress(transferId, fresh);
    return { session: created, progress: fresh };
  };
  // 2949h: an old session the person can never finish is dropped, not retried
  // forever — locally and (best effort) at the provider.
  const dropSession = async (old: MultipartSession): Promise<void> => {
    clearProgress(transferId);
    try { await adapter.abortMultipart?.(key, old); } catch { /* best effort */ }
  };

  let progress = readProgress(transferId);
  // Vorhandenen Fortschritt nur übernehmen, wenn er zur aktuellen Quelle passt.
  let session: MultipartSession;
  let resumed = false;
  if (progress && progress.size === size && progress.chunkSize === chunkSize && progress.uploadId) {
    session = { uploadId: progress.uploadId, parts: progress.parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })) };
    resumed = true;
    // 2949h: one changed part means the source is not the one the session was
    // started for (e.g. encrypted again with a new file key — then EVERY part
    // differs). Mixing its old parts with new ones is never right: start over,
    // as the header promises, instead of re-uploading into the stale session.
    const stale = progress.parts.some((p) => {
      const h = hashes[p.partNumber - 1];
      return h === undefined || h !== p.sha256;
    });
    if (stale) {
      await dropSession(session);
      ({ session, progress } = await freshSession());
      resumed = false;
    }
  } else {
    if (progress) clearProgress(transferId); // veralteter/inkompatibler Stand
    ({ session, progress } = await freshSession());
  }

  // 2949h: the provider may have ended the session meanwhile (aborted, expired
  // by a lifecycle rule → 404 NoSuchUpload). Kept progress then stuck the file:
  // every retry failed on the same dead uploadId. A resumed session that the
  // provider no longer knows is replaced by a fresh one, once.
  const isDeadSession = (e: unknown): boolean =>
    resumed && typeof e === 'object' && e !== null && (e as { status?: number }).status === 404;

  const sendParts = async (): Promise<void> => {
    const doneByPart = new Map(progress!.parts.map((p) => [p.partNumber, p]));
    let uploaded = 0;
    for (const chunk of plan) {
      const partNumber = chunk.index + 1; // S3-Teile sind 1-basiert
      const slice = body.subarray(chunk.start, chunk.end + 1);
      const sha = hashes[chunk.index];
      const existing = doneByPart.get(partNumber);
      if (existing && existing.sha256 === sha) {
        uploaded += slice.length; // schon hochgeladen, exakt gleicher Inhalt
        opts.onProgress?.(uploaded, size);
        continue;
      }
      checkAbort();
      await pass.bytes(slice.length);
      await bucket.take(slice.length);
      checkAbort();
      const { etag } = await adapter.uploadPart!(key, session, partNumber, slice, signal);
      const part = { partNumber, etag, sha256: sha };
      // Teil im Session- UND Fortschritts-Stand ablegen (idempotent: gleicher Teil ersetzt).
      session.parts = session.parts.filter((p) => p.partNumber !== partNumber).concat({ partNumber, etag });
      progress!.parts = progress!.parts.filter((p) => p.partNumber !== partNumber).concat(part);
      progress!.updatedAt = Date.now();
      writeProgress(transferId, progress!);
      uploaded += slice.length;
      opts.onProgress?.(uploaded, size);
    }
  };

  try {
    await sendParts();
  } catch (e) {
    if (!isDeadSession(e)) throw e;
    clearProgress(transferId);
    ({ session, progress } = await freshSession());
    resumed = false;
    await sendParts();
  }

  checkAbort();
  try {
    try {
      await adapter.completeMultipart(key, session, signal, cond);
    } catch (e) {
      if (!isDeadSession(e)) throw e;
      // Dead session found only at the end (all parts were already there).
      clearProgress(transferId);
      ({ session, progress } = await freshSession());
      resumed = false;
      await sendParts();
      checkAbort();
      await adapter.completeMultipart(key, session, signal, cond);
    }
  } catch (e) {
    if (cond && isAlreadyExists(e)) {
      // Anderes Gerät hat das Zielobjekt zuerst fertiggestellt — unseren offenen
      // Multipart-Versuch aufräumen, nichts doppelt ablegen.
      try { await adapter.abortMultipart?.(key, session); } catch { /* best effort */ }
      clearProgress(transferId);
      opts.onProgress?.(size, size);
      return { deduped: true };
    }
    throw e;
  }
  clearProgress(transferId);
  return { deduped: false };
}

/**
 * Bricht einen unterbrochenen Multipart-Upload anbieter-seitig ab und löscht den
 * lokalen Fortschritt (z.B. wenn der Nutzer den Transfer endgültig verwirft).
 */
export async function cancelUpload(adapter: StorageAdapter, key: string, transferId?: string): Promise<void> {
  const id = transferId ?? key;
  const progress = readProgress(id);
  if (progress?.uploadId && adapter.abortMultipart) {
    try {
      await adapter.abortMultipart(key, { uploadId: progress.uploadId, parts: progress.parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })) });
    } catch {
      /* Anbieter-Aufräumen scheitert nicht hart — lokalen Stand trotzdem löschen. */
    }
  }
  clearProgress(id);
}

// ── Download ──────────────────────────────────────────────────────────────────

/**
 * Lädt eine Datei direkt über den Adapter herunter. Bei bekannter Größe und
 * Range-fähigem Adapter stückweise (erlaubt Wiederaufnahme innerhalb des Aufrufs
 * per Range), sonst Voll-GET. Prüft optional den Gesamt-SHA-256.
 */
export async function downloadFile(
  adapter: StorageAdapter,
  key: string,
  opts: DownloadOptions = {},
): Promise<Uint8Array> {
  // Empfangen zählt in der Schleuse als eigene Richtung (894) — ein Download
  // bremst also nicht den Upload aus und umgekehrt.
  return throughTransferGate(opts.kind ?? 'cloud', 'receive', (pass) =>
    downloadThroughGate(pass, adapter, key, opts),
  );
}

async function downloadThroughGate(
  pass: TransferPass,
  adapter: StorageAdapter,
  key: string,
  opts: DownloadOptions,
): Promise<Uint8Array> {
  const chunkSize = Math.max(1, opts.chunkSize ?? DEFAULT_CHUNK_SIZE);
  const signal = opts.signal;
  const checkAbort = () => { if (signal?.aborted) throw abortError(); };
  // 579 — Empfangs-Drossel: Token-Bucket bremst die heruntergeladenen Bytes ein.
  // Bei Range-Download (große Dateien) wirkt sie pro Stück echt; beim Voll-GET
  // bleibt nur Vor-Verzug, da der Anbieter die ganze Datei am Stück liefert.
  const bucket = opts.tokenBucket ?? createTokenBucket(opts.rateBytesPerSec ?? 0);
  let result: Uint8Array;

  if (adapter.capabilities.rangeDownload && opts.size && opts.size > chunkSize) {
    const total = opts.size;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of planChunks(total, chunkSize)) {
      checkAbort();
      const part = await adapter.getRange(key, chunk.start, chunk.end, signal);
      await pass.bytes(part.length);
      await bucket.take(part.length);
      // Defensiv: nur so viel schreiben, wie noch passt (verhindert RangeError,
      // falls ein Anbieter Range ignoriert und mehr Bytes liefert als erwartet).
      const writeLen = Math.min(part.length, total - offset);
      out.set(part.subarray(0, writeLen), offset);
      offset += writeLen;
      opts.onProgress?.(Math.min(offset, total), total);
      if (offset >= total) break;
    }
    result = out;
  } else {
    checkAbort();
    result = await adapter.getWhole(key, signal);
    await pass.bytes(result.length);
    await bucket.take(result.length);
    opts.onProgress?.(result.length, result.length);
  }

  if (opts.expectedSha256) {
    const actual = await sha256Hex(result);
    if (actual !== opts.expectedSha256) {
      throw new Error(`cloud_transfer_integrity_mismatch: ${actual} != ${opts.expectedSha256}`);
    }
  }
  return result;
}

/** Liegt ein wiederaufnehmbarer Upload-Fortschritt vor? (für UI „fortsetzen?"). */
export function hasResumableUpload(transferId: string): boolean {
  return readProgress(transferId) !== null;
}
