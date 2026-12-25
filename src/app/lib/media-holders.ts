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
import { localKey } from "@/app/lib/local-store";
import { getAccountRoster } from "@/app/lib/account-devices";
import {
  setChatMediaHoldingListener, listChatMediaMeta, getChatMedia, holdsOriginal, type ChatMediaOrigin,
} from "@/app/lib/chat-media";
import { setAttachmentHoldingListener, listAttachmentIds } from "@/app/lib/group-attachments";
import { actCard, cardsReady, queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";

// 3835bm: the pot — its store, buckets, stamps and every decision about a
// bucket — is the core's (`core/src/cards/cloud/holders.rs`, card 10 10.46).
// Here stay the sync wiring, the timers and the media stores' listing.

/** Ein Eimer eines Geräts: die Medien-Kennungen, deren Bytes es hält. */
export interface MediaHolderBucket {
  deviceId: string;
  bucket: number;
  ids: string[];
  updatedAt: string;
}

const POT_MEDIA_HOLDER = definePot<MediaHolderBucket>("media_holder");

/** The store's key — written by the core alone (its door is this declaration). */
export const MEDIA_HOLDERS_KEY = localKey("aregoland_media_holders", { travels: "pot", pot: "media_holder" });

/** Feuert nach jeder übernommenen Fern-Änderung — offene Blasen lesen neu. */
export const MEDIA_HOLDERS_CHANGED_EVENT = "aregoland-media-holders-changed";

/**
 * 5988f: how long changed buckets are gathered before they are sent, and how
 * long after the start the reports are compared with the media stores — the
 * core's numbers (card App part `retrieval`, start module: the timer is set
 * before the cards module stands).
 */
function holderNumbers(): { flushMs: number; reconcileMs: number } {
  return queryCard(CoreCard.App, { retrieval: { q: "numbers", a: "{}" } });
}

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { holders: q });
const act = <T>(a: Record<string, unknown>): T => actCard<T>(CoreCard.Cloud, { holders: a });

/** How many buckets a device's reports are spread over. */
export function mediaHolderBuckets(): number {
  return ask<number>({ q: "buckets" });
}

/** FNV-1a über die Kennung → Eimer. Stabil auf jedem Gerät. */
export function mediaHolderBucketOf(mediaId: string): number {
  return ask<number>({ q: "bucketOf", id: mediaId });
}

/**
 * Geräte-Kennung aus dem Identitäts-Eintrag, roh gelesen (ohne Heilung). Bewusst
 * ohne `identity.ts`: dieses Modul hängt am Speicher-Punkt der Chat-Medien,
 * dasselbe Muster wie `media-reduce-consent.ts`. The rule runs in the core's
 * account card (part `identity`, start module, 3906a).
 */
export function ownDeviceId(): string | null {
  return queryCard<string | null>(CoreCard.Account, { identity: { q: "deviceIdRaw" } });
}

// ── Schreibseite: dieses Gerät meldet, was es hält ───────────────────────────

let wired = false;
const dirty = new Set<number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
/** Noted before the core stood — replayed in order once it does. */
const early: Array<[string, boolean]> = [];

/**
 * Hält dieses Gerät die Bytes von `mediaId`? Gerufen vom Speicher-Punkt
 * (`chat-media.ts`) und vom Byte-Transport, wenn eine Anfrage zeigt, dass ein
 * gemeldetes Medium hier nicht mehr liegt.
 */
export function noteMediaHolding(mediaId: string, held: boolean): void {
  if (!cardsReady()) {
    // 5788: replayed as one write — one note each rewrote the whole store.
    if (early.push([mediaId, held]) === 1) void whenCards().then(() => noteMediaHoldings(early.splice(0).map(([id, h]) => ({ id, held: h }))));
    return;
  }
  const { bucket } = act<{ bucket: number | null }>({ op: "note", me: ownDeviceId(), id: mediaId, held });
  // Nur was wirklich liegt, wird gemeldet (P16) — der Kern sagt den Eimer nur dann.
  if (bucket === null) return;
  dirty.add(bucket);
  scheduleFlush();
}

/**
 * 5441: many notes at once (the start reconcile) — the core writes the store
 * once instead of once per medium (667 notes were 152 MB of writes and a
 * 5.7-s block at page load).
 */
export function noteMediaHoldings(notes: Array<{ id: string; held: boolean }>): void {
  if (!notes.length) return;
  if (!cardsReady()) {
    void whenCards().then(() => noteMediaHoldings(notes));
    return;
  }
  const { buckets } = act<{ buckets: number[] }>({ op: "noteMany", me: ownDeviceId(), notes });
  if (!buckets.length) return;
  for (const b of buckets) dirty.add(b);
  scheduleFlush();
}

/** Notes from the media stores' listeners, waiting for the end of this task. */
const soon: Array<{ id: string; held: boolean }> = [];

/**
 * 5788: the media stores' listener — their sweeps tell one note per medium in
 * a loop (an orphan sweep at start: 241 notes, each a whole rewrite of the
 * store, 34 MB and an 8-s block at page load). Gathered until the end of the
 * running task and written by the core in one go, in their order.
 */
export function noteMediaHoldingSoon(mediaId: string, held: boolean): void {
  if (soon.push({ id: mediaId, held }) === 1) queueMicrotask(() => noteMediaHoldings(soon.splice(0)));
}

function scheduleFlush(): void {
  if (!wired || flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; flushMediaHolders(); }, holderNumbers().flushMs);
  (flushTimer as { unref?: () => void }).unref?.();
}

/** Geänderte eigene Eimer an die Geschwister geben (sofort). */
export function flushMediaHolders(): void {
  if (!wired) return;
  const me = ownDeviceId();
  if (!me) return;
  const buckets = [...dirty];
  dirty.clear();
  for (const item of JSON.parse(ask<string>({ q: "own", me, buckets })) as MediaHolderBucket[]) syncUpsert(POT_MEDIA_HOLDER, item);
}

// ── Leseseite ─────────────────────────────────────────────────────────────────

/**
 * Welche Geräte melden die Bytes von `mediaId`? Ohne dieses Gerät, und nur
 * Geräte, die laut Konto-Roster zum Konto gehören. Ein leerer Roster (noch nie
 * abgeglichen) nennt niemanden — lieber nichts versprechen als ein fremdes Gerät.
 * Before the core stands: nobody, for the same reason.
 */
export function mediaHoldersOf(mediaId: string): string[] {
  const roster = getAccountRoster().map((d) => d.deviceId).filter((d): d is string => typeof d === "string");
  return queryCardOr<string[], string[]>(CoreCard.Cloud, { holders: { q: "holdersOf", me: ownDeviceId(), id: mediaId, roster } }, []);
}

// ── Anmeldung am Verteiler ────────────────────────────────────────────────────

const itemText = (item: unknown): string | null => (item === undefined || item === null ? null : JSON.stringify(item) ?? null);

export const mediaHolderPot: SyncPotSpec<MediaHolderBucket> = {
  pot: POT_MEDIA_HOLDER,
  idOf: (item) => ask<string>({ q: "idOf", item: itemText(item) }),
  updatedAtOf: (item) => item?.updatedAt ?? "",
  accept: (item) => ask<boolean>({ q: "accept", item: itemText(item) }),
  applyUpsert: (raw) => {
    // Was DIESES Gerät hält, weiß es selbst — der Kern nimmt eigene Eimer nie zurück.
    if (!act<boolean>({ op: "upsert", me: ownDeviceId(), item: itemText(raw) })) return false;
    try { window.dispatchEvent(new CustomEvent(MEDIA_HOLDERS_CHANGED_EVENT)); } catch { /* Node */ }
    return true;
  },
  applyRemove: (id) => act<boolean>({ op: "remove", id }),
  readState: () => JSON.parse(ask<string>({ q: "state" })) as MediaHolderBucket[],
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
  if (!cardsReady()) await whenCards();
  // 5441: gathered in plan order, written by the core in one go.
  const notes: Array<{ id: string; held: boolean }> = [];
  for (const step of mediaHolderReconcilePlan(me, present, attachments)) {
    if (step.act === "drop") { notes.push({ id: step.id, held: false }); continue; }
    // Im Anhang-Speicher liegt nur, was ganz da ist — kein Spiegelbild, kein Rest.
    if (step.act === "hold") { notes.push({ id: step.id, held: true }); continue; }
    try {
      const media = await getChatMedia(step.id);
      if (holdsOriginal(media)) notes.push({ id: step.id, held: true });
    } catch { /* nächster Start */ }
  }
  noteMediaHoldings(notes);
}

/**
 * What the reconcile does, in its order: own claims the stores no longer hold
 * go (`drop`); what the stores hold and is not claimed is claimed — at once
 * from the attachment store (`hold`), after a look at the bytes from the chat
 * media store (`check`). The plan is the core's.
 */
export function mediaHolderReconcilePlan(
  me: string,
  present: Set<string>,
  attachments: Set<string>,
): Array<{ id: string; act: "drop" | "hold" | "check" }> {
  const plan = ask<Array<{ id: string; act: "drop" | "hold" | "check" }>>({ q: "reconcilePlan", me, present: [...present], attachments: [...attachments] });
  return plan.map(({ id, act }) => ({ id, act }));
}

/** 3835bm: wired once the cards module stands (the pot is the core's). */
export function initMediaHolderSync(): void {
  if (wired) return;
  wired = true;
  setChatMediaHoldingListener(noteMediaHoldingSoon);
  setAttachmentHoldingListener(noteMediaHoldingSoon);
  void whenCards().then(() => {
    registerSyncPot(mediaHolderPot);
    if (dirty.size) scheduleFlush();
  });
  const t = setTimeout(() => { void reconcileMediaHolders(); }, holderNumbers().reconcileMs);
  (t as { unref?: () => void }).unref?.();
}
