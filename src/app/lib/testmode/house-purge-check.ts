/**
 * 7012 (card 6 6.98) — a house that is cleared from this device leaves nothing
 * of itself, and another house keeps everything, run by `house.purge`.
 *
 * Made-up houses (made-up-house.ts) nobody else knows: `GONE` is cleared,
 * `KEPT` stays listed, `UNKNOWN` is neither listed nor cleared. Each gets one
 * record in every store below. Nothing is sent. A new store that keeps
 * something per house gets its line here together with its line in the core's
 * tables (`core/src/cards/house/purge.rs`).
 */
import { DELETED_SPACES_KEY, allowSpaceAgain, purgeSpaceData, sweepClearedHouses } from '@/app/lib/space-purge';
import { loadRoomTaskOwn, setRoomTaskOwn } from '@/app/lib/room-tasks';
import { dropLocal, movedLocalKey, readLocal, readLocalList, writeLocal } from '@/app/lib/local-store';
import { cacheEpochSecret, forgetEpochSecretsForSpaces, loadEpochSecret } from '@/app/lib/mls/cloud-exporter-cache';
import { cacheDelegation, forgetDelegationsForSpaces, loadDelegation } from '@/app/lib/space-cloud-delegation-cache';
import type { DelegationGrant } from '@/app/lib/space-cloud-delegation';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';

const GONE = 'testlauf-raeumen-weg';
const KEPT = 'testlauf-raeumen-bleibt';
const UNKNOWN = 'testlauf-raeumen-unbekannt';
const ALL = [GONE, KEPT, UNKNOWN];
const TASK = 'testlauf-aufgabe';
const GRANTEE = 'testlauf-geraet';
const EPOCH = 1;

/** Stores with the house id at the end of their key. */
const KEYS = [
  'aregoland_room_tasks_', 'aregoland_room_task_comments_', 'aregoland_room_task_templates_', 'aregoland_room_task_tombstones_',
  'aregoland_page_reports_', 'aregoland_calendar_feed_moved_', 'aregoland_draft:space-post-title:', 'aregoland_draft:space-post-text:',
];
/** Stores that are one object by house id. */
const MAPS = ['aregoland_space_heartbeats', 'aregoland_space_heartbeat_listing', 'aregoland_fsk_heartbeats', 'aregoland_fsk_floor_seen'];
/** Stores that are a list of records naming their house. */
const LISTS = [
  'aregoland_timetable_entries', 'aregoland_child_schedule_configs', 'aregoland_school_holidays', 'aregoland_space_continue_pending',
  'aregoland_space_wishes', 'aregoland_space_wish_points', 'aregoland_space_wish_comments', 'aregoland_space_wish_ballots',
  'aregoland_space_wish_verdicts', 'aregoland_space_wish_hides', 'aregoland_space_wish_rules', 'aregoland_space_wish_reports',
  'aregoland_space_wish_decisions', 'aregoland_space_wish_locks', 'aregoland_space_wish_lock_notes', 'aregoland_space_wish_nodes',
];
/** What purges knew before 7012: the sweep at start leaves these to the purge. */
const KNOWN_BEFORE = ['aregoland_space_heartbeats', 'aregoland_timetable_entries'];

interface Row { id?: string; spaceId?: string }
const mapOf = (key: string): Record<string, unknown> => {
  const v: unknown = JSON.parse(readLocal(key) ?? '{}');
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
};
const write = (key: string, text: string) => {
  if (!writeLocal(movedLocalKey(key), text)) throw new Error(`${key} ließ sich nicht schreiben`);
};

async function lay(house: string): Promise<void> {
  const at = new Date().toISOString();
  setRoomTaskOwn(house, TASK, { listId: 'testlauf-liste' });
  for (const prefix of KEYS) write(prefix + house, '[]');
  for (const key of MAPS) write(key, JSON.stringify({ ...mapOf(key), [house]: at }));
  for (const key of LISTS) write(key, JSON.stringify([...readLocalList<Row>(key), { id: `testlauf-${house}`, spaceId: house, updatedAt: at }]));
  await cacheEpochSecret({ spaceId: house, epoch: EPOCH, exporterSecret: new Uint8Array(32), ciphersuiteName: 'testlauf' });
  await cacheDelegation({ v: 1, space_id: house, grantee_device_id: GRANTEE, issued_at: Date.now(), expires_at: Date.now() + 60_000 } as unknown as DelegationGrant);
}

/** The stores that still hold something of `house`. */
async function held(house: string): Promise<string[]> {
  const out: string[] = [];
  if (Object.keys(loadRoomTaskOwn(house)).length > 0 || readLocal(`aregoland_room_task_own_${house}`) !== null) out.push('aregoland_room_task_own_');
  for (const prefix of KEYS) if (readLocal(prefix + house) !== null) out.push(prefix);
  for (const key of MAPS) if (house in mapOf(key)) out.push(key);
  for (const key of LISTS) if (readLocalList<Row>(key).some((r) => r?.spaceId === house)) out.push(key);
  if (await loadEpochSecret(house, EPOCH)) out.push('aregoland-mls-exporter-cache');
  if (await loadDelegation(house, GRANTEE)) out.push('aregoland-space-cloud-delegations');
  return out;
}

const COUNT = 1 + KEYS.length + MAPS.length + LISTS.length + 2;

async function whole(house: string, who: string): Promise<void> {
  const n = (await held(house)).length;
  if (n !== COUNT) throw new Error(`${who} hat nur noch ${n} von ${COUNT} Ablagen`);
}

async function tidy(): Promise<void> {
  for (const house of ALL) {
    dropLocal(`aregoland_room_task_own_${house}`);
    for (const prefix of KEYS) dropLocal(prefix + house);
    dropMadeUpHouse(house);
    allowSpaceAgain(house);
  }
  for (const key of MAPS) {
    const map = mapOf(key);
    const rest = Object.fromEntries(Object.entries(map).filter(([id]) => !ALL.includes(id)));
    if (Object.keys(rest).length !== Object.keys(map).length) write(key, JSON.stringify(rest));
  }
  for (const key of LISTS) {
    const list = readLocalList<Row>(key);
    const rest = list.filter((r) => !ALL.includes(r?.spaceId ?? ''));
    if (rest.length !== list.length) write(key, JSON.stringify(rest));
  }
  await forgetEpochSecretsForSpaces(ALL);
  await forgetDelegationsForSpaces(ALL);
}

export interface PurgeProbe { me: string; done(): Promise<void> }

export async function purgeOpen(me: string): Promise<PurgeProbe> {
  await tidy();
  return { me, done: tidy };
}

/** Clearing one house takes its record out of every store and no other house's. */
export async function clearedWhole(p: PurgeProbe): Promise<void> {
  for (const id of [GONE, KEPT]) layMadeUpHouse({ id, me: p.me, role: 'member' });
  for (const id of ALL) await lay(id);
  for (const id of ALL) await whole(id, `das Prüf-Haus ${id} vor dem Räumen`);
  await purgeSpaceData(GONE);
  const left = await held(GONE);
  if (left.length > 0) throw new Error(`nach dem Räumen liegt noch etwas vom Haus in: ${left.join(', ')}`);
  await whole(KEPT, 'das andere Haus');
  await whole(UNKNOWN, 'das unbekannte Haus');
}

/** What an older version left of a cleared house goes at the next start; an unknown house keeps its records. */
export async function leftoverGoes(): Promise<void> {
  if (!readLocalList<string>(DELETED_SPACES_KEY).includes(GONE)) throw new Error('das geräumte Haus steht nicht im Wiederanlege-Schutz');
  await lay(GONE);
  await sweepClearedHouses();
  const left = (await held(GONE)).filter((key) => !KNOWN_BEFORE.includes(key));
  if (left.length > 0) throw new Error(`das Aufräumen beim Start ließ liegen: ${left.join(', ')}`);
  await whole(KEPT, 'das andere Haus');
  await whole(UNKNOWN, 'das unbekannte Haus');
}
