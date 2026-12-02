// Vereinte Nest-Speicher-Schicht (Aufgabe 577c).
//
// Verbindet ein Byte-Backend (eigene Platte → fs-storage.js, oder S3 als
// knoten-internes Ziel → s3-storage.js) mit dem Objekt-Index (account-store.js)
// und dem Speicher-Limit (storage-quota.js) zu EINER Schnittstelle, die der
// Byte-Transport (Schritt H) zum Annehmen/Ausliefern/Löschen von Nest-Objekten
// nutzt.
//
// INHALTS-ADRESSIERT (eiserne Vorgabe „Datei-Fingerabdruck (Hash) als
// Schlüssel"): die Bytes liegen im Backend unter ihrem SHA-256-Fingerabdruck,
// NICHT unter dem logischen Schlüssel. Der Index (`objects`) bildet logischer
// Schlüssel → Fingerabdruck ab. Damit liegt ein Inhalt physisch genau EINMAL,
// auch wenn mehrere Schlüssel darauf zeigen (echte Dopplungsfreiheit, Grundlage
// für Schritt E). Die Auslastung zählt jeden Fingerabdruck nur einmal.
//
//  - accept(key, area, buffer)  Bytes annehmen: Fingerabdruck bilden, Limit
//                               prüfen (nur wenn der Inhalt neu ist), unter dem
//                               Fingerabdruck ablegen, Schlüssel→Fingerabdruck
//                               indexieren.
//  - get(key)                   Bytes ausliefern (über den Fingerabdruck).
//  - remove(key)                Schlüssel lösen; der Blob fällt weg, sobald kein
//                               Schlüssel mehr auf ihn zeigt.
//  - usage() / quotaStatus()    physische Auslastung gegen das Limit (80–90 %).

//  - spaceFor(size, …)          passt ein neuer Inhalt? — VOR einem stückweisen
//                               Upload (2916b), mit dem, was offene Uploads schon
//                               zugesagt bekamen.
//  - acceptFile(…)              eine fertige, geprüfte Upload-Datei übernehmen
//                               (umbenennen bzw. stückweise nach S3), nie im RAM.
//  - readRangeByHash(…)         ein Stück eines Inhalts ausliefern.
//  - acceptRest/acceptRestFile/readRangeByAddr/…  4307h: sealed at rest — the
//                               bytes are ciphertext under their address
//                               (`rest_objects`); the plain-hash rows above
//                               stay readable and deletable as legacy.

import { createHash } from 'crypto';
import { rm } from 'fs/promises';
import { evaluateQuota, quotaAccepts } from './storage-quota.js';

// Sicherheits-Reserve, die der Default-Weg (kein eingetipptes Limit → freier
// Platz der Platte) frei lässt, damit die Platte nie ganz vollläuft (System
// braucht Luft, andere Prozesse schreiben mit). 588b.
export const DISK_SAFETY_MARGIN_BYTES = 1024 * 1024 * 1024; // 1 GiB

export function createNestStorage({ backend, store, limitBytes = null, log = () => {} }) {
  // accept() ist check-then-act mit einem await dazwischen (Backend-Write). Damit
  // parallele Aufrufe (Schritt H, Byte-Transport) das Limit nicht gemeinsam
  // überschreiten, werden sie über eine kleine Promise-Kette serialisiert.
  let chain = Promise.resolve();
  const serialize = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.then(() => {}, () => {});
    return run;
  };

  let extraUsage = () => 0;
  /** Objects plus whatever `setExtraUsage` adds (2949an). */
  const usedNow = () => {
    let extra = 0;
    try { extra = Number(extraUsage()) || 0; } catch { extra = 0; }
    return store.totalUsedBytes() + extra;
  };

  // Das Limit ist zur Laufzeit änderbar (App → gekoppelter Kanal → setLimit, 588b).
  // null = kein eingetipptes Limit → es gilt der freie Platz der Platte als Decke.
  let activeLimit = limitBytes;
  // 5669: the owner's room when guest places hold shares (limit − shares) —
  // a second ceiling under the typed one; null = none (no guest place).
  let room = () => null;
  /** What this place may fill: the lower of the typed limit and its room. */
  const ceiling = () => {
    let r = null;
    try { r = room(); } catch { r = null; }
    if (r == null || !Number.isFinite(Number(r))) return activeLimit;
    const rb = Math.max(0, Math.round(Number(r)));
    return activeLimit == null ? rb : Math.min(activeLimit, rb);
  };
  /** Freier Platz der Platte (Bytes) oder null (Backend ohne Platten-Begriff, z.B. S3). */
  const diskFree = async () => {
    if (typeof backend.freeBytes !== 'function') return null;
    try { return await backend.freeBytes(); } catch { return null; }
  };

  /** 4307i: plaintext bytes go overwritten where the backend can (fs), else deleted (S3). */
  const wipe = async (key) => (typeof backend.wipeBytes === 'function' ? backend.wipeBytes(key) : backend.deleteBytes(key));

  return {
    backend,
    /** Aktuelles eingetipptes Limit (Bytes) oder null (= freier Platz der Platte). */
    get limitBytes() { return activeLimit; },
    /**
     * 2949an: what else on this Nest counts against the limit — the sync store's
     * rows (index.js wires `syncStore.bytesUsed`). Before, only file objects
     * counted; the sync rows grew past any limit unseen.
     */
    setExtraUsage(fn) {
      extraUsage = typeof fn === 'function' ? fn : () => 0;
    },

    /**
     * 5669: the owner's room (places.js `ownerRoom`) as a function read at
     * every check; null from it = no room ceiling. A guest place has none: its
     * share IS its limit.
     */
    setRoom(fn) {
      room = typeof fn === 'function' ? fn : () => null;
    },
    /** 5669: the ceiling in force (typed limit or room, the lower) or null. */
    get ceilingBytes() { return ceiling(); },

    /** Limit zur Laufzeit setzen (App-Einstellung, 588b). null = kein Limit (freie Platte). */
    setLimit(bytes) {
      activeLimit = (bytes == null || !Number.isFinite(Number(bytes)) || Number(bytes) <= 0)
        ? null : Math.round(Number(bytes));
    },

    /**
     * Nimmt Bytes für einen Bereich an. Ergebnis:
     *  { ok, key, hash, size, deduped?, reason? }
     * - deduped: der Inhalt (Fingerabdruck) lag schon vor → nur indexiert, kein Write.
     * - reason 'quota_exceeded': neuer Inhalt passt nicht mehr unter das Limit.
     */
    async accept(key, area, buffer, meta = {}) {
      return serialize(async () => {
        const size = buffer.length;
        const hash = createHash('sha256').update(buffer).digest('hex');
        // Anzeige-Meta für die Rückhol-Liste (843) — optional, nie inhaltskritisch.
        const name = typeof meta.name === 'string' ? meta.name : null;
        const mime = typeof meta.mime === 'string' ? meta.mime : null;

        // Inhalt schon da (per Fingerabdruck) → nur Schlüssel→Fingerabdruck
        // indexieren, keine neuen Bytes, keine Limit-Belastung.
        // 2949an: „da" heißt: im Index UND die Bytes liegen noch. Ging die
        // Datei verloren (Platte, Hand), schreibt der nächste Upload sie neu,
        // statt sie für immer als vorhanden zu melden.
        if (store.hasHash(hash) && (await backend.existsBytes(hash))) {
          store.upsertObject({ key, area, sizeBytes: size, contentHash: hash, name, mime });
          return { ok: true, key, hash, size, deduped: true };
        }

        // Neuer Inhalt: Limit prüfen, BEVOR geschrieben wird.
        // (1) Eingetipptes Limit (falls gesetzt).
        if (!quotaAccepts(usedNow(), ceiling(), size)) {
          log(`[nest-storage] Limit erreicht — Objekt ${key} (${size} B) abgelehnt`);
          return { ok: false, key, hash, size, reason: 'quota_exceeded' };
        }
        // (2) Freier Platz der Platte — IMMER (auch mit eingetipptem Limit, falls
        //     dieses größer als die Platte ist) und vor allem als Default-Decke
        //     ohne eingetipptes Limit (588b: „nutzt den freien Platz der Platte").
        //     Eine Reserve bleibt frei, damit die Platte nie ganz vollläuft.
        const free = await diskFree();
        if (free != null && size > free - DISK_SAFETY_MARGIN_BYTES) {
          log(`[nest-storage] Platte fast voll (${free} B frei) — Objekt ${key} (${size} B) abgelehnt`);
          return { ok: false, key, hash, size, reason: 'quota_exceeded' };
        }

        await backend.putBytes(hash, buffer);
        store.upsertObject({ key, area, sizeBytes: size, contentHash: hash, name, mime });
        return { ok: true, key, hash, size };
      });
    },

    /**
     * Passt ein neuer Inhalt von `size` Bytes? Für den stückweisen Upload (2916b),
     * BEVOR ein Byte fließt. `reservedBytes` = was offene Uploads schon zugesagt
     * bekamen (zählt gegen das Limit, sonst passen zwei je 60 % große Uploads
     * beide). `localFreeBytes` = freier Platz dort, wo die Temp-Dateien liegen,
     * abzüglich dessen, was offene Uploads dort noch schreiben werden — beim
     * fs-Backend ist das dieselbe Platte wie der Speicher, bei S3 die lokale.
     * Ergebnis: { ok, reason?, usedBytes, limitBytes, freeBytes } — die Zahlen
     * gehen mit der 507 an die App, damit sie dem Menschen sagen kann, was fehlt.
     */
    async spaceFor(size, { reservedBytes = 0, localFreeBytes = null } = {}) {
      const usedBytes = usedNow();
      const backendFree = backend.kind === 'fs' ? null : await diskFree();
      const frees = [localFreeBytes, backendFree].filter((f) => f != null).map((f) => f - DISK_SAFETY_MARGIN_BYTES);
      const freeBytes = frees.length ? Math.max(0, Math.min(...frees)) : null;
      const state = { usedBytes, limitBytes: ceiling(), freeBytes };
      if (!quotaAccepts(usedBytes + reservedBytes, ceiling(), size)) {
        return { ok: false, reason: 'quota_exceeded', ...state };
      }
      if (freeBytes != null && size > freeBytes) {
        return { ok: false, reason: 'disk_full', ...state };
      }
      return { ok: true, ...state };
    },

    /**
     * Eine fertige Upload-Datei übernehmen (2916b). Der Aufrufer hat den
     * Fingerabdruck schon gegen den Inhalt der Datei geprüft. Liegt der Inhalt
     * schon vor → nur indexieren, Datei weg. Sonst Limit erneut prüfen (es kann
     * sich während des Uploads geändert haben); den Platz auf der Platte belegt
     * die Datei bereits. Ergebnis wie `accept`.
     */
    async acceptFile(hash, area, path, size, meta = {}) {
      return serialize(async () => {
        const name = typeof meta.name === 'string' ? meta.name : null;
        const mime = typeof meta.mime === 'string' ? meta.mime : null;
        if (store.hasHash(hash) && (await backend.existsBytes(hash))) {
          await rm(path, { force: true });
          store.upsertObject({ key: hash, area, sizeBytes: size, contentHash: hash, name, mime });
          return { ok: true, key: hash, hash, size, deduped: true };
        }
        if (!quotaAccepts(usedNow(), ceiling(), size)) {
          log(`[nest-storage] Limit erreicht — Objekt ${hash} (${size} B) abgelehnt`);
          return { ok: false, key: hash, hash, size, reason: 'quota_exceeded' };
        }
        await backend.putFile(hash, path);
        store.upsertObject({ key: hash, area, sizeBytes: size, contentHash: hash, name, mime });
        return { ok: true, key: hash, hash, size };
      });
    },

    // ── 4307h: sealed at rest (core/src/formats/nest_rest.rs) ────────────────
    // The bytes are the sealed object, filed under its address; this Nest can
    // open neither. The caller has checked the sealed bytes against `ctHash`.

    /**
     * Take one sealed object held in memory (the one-piece PUT). Result:
     * `{ ok, addr, size, deduped?, reason? }`.
     */
    async acceptRest(addr, buffer, { ctHash, meta = null, pinned = false } = {}) {
      return serialize(async () => {
        const size = buffer.length;
        if (store.hasAddr(addr) && (await backend.existsBytes(addr))) {
          store.upsertRestObject({ addr, sizeBytes: size, ctHash, meta, pinned });
          return { ok: true, addr, size, deduped: true };
        }
        if (!quotaAccepts(usedNow(), ceiling(), size)) {
          log(`[nest-storage] Limit erreicht — versiegeltes Objekt (${size} B) abgelehnt`);
          return { ok: false, addr, size, reason: 'quota_exceeded' };
        }
        const free = await diskFree();
        if (free != null && size > free - DISK_SAFETY_MARGIN_BYTES) {
          log(`[nest-storage] Platte fast voll (${free} B frei) — versiegeltes Objekt (${size} B) abgelehnt`);
          return { ok: false, addr, size, reason: 'quota_exceeded' };
        }
        await backend.putBytes(addr, buffer);
        store.upsertRestObject({ addr, sizeBytes: size, ctHash, meta, pinned });
        return { ok: true, addr, size };
      });
    },

    /** A finished sealed upload file (the piece upload) — renamed, never in RAM. */
    async acceptRestFile(addr, path, size, { ctHash, meta = null, pinned = false } = {}) {
      return serialize(async () => {
        if (store.hasAddr(addr) && (await backend.existsBytes(addr))) {
          await rm(path, { force: true });
          store.upsertRestObject({ addr, sizeBytes: size, ctHash, meta, pinned });
          return { ok: true, addr, size, deduped: true };
        }
        if (!quotaAccepts(usedNow(), ceiling(), size)) {
          log(`[nest-storage] Limit erreicht — versiegeltes Objekt (${size} B) abgelehnt`);
          return { ok: false, addr, size, reason: 'quota_exceeded' };
        }
        await backend.putFile(addr, path);
        store.upsertRestObject({ addr, sizeBytes: size, ctHash, meta, pinned });
        return { ok: true, addr, size };
      });
    },

    /** The index row of a sealed object (`{ addr, sizeBytes, ctHash, meta, pinned, storedAt }`) or null. */
    restObject(addr) {
      return store.getRestObject(addr);
    },

    /** Indexed AND its bytes really lie here — what the held proof v2 vouches for. */
    async restHeldIntact(addr) {
      return store.hasAddr(addr) && (await backend.existsBytes(addr));
    },

    pinRest(addr) { store.pinRestObject(addr); },
    setRestMeta(addr, meta) { store.setRestMeta(addr, meta); },

    async sizeByAddr(addr) {
      if (!store.hasAddr(addr)) throw new Error('nest_storage_unknown_addr');
      return backend.sizeBytes(addr);
    },
    async readRangeByAddr(addr, offset, length) {
      if (!store.hasAddr(addr)) throw new Error('nest_storage_unknown_addr');
      return backend.readRange(addr, offset, length);
    },
    async getByAddr(addr) {
      if (!store.hasAddr(addr)) throw new Error('nest_storage_unknown_addr');
      return backend.getBytes(addr);
    },

    /** Sealed objects for the list: `{ addr, sizeBytes, meta, storedAt }`. */
    listRest() {
      return store.listRestObjects();
    },
    restUsage() {
      return store.restUsage();
    },

    /** A sealed object goes: index row and bytes. */
    async removeRest(addr) {
      return serialize(async () => {
        store.deleteRestObject(addr);
        await backend.deleteBytes(addr);
      });
    },

    /** Liegt dieser Inhalt (Fingerabdruck) hier schon? */
    holds(contentHash) {
      return store.hasHash(contentHash);
    },

    /**
     * 2949an: Indexed AND the bytes are really there — what `GET /nest/held`
     * vouches for. `sizeByHash` alone said 0 B for a lost file on the own disk.
     */
    async heldIntact(contentHash) {
      return store.hasHash(contentHash) && (await backend.existsBytes(contentHash));
    },

    /** Größe eines gehaltenen Inhalts (Bytes); wirft, wenn er hier nicht liegt. */
    async sizeByHash(contentHash) {
      if (!store.hasHash(contentHash)) throw new Error('nest_storage_unknown_hash');
      return backend.sizeBytes(contentHash);
    },

    /** Ein Stück `[offset, offset+length)` eines gehaltenen Inhalts (2916b). */
    async readRangeByHash(contentHash, offset, length) {
      if (!store.hasHash(contentHash)) throw new Error('nest_storage_unknown_hash');
      return backend.readRange(contentHash, offset, length);
    },

    async get(key) {
      const hash = store.getObjectHash(key);
      if (!hash) throw new Error('nest_storage_unknown_key');
      return backend.getBytes(hash);
    },

    /**
     * Bytes direkt über den Inhalts-Fingerabdruck holen — der Rückholweg (843).
     * Nur INDEXIERTE Inhalte werden ausgeliefert (kein blindes Blob-Serving);
     * die Bytes liegen im Backend unter dem Fingerabdruck. Wirft, wenn der
     * Fingerabdruck hier nicht gehalten wird (→ 404 im Byte-Server).
     */
    async getByHash(contentHash) {
      if (!store.hasHash(contentHash)) throw new Error('nest_storage_unknown_hash');
      return backend.getBytes(contentHash);
    },

    /** Liste der gehaltenen Objekte (optional je Bereich) — für den Rückholweg (843). */
    list(area = null) {
      return store.listObjects(area);
    },

    async exists(key) {
      const hash = store.getObjectHash(key);
      if (!hash) return false;
      return backend.existsBytes(hash);
    },

    async remove(key) {
      return serialize(async () => {
        const hash = store.getObjectHash(key);
        store.deleteObject(key);
        // Blob nur löschen, wenn kein anderer Schlüssel mehr darauf zeigt.
        // 4307i: plaintext — overwritten before it is unlinked (fs).
        if (hash && !store.hasHash(hash)) {
          await wipe(hash);
        }
      });
    },

    /**
     * 4307i: a plain content from before 4307h goes for good, once a device
     * holds its sealed copy here (it checked the held proof v2 first). Every
     * plain row of it goes and its bytes are overwritten, then unlinked (fs)
     * or deleted (S3). `stillNamed(hash)` — a plain folder entry still names
     * it: then nothing goes (`named`), the device moves that entry first.
     * Result: 'gone' | 'named'.
     */
    /**
     * 4307s: plain rows without a content hash (from before 843 — never
     * listed, never retrievable, no device can reseal them) go once nothing
     * else plain is left: their bytes overwritten (fs) or deleted (S3), the
     * rows dropped. Returns how many went.
     */
    async dropHashless() {
      return serialize(async () => {
        const keys = store.listHashlessKeys();
        for (const k of keys) {
          await wipe(k);
          store.deleteObject(k);
        }
        return keys.length;
      });
    },

    async removeLegacyHash(hash, stillNamed = () => false) {
      return serialize(async () => {
        if (stillNamed(hash)) return 'named';
        store.deleteObjectsByHash(hash);
        await wipe(hash);
        return 'gone';
      });
    },

    usage() {
      return usedNow();
    },

    /**
     * Physische Auslastung gegen die wirksame Decke + Warn-Stufe
     * (none/ok/warn/critical/full). Ohne eingetipptes Limit ist die Decke der
     * freie Platz der Platte (used + frei − Reserve) — so warnt der Default-Weg
     * auch ohne gesetztes Limit, bevor die Platte voll ist (588b). `freeBytes`
     * (die Platte) wird übergeben, weil das Ermitteln asynchron ist; null = kein
     * Platten-Begriff (S3) → reine Limit-Bewertung wie bisher.
     */
    quotaStatus(freeBytes = null) {
      const cap = ceiling();
      if (cap == null) {
        if (freeBytes == null) return evaluateQuota(usedNow(), null);
        const used = usedNow();
        const diskCeiling = Math.max(used, used + Number(freeBytes) - DISK_SAFETY_MARGIN_BYTES);
        return evaluateQuota(used, diskCeiling);
      }
      return evaluateQuota(usedNow(), cap);
    },

    /** Freier Platz der Platte (Bytes) oder null — für Anzeige/Default-Decke. */
    diskFreeBytes() {
      return diskFree();
    },

    /** 4225v: Größe der Platte (Bytes) oder null (S3: kein Platten-Begriff). */
    async diskTotalBytes() {
      if (typeof backend.totalBytes !== 'function') return null;
      try { return await backend.totalBytes(); } catch { return null; }
    },

    usageByArea() {
      return store.usageByArea();
    },

    async testConnection() {
      return backend.testConnection();
    },
  };
}
