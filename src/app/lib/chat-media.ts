/**
 * Chat-Medien — Bilder, Videos, Sprachnachrichten und Anhänge der Chats.
 *
 * IndexedDB statt localStorage, aus demselben Grund wie beim Tagebuch
 * (`diary-media.ts`): Medien sprengen das ~5-MB-Limit. Vorher steckten sie als
 * Base64 IN der Nachricht — ein einziges Foto konnte damit den gesamten
 * Verlauf-Speicher eines Raums füllen, und `saveHistory` scheiterte still am
 * Quota. Die Nachricht hält jetzt nur noch die Medien-Id (`mediaId`) und bleibt
 * klein; die Bytes liegen hier.
 *
 * WIRE-FORMAT BLEIBT UNBERÜHRT: Was zwischen Geräten läuft — die P2P-Datei-
 * Chunks und der signierte/verschlüsselte Haus-Chat-Payload — trägt weiterhin
 * `fileData`. Getrennt wird erst an der Speicher-Grenze (`saveHistory`,
 * `saveSpaceChatMessage`). Sonst wäre der `contentHash` der Haus-Chat-Signatur
 * eine andere Zahl und Geräte mit unterschiedlichem Stand könnten sich
 * gegenseitig nicht mehr verifizieren.
 *
 * Eiserne Regel: Nichts davon geht je an einen SERVER — kein Upload, kein
 * Index, keine Liste. Die EIGENE CLOUD des Nutzers ist kein Server in diesem
 * Sinne: dorthin sichert er seine Chat-Medien, wenn er es will
 * (`chatMediaBinarySource`, unten) — client-direkt und auf diesem Gerät
 * verschlüsselt, abwählbar über die Kachel-Zeile „Menschen" im Sicherungs-Umfang.
 */

import type { BinarySource, BinaryMediaKind } from "@/app/lib/cloud-backup-engine";

const DB_NAME = "aregoland-chat-media";
const STORE = "media";
/** 1: Store mit `storedAt`-Index — Auflisten ohne Laden der Medien-Bytes. */
const DB_VERSION = 1;

/**
 * `photo` deckt Bilder UND Videos ab — der Nutzer sieht dafür einen Schalter
 * („Fotos & Videos"), also ist es hier auch eine Einheit. `voice` ist die
 * aufgenommene Sprachnachricht, `file` jeder sonstige Anhang (PDF, ZIP …).
 * Ein angehängtes MP3 ist `file`, keine `voice`: der Unterschied kommt vom
 * Nachrichten-Typ, nicht vom MIME — darum wird `kind` beim Ablegen gesetzt und
 * nicht geraten.
 */
export type ChatMediaKind = BinaryMediaKind;

/**
 * Woher das Medium stammt — und damit, zu WELCHER Kachel es gehört: ein Bild aus
 * einem 1:1-Chat hängt an „Menschen", eines aus einem Haus-Chat an „Haus". Ohne
 * diese Trennung würde ein Nutzer, der „Haus" abwählt, seine Haus-Bilder
 * trotzdem sichern — „Sichern Haus heißt alles was da drin ist" wäre gelogen.
 * Beide liegen im selben Speicher; getrennt wird über den Index.
 */
export type ChatMediaOrigin = "direct" | "space";

/** Ein Medium einer Chat-Nachricht. `id` ist der Primärschlüssel. */
export interface ChatMedia {
  id: string;
  kind: ChatMediaKind;
  origin: ChatMediaOrigin;
  /** Vollständige DataURL (`data:<mime>;base64,…`) — der MIME steckt im Kopf. */
  dataUrl: string;
  storedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Gleiches Muster wie `diary-media.ts`: ein anderer Tab mit der alten
    // Fassung darf die Versions-Anhebung nicht ewig blockieren — sonst wartet
    // der Sicherungs-Motor auf `list()`, hält sich dauerhaft für „läuft noch"
    // und sichert danach GAR NICHTS mehr, auch Profil und Kontakte nicht.
    req.onblocked = () => reject(new Error("chat_media_db_blocked"));
    req.onupgradeneeded = () => {
      const db = req.result;
      const os = db.objectStoreNames.contains(STORE)
        ? req.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: "id" });
      // Zusammengesetzt aus Herkunft + Art + Zeitstempel: ein Schlüssel-Cursor
      // über einen Herkunfts-Bereich liefert Id (`primaryKey`), Art und
      // „zuletzt gespeichert" (`key`) in EINEM Lauf — ohne eine einzige DataURL
      // anzufassen. Genau das braucht der Sicherungs-Motor je Kachel, und nur das.
      if (!os.indexNames.contains("originKindStoredAt")) {
        os.createIndex("originKindStoredAt", ["origin", "kind", "storedAt"], { unique: false });
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); dbPromise = null; };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
  // Ein gescheiterter Versuch darf nicht für immer hängen bleiben.
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

/** Neue Medien-Id. Der Aufrufer legt die Bytes selbst ab. */
export function newChatMediaId(): string {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `cm-${Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Leitet `kind` aus dem Nachrichten-Typ ab. `image` deckt beim Chat auch Videos
 * ab (beide reisen als `type: 'image'`/`'file'` mit einem `video/*`-MIME) —
 * darum entscheidet zusätzlich der MIME, ob ein `file` in Wahrheit ein Video
 * und damit ein „Foto & Video" ist.
 */
export function chatMediaKindOf(type: string | undefined, mime: string | undefined): ChatMediaKind {
  if (type === "audio") return "voice";
  if (type === "image") return "photo";
  if (mime?.startsWith("image/") || mime?.startsWith("video/")) return "photo";
  return "file";
}

/** Legt ein Medium ab (idempotent — gleiche Id überschreibt sich selbst). */
export async function putChatMedia(media: ChatMedia): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(media);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Holt ein Medium oder `null`. */
export async function getChatMedia(id: string): Promise<ChatMedia | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as ChatMedia) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** Nur die DataURL — der häufigste Fall beim Anzeigen. */
export async function getChatMediaUrl(id: string): Promise<string | null> {
  return (await getChatMedia(id))?.dataUrl ?? null;
}

/** Liegt dieses Medium hier? Fragt gezielt, ohne die Bytes zu laden. */
export async function hasChatMedia(id: string): Promise<boolean> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getKey(id);
    req.onsuccess = () => resolve(req.result !== undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Ein Medium ohne seine Bytes. */
export interface ChatMediaMeta {
  id: string;
  kind: ChatMediaKind;
  storedAt: string;
}

/**
 * Zählt die Medien EINER Herkunft auf — ohne eine einzige DataURL zu laden.
 * Anders als beim Tagebuch braucht der Sicherungs-Motor hier auch `kind`: er
 * filtert danach, wenn der Nutzer „Fotos & Videos" oder „Sprachnachrichten"
 * abgewählt hat. Der zusammengesetzte Index liefert Herkunft, Art und
 * Zeitstempel als Schlüssel, die Id als Primärschlüssel — ein Cursor-Lauf über
 * einen Bereich, keine Bytes.
 */
export async function listChatMediaMeta(origin: ChatMediaOrigin): Promise<ChatMediaMeta[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    // Nur der Bereich dieser Herkunft: von [origin] bis [origin, …] — die
    // offenen Enden decken jede Art und jeden Zeitstempel darunter ab.
    const range = IDBKeyRange.bound([origin], [origin, []], false, false);
    const req = tx.objectStore(STORE).index("originKindStoredAt").openKeyCursor(range);
    const out: ChatMediaMeta[] = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      const [, kind, storedAt] = cur.key as [ChatMediaOrigin, ChatMediaKind, string];
      out.push({ id: String(cur.primaryKey), kind, storedAt });
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

// ── Die Speicher-Grenze: hier wird getrennt ─────────────────────────────────

/**
 * Eine Nachricht, so wie sie über die Leitung kommt (mit Bytes) bzw. lokal
 * liegt (mit Id). Absichtlich strukturell getippt: 1:1-Chats
 * (`StoredMessage`) und Haus-Chats (`SpaceChatMessage`) sind verschiedene
 * Typen, aber an dieser Grenze verhalten sie sich gleich.
 */
interface MediaCarrier {
  type?: string;
  fileData?: string;
  fileMime?: string;
  mediaId?: string;
}

/**
 * Nimmt die Bytes aus der Nachricht und legt sie in den Medien-Speicher — zurück
 * kommt dieselbe Nachricht, die statt `fileData` nur noch `mediaId` trägt.
 *
 * DAS IST DIE EINZIGE STELLE, an der die Trennung passiert. Alles davor (P2P-
 * Chunks, Haus-Chat-Payload, Signatur) arbeitet unverändert mit `fileData`,
 * alles danach (localStorage, Anzeige) mit `mediaId`. Jede Stelle, die eine
 * Nachricht mit Bytes speichern will, ruft das hier zuerst auf.
 *
 * Schlägt das Ablegen fehl (Datenbank zu, Platte voll), bleibt `fileData`
 * stehen und die Nachricht wird wie früher inline gespeichert: lieber ein Bild
 * im engen localStorage als eine Nachricht, die auf ein Medium zeigt, das es
 * nicht gibt.
 */
export async function externalizeMedia<T extends MediaCarrier>(
  msg: T,
  origin: ChatMediaOrigin,
): Promise<T> {
  if (!msg.fileData || msg.mediaId) return msg;
  const id = newChatMediaId();
  const dataUrl = msg.fileData.startsWith("data:")
    ? msg.fileData
    : `data:${msg.fileMime ?? "application/octet-stream"};base64,${msg.fileData}`;
  try {
    await putChatMedia({
      id,
      kind: chatMediaKindOf(msg.type, msg.fileMime),
      origin,
      dataUrl,
      storedAt: new Date().toISOString(),
    });
  } catch {
    return msg; // Bytes bleiben in der Nachricht — wie vor der Trennung
  }
  const out = { ...msg, mediaId: id };
  delete out.fileData;
  return out;
}

/**
 * Gegenstück zu `externalizeMedia` für eine Nachricht, die MIT Bytes UND einer
 * schon vergebenen `mediaId` ankommt: der Chat-Spiegel zwischen den EIGENEN
 * Geräten. Die Bytes werden unter GENAU DIESER Id abgelegt, damit die Nachricht
 * auf beiden Geräten auf dasselbe Medium zeigt.
 *
 * `externalizeMedia` kann das nicht und darf es auch nicht: es vergibt eine neue
 * Id und lässt eine Nachricht mit `mediaId` unangetastet — die mitgereisten
 * Bytes fielen weg und die Blase zeigte auf dem Schwestergerät ins Leere. Genau
 * das ist der Unterschied zwischen den beiden Wegen: was vom KONTAKT kommt,
 * bekommt hier eine frische Id (`externalizeMedia`), was vom EIGENEN Gerät
 * gespiegelt wird, behält seine (hier).
 *
 * Scheitert das Ablegen, bleibt `fileData` inline stehen — wie bei
 * `externalizeMedia`: lieber ein Bild im engen localStorage als ein Verweis ins
 * Leere.
 */
export async function internalizeMedia<T extends MediaCarrier>(
  msg: T,
  origin: ChatMediaOrigin,
): Promise<T> {
  if (!msg.fileData) return msg;
  if (!msg.mediaId) return externalizeMedia(msg, origin);
  try {
    await putChatMedia({
      id: msg.mediaId,
      kind: chatMediaKindOf(msg.type, msg.fileMime),
      origin,
      dataUrl: msg.fileData.startsWith("data:")
        ? msg.fileData
        : `data:${msg.fileMime ?? "application/octet-stream"};base64,${msg.fileData}`,
      storedAt: new Date().toISOString(),
    });
  } catch {
    return msg; // Bytes bleiben in der Nachricht — wie vor der Trennung
  }
  const out = { ...msg };
  delete out.fileData;
  return out;
}

/**
 * Die Bytes einer Nachricht zum Anzeigen bzw. Weiterschicken — egal ob sie
 * schon getrennt ist (`mediaId`) oder noch aus der Zeit davor stammt
 * (`fileData` inline). Gibt immer eine vollständige DataURL zurück oder `null`,
 * wenn das Medium (noch) nicht hier liegt.
 */
export async function resolveMediaUrl(msg: MediaCarrier): Promise<string | null> {
  if (msg.mediaId) return getChatMediaUrl(msg.mediaId);
  if (!msg.fileData) return null;
  return msg.fileData.startsWith("data:")
    ? msg.fileData
    : `data:${msg.fileMime ?? "application/octet-stream"};base64,${msg.fileData}`;
}

/** Trägt die Nachricht überhaupt ein Medium? (ohne es zu laden) */
export function hasMedia(msg: MediaCarrier): boolean {
  return !!(msg.mediaId ?? msg.fileData);
}

// ── Umzug der Bestands-Nachrichten ──────────────────────────────────────────

const MIGRATION_KEY = "aregoland_chat_media_migrated";

/**
 * Holt die Bytes aus den Nachrichten, die vor der Trennung entstanden sind:
 * jede `fileData` wandert in den Medien-Speicher, die Nachricht behält die
 * `mediaId`. Läuft einmal pro Gerät, danach steht die Marke.
 *
 * REIHENFOLGE IST HIER DIE GANZE SICHERHEIT: erst werden ALLE Bytes eines Raums
 * abgelegt, dann wird der Verlauf EINMAL neu geschrieben. Schreibt der Lauf den
 * Verlauf schon nach jedem einzelnen Medium um und stirbt dann (Tab zu, Absturz),
 * bleibt der Rest unangetastet und der nächste Lauf macht dort weiter — nie
 * zeigt eine Nachricht auf Bytes, die nicht abgelegt sind.
 *
 * Scheitert das Ablegen eines Mediums, bleibt SEINE Nachricht unverändert
 * (Bytes inline) statt auf ein Medium zu zeigen, das es nicht gibt. Sie wird
 * beim nächsten Lauf erneut versucht — die Marke fällt dann nicht.
 */
export async function migrateInlineChatMedia(): Promise<void> {
  if (localStorage.getItem(MIGRATION_KEY)) return;
  let complete = true;

  // 1:1-/Gruppen-Verläufe: ein localStorage-Schlüssel je Raum.
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith("aregoland_msg_")) continue;
    try {
      const msgs = JSON.parse(localStorage.getItem(key) ?? "[]") as MediaCarrier[];
      if (!Array.isArray(msgs) || !msgs.some((m) => m?.fileData)) continue;
      const next: MediaCarrier[] = [];
      for (const m of msgs) {
        const moved = await externalizeMedia(m, "direct");
        if (moved.fileData) complete = false; // Ablegen scheiterte — nächster Lauf
        next.push(moved);
      }
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      complete = false; // kaputter Verlauf — nicht als erledigt abhaken
    }
  }

  // Haus-Chats: alle Kanäle liegen unter EINEM Schlüssel.
  try {
    const raw = localStorage.getItem("aregoland_space_chats");
    if (raw) {
      const all = JSON.parse(raw) as Record<string, MediaCarrier[]>;
      let touched = false;
      for (const [channelId, msgs] of Object.entries(all)) {
        if (!Array.isArray(msgs) || !msgs.some((m) => m?.fileData)) continue;
        const next: MediaCarrier[] = [];
        for (const m of msgs) {
          const moved = await externalizeMedia(m, "space");
          if (moved.fileData) complete = false;
          next.push(moved);
        }
        all[channelId] = next;
        touched = true;
      }
      if (touched) localStorage.setItem("aregoland_space_chats", JSON.stringify(all));
    }
  } catch {
    complete = false;
  }

  // Die Marke fällt nur, wenn wirklich alles umgezogen ist. Ein halber Umzug
  // wird beim nächsten Start fortgesetzt; schon umgezogene Nachrichten haben
  // kein `fileData` mehr und werden dabei übersprungen.
  if (complete) {
    try { localStorage.setItem(MIGRATION_KEY, new Date().toISOString()); } catch { /* Quota */ }
  }
}

/** Löscht Medien restlos (beim Löschen eines Verlaufs — nichts bleibt liegen). */
export async function deleteChatMedia(ids: string[]): Promise<void> {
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
 * Die Binär-Quelle der Chat-Medien EINER Herkunft für den Sicherungs-Motor
 * (angemeldet in `cloud-backup-sources.ts`: `direct` an der Kachel „Menschen",
 * `space` an der Kachel „Haus").
 *
 * Erst durch die Trennung von Nachricht und Bytes gibt es hier überhaupt etwas
 * anzumelden: vorher steckten die Medien inline in `aregoland_msg_*` und reisten
 * stumm mit der Kategorie `chats` mit — der Schalter „Chat-Medien" war deshalb
 * wirkungslos. Jetzt ist er echt.
 *
 * BYTE-FORMAT: die DataURL, wie sie hier liegt. `kind` kommt beim Sichern aus
 * dem Store und beim Zurückholen aus dem Pfad — geraten wird nur bei Objekten
 * aus der Zeit vor der Trennung (dann sagt der DataURL-Kopf das Nötige).
 *
 * `updatedAt` ist `storedAt`: ein Medium wird angelegt und gelöscht, nie
 * verändert — der Motor lädt es genau einmal hoch.
 */
export function chatMediaBinarySource(origin: ChatMediaOrigin): BinarySource {
  return {
    // Wirft bei Datenbank-Fehlern durch (Vertrag des Motors): nie still eine
    // leere Liste liefern — der Motor läse daraus „alles gelöscht" und räumte
    // die Sicherung weg.
    list: async () =>
      (await listChatMediaMeta(origin)).map((m) => ({
        id: m.id,
        updatedAt: m.storedAt,
        kind: m.kind,
      })),
    read: async (id) => {
      const media = await getChatMedia(id);
      return media ? new Blob([media.dataUrl]) : null;
    },
    has: (id) => hasChatMedia(id),
    write: async (item, blob) => {
      const dataUrl = await blob.text();
      const kind: ChatMediaKind =
        item.kind ??
        (dataUrl.startsWith("data:audio")
          ? "voice"
          : dataUrl.startsWith("data:image") || dataUrl.startsWith("data:video")
            ? "photo"
            : "file");
      await putChatMedia({ id: item.id, kind, origin, dataUrl, storedAt: item.updatedAt });
    },
  };
}
