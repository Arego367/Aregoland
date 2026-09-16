/**
 * Halter-Topf (1830, Rückholweg ohne Nest) — WELCHES eigene Gerät die Bytes
 * WELCHES Mediums hält: Chat-Anhänge (`chat-media.ts`) und die Anhänge an
 * Kreis-Einträgen und Freigabe-Aufgaben (`group-attachments.ts`). Ein Topf für
 * beide Speicher; die Kennungen unterscheiden sich an ihrer Form („cm-" / „att-").
 *
 * Der Chat-Spiegel trägt die Nachricht auf alle eigenen Geräte, die Bytes aber
 * nur live und große Dateien gar nicht (`chat-mirror-sync.ts`). Ein Gerät, dem
 * sie fehlen, braucht darum zweierlei: WEN es fragen kann, und ob der gerade da
 * ist. Das Erste ist Konto-Wissen und reist hier am Geräte-Verteiler; das Zweite
 * weiß nur der Byte-Transport (`nest-byte-transport.ts`, `fetchChatMedia`).
 * Die Bytes selbst gehen nie durch diesen Topf — geholt wird auf Anfrage, Gerät
 * zu Gerät (Card 0.56: der Spiegel bleibt ohne große Dateien).
 *
 * FORM: je Gerät 64 Eimer. Ein Eintrag ist `{ deviceId, bucket, ids }` — die
 * Kennungen der Medien, deren Volloriginal DIESES Gerät hält, soweit sie in den
 * Eimer fallen. Drei Gründe gegen „ein Eintrag je Medium":
 *  - Ein Eintrag je Medium × Gerät hieße bei einem Verlauf voller Fotos
 *    tausende Einzel-Änderungen, jede mit eigener Zeile in der Änderungs-
 *    Historie (Deckel 4000) — ein Gerät würde beim ersten Start das Delta
 *    seiner Geschwister sprengen.
 *  - Ein Eintrag je Gerät hieße, jedes neue Foto schickt die ganze Liste.
 *  - Ein Eimer wird allein von SEINEM Gerät geschrieben. Zwei Geräte ändern
 *    also nie denselben Eintrag, und „neuer gewinnt" verliert nichts.
 *
 * WAHR, NICHT HÄUFIG: Gemeldet wird am Speicher-Punkt (`putChatMedia` /
 * `deleteChatMedia`, `putAttachment` / `deleteAttachmentsForGroup` rufen
 * {@link noteMediaHolding}), nicht von den Bildschirmen.
 * Ein eigener Eintrag, der von einem anderen Gerät zurückkommt, wird nie
 * übernommen — was dieses Gerät hält, weiß es selbst. Und die Liste ist ein
 * Hinweis, kein Beleg: ob das Gerät die Bytes wirklich noch hat, sagt erst seine
 * Antwort auf die Anfrage. Hat es sie nicht, räumt es seinen Eintrag selbst.
 *
 * Wer darin steht, liest die Anzeige am Konto-Roster ab (S17): ein Eintrag eines
 * Geräts, das nicht (mehr) zum Konto gehört, wird nicht genannt.
 */

import { definePot, registerSyncPot, syncUpsert, type SyncPotSpec } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { getAccountRoster } from "@/app/lib/account-devices";
import {
  setChatMediaHoldingListener, listChatMediaMeta, getChatMedia, type ChatMediaOrigin,
} from "@/app/lib/chat-media";
import { setAttachmentHoldingListener, listAttachmentIds } from "@/app/lib/group-attachments";

/** Ein Eimer eines Geräts: die Medien-Kennungen, deren Bytes es hält. */
export interface MediaHolderBucket {
  deviceId: string;
  bucket: number;
  ids: string[];
  updatedAt: string;
}

const POT_MEDIA_HOLDER = definePot<MediaHolderBucket>("media_holder");

const HOLDERS_KEY = localKey("aregoland_media_holders", { travels: "pot", pot: "media_holder" });

/** Feuert nach jeder übernommenen Fern-Änderung — offene Blasen lesen neu. */
export const MEDIA_HOLDERS_CHANGED_EVENT = "aregoland-media-holders-changed";

export const MEDIA_HOLDER_BUCKETS = 64;
/** Mehr Kennungen nimmt ein Eimer aus der Ferne nicht an (Speicher-Schutz). */
const MAX_IDS_PER_BUCKET = 20_000;
const MAX_ID_LENGTH = 64;
/** Gesammelt senden: ein Stapel neuer Fotos wird eine Änderung je Eimer. */
const FLUSH_DELAY_MS = 1_500;
/** Abgleich mit dem Medien-Speicher nach dem Start — nicht im Start-Gedränge. */
const RECONCILE_DELAY_MS = 20_000;

type Store = Record<string, MediaHolderBucket>;

/** FNV-1a über die Kennung → Eimer. Stabil auf jedem Gerät. */
export function mediaHolderBucketOf(mediaId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < mediaId.length; i++) {
    h ^= mediaId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % MEDIA_HOLDER_BUCKETS;
}

function keyOf(deviceId: string, bucket: number): string {
  return `${deviceId}|${bucket}`;
}

/**
 * Geräte-Kennung aus dem Identitäts-Eintrag. Bewusst ohne `identity.ts`: dieses
 * Modul hängt am Speicher-Punkt der Chat-Medien, dasselbe Muster wie
 * `media-reduce-consent.ts`.
 */
function ownDeviceId(): string | null {
  try {
    const raw = localStorage.getItem("aregoland_identity");
    const id = raw ? (JSON.parse(raw) as { deviceId?: unknown }) : null;
    return typeof id?.deviceId === "string" && id.deviceId ? id.deviceId : null;
  } catch {
    return null;
  }
}

/**
 * Zuletzt gelesener Stand. Jede Blase ohne Bytes fragt im 4-s-Takt nach ihren
 * Haltern — ohne Merker hieße das bei einem Verlauf voller solcher Blasen, die
 * ganze Liste je Blase je Takt neu zu zerlegen (P10). Gilt, solange der Text im
 * Speicher derselbe ist; wer ihn anders ändert (Wiederherstellen), wird beim
 * nächsten Lesen erkannt. Die Aufrufer verändern den gelieferten Stand nie an
 * Ort und Stelle, ohne ihn danach zu schreiben.
 */
let cache: { raw: string; store: Store } | null = null;

function readStore(): Store {
  const raw = readLocal(HOLDERS_KEY) ?? "";
  if (cache && cache.raw === raw) return cache.store;
  let store: Store = {};
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") store = parsed as Store;
  } catch { /* kaputt → leer */ }
  cache = { raw, store };
  return store;
}

function writeStore(store: Store): boolean {
  const raw = JSON.stringify(store);
  const okWritten = writeLocal(HOLDERS_KEY, raw);
  cache = null; // beim nächsten Lesen aus dem, was wirklich liegt
  return okWritten;
}

/** Stempel, der sicher jünger ist als der vorige desselben Eimers. */
function nextStamp(prev: string | undefined): string {
  const now = Date.now();
  const before = prev ? Date.parse(prev) : 0;
  return new Date(Number.isFinite(before) && before >= now ? before + 1 : now).toISOString();
}

function normalize(item: unknown): MediaHolderBucket | null {
  const it = item as Partial<MediaHolderBucket> | null;
  if (!it || typeof it.deviceId !== "string" || !it.deviceId) return null;
  if (!Number.isInteger(it.bucket) || it.bucket! < 0 || it.bucket! >= MEDIA_HOLDER_BUCKETS) return null;
  if (!Array.isArray(it.ids) || it.ids.length > MAX_IDS_PER_BUCKET) return null;
  if (typeof it.updatedAt !== "string" || !Number.isFinite(Date.parse(it.updatedAt))) return null;
  const ids: string[] = [];
  for (const id of it.ids) {
    if (typeof id !== "string" || !id || id.length > MAX_ID_LENGTH) return null;
    // Ein Eimer hält nur, was in ihn fällt — sonst fände die Suche es nie, und
    // ein verrutschter Eintrag wäre stilles Gewicht.
    if (mediaHolderBucketOf(id) !== it.bucket) return null;
    ids.push(id);
  }
  return { deviceId: it.deviceId, bucket: it.bucket!, ids, updatedAt: it.updatedAt };
}

// ── Schreibseite: dieses Gerät meldet, was es hält ───────────────────────────

let wired = false;
const dirty = new Set<number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Hält dieses Gerät die Bytes von `mediaId`? Gerufen vom Speicher-Punkt
 * (`chat-media.ts`) und vom Byte-Transport, wenn eine Anfrage zeigt, dass ein
 * gemeldetes Medium hier nicht mehr liegt.
 */
export function noteMediaHolding(mediaId: string, held: boolean): void {
  const me = ownDeviceId();
  if (!me || !mediaId || mediaId.length > MAX_ID_LENGTH) return;
  const bucket = mediaHolderBucketOf(mediaId);
  const key = keyOf(me, bucket);
  const store = readStore();
  const cur = store[key];
  const has = !!cur?.ids.includes(mediaId);
  if (has === held) return;
  const ids = held ? [...(cur?.ids ?? []), mediaId] : (cur?.ids ?? []).filter((x) => x !== mediaId);
  store[key] = { deviceId: me, bucket, ids, updatedAt: nextStamp(cur?.updatedAt) };
  if (!writeStore(store)) return; // liegt nicht da → nichts melden, was nicht stimmt (P16)
  dirty.add(bucket);
  scheduleFlush();
}

function scheduleFlush(): void {
  if (!wired || flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; flushMediaHolders(); }, FLUSH_DELAY_MS);
  (flushTimer as { unref?: () => void }).unref?.();
}

/** Geänderte eigene Eimer an die Geschwister geben (sofort). */
export function flushMediaHolders(): void {
  if (!wired) return;
  const me = ownDeviceId();
  if (!me) return;
  const store = readStore();
  for (const bucket of [...dirty]) {
    dirty.delete(bucket);
    const item = store[keyOf(me, bucket)];
    if (item) syncUpsert(POT_MEDIA_HOLDER, item);
  }
}

// ── Leseseite ─────────────────────────────────────────────────────────────────

/**
 * Welche Geräte melden die Bytes von `mediaId`? Ohne dieses Gerät, und nur
 * Geräte, die laut Konto-Roster zum Konto gehören. Ein leerer Roster (noch nie
 * abgeglichen) nennt niemanden — lieber nichts versprechen als ein fremdes Gerät.
 */
export function mediaHoldersOf(mediaId: string): string[] {
  const me = ownDeviceId();
  const bucket = mediaHolderBucketOf(mediaId);
  const roster = new Set(getAccountRoster().map((d) => d.deviceId));
  const out: string[] = [];
  for (const item of Object.values(readStore())) {
    if (item.bucket !== bucket || item.deviceId === me) continue;
    if (!roster.has(item.deviceId)) continue;
    if (item.ids.includes(mediaId)) out.push(item.deviceId);
  }
  return out;
}

// ── Anmeldung am Verteiler ────────────────────────────────────────────────────

export const mediaHolderPot: SyncPotSpec<MediaHolderBucket> = {
  pot: POT_MEDIA_HOLDER,
  idOf: (item) => (item?.deviceId ? keyOf(item.deviceId, item.bucket) : ""),
  updatedAtOf: (item) => item?.updatedAt ?? "",
  accept: (item) => normalize(item) !== null,
  applyUpsert: (raw) => {
    const item = normalize(raw);
    if (!item) return false;
    // Was DIESES Gerät hält, weiß es selbst. Ein alter Stand seiner eigenen
    // Eimer, den ein Geschwister zurückreicht, überschreibt das nie.
    if (item.deviceId === ownDeviceId()) return false;
    const store = readStore();
    const key = keyOf(item.deviceId, item.bucket);
    const cur = store[key];
    if (cur && Date.parse(cur.updatedAt) >= Date.parse(item.updatedAt)) return false;
    store[key] = item;
    if (!writeStore(store)) return false;
    try { window.dispatchEvent(new CustomEvent(MEDIA_HOLDERS_CHANGED_EVENT)); } catch { /* Node */ }
    return true;
  },
  applyRemove: (id) => {
    const store = readStore();
    if (!(id in store)) return false;
    delete store[id];
    return writeStore(store);
  },
  readState: () => Object.values(readStore()),
};

/**
 * Gleicht die eigenen Eimer mit beiden Medien-Speichern ab: was dort liegt und
 * hier nicht gemeldet ist, wird gemeldet; was gemeldet ist und dort fehlt, fällt
 * weg. Fängt ein, was vor dem Anschluss geschrieben wurde (Bestand, frühere
 * App-Fassung). Liest die Bytes nur der NOCH NICHT gemeldeten Chat-Medien — ein
 * Durchgang je Start kostet danach nur Schlüssel-Cursor.
 *
 * Jeder Speicher, der sich nicht lesen lässt, bricht den ganzen Durchgang ab:
 * „nicht gelesen" ist kein „nicht da", und sonst räumte der Abgleich die
 * Meldungen des Speichers, den er gar nicht gesehen hat.
 */
export async function reconcileMediaHolders(): Promise<void> {
  const me = ownDeviceId();
  if (!me) return;
  const present = new Set<string>();
  const attachments = new Set<string>();
  for (const origin of ["direct", "space"] as ChatMediaOrigin[]) {
    let metas;
    try { metas = await listChatMediaMeta(origin); } catch { return; } // Speicher zu → nichts räumen
    for (const m of metas) present.add(m.id);
  }
  try {
    for (const id of await listAttachmentIds()) { present.add(id); attachments.add(id); }
  } catch { return; }
  const claimed = new Set<string>();
  for (const item of Object.values(readStore())) {
    if (item.deviceId === me) for (const id of item.ids) claimed.add(id);
  }
  for (const id of claimed) if (!present.has(id)) noteMediaHolding(id, false);
  for (const id of present) {
    if (claimed.has(id)) continue;
    // Im Anhang-Speicher liegt nur, was ganz da ist — kein Spiegelbild, kein Rest.
    if (attachments.has(id)) { noteMediaHolding(id, true); continue; }
    try {
      const media = await getChatMedia(id);
      if (media && (media.blob || media.dataUrl)) noteMediaHolding(id, true);
    } catch { /* nächster Start */ }
  }
}

export function initMediaHolderSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot(mediaHolderPot);
  setChatMediaHoldingListener(noteMediaHolding);
  setAttachmentHoldingListener(noteMediaHolding);
  if (dirty.size) scheduleFlush();
  const t = setTimeout(() => { void reconcileMediaHolders(); }, RECONCILE_DELAY_MS);
  (t as { unref?: () => void }).unref?.();
}
