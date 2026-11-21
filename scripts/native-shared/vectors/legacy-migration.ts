/**
 * The one-time renames and clean-ups at the app's start (4928h, card 4 part
 * `legacy`): written by the web's own `legacy-storage-migration.ts`, imported
 * afresh over each stored stand —
 *
 *   * the guardians' approval key renamed (2117: the old key goes only once
 *     the value really lies under the new one; 2943: a new key only on the
 *     store's shelf is written again);
 *   * the identity's German members renamed (`ist_kind` → `is_child`,
 *     `verwalter` → `guardians`), written only when one was there; text that
 *     is no JSON object changes nothing;
 *   * the old chat backgrounds swept once (the marker says it ran; a refused
 *     marker means the sweep goes again);
 *   * the keys nobody reads any more removed.
 *
 * Each run records the stand it started from and the whole store afterwards. Since 4928h the decisions are
 * the core's; the committed file is the web's behaviour from before
 * (`core/tests/vectors_legacy_migration.rs`).
 */
import { installEnv } from './env';

type Stand = { name: string; store: Record<string, string>; refuse?: string[]; shelve?: Record<string, string> };

const ID = (o: unknown) => JSON.stringify(o);

const STANDS: Stand[] = [
  { name: 'empty', store: {} },
  { name: 'approved moved', store: { aregoland_verwalter_approved: '["g1"]' } },
  { name: 'approved new lies', store: { aregoland_verwalter_approved: '["old"]', aregoland_guardian_approved: '["new"]' } },
  { name: 'approved refused', store: { aregoland_verwalter_approved: '["g1"]' }, refuse: ['aregoland_guardian_approved'] },
  { name: 'approved new only on shelf', store: { aregoland_verwalter_approved: '["g1"]' }, shelve: { aregoland_guardian_approved: '["shelf"]' } },
  { name: 'approved new on shelf, room again', store: { aregoland_verwalter_approved: '["g1"]' }, shelve: { aregoland_guardian_approved: '["shelf"]' }, refuse: [] },
  { name: 'approved empty text', store: { aregoland_verwalter_approved: '' } },
  { name: 'identity both', store: { aregoland_identity: ID({ deviceId: 'd1', ist_kind: true, displayName: 'Kim', verwalter: ['g1'] }) } },
  { name: 'identity is_child there', store: { aregoland_identity: ID({ is_child: false, deviceId: 'd1', ist_kind: true }) } },
  { name: 'identity guardians there', store: { aregoland_identity: ID({ guardians: ['x'], verwalter: null, deviceId: 'd1' }) } },
  { name: 'identity clean', store: { aregoland_identity: ID({ deviceId: 'd1', is_child: true }) } },
  { name: 'identity unicode', store: { aregoland_identity: '{"displayName":"J\\u00fcrgen \\ud83d\\ude00","ist_kind":1,"n":1e21,"m":-0,"x":0.1}' } },
  { name: 'identity numeric keys', store: { aregoland_identity: '{"b":1,"2":"zwei","1":"eins","ist_kind":"ja"}' } },
  { name: 'identity array', store: { aregoland_identity: '[1,2]' } },
  { name: 'identity number', store: { aregoland_identity: '5' } },
  { name: 'identity null', store: { aregoland_identity: 'null' } },
  { name: 'identity broken', store: { aregoland_identity: '{"ist_kind":' } },
  { name: 'identity broken with approved', store: { aregoland_identity: 'kaputt', aregoland_verwalter_approved: '["g1"]' } },
  { name: 'identity refused', store: { aregoland_identity: ID({ ist_kind: true }) }, refuse: ['aregoland_identity'] },
  { name: 'chat backgrounds', store: { aregoland_chatbg_r1: 'blue', aregoland_chatbg_r2: 'x', aregoland_chatbgx: 'stays?', other: '1' } },
  { name: 'chat backgrounds swept', store: { aregoland_chatbg_r1: 'blue', aregoland_legacy_chatbg_swept: '1' } },
  { name: 'chat backgrounds marker other', store: { aregoland_chatbg_r1: 'blue', aregoland_legacy_chatbg_swept: 'ja' } },
  { name: 'chat backgrounds marker refused', store: { aregoland_chatbg_r1: 'blue' }, refuse: ['aregoland_legacy_chatbg_swept'] },
  {
    name: 'dead keys',
    store: {
      aregoland_contact_verifications: '{}', aregoland_official_tiles: '[]', aregoland_parent_fsk_inbox: '[]',
      aregoland_child_decision_log: '[]', aregoland_child_calendar_log: '[]', aregoland_child_in_space: '{}',
      aregoland_kind_in_raum: '{}', aregoland_is_child_backfill_done: '1', aregoland_keep: 'bleibt',
    },
  },
];

export async function build() {
  const env = installEnv('legacy-migration-vectors-4928');
  const realError = console.error;
  const realWarn = console.warn;
  const realSet = Storage.prototype.setItem;
  const refused = new Set<string>();
  Storage.prototype.setItem = function (k: string, v: string) {
    if (refused.has(k)) throw new DOMException('full', 'QuotaExceededError');
    return realSet.call(this, k, v);
  };
  try {
    console.error = () => {};
    console.warn = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const ls = await import('../../../src/app/lib/local-store');
    const runs = [];
    let n = 0;
    for (const stand of STANDS) {
      refused.clear();
      localStorage.clear();
      ls.resetLocalWriteState();
      for (const [k, v] of Object.entries(stand.store)) localStorage.setItem(k, v);
      if (stand.shelve) {
        // A value the store refused earlier: it lies on the shelf only.
        for (const [k, v] of Object.entries(stand.shelve)) {
          refused.add(k);
          ls.writeLocal(ls.movedLocalKey(k), v);
        }
      }
      if (stand.refuse) {
        refused.clear();
        for (const k of stand.refuse) refused.add(k);
      }
      n += 1;
      await import(`../../../src/app/lib/legacy-storage-migration.ts?run=${n}`);
      refused.clear();
      const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).sort();
      runs.push({ name: stand.name, given: stand, store: Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])) });
      // Nothing of this stand stays on the shelf for the next one.
      for (const k of Object.keys(stand.shelve ?? {})) ls.dropLocal(k);
      ls.resetLocalWriteState();
    }
    return { about: 'the one-time renames and clean-ups at the app\'s start (4928h, card 4 part `legacy`)', runs };
  } finally {
    Storage.prototype.setItem = realSet;
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const by = (name: string) => doc.runs.find((r) => r.name === name)!.store as Record<string, string | null>;
  if (!by('approved moved').aregoland_guardian_approved) bad.push('legacy-migration: the approval key was not moved');
  if (!('aregoland_verwalter_approved' in by('approved refused'))) bad.push('legacy-migration: a refused move dropped the old key');
  if (!String(by('identity both').aregoland_identity).includes('is_child')) bad.push('legacy-migration: the identity was not renamed');
  return bad;
}
