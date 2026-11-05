// Lokaler Datei-System-Adapter des Nest-Geräts (Aufgabe 577c).
//
// Das persönliche Nest-Gerät speichert die angenommenen Nest-Bytes (Fotos,
// Videos, Dokumente) standardmäßig auf der EIGENEN Platte — kein fremder Dienst,
// kein Server (eiserne Regel: alles liegt auf dem eigenen Gerät). Dieser Adapter
// ist das Byte-Backend „eigene Platte": rohe Bytes rein/raus/weg, an einem
// Schlüssel. Der Inhalt ist Ende-zu-Ende verschlüsselt, bevor er hier ankommt —
// der Adapter sieht nur Ciphertext.
//
// Schlüssel werden über ihren SHA-256 in eine zweistufige Unterverzeichnis-
// Struktur (`ab/cd/<key>`) gelegt, damit ein Verzeichnis nicht mit Millionen
// Dateien überläuft. Reine Node-`fs`-Primitive — kein Fremd-Code.

import {
  mkdirSync, writeFileSync, readFileSync, existsSync, statSync, rmSync, renameSync,
  openSync, fsyncSync, closeSync,
} from 'fs';
import { statfs, open } from 'fs/promises';
import { resolve, dirname, join } from 'path';
import { createHash, randomBytes } from 'crypto';

/**
 * 2949an: flush a file — or a directory, so that a rename in it survives a
 * power cut. Without it an object could be reported stored (the app then drops
 * its original) and be empty or gone after the Nest's next reboot. A file
 * system that cannot sync a directory (some network mounts) is skipped.
 */
function fsyncPath(path) {
  let fd = null;
  try {
    fd = openSync(path, 'r');
    fsyncSync(fd);
  } catch { /* not supported here — best effort */ }
  finally { if (fd != null) try { closeSync(fd); } catch { /* closed */ } }
}

function shardPath(root, key) {
  const h = createHash('sha256').update(String(key)).digest('hex');
  const safe = h.slice(0, 40); // Dateiname = Hash des Schlüssels (kollisionsfrei, FS-sicher)
  return join(root, h.slice(0, 2), h.slice(2, 4), safe);
}

/**
 * Erzeugt das FS-Byte-Backend unter `<dataDir>/objects`. Liefert die
 * einheitliche Byte-Backend-Schnittstelle (putBytes/getBytes/…), die auch das
 * S3-Backend erfüllt — so kann das Nest-Gerät zwischen „eigene Platte" und „S3
 * als knoten-internes Ziel" wechseln, ohne dass der Aufrufer (Byte-Transport,
 * Schritt H) das merkt.
 */
export function createFsStorage(dataDir, log = () => {}) {
  const root = resolve(dataDir, 'objects');
  mkdirSync(root, { recursive: true });
  return {
    kind: 'fs',
    root,
    /** Bytes atomar ablegen (erst in Temp schreiben, dann umbenennen). */
    async putBytes(key, buffer) {
      const path = shardPath(root, key);
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
      writeFileSync(tmp, buffer);
      fsyncPath(tmp);
      renameSync(tmp, path);
      fsyncPath(dirname(path));
    },
    /**
     * Eine fertige Datei übernehmen (stückweiser Upload, 2916b): umbenennen statt
     * kopieren — die Upload-Temp-Dateien liegen unter demselben Daten-Verzeichnis,
     * also auf derselben Platte. Kein Byte geht durch den RAM, kein Platz doppelt.
     */
    async putFile(key, srcPath) {
      const path = shardPath(root, key);
      mkdirSync(dirname(path), { recursive: true });
      fsyncPath(srcPath);
      renameSync(srcPath, path);
      fsyncPath(dirname(path));
    },
    async getBytes(key) {
      const path = shardPath(root, key);
      if (!existsSync(path)) throw new Error('fs_storage_not_found');
      return readFileSync(path);
    },
    /** Bytes `[offset, offset+length)` — Ausliefern in Stücken (2916b). */
    async readRange(key, offset, length) {
      const path = shardPath(root, key);
      if (!existsSync(path)) throw new Error('fs_storage_not_found');
      const fh = await open(path, 'r');
      try {
        const buf = Buffer.alloc(length);
        const { bytesRead } = await fh.read(buf, 0, length, offset);
        return buf.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
    },
    async existsBytes(key) {
      return existsSync(shardPath(root, key));
    },
    async sizeBytes(key) {
      const path = shardPath(root, key);
      if (!existsSync(path)) return 0;
      return statSync(path).size;
    },
    async deleteBytes(key) {
      const path = shardPath(root, key);
      try { rmSync(path, { force: true }); } catch { /* schon weg */ }
    },
    /**
     * 4307i: a plaintext object from before 4307h goes — its bytes first
     * overwritten with zeros (1 MiB at a time, never the whole file in RAM)
     * and flushed to the disk, then unlinked, so the plain file's blocks do
     * not keep the content. (A copy-on-write or flash disk may still keep old
     * blocks; the overwrite is what a program can do — card 10 10.64.)
     */
    async wipeBytes(key) {
      const path = shardPath(root, key);
      if (!existsSync(path)) return;
      try {
        const size = statSync(path).size;
        const fh = await open(path, 'r+');
        try {
          const zero = Buffer.alloc(Math.min(size, 1024 * 1024));
          for (let at = 0; at < size; at += zero.length) {
            await fh.write(zero, 0, Math.min(zero.length, size - at), at);
          }
          await fh.sync();
        } finally {
          await fh.close();
        }
      } catch { /* the unlink below still runs */ }
      try { rmSync(path, { force: true }); } catch { /* schon weg */ }
    },
    /**
     * Freier Platz auf der Platte, auf der das Daten-Verzeichnis liegt (Bytes).
     * Grundlage für den Default „kein Limit = nutzt den freien Platz der Platte"
     * (588b): ohne eingetipptes Limit nimmt das Nest so viel, wie die Platte noch
     * frei hat. `bavail` = für nicht-privilegierte Prozesse verfügbare Blöcke
     * (nicht `bfree`, das die root-Reserve mitzählt). `null`, wenn nicht ermittelbar.
     */
    async freeBytes() {
      try {
        const s = await statfs(root);
        return Number(s.bavail) * Number(s.bsize);
      } catch {
        return null;
      }
    },
    /**
     * 4225v: how big the disk is (Bytes) — the app checks a typed limit against
     * it („So viel hat die Platte nicht"). `null`, wenn nicht ermittelbar.
     */
    async totalBytes() {
      try {
        const s = await statfs(root);
        return Number(s.blocks) * Number(s.bsize);
      } catch {
        return null;
      }
    },
    async testConnection() {
      try {
        const probe = join(root, '.write-probe');
        writeFileSync(probe, 'ok');
        rmSync(probe, { force: true });
        log(`[nest-storage] eigene Platte verwendbar unter ${root}`);
        return true;
      } catch (err) {
        log(`[nest-storage] eigene Platte NICHT beschreibbar (${root}): ${err.message}`);
        return false;
      }
    },
  };
}
