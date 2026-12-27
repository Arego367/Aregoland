import { clearTombstone, exportTombstones } from '@/app/lib/device-sync-tombstones';

/**
 * 5341b: the deletion notes live 180 days (`transport/sync/tombstones.rs`),
 * and only the delivery pots have a count cap. The test loop makes and
 * deletes a vault card, a password entry, a calendar label and a recipe every
 * round, and each delete leaves a note: on kind2 (Linux, WebKit's 5 MiB store
 * counts two bytes a character) about 1,100 notes per pot filled the store
 * until cooking, booking, absence, vault and diary refused their writes
 * (5339, 5347, 5348).
 *
 * So in the test loop a note of these pots lives one day, not 180. A day is
 * long enough for every own device of a test role to take the deletion; what
 * a scenario deleted cannot come back to it afterwards. Only these pots (the
 * scenarios' own), only while the test loop runs — the store bundle never
 * runs it, and a real person's notes are never touched.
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
];

/**
 * 5371: the partner half deletes a partner's revoked test invitation
 * (5369a, `deleteRevokedInvitation`), and that leaves a note in pot
 * `cal_invitation` — ~1,270 old invitations on kind2 alone. That pot also
 * holds a real person's invitations, so only the notes of calendar.invite's
 * events go: their ids start with {@link SCENARIO_INVITATION_PREFIX}.
 */
export const SCENARIO_INVITATION_POT = 'cal_invitation';
export const SCENARIO_INVITATION_PREFIX = 'testlauf-';

/** How long a scenario pot's note stays in the test loop. */
export const SCENARIO_NOTE_KEEP_MS = 24 * 60 * 60 * 1000;

/** At most once in this time — the test loop calls it after every scenario. */
const TIDY_EVERY_MS = 10 * 60 * 1000;
let lastTidyAt = 0;

/** Does this note belong to the test loop? */
function isScenarioNote(pot: string, id: string): boolean {
  if (pot === SCENARIO_INVITATION_POT) return id.startsWith(SCENARIO_INVITATION_PREFIX);
  return SCENARIO_NOTE_POTS.includes(pot);
}

/**
 * Drops the scenario pots' notes older than {@link SCENARIO_NOTE_KEEP_MS},
 * and the test invitations' notes of pot `cal_invitation` (5371).
 * Returns how many went (0 when it ran within the last ten minutes).
 */
export function tidyTestNotes(now: number = Date.now()): number {
  if (now - lastTidyAt < TIDY_EVERY_MS) return 0;
  lastTidyAt = now;
  const cutoff = now - SCENARIO_NOTE_KEEP_MS;
  let gone = 0;
  try {
    const bundle = exportTombstones([...SCENARIO_NOTE_POTS, SCENARIO_INVITATION_POT]);
    for (const [pot, set] of Object.entries(bundle)) {
      for (const [id, at] of Object.entries(set)) {
        if (!(at < cutoff) || !isScenarioNote(pot, id)) continue;
        clearTombstone(pot, id);
        gone++;
      }
    }
  } catch {
    // The core not ready yet: the next scenario tries again.
    lastTidyAt = 0;
  }
  return gone;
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
