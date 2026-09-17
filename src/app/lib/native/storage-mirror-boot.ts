/**
 * Boot-Rückholung des localStorage aus dem nativen Spiegel (Speicher-Umbau).
 *
 * Läuft als ALLERERSTES beim App-Start (src/main.tsx), noch BEVOR der eigentliche
 * App-Code lädt — denn der liest localStorage schon beim Modul-Import, und
 * App.tsx erzeugt ohne `aregoland_identity` still ein NEUES Konto. Wäre die
 * Rückholung später dran, wäre der alte Stand in dem Moment schon überbaut.
 *
 * Ablauf: Nur in der Tauri-Hülle, und nur wenn `aregoland_identity` im
 * localStorage FEHLT (leer/geräumt). Dann alle Spiegel-Dateien (`kv/…`, Datei-
 * name = base64url des Schlüssels) über die app_storage-Commands lesen und —
 * NUR wenn der Spiegel eine Identität enthält und ALLE Dateien lesbar waren —
 * komplett in den localStorage zurückspielen (ganz oder gar nicht; ein halber
 * Stand wäre schlimmer als ein leerer). Ein bewusst geleertes Konto holt nichts
 * zurück: wipeLocalAccount() räumt den Spiegel VOR dem Reload (storage-mirror.ts).
 *
 * Scheitert die Rückholung mit Fehler, wird `window.__aregolandRestoreFailed`
 * gesetzt — der Spiegel (storage-mirror.ts) pausiert dann sein Voll-Abgleichen
 * für diese Sitzung, damit die frisch erzeugte Ersatz-Identität den alten
 * Spiegel-Stand nicht überschreibt; der nächste Start versucht es erneut.
 *
 * Bewusst abhängigkeits-arm (kein i18n, kein App-Code): alles, was hier
 * importiert würde, liefe VOR der Rückholung und läse den leeren Speicher.
 * Einzige Imports: idb-mirror (Schema-Liste + Wert-Dekoder, seiteneffektfrei)
 * und darüber app-storage/tauri-bridge (reine Brücken, lesen nichts beim Laden).
 */

const IDENTITY_KEY = "aregoland_identity";
const MIRROR_PREFIX = "kv";
/** Lese-Stück — muss ≤ APP_STORE_MAX_READ der Rust-Seite bleiben. */
const CHUNK_BYTES = 256 * 1024;

declare global {
  interface Window {
    __aregolandRestoreFailed?: boolean;
  }
}

function base64UrlToKey(file: string): string | null {
  try {
    const b64 = file.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null; // fremde/kaputte Datei — überspringen
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

type InvokeFn = <T>(cmd: string, args: Record<string, unknown>) => Promise<T>;

/** Eine Spiegel-Datei komplett lesen (gestückelt); `null` wenn sie fehlt. */
async function readStoreFile(invoke: InvokeFn, file: string): Promise<Uint8Array | null> {
  const size = await invoke<number | null>("app_storage_stat", { storageKey: file });
  if (size === null || size === undefined) return null;
  const buf = new Uint8Array(size);
  let off = 0;
  while (off < size) {
    const b64 = await invoke<string | null>("app_storage_read", {
      storageKey: file,
      offset: off,
      maxLen: Math.min(CHUNK_BYTES, size - off),
    });
    if (b64 === null || b64 === undefined) break; // mitten im Lesen weg → unten hart
    const chunk = base64ToBytes(b64);
    if (chunk.length === 0) break;
    buf.set(chunk, off);
    off += chunk.length;
  }
  // Kurz-Lesen ist ein harter Fehler (ganz-oder-gar-nicht) — nur ein von
  // Anfang an fehlender Schlüssel (stat null) ist das stille `null` oben.
  if (off !== size) throw new Error(`mirror_read_short: ${file}`);
  return buf;
}

export async function restoreLocalStorageIfWiped(): Promise<void> {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  if (!(w.__TAURI_INTERNALS__ ?? w.__TAURI__)) return; // Browser/PWA: nichts zu tun
  try {
    if (localStorage.getItem(IDENTITY_KEY) !== null) return; // Bestand da → normaler Boot
  } catch {
    return; // localStorage gesperrt — hier ist nichts zu retten
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const files = await invoke<string[]>("app_storage_list", { prefix: MIRROR_PREFIX });
    const real = files.filter((f) => !f.endsWith(".part"));
    if (real.length === 0) return; // kein Spiegel (Erstinstallation oder bewusst geräumt)

    // Erst ALLES lesen und entschlüsseln der Namen — geschrieben wird unten in
    // einem Rutsch, und nur wenn die Identität dabei ist.
    const entries: Array<[string, string]> = [];
    let hasIdentity = false;
    const decoder = new TextDecoder();
    for (const file of real) {
      const name = file.startsWith(`${MIRROR_PREFIX}/`) ? file.slice(MIRROR_PREFIX.length + 1) : null;
      const key = name ? base64UrlToKey(name) : null;
      if (!key) continue; // kein Spiegel-Eintrag (unbekannte Datei) — ignorieren
      const buf = await readStoreFile(invoke, file);
      if (buf === null) continue; // zwischendurch weg
      entries.push([key, decoder.decode(buf)]);
      if (key === IDENTITY_KEY) hasIdentity = true;
    }

    // Ohne Identität im Spiegel gibt es kein Konto zurückzuholen — dann lieber
    // gar nichts anfassen (könnte ein angebrochener Erst-Spiegel sein).
    if (!hasIdentity) return;

    // Identität zuerst schreiben — sollte mitten im Zurückspielen doch etwas
    // schiefgehen, ist der Konto-Anker schon da (alles andere heilt der Sync).
    entries.sort(([a], [b]) => (a === IDENTITY_KEY ? -1 : b === IDENTITY_KEY ? 1 : 0));
    for (const [key, value] of entries) {
      // 1445: Der ehrliche Schreibweg wirft nicht mehr — ein abgelehnter
      // Eintrag muss die Rückholung darum SELBST als gescheitert melden. Sonst
      // sähe eine halbe Rückholung wie eine ganze aus, und der Spiegel würde
      // beim nächsten Abzug mit dem Bruchstück überschrieben.
      if (!writeLocal(movedLocalKey(key), value)) window.__aregolandRestoreFailed = true;
    }
  } catch {
    // Rückholung gescheitert (IPC/Lese-Fehler): Spiegel diese Sitzung nicht
    // anfassen, damit der alte Stand für den nächsten Versuch erhalten bleibt.
    window.__aregolandRestoreFailed = true;
  }
}

// ── IndexedDB-Rückholung (Signal/MLS-Krypto-Bestände, Card 0.13) ─────────────
//
// Gegenstück zum Abzug in idb-mirror.ts — läuft wie die kv-Rückholung oben im
// Boot-Lader VOR dem App-Code: initializeKeyManager erzeugt sonst aus einer
// geräumten Signal-DB still eine NEUE Identität (neue registrationId), und die
// macht alle MLS-Records unauffindbar. Je DB: nur wenn sie fehlt oder ihr
// Kern-Store leer ist UND der Spiegel eine Datei hat, wird sie komplett aus dem
// Abzug wieder aufgebaut (Schema aus IDB_MIRROR_DBS — dieselbe Liste wie der
// Abzug, kein Drift). Fehler setzen `window.__aregolandIdbRestoreFailed`; der
// Abzug (idb-mirror.ts) bleibt dann die Sitzung stumm, damit frisch erzeugte
// Ersatz-Schlüssel den alten, noch rettbaren Spiegel-Stand nicht überschreiben.

import {
  IDB_MIRROR_DBS,
  decodeIdbValue,
  idbMirrorFile,
  openExistingDb,
  type MirroredDbSpec,
} from "./idb-mirror";
import { writeLocal, movedLocalKey } from "@/app/lib/local-store";

async function dbNeedsRestore(spec: MirroredDbSpec): Promise<boolean> {
  const db = await openExistingDb(spec.db);
  if (!db) return true; // gibt es nicht (geräumt oder Erstlauf)
  try {
    if (!db.objectStoreNames.contains(spec.primaryStore)) return true;
    const count = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(spec.primaryStore, "readonly");
      const req = tx.objectStore(spec.primaryStore).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return count === 0;
  } finally {
    db.close();
  }
}

function openWithSchema(spec: MirroredDbSpec): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(spec.db, spec.version);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of spec.stores) {
        if (db.objectStoreNames.contains(s.name)) continue;
        const store = db.createObjectStore(s.name, s.keyPath ? { keyPath: s.keyPath } : undefined);
        for (const idx of s.indexes ?? []) store.createIndex(idx.name, idx.keyPath, { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function writeDbFromDump(
  spec: MirroredDbSpec,
  stores: Record<string, Array<{ k?: unknown; v: unknown }>>,
): Promise<void> {
  const db = await openWithSchema(spec);
  try {
    const names = spec.stores.map((s) => s.name).filter((n) => db.objectStoreNames.contains(n));
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(names, "readwrite");
      for (const s of spec.stores) {
        const rows = stores[s.name];
        if (!rows || !names.includes(s.name)) continue;
        const os = tx.objectStore(s.name);
        for (const row of rows) {
          const value = decodeIdbValue(row.v);
          if (s.keyPath) os.put(value);
          else os.put(value, row.k as IDBValidKey);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("idb_restore_aborted"));
    });
  } finally {
    db.close();
  }
}

export async function restoreIdbIfWiped(): Promise<void> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  if (!(w.__TAURI_INTERNALS__ ?? w.__TAURI__)) return; // Browser/PWA
  try {
    const { invoke } = (await import("@tauri-apps/api/core")) as { invoke: InvokeFn };
    for (const spec of IDB_MIRROR_DBS) {
      if (!(await dbNeedsRestore(spec))) continue;
      const bytes = await readStoreFile(invoke, idbMirrorFile(spec.db));
      if (bytes === null) continue; // kein Spiegel (Erstlauf oder bewusst geräumt)
      const dump = JSON.parse(new TextDecoder().decode(bytes)) as {
        v?: number;
        db?: string;
        stores?: Record<string, Array<{ k?: unknown; v: unknown }>>;
      };
      if (dump?.db !== spec.db || !dump.stores) continue; // fremde/kaputte Datei
      await writeDbFromDump(spec, dump.stores);
    }
  } catch {
    window.__aregolandIdbRestoreFailed = true;
  }
}
