// Stückweiser, fortsetzbarer Upload aufs Nest (2916b).
//
// Vorher kam ein Objekt als EIN Body: der Daemon hielt es ganz im RAM
// (Body + Klartext), darum gab es eine Größen-Decke. Jetzt kommt es in Stücken.
// Jedes Stück ist für sich verschlüsselt (iv‖ct+tag), wird entschlüsselt und
// sofort an seine Stelle in einer Temp-Datei geschrieben — im RAM liegt nie mehr
// als ein Stück. Was schon da ist, merkt sich eine Bitkarte auf der Platte; ein
// abgerissener Upload macht dort weiter, wo er war — auch nach einem Neustart
// des Daemons oder der App.
//
// Ablauf (die Routen dazu stehen in byte-server.js):
//   open   → Upload-Kennung; prüft VORHER, ob der Inhalt passt (Limit, freier
//            Platz abzüglich dessen, was offene Uploads schon zugesagt bekamen)
//            und antwortet sonst gleich mit 507. Liegt der Inhalt schon vor →
//            sofort fertig (dopplungsfrei). Läuft für denselben Inhalt schon
//            ein Upload, kommt DER zurück (die App darf ihren Stand verlieren).
//   piece  → ein Stück an seine Stelle. Läuft die Platte dabei voll (ENOSPC),
//            endet der Upload mit 507, die Temp-Datei ist weg, der Prozess
//            bleibt oben.
//   status → welche Stücke schon da sind (Bitkarte, base64) — zum Fortsetzen.
//   finish → Fingerabdruck über die Temp-Datei bilden (streamend — kamen die
//            Stücke der Reihe nach, ist er schon unterwegs mitgerechnet), gegen
//            den angekündigten prüfen, in den Speicher übernehmen (umbenennen).
//            Dauert das Prüfen länger, antwortet finish mit 202 und der Stand
//            kommt über status.
//   abort  → Upload verwerfen.
// Ein offener Upload ohne Bewegung verfällt nach 7 Tagen; der Bericht eines
// beendeten bleibt einen Tag für Nachzügler lesbar.
//
// Auf der Platte, je Upload ein Verzeichnis unter <dataDir>/uploads/<id>/:
//   meta.json   Kopf (Adresse, Größen, Zustand — 4307h: nichts, was den Inhalt nennt)
//   data.part   das versiegelte Objekt an seinen Stellen (dünn belegt, bis alles da ist)
//   have.bin    Bitkarte: Bit n (Byte n>>3, Maske 1<<(n&7)) = Stück n liegt
//
// 4307h — SEALED AT REST (core/src/formats/nest_rest.rs). The device seals the
// object before it leaves (keys from the account secret, never here); the
// pieces are slices of the SEALED object, each still in the transport seal.
// So this Nest sees only:
//   open    { addr, sealedSize, pieceBytes?, pin?, ctHash?, meta? }
//           addr = the device's HMAC address of the content (dedupe key),
//           sealedSize = bytes of the sealed object, pin = the object stands on
//           its own (not only as a folder file), meta = the sealed meta (opaque)
//   finish  body (transport-sealed) { ctHash, meta? } — ctHash = SHA-256 hex of
//           the sealed object; the bytes received must hash to it (409
//           hash_mismatch otherwise).
// An open without `addr` (an app from before 4307h, plaintext under its plain
// hash) is refused: 426 { error: 'rest_required' } — no new plaintext lands.

import { createHash, randomBytes } from 'crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { open, statfs } from 'fs/promises';
import { join } from 'path';

/** Kleinstes und größtes Stück. Ein Stück liegt beim Empfang ganz im RAM. */
export const PIECE_MIN_BYTES = 64 * 1024;
export const PIECE_MAX_BYTES = 16 * 1024 * 1024;
/** Vorgabe, wenn die App keine Stückgröße nennt. */
export const PIECE_DEFAULT_BYTES = 8 * 1024 * 1024;
/** Höchstzahl Stücke je Upload (hält die Bitkarte klein: 125 KB). Größere
 *  Dateien bekommen größere Stücke; erst über 16 TB ist Schluss. */
export const PIECES_MAX = 1_000_000;
/** iv(12) + GCM-Tag(16) um jedes Stück. */
export const PIECE_OVERHEAD_BYTES = 28;
/** Ein offener Upload ohne Bewegung verfällt danach. */
export const UPLOAD_EXPIRE_MS = 7 * 24 * 60 * 60 * 1000;
/** So lange bleibt der Bericht eines beendeten Uploads abrufbar. */
const FINISHED_KEEP_MS = 24 * 60 * 60 * 1000;
/** So viele Uploads dürfen gleichzeitig offen sein. */
const OPEN_MAX = 64;
/** So lange wartet finish auf die Prüfung, bevor es mit 202 antwortet. */
const FINISH_WAIT_MS = 20_000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

// 4225z/A: `folders` = the content of synced folders (folder-store.js).
const HEX64 = /^[0-9a-f]{64}$/;
/** 4307h: a sealed meta (base64 of iv ‖ ct ‖ tag over ≤ 16 KiB JSON). */
export const REST_META_MAX = 24 * 1024;
export function restMetaOk(m) {
  return typeof m === 'string' && m.length >= 40 && m.length <= REST_META_MAX && /^[A-Za-z0-9+/]+={0,2}$/.test(m);
}

function isEnospc(err) {
  return err && (err.code === 'ENOSPC' || err.code === 'EDQUOT');
}

/**
 * `dir` = Upload-Verzeichnis, `nestStorage` = Speicher-Schicht (nest-storage.js),
 * `decrypt(body, plain)` = Stück/Kopf entschlüsseln (Klartext-Buffer oder null);
 * `plain` (6116ak): kam schon klar im Umschlag v2 an — so übernommen.
 */
export function createUploadManager({ dir, nestStorage, decrypt, log = () => {}, now = () => Date.now() }) {
  mkdirSync(dir, { recursive: true });
  /** id → Sitzung { meta, have, held, chain, hasher, hashedUpTo, verifying } */
  const sessions = new Map();

  const dirOf = (id) => join(dir, id);
  const dataPath = (id) => join(dirOf(id), 'data.part');
  const havePath = (id) => join(dirOf(id), 'have.bin');

  function saveMeta(s) {
    const p = join(dirOf(s.meta.id), 'meta.json');
    const tmp = `${p}.tmp`;
    writeFileSync(tmp, JSON.stringify(s.meta));
    renameSync(tmp, p);
  }

  function pieceLength(meta, n) {
    return n === meta.pieces - 1 ? meta.totalBytes - n * meta.pieceBytes : meta.pieceBytes;
  }

  function hasPiece(s, n) {
    return (s.have[n >> 3] & (1 << (n & 7))) !== 0;
  }

  function countHeld(have, pieces) {
    let held = 0;
    for (let n = 0; n < pieces; n++) if (have[n >> 3] & (1 << (n & 7))) held++;
    return held;
  }

  /** Per Sitzung nacheinander (Bitkarte und Kopf werden fortgeschrieben). */
  function inChain(s, fn) {
    const run = s.chain.then(fn, fn);
    s.chain = run.then(() => {}, () => {});
    return run;
  }

  /** Daten weg, Bericht bleibt (für den, der den Stand noch abfragt). */
  function endSession(s, state, extra = {}) {
    s.meta.state = state;
    s.meta.touchedAt = now();
    Object.assign(s.meta, extra);
    s.hasher = null;
    for (const p of [dataPath(s.meta.id), havePath(s.meta.id)]) {
      try { rmSync(p, { force: true }); } catch { /* schon weg */ }
    }
    try { saveMeta(s); } catch { /* Platte voll: Bericht nur im Speicher */ }
  }

  function dropSession(id) {
    sessions.delete(id);
    try { rmSync(dirOf(id), { recursive: true, force: true }); } catch { /* schon weg */ }
  }

  const isOpen = (s) => s.meta.state === 'open' || s.meta.state === 'verifying';

  /** Was offene Uploads zugesagt bekamen: ganz (gegen das Limit) und noch zu schreiben (Platte). */
  function reservations(exceptId = null) {
    let reservedBytes = 0;
    let pendingBytes = 0;
    for (const s of sessions.values()) {
      if (!isOpen(s) || s.meta.id === exceptId) continue;
      reservedBytes += s.meta.totalBytes;
      pendingBytes += Math.max(0, s.meta.totalBytes - s.held * s.meta.pieceBytes);
    }
    return { reservedBytes, pendingBytes };
  }

  async function localFree() {
    try {
      const st = await statfs(dir);
      return Number(st.bavail) * Number(st.bsize);
    } catch {
      return null;
    }
  }

  function statusBody(s) {
    const m = s.meta;
    const body = {
      ok: m.state !== 'failed',
      id: m.id, addr: m.addr, state: m.state,
      totalBytes: m.totalBytes, pieceBytes: m.pieceBytes, pieces: m.pieces,
    };
    if (isOpen(s)) {
      body.held = s.held;
      body.have = s.have.toString('base64');
    }
    if (m.error) body.error = m.error;
    if (m.state === 'done') body.deduped = !!m.deduped;
    return body;
  }

  // ── Bestand nach einem Neustart einlesen ───────────────────────────────────
  for (const id of readdirSync(dir)) {
    if (!/^[0-9a-f]{32}$/.test(id)) continue;
    try {
      const meta = JSON.parse(readFileSync(join(dirOf(id), 'meta.json'), 'utf8'));
      const s = { meta, have: Buffer.alloc(0), held: 0, chain: Promise.resolve(), hasher: null, hashedUpTo: 0, verifying: null };
      // 4307h: an upload from before (plaintext under its plain hash) does not
      // land any more — it goes; the app sends the content sealed.
      if (typeof meta.addr !== 'string' || !HEX64.test(meta.addr)) throw new Error('kein versiegelter Upload');
      if (meta.state === 'open' || meta.state === 'verifying') {
        const size = Math.ceil(meta.pieces / 8);
        const raw = existsSync(havePath(id)) ? readFileSync(havePath(id)) : Buffer.alloc(0);
        s.have = Buffer.alloc(size);
        raw.copy(s.have, 0, 0, Math.min(raw.length, size));
        s.held = countHeld(s.have, meta.pieces);
        // Mitten im Prüfen beendet: alle Stücke liegen, die App ruft finish erneut.
        meta.state = 'open';
        if (!existsSync(dataPath(id))) throw new Error('data.part fehlt');
      }
      sessions.set(id, s);
    } catch (err) {
      log(`[nest-upload] Upload ${id} unlesbar (${err.message}) — verworfen.`);
      dropSession(id);
    }
  }

  function sweep() {
    const t = now();
    for (const s of [...sessions.values()]) {
      const age = t - (s.meta.touchedAt || 0);
      if (isOpen(s) && !s.verifying && age > UPLOAD_EXPIRE_MS) {
        log(`[nest-upload] Upload ${s.meta.id} seit 7 Tagen ohne Bewegung — verworfen.`);
        dropSession(s.meta.id);
      } else if (!isOpen(s) && age > FINISHED_KEEP_MS) {
        dropSession(s.meta.id);
      }
    }
  }
  sweep();
  const sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();

  /** Prüfen + übernehmen. Läuft einmal je Sitzung, auch wenn finish wiederholt wird. */
  function verify(s) {
    if (s.verifying) return s.verifying;
    s.meta.state = 'verifying';
    s.verifying = (async () => {
      const m = s.meta;
      try {
        // Der Rest ab dort, wo das Mitrechnen beim Empfang aufhörte.
        const hasher = s.hasher || createHash('sha256');
        const from = s.hasher ? s.hashedUpTo : 0;
        if (from < m.totalBytes) {
          await new Promise((resolve, reject) => {
            const rs = createReadStream(dataPath(m.id), { start: from });
            rs.on('data', (c) => hasher.update(c));
            rs.on('end', resolve);
            rs.on('error', reject);
          });
        }
        const actual = hasher.digest('hex');
        s.hasher = null;
        if (actual !== m.ctHash) {
          log(`[nest-upload] Upload ${m.id}: Fingerabdruck passt nicht — verworfen.`);
          endSession(s, 'failed', { error: 'hash_mismatch' });
          return;
        }
        const result = await nestStorage.acceptRestFile(m.addr, dataPath(m.id), m.totalBytes, { ctHash: m.ctHash, meta: m.restMeta ?? null, pinned: !!m.pin });
        if (!result.ok) {
          log(`[nest-upload] Upload ${m.id}: ${result.reason} — verworfen.`);
          endSession(s, 'failed', { error: result.reason || 'store_failed' });
          return;
        }
        endSession(s, 'done', { deduped: !!result.deduped });
      } catch (err) {
        log(`[nest-upload] Upload ${m.id}: Übernahme gescheitert (${err.message}).`);
        endSession(s, 'failed', { error: isEnospc(err) ? 'disk_full' : 'store_failed' });
      } finally {
        s.verifying = null;
      }
    })();
    return s.verifying;
  }

  function finalResponse(s) {
    const m = s.meta;
    if (m.state === 'done') return { status: 200, body: { ok: true, addr: m.addr, ctHash: m.ctHash, deduped: !!m.deduped, state: 'done' } };
    if (m.state === 'failed') {
      const status = m.error === 'hash_mismatch' ? 409
        : (m.error === 'quota_exceeded' || m.error === 'disk_full') ? 507 : 500;
      return { status, body: { ok: false, error: m.error, state: 'failed' } };
    }
    return { status: 202, body: { ok: true, state: m.state, id: m.id } };
  }

  return {
    /** Für die Einstellungs-Anzeige: was offene Uploads gerade zugesagt haben. */
    reservedBytes() { return reservations().reservedBytes; },

    async open(encryptedBody, plainBody = false) {
      const plain = decrypt(encryptedBody, plainBody);
      if (!plain) return { status: 400, body: { ok: false, error: 'decrypt_failed' } };
      let req;
      try { req = JSON.parse(plain.toString('utf8')); } catch { req = null; }
      if (!req || typeof req !== 'object') return { status: 400, body: { ok: false, error: 'bad_request' } };
      // 4307h: only sealed content. An app from before names the plain hash.
      if (req.addr === undefined) return { status: 426, body: { ok: false, error: 'rest_required' } };
      const addr = typeof req.addr === 'string' ? req.addr : '';
      const totalBytes = Number(req.sealedSize);
      const ctHash = req.ctHash === undefined ? null : req.ctHash;
      const restMeta = req.meta === undefined ? null : req.meta;
      const pin = req.pin === true;
      if (!HEX64.test(addr) || !Number.isSafeInteger(totalBytes) || totalBytes < 16
        || (ctHash !== null && (typeof ctHash !== 'string' || !HEX64.test(ctHash)))
        || (restMeta !== null && !restMetaOk(restMeta))) {
        return { status: 400, body: { ok: false, error: 'bad_request' } };
      }

      // Schon da → fertig, ohne ein Byte (dopplungsfrei über die Adresse).
      if (await nestStorage.restHeldIntact(addr)) {
        if (pin) nestStorage.pinRest(addr);
        const row = nestStorage.restObject(addr);
        // The meta: kept as it is, unless none is held, or a device that keeps
        // the object on its own (pin) names the same sealed bytes — its meta
        // then wins over a folder file's.
        if (restMeta && (!row?.meta || (pin && ctHash === row?.ctHash))) nestStorage.setRestMeta(addr, restMeta);
        return { status: 200, body: { ok: true, state: 'done', addr, deduped: true, ctHash: row?.ctHash ?? null, meta: row?.meta ?? restMeta } };
      }
      // Derselbe Inhalt läuft schon → genau den fortsetzen.
      for (const s of sessions.values()) {
        if (isOpen(s) && s.meta.addr === addr && s.meta.totalBytes === totalBytes) {
          s.meta.touchedAt = now();
          if (pin) s.meta.pin = true;
          if (restMeta) s.meta.restMeta = restMeta;
          return { status: 200, body: statusBody(s) };
        }
      }
      if ([...sessions.values()].filter(isOpen).length >= OPEN_MAX) {
        return { status: 429, body: { ok: false, error: 'too_many_uploads' } };
      }

      // Stückgröße: die gewünschte, in die Grenzen gelegt; wären es zu viele
      // Stücke, werden sie größer. Die App richtet sich nach der Antwort.
      let pieceBytes = Math.round(Number(req.pieceBytes) || PIECE_DEFAULT_BYTES);
      pieceBytes = Math.min(PIECE_MAX_BYTES, Math.max(PIECE_MIN_BYTES, pieceBytes));
      if (Math.ceil(totalBytes / pieceBytes) > PIECES_MAX) {
        pieceBytes = Math.ceil(totalBytes / PIECES_MAX / PIECE_MIN_BYTES) * PIECE_MIN_BYTES;
        if (pieceBytes > PIECE_MAX_BYTES) return { status: 413, body: { ok: false, error: 'too_large' } };
      }
      const pieces = Math.ceil(totalBytes / pieceBytes);

      // Passt es? VOR dem ersten Byte — sonst merkt man es erst nach Stunden.
      const { reservedBytes, pendingBytes } = reservations();
      const free = await localFree();
      const space = await nestStorage.spaceFor(totalBytes, {
        reservedBytes,
        localFreeBytes: free == null ? null : free - pendingBytes,
      });
      if (!space.ok) {
        log(`[nest-upload] Kein Platz für ${totalBytes} B (${space.reason}) — abgelehnt, bevor ein Byte floss.`);
        return {
          status: 507,
          body: {
            ok: false, error: space.reason, neededBytes: totalBytes,
            usedBytes: space.usedBytes, limitBytes: space.limitBytes, freeBytes: space.freeBytes,
          },
        };
      }

      const id = randomBytes(16).toString('hex');
      const meta = {
        id, addr, ctHash, restMeta, pin, totalBytes, pieceBytes, pieces,
        state: 'open', createdAt: now(), touchedAt: now(),
      };
      const s = {
        meta, have: Buffer.alloc(Math.ceil(pieces / 8)), held: 0, chain: Promise.resolve(),
        hasher: createHash('sha256'), hashedUpTo: 0, verifying: null,
      };
      try {
        mkdirSync(dirOf(id), { recursive: true });
        writeFileSync(dataPath(id), Buffer.alloc(0));
        writeFileSync(havePath(id), s.have);
        saveMeta(s);
      } catch (err) {
        try { rmSync(dirOf(id), { recursive: true, force: true }); } catch { /* egal */ }
        if (isEnospc(err)) return { status: 507, body: { ok: false, error: 'disk_full' } };
        throw err;
      }
      sessions.set(id, s);
      log(`[nest-upload] Upload ${id} offen: ${totalBytes} B in ${pieces} Stücken à ${pieceBytes} B.`);
      return { status: 200, body: statusBody(s) };
    },

    status(id) {
      const s = sessions.get(id);
      if (!s) return { status: 404, body: { ok: false, error: 'unknown_upload' } };
      return { status: 200, body: statusBody(s) };
    },

    /** Höchstgröße eines Stück-Bodys für diesen Upload (null = unbekannt). */
    pieceBodyMax(id) {
      const s = sessions.get(id);
      return s ? s.meta.pieceBytes + PIECE_OVERHEAD_BYTES : null;
    },

    async putPiece(id, n, encryptedBody, plainBody = false) {
      const s = sessions.get(id);
      if (!s) return { status: 404, body: { ok: false, error: 'unknown_upload' } };
      if (s.meta.state !== 'open') return { status: 409, body: { ok: false, error: 'not_open', state: s.meta.state } };
      if (!Number.isSafeInteger(n) || n < 0 || n >= s.meta.pieces) {
        return { status: 400, body: { ok: false, error: 'bad_piece' } };
      }
      const plain = decrypt(encryptedBody, plainBody);
      if (!plain) return { status: 400, body: { ok: false, error: 'decrypt_failed' } };
      if (plain.length !== pieceLength(s.meta, n)) return { status: 400, body: { ok: false, error: 'bad_piece_length' } };

      return inChain(s, async () => {
        const m = s.meta;
        if (m.state !== 'open') return { status: 409, body: { ok: false, error: 'not_open', state: m.state } };
        const reply = () => ({ status: 200, body: { ok: true, held: s.held, complete: s.held === m.pieces } });
        // Doppelt geschickt (Fortsetzen nach Abriss) → liegt schon, nichts schreiben.
        if (hasPiece(s, n)) return reply();
        const offset = n * m.pieceBytes;
        try {
          const fh = await open(dataPath(id), 'r+');
          try {
            await fh.write(plain, 0, plain.length, offset);
            await fh.datasync();
          } finally {
            await fh.close();
          }
          s.have[n >> 3] |= 1 << (n & 7);
          const hb = await open(havePath(id), 'r+');
          try {
            await hb.write(s.have, n >> 3, 1, n >> 3);
          } finally {
            await hb.close();
          }
          s.held += 1;
          m.touchedAt = now();
          saveMeta(s);
        } catch (err) {
          if (isEnospc(err)) {
            // Platte voll mitten im Upload: der Upload endet, die Temp-Datei ist
            // weg (gibt den Platz sofort zurück), der Prozess läuft weiter.
            log(`[nest-upload] Platte voll bei Upload ${id} (Stück ${n}) — Upload beendet, Temp-Datei entfernt.`);
            endSession(s, 'failed', { error: 'disk_full' });
            const space = await nestStorage.spaceFor(0, {}).catch(() => ({}));
            return {
              status: 507,
              body: {
                ok: false, error: 'disk_full', neededBytes: m.totalBytes,
                usedBytes: space.usedBytes ?? null, limitBytes: space.limitBytes ?? null, freeBytes: space.freeBytes ?? null,
              },
            };
          }
          throw err;
        }
        // Kamen die Stücke der Reihe nach, wird der Fingerabdruck gleich
        // mitgerechnet — finish muss dann nichts mehr von der Platte lesen.
        if (s.hasher && offset === s.hashedUpTo) {
          s.hasher.update(plain);
          s.hashedUpTo += plain.length;
        }
        return reply();
      });
    },

    /** `encryptedBody` (4307h): `{ ctHash, meta? }` in the transport seal — what the device announces. */
    async finish(id, encryptedBody = null, plainBody = false) {
      const s = sessions.get(id);
      if (!s) return { status: 404, body: { ok: false, error: 'unknown_upload' } };
      if (s.meta.state === 'open' && encryptedBody && encryptedBody.length) {
        const plain = decrypt(encryptedBody, plainBody);
        if (!plain) return { status: 400, body: { ok: false, error: 'decrypt_failed' } };
        let ann;
        try { ann = JSON.parse(plain.toString('utf8')); } catch { ann = null; }
        const ct = ann?.ctHash;
        if (typeof ct !== 'string' || !HEX64.test(ct) || (ann.meta !== undefined && !restMetaOk(ann.meta))) {
          return { status: 400, body: { ok: false, error: 'bad_request' } };
        }
        if (s.meta.ctHash && s.meta.ctHash !== ct) {
          endSession(s, 'failed', { error: 'hash_mismatch' });
          return finalResponse(s);
        }
        s.meta.ctHash = ct;
        if (ann.meta) s.meta.restMeta = ann.meta;
        saveMeta(s);
      }
      if (s.meta.state === 'open') {
        if (!s.meta.ctHash) return { status: 400, body: { ok: false, error: 'ct_hash_required' } };
        if (s.held < s.meta.pieces) {
          return { status: 409, body: { ok: false, error: 'incomplete', held: s.held, pieces: s.meta.pieces } };
        }
        // Erst nachdem kein Stück mehr in Arbeit ist.
        await inChain(s, async () => {});
        verify(s);
      }
      if (s.verifying) {
        let timer;
        await Promise.race([s.verifying, new Promise((r) => { timer = setTimeout(r, FINISH_WAIT_MS); })]);
        clearTimeout(timer);
      }
      return finalResponse(s);
    },

    async abort(id) {
      const s = sessions.get(id);
      if (!s) return { status: 404, body: { ok: false, error: 'unknown_upload' } };
      if (s.verifying) return { status: 409, body: { ok: false, error: 'verifying' } };
      await inChain(s, async () => {});
      dropSession(id);
      return { status: 200, body: { ok: true } };
    },

    sweep,
    close() { clearInterval(sweepTimer); },
  };
}
