/**
 * Die geladene Sprache bleibt auf dem Gerät (Card 0.30).
 *
 * Die Sprach-Bündel liegen bewusst NICHT im Vorrats-Speicher des Service
 * Workers (sonst lüde jeder Nutzer wieder alle 27 vorab). Ein nachgeladenes
 * Stück ist ohne Netz aber nicht da — und „einmal geladen, dann für immer" ist
 * die Zusage. Darum legt der Lader die geladene Sprache hier ab: eigene
 * IndexedDB, ein Eintrag je Sprachcode.
 *
 * NICHT localStorage: ein Bündel ist ~300 KB, das sprengt dessen Grenze und
 * liefe zusätzlich in den nativen Spiegel (storage-mirror) — der spiegelt
 * Kontodaten, keine Texte, die im Bündel ohnehin mitkommen.
 *
 * In der eigenen App (Android/PC-Hülle) ist das eine Verdopplung — dort liegt
 * jedes Sprach-Bündel ohnehin in der ausgelieferten App. Die ~300 KB sind es
 * wert: EIN Weg für alle Umgebungen, statt einer Fallunterscheidung, die beim
 * nächsten Hüllen-Umbau still falsch wird. Siehe locale-loader.ts.
 *
 * Der Bau-Stand steht mit im Eintrag. Nach einem App-Update passen die Texte
 * von gestern nicht mehr zu den Schlüsseln von heute — dann ist der Eintrag
 * nur noch der Notnagel für „ohne Netz", und der Lader holt im Hintergrund
 * frisch nach.
 */

declare const __BUILD_COMMIT__: string;

/** Name der Ablage — auch account-deletion.ts kennt ihn (sie überspringt sie). */
export const LOCALE_DB_NAME = "aregoland-i18n";
const STORE = "kv";

export interface CachedLocale {
  /** Bau-Stand, aus dem die Texte stammen. */
  build: string;
  data: Record<string, unknown>;
}

/** Bau-Stand des laufenden Bündels (`unknown` außerhalb eines Vite-Baus). */
export function currentBuild(): string {
  return typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "unknown";
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("no indexedDB"));
      return;
    }
    const req = indexedDB.open(LOCALE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Abgelegte Sprache lesen — `null`, wenn nichts da ist (nie ein Fehler). */
export async function readCachedLocale(code: string): Promise<CachedLocale | null> {
  try {
    const db = await openDb();
    return await new Promise<CachedLocale | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(code);
      req.onsuccess = () => {
        const value = req.result as CachedLocale | undefined;
        resolve(value && typeof value === "object" && value.data ? value : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/** Sprache ablegen. Fehler sind egal — dann fehlt nur der Ohne-Netz-Vorrat. */
export async function writeCachedLocale(code: string, data: Record<string, unknown>): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ build: currentBuild(), data } satisfies CachedLocale, code);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // still hinnehmen
  }
}

/**
 * Alles außer `code` wegräumen. Damit sich über die Jahre keine 27 Sprachen
 * ansammeln — wer wechselt, braucht die vorherige nicht mehr.
 */
export async function keepOnlyCachedLocale(code: string): Promise<void> {
  try {
    const db = await openDb();
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const stale = keys.filter((key) => key !== code);
    if (stale.length === 0) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      for (const key of stale) tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // still hinnehmen
  }
}
