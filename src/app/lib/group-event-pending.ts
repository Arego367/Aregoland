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
import { tryingEnded, type AckId } from "@/app/lib/delivery-pipeline";
import { writeLocal, readLocal, dropLocal, listLocalKeys, localKeyFamily, localStorageKeys } from "@/app/lib/local-store";

const PENDING_PREFIX = 'aregoland_group_event_pending_';
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Gruppen-Ereignisse an Mitglieder.",
});
const LEGACY_PREFIX = 'aregoland_group_invite_pending_';

/**
 * Derselbe Schlüssel-ANFANG für `storage-watch-keys.ts` (1950): scheitert das
 * Parken am vollen Speicher, ist das Ereignis weder zugestellt noch gemerkt —
 * und der Mensch sieht die Absage dort, wo sie gilt (**P14**). Bis 1950 stand
 * diese Warteschlange als einzige der Gruppen-Warteschlangen nicht in der
 * Liste, obwohl an ihr die EINLADUNG hängt.
 */
export const GROUP_EVENT_PENDING_PREFIX = PENDING_PREFIX;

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
  ensureMigrated();
  let state: PendingGroupEventState = "none";
  // 2950e: through the shelf door — a queue whose parking hit a full storage
  // lies only on the shelf, and it is waiting all the same.
  for (const storageKey of listLocalKeys(PENDING_PREFIX)) {
    const roomId = storageKey.slice(PENDING_PREFIX.length);
    for (const q of loadGroupEventPending(roomId)) {
      if (q.evt.groupId !== groupId || q.evt.action !== action) continue;
      if (tryingEnded(receiptOf(q).triesUntil, now)) return "stopped";
      state = "trying";
    }
  }
  return state;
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
  switch (evt.action) {
    case 'group_announce': return `announce:${evt.groupId}`;
    case 'meta_updated': return `meta:${evt.groupId}`;
    case 'member_added': return `member_added:${evt.groupId}:${evt.member?.deviceId ?? ''}`;
    case 'member_removed': return `member_removed:${evt.groupId}:${evt.memberDeviceId ?? ''}`;
    case 'left': return `left:${evt.groupId}`;
  }
}

/**
 * Ob ein bereits wartender Eintrag `q` durch das frischere Event `evt`
 * überholt ist und aus der Queue muss — beim Queuen eines neuen Events
 * ({@link addGroupEventPending}); `evt` ist das frischere und verdrängt Älteres.
 * Seit 1758m merkt die Zustell-Tür JEDEN Empfänger vorab vor, das Räumen
 * überholter Einträge geschieht darum für jedes Ziel genau hier (vorher
 * zusätzlich nach erfolgreicher Live-Zustellung).
 *
 * - gleiche Event-Art (+ Mitglied) → reines Dedupe.
 * - `peerDeviceId` (nur beim Queuen bekannt) und `evt` entfernt genau diesen
 *   Room-Peer → seine ganze Gruppen-Historie ist hinfällig.
 * - `group_announce` trägt den vollen aktuellen Gruppen-Stand (Meta +
 *   Mitgliederliste) → verdrängt alle älteren Events dieser Gruppe AUSSER
 *   einem `member_removed`, dessen Mitglied die Liste nicht mehr führt
 *   (2950e: die Einladung entfernt beim Empfänger niemanden).
 * - Mitglieds-Event (added/removed) → verdrängt das Gegen-Event desselben
 *   Mitglieds (added↔removed), damit die Queue nicht einen veralteten Stand
 *   nachspielt.
 */
function isSuperseded(q: PendingGroupEvent, evt: P2PGroupEvent, peerDeviceId?: string): boolean {
  if (q.key === groupEventKey(evt)) return true;
  if (q.evt.groupId !== evt.groupId) return false;
  if (peerDeviceId && evt.action === 'member_removed' && evt.memberDeviceId === peerDeviceId) return true;
  if (evt.action === 'group_announce') {
    // 2950e: an announce never REMOVES anybody at a receiver who knows the
    // group (it only adds) — a waiting `member_removed` stays in front of it,
    // unless the announce names that member again (taken back in meanwhile).
    if (q.evt.action === 'member_removed') {
      const removed = q.evt.memberDeviceId;
      return (evt.members ?? []).some((m) => m.deviceId === removed);
    }
    return true;
  }
  const memberId = evt.action === 'member_added' ? evt.member?.deviceId
    : evt.action === 'member_removed' ? evt.memberDeviceId
    : undefined;
  if (memberId) {
    if (q.evt.action === 'member_added' && q.evt.member?.deviceId === memberId) return true;
    if (q.evt.action === 'member_removed' && q.evt.memberDeviceId === memberId) return true;
  }
  return false;
}

/** Alte Einladungs-Outbox (Schlüssel-Format ist kompatibel) einmalig umziehen. */
let migrated = false;
function ensureMigrated(): void {
  if (migrated) return;
  migrated = true;
  try {
    for (const storageKey of localStorageKeys()) {
      if (!storageKey.startsWith(LEGACY_PREFIX)) continue;
      const roomId = storageKey.slice(LEGACY_PREFIX.length);
      // 2117: the old key goes only once the queue REALLY lies under the new
      // one. Otherwise it stays, and the next start tries again.
      if (readLocal(PENDING_PREFIX + roomId) === null
          && !writeLocal(pendingKey(roomId), readLocal(storageKey) ?? '[]')) continue;
      dropLocal(storageKey);
    }
  } catch { /* storage nicht verfügbar */ }
}

export function loadGroupEventPending(roomId: string): PendingGroupEvent[] {
  ensureMigrated();
  try {
    // 2943: through the shelf door, and only a list counts — a stored "null"
    // or object would make every caller's `.filter` throw.
    const parsed: unknown = JSON.parse(readLocal(PENDING_PREFIX + roomId) ?? '[]');
    return Array.isArray(parsed)
      ? (parsed as PendingGroupEvent[]).filter((q) => !!q && typeof q === 'object' && typeof q.key === 'string')
      : [];
  } catch {
    return [];
  }
}

/**
 * Event für einen nicht erreichten Peer parken. `peerDeviceId` ist das Gerät
 * hinter `roomId`. Das neue Event ist das frischere: alle älteren wartenden
 * Einträge, die es überholt (siehe {@link isSuperseded}), fliegen raus, bevor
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
  const queue: PendingGroupEvent[] = loadGroupEventPending(roomId).filter((q) => !isSuperseded(q, evt, peerDeviceId));
  // 1758m: `ack` is the receipt id the door minted for this member (`null` when
  // the member does not acknowledge timeline events). The event itself is stored
  // without it — the id travels in the packet, the marks stay here.
  const { _ob: _dropOb, ...bare } = evt;
  void _dropOb;
  queue.push(stampReceipt({ key: groupEventKey(evt), evt: bare as P2PGroupEvent }, "group-timeline", ack));
  const stored = writeLocal(pendingKey(roomId), JSON.stringify(queue));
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
  let stored = true;
  // 2950e: `dropLocal` also takes a shelved copy — `removeItem` left it there,
  // and the drained queue came back as a ghost on the next flush.
  if (items.length === 0) dropLocal(PENDING_PREFIX + roomId);
  else stored = writeLocal(pendingKey(roomId), JSON.stringify(items));
  announcePending();
  return stored;
}

/** 2943: `false` = the entry still stands (the write failed) — it will be sent again. */
export function removeGroupEventPending(roomId: string, key: string): boolean {
  ensureMigrated();
  const remaining = loadGroupEventPending(roomId).filter((q) => q.key !== key);
  let ok = true;
  if (remaining.length === 0) dropLocal(PENDING_PREFIX + roomId);
  else ok = writeLocal(pendingKey(roomId), JSON.stringify(remaining));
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
  ensureMigrated();
  // Erst die Schlüssel sammeln, dann schreiben — über `length`/`key(i)`, weil
  // das der Weg ist, der auf JEDEM Speicher trägt (`Object.keys` liefert bei
  // einer Speicher-Attrappe die Methoden statt der Einträge, und dann liefe die
  // Schleife leer und diese Räumung stillschweigend ins Nichts). Gesammelt wird
  // vorab, weil ein `removeItem` mitten im Index-Lauf die folgenden Plätze
  // verschiebt und Einträge überspringt.
  // 2950e: `listLocalKeys` (a snapshot, shelf included) and `dropLocal` — a
  // queue that only lay on the shelf kept its ghost `group_announce` after a
  // leave or a move and delivered it at the next connect.
  for (const storageKey of listLocalKeys(PENDING_PREFIX)) {
    const roomId = storageKey.slice(PENDING_PREFIX.length);
    const remaining = loadGroupEventPending(roomId).filter((q) => q.evt.groupId !== groupId);
    if (remaining.length === 0) dropLocal(storageKey);
    else writeLocal(pendingKey(roomId), JSON.stringify(remaining));
  }
  announcePending();
}
