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

import { createHash } from 'crypto';
import { evaluateQuota, quotaAccepts } from './storage-quota.js';

// Sicherheits-Reserve, die der Default-Weg (kein eingetipptes Limit → freier
// Platz der Platte) frei lässt, damit die Platte nie ganz vollläuft (System
// braucht Luft, andere Prozesse schreiben mit). 588b.
const DISK_SAFETY_MARGIN_BYTES = 1024 * 1024 * 1024; // 1 GiB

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

  // Das Limit ist zur Laufzeit änderbar (App → gekoppelter Kanal → setLimit, 588b).
  // null = kein eingetipptes Limit → es gilt der freie Platz der Platte als Decke.
  let activeLimit = limitBytes;
  /** Freier Platz der Platte (Bytes) oder null (Backend ohne Platten-Begriff, z.B. S3). */
  const diskFree = async () => {
    if (typeof backend.freeBytes !== 'function') return null;
    try { return await backend.freeBytes(); } catch { return null; }
  };

  return {
    backend,
    /** Aktuelles eingetipptes Limit (Bytes) oder null (= freier Platz der Platte). */
    get limitBytes() { return activeLimit; },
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
        if (store.hasHash(hash)) {
          store.upsertObject({ key, area, sizeBytes: size, contentHash: hash, name, mime });
          return { ok: true, key, hash, size, deduped: true };
        }

        // Neuer Inhalt: Limit prüfen, BEVOR geschrieben wird.
        // (1) Eingetipptes Limit (falls gesetzt).
        if (!quotaAccepts(store.totalUsedBytes(), activeLimit, size)) {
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
        if (hash && !store.hasHash(hash)) {
          await backend.deleteBytes(hash);
        }
      });
    },

    usage() {
      return store.totalUsedBytes();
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
      if (activeLimit == null) {
        if (freeBytes == null) return evaluateQuota(store.totalUsedBytes(), null);
        const used = store.totalUsedBytes();
        const diskCeiling = Math.max(used, used + Number(freeBytes) - DISK_SAFETY_MARGIN_BYTES);
        return evaluateQuota(used, diskCeiling);
      }
      return evaluateQuota(store.totalUsedBytes(), activeLimit);
    },

    /** Freier Platz der Platte (Bytes) oder null — für Anzeige/Default-Decke. */
    diskFreeBytes() {
      return diskFree();
    },

    usageByArea() {
      return store.usageByArea();
    },

    async testConnection() {
      return backend.testConnection();
    },
  };
}
