/**
 * Momente-Medien — Foto und Kurzvideo eines Kreis-Moments.
 *
 * Doku: `11 Circle Module.md` → 11.37 Momente-Medien im Gerätespeicher.
 *
 * IndexedDB statt localStorage, aus demselben Grund wie beim Chat
 * (`chat-media.ts`) und beim Tagebuch (`diary-media.ts`): Medien sprengen das
 * ~5-MiB-Kontingent des Schlüssel-Speichers, und zwar für die GANZE App, nicht
 * je Topf. Vorher steckten sie als Base64 IM Moment — gemessen (1445b, echtes
 * Chromium): ein Moment mit Foto kostet 266.699 Zeichen, nach 19 Stück nahm der
 * Speicher nichts mehr an; ein Moment mit Kurzvideo (Grenze 3 MB) kostet
 * ~4,2 Mio. Zeichen und füllte ihn allein. Ab da konnte die App gar nichts mehr
 * ablegen — kein Termin, kein Kontakt, keine Zustellung ans Kind. Der Moment
 * hält jetzt nur noch die Medien-Id (`mediaId`) und bleibt klein; die Bytes
 * liegen hier.
 *
 * WIRE-FORMAT BLEIBT UNBERÜHRT: Was zwischen Geräten läuft — die P2P-Chunks aus
 * `p2p-manager.ts` (`moment_start`/`moment_chunk`) und der Geräte-Spiegel —
 * trägt weiterhin `photo`/`video`. Getrennt wird erst an der Speicher-Grenze
 * (`externalizeMomentMedia`/`internalizeMomentMedia` in `moments.ts`).
 *
 * Card 11 (4000a): the bytes, the flags and the cold archive stay HERE, on the
 * web: they lie in IndexedDB, which keeps taking them while the key store is
 * full (1445b), and the core has no door there. The rules over these records
 * — which kind a restored medium is, which medium may go up, the cold copy's
 * stamp and restore — are the core's (`core/src/cards/circle/moment_keep.rs`).
 *
 * Eiserne Regel: Nichts davon geht je an einen SERVER — kein Upload, kein
 * Index, keine Liste. Die EIGENE CLOUD des Nutzers ist kein Server in diesem
 * Sinne: dorthin sichert er seine Momente-Medien, wenn er es will
 * ({@link momentMediaBinarySource}) — client-direkt und auf diesem Gerät
 * verschlüsselt, abwählbar über die Kachel-Zeile „Kreis" im Sicherungs-Umfang.
 * Das ist keine neue Fähigkeit, sondern der Erhalt der alten: solange die Bytes
 * im Moment steckten, reisten sie mit dem Schlüssel `aregoland_moments` in der
 * Kategorie `kreis` mit. Ohne die Quelle hier wäre der Umzug ein stiller
 * Verlust der Sicherung (**P5**).
 */

import type { BinarySource } from "@/app/lib/cloud-backup-engine";
import { whenCards } from "@/app/lib/core/app-core";
import { circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

const DB_NAME = "aregoland-moment-media";
const STORE = "media";
/**
 * Die Merker des Umzugs und des Aufräum-Laufs — und zwar HIER, nicht im
 * Schlüssel-Speicher.
 *
 * Das ist kein Schönheitsgriff: Beide laufen genau dann, wenn der
 * Schlüssel-Speicher voll ist (der Umzug ist ja seine Rettung), und ein Merker
 * dort wäre der Schreibvorgang, der als erster abgelehnt wird. Dann liefe der
 * volle Scan bei JEDEM App-Start wieder — ausgerechnet auf dem Gerät, das ohnehin
 * am Anschlag ist. Die IndexedDB nimmt in dieser Lage weiter an (in 1445b
 * gemessen), und die Liste der Waisen kann außerdem wachsen; sie gehört nicht in
 * den Speicher, um dessen letzte Bytes es geht.
 *
 * Nebenbei löst es zwei Sachen mit: Ein Merker `aregoland_moments…` würde vom
 * ehrlichen Schreibweg unter denselben Präfix gerechnet wie der Feed
 * (`localWriteFailure(MOMENTS_KEY, …)`, `startsWith`) — eine abgelehnte
 * Hintergrund-Marke ließe damit die Status-Karte der Momente aufleuchten, obwohl
 * kein Mensch gerade etwas ablegen wollte. Und der Riegel gegen blindes
 * `localStorage.setItem` (`eslint.config.js`) braucht für `moments.ts` keine
 * Ausnahme — die Datei ist der Ort, an dem ehrliches Schreiben zählt (1381).
 */
const META_STORE = "state";
/**
 * Der KALTE Momente-Bestand — was aus dem 200er-Deckel des Feeds fällt, zieht
 * hierher um, statt gelöscht zu werden (1493, `moment-archive.ts`).
 *
 * Dieselbe Datenbank wie die Medien, nicht eine eigene: so gibt es EINE
 * Verbindung, EINE Versions-Anhebung und EINEN „ein anderer Tab blockiert"-Weg.
 * Zwei Datenbanken hätten jede dieser Stellen verdoppelt, ohne etwas zu trennen
 * — beides ist der Momente-Speicher desselben Geräts.
 */
export const ARCHIVE_STORE = "archive";
/**
 * 1: Store mit `storedAt`-Index + Merker-Ablage.
 * 2: dazu die Archiv-Ablage mit `updatedAt`- und `mediaId`-Index (1493).
 */
const DB_VERSION = 2;

/**
 * Foto oder Kurzvideo. Getrennt gehalten, obwohl die Sicherung beides als
 * „Fotos & Videos" führt: die Anzeige braucht ein `<img>` bzw. ein `<video>`,
 * und das darf sie nicht aus dem DataURL-Kopf raten müssen, bevor die Bytes
 * geladen sind (die Kachel zeigt das Play-Zeichen, ohne das Video anzufassen).
 * 5195: `audio` — a voice message or an audio file, played without a picture.
 */
export type MomentMediaKind = "photo" | "video" | "audio";

/**
 * Why a moment's medium was not taken in on arrival (1490af, card 11.9):
 * `size` — larger than this device's „Große Dateien laden" value; `cellular` —
 * a video while the device is on mobile data; `small` (1490be) — the small
 * version lies here, the original waits at the sender until asked for.
 */
export type MomentMediaHoldCause = "size" | "cellular" | "small";

/**
 * A medium that is announced but not here: the moment stands, its bytes wait
 * for the person's yes. Local to this account (it travels to own devices with
 * the entry, never over the line to a contact).
 */
export interface MomentMediaWaiting {
  kind: MomentMediaKind;
  /** Size as announced by the sender's head, bounded by its chunk count. */
  bytes: number;
  cause: MomentMediaHoldCause;
  /** The device that delivered the head — it is asked for the bytes. */
  peer: string;
  /** The person said „laden": the next head for this moment is taken in. */
  asked?: true;
  /**
   * 1490be: „Original immer holen" asked for it by itself. Unlike `asked`, the
   * original then still passes this device's value and the mobile-data rule
   * (1490af) — the setting fetches, it does not overrule the hold.
   */
  autoAsk?: true;
}

/** Ein Medium eines Moments. `id` ist der Primärschlüssel. */
export interface MomentMedia {
  id: string;
  kind: MomentMediaKind;
  /** Vollständige DataURL (`data:<mime>;base64,…`) — der MIME steckt im Kopf. */
  dataUrl: string;
  /**
   * 1490be: the small version (JPEG; for a video its still frame), made at
   * posting from the original that lies in `dataUrl`. It goes to every member
   * first; the original only on request. Absent where the small version is
   * all there is (the entry says so: `mediaSmall`) or where none could be made.
   */
  preview?: string;
  /**
   * 1490bq: the cleanup rule took the original off this device — it lies in the
   * own cloud (proven before, `listOwnBinaryItemIdsInCloud`), `dataUrl` is
   * empty and the small version stays in its own record. `storedAt` stays what
   * it was, so the backup sees the item unchanged and never uploads again;
   * `read` gives `null` for it on top (see {@link momentMediaBinarySource}).
   */
  inCloud?: true;
  storedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

/**
 * Die Momente-Datenbank dieses Geräts. Exportiert, weil der kalte Bestand
 * (`moment-archive.ts`) in derselben Datenbank liegt und sich die Verbindung
 * teilt — das Schema steht dafür an EINER Stelle, hier.
 */
export function openMomentDb(): Promise<IDBDatabase> {
  return openDb();
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("moment_media_db_missing")); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Gleiches Muster wie `chat-media.ts`/`diary-media.ts`: ein anderer Tab mit
    // der alten Fassung darf die Versions-Anhebung nicht ewig blockieren —
    // sonst wartet der Sicherungs-Motor auf `list()`, hält sich dauerhaft für
    // „läuft noch" und sichert danach GAR NICHTS mehr.
    req.onblocked = () => reject(new Error("moment_media_db_blocked"));
    req.onupgradeneeded = () => {
      const db = req.result;
      const os = db.objectStoreNames.contains(STORE)
        ? req.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: "id" });
      // Über den Zeitstempel-Index lassen sich Id und „zuletzt gespeichert"
      // aufzählen, OHNE die DataURLs zu laden. Ein Sicherungs- oder Aufräum-Lauf
      // zöge sonst bei jedem Durchgang jedes Foto in den Speicher, nur um zu
      // fragen: „was liegt hier?"
      if (!os.indexNames.contains("storedAt")) {
        os.createIndex("storedAt", "storedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
      // Der kalte Bestand (1493). Zwei Indizes, beide für Schlüssel-Cursor —
      // damit ein Lauf aufzählen kann, OHNE die Einträge zu laden:
      //   • `updatedAt` — der Sicherungs-Motor fragt bei JEDEM Lauf „was liegt
      //     hier und wie alt ist es?". Ein Eintrag ohne diesen Stempel stünde in
      //     keinem Index und fehlte in `list()`; der Motor läse daraus
      //     „gelöscht" (darum stempelt `archiveMoments` beim Ablegen nach).
      //   • `mediaId` — der Aufräum-Lauf der Medien muss sehen, worauf ein
      //     archivierter Moment zeigt, sonst nähme er ihm nach 30 Tagen sein Bild.
      const archive = db.objectStoreNames.contains(ARCHIVE_STORE)
        ? req.transaction!.objectStore(ARCHIVE_STORE)
        : db.createObjectStore(ARCHIVE_STORE, { keyPath: "id" });
      if (!archive.indexNames.contains("updatedAt")) {
        archive.createIndex("updatedAt", "updatedAt", { unique: false });
      }
      if (!archive.indexNames.contains("mediaId")) {
        archive.createIndex("mediaId", "mediaId", { unique: false });
      }
    };
    req.onsuccess = () => {
      // Hebt ein anderer Tab später die Version an, geben wir unsere Verbindung
      // frei, statt ihn zu blockieren.
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      // 4483: closed by the browser (storage cleared, disk error) — opened anew next time.
      req.result.onclose = () => { if (dbPromise === opening) dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  const opening = dbPromise;
  // Ein gescheiterter Versuch darf nicht für immer hängen bleiben: sonst
  // scheitert auch jeder spätere Zugriff, obwohl der blockierende Tab längst zu
  // ist. Nächster Aufruf versucht es frisch.
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/** Neue Medien-Id. Der Aufrufer legt die Bytes selbst ab. */
export function newMomentMediaId(): string {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `mm-${Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Feuert, sobald die Bytes eines Mediums hier abgelegt sind (`detail.id`). Eine
 * offene Stelle, die gerade sagt, dass das Medium hier nicht liegt, liest dann
 * neu (0.1.69) — der Nachreiche-Lauf eines eigenen Geräts bringt Bytes zu einem
 * längst bekannten Moment, ohne dass sich der Eintrag rührt.
 */
export const MOMENT_MEDIA_STORED_EVENT = "aregoland-moment-media-stored";

/** Legt ein Medium ab (idempotent — gleiche Id überschreibt sich selbst). */
export async function putMomentMedia(media: MomentMedia): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(media);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(MOMENT_MEDIA_STORED_EVENT, { detail: { id: media.id } }));
  } catch { /* noop */ }
}

/** Holt ein Medium oder `null`. */
export async function getMomentMedia(id: string): Promise<MomentMedia | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as MomentMedia) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** Liegt dieses Medium hier? Fragt gezielt, ohne die Bytes zu laden. */
export async function hasMomentMedia(id: string): Promise<boolean> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getKey(id);
    req.onsuccess = () => resolve(req.result !== undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Ein Medium ohne seine Bytes — Id + „zuletzt gespeichert". */
export interface MomentMediaMeta {
  id: string;
  storedAt: string;
}

/**
 * Zählt alle Medien auf — NUR Id + Zeitstempel, ohne eine einzige DataURL zu
 * laden (Schlüssel-Cursor über den `storedAt`-Index). Das ist der Unterschied
 * zwischen „ein paar Kilobyte" und „die ganze Foto-Sammlung im Speicher".
 */
export async function listMomentMediaMeta(): Promise<MomentMediaMeta[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).index("storedAt").openKeyCursor();
    const out: MomentMediaMeta[] = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      out.push({ id: String(cur.primaryKey), storedAt: String(cur.key) });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/** Löscht Medien restlos (beim Entfernen eines Moments — nichts bleibt liegen). */
export async function deleteMomentMedia(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    for (const id of ids) os.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// ── Merker von Umzug und Aufräum-Lauf (siehe {@link META_STORE}) ────────────

/**
 * Einen Merker lesen. Wirft NICHT durch: wer ihn nicht lesen kann, soll seinen
 * Lauf lieber noch einmal machen als ihn fälschlich für erledigt halten.
 */
export async function readMomentMediaFlag<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(META_STORE, "readonly");
      const req = tx.objectStore(META_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Einen Merker setzen. Bewusst BLIND: ein Merker ist kein Inhalt. Geht er
 * verloren, läuft der zugehörige Lauf noch einmal — er überspringt dabei alles
 * Erledigte. „Erledigt" zu vermerken, obwohl es das nicht ist, wäre der
 * schädliche Ausgang; ihn zu verlieren der harmlose.
 */
export async function writeMomentMediaFlag(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    /* kein IndexedDB — dann läuft der Lauf beim nächsten Start noch einmal */
  }
}

// ── Sicherung in die eigene Cloud ────────────────────────────────────────────

/**
 * Die Binär-Quelle der Momente für den Sicherungs-Motor
 * (`registerBackupBinarySource('kreis', …)`, angehängt in
 * `cloud-backup-sources.ts`).
 *
 * Die Momente selbst (Text, Autor, Herzen, Kommentare) reisen als kleiner
 * localStorage-Wert in der Kategorie `kreis` mit (`aregoland_moments`) — die
 * Medien liegen hier und brauchen den Binär-Weg.
 *
 * BYTE-FORMAT: die DataURL, wie sie hier liegt (`data:image/jpeg;base64,…`).
 * Der Motor sichert nur Bytes und kennt keinen MIME-Typ — der steckt aber im
 * DataURL-Kopf, und daraus leitet sich beim Zurückholen auch `kind` wieder ab.
 * Gleiches Muster wie beim Tagebuch.
 *
 * `kind: 'photo'` für BEIDES: der Sicherungs-Umfang kennt genau einen Schalter
 * „Fotos & Videos" (`BinaryMediaKind`, `cloud-backup-engine.ts`) — ein Video
 * als `file` zu führen hinge es an keinem Schalter des Nutzers. Ein Audio
 * (5195) geht denselben Weg — sonst sicherte kein Schalter es.
 *
 * `updatedAt` ist `storedAt`: ein Medium wird angelegt und gelöscht, nie
 * verändert — der Zeitstempel bleibt konstant und der Motor lädt es genau
 * einmal hoch.
 */
export function momentMediaBinarySource(): BinarySource {
  return {
    // Wirft bei Datenbank-Fehlern durch (Vertrag des Motors): nie still eine
    // leere Liste liefern — der Motor läse daraus „alles gelöscht" und räumte
    // die Sicherung weg.
    list: async () => (await listMomentMediaMeta()).map((m) => ({ id: m.id, updatedAt: m.storedAt, kind: "photo" as const })),
    read: async (id) => {
      const media = await getMomentMedia(id);
      // `null` statt eines leeren Blobs — sonst überschriebe die leere Hülle
      // beim Zurückholen womöglich das echte Original (Muster wie Chat/Tagebuch).
      // 1490bq: an original the cleanup rule moved to the own cloud is never
      // read for upload — not its empty shell, and never its small version in
      // its place: the cloud copy is the only original left.
      // Card 11 (4000a): the rule is the core's (`moment_keep.rs`); the bytes stay here.
      await whenCards();
      const meta = media ? { inCloud: !!media.inCloud, hasData: !!media.dataUrl } : undefined;
      return circleRead<boolean>("momentKeep", { q: "mediaUpload", media: jsonOrNull(meta) }) ? new Blob([media!.dataUrl]) : null;
    },
    has: (id) => hasMomentMedia(id),
    write: async (item, blob) => {
      const dataUrl = await blob.text();
      // Card 11 (4000a): which kind a restored medium is — by its data URL's head.
      await whenCards();
      const kind = circleRead<MomentMediaKind>("momentKeep", { q: "mediaKind", head: dataUrl.slice(0, 10) });
      await putMomentMedia({ id: item.id, kind, dataUrl, storedAt: item.updatedAt });
    },
  };
}
