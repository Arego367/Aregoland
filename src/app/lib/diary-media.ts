/**
 * Tagebuch-Medien — Fotos und Sprachnotizen der Einträge.
 *
 * IndexedDB (nicht localStorage): Medien sprengen das ~5-MB-localStorage-Limit
 * (derselbe Grund wie beim Nest-Byte-Speicher und den Kachel-Bildern). Der
 * Eintrag selbst (`diary.ts`) hält nur die Medien-Ids und bleibt damit klein.
 *
 * Eiserne Regel: Nichts davon geht je an einen SERVER — kein Upload, kein
 * Index, keine Liste. Ein Tagebuch ist das Privateste, was die App hat.
 *
 * Die EIGENE CLOUD des Nutzers ist kein Server in diesem Sinne: dorthin sichert
 * der Nutzer seine Medien, wenn er es will (`diaryBinarySource`, unten) —
 * client-direkt und auf diesem Gerät verschlüsselt, abwählbar über die
 * Kachel-Zeile „Tagebuch" im Sicherungs-Umfang. Ohne das wären Fotos und
 * Sprachnotizen bei Geräteverlust unwiederbringlich weg.
 */

import type { BinarySource } from "@/app/lib/cloud-backup-engine";

const DB_NAME = "aregoland-diary-media";
const STORE = "media";
/** 2: Index auf `storedAt` — erlaubt das Auflisten ohne Laden der Medien-Bytes. */
const DB_VERSION = 2;

export type DiaryMediaKind = "photo" | "voice";

/** Ein Medium eines Eintrags. `id` ist der Primärschlüssel. */
export interface DiaryMedia {
  id: string;
  kind: DiaryMediaKind;
  /** DataURL — Foto: JPEG (verkleinert), Sprachnotiz: webm/opus bzw. mp4. */
  dataUrl: string;
  storedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Ein anderer Tab hält noch die ALTE Fassung dieser Datenbank offen und
    // blockiert damit die Versions-Anhebung. Ohne diese beiden Handler bliebe
    // das Versprechen für immer offen — und weil der Sicherungs-Motor auf
    // `list()` wartet, liefe sein Lauf nie zu Ende: der Zeitgeber hielte sich
    // dauerhaft für „läuft noch" und würde danach GAR NICHTS mehr sichern, auch
    // Profil und Kontakte nicht. Lieber der alte Tab schließt seine Verbindung
    // (`onversionchange`), und falls das nicht reicht, scheitern wir hier
    // ehrlich statt ewig zu warten (`onblocked`). Gleiches Muster wie in
    // `cloud-crypto.ts`.
    req.onblocked = () => reject(new Error("diary_media_db_blocked"));
    req.onupgradeneeded = () => {
      const db = req.result;
      const os = db.objectStoreNames.contains(STORE)
        ? req.transaction!.objectStore(STORE)
        : (() => {
            const created = db.createObjectStore(STORE, { keyPath: "id" });
            created.createIndex("kind", "kind", { unique: false });
            return created;
          })();
      // v2: Der Index trägt nur den Zeitstempel — über ihn lassen sich Id und
      // „zuletzt gespeichert" aufzählen, OHNE die DataURLs zu laden. Ein
      // Sicherungs-Lauf würde sonst bei jedem Durchgang jedes Foto in den
      // Speicher ziehen, nur um zu fragen: „was liegt hier?"
      if (!os.indexNames.contains("storedAt")) {
        os.createIndex("storedAt", "storedAt", { unique: false });
      }
    };
    req.onsuccess = () => {
      // Hebt ein anderer Tab später die Version an, geben wir unsere Verbindung
      // frei, statt ihn zu blockieren.
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  // Ein gescheiterter Versuch darf nicht für immer hängen bleiben: sonst
  // scheitert auch jeder spätere Zugriff, obwohl der blockierende Tab längst zu
  // ist. Nächster Aufruf versucht es frisch.
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/** Legt ein Medium ab (idempotent — gleiche Id überschreibt sich selbst). */
export async function putDiaryMedia(media: DiaryMedia): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(media);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Holt ein Medium oder `null`. */
export async function getDiaryMedia(id: string): Promise<DiaryMedia | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as DiaryMedia) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** Liegt dieses Medium hier? Fragt gezielt, ohne die Bytes zu laden. */
export async function hasDiaryMedia(id: string): Promise<boolean> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getKey(id);
    req.onsuccess = () => resolve(req.result !== undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Ein Medium ohne seine Bytes — Id + „zuletzt gespeichert". */
export interface DiaryMediaMeta {
  id: string;
  storedAt: string;
}

/**
 * Zählt alle Medien auf — NUR Id + Zeitstempel, ohne eine einzige DataURL zu
 * laden (Schlüssel-Cursor über den `storedAt`-Index). Das ist der Unterschied
 * zwischen „ein paar Kilobyte" und „die ganze Foto-Sammlung im Speicher".
 */
export async function listDiaryMediaMeta(): Promise<DiaryMediaMeta[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).index("storedAt").openKeyCursor();
    const out: DiaryMediaMeta[] = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      out.push({ id: String(cur.primaryKey), storedAt: String(cur.key) });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/** Löscht Medien restlos (beim Löschen eines Eintrags — nichts bleibt liegen). */
export async function deleteDiaryMedia(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    for (const id of ids) os.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ── Sicherung in die eigene Cloud ────────────────────────────────────────────

/**
 * Die Binär-Quelle des Tagebuchs für den Sicherungs-Motor
 * (`registerBackupBinarySource('diary', …)`, angehängt in `App.tsx`).
 *
 * Ohne sie stünden Fotos und Sprachnotizen NUR auf diesem einen Gerät: Handy
 * weg = weg. Die Einträge selbst (Text, Stimmung) reisen als kleiner
 * localStorage-Wert in der Kategorie `diary` mit — die Medien liegen hier in
 * der IndexedDB und brauchen den Binär-Weg.
 *
 * BYTE-FORMAT: die DataURL, wie sie hier liegt (`data:image/jpeg;base64,…`).
 * Der Motor sichert nur Bytes und kennt keinen MIME-Typ — der steckt aber im
 * DataURL-Kopf, und daraus leitet sich auch `kind` (Foto/Sprachnotiz) wieder
 * ab. So kommt ein Medium vollständig zurück, ohne dass der Motor etwas über
 * Tagebücher wissen muss. Preis ist der Base64-Aufschlag von rund einem Drittel
 * — den zahlt schon der lokale Speicher, weil das Tagebuch DataURLs ablegt.
 *
 * `updatedAt` ist `storedAt`: ein Medium wird angelegt und gelöscht, nie
 * verändert — der Zeitstempel bleibt darum konstant und der Motor lädt es
 * genau einmal hoch.
 */
export function diaryBinarySource(): BinarySource {
  return {
    // Wirft bei Datenbank-Fehlern durch (Vertrag des Motors): nie still eine
    // leere Liste liefern — der Motor läse daraus „alles gelöscht" und räumte
    // die Sicherung weg.
    list: async () => (await listDiaryMediaMeta()).map((m) => ({ id: m.id, updatedAt: m.storedAt })),
    read: async (id) => {
      const media = await getDiaryMedia(id);
      return media ? new Blob([media.dataUrl]) : null;
    },
    has: (id) => hasDiaryMedia(id),
    write: async (item, blob) => {
      const dataUrl = await blob.text();
      const kind: DiaryMediaKind = dataUrl.startsWith("data:audio") ? "voice" : "photo";
      await putDiaryMedia({ id: item.id, kind, dataUrl, storedAt: item.updatedAt });
    },
  };
}
