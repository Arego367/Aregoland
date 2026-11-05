/**
 * Gruppen-Event-Outbox pro Peer-Room.
 *
 * Verallgemeinerung der früheren Einladungs-Outbox (`group-invite-pending`):
 * ALLE Gruppen-Lifecycle-Events (`group_announce`, `member_added`,
 * `member_removed`, `meta_updated`, `left`) werden bei nicht erreichten
 * Mitgliedern (offline oder fail-closed geblockte Leitung) hier pro Ziel-Room
 * geparkt und beim nächsten gemeinsamen Online-Fenster nachgereicht (Flush
 * beim `connected`-Status, siehe use-p2p-handlers.ts; ein inhaltsfreier
 * Weck-Ruf bringt den Empfänger online). Eiserne Regel: nichts davon liegt
 * je auf dem Server — die Events warten lokal beim Sender.
 *
 * Dedupe: ein Eintrag je Event-Art (+ betroffenem Mitglied); ein frischeres
 * Event ersetzt das ältere und rückt ans Queue-Ende. So bleibt die relative
 * Reihenfolge der jeweils letzten Fassungen erhalten und der Empfänger landet
 * beim Abspielen der Queue im korrekten Endzustand (z.B. add→remove→add).
 */

import type { P2PGroupEvent } from './p2p-manager';
import { receiptOf, stampReceipt } from "@/app/lib/circle-receipts";
import { type AckId } from "@/app/lib/delivery-pipeline";
import { readLocalList, dropLocal, localKeyFamily, localStorageKeys } from "@/app/lib/local-store";
import { houseRoles, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";
import { circleQueueRooms, loadCircleQueue, moveLegacyCircleQueue, writeCircleQueue } from "@/app/lib/circle-pot";

// 4013e (N2, 3642s): the queue's rules — the key, what a fresher event
// supersedes, which entries count, clearing a key or a group, whether
// something still waits — run in the core (`core/src/cards/house/room_pending.rs`,
// part `roles`). 4348: the queue lies in the travelling pot (`circle-pot.ts`,
// queue `timeline`), so every own device may deliver it: the core gets each
// line's list and answers the list to lay; it reads and writes no store.
// Here stay the stamp (card 11's receipts), which lines hold a queue, the
// change event and the old queues' move.
const RULES: HouseSyncRules = {
  triesUntil: (item: unknown) => receiptOf(item).triesUntil ?? null,
};

function wire(args: Record<string, unknown>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)]));
}

/** The lines (pair rooms) of THIS device that hold a queue — from the pot. */
export function listGroupEventPendingRooms(): string[] {
  return circleQueueRooms("timeline");
}

/** One line's list as the pot holds it — the core picks the entries that count. */
function lineQueue(roomId: string): unknown[] {
  return loadCircleQueue<unknown>(roomId, "timeline");
}

const PENDING_PREFIX = 'aregoland_group_event_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für Gruppen-Ereignisse an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
const LEGACY_PREFIX = 'aregoland_group_invite_pending_';

/**
 * Feuert, wenn sich an einer dieser Warteschlangen etwas ändert. Daran hängt
 * die Auskunft „noch unterwegs" beim Absender (`group-invite-status.ts`): sie
 * ist aus der Warteschlange abgelesen und muss mit ihr wechseln, sonst stünde
 * „unterwegs", nachdem längst zugestellt wurde (**P16**).
 */
export const GROUP_EVENT_PENDING_EVENT = 'aregoland-group-event-pending-changed';

function announcePending(): void {
  try { window.dispatchEvent(new CustomEvent(GROUP_EVENT_PENDING_EVENT)); } catch { /* SSR / no DOM */ }
}

/**
 * Was in den Warteschlangen dieses Geräts noch für diese Gruppe liegt:
 *
 *  - `none`    — nichts dieser Art wartet mehr.
 *  - `trying`  — es wartet, und es wird noch versucht.
 *  - `stopped` — es wartet, aber das Versuchen ist vorbei (`triesUntil`).
 *
 * Die eine Frage, aus der beim Absender „noch unterwegs" wird. Sie liest die
 * Warteschlangen selbst und führt keinen zweiten Stand daneben — ein Zähler,
 * den jemand nachhalten müsste, wäre die nächste Stelle, die auseinanderläuft
 * (**A22**).
 *
 * **`stopped` SCHLÄGT `trying`, und das ist der ganze Zweck der Unterscheidung**
 * (2038). Ein Eintrag, dessen Frist abgelaufen oder dessen Deckel erreicht ist,
 * bleibt in der Warteschlange liegen — das ist Absicht (`flushReceiptQueue`
 * überspringt ihn, `circle-receipts.ts`). Wer nur fragt, OB etwas liegt, hält
 * genau diesen Eintrag für eine laufende Sendung und sagt „unterwegs" über
 * etwas, das niemand mehr versucht (**P16**). Liegt für EINE Leitung nichts
 * mehr an, ist die Sendung nicht mehr unterwegs — dass für andere noch versucht
 * wird, macht sie nicht vollständig (dieselbe Richtung wie `lost` schlägt
 * `on-the-way` in `group-invite-status.ts`).
 *
 * Die Frist steht am Eintrag und wird hier nur GELESEN. Gesetzt wird sie beim
 * Vormerken (`stampReceipt`) und beendet vom Deckel der Zeile; welcher von
 * beiden es war, lässt sich hinterher nicht ablesen und geht auch niemanden
 * etwas an (**P9**).
 */
export type PendingGroupEventState = "none" | "trying" | "stopped";

export function pendingGroupEventState(
  groupId: string,
  action: P2PGroupEvent['action'],
  now: number = Date.now(),
): PendingGroupEventState {
  // 2950e: a queue whose parking hit a full storage lies only on the shelf,
  // and it is waiting all the same — the pot reads it from there.
  const queues = listGroupEventPendingRooms().map(lineQueue);
  return houseRoles<PendingGroupEventState>('groupEventsState', wire({ groupId, action, now, queues }), RULES);
}

/**
 * 4348: the event as THIS device sends a waiting entry — under its own device
 * id, with the entry's receipt id. The queue travels to my other devices, and
 * the member binds the sender exactly to the line it came over (its step (1));
 * a sister device sending the author's id would be refused there. Who may do
 * what is read by account on the far side (`isSenderAccountProven`), so my
 * other device stands for the same person — as the Kreis text since 4347.
 * On the device that wrote it the id is its own already.
 */
export function groupEventForSend(item: PendingGroupEvent, myDeviceId: string, ob: string | null): P2PGroupEvent {
  return { ...item.evt, senderDeviceId: myDeviceId, ...(ob ? { _ob: ob } : {}) };
}

export interface PendingGroupEvent {
  /** Stabiler Dedupe-/Entfern-Schlüssel (siehe {@link groupEventKey}). */
  key: string;
  evt: P2PGroupEvent;
}

/**
 * Ein Eintrag je Event-Art und Gruppe — bei mitglieds-bezogenen Events
 * zusätzlich je betroffenem Mitglied. `left` betrifft immer den Sender selbst,
 * die Gruppe reicht als Schlüssel.
 */
export function groupEventKey(evt: P2PGroupEvent): string {
  return houseRoles<string>('groupEventKey', wire({ evt }));
}

/*
 * Ob ein wartender Eintrag durch ein frischeres Event überholt ist (im Kern):
 * gleiche Event-Art (+ Mitglied) → Dedupe; wird genau der Room-Peer entfernt,
 * ist seine Gruppen-Historie hinfällig; ein `group_announce` verdrängt alle
 * älteren Events der Gruppe außer einem `member_removed`, dessen Mitglied es
 * nicht mehr nennt (2950e); ein Mitglieds-Event verdrängt das Gegen-Event
 * desselben Mitglieds.
 */

/**
 * 4348: the old device-local queues into the pot — once, at start
 * (`circle-receipt-queues.ts`): the queue per line (`aregoland_group_event_pending_<line>`)
 * and the invitation queue before it (`aregoland_group_invite_pending_<line>`,
 * the same entry format). An old key goes only once its entries lie in the
 * pot (2117); a line this account cannot name stays.
 */
export function moveLegacyGroupEventPending(): number {
  let moved = 0;
  try {
    for (const storageKey of localStorageKeys()) {
      if (!storageKey.startsWith(LEGACY_PREFIX)) continue;
      const roomId = storageKey.slice(LEGACY_PREFIX.length);
      const old = readLocalList<unknown>(storageKey).filter((x) => !!x && typeof x === "object" && !Array.isArray(x));
      if (old.length && !writeCircleQueue(roomId, "timeline", "group-timeline", [...lineQueue(roomId), ...old])) continue;
      dropLocal(storageKey);
      moved += old.length;
    }
  } catch { /* storage nicht verfügbar */ }
  return moved + moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "timeline", "group-timeline");
}

export function loadGroupEventPending(roomId: string): PendingGroupEvent[] {
  // 2943: only entries with a text key count (the core's rule).
  return houseRoles<PendingGroupEvent[]>('groupEventsAsLoaded', wire({ queue: lineQueue(roomId) }));
}

/**
 * Event für einen nicht erreichten Peer parken. `peerDeviceId` ist das Gerät
 * hinter `roomId`. Das neue Event ist das frischere: alle älteren wartenden
 * Einträge, die es überholt (Regeln im Kern, `room_pending.rs`), fliegen raus, bevor
 * es ans Queue-Ende rückt — u.a.:
 * - wird genau dieser Room-Peer entfernt, ist seine ganze Gruppen-Historie
 *   hinfällig (ein nie zugestelltes `group_announce` würde ihm sonst erst eine
 *   Gruppe anlegen, aus der ihn das `member_removed` gleich wieder wirft);
 * - ein neues `group_announce`/`member_added` räumt ein älteres gequeutes
 *   `member_removed` desselben Mitglieds (Rauswurf + sofortiges Wieder-
 *   Hinzufügen, während der Peer offline ist), damit die Queue nicht erst den
 *   veralteten Rauswurf nachspielt.
 *
 * Liefert, ob das Parken WIRKLICH gelungen ist (1414s). Der volle Speicher
 * lehnt den Schreibvorgang ab (`writeLocal`), und dann ist das Ereignis weder
 * zugestellt noch gemerkt — ein Aufrufer, der das nicht liest, hält einen
 * stillen Verlust für eine Zustellung (**P16**). Wer eine Zusage daran hängt,
 * muss den Rückgabewert auswerten; die reine Best-effort-Zustellung darf ihn
 * weiter ignorieren.
 */
export function addGroupEventPending(roomId: string, peerDeviceId: string, evt: P2PGroupEvent, ack: AckId = null): boolean {
  // 1758m: `ack` is the receipt id the door minted for this member (`null` when
  // the member does not acknowledge timeline events). The event itself is stored
  // without it — the id travels in the packet, the marks stay here.
  const { _ob: _dropOb, ...bare } = evt;
  void _dropOb;
  const item = stampReceipt({ key: groupEventKey(evt), evt: bare as P2PGroupEvent }, "group-timeline", ack);
  const next = houseRoles<unknown[]>('groupEventsParked', wire({ queue: lineQueue(roomId), peer: peerDeviceId, evt, item }));
  const stored = writeCircleQueue(roomId, "timeline", "group-timeline", next);
  if (stored) announcePending();
  return stored;
}

/**
 * 1758m: write the whole queue of one line — the one writer the receipt
 * operations (`circle-receipt-queues.ts`) need. Built THERE and not here: this
 * module sits in an import cycle with the delivery door, and constructing the
 * operations at load time would call into a module that is not evaluated yet.
 */
export function writeGroupEventPending(roomId: string, items: PendingGroupEvent[]): boolean {
  const stored = writeCircleQueue(roomId, "timeline", "group-timeline", items);
  announcePending();
  return stored;
}

/** 2943: `false` = the entry still stands (the write failed) — it will be sent again. */
export function removeGroupEventPending(roomId: string, key: string): boolean {
  const kept = houseRoles<unknown[]>('groupEventsWithoutKey', wire({ queue: lineQueue(roomId), key }));
  const ok = writeCircleQueue(roomId, "timeline", "group-timeline", kept);
  announcePending();
  return ok;
}

/**
 * 541a: Alle noch wartenden Events einer Gruppe aus sämtlichen Room-Outboxen
 * entfernen — beim Verlassen/Auflösen der Gruppe, damit kein Mitglied, das
 * dabei offline war, beim nächsten Connect eine Geister-Einladung oder ein
 * Geister-Update in eine längst verlassene Gruppe bekommt. Läuft VOR dem
 * Einreihen der `left`-Events (die entstehen erst nach dem Sende-Versuch),
 * der Austritt selbst wird also weiterhin nachgereicht.
 */
export function removeGroupEventPendingForGroup(groupId: string): void {
  for (const roomId of listGroupEventPendingRooms()) {
    const queue = lineQueue(roomId);
    const kept = houseRoles<unknown[]>('groupEventsWithoutGroup', wire({ queue, groupId }));
    if (kept.length !== queue.length) writeCircleQueue(roomId, "timeline", "group-timeline", kept);
  }
  announcePending();
}
