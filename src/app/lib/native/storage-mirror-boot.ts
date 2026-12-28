/**
 * Boot-Rückholung des localStorage aus dem nativen Spiegel (Speicher-Umbau).
 *
 * Läuft als ALLERERSTES beim App-Start (src/main.tsx), noch BEVOR der eigentliche
 * App-Code lädt — denn der liest localStorage schon beim Modul-Import, und
 * App.tsx erzeugt ohne `aregoland_identity` still ein NEUES Konto. Wäre die
 * Rückholung später dran, wäre der alte Stand in dem Moment schon überbaut.
 *
 * Ablauf: Nur in der Tauri-Hülle, und nur wenn im localStorage weder der
 * Tresor-Kopf noch `aregoland_identity` liegt (leer/geräumt). Dann alle
 * Spiegel-Dateien (`kv/…`, Dateiname = base64url des gespeicherten Namens) über
 * die app_storage-Commands lesen und — NUR wenn der Spiegel einen Anker enthält
 * (Tresor-Kopf, oder die Identität eines Spiegels von vor dem Tresor) und ALLE
 * Dateien lesbar waren — komplett in den localStorage zurückspielen (ganz oder
 * gar nicht; ein halber Stand wäre schlimmer als ein leerer). Zurückgespielt
 * wird roh, so wie es im Browser-Speicher lag: versiegelt; geöffnet wird es
 * danach vom Tresor (`0 App Module.md` 0.88). Ein bewusst geleertes Konto holt nichts
 * zurück: wipeLocalAccount() räumt den Spiegel VOR dem Reload (storage-mirror.ts).
 *
 * Scheitert die Rückholung mit Fehler, wird `window.__aregolandRestoreFailed`
 * gesetzt. 2942: Dann startet die App NICHT — der Boot-Lader (main.tsx) hält
 * VOR dem Tresor an und zeigt die Absage aus `boot-notice.ts` mit „Erneut
 * versuchen". Vorher lief sie weiter, legte still ein neues Konto an, und der
 * nächste Start sah dessen Identität, holte nichts mehr zurück und räumte den
 * alten Spiegel weg. Ein halb zurückgespieltes Ergebnis wird wieder
 * herausgenommen (ganz oder gar nicht), damit der nächste Versuch neu beginnt.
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
    /** 3461cq: what the failed restore threw — read by the test mode's scenario `connection.native-store`. */
    __aregolandRestoreError?: string;
  }
}

/**
 * 2942aj — the second way out of a failed restore. A mirror file that is short
 * for good (`mirror_read_short`) fails the same way at every start, so retry
 * alone could lock the app out forever, and clearing the app data would take
 * the mirror with it. This moves the mirror (kv and IndexedDB files) under
 * `held/<time>/…` — renamed, not deleted, outside every prefix the restore or
 * the mirror writers touch — and the reload starts without it.
 *
 * Order: IndexedDB files, then the kv files, the two anchors LAST. A rename
 * that fails half way leaves the anchor in place: the next start fails the
 * restore again, shows this screen again, and the next press moves the rest.
 */
export async function holdMirrorAside(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { IDB_MIRROR_PREFIX } = await import("./idb-mirror");
  const target = `held/${Date.now()}`;
  const isAnchor = (file: string) => {
    const key = base64UrlToKey(file.slice(MIRROR_PREFIX.length + 1));
    return key === VAULT_HEADER_KEY || key === IDENTITY_KEY;
  };
  const idb = await invoke<string[]>("app_storage_list", { prefix: IDB_MIRROR_PREFIX });
  const kv = await invoke<string[]>("app_storage_list", { prefix: MIRROR_PREFIX });
  const ordered = [...idb, ...kv.filter((f) => !isAnchor(f)), ...kv.filter(isAnchor)];
  for (const file of ordered) {
    await invoke<void>("app_storage_rename", { fromKey: file, toKey: `${target}/${file}` });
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

/** The stored names in the vault's large home; none where it does not open (the vault says so then). */
async function largeNames(): Promise<Set<string>> {
  try {
    return new Set(await withLargeStore(async (s) => (await s.entries()).map(([k]) => k)));
  } catch {
    return new Set();
  }
}

/** All or nothing: one transaction. */
async function putLarge(entries: Array<[string, Uint8Array]>): Promise<void> {
  await withLargeStore(async (s) => {
    await Promise.all(entries.map(([key, bytes]) => s.apply(key, bytes)));
  });
}

/**
 * 7123: localStorage is whole, but the large home with the chat texts is empty
 * although it was in use — the browser cleared IndexedDB alone. Then what the
 * mirror holds and localStorage does not is what was lost there. An account
 * without a chat reads the list of names once per start and finds nothing.
 */
async function restoreLargeHomeIfWiped(): Promise<void> {
  try {
    const header = parseHeader(localStorage.getItem(VAULT_HEADER_KEY));
    if (!header || header === "invalid" || !header.migrated.idb[LARGE_DB]) return;
    if ((await withLargeStore((s) => s.entries())).length > 0) return;
    const { invoke } = await import("@tauri-apps/api/core");
    const files = await invoke<string[]>("app_storage_list", { prefix: MIRROR_PREFIX });
    const found: Array<[string, Uint8Array]> = [];
    for (const file of files) {
      if (file.endsWith(".part") || !file.startsWith(`${MIRROR_PREFIX}/`)) continue;
      const key = base64UrlToKey(file.slice(MIRROR_PREFIX.length + 1));
      if (!key?.startsWith(VAULT_ENTRY_PREFIX) || localStorage.getItem(key) !== null) continue;
      const buf = await readStoreFile(invoke, file);
      if (buf) found.push([key, buf]);
    }
    if (found.length) await putLarge(found);
  } catch (err) {
    // The mirror sweeps away what the page does not hold: it stays as it is
    // until a start has read it.
    window.__aregolandRestoreFailed = true;
    window.__aregolandRestoreError = String((err as Error)?.message ?? err).slice(0, 300);
  }
}

export async function restoreLocalStorageIfWiped(): Promise<void> {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  if (!(w.__TAURI_INTERNALS__ ?? w.__TAURI__)) return; // Browser/PWA: nichts zu tun
  try {
    // Läuft VOR dem Tresor (0.88): hier wird roh gelesen. Bestand da heißt
    // Tresor-Kopf da — oder, bei einem Stand von vor dem Tresor, die Identität.
    if (localStorage.getItem(VAULT_HEADER_KEY) !== null) {
      await restoreLargeHomeIfWiped();
      return;
    }
    if (localStorage.getItem(IDENTITY_KEY) !== null) return;
  } catch {
    return; // localStorage gesperrt — hier ist nichts zu retten
  }

  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const files = await invoke<string[]>("app_storage_list", { prefix: MIRROR_PREFIX });
    const real = files.filter((f) => !f.endsWith(".part"));
    if (real.length === 0) return; // kein Spiegel (Erstinstallation oder bewusst geräumt)

    // Erst ALLES lesen — geschrieben wird unten in einem Rutsch, und nur wenn
    // der Anker dabei ist: der Tresor-Kopf (versiegelter Spiegel) oder die
    // Identität (Klartext-Spiegel von vor dem Tresor).
    const entries: Array<[string, string]> = [];
    let hasAnchor = false;
    const decoder = new TextDecoder();
    for (const file of real) {
      const name = file.startsWith(`${MIRROR_PREFIX}/`) ? file.slice(MIRROR_PREFIX.length + 1) : null;
      const key = name ? base64UrlToKey(name) : null;
      if (!key) continue; // kein Spiegel-Eintrag (unbekannte Datei) — ignorieren
      const buf = await readStoreFile(invoke, file);
      if (buf === null) continue; // zwischendurch weg
      // Ein versiegelter Eintrag liegt als Bytes in der Datei; im Browser-
      // Speicher steht er in der 15-Bit-Schrift des Tresors.
      entries.push([key, key.startsWith(VAULT_ENTRY_PREFIX) ? bytesToDense(buf) : decoder.decode(buf)]);
      if (key === VAULT_HEADER_KEY || key === IDENTITY_KEY) hasAnchor = true;
    }

    // Ohne Anker gibt es kein Konto zurückzuholen — dann lieber gar nichts
    // anfassen (könnte ein angebrochener Erst-Spiegel sein).
    if (!hasAnchor) return;

    // Anker zuerst schreiben — sollte mitten im Zurückspielen doch etwas
    // schiefgehen, ist der Konto-Anker schon da (alles andere heilt der Sync).
    const rank = (k: string) => (k === VAULT_HEADER_KEY ? 0 : k === IDENTITY_KEY ? 1 : 2);
    entries.sort(([a], [b]) => rank(a) - rank(b));
    const written: string[] = [];
    // 7123: the mirror holds the chat texts of the large home too, more than
    // localStorage may take. Which name is a chat only the open vault can say,
    // so what does not fit goes into the large home as it is; the vault puts
    // each entry where it belongs. One that home still holds is the newer.
    const inLarge = await largeNames();
    const overflow: Array<[string, Uint8Array]> = [];
    for (const [key, value] of entries) {
      if (inLarge.has(key)) continue;
      // 1445: Der ehrliche Schreibweg wirft nicht mehr — ein abgelehnter
      // Eintrag muss die Rückholung darum SELBST als gescheitert melden. Sonst
      // sähe eine halbe Rückholung wie eine ganze aus, und der Spiegel würde
      // beim nächsten Abzug mit dem Bruchstück überschrieben.
      written.push(key);
      if (!writeLocal(movedLocalKey(key), value)) {
        const bytes = key.startsWith(VAULT_ENTRY_PREFIX) ? denseToBytes(value) : null;
        if (bytes) {
          dropLocal(key); // off the shelf of refused writes, too
          overflow.push([key, bytes]);
          continue;
        }
        window.__aregolandRestoreFailed = true;
        break;
      }
    }
    if (overflow.length && !window.__aregolandRestoreFailed) {
      try {
        await putLarge(overflow);
      } catch (err) {
        window.__aregolandRestoreFailed = true;
        window.__aregolandRestoreError = String((err as Error)?.message ?? err).slice(0, 300);
      }
    }
    // 2942: All or nothing. With the anchor already back, the retry would find
    // "something there" and never restore again — so a half restore is taken
    // out again (raw, like it went in), and the mirror keeps the whole state.
    if (window.__aregolandRestoreFailed) {
      for (const key of written) dropLocal(key);
    }
  } catch (err) {
    // Rückholung gescheitert (IPC/Lese-Fehler): Spiegel diese Sitzung nicht
    // anfassen, damit der alte Stand für den nächsten Versuch erhalten bleibt.
    window.__aregolandRestoreFailed = true;
    window.__aregolandRestoreError = String((err as Error)?.message ?? err).slice(0, 300);
  }
}

// ── IndexedDB-Rückholung (Signal/MLS-Krypto-Bestände, Card 0.13) ─────────────
//
// Gegenstück zum Abzug in idb-mirror.ts — läuft wie die kv-Rückholung oben im
// Boot-Lader VOR dem App-Code: initializeKeyManager erzeugt sonst aus einer
// geräumten Signal-DB still eine NEUE Identität (neue registrationId), und die
// macht alle MLS-Records unauffindbar. Je DB: nur wenn sie fehlt oder ihr
// Kern-Store leer ist UND der Spiegel eine Datei hat, wird sie komplett aus dem
// Abzug wieder aufgebaut (Schema aus mirroredDbSpecs — dieselbe Liste wie der
// Abzug, kein Drift). Fehler setzen `window.__aregolandIdbRestoreFailed`; der
// Abzug (idb-mirror.ts) bleibt dann die Sitzung stumm, damit frisch erzeugte
// Ersatz-Schlüssel den alten, noch rettbaren Spiegel-Stand nicht überschreiben.

import {
  mirroredDbSpecs,
  MIRROR_PLUGIN,
  MIRROR_SEALED_VERSION,
  decodeIdbValue,
  idbMirrorFile,
  openExistingDb,
  type MirroredDbSpec,
} from "./idb-mirror";
import { writeLocal, movedLocalKey, dropLocal } from "@/app/lib/local-store";
import { VAULT_HEADER_KEY, parseHeader } from "@/app/lib/vault/header";
import { LARGE_DB, withLargeStore } from "@/app/lib/vault/large-store";
import { VAULT_ENTRY_PREFIX } from "@/app/lib/vault/local-vault";
import { bytesToDense, denseToBytes } from "@/app/lib/vault/dense";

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

type MirrorDump = {
  v?: number;
  db?: string;
  stores?: Record<string, Array<{ k?: unknown; v: unknown }>>;
  sealed?: string;
};

/**
 * 2949be: a mirror file as written — `v:1` plaintext (before 2949be, or a
 * shell without a key store before 3406; still read so such a device can
 * restore once, the next dump removes it) or `v:2` sealed with the key store
 * (`MirrorSealKey.kt`). Sealed: opened here, BEFORE anything is restored.
 * `mirror_key_gone` (the key store was reset, or another key sealed it) drops
 * the file and returns `null` — the device starts as it did before there was
 * a mirror, never on a plaintext fallback. Any other refusal throws: the
 * restore counts as failed and the file stays for the next start.
 */
export async function openMirrorFile(invoke: InvokeFn, db: string, text: string): Promise<MirrorDump | null> {
  const parsed = JSON.parse(text) as MirrorDump;
  if (parsed?.v !== MIRROR_SEALED_VERSION) return parsed;
  if (typeof parsed.sealed !== "string") return null;
  let opened: { dataB64?: string } | null;
  try {
    opened = await invoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_open`, { dataB64: parsed.sealed });
  } catch (err) {
    const msg = typeof err === "string" ? err : err instanceof Error ? err.message : String(err ?? "");
    if (/mirror_key_gone/.test(msg)) {
      try { await invoke("app_storage_delete", { storageKey: idbMirrorFile(db) }); } catch { /* the next start drops it */ }
      return null;
    }
    throw err;
  }
  if (typeof opened?.dataB64 !== "string") throw new Error("mirror_open_empty");
  return JSON.parse(new TextDecoder().decode(base64ToBytes(opened.dataB64))) as MirrorDump;
}

export async function restoreIdbIfWiped(): Promise<void> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  if (!(w.__TAURI_INTERNALS__ ?? w.__TAURI__)) return; // Browser/PWA
  try {
    const { invoke } = (await import("@tauri-apps/api/core")) as { invoke: InvokeFn };
    for (const spec of mirroredDbSpecs()) {
      if (!(await dbNeedsRestore(spec))) continue;
      const bytes = await readStoreFile(invoke, idbMirrorFile(spec.db));
      if (bytes === null) continue; // kein Spiegel (Erstlauf oder bewusst geräumt)
      const dump = await openMirrorFile(invoke, spec.db, new TextDecoder().decode(bytes));
      if (!dump) continue; // fallen gelassen: Schlüssel weg (siehe openMirrorFile)
      if (dump?.db !== spec.db || !dump.stores) continue; // fremde/kaputte Datei
      await writeDbFromDump(spec, dump.stores);
    }
  } catch {
    window.__aregolandIdbRestoreFailed = true;
  }
}
