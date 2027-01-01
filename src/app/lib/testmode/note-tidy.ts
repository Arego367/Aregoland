import { readLocal } from '@/app/lib/local-store';
import { clearTombstone, exportTombstones, type TombstoneBundle } from '@/app/lib/device-sync-tombstones';

/**
 * 5341b: the deletion notes live 180 days (`transport/sync/tombstones.rs`),
 * and only the delivery pots have a count cap. The test loop makes and
 * deletes a vault card, a password entry, a calendar label and a recipe every
 * round, and each delete leaves a note: on kind2 (Linux, WebKit's 5 MiB store
 * counts two bytes a character) about 1,100 notes per pot filled the store
 * until cooking, booking, absence, vault and diary refused their writes
 * (5339, 5347, 5348).
 *
 * So in the test loop a note of these pots lives one day, not 180. Only while
 * the test loop runs — the store bundle never runs it, and a real person's
 * notes are never touched. 6943h: and never before every own device and every
 * Nest has taken the deletion ({@link deletionsNotTaken}).
 */
export const SCENARIO_NOTE_POTS: readonly string[] = [
  'vault_card', 'password_entry', 'cal_label', 'recipe',
  // 6425: the elternteil iPhone (WebKit, 5 MiB) refused the diary entry and a
  // new house when full; the cooking, diary and world rounds' notes had piled
  // up there too (meal_plan 1179, diary_entry 680, world_filter 680, world_seen 679).
  'meal_plan', 'diary_entry', 'world_filter', 'world_seen',
  // 6897: the task, list and „Meine Welt" scenarios make and delete these every
  // round; on the full elternteil iPhone 1,381 / 588 / 787 notes lay there.
  'task', 'task_list', 'world_list',
  // 6943h: their ids do not say that a scenario made them.
  'removed_device', 'cloudidx_file', 'cloudidx_folder',
];

/** 6943h: what a scenario makes up starts with this, in every pot (`testlauf-papierkorb-haus:…`). */
export const SCENARIO_ID_PREFIX = 'testlauf-';

/**
 * 6943h: notes about what went between two test accounts. They also hold off a
 * copy the other side hands over again, which it may do for eight days.
 */
export const EXCHANGED_NOTE_POTS: readonly string[] = ['chat_message', 'sending_ledger', 'mls_welcome_pending'];

/** The delivery notes have an end of their own (14 days, 1,500 — the core's `tombstones.rs`). */
const ENDED_BY_CORE: readonly string[] = ['delivery_order', 'delivery_intro'];

/** How long a scenario pot's note stays in the test loop. */
export const SCENARIO_NOTE_KEEP_MS = 24 * 60 * 60 * 1000;
export const EXCHANGED_NOTE_KEEP_MS = 14 * SCENARIO_NOTE_KEEP_MS;
/** Every other note on a test device: real test houses, contacts, invitations. */
export const OTHER_NOTE_KEEP_MS = 30 * SCENARIO_NOTE_KEEP_MS;

/** At most once in this time — the test loop calls it after every scenario. */
const TIDY_EVERY_MS = 10 * 60 * 1000;
let lastTidyAt = 0;

/** How long this note stays in the test loop (ms); null = the core ends it. */
export function testNoteKeepMs(pot: string, id: string): number | null {
  if (ENDED_BY_CORE.includes(pot)) return null;
  if (EXCHANGED_NOTE_POTS.includes(pot)) return EXCHANGED_NOTE_KEEP_MS;
  return SCENARIO_NOTE_POTS.includes(pot) || id.startsWith(SCENARIO_ID_PREFIX) ? SCENARIO_NOTE_KEEP_MS : OTHER_NOTE_KEEP_MS;
}

/**
 * 6943h: the notes whose time is over. `held` = those of them an own device has
 * not taken yet: dropped now, its older copy would bring the entry back.
 */
export function outlivedTestNotes(bundle: TombstoneBundle, now: number, notTaken: (pot: string, id: string) => boolean): { drop: [string, string][]; held: number } {
  const drop: [string, string][] = [];
  let held = 0;
  for (const [pot, set] of Object.entries(bundle)) {
    for (const [id, at] of Object.entries(set)) {
      const keep = testNoteKeepMs(pot, id);
      if (keep === null || !(at < now - keep)) continue;
      if (notTaken(pot, id)) held++; else drop.push([pot, id]);
    }
  }
  return { drop, held };
}

/** Every note this device holds: the pots as stored (at most seconds behind), their notes from the core. */
function allNotes(): TombstoneBundle {
  return exportTombstones(Object.keys(JSON.parse(readLocal('aregoland_sync_tombstones') ?? '{}') as object));
}

/**
 * 6943h: which deletions an own device may not know yet. A linked device proves
 * it with what it asks for, a Nest with the mark of the last push it confirmed.
 * Anyone without a proof holds every note.
 */
async function deletionsNotTaken(): Promise<(pot: string, id: string) => boolean> {
  // Loaded late: the big lib cycle (3421).
  const [{ entriesNotTakenBy, entryName }, { loadOwnLinkedDeviceIds }, { getNestByteTransport }] = await Promise.all([
    import('@/app/lib/sync-engine'), import('@/app/lib/device-sync'), import('@/app/lib/nest/nest-byte-transport'),
  ]);
  const nests = getNestByteTransport().getEndpoints();
  const pushed = JSON.parse(readLocal('aregoland_nest_sync_pushed') ?? '{}') as Record<string, unknown>;
  const marks = nests.map((n) => {
    const mark = pushed[n.deviceId ? `${n.url}#${n.deviceId}` : n.url];
    return typeof mark === 'number' ? mark : null;
  });
  const isNest = new Set(nests.map((n) => n.deviceId));
  const open = entriesNotTakenBy(loadOwnLinkedDeviceIds().filter((d) => !isNest.has(d)), marks);
  return (pot, id) => open === null || open.has(entryName(pot, id));
}

/**
 * Drops the notes that outlived their time in the test loop
 * ({@link testNoteKeepMs}). Returns how many went and how many wait for an own
 * device; null when it ran within the last ten minutes or could not.
 */
export async function tidyTestNotes(now: number = Date.now()): Promise<{ gone: number; held: number } | null> {
  if (now - lastTidyAt < TIDY_EVERY_MS) return null;
  lastTidyAt = now;
  try {
    const { drop, held } = outlivedTestNotes(allNotes(), now, await deletionsNotTaken());
    for (const [pot, id] of drop) clearTombstone(pot, id);
    return { gone: drop.length, held };
  } catch {
    // The core not ready yet: the next scenario tries again.
    lastTidyAt = 0;
    return null;
  }
}

/** 6943: messages a conversation keeps in the test loop, and from how many on it is cut. */
export const TEST_HISTORY_KEEP = 200;
const TEST_HISTORY_CUT_FROM = 250;

/**
 * 6943: the test devices write to each other all day, so every conversation
 * between them runs to the app's cap of 500 messages: on the elternteil iPhone
 * 15 of them held 698,000 of the store's 2,621,440 characters. In the test loop
 * the newest {@link TEST_HISTORY_KEEP} stay. Only while the loop runs, only
 * here (not mirrored to the own devices); a person's history is never cut.
 * Returns how many messages went.
 */
export async function tidyTestHistories(): Promise<number> {
  // Loaded late, as the queue below.
  const { listHistoryRoomIds, loadHistory, saveHistory } = await import('@/app/lib/chats');
  let gone = 0;
  for (const room of listHistoryRoomIds()) {
    const all = loadHistory(room);
    if (all.length < TEST_HISTORY_CUT_FROM) continue;
    saveHistory(room, all.slice(-TEST_HISTORY_KEEP), { mirror: false });
    gone += all.length - TEST_HISTORY_KEEP;
  }
  return gone;
}

/** Only for checks: forget when it last ran. */
export function resetTestNoteTidy(): void {
  lastTidyAt = 0;
}

/**
 * 5744: the scenarios' made-up people and devices start with this
 * (`tm-cu-bene`). A real device id is hex only (`auth/device-id.ts`), so no
 * real target ever carries it.
 */
export const MADE_UP_PREFIX = 'tm-';

/** An order a scenario left for a made-up device. */
export interface MadeUpOrder {
  target: string;
  kind: string | null;
  queuedAt: string;
}

/**
 * 5744: a scenario that hands a made-up device to a store that sends (a list
 * with made-up viewers, deleted) parks a real delivery order for it — and a
 * made-up device never acknowledges. `family.group-catch-up` did that every
 * round: ~45 list revokes a day stood on every test device, each trying for
 * eight days. The test loop sweeps every order to a made-up device after each
 * scenario and returns the ones queued since `since` (the scenario's start),
 * so the scenario that made them goes red instead of the queue filling
 * silently. Only while the test loop runs; a real target is never touched.
 */
export async function sweepMadeUpOrders(since: number): Promise<MadeUpOrder[]> {
  // Loaded late: the queue sits in the big lib cycle (3421).
  const { loadOrders, removeOrders, targetDevice, targetsWithOrders } = await import('@/app/lib/delivery-queue');
  const young: MadeUpOrder[] = [];
  for (const target of targetsWithOrders()) {
    if (!targetDevice(target).startsWith(MADE_UP_PREFIX)) continue;
    const orders = loadOrders(target);
    if (!orders.length) continue;
    removeOrders(target, orders.map((o) => o.receipt));
    for (const o of orders) {
      const at = Date.parse(o.queuedAt);
      if (!(at < since)) young.push({ target, kind: o.kind, queuedAt: o.queuedAt });
    }
  }
  return young;
}

/** The red a scenario gets for the orders it left (5744); null when none. */
export function madeUpOrdersError(left: readonly MadeUpOrder[]): string | null {
  if (!left.length) return null;
  const kinds = [...new Set(left.map((o) => `${o.kind ?? 'none'} → ${o.target}`))].slice(0, 4).join(', ');
  return `left ${left.length} delivery order(s) to made-up devices: ${kinds}`;
}
