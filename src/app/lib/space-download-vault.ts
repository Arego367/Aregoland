/**
 * Aregoland — gebundene Ablage auf dem Gerät (Card 6.95, Aufgabe 1081b).
 *
 * Was ein Haus GEBUNDEN bereitstellt (`access: 'bound'`, Card 6.94), landet
 * hier, wenn es jemand öffnet — und zwar so, wie **S16** es verlangt: es liegt
 * auf dem Gerät verschlüsselt, und sichtbar wird es allein in der App.
 *
 * DER UNTERSCHIED ZUM DATEIMANAGER — das ist der ganze Punkt dieser Datei.
 * Ein offener Eintrag geht den gewohnten Weg: Browser-Download, Datei im
 * Download-Ordner, frei weitergebbar (Aras: „nur wir machen es frei teilbar").
 * Ein gebundener Eintrag geht diesen Weg NIE. Seine Bytes verlassen die App
 * nicht; sie liegen in IndexedDB, wo keine Galerie und kein Dateimanager sie
 * findet, und der Klartext entsteht nur im Arbeitsspeicher, solange ihn jemand
 * ansieht (`space-download-open.ts`).
 *
 * WAS HIER LIEGT, IST DER SFv1-GEHEIMTEXT — unverändert so, wie er im Speicher
 * des Hauses liegt. Wir verschlüsseln ihn NICHT noch einmal mit einem
 * Geräte-Schlüssel: der müsste daneben liegen, und ein Schlüssel neben seinem
 * Schloss ist kein Schutz, sondern ein Versprechen ohne Deckung (**S7**).
 * Aufmachen kann diesen Blob nur, wer den Eintrags-Schlüssel hat, und der steckt
 * ausschließlich in einer vom Haus unterschriebenen Berechtigung, gewrappt auf
 * den KONTO-Schlüssel des Berechtigten (`space-download-entitlements.ts`).
 * Damit hängt der Schlüssel am Konto und am Entsperren — nicht am Gerät:
 *  - Wer diesen Speicher kopiert, hat Geheimtext.
 *  - Wer das Gerät in der Hand hält und vor der App-Sperre steht, kommt nicht
 *    an den Klartext (`space-download-open.ts` gibt gesperrt nichts heraus und
 *    lässt beim Sperren alles Offene fallen).
 *
 * EHRLICHE GRENZE (**S7**, wie bei S9 und S16): Gegen den Besitzer des Geräts,
 * der sein eigenes Gerät auseinandernimmt, hält das nicht dauerhaft — sein
 * Konto-Schlüssel liegt auf diesem Gerät, und bei offenem Quellcode (**R9**)
 * steht nachlesbar, wo. Was hier aufhört, ist das beiläufige Weitergeben:
 * kein Dateimanager, keine Galerie, keine Sicherung, kein „schick mir mal die
 * Datei". Mehr steht auch nirgends dran.
 *
 * Bauform: `cloud-file-cache.ts` (Aufgabe 1226a) — dieselbe Datenbank-Anlage,
 * dieselbe Besitzer-Bindung, dieselbe Räum-Ordnung. Nichts Neues erfunden
 * (**A13**).
 *
 * IN STÜCKEN (1215a): Ein großer Eintrag liegt nicht als EIN Blob hier, sondern
 * als Reihe von Stücken — je Stück eine Zeile (`<spaceId>/<entryId>#<Nummer>`),
 * dazu eine Kopf-Zeile ohne Bytes. Das ist keine Sparsamkeit, sondern eine
 * gemessene Grenze: ein Blob ab 2 GB lässt sich gar nicht mehr lesen — auch ein
 * 8-MB-Ausschnitt daraus nicht. Wer am Stück ablegt, hat ein Paket, das niemand
 * je wieder aufmacht.
 *
 * Was VOR 1215 am Stück abgelegt wurde, bleibt genau so liegen und wird weiter
 * gelesen (**S15**): eine Kopf-Zeile mit `blob` ist der Bestand, eine mit
 * `chunkCount` die neue Form. Beide Formen leben nebeneinander, keine wird
 * umgeschrieben.
 */
import { loadIdentity } from '@/app/auth/identity';
import { storageFitBlocker } from '@/app/lib/storage-limit';
import { writeLocal, readLocal, localKey } from "@/app/lib/local-store";

const DB_NAME = 'aregoland-space-download-vault';
const DB_VERSION = 1;
const STORE = 'entries';

/** UI-Reaktivität: feuert, wenn ein Eintrag dazukam oder wegging. */
export const VAULT_CHANGED_EVENT = 'aregoland-space-download-vault-changed';

export interface VaultEntry {
  /** `<spaceId>/<entryId>` — ein Eintrag je Haus-Eintrag. */
  key: string;
  spaceId: string;
  entryId: string;
  /** Wie im Datei-Cache: ein Profil-/Konto-Wechsel gibt nichts heraus. */
  ownerDeviceId: string;
  /**
   * Der SFv1-Geheimtext am Stück — nur beim Bestand und bei kleinen Einträgen.
   * Fehlt er, liegt der Eintrag in Stücken (`chunkCount`).
   */
  blob?: Blob;
  /** Klartext-Bytes je Stück; fehlt = am Stück abgelegt. */
  chunkBytes?: number;
  /** Wie viele Stück-Zeilen zu diesem Eintrag gehören. */
  chunkCount?: number;
  /**
   * Angefangen, aber noch nicht fertig. Eine solche Zeile gilt als NICHT
   * vorhanden — sonst stünde nach einem Abbruch ein halber Eintrag im Regal,
   * der beim Öffnen ins Leere liefe.
   */
  pending?: boolean;
  /** Die Schlüssel-Generation, gegen die dieser Geheimtext steht. */
  keyId: string;
  /** SHA-256 des KLARTEXTS — beim Öffnen gegengerechnet. */
  contentHash: string;
  fileName: string;
  mimeType: string;
  /** Klartext-Größe laut Datensatz (die Anzeige rechnet mit ihr). */
  sizeBytes: number;
  storedAt: string;
}

/** Was die Oberfläche über einen abgelegten Eintrag wissen will (ohne Bytes). */
export type VaultEntryInfo = Omit<VaultEntry, 'blob'>;

/**
 * Eine Stück-Zeile. Sie trägt Besitzer und Haus mit, damit die vorhandenen
 * Räum-Läufe (`clearOwnVault`, `dropVaultEntriesForSpace`) sie über dieselben
 * Zeiger mitnehmen — ein Stück, das ein Räumen überlebt, wäre Geheimtext ohne
 * Eintrag daneben (**R6**).
 */
interface VaultChunkRow {
  key: string;
  spaceId: string;
  entryId: string;
  ownerDeviceId: string;
  /** Laufende Nummer des Stücks. Nur Stück-Zeilen haben sie. */
  part: number;
  blob: Blob;
}

export function vaultKey(spaceId: string, entryId: string): string {
  return `${spaceId}/${entryId}`;
}

/** Der Schlüssel EINER Stück-Zeile. `#` trennt — es kommt in keiner Haus-/Eintrags-Id vor. */
export function vaultChunkKey(spaceId: string, entryId: string, index: number): string {
  return `${vaultKey(spaceId, entryId)}#${index}`;
}

/**
 * Alle Zeilen eines Eintrags in einem Griff — die Kopf-Zeile und jede Stück-Zeile.
 * Die obere Grenze steht sicher über allen `#<Nummer>`-Schlüsseln und sicher
 * unter dem Schlüssel jedes anderen Eintrags (`#` ist 0x23, kleiner als jedes
 * Zeichen, das in einer Id vorkommt).
 */
function vaultKeyRange(spaceId: string, entryId: string): IDBKeyRange {
  const k = vaultKey(spaceId, entryId);
  return IDBKeyRange.bound(k, `${k}#\uffff`);
}

/** Nur die Stück-Zeilen eines Eintrags (ohne die Kopf-Zeile). */
function vaultChunkRange(spaceId: string, entryId: string): IDBKeyRange {
  const k = vaultKey(spaceId, entryId);
  return IDBKeyRange.bound(`${k}#`, `${k}#\uffff`);
}

/**
 * Eine Zeile unter diesem Schlüssel gehört einem ANDEREN Profil. Der Schlüssel
 * trägt den Besitzer nicht (`<spaceId>/<entryId>`) — auf einem geteilten Gerät
 * landen zwei Profile desselben Hauses darum auf derselben Zeile. Dann wird
 * fremdes Eigentum weder überschrieben noch gelöscht: das zweite Profil legt
 * nichts ab (die Oberfläche sagt, dass nichts liegen bleibt), das erste behält
 * seine Kopie.
 */
export class VaultForeignOwnerError extends Error {
  constructor() {
    super('space_download_vault_foreign_owner');
    this.name = 'VaultForeignOwnerError';
  }
}

/**
 * Innerhalb einer laufenden Schreib-Transaktion alle Zeilen in `range` löschen,
 * die `owner` gehören — fremde bleiben stehen. Über den Cursor, damit Prüfen
 * und Löschen in derselben Transaktion liegen.
 */
function deleteOwnedInRange(store: IDBObjectStore, range: IDBKeyRange, owner: string): void {
  const req = store.openCursor(range);
  req.onsuccess = () => {
    const cursor = req.result;
    if (!cursor) return;
    if ((cursor.value as { ownerDeviceId?: string }).ownerDeviceId === owner) cursor.delete();
    cursor.continue();
  };
}

/**
 * Innerhalb einer laufenden Schreib-Transaktion: die Zeile unter `key` lesen und
 * nur dann `write` ausführen, wenn sie fehlt oder `owner` gehört. Sonst wird die
 * Transaktion abgebrochen ({@link VaultForeignOwnerError}).
 */
function writeIfOwned(
  tx: IDBTransaction,
  key: string,
  owner: string,
  write: (store: IDBObjectStore) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let foreign = false;
    const store = tx.objectStore(STORE);
    const req = store.get(key);
    req.onsuccess = () => {
      const row = req.result as { ownerDeviceId?: string } | undefined;
      if (row && row.ownerDeviceId !== owner) {
        foreign = true;
        try { tx.abort(); } catch { /* schon zu */ }
        return;
      }
      write(store);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(foreign ? new VaultForeignOwnerError() : (tx.error ?? new Error('vault_tx_abort')));
    tx.onerror = () => { if (!foreign) reject(tx.error ?? new Error('vault_tx_error')); };
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const store = db.objectStoreNames.contains(STORE)
        ? req.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE, { keyPath: 'key' });
      if (!store.indexNames.contains('owner')) {
        store.createIndex('owner', 'ownerDeviceId', { unique: false });
      }
      // Verbund-Index: „alles, was MIR in DIESEM Haus liegt" ohne einen einzigen
      // Blob zu laden — die Bibliothek (1081c) liest daraus ihre Liste.
      if (!store.indexNames.contains('ownerSpace')) {
        store.createIndex('ownerSpace', ['ownerDeviceId', 'spaceId'], { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('vault_open_failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('vault_tx_abort'));
    tx.onerror = () => reject(tx.error ?? new Error('vault_tx_error'));
  });
}

function getOwner(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

function dispatchChanged(): void {
  if (typeof window === 'undefined') return;
  try { window.dispatchEvent(new Event(VAULT_CHANGED_EVENT)); } catch { /* SSR/Tests */ }
}

// ── Merker „lag hier" (1215c) ───────────────────────────────────────────────
//
// WOZU: Räumt das System den Speicher (das darf es, solange die Dauerhaft-Zusage
// nicht erteilt ist), verschwindet die Ablage lautlos. Beim nächsten Antippen
// liest der Mensch dann „nicht erreichbar" — was stimmt, aber den Grund nicht
// nennt. Dieser Merker ist das Gedächtnis dafür: er hält NUR die Kennungen von
// Einträgen, die hier einmal vollständig lagen. Keine Bytes, keine Namen, kein
// Inhalt — allein daran lässt sich „war da und ist weg" von „war nie da"
// unterscheiden.
//
// Er liegt in `localStorage`, nicht in derselben Datenbank: würde er mit
// weggeräumt, wüsste hinterher wieder niemand etwas. Beides kann das System
// räumen, aber nicht immer zugleich — und genau die Fälle, in denen die
// Datenbank fällt, sind die häufigen.

const KEPT_KEY = localKey("aregoland_space_download_kept_v1", {
  stays: "device",
  why: "Welche Einträge auf DIESEM Gerät vollständig lagen.",
});
/** Mehr als so viele Kennungen braucht niemand — ältere fallen hinten raus. */
const KEPT_MAX = 500;

interface KeptRow { owner: string; key: string }

function readKept(): KeptRow[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    // Über das Nachhol-Brett: was der volle Speicher abgelehnt hat, ist der
    // gemeinte Stand (P16).
    const raw = readLocal(KEPT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as KeptRow[]).filter((r) => r && r.owner && r.key) : [];
  } catch {
    return [];
  }
}

function writeKept(rows: KeptRow[]): void {
  if (typeof localStorage === 'undefined') return;
  writeLocal(KEPT_KEY, JSON.stringify(rows.slice(-KEPT_MAX)));
}

/** Merken: dieser Eintrag lag hier vollständig. */
function rememberKept(spaceId: string, entryId: string): void {
  const owner = getOwner();
  if (!owner) return;
  const key = vaultKey(spaceId, entryId);
  const rows = readKept().filter((r) => !(r.owner === owner && r.key === key));
  rows.push({ owner, key });
  writeKept(rows);
}

/** Vergessen — wenn der Eintrag bewusst hergegeben oder geräumt wurde. */
function forgetKept(match: (row: KeptRow) => boolean): void {
  const rows = readKept();
  const rest = rows.filter((r) => !match(r));
  if (rest.length !== rows.length) writeKept(rest);
}

/**
 * Lag dieser Eintrag hier schon einmal vollständig? Nur diese eine Frage — sie
 * unterscheidet „vom System geräumt" von „war nie hier", und daran hängt, was
 * der Mensch zu lesen bekommt (**P14**).
 */
export function wasKeptOnDevice(spaceId: string, entryId: string): boolean {
  const owner = getOwner();
  if (!owner) return false;
  const key = vaultKey(spaceId, entryId);
  return readKept().some((r) => r.owner === owner && r.key === key);
}

/** Der Platz auf dem Gerät reicht für diesen Eintrag nicht (gesetztes Limit oder Gerät). */
export class VaultFullError extends Error {
  constructor(public readonly capacityBytes: number, public readonly reason: 'limit' | 'device') {
    super('space_download_vault_full');
    this.name = 'VaultFullError';
  }
}

/**
 * Legt den Geheimtext eines gebundenen Eintrags ab.
 *
 * Der Aufrufer übergibt genau die Bytes, die er aus dem Haus-Speicher bekommen
 * hat — hier wird nichts entschlüsselt und nichts umgepackt. Passt der Eintrag
 * nicht in den gesetzten Speicher-Rahmen, wirft die Ablage (`VaultFullError`)
 * statt still nichts zu tun: der Aufrufer kann den Eintrag trotzdem öffnen (er
 * hält die Bytes ja gerade in der Hand), er bleibt danach nur nicht liegen.
 */
export async function putVaultEntry(args: {
  spaceId: string;
  entryId: string;
  cipher: Blob;
  keyId: string;
  contentHash: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const blocker = storageFitBlocker(args.cipher.size);
  if (blocker) throw new VaultFullError(blocker.capacityBytes, blocker.reason);
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const entry: VaultEntry = {
      key: vaultKey(args.spaceId, args.entryId),
      spaceId: args.spaceId,
      entryId: args.entryId,
      ownerDeviceId: owner,
      blob: args.cipher,
      keyId: args.keyId,
      contentHash: args.contentHash,
      fileName: args.fileName,
      mimeType: args.mimeType,
      sizeBytes: args.sizeBytes,
      storedAt: new Date().toISOString(),
    };
    await writeIfOwned(tx, entry.key, owner, (store) => {
      // Lag hier vorher eine GESTÜCKELTE Fassung, gehören ihre Stück-Zeilen zu
      // keinem Kopf mehr, sobald dieser am Stück dasteht — sie gehen in
      // derselben Transaktion mit (**R6**).
      deleteOwnedInRange(store, vaultChunkRange(args.spaceId, args.entryId), owner);
      store.put(entry);
    });
    rememberKept(args.spaceId, args.entryId);
    dispatchChanged();
  } finally {
    db.close();
  }
}

// ── In Stücken ablegen (1215a) ──────────────────────────────────────────────

/**
 * Einen gestückelten Eintrag ANFANGEN — oder einen angefangenen FORTSETZEN.
 *
 * `pending` ist der Kern: solange die Kopf-Zeile so dasteht, gilt der Eintrag als
 * NICHT abgelegt — kein Abzeichen, keine Liste, kein Treffer beim Öffnen. Bricht
 * der Abruf mittendrin ab, steht also kein halber Eintrag im Regal, der beim
 * Antippen ins Leere liefe.
 *
 * WEGGERÄUMT WIRD ABER NICHTS (1215b): die schon abgelegten Stücke bleiben
 * liegen, wenn die Kopf-Zeile zur selben Fassung gehört (gleiche
 * Schlüssel-Generation, gleicher Inhalt-Hash, gleiche Stückelung). Der nächste
 * Versuch holt nur, was fehlt — das ist der Unterschied zwischen „weitermachen"
 * und „von vorn". Gehört sie zu einer ANDEREN Fassung, geht alles weg: dann sind
 * die alten Stücke Müll, kein Anfang.
 *
 * Liefert `true`, wenn fortgesetzt wird (es lag schon etwas da).
 *
 * Der Platz wird für die GANZE Menge einmal vorab geprüft — ein Eintrag, der am
 * Ende ohnehin nicht passt, soll nicht erst 50 Stücke lang Platz belegen.
 */
export async function beginVaultChunks(args: {
  spaceId: string;
  entryId: string;
  chunkBytes: number;
  chunkCount: number;
  /** Erwartete Gesamt-Größe des Geheimtexts (für die Platz-Frage). */
  cipherBytes: number;
  keyId: string;
  contentHash: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<boolean> {
  const owner = getOwner();
  if (!owner) return false;
  const blocker = storageFitBlocker(args.cipherBytes);
  if (blocker) throw new VaultFullError(blocker.capacityBytes, blocker.reason);
  const head = await readHeadRaw(args.spaceId, args.entryId);
  if (head && head.ownerDeviceId !== owner) throw new VaultForeignOwnerError();
  const sameVersion = !!head
    && head.ownerDeviceId === owner
    && head.keyId === args.keyId
    && head.contentHash === args.contentHash
    && head.chunkBytes === args.chunkBytes
    && head.chunkCount === args.chunkCount;
  // Dieselbe Fassung liegt schon (ganz oder halb) da → nichts anfassen.
  if (sameVersion) return true;
  await dropVaultEntry(args.spaceId, args.entryId);
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const entry: VaultEntry = {
      key: vaultKey(args.spaceId, args.entryId),
      spaceId: args.spaceId,
      entryId: args.entryId,
      ownerDeviceId: owner,
      chunkBytes: args.chunkBytes,
      chunkCount: args.chunkCount,
      pending: true,
      keyId: args.keyId,
      contentHash: args.contentHash,
      fileName: args.fileName,
      mimeType: args.mimeType,
      sizeBytes: args.sizeBytes,
      storedAt: new Date().toISOString(),
    };
    await writeIfOwned(tx, entry.key, owner, (store) => { store.put(entry); });
  } finally {
    db.close();
  }
  return false;
}

/**
 * Die Kopf-Zeile OHNE die `pending`-Schranke — nur für den Schreibweg, der
 * entscheiden muss, ob er fortsetzen oder neu anfangen kann. Alles, was liest,
 * geht über {@link getVaultEntryInfo} und sieht Angefangenes bewusst nicht.
 */
async function readHeadRaw(spaceId: string, entryId: string): Promise<VaultEntry | null> {
  const db = await openDb();
  try {
    return await new Promise<VaultEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(vaultKey(spaceId, entryId));
      req.onsuccess = () => resolve((req.result as VaultEntry | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('vault_get_failed'));
    });
  } finally {
    db.close();
  }
}

/**
 * Wie weit ein angefangener Abruf gekommen ist: die Nummern der Stücke, die
 * schon hier liegen. Grundlage fürs Weitermachen und für die Fortschritts-Zahl.
 */
export async function listVaultChunkIndexes(
  spaceId: string,
  entryId: string,
): Promise<Set<number>> {
  const owner = getOwner();
  const out = new Set<number>();
  if (!owner || typeof indexedDB === 'undefined') return out;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).index('ownerSpace').openCursor(IDBKeyRange.only([owner, spaceId]));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(); return; }
        const row = cursor.value as { entryId?: string; part?: number };
        if (row.entryId === entryId && typeof row.part === 'number') out.add(row.part);
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('vault_chunk_list_failed'));
    });
    return out;
  } finally {
    db.close();
  }
}

/** Ein einzelnes Stück ablegen. Der Geheimtext, so wie er aus dem Haus kam. */
export async function putVaultChunk(
  spaceId: string,
  entryId: string,
  index: number,
  frame: Blob,
): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const row: VaultChunkRow = {
      key: vaultChunkKey(spaceId, entryId, index),
      spaceId,
      entryId,
      ownerDeviceId: owner,
      part: index,
      blob: frame,
    };
    await writeIfOwned(tx, row.key, owner, (store) => { store.put(row); });
  } finally {
    db.close();
  }
}

/**
 * Die Kopf-Zeile wieder auf „angefangen" setzen — wenn sich beim Lesen zeigt,
 * dass ein Stück fehlt. Dann ist der Eintrag NICHT vollständig hier, und das
 * Abzeichen „Auf diesem Gerät" wäre eine falsche Auskunft (**S7**). Die Stücke,
 * die da sind, bleiben liegen: der nächste Versuch holt nur den Rest.
 */
export async function markVaultEntryPending(spaceId: string, entryId: string): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const head = await readHeadRaw(spaceId, entryId);
  if (!head || head.ownerDeviceId !== owner || head.pending) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ ...head, pending: true });
    await txDone(tx);
    dispatchChanged();
  } finally {
    db.close();
  }
}

/**
 * EIN Stück wieder hergeben — wenn es sich beim Lesen als unbrauchbar erweist.
 * Dann fehlt es einfach wieder, und der nächste Griff holt es aus dem Haus.
 */
export async function dropVaultChunk(
  spaceId: string,
  entryId: string,
  index: number,
): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    const key = vaultChunkKey(spaceId, entryId, index);
    deleteOwnedInRange(tx.objectStore(STORE), IDBKeyRange.only(key), owner);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/**
 * Fertig: die Kopf-Zeile gilt ab jetzt. Erst hier wird der Eintrag sichtbar —
 * und erst hier meldet die Oberfläche „Auf diesem Gerät".
 */
export async function finishVaultChunks(spaceId: string, entryId: string): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const db = await openDb();
  try {
    const head = await new Promise<VaultEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(vaultKey(spaceId, entryId));
      req.onsuccess = () => resolve((req.result as VaultEntry | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('vault_get_failed'));
    });
    if (!head || head.ownerDeviceId !== owner) return;
    const tx = db.transaction(STORE, 'readwrite');
    const done: VaultEntry = { ...head, storedAt: new Date().toISOString() };
    delete done.pending;
    tx.objectStore(STORE).put(done);
    await txDone(tx);
    rememberKept(spaceId, entryId);
    dispatchChanged();
  } finally {
    db.close();
  }
}

/**
 * Ein Stück zurückholen. `null`, wenn es (noch) nicht da ist oder einem anderen
 * Profil gehört — der Aufrufer holt es dann aus dem Haus.
 */
export async function getVaultChunk(
  spaceId: string,
  entryId: string,
  index: number,
): Promise<Blob | null> {
  const owner = getOwner();
  if (!owner) return null;
  const db = await openDb();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(vaultChunkKey(spaceId, entryId, index));
      req.onsuccess = () => {
        const row = req.result as VaultChunkRow | undefined;
        resolve(row && row.ownerDeviceId === owner ? row.blob : null);
      };
      req.onerror = () => reject(req.error ?? new Error('vault_chunk_get_failed'));
    });
  } finally {
    db.close();
  }
}

/**
 * Den abgelegten Geheimtext AM STÜCK holen — `null`, wenn nichts (mehr) da ist,
 * der Eintrag einem anderen Profil gehört, er gegen eine ANDERE
 * Schlüssel-Generation steht (dann hat das Haus die Datei ersetzt, und der alte
 * Blob ist Müll, kein Treffer) — oder wenn er in STÜCKEN liegt. Für die
 * Stück-Form ist {@link getVaultChunk} der Weg; wer sie hier abfragt, bekommt
 * `null` und holt aus dem Haus, statt etwas Halbes zu bekommen.
 */
export async function getVaultCipher(
  spaceId: string,
  entryId: string,
  expect?: { keyId?: string | null; contentHash?: string | null },
): Promise<Blob | null> {
  const entry = await getVaultEntryInfo(spaceId, entryId, expect);
  if (!entry) return null;
  return (await readVaultEntry(spaceId, entryId))?.blob ?? null;
}

/**
 * Die Kopf-Angaben eines abgelegten Eintrags — ohne Bytes, mit derselben
 * Fassungs-Prüfung wie {@link getVaultCipher}. Damit entscheidet der Lese-Weg
 * EINMAL, ob die Ablage überhaupt zur aktuellen Fassung passt, und liest danach
 * Stück für Stück.
 */
export async function getVaultEntryInfo(
  spaceId: string,
  entryId: string,
  expect?: { keyId?: string | null; contentHash?: string | null },
): Promise<VaultEntryInfo | null> {
  const entry = await readVaultEntry(spaceId, entryId);
  if (!entry) return null;
  if (expect?.keyId && entry.keyId !== expect.keyId) return null;
  if (expect?.contentHash && entry.contentHash !== expect.contentHash) return null;
  const { blob: _blob, ...info } = entry;
  void _blob;
  return info;
}

async function readVaultEntry(spaceId: string, entryId: string): Promise<VaultEntry | null> {
  const owner = getOwner();
  if (!owner) return null;
  const db = await openDb();
  try {
    return await new Promise<VaultEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(vaultKey(spaceId, entryId));
      req.onsuccess = () => {
        const entry = req.result as VaultEntry | undefined;
        // `pending` = angefangen, nicht fertig: gilt als nicht vorhanden.
        resolve(entry && entry.ownerDeviceId === owner && !entry.pending ? entry : null);
      };
      req.onerror = () => reject(req.error ?? new Error('vault_get_failed'));
    });
  } finally {
    db.close();
  }
}

/** Liegt dieser Eintrag hier? (Für das Abzeichen „Auf diesem Gerät".) */
export async function hasVaultEntry(spaceId: string, entryId: string): Promise<boolean> {
  return (await readVaultEntry(spaceId, entryId)) !== null;
}

/**
 * Alles, was MIR abgelegt ist — ohne einen einzigen Blob zu laden. Mit `spaceId`
 * nur dieses Haus, ohne alle. Grundlage der Bibliothek-Ansicht (1081c).
 */
export async function listVaultEntries(spaceId?: string): Promise<VaultEntryInfo[]> {
  const owner = getOwner();
  if (!owner) return [];
  const db = await openDb();
  try {
    return await new Promise<VaultEntryInfo[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const req = spaceId
        ? store.index('ownerSpace').openCursor(IDBKeyRange.only([owner, spaceId]))
        : store.index('owner').openCursor(IDBKeyRange.only(owner));
      const out: VaultEntryInfo[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          out.sort((a, b) => (b.storedAt ?? '').localeCompare(a.storedAt ?? ''));
          resolve(out);
          return;
        }
        // Stück-Zeilen sind keine Einträge — sie tragen `part` und gehören zu
        // einer Kopf-Zeile. Und was angefangen, aber nicht fertig ist, gilt als
        // nicht vorhanden.
        const row = cursor.value as VaultEntry & { part?: number };
        if (row.part === undefined && !row.pending) {
          // Der Blob wird bewusst nicht mitgenommen: eine Liste soll keine
          // Gigabyte in den Arbeitsspeicher ziehen.
          const { blob: _blob, ...info } = row;
          void _blob;
          out.push(info);
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('vault_list_failed'));
    });
  } finally {
    db.close();
  }
}

/**
 * Die Eintrags-Kennungen, zu denen MIR in diesem Haus etwas abgelegt ist —
 * auch Angefangenes und lose Stück-Zeilen, ohne einen Blob zu laden. Grundlage
 * des Nachräumens nach einer Löschung durch ein anderes Gerät.
 */
export async function listVaultEntryIds(spaceId: string): Promise<string[]> {
  const owner = getOwner();
  if (!owner || !spaceId || typeof indexedDB === 'undefined') return [];
  const db = await openDb();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).index('ownerSpace').openKeyCursor(IDBKeyRange.only([owner, spaceId]));
      const out = new Set<string>();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(Array.from(out)); return; }
        // Der Primär-Schlüssel ist `<spaceId>/<entryId>` oder `…#<Nummer>`.
        const primary = String(cursor.primaryKey);
        const rest = primary.startsWith(`${spaceId}/`) ? primary.slice(spaceId.length + 1) : '';
        const entryId = rest.split('#')[0];
        if (entryId) out.add(entryId);
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('vault_list_ids_failed'));
    });
  } finally {
    db.close();
  }
}

/**
 * Einen Eintrag vom Gerät nehmen (Nutzer-Handlung, oder wenn das Haus ihn
 * entfernt) — Kopf-Zeile UND alle Stücke in einem Griff. Über den
 * Schlüssel-Bereich, nicht über die gemerkte Stück-Zahl: nach einem Abbruch
 * kennt niemand die Zahl, und ein zurückgelassenes Stück wäre Geheimtext ohne
 * Eintrag daneben (**R6**).
 */
export async function dropVaultEntry(spaceId: string, entryId: string): Promise<void> {
  const owner = getOwner();
  if (!owner) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, 'readwrite');
    // Nur MEINE Zeilen: auf einem geteilten Gerät kann unter demselben Schlüssel
    // die Kopie eines anderen Profils liegen, und die gehört nicht mir.
    deleteOwnedInRange(tx.objectStore(STORE), vaultKeyRange(spaceId, entryId), owner);
    await txDone(tx);
    // Bewusst hergegeben heißt: es lag hier, und das ist erledigt. Bliebe der
    // Merker stehen, hieße es beim nächsten Öffnen fälschlich „geräumt".
    forgetKept((r) => r.owner === owner && r.key === vaultKey(spaceId, entryId));
    dispatchChanged();
  } finally {
    db.close();
  }
}

/**
 * Alles Abgelegte dieses Profils räumen — beim Profil-Wechsel und überall dort,
 * wo lokale Kopien fallen sollen. Liefert die Anzahl der geräumten Einträge.
 */
export async function clearOwnVault(): Promise<number> {
  const owner = getOwner();
  if (!owner) return 0;
  const db = await openDb();
  try {
    const removed = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const req = tx.objectStore(STORE).index('owner').openCursor(IDBKeyRange.only(owner));
      let count = 0;
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(count); return; }
        // Stück-Zeilen gehen mit, zählen aber nicht: gemeint sind Einträge, und
        // „drei geräumt" bei einem einzigen Film wäre eine falsche Auskunft.
        if ((cursor.value as { part?: number }).part === undefined) count++;
        cursor.delete();
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('vault_clear_failed'));
    });
    forgetKept((r) => r.owner === owner);
    if (removed > 0) dispatchChanged();
    return removed;
  } finally {
    db.close();
  }
}

/**
 * 1197t: ALLE abgelegten Einträge eines Hauses vom Gerät nehmen. Gehört zum
 * Räumen nach einem Rauswurf (`space-purge.ts`, Card 6.98).
 *
 * Der Geheimtext selbst wäre ohne Schlüssel ohnehin nicht zu öffnen — aber
 * `fileName`, `mimeType` und `sizeBytes` stehen im Klartext daneben, und ein
 * Dateiname ist Inhalt. Anders als {@link clearOwnVault} filtert das hier nach
 * HAUS, nicht nach Profil: die Ablagen der übrigen Häuser bleiben.
 *
 * Liefert die Anzahl der geräumten Einträge.
 */
export async function dropVaultEntriesForSpace(spaceId: string): Promise<number> {
  const owner = getOwner();
  if (!spaceId || !owner || typeof indexedDB === 'undefined') return 0;
  const db = await openDb();
  try {
    const removed = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      // Über `ownerSpace` (`[ownerDeviceId, spaceId]`) — NICHT über den
      // Schlüssel-Präfix. Auf einem geteilten Gerät liegen hier auch die
      // Ablagen ANDERER Profile desselben Hauses; die gehören nicht mir, und
      // wer sie mitnimmt, räumt fremdes Eigentum weg. Derselbe Index, den auch
      // `listVaultEntries(spaceId)` benutzt.
      const req = tx.objectStore(STORE).index('ownerSpace').openCursor(IDBKeyRange.only([owner, spaceId]));
      let count = 0;
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { resolve(count); return; }
        if ((cursor.value as { part?: number }).part === undefined) count++;
        cursor.delete();
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('vault_space_clear_failed'));
    });
    // Auch der Merker geht mit: nach einem Rauswurf soll nichts mehr auf dieses
    // Haus zeigen (**R6**).
    forgetKept((r) => r.owner === owner && r.key.startsWith(`${spaceId}/`));
    if (removed > 0) dispatchChanged();
    return removed;
  } finally {
    db.close();
  }
}
