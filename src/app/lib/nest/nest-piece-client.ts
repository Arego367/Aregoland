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
 *
 * 4307h — SEALED AT REST (`core/src/formats/nest_rest.rs`, web adapter
 * `nest-rest-crypto.ts`). The Nest may run on a rented server or keep its
 * bytes in S3, so it must learn nothing about the files. This device seals
 * every object before it leaves, with keys from the account secret the Nest
 * never holds: 1 MiB plaintext pieces, each AES-GCM under the object's key
 * (deterministic — the same file seals to the same bytes everywhere). The
 * upload names the object by its address (an HMAC of the plain hash), its
 * pieces are slices of the SEALED object (still each in the transport seal),
 * and `finish` announces `ctHash` (SHA-256 of the sealed object) and the
 * sealed meta (area, name, type, size, plain hash, ctHash). Reading back maps
 * plaintext to sealed pieces, opens each (AES-GCM checks every piece) and
 * checks the plain hash on whole reads. A Nest from before (no `rest: 1` on
 * its health) gets no upload: it would keep the plaintext.
 */

import { openSha256Stream } from "@/app/lib/sha256-stream";
import { nestFetch } from "@/app/lib/nest/nest-auth";
import { PIECE_SEAL_BYTES } from "@/app/lib/nest/nest-byte-crypto";
import { seal2For, type Seal2Key } from "@/app/lib/nest/nest-seal2";
import { queryCard, CoreCard, cardsReady, whenCards } from "@/app/lib/core/app-core";
import { nestTakesRest } from "@/app/lib/nest/nest-auth";
import {
  nestRestAddress, nestRestObjectKey, nestRestSealedLen, nestRestPlainLen, nestRestPieceAt,
  nestRestPiecesForRange, nestRestSealPiece, nestRestOpenPiece, nestRestSealMeta, nestRestOpenMeta,
  nestRestHeldMatches, type NestRestKeys,
} from "@/app/lib/nest/nest-rest-crypto";

/** 3835l: the answers' rules are the core's (`core/src/cards/cloud/nest_pieces.rs`). */
const rules = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestPieces: q });
const bodyText = (b: unknown): string | undefined => (b === null || b === undefined ? undefined : JSON.stringify(b));
/** 5200f: the upload's outcome machine is the core's (`nest_upload.rs`, part `nestUpload`). */
const up = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestUpload: { q, ...args } });
const upJson = <T>(q: string, args: Record<string, unknown> = {}): T => JSON.parse(up<string>(q, args)) as T;
const jt = (v: unknown): string => JSON.stringify(v ?? null);
type Step = { do: "end" | "full" | "done" | "state" | "next" | "poll" | "continue"; outcome?: NestUploadOutcome };
interface UploadLimits { metaMs: number; pieceMs: number; verifyPollMs: number; finishMs: number }

/** Plain bytes of one at-rest piece (`nest_rest.rs` REST_PIECE) and its sealed size. */
const REST_PIECE = 1024 * 1024;
const REST_SEALED_PIECE = REST_PIECE + 16;
/**
 * Gewünschte Stückgröße. Der Daemon darf eine andere festlegen — sie gilt.
 * 4307h: eight sealed at-rest pieces, so an upload piece cuts no sealed piece.
 */
export const NEST_PIECE_BYTES = 8 * REST_SEALED_PIECE;
// 5200q: a piece's wait (180 s, 8 MiB over a slow line) is the core's (`readLimits`).
// 5200f: the upload's waits (a head request 30 s, a piece 180 s, the verify
// poll every 2 s, the finish 60 s) are the core's (`up("limits")`).

/** Material zum Reden mit dem Nest (aus dem Konto-Geheimnis, `nest-byte-crypto.ts`). */
export interface NestPieceMaterial {
  key: Uint8Array;
  authToken: string;
  /**
   * 4307h: the at-rest keys of THIS Nest (from its rest secret R, 4307p,
   * `nest-rest-secret.ts`) — never sent to the Nest. null while R cannot be
   * had: then nothing goes up, and only objects from before are read.
   */
  rest: NestRestKeys | null;
}

/** 4307h: what the sealed meta of an object says (only account devices open it). */
export interface NestObjectMeta {
  v: 1;
  area: string;
  name: string;
  mime: string;
  /** Plain size. */
  size: number;
  /** Plain SHA-256 hex — the app's content key. */
  hash: string;
  /** SHA-256 hex of the sealed object (the held proof v2 is over it). */
  ctHash: string;
}

/** Opens an object's sealed meta and checks it belongs to `addr`; null when not. */
export async function openObjectMeta(rest: NestRestKeys, addr: string, sealed: string): Promise<NestObjectMeta | null> {
  const m = await nestRestOpenMeta<NestObjectMeta>(rest, sealed);
  if (!cardsReady()) await whenCards();
  // 5200f: the meta's form (a 64-hex fingerprint and sealed hash) is the core's.
  if (!m || !up<boolean>("metaOk", { m: jt(m) })) return null;
  // The meta names its own content: a meta moved to another address does not count.
  if ((await nestRestAddress(rest, m.hash)) !== addr) return null;
  return m;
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
  /**
   * Liegt auf dem Nest (Fingerabdruck der versiegelten Bytes dort geprüft).
   * `ctHash` (4307h): the hash of the sealed object, for the held proof v2 —
   * null when it could not be known (then no proof counts).
   */
  | { kind: "ok"; uploadId: string | null; ctHash: string | null }
  /** Das Nest ist voll — nicht noch einmal versuchen, bis Platz da ist. */
  | { kind: "full"; info: NestFullInfo }
  /** Das Nest hat den Inhalt abgelehnt (Fingerabdruck passte nicht). */
  | { kind: "rejected" }
  /**
   * Abgebrochen (Netz weg, Nest aus, Mobilfunk-Bremse) — der Stand bleibt auf dem Nest.
   * `why` (4465c): which step stopped, for the diagnostics line only — #198
   * showed `result=interrupted` every 10–20 min overnight and not why.
   * `outdated` (4307h): the Nest keeps no content sealed at rest yet — it gets
   * nothing until it is updated.
   */
  | { kind: "interrupted"; uploadId: string | null; outdated?: boolean; why?: string };

export interface NestUploadJob {
  hash: string;
  /** 4225z/A: `folders` = the content of a synced folder (folder-store.js on the Nest). */
  area: "photos" | "videos" | "documents" | "folders";
  name: string;
  mime: string;
  blob: Blob;
  /** Bekannte Upload-Kennung aus einem früheren Anlauf (Fortsetzen). */
  uploadId?: string | null;
  /**
   * 4307h: the object stands on its own on the Nest (default: every area but
   * `folders`) — a folder file's object goes once no folder entry names it.
   */
  pin?: boolean;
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


/** What the Nest says when it is full (the core reads the answer). */
function fullInfo(body: Record<string, unknown> | null): NestFullInfo {
  const i = JSON.parse(rules<string>({ q: "fullInfo", body: bodyText(body) })) as NestFullInfo;
  return { reason: i.reason, neededBytes: i.neededBytes, usedBytes: i.usedBytes, limitBytes: i.limitBytes, freeBytes: i.freeBytes };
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
  const text = rules<string | null>({ q: "parseState", body: bodyText(body) });
  if (text === null) return null;
  const s = JSON.parse(text) as { id: string; state: string; pieceBytes: number; pieces: number; have: string };
  return { id: s.id, state: s.state, pieceBytes: s.pieceBytes, pieces: s.pieces, have: Uint8Array.from(atob(s.have), (c) => c.charCodeAt(0)) };
}

/** The plain SHA-256 hex of bytes (whole, small). */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 4307h: seals a Blob piece by piece, in order — one 1 MiB plaintext slice in
 * memory at a time. `onSealed` gets each sealed piece; the result is ctHash.
 */
async function sealStream(
  objKey: CryptoKey, blob: Blob, onSealed: (sealed: Uint8Array, last: boolean) => Promise<boolean | void>,
): Promise<string | null> {
  const hasher = await openSha256Stream();
  for (let i = 0; ; i++) {
    const at = await nestRestPieceAt(blob.size, i);
    if (!at) break;
    const plain = new Uint8Array(await blob.slice(at.plainOffset, at.plainOffset + at.plainLen).arrayBuffer());
    const sealed = await nestRestSealPiece(objKey, i, at.last, plain);
    hasher.update(sealed);
    if ((await onSealed(sealed, at.last)) === false) return null;
  }
  return hasher.digestHex();
}

/**
 * Eine Datei in Stücken auf EIN Nest bringen — oder dort weitermachen, wo ein
 * früherer Anlauf stehen blieb. Wirft nie; jedes Ende ist ein {@link NestUploadOutcome}.
 *
 * 4307h: sealed at rest (see the head of this file). The file is sealed
 * while it is read: each sealed 1 MiB piece goes into the hash of the sealed
 * object and into the upload piece it belongs to; an upload piece the Nest
 * already holds is sealed (for the hash) but not sent again.
 */
export async function uploadToNest(
  url: string, mat: NestPieceMaterial, job: NestUploadJob, hooks: NestUploadHooks = {},
): Promise<NestUploadOutcome> {
  // Unterschrieben je Anfrage (2916f) — das Token selbst geht nicht mit.
  const send = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken);
  // 6116ba: a body the byte key seals — in `nestFetch` (plain inside v2); the answers are plain.
  const sendPiece = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken, { piece: { key: mat.key } });
  let uploadId: string | null = job.uploadId ?? null;
  if (!cardsReady()) await whenCards(); // 5200f: every turn below is the core's
  const L = upJson<UploadLimits>("limits");
  try {
    // 0. Only a Nest that keeps content sealed at rest gets it (4307h); 4307p:
    //    without this Nest's rest secret nothing is sealed — it waits.
    const rest = await nestTakesRest(url, mat.authToken);
    const gate = upJson<NestUploadOutcome | null>("restGate", { rest, keys: !!mat.rest, uploadId: jt(uploadId) });
    if (gate) return gate;
    const keys = mat.rest!;
    const addr = await nestRestAddress(keys, job.hash);
    const objKey = await nestRestObjectKey(keys, job.hash);
    const sealedSize = await nestRestSealedLen(job.blob.size);
    const pin = up<boolean>("pin", { pin: jt(job.pin), area: job.area });

    // 1. Stand holen: bekannte Kennung zuerst (GET), sonst öffnen. Öffnen ist
    //    auf dem Nest ohnehin wiederholbar — läuft derselbe Inhalt schon, kommt
    //    genau dieser Upload zurück.
    let st: UploadState | null = null;
    if (uploadId) {
      const res = await send(`${base(url)}/nest/upload/${uploadId}`, {
        signal: AbortSignal.timeout(L.metaMs),
      });
      if (res.ok) {
        const body = await readJson(res);
        st = parseState(body);
        // beendet/gescheitert, oder ein anderer Inhalt → neu öffnen
        if (!up<boolean>("resumeKeep", { st: jt(st), body: jt(body), addr })) st = null;
      }
    }
    if (!st) {
      const head = new TextEncoder().encode(JSON.stringify({
        addr, sealedSize, pieceBytes: NEST_PIECE_BYTES, pin,
      }));
      const res = await sendPiece(`${base(url)}/nest/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: head as BodyInit,
        signal: AbortSignal.timeout(L.metaMs),
      });
      // 404 = a Nest from before 2916b, 426 = it wants the sealed form we
      // send — either way: this Nest takes nothing sealed.
      const early = res.status === 404 || res.status === 426;
      const body = early ? null : await readJson(res);
      const opened = upJson<Step>("openAnswer", { status: res.status, ok: res.ok, body: jt(body) });
      if (opened.do === "end") return opened.outcome!;
      if (opened.do === "full") return { kind: "full", info: fullInfo(body) };
      if (opened.do === "done") {
        // Already there (dedupe by address). Its ctHash counts only from a
        // meta an account device sealed for exactly this content; else this
        // device seals the file once more to know it (nothing is sent).
        let ctHash: string | null = null;
        let held: NestObjectMeta | null = null;
        if (typeof body!.meta === "string") {
          const m = await openObjectMeta(keys, addr, body!.meta);
          if (up<boolean>("doneTrust", { m: jt(m), hash: job.hash, bodyCt: jt(body!.ctHash) })) { ctHash = m!.ctHash; held = m; }
        }
        if (!ctHash) ctHash = await sealStream(objKey, job.blob, async () => hooks.mayContinue ? hooks.mayContinue() : true);
        // Kept on its own here, but the Nest's meta says otherwise (a folder
        // file's, or none): this device's meta goes in (the Nest takes it for
        // the same sealed bytes only).
        if (up<boolean>("reannounce", { ctHash: !!ctHash, pin, held: jt(held), area: job.area, name: job.name })) {
          const meta: NestObjectMeta = { v: 1, area: job.area, name: job.name, mime: job.mime, size: job.blob.size, hash: job.hash, ctHash: ctHash! };
          const again = new TextEncoder().encode(JSON.stringify({
            addr, sealedSize, pin, ctHash, meta: await nestRestSealMeta(keys, meta),
          }));
          await sendPiece(`${base(url)}/nest/upload`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: again as BodyInit,
            signal: AbortSignal.timeout(L.metaMs),
          }).catch(() => null);
        }
        return upJson<NestUploadOutcome>("doneOutcome", { ctHash: jt(ctHash) });
      }
      st = parseState(body);
      if (!st) return upJson<NestUploadOutcome>("unreadable");
    }
    const state = st;
    const id = state.id;
    uploadId = id;
    hooks.onUploadId?.(id);

    // 2. Seal in order; send only the pieces the Nest is missing.
    let n = 0;
    const buf: Uint8Array[] = [];
    let bufLen = 0;
    let stop: NestUploadOutcome | null = null;
    const have = jt([...state.have]);
    const take = (len: number): Uint8Array => {
      const out = new Uint8Array(len);
      let at = 0;
      while (at < len) {
        const head = buf[0];
        const want = len - at;
        if (head.length <= want) { out.set(head, at); at += head.length; buf.shift(); }
        else { out.set(head.subarray(0, want), at); buf[0] = head.subarray(want); at += want; }
      }
      bufLen -= len;
      return out;
    };
    const flush = async (final: boolean): Promise<boolean> => {
      while (bufLen >= state.pieceBytes || (final && bufLen > 0)) {
        const piece = take(Math.min(state.pieceBytes, bufLen));
        const idx = n++;
        if (up<boolean>("pieceHeld", { have, idx })) continue;
        if (hooks.mayContinue && !hooks.mayContinue()) { stop = upJson<NestUploadOutcome>("paused", { uploadId: jt(id) }); return false; }
        await hooks.beforePiece?.(piece.length + PIECE_SEAL_BYTES);
        const res = await sendPiece(`${base(url)}/nest/upload/${id}/${idx}`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: piece as BodyInit,
          signal: AbortSignal.timeout(L.pieceMs),
        });
        const a = upJson<Step>("pieceAnswer", { status: res.status, ok: res.ok, id: jt(id) });
        if (a.do === "full") { stop = { kind: "full", info: fullInfo(await readJson(res)) }; return false; }
        if (a.do === "end") { stop = a.outcome!; return false; }
      }
      return true;
    };
    const ctHash = await sealStream(objKey, job.blob, async (sealed, last) => {
      buf.push(sealed);
      bufLen += sealed.length;
      return flush(last);
    });
    if (stop) return stop;
    const ended = upJson<NestUploadOutcome | null>("sealEnd", { ctHash: !!ctHash, n, pieces: jt(state.pieces) });
    if (ended || !ctHash) return ended ?? { kind: "interrupted", uploadId: null, why: "seal_stopped" };

    // 3. Abschließen — das Nest prüft den Fingerabdruck der versiegelten Bytes.
    const meta: NestObjectMeta = { v: 1, area: job.area, name: job.name, mime: job.mime, size: job.blob.size, hash: job.hash, ctHash };
    const announce = new TextEncoder().encode(JSON.stringify({
      ctHash, meta: await nestRestSealMeta(keys, meta),
    }));
    let res = await sendPiece(`${base(url)}/nest/upload/${id}/finish`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: announce as BodyInit,
      signal: AbortSignal.timeout(L.finishMs),
    });
    let body = await readJson(res);
    // 202: the Nest is still checking the fingerprint. Its upload state then
    // answers 200 with `state: "verifying"` until it is done (3835z) — so the
    // poll runs on the state, not on the status.
    const fin = upJson<Step>("finishAnswer", { status: res.status, ok: res.ok, body: jt(body), addr, ctHash, uploadId: jt(uploadId) });
    if (fin.do === "poll") for (;;) {
      if (hooks.mayContinue && !hooks.mayContinue()) return upJson<NestUploadOutcome>("paused", { uploadId: jt(uploadId) });
      await new Promise((r) => setTimeout(r, L.verifyPollMs));
      res = await send(`${base(url)}/nest/upload/${uploadId}`, { signal: AbortSignal.timeout(L.metaMs) });
      body = await readJson(res);
      // Gescheitert: dieselben Gründe wie bei finish selbst.
      const v = upJson<Step>("verifyAnswer", { status: res.status, ok: res.ok, body: jt(body), uploadId: jt(uploadId), ctHash: jt(ctHash) });
      if (v.do === "continue") continue;
      if (v.do === "full") return { kind: "full", info: fullInfo(body) };
      return v.outcome!;
    }
    if (fin.do === "full") return { kind: "full", info: fullInfo(body) };
    return fin.outcome!;
  } catch (err) {
    // 4465c: a Nest in its backoff (NestUnreachableError) or a request that never came back.
    return upJson<NestUploadOutcome>("threw", { name: jt((err as Error)?.name), uploadId: jt(uploadId) });
  }
}

/**
 * 2949f (M2): Does the Nest at `url` really hold `hash`? Asked with a fresh
 * number; the answer counts only with an HMAC under the account token
 * (`GET /nest/held`, `byte-server.js`). The plain `{hash}` of a finished
 * upload is no such proof — on an `http://` address anyone in between could
 * send it, and the app drops its local original on a confirmation.
 *
 * 4307h: with `ctHash` (from this device's own sealing, or the sealed meta an
 * account device wrote) the proof is v2 — over the object's address and the
 * hash of exactly the sealed bytes this device expects. Without it the plain
 * proof of an object from before (legacy, stored under its plain hash).
 * `false` for a Nest from before 2949f (it does not know the route).
 */
export async function nestProvesHeld(url: string, mat: NestPieceMaterial, hash: string, ctHash: string | null = null): Promise<boolean> {
  try {
    if (!cardsReady()) await whenCards();
    const nonce = rules<string>({ q: "heldNonce" });
    const L = upJson<UploadLimits>("limits");
    // 5200f: v2 over the sealed bytes with a sealed hash and rest keys, else the plain way (the core's `heldWay`).
    if (up<string>("heldWay", { ctHash: !!ctHash, rest: !!mat.rest }) === "v2") {
      const addr = await nestRestAddress(mat.rest!, hash);
      // 6116bg: v3 — signed with the key this device seals v2 to (Nest 1.82+);
      // a Nest that does not know it (not 200) gets v2 as before.
      const nest2 = seal2For(new URL(url).origin);
      if (nest2) {
        const res = await nestFetch(`${base(url)}/nest/held/${addr}?n=${nonce}&v=3`, {
          signal: AbortSignal.timeout(L.metaMs),
        }, mat.authToken);
        if (res.ok) {
          const body = await readJson(res);
          if (body?.ok !== true || body.held !== true || typeof body.proof !== "string") return false;
          return await heldV3Matches(nest2, addr, ctHash!, nonce, body.proof);
        }
      }
      const res = await nestFetch(`${base(url)}/nest/held/${addr}?n=${nonce}&v=2`, {
        signal: AbortSignal.timeout(L.metaMs),
      }, mat.authToken);
      const body = res.ok ? await readJson(res) : null;
      if (!up<boolean>("heldV2", { ok: res.ok, body: jt(body) })) return false;
      return await nestRestHeldMatches(mat.authToken, addr, ctHash!, nonce, body!.proof as string);
    }
    const res = await nestFetch(`${base(url)}/nest/held/${hash}?n=${nonce}`, {
      signal: AbortSignal.timeout(L.metaMs),
    }, mat.authToken);
    if (!res.ok) return false;
    const body = await readJson(res);
    return rules<boolean>({ q: "heldAnswer", token: mat.authToken, hash, nonce, body: bodyText(body) });
  } catch {
    return false;
  }
}

/**
 * 6116bg: the held proof v3 — ECDSA P-256 / SHA-256, r‖s base64url, over
 * `nest-held\nv3\n<deviceId>\n<addr>\n<ctHash>\n<nonce>` with the Nest's
 * (a guest place's: the place's) identity key (`signHeldV3`, daemon
 * nest-byte-crypto.js).
 */
export async function heldV3Matches(nest: Seal2Key, addr: string, ctHash: string, nonce: string, proof: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: nest.x, y: nest.y, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const sig = Uint8Array.from(atob(proof.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (proof.length % 4)) % 4)), (c) => c.charCodeAt(0));
    if (sig.length !== 64) return false;
    const data = new TextEncoder().encode(`nest-held\nv3\n${nest.deviceId}\n${addr}\n${ctHash}\n${nonce}`);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig as BufferSource, data as BufferSource);
  } catch {
    return false;
  }
}

/** One sealed byte range of an object (sealed offsets), transport seal opened. */
async function sealedRange(
  url: string, mat: NestPieceMaterial, addr: string, offset: number, length: number, timeout: number,
): Promise<{ bytes: Uint8Array; total: number } | "missing" | null> {
  const res = await nestFetch(`${base(url)}/nest/object/${addr}?offset=${offset}&length=${length}`, {
    signal: AbortSignal.timeout(timeout),
  }, mat.authToken, { piece: { key: mat.key, answer: true } });
  // 5200q: the answer and the size are the core's (`rangeAnswer`, `sizeHeader`).
  if (!cardsReady()) await whenCards();
  const read = up<"missing" | "fail" | "read">("rangeAnswer", { status: res.status, ok: res.ok });
  if (read === "missing") return "missing";
  if (read === "fail") return null;
  const total = up<number | null>("sizeHeader", { header: jt(res.headers.get("x-nest-size")) });
  if (total === null) return null;
  return { bytes: new Uint8Array(await res.arrayBuffer()), total };
}

/**
 * Walks the sealed pieces `[first, last]` of an object: fetches their sealed
 * bytes in windows, opens each piece (AES-GCM: a piece moved, cut or changed
 * does not open) and hands the plain piece on. false = broken or not there.
 */
async function walkSealed(
  url: string, mat: NestPieceMaterial, addr: string, objKey: CryptoKey, plainLen: number,
  first: number, last: number, timeout: number, onPiece: (index: number, plain: Uint8Array) => void,
  firstWindow: Uint8Array | null = null,
): Promise<boolean> {
  const start = await nestRestPieceAt(plainLen, first);
  const end = await nestRestPieceAt(plainLen, last);
  if (!start || !end) return false;
  const stopAt = end.sealedOffset + end.sealedLen;
  let fetchedTo = start.sealedOffset;
  let pending = new Uint8Array(0);
  const more = async (): Promise<boolean> => {
    let got: Uint8Array;
    if (firstWindow) { got = firstWindow; firstWindow = null; }
    else {
      const r = await sealedRange(url, mat, addr, fetchedTo, up<number>("windowAsk", { fetchedTo, stopAt, pieceBytes: NEST_PIECE_BYTES }), timeout);
      if (!r || r === "missing" || !up<boolean>("windowGot", { got: true, missing: false, len: r.bytes.length })) return false;
      got = r.bytes;
    }
    fetchedTo += got.length;
    const next = new Uint8Array(pending.length + got.length);
    next.set(pending, 0);
    next.set(got, pending.length);
    pending = next;
    return true;
  };
  for (let i = first; i <= last; i++) {
    const at = await nestRestPieceAt(plainLen, i);
    if (!at) return false;
    while (pending.length < at.sealedLen) {
      if (fetchedTo >= stopAt || !(await more())) return false;
    }
    const plain = await nestRestOpenPiece(objKey, i, at.last, pending.subarray(0, at.sealedLen));
    // 5200q: a piece that does not open or has the wrong length ends the walk (the core's `pieceFits`).
    if (!plain || !up<boolean>("pieceFits", { opened: !!plain, len: plain.length, want: at.plainLen })) return false;
    pending = pending.subarray(at.sealedLen);
    onPiece(i, plain);
  }
  return true;
}

/**
 * Einen Inhalt von EINEM Nest holen — Stück für Stück, Fingerabdruck
 * mitlaufend geprüft. `null`, wenn das Nest ihn nicht hat, nicht erreichbar ist
 * oder der Fingerabdruck nicht passt.
 *
 * 4307h: by its address, as sealed pieces opened here; the plain hash is
 * checked over the whole. An object from before (plaintext under its plain
 * hash, legacy) is read the old way.
 */
export async function downloadFromNest(
  url: string, mat: NestPieceMaterial, hash: string, opts: { mime?: string; timeoutMs?: number } = {},
): Promise<Blob | null> {
  if (!cardsReady()) await whenCards(); // 5200q: the readers' rules are the core's
  const timeout = opts.timeoutMs ?? upJson<{ pieceMs: number }>("readLimits").pieceMs;
  try {
    // 4307p: without this Nest's rest secret only an object from before is read;
    // not sealed there → the plain object from before (the core's `downloadStart`).
    if (up<string>("downloadStart", { rest: !!mat.rest }) === "legacy") return await legacyPlainDownload(url, mat, hash, opts.mime, timeout);
    const addr = await nestRestAddress(mat.rest!, hash);
    const firstRes = await sealedRange(url, mat, addr, 0, NEST_PIECE_BYTES, timeout);
    const start = up<string>("downloadStart", { rest: true, first: firstRes === "missing" ? "missing" : firstRes ? "read" : "fail" });
    if (start === "legacy") return await legacyPlainDownload(url, mat, hash, opts.mime, timeout);
    if (start !== "walk" || !firstRes || firstRes === "missing") return null;
    const plainLen = await nestRestPlainLen(firstRes.total);
    if (plainLen === null) return null;
    const objKey = await nestRestObjectKey(mat.rest!, hash);
    const hasher = await openSha256Stream();
    const parts: Blob[] = [];
    const pieces = up<number>("pieceCount", { plainLen });
    const ok = await walkSealed(url, mat, addr, objKey, plainLen, 0, pieces - 1, timeout, (_i, plain) => {
      hasher.update(plain);
      parts.push(new Blob([plain as BlobPart]));
    }, firstRes.bytes);
    if (!ok) return null;
    if (!up<boolean>("wholeOk", { got: hasher.digestHex(), want: hash })) return null; // Fingerabdruck MUSS passen
    return new Blob(parts, { type: opts.mime || "application/octet-stream" });
  } catch {
    return null;
  }
}

/**
 * 4307h: a plain byte range `[offset, offset + length)` of a content — for
 * seeking in a video without the whole file. Only the sealed pieces that
 * cover the range are fetched; each opens only as exactly that piece of that
 * content (AES-GCM under its index and last mark), so the range is authentic
 * though the whole hash is not computed. `plainSize` when known saves one
 * round trip. null = not there, not reachable or broken.
 */
export async function readNestRange(
  url: string, mat: NestPieceMaterial, hash: string, offset: number, length: number,
  opts: { plainSize?: number; timeoutMs?: number } = {},
): Promise<Uint8Array | null> {
  if (!cardsReady()) await whenCards(); // 5200q: the range's rules are the core's
  const timeout = opts.timeoutMs ?? upJson<{ pieceMs: number }>("readLimits").pieceMs;
  if (!up<boolean>("rangeOk", { offset: jt(offset), length: jt(length) })) return null;
  try {
    if (!mat.rest) return await legacyPlainRange(url, mat, hash, offset, length, timeout);
    const addr = await nestRestAddress(mat.rest, hash);
    let plainLen = opts.plainSize ?? null;
    if (plainLen === null) {
      const probe = await sealedRange(url, mat, addr, 0, 1, timeout);
      if (probe === "missing") return await legacyPlainRange(url, mat, hash, offset, length, timeout);
      if (!probe) return null;
      plainLen = await nestRestPlainLen(probe.total);
      if (plainLen === null) return null;
    }
    const walk = upJson<{ do: "empty" | "walk"; end: number }>("rangeWalk", { offset, length, plainLen });
    if (walk.do === "empty") return new Uint8Array(0);
    const span = await nestRestPiecesForRange(plainLen, offset, length);
    if (!span) return new Uint8Array(0);
    const [first, last] = span;
    const objKey = await nestRestObjectKey(mat.rest, hash);
    const end = walk.end;
    const out = new Uint8Array(end - offset);
    const ok = await walkSealed(url, mat, addr, objKey, plainLen, first, last, timeout, (i, plain) => {
      const c = upJson<{ from: number; to: number; at: number } | null>("rangeCopy", { i, pieceLen: plain.length, offset, end });
      if (c) out.set(plain.subarray(c.from, c.to), c.at);
    });
    return ok ? out : null;
  } catch {
    return null;
  }
}

/** Legacy (before 4307h): a range of a plaintext object under its plain hash. */
async function legacyPlainRange(
  url: string, mat: NestPieceMaterial, hash: string, offset: number, length: number, timeout: number,
): Promise<Uint8Array | null> {
  const out: Uint8Array[] = [];
  let at = offset;
  const end = offset + length;
  for (;;) {
    const res = await nestFetch(`${base(url)}/nest/object/${hash}?offset=${at}&length=${Math.min(NEST_PIECE_BYTES, end - at)}`, {
      signal: AbortSignal.timeout(timeout),
    }, mat.authToken, { piece: { key: mat.key, answer: true } });
    const step = up<"end" | "fail" | "read">("legacyRangeStep", { status: res.status, ok: res.ok });
    if (step === "end") break;
    if (step === "fail") return null;
    const piece = new Uint8Array(await res.arrayBuffer());
    out.push(piece);
    at += piece.length;
    if (!up<boolean>("legacyRangeMore", { pieceLen: piece.length, at, end, total: jt(res.headers.get("x-nest-size")) })) break;
  }
  const all = new Uint8Array(out.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of out) { all.set(p, o); o += p.length; }
  return all;
}

/**
 * Legacy (before 4307h): an object the Nest holds as plaintext under its plain
 * hash — read in pieces, the hash checked on the way (2916c); a Nest from
 * before 2916b gets the whole way.
 */
async function legacyPlainDownload(
  url: string, mat: NestPieceMaterial, hash: string, mime: string | undefined, timeout: number,
): Promise<Blob | null> {
  // Unterschrieben je Anfrage (2916f) — das Token selbst geht nicht mit.
  const send = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken, { piece: { key: mat.key, answer: true } });
  const hasher = await openSha256Stream();
  const parts: Blob[] = [];
  let offset = 0;
  let size = -1;
  do {
    const res = await send(`${base(url)}/nest/object/${hash}?offset=${offset}&length=${NEST_PIECE_BYTES}`, {
      signal: AbortSignal.timeout(timeout),
    });
    // 5200q: a Nest from before 2916b gets the whole route; the size and an
    // empty piece before the end are the core's (`legacyStep`, `sizeHeader`, `legacyPiece`).
    const step = up<"whole" | "fail" | "read">("legacyStep", { status: res.status, ok: res.ok, offset });
    if (step === "whole") return await legacyDownload(url, mat, hash, mime, timeout);
    if (step === "fail") return null;
    const total = up<number | null>("sizeHeader", { header: jt(res.headers.get("x-nest-size")) });
    if (total === null) return null;
    size = total;
    const piece = new Uint8Array(await res.arrayBuffer());
    if (!up<boolean>("legacyPiece", { len: piece.length, offset, size })) return null;
    hasher.update(piece);
    parts.push(new Blob([piece as BlobPart]));
    offset += piece.length;
  } while (up<boolean>("legacyMore", { offset, size }));
  if (!up<boolean>("wholeOk", { got: hasher.digestHex(), want: hash })) return null; // Fingerabdruck MUSS passen
  return new Blob(parts, { type: mime || "application/octet-stream" });
}

async function legacyDownload(
  url: string, mat: NestPieceMaterial, hash: string, mime: string | undefined, timeout: number,
): Promise<Blob | null> {
  const send = (u: string, i: RequestInit) => nestFetch(u, i, mat.authToken, { piece: { key: mat.key, answer: true } });
  const res = await send(`${base(url)}/nest/object/${hash}`, {
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!up<boolean>("wholeOk", { got: await sha256Hex(bytes), want: hash })) return null;
  return new Blob([bytes as BlobPart], { type: mime || "application/octet-stream" });
}
