/**
 * Backup collect and apply vectors (N2, 3835ay, card 10): which local keys a
 * backup takes and which a restore may write back, written by the web app's
 * own functions in `cloud-backup-engine.ts`:
 *
 *   * the sources: every category's keys and prefixes, the account anchors;
 *     what this device backs up at all (`backedUpStorageKeys`);
 *   * collecting a category from a store (keys present, keys under a prefix,
 *     nothing when none is there);
 *   * the restore's allow-list: which keys a package may carry
 *     (`isRestorableBackupKey`) and what `applyCategory` does with each —
 *     written, refused by the store, dropped (never-keys, the account anchors
 *     outside the `account` package, anything this device does not back up),
 *     or left alone (an account anchor already in place);
 *   * the local manifest from the upload state.
 *
 * Since 3835ay these rules are the core's
 * (`core/src/cards/cloud/backup_sources.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_cloud_backup_collect.rs`).
 */
import { installEnv } from './env';

const CATEGORIES = ['account', 'profile', 'people', 'calendar', 'tasks', 'spaces', 'world', 'settings', 'cloudFiles', 'kreis', 'diary', 'passwords', 'pocketMoney', 'chats', 'spaceChats', 'chatMedia', 'spaceChatMedia', 'unknown'];

/** A key-value store as the engine sees it (the vectors' stand-in). */
function store(entries: Array<[string, string | null]>, refuse: string[] = []) {
  const map = new Map(entries.filter(([, v]) => v !== null) as Array<[string, string]>);
  const writes: string[] = [];
  return {
    map, writes,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: unknown, v: string) => { const name = String(k); writes.push(name); if (refuse.includes(name)) return false; map.set(name, v); return true; },
    keys: () => [...map.keys()],
  };
}

const STORE: Array<[string, string | null]> = [
  ['aregoland_contacts', '[1]'], ['aregoland_blocked', ''], ['aregoland_msg_room1', 'a'], ['other', 'x'], ['aregoland_msg_', 'b'],
  ['aregoland_chats', 'c'], ['aregoland_msg_room2', 'd'], ['aregoland_profile', 'p'], ['aregoland_identity', 'id'], ['aregoland_al_id', 'al'],
  ['xaregoland_msg_room3', 'e'], ['aregoland_calendar_events', 'cal'],
];

const KEYS = [
  'aregoland_contacts', 'aregoland_msg_x', 'aregoland_msg_', 'aregoland_ms', 'aregoland_account_secret', 'aregoland_fsk', 'aregoland_contact_device_rosters',
  'aregoland_identity', 'aregoland_eudi_hash', 'aregoland_al_id', 'aregoland_cloud_index_replicas', 'aregoland_pocket_money_pending_x', 'aregoland_chatbg_x',
  'aregoland_space_chats', 'aregoland_unknown', 'Aregoland_contacts', '', 'aregoland_contacts ',
];

export async function build() {
  const env = installEnv('cloud-backup-collect-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const e = await import('../../../src/app/lib/cloud-backup-engine');
    const sources = CATEGORIES.map((c) => ({ category: c, ret: JSON.stringify(e.backupSourceOf(c)) }));
    const backedUp = JSON.stringify(e.backedUpStorageKeys());
    const collects = CATEGORIES.map((c) => {
      const src = e.backupSourceOf(c);
      return { category: c, ret: src ? JSON.stringify(e.collectCategory(store(STORE) as never, src as never)) : null };
    });
    const restorable = KEYS.map((k) => ({ key: k, ret: e.isRestorableBackupKey(k) }));
    const payload: Record<string, unknown> = {
      aregoland_contacts: '[2]', aregoland_msg_room9: { t: 1 }, aregoland_account_secret: 's', aregoland_fsk: '16',
      aregoland_contact_device_rosters: '{}', aregoland_identity: 'other-id', aregoland_eudi_hash: 'h', aregoland_al_id: 'al2',
      aregoland_unknown: 'u', other: 'o', __aregoland_backup_meta: { v: 1 }, aregoland_calendar_events: 5, aregoland_profile: null,
      aregoland_cloud_index_replicas: '[]', aregoland_space_chats: 'sc',
    };
    const applies = [];
    for (const [name, allow, refuse] of [['account', true, []], ['category', false, []], ['account, store refuses', true, ['aregoland_eudi_hash', 'aregoland_contacts']]] as Array<[string, boolean, string[]]>) {
      const st = store(STORE, refuse);
      const ret = e.applyCategory(st as never, payload, { allowAccountKeys: allow });
      applies.push({ name, allow, refuse, ret: JSON.stringify(ret), writes: st.writes, after: JSON.stringify([...st.map]) });
    }
    const manifests = [
      null, 'kaputt', '{}', JSON.stringify({ people: { hash: 'h', changeTs: '2026-10-21T12:00:00.000Z', storageKey: 'Aregoland/Menschen/people.QUMtREVWLTAwMDE.bkv1' }, calendar: { hash: 'h', changeTs: 'x', storageKey: 'kaputt' }, tasks: { hash: 'h' }, chats: null }),
    ].map((raw) => ({ raw, ret: JSON.stringify(e.getLocalBackupManifest(store(raw === null ? [] : [['aregoland_cloud_backup_upload_state', raw]]) as never, 'AC-FALLBACK')) }));
    return { about: 'what a backup collects and what a restore may write back (3835ay, card 10)', store: JSON.stringify(STORE), payload: JSON.stringify(payload), sources, backedUp, collects, restorable, applies, manifests };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (doc.restorable.some((r) => r.key === 'aregoland_account_secret' && r.ret)) bad.push('cloud-backup-collect: the account secret is restorable');
  return bad;
}
