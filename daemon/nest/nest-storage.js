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

  return {
    backend,
    limitBytes,

    /**
     * Nimmt Bytes für einen Bereich an. Ergebnis:
     *  { ok, key, hash, size, deduped?, reason? }
     * - deduped: der Inhalt (Fingerabdruck) lag schon vor → nur indexiert, kein Write.
     * - reason 'quota_exceeded': neuer Inhalt passt nicht mehr unter das Limit.
     */
    async accept(key, area, buffer) {
      return serialize(async () => {
        const size = buffer.length;
        const hash = createHash('sha256').update(buffer).digest('hex');

        // Inhalt schon da (per Fingerabdruck) → nur Schlüssel→Fingerabdruck
        // indexieren, keine neuen Bytes, keine Limit-Belastung.
        if (store.hasHash(hash)) {
          store.upsertObject({ key, area, sizeBytes: size, contentHash: hash });
          return { ok: true, key, hash, size, deduped: true };
        }

        // Neuer Inhalt: Limit prüfen, BEVOR geschrieben wird.
        if (!quotaAccepts(store.totalUsedBytes(), limitBytes, size)) {
          log(`[nest-storage] Limit erreicht — Objekt ${key} (${size} B) abgelehnt`);
          return { ok: false, key, hash, size, reason: 'quota_exceeded' };
        }

        await backend.putBytes(hash, buffer);
        store.upsertObject({ key, area, sizeBytes: size, contentHash: hash });
        return { ok: true, key, hash, size };
      });
    },

    async get(key) {
      const hash = store.getObjectHash(key);
      if (!hash) throw new Error('nest_storage_unknown_key');
      return backend.getBytes(hash);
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

    /** Physische Auslastung gegen das Limit + Warn-Stufe (none/ok/warn/critical/full). */
    quotaStatus() {
      return evaluateQuota(store.totalUsedBytes(), limitBytes);
    },

    usageByArea() {
      return store.usageByArea();
    },

    async testConnection() {
      return backend.testConnection();
    },
  };
}
