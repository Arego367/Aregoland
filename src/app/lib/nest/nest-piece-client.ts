/**
 * Nest-Stück-Client — Senden an und Holen vom immer-an Nest-Speicher-Gerät in
 * Stücken (2916c; Gegenstück: `daemon/nest/nest-uploads.js`, Routen in
 * `daemon/nest/byte-server.js`).
 *
 * Vorher ging eine Datei als EIN Body an das Nest: ganz im Speicher, eine
 * Verschlüsselung, kein Fortsetzen — und der Daemon musste eine Größen-Decke
 * ziehen. Jetzt:
 *
 *  - SENDEN: Upload öffnen (der Daemon prüft VORHER, ob der Inhalt passt, und
 *    sagt sonst 507 mit den Zahlen), dann nur die Stücke schicken, die dem Nest
 *    noch fehlen (seine Bitkarte), jedes mit `Blob.slice` gelesen und für sich
 *    verschlüsselt (`iv‖ct+tag`), dann `finish` — der Daemon prüft den
 *    Fingerabdruck und legt ab. Bricht es ab, macht der nächste Aufruf dort
 *    weiter, wo das Nest steht: nichts wird doppelt geschickt.
 *  - HOLEN: `?offset=&length=` Stück für Stück, Fingerabdruck mitlaufend
 *    geprüft, das Ergebnis ist ein Blob aus den Stücken.
 *
 * Nie liegt mehr als ein Stück im Arbeitsspeicher. Reine Funktionen über
 * `fetch` und Web-Crypto — der Transport (`nest-byte-transport.ts`) hält die
 * Warteschlange und entscheidet, wann gesendet wird.
 */

import { Sha256Stream } from "@/app/lib/sha256-stream";
import { nestFetch } from "@/app/lib/nest/nest-auth";

/** Gewünschte Stückgröße. Der Daemon darf eine andere festlegen — sie gilt. */
export const NEST_PIECE_BYTES = 8 * 1024 * 1024;
/** Ältere Nester (vor 2916b) kennen nur den Ganz-Weg; so groß darf er sein. */
export const NEST_LEGACY_MAX_BYTES = 256 * 1024 * 1024;
/** Ein Stück darf so lange dauern (8 MiB über eine langsame Leitung). */
const PIECE_TIMEOUT_MS = 180_000;
/** Kopf-Anfragen (öffnen, Stand, finish) — klein, darum knapp. */
const META_TIMEOUT_MS = 30_000;
/** Während das Nest den Fingerabdruck prüft (202), so oft nachfragen. */
const VERIFY_POLL_MS = 2_000;

/** Material zum Reden mit dem Nest (aus dem Konto-Geheimnis, `nest-byte-crypto.ts`). */
export interface NestPieceMaterial {
  key: CryptoKey;
  authToken: string;
}

/** Was das Nest bei „voll" meldet — für die Meldung an den Menschen. */
export interface NestFullInfo {
  /** `quota_exceeded` = das eingestellte Limit, `disk_full` = die Platte. */
  reason: "quota_exceeded" | "disk_full";
  neededBytes: number | null;
  usedBytes: number | null;
  limitBytes: number | null;
  /** Freier Platz (abzüglich Reserve) oder null — S3 kann ihn nicht messen. */
  freeBytes: number | null;
}

export type NestUploadOutcome =
  /** Liegt auf dem Nest (Fingerabdruck dort geprüft). */
  | { kind: "ok"; uploadId: string | null }
  /** Das Nest ist voll — nicht noch einmal versuchen, bis Platz da ist. */
  | { kind: "full"; info: NestFullInfo }
  /** Das Nest hat den Inhalt abgelehnt (Fingerabdruck passte nicht). */
  | { kind: "rejected" }
  /** Abgebrochen (Netz weg, Nest aus, Mobilfunk-Bremse) — der Stand bleibt auf dem Nest. */
  | { kind: "interrupted"; uploadId: string | null };

export interface NestUploadJob {
  hash: string;
  area: "photos" | "videos" | "documents";
  name: string;
  mime: string;
  blob: Blob;
  /** Bekannte Upload-Kennung aus einem früheren Anlauf (Fortsetzen). */
  uploadId?: string | null;
}

export interface NestUploadHooks {
  /** Vor jedem Stück: false = jetzt aufhören (z.B. Mobilfunk-Bremse, App gestoppt). */
  mayContinue?: () => boolean;
  /** Kennung, sobald das Nest sie vergeben hat — der Aufrufer merkt sie sich. */
  onUploadId?: (id: string) => void;
  /** Vor dem Senden eines Stücks (z.B. die Transfer-Schleuse). */
  beforePiece?: (bytes: number) => Promise<void>;
}

const base = (url: string) => url.replace(/\/+$/, "");

async function seal(key: CryptoKey, plain: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain as BufferSource);
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return out;
}

async function open(key: CryptoKey, enc: Uint8Array): Promise<Uint8Array | null> {
  if (enc.length < 12 + 16) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: enc.subarray(0, 12) as BufferSource }, key, enc.subarray(12) as BufferSource,
    ));
  } catch {
    return null;
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function fullInfo(body: Record<string, unknown> | null): NestFullInfo {
  return {
    reason: body?.error === "disk_full" ? "disk_full" : "quota_exceeded",
    neededBytes: num(body?.neededBytes),
    usedBytes: num(body?.usedBytes),
    limitBytes: num(body?.limitBytes),
    freeBytes: num(body?.freeBytes),
  };
}

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try { return await res.json() as Record<string, unknown>; } catch { return null; }
}

/** Upload-Stand, wie das Nest ihn meldet (öffnen oder GET). */
interface UploadState {
  id: string;
  state: string;
  pieceBytes: number;
  pieces: number;
  have: Uint8Array;
}

function parseState(body: Record<string, unknown> | null): UploadState | null {
  if (!body || typeof body.id !== "string") return null;
  const pieceBytes = num(body.pieceBytes);
  const pieces = num(body.pieces);
  if (pieceBytes == null || pieces == null) return null;
  let have = new Uint8Array(Math.ceil(pieces / 8));
  if (typeof body.have === "string") {
    try {
      const raw = Uint8Array.from(atob(body.have), (c) => c.charCodeAt(0));
      have.set(raw.subarray(0, have.length));
    } catch { have = new Uint8Array(Math.ceil(pieces / 8)); }
  }
  return { id: body.id, state: typeof body.state === "string" ? body.state : "", pieceBytes, pieces, have };
}

/**
 * Eine Datei in Stücken auf EIN Nest bringen — oder dort weitermachen, wo ein
 * früherer Anlauf stehen blieb. Wirft nie; jedes Ende ist ein {@link NestUploadOutcome}.
 */
export async function uploadToNest(
  url: string, mat: NestPieceMaterial, job: NestUploadJob, hooks: NestUploadHooks = {},
): Promise<NestUploadOutcome> {
  // Unterschrieben je Anfrage (2916f) — das Token selbst geht nicht mit.
  const send = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken);
  let uploadId: string | null = job.uploadId ?? null;
  try {
    // 1. Stand holen: bekannte Kennung zuerst (GET), sonst öffnen. Öffnen ist
    //    auf dem Nest ohnehin wiederholbar — läuft derselbe Inhalt schon, kommt
    //    genau dieser Upload zurück.
    let st: UploadState | null = null;
    if (uploadId) {
      const res = await send(`${base(url)}/nest/upload/${uploadId}`, {
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
      });
      if (res.ok) {
        st = parseState(await readJson(res));
        if (st && st.state !== "open") st = null; // beendet/gescheitert → neu öffnen
      }
    }
    if (!st) {
      const head = await seal(mat.key, new TextEncoder().encode(JSON.stringify({
        hash: job.hash, area: job.area, name: job.name, mime: job.mime,
        totalBytes: job.blob.size, pieceBytes: NEST_PIECE_BYTES,
      })));
      const res = await send(`${base(url)}/nest/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: head as BodyInit,
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
      });
      // Ein Nest von vor 2916b kennt den Stück-Weg nicht → der alte Ganz-Weg,
      // solange die Datei dafür klein genug ist.
      if (res.status === 404) return await legacyUpload(url, mat, job);
      const body = await readJson(res);
      if (res.status === 507) return { kind: "full", info: fullInfo(body) };
      if (!res.ok) return { kind: "interrupted", uploadId: null };
      if (body?.state === "done") return { kind: "ok", uploadId: null };
      st = parseState(body);
      if (!st) return { kind: "interrupted", uploadId: null };
    }
    uploadId = st.id;
    hooks.onUploadId?.(uploadId);

    // 2. Nur die fehlenden Stücke.
    for (let n = 0; n < st.pieces; n++) {
      if (st.have[n >> 3] & (1 << (n & 7))) continue;
      if (hooks.mayContinue && !hooks.mayContinue()) return { kind: "interrupted", uploadId };
      const start = n * st.pieceBytes;
      const piece = new Uint8Array(await job.blob.slice(start, Math.min(job.blob.size, start + st.pieceBytes)).arrayBuffer());
      const body = await seal(mat.key, piece);
      await hooks.beforePiece?.(body.length);
      const res = await send(`${base(url)}/nest/upload/${uploadId}/${n}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: body as BodyInit,
        signal: AbortSignal.timeout(PIECE_TIMEOUT_MS),
      });
      if (res.status === 507) return { kind: "full", info: fullInfo(await readJson(res)) };
      if (!res.ok) return { kind: "interrupted", uploadId: res.status === 404 || res.status === 409 ? null : uploadId };
    }

    // 3. Abschließen — das Nest prüft den Fingerabdruck über das Ganze.
    let res = await send(`${base(url)}/nest/upload/${uploadId}/finish`, {
      method: "POST", signal: AbortSignal.timeout(META_TIMEOUT_MS + 30_000),
    });
    let body = await readJson(res);
    while (res.status === 202) {
      if (hooks.mayContinue && !hooks.mayContinue()) return { kind: "interrupted", uploadId };
      await new Promise((r) => setTimeout(r, VERIFY_POLL_MS));
      res = await send(`${base(url)}/nest/upload/${uploadId}`, { signal: AbortSignal.timeout(META_TIMEOUT_MS) });
      body = await readJson(res);
      if (!res.ok) return { kind: "interrupted", uploadId: null };
      if (body?.state === "verifying") continue;
      if (body?.state === "done") return { kind: "ok", uploadId };
      // Gescheitert: dieselben Gründe wie bei finish selbst.
      if (body?.error === "hash_mismatch") return { kind: "rejected" };
      if (body?.error === "quota_exceeded" || body?.error === "disk_full") return { kind: "full", info: fullInfo(body) };
      if (body?.state === "open") return { kind: "interrupted", uploadId };
      return { kind: "interrupted", uploadId: null };
    }
    if (res.ok && body?.hash === job.hash) return { kind: "ok", uploadId };
    if (res.status === 409 && body?.error === "hash_mismatch") return { kind: "rejected" };
    if (res.status === 507) return { kind: "full", info: fullInfo(body) };
    return { kind: "interrupted", uploadId: res.status === 409 ? uploadId : null };
  } catch {
    return { kind: "interrupted", uploadId };
  }
}

/** Der Ganz-Weg für Nester von vor 2916b (`PUT /nest/object`, ganzer Body). */
async function legacyUpload(url: string, mat: NestPieceMaterial, job: NestUploadJob): Promise<NestUploadOutcome> {
  if (job.blob.size > NEST_LEGACY_MAX_BYTES) return { kind: "interrupted", uploadId: null };
  const send = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken);
  const body = await seal(mat.key, new Uint8Array(await job.blob.arrayBuffer()));
  const res = await send(`${base(url)}/nest/object`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Nest-Area": job.area,
      "X-Nest-Hash": job.hash,
      // Name und MIME gehen hier NICHT mehr im Klartext mit (2916f) — dieser
      // Weg ist nur noch für Nester von vor 2916b; der Stück-Weg trägt beides
      // im verschlüsselten Kopf.
    },
    body: body as BodyInit,
  });
  if (res.status === 507) return { kind: "full", info: fullInfo(await readJson(res)) };
  if (res.status === 409) return { kind: "rejected" };
  if (!res.ok) return { kind: "interrupted", uploadId: null };
  const json = await readJson(res);
  return json?.hash === job.hash ? { kind: "ok", uploadId: null } : { kind: "interrupted", uploadId: null };
}

/**
 * 2949f (M2): Does the Nest at `url` really hold `hash`? Asked with a fresh
 * number; the answer counts only with an HMAC under the account token over hash
 * and number (`GET /nest/held`, `byte-server.js`). The plain `{hash}` of a
 * finished upload is no such proof — on an `http://` address anyone in between
 * could send it, and the app drops its local original on a confirmation.
 * `false` for a Nest from before 2949f (it does not know the route): the upload
 * stays done, only the original is kept.
 */
export async function nestProvesHeld(url: string, mat: NestPieceMaterial, hash: string): Promise<boolean> {
  try {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    const res = await nestFetch(`${base(url)}/nest/held/${hash}?n=${nonce}`, {
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
    }, mat.authToken);
    if (!res.ok) return false;
    const body = await readJson(res);
    if (body?.held !== true || typeof body.proof !== "string") return false;
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(mat.authToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`nest-held\n${hash}\n${nonce}`)));
    const expected = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
    return body.proof === expected;
  } catch {
    return false;
  }
}

/**
 * Einen Inhalt von EINEM Nest holen — Stück für Stück, Fingerabdruck
 * mitlaufend geprüft. `null`, wenn das Nest ihn nicht hat, nicht erreichbar ist
 * oder der Fingerabdruck nicht passt. Ein Nest von vor 2916b bekommt den
 * Ganz-Weg.
 */
export async function downloadFromNest(
  url: string, mat: NestPieceMaterial, hash: string, opts: { mime?: string; timeoutMs?: number } = {},
): Promise<Blob | null> {
  // Unterschrieben je Anfrage (2916f) — das Token selbst geht nicht mit.
  const send = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken);
  const timeout = opts.timeoutMs ?? PIECE_TIMEOUT_MS;
  try {
    const hasher = new Sha256Stream();
    const parts: Blob[] = [];
    let offset = 0;
    let size = -1;
    do {
      const res = await send(`${base(url)}/nest/object/${hash}?offset=${offset}&length=${NEST_PIECE_BYTES}`, {
        signal: AbortSignal.timeout(timeout),
      });
      if (res.status === 404 && offset === 0) return await legacyDownload(url, mat, hash, opts.mime, timeout);
      if (!res.ok) return null;
      const total = Number(res.headers.get("x-nest-size"));
      if (!Number.isFinite(total) || total < 0) return null;
      size = total;
      const piece = await open(mat.key, new Uint8Array(await res.arrayBuffer()));
      if (!piece) return null;
      if (piece.length === 0 && offset < size) return null;
      hasher.update(piece);
      parts.push(new Blob([piece as BlobPart]));
      offset += piece.length;
    } while (offset < size);
    if (hasher.digestHex() !== hash) return null; // Fingerabdruck MUSS passen
    return new Blob(parts, { type: opts.mime || "application/octet-stream" });
  } catch {
    return null;
  }
}

async function legacyDownload(
  url: string, mat: NestPieceMaterial, hash: string, mime: string | undefined, timeout: number,
): Promise<Blob | null> {
  const send = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken);
  const res = await send(`${base(url)}/nest/object/${hash}`, {
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) return null;
  const bytes = await open(mat.key, new Uint8Array(await res.arrayBuffer()));
  if (!bytes) return null;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash) return null;
  return new Blob([bytes as BlobPart], { type: mime || "application/octet-stream" });
}
