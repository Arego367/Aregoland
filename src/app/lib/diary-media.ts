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
import { makePreviewFromDataUrl, dataUrlToBlob, shouldMakePreview } from "@/app/lib/media-preview";
import { mayReplaceOriginalWithPreview } from "@/app/lib/media-reduce-consent";

const DB_NAME = "aregoland-diary-media";
const STORE = "media";
/** 2: Index auf `storedAt` — erlaubt das Auflisten ohne Laden der Medien-Bytes. */
const DB_VERSION = 2;

export type DiaryMediaKind = "photo" | "voice";

/** Ein Medium eines Eintrags. `id` ist der Primärschlüssel. */
export interface DiaryMedia {
  id: string;
  kind: DiaryMediaKind;
  /**
   * DataURL — Foto: JPEG (verkleinert), Sprachnotiz: webm/opus bzw. mp4.
   * LEER (`""`) auf einem „nur Vorschau"-Gerät (Aufgabe 851, Stufe 2): das
   * Volloriginal wurde aufs `preview`-Spiegelbild reduziert und liegt in der
   * eigenen Cloud; „Original laden" holt es zurück.
   */
  dataUrl: string;
  /**
   * Kleines Spiegelbild (verkleinerte JPEG-DataURL) — nur bei großen Fotos und nur
   * auf einem reduzierten Gerät gesetzt. ZUSÄTZLICH zum Original, ersetzt es nie.
   */
  preview?: string;
  storedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    // The browser grants no storage at all — „denied", not „failed" (0.1.69, `storage-read.ts`).
    if (typeof indexedDB === "undefined") { reject(new Error("diary_media_db_missing")); return; }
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
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new Error("diary_media_db_blocked")); };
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
      // The open request outlives `onblocked` and still succeeds once the other
      // tab lets go. This promise has already failed by then and nobody would
      // ever use or close that connection — close it right away.
      if (blocked) { req.result.close(); return; }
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

/**
 * Did a write fail because the device storage is full? Browsers disagree on
 * the name (`QuotaExceededError`, Firefox `NS_ERROR_DOM_QUOTA_REACHED`, old
 * Safari `QUOTA_EXCEEDED_ERR`), so the check is broad — the same rule as
 * `local-store.ts`. The composer then says „storage full" instead of a vague
 * „did not work", because only that tells the person what helps.
 */
export function isDiaryStorageFull(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 22 || code === 1014) return true;
  return typeof name === "string" && /quota/i.test(name);
}

/** Legt ein Medium ab (idempotent — gleiche Id überschreibt sich selbst). */
export async function putDiaryMedia(media: DiaryMedia): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(media);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    // A full quota often surfaces only at commit: then the transaction aborts
    // with no `error` event at all, and without this the promise would never
    // settle (photo picker stuck busy, backup run stuck „läuft noch").
    tx.onabort = () => reject(tx.error ?? new Error("diary_media_tx_aborted"));
  });
}

/** Holt ein Medium oder `null`. */
export async function getDiaryMedia(id: string): Promise<DiaryMedia | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("diary_media_tx_aborted"));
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
    tx.onabort = () => reject(tx.error ?? new Error("diary_media_tx_aborted"));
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
    tx.onabort = () => reject(tx.error ?? new Error("diary_media_tx_aborted"));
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

/**
 * Die Ids der FOTOS (nicht Sprachnotizen) — Schlüssel-Cursor über den `kind`-Index,
 * OHNE eine einzige DataURL zu laden. Für die Limit-Kopplung (851s): nur Fotos sind
 * reduzierbar; ohne diesen Filter zöge der Druck-Lauf jede kalte Sprachnotiz voll in
 * den Speicher, nur um sie danach zu verwerfen.
 */
export async function listDiaryPhotoIds(): Promise<Set<string>> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    tx.onabort = () => reject(tx.error ?? new Error("diary_media_tx_aborted"));
    const req = tx.objectStore(STORE).index("kind").openKeyCursor(IDBKeyRange.only("photo"));
    const out = new Set<string>();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      out.add(String(cur.primaryKey));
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
    tx.onabort = () => reject(tx.error ?? new Error("diary_media_tx_aborted"));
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
      // `dataUrl === ""` = aufs Spiegelbild reduziert (Stufe 2): kein Original mehr
      // hier. `null` statt eines leeren Blobs — sonst überschriebe die leere Hülle
      // beim Zurückholen womöglich das echte Original (gleiches Muster wie Chat).
      return media && media.dataUrl ? new Blob([media.dataUrl]) : null;
    },
    has: (id) => hasDiaryMedia(id),
    write: async (item, blob) => {
      const dataUrl = await blob.text();
      const kind: DiaryMediaKind = dataUrl.startsWith("data:audio") ? "voice" : "photo";
      await putDiaryMedia({ id: item.id, kind, dataUrl, storedAt: item.updatedAt });
    },
  };
}

// ── Behalten je Gerät: Spiegelbild statt Vollbild ───────────────────────────

/**
 * Wie ein Tagebuch-Medium DIESEM Gerät vorliegt: `full` = Volloriginal da,
 * `preview` = nur das Spiegelbild (reduziert), beide `null` = gar nichts hier.
 * Für die Anzeige-Nahtstelle im `DiaryScreen`.
 */
export async function getDiaryMediaView(id: string): Promise<{ full: string | null; preview: string | null } | null> {
  const media = await getDiaryMedia(id);
  if (!media) return null;
  return { full: media.dataUrl || null, preview: media.preview ?? null };
}

/**
 * Reduziert ein großes Tagebuch-Foto lokal auf sein Spiegelbild (`dataUrl = ""`).
 * Der Aufrufer MUSS vorher sichergestellt haben, dass das Volloriginal in der
 * eigenen Cloud liegt (eiserne Regel, 851ag). Rückgabe: die freigemachten Bytes
 * (Original minus Spiegelbild) für die Limit-Kopplung (851s). `0`, wenn nichts zu
 * tun ist (schon reduziert, zu klein/kein Foto, oder Spiegelbild nicht erzeugbar →
 * dann bleibt das Vollbild liegen, nie ein toter Zustand ohne Anzeigbares).
 */
export async function reduceDiaryMediaToPreview(id: string): Promise<number> {
  // 940: Ohne ausdrückliche Erlaubnis dieses Geräts wird NICHTS ersetzt (Riegel
  // am Ersetzer selbst, nicht nur beim Aufrufer).
  if (!mayReplaceOriginalWithPreview()) return 0;
  const media = await getDiaryMedia(id);
  if (!media || !media.dataUrl) return 0;
  const info = dataUrlToBlob(media.dataUrl);
  if (!info || !shouldMakePreview(info.mime, info.sizeBytes)) return 0;
  const preview = media.preview ?? (await makePreviewFromDataUrl(media.dataUrl));
  if (!preview) return 0;
  const freedBytes = new Blob([media.dataUrl]).size - new Blob([preview]).size;
  await putDiaryMedia({ ...media, dataUrl: "", preview });
  return Math.max(0, freedBytes);
}

/**
 * Gibt es auf diesem Gerät eine eigene Wolke, in der gesucht werden kann? Nur dann
 * steht an einem fehlenden Tagebuch-Medium „In deiner Wolke suchen" (0.1.69).
 * Dynamisch wie {@link fetchDiaryMediaOriginal}; im Zweifel nein.
 */
export async function isDiaryCloudSearchable(): Promise<boolean> {
  try {
    const { isOwnCloudReady } = await import("@/app/lib/cloud-backup-engine");
    return isOwnCloudReady();
  } catch {
    return false;
  }
}

/**
 * Holt das Volloriginal eines reduzierten Tagebuch-Mediums aus der eigenen Cloud
 * („Original laden", 851ag). Gibt die DataURL nur zum Anzeigen zurück (kein
 * erneutes Ablegen). `null` bei Cloud nicht erreichbar / nichts dort — dann bleibt
 * es beim Spiegelbild. Kein Aregoland-Server im Pfad.
 */
export async function fetchDiaryMediaOriginal(id: string): Promise<string | null> {
  // Dynamischer Import wie beim Chat: der Sicherungs-Motor zieht eine schwere,
  // browser-gebundene Kette — erst zur Laufzeit laden, nicht beim Modul-Laden.
  const { fetchBinaryItemFromCloud } = await import("@/app/lib/cloud-backup-engine");
  const blob = await fetchBinaryItemFromCloud("diary", id);
  if (!blob) return null;
  const dataUrl = await blob.text();
  return dataUrl.startsWith("data:") ? dataUrl : null;
}
