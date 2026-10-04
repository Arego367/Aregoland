/**
 * Halb empfangene Nest-Objekte — die Fenster eines Mesh-Empfangs, der noch
 * läuft oder abriss (2916g).
 *
 * Vorher sammelte der Empfang jedes 24-KB-Stück im Arbeitsspeicher und setzte
 * am Ende alles zusammen: ein Video von einigen GB kam auf einem Handy nie an,
 * und riss die Leitung, fing der nächste Versuch bei null an. Jetzt landen je
 * {@link NEST_WINDOW_CHUNKS} Stücke als EIN Blob hier, unter dem Fingerabdruck
 * des Inhalts — auch über Neustarts hinweg. Beim nächsten Angebot desselben
 * Inhalts sagt der Empfänger, welche Fenster er schon hat, und der Sender lässt
 * sie aus.
 *
 * Eine eigene Datenbank neben `aregoland-nest-bytes`: das hier ist
 * Zwischenstand, kein Bestand. Was sieben Tage nicht weiterkam, fliegt raus.
 */

const DB_NAME = "aregoland-nest-partials";
const STORE = "windows";
const DB_VERSION = 1;

/** Stücke je Fenster: 40 × 24 000 B = 960 000 B — so viel liegt höchstens im RAM. */
export const NEST_WINDOW_CHUNKS = 40;
/** Ein halber Empfang ohne Bewegung verfällt danach. */
const PARTIAL_EXPIRE_MS = 7 * 24 * 60 * 60 * 1000;

interface WindowRow {
  key: string;
  hash: string;
  win: number;
  blob: Blob;
  at: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: "key" });
        os.createIndex("hash", "hash", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Ein fertiges Fenster ablegen. */
export async function putNestWindow(hash: string, win: number, blob: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put({ key: `${hash}:${win}`, hash, win, blob, at: Date.now() } satisfies WindowRow);
  await done(tx);
}

/** Alle schon abgelegten Fenster eines Inhalts: Fenster-Nummer → Blob. */
export async function getNestWindows(hash: string): Promise<Map<number, Blob>> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).index("hash").getAll(hash);
    req.onsuccess = () => {
      const out = new Map<number, Blob>();
      for (const r of (req.result as WindowRow[]) ?? []) out.set(r.win, r.blob);
      resolve(out);
    };
    req.onerror = () => reject(req.error);
  });
}

/** Den Zwischenstand eines Inhalts wegwerfen (fertig oder verworfen). */
export async function dropNestWindows(hash: string): Promise<void> {
  const wins = await getNestWindows(hash);
  if (!wins.size) return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  for (const win of wins.keys()) tx.objectStore(STORE).delete(`${hash}:${win}`);
  await done(tx);
}

/** Was {@link PARTIAL_EXPIRE_MS} lang nicht weiterkam, wegräumen (beim Start). */
export async function sweepNestWindows(now = Date.now()): Promise<void> {
  const db = await openDb();
  const rows = await new Promise<WindowRow[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve((req.result as WindowRow[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  // Je Inhalt zählt das jüngste Fenster: solange irgendein Teil frisch ist, bleibt alles.
  const newest = new Map<string, number>();
  for (const r of rows) newest.set(r.hash, Math.max(newest.get(r.hash) ?? 0, r.at));
  const stale = rows.filter((r) => now - (newest.get(r.hash) ?? 0) > PARTIAL_EXPIRE_MS);
  if (!stale.length) return;
  const tx = db.transaction(STORE, "readwrite");
  for (const r of stale) tx.objectStore(STORE).delete(r.key);
  await done(tx);
}

/** Bitkarte der vorhandenen Fenster (Bit w = Byte w>>3, Maske 1<<(w&7)), base64. */
export function windowBitmap(wins: Iterable<number>, windows: number): string {
  const bits = new Uint8Array(Math.ceil(windows / 8));
  for (const w of wins) if (w >= 0 && w < windows) bits[w >> 3] |= 1 << (w & 7);
  let bin = "";
  for (const b of bits) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Gegenstück zu {@link windowBitmap}: welche Fenster hat die Gegenseite? */
export function windowsFromBitmap(b64: string, windows: number): Set<number> {
  const out = new Set<number>();
  let raw: string;
  try { raw = atob(b64); } catch { return out; }
  for (let w = 0; w < windows; w++) {
    if ((raw.charCodeAt(w >> 3) || 0) & (1 << (w & 7))) out.add(w);
  }
  return out;
}
