/**
 * Profile merge vectors (cover 4455 piece 5459; card 2 3301 H5/H5a/H5c/H5d):
 * written by the web app's own code before these rules ran on the core —
 *
 *   * the key classes (`identities/profile-merge-plan.ts` `classifyStandKey`):
 *     every key the classes name, their prefixes, the sync engine's deletion
 *     notes, and keys no class names;
 *   * the structural union (`unionValues`): lists keyed by an id (the id
 *     field each list is keyed by, the newer item by its stamp, equal items,
 *     items without a stamp merged inside), lists without an id, maps, plain
 *     values (a conflict), broken JSON, `null`, JavaScript's member order and
 *     the `__proto__` member;
 *   * a stand merged into the one view (`identities/profile-merge.ts`
 *     `mergeStand`): an orphan stand of the main identity merged plainly; a
 *     separated profile's relations converted to its identity (contacts with
 *     their categories, 1:1 chat rows, the Kreis rows waiting for the shared
 *     part, requests, declined requests, waiting contact jobs, delivery
 *     orders, the sending ledger, the asked-notes, mutes, call log and notes
 *     re-keyed, blocks unioned, the rest kept aside), its Häuser bound, its
 *     shared items (its own shopping list, invitations told whom they came
 *     to), its own state and settings kept aside; a stand that waits (no
 *     identity, no device), the device from the key store, a second run,
 *     broken stands, a full store.
 *
 * Every merge step records what the adapter hands the core first (`in`, read
 * with the same web readers just before the call: the stand's keys, its
 * identity and Häuser, the key store's device, whether the identity is
 * listed, the chat rows there are, the contact categories, the time) and the
 * web's answer `ret` (the report), with the store as `readLocal` reads it
 * before (`before`) and after (`view`). Since 5459 the two files are adapters
 * over the core, so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_profile_merge.rs`).
 */
import { type Scenario, type Step, give, iso, j, play, text, withRig, T0, DAY } from './people';

/** Every key the classes name (without `aregoland_`), and some they do not. */
const NAMED = `
  aregoland. account_ al_id al_id_forced allow_links app_lock app_setting_at_ auto_upload_cellular background
  backup_cloud_access backup_cloud_access_at battery_exemption_asked blocked blocked_labels booking_requests
  booking_templates bring_lists budget_config budget_ledger calendar_alt_proposals_inbox calendar_birthdays
  calendar_block_types calendar_conflict_dismissals calendar_days_config calendar_duration_presets
  calendar_event_defaults calendar_events calendar_invitations calendar_labels calendar_layers
  calendar_proposals_inbox calendar_proposals_outbox calendar_time_blocks call_diag call_grants call_log
  calls_seen chats child_ child_guardian_state child_settings cloud_backup_ cloud_folder_secrets
  cloud_index_files cloud_index_folders cloud_index_providers cloud_index_replicas cloud_index_settings
  cloud_index_tags cloud_index_versions contact_categories contact_categories_at contact_notes contact_outbox
  contact_request_policy contact_requests contact_requests_declined contacts contact_status cooking_settings
  cost_expenses cost_settlements dark_mode dashboard_ day_collapse_default day_layout day_widget_filter
  delivery_queue desktop_auto_check desktop_auto_install device_ device_seal_key device_trusted diag_
  diary_entries diary_me dia_wants diary_settings elected_main_device eudi_hash eudi_recovery_deposited
  eudi_recovery_proof eudi_recovery_source family_rewards family_round food_offers fsk group_area_config
  group_area_hidden group_area_order group_guardian_admitted group_members group_meta group_settings
  group_timetable guardian_ guardian_approved guardian_locks header_appearance identity identity_link_staged
  identity_quarantine language last_contact last_contact_locked last_notification_tid last_spot
  linked_children link_safety local_signal_bundle meal_plan meal_suggestions media_holders
  menschen_active_tab menschen_tabs mls_handshake_keypackage mls_handshake_pool mls_threshold moments
  muted_chats nest_ nest_endpoints nest_placements nest_signed_origins network_helper notif_content
  notifications onboarding_done own_device_name own_device_profile own_profile_sync_at pairing_offers parent_
  passwords pinboard pocket_money_config pocket_money_ledger pocket_money_requests polls post_reset_notice
  privacy_consent privacy_visibility profile profile_deleted_at profile_self_meta profile_updated_at
  push_triggers quiet_hours recipes reject_templates reminder_ removed_devices restore_ reward_config
  security_lock self_lock arego land_sending_ledger session_token shopping_items shopping_members
  shopping_pantry space_al_id_forced start_screen storage support_tickets suspended_devices sync_
  sync_tombstones task_lists tasks theme theme_profiles timetable_entries timetable_packed timetable_week
  transfer_priority transfer_rate unknown_call_policy unknown_policy unlock_secret unlock_secret_at
  vault_cards vault_filter_menu vault_filters vault_passkeys weather_active weather_locations weather_removed
  world_filters world_lists world_seen world_settings
`;
const KEY_NAMES = NAMED.split(/\s+/).filter(Boolean).map((k) => (k.startsWith('aregoland.') ? k : `aregoland_${k}`));
const ODD_KEYS = [
  'aregoland_sync_tombstones', 'aregoland_sync_x', 'aregoland_account_key', 'aregoland_device_x', 'aregoland_cloud_backup_at',
  'aregoland_nest_x', 'aregoland_restore_x', 'aregoland_reminder_x', 'aregoland_app_lockx', 'aregoland_child_x', 'aregoland_guardian_x',
  'aregoland_parent_x', 'aregoland_diag_x', 'aregoland_call_diagx', 'aregoland_storagex', 'aregoland.x', 'aregoland_app_setting_at_theme',
  'aregoland_dashboard_x', 'aregoland_weather_activex', 'aregoland_spaces', 'aregoland_msg_a:b', 'aregoland_x', '', 'Aregoland_contacts',
  'aregoland_contacts ', 'aregoland_contactsx', 'aregoland', 'aregoland_', 'aregoland_weather_locationsx', 'aregoland_shopping_items_id_p',
];

const ID = 'profile-P';
const DEV = 'AC-BBBB-1111-2222-3333-4444-6666';
const ME = 'AC-AAAA-1111-2222-3333-4444-5555';
const X = 'AC-CCCC-1111-2222-3333-4444-7777';
const Y = 'AC-DDDD-1111-2222-3333-4444-8888';
const Z = 'AC-EEEE-1111-2222-3333-4444-9999';
const JWK = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };
const T = iso(T0 - 100 * DAY);
const T1 = iso(T0 - 50 * DAY);
const pair = (a: string, b: string) => [a, b].sort().join(':');
const ALL = ['identity', 'relation', 'setting', 'shared', 'own', 'union'];

const raw = (v: unknown) => (v === null ? null : typeof v === 'string' ? v : j(v));
const seed = (key: string, value: unknown): Step => ({ op: 'seed', key, value: raw(value) });
const S = (key: string, value: unknown, id = ID): Step => seed(`__p_${id}__${key}`, value);
const merge = (over: Record<string, unknown> = {}): Step => ({ op: 'merge', id: ID, separated: true, classes: ALL, ...over });

const REGISTRY = (id = ID, dev = DEV): Step[] => [
  seed('aregoland_identities', [{ id, deviceIds: [dev], alId: 'AL-PIA', nickname: 'Pia', avatar: null, createdAt: T, hidden: false, updatedAt: T, leftAt: null }]),
  seed(`aregoland_identity_keys_${id}`, { identityId: id, deviceId: dev, publicKeyJwk: JWK, privateKeyJwk: { ...JWK, d: 'dd' }, eudiHash: 'h', profileRoot: dev, accountSecret: null }),
];
const PAGE: Step[] = [
  seed('aregoland_identity', { deviceId: ME, displayName: 'Anna', publicKeyJwk: JWK }),
  seed('aregoland_contacts', [{ deviceId: X, displayName: 'Xaver (Anna)', publicKeyJwk: JWK, addedAt: T }]),
  seed('aregoland_chats', [{ id: X, name: 'Xaver (Anna)', avatarUrl: '', isGroup: false, lastMessage: 'hi Anna', time: '', sortKey: 1, unreadCount: 0, roomId: pair(ME, X) }]),
  seed('aregoland_spaces', [{ id: 'space-M', name: 'Main-Haus', founderId: ME, members: [] }]),
  seed('aregoland_theme', 'light'),
];

// ── the key classes ─────────────────────────────────────────────────────────

const CLASSIFY: Scenario = {
  name: 'the key classes',
  steps: [...KEY_NAMES, ...ODD_KEYS].map((key) => ({ op: 'classify', key })),
};

// ── the structural union ────────────────────────────────────────────────────

const U = (main: unknown, stand: unknown): Step => ({ op: 'union', main: raw(main), stand: raw(stand) });
const UNION: Scenario = {
  name: 'the structural union',
  steps: [
    U(null, [1]), U(null, 'kaputt'), U('[1]', '[1]'), U('kaputt', '[1]'), U('[1]', 'kaputt'), U('', '[1]'),
    // Lists keyed by an id.
    U([{ id: 'a', v: 1 }], [{ id: 'a', v: 1 }, { id: 'b', v: 2 }]),
    U([{ id: 'a', v: 1, updatedAt: 5 }], [{ id: 'a', v: 2, updatedAt: 6 }]),
    U([{ id: 'a', v: 1, updatedAt: 6 }], [{ id: 'a', v: 2, updatedAt: 5 }]),
    U([{ id: 'a', v: 1, updatedAt: 6 }], [{ id: 'a', v: 2, updatedAt: 6 }]),
    U([{ id: 'a', v: 1, changedAt: T }], [{ id: 'a', v: 2, changedAt: T1 }]),
    U([{ id: 'a', v: 1, at: T1 }], [{ id: 'a', v: 2, at: T }]),
    U([{ id: 'a', v: 1, ts: 1 }], [{ id: 'a', v: 2, createdAt: T }]),
    U([{ id: 'a', v: 1, updatedAt: 'kein Datum', at: 3 }], [{ id: 'a', v: 2, updatedAt: 'nie', ts: 4 }]),
    U([{ id: 'a', v: 1, updatedAt: '2026-10-01' }], [{ id: 'a', v: 2, updatedAt: '2026-10-02T10:00:00+02:00' }]),
    U([{ id: 'a', v: 1, updatedAt: '2026-10-02T09:00Z' }], [{ id: 'a', v: 2, updatedAt: '2026-10-02T10:00:00.5+02:00' }]),
    U([{ id: 'a', v: 1, updatedAt: 1 }], [{ id: 'a', v: 2 }]),
    U([{ id: 'a', v: 1, n: { x: 1 } }], [{ id: 'a', v: 2, n: { y: 2 }, w: 3 }]),
    U([{ id: 'a', list: [1, 2] }], [{ id: 'a', list: [2, 3] }]),
    U([{ id: 'a' }], [{ id: 'b' }, { id: 'b', v: 1 }, { id: 'a', v: null }]),
    U([{ deviceId: 'd1', id: 5 }], [{ deviceId: 'd2', id: 'x' }]),
    U([{ id: '', spaceId: 's1' }], [{ id: 'x', spaceId: 's2' }]),
    U([{ roomId: 'r', channelId: 'c' }], [{ channelId: 'c2', groupId: 'g' }]),
    U([{ eventId: 'e', taskId: 't' }], [{ taskId: 't', key: 'k' }]),
    U([{ key: 'k', v: 1 }], [{ key: 'k', v: 2 }]),
    U([{ msgId: 'm' }], [{ msgId: 'm', v: 1 }]),
    U([{ target: 't' }], [{ target: 't', v: 1 }]),
    U([{ name: 'a' }], [{ name: 'b' }, { name: 'a' }]),
    U([{ id: 'a' }, 1], [{ id: 'a' }, 2, 1]),
    U([{ id: 'a' }, null], [{ id: 'b' }]),
    U([[1], [2]], [[2], [3]]),
    U([], [{ id: 'a' }]), U([], []), U([{ id: 'a' }], []),
    U(['x', 'y'], ['y', 'z', 'z']),
    // Maps and plain values.
    U({ a: 1, b: { c: 1 } }, { b: { c: 1, d: 2 }, e: 3 }),
    U({ a: 1 }, { a: 2 }), U({ a: { b: 1 } }, { a: { b: 2 } }), U({ a: null }, { a: 2 }), U({ a: 1 }, { a: null }),
    U({ a: [1] }, { a: { 0: 1 } }), U({ b: 1 }, { 2: 1, a: 2, 1: 3 }), U('{"a":1,"a":2}', '{"b":1,"a":3}'),
    U([1], { a: 1 }), U({ a: 1 }, [1]), U('1', '2'), U('true', ' true'), U('1.0', '1'), U('-0', '0'), U('1e21', '2'),
    U('"x"', '"y"'), U('null', '[1]'), U('[1]', 'null'), U('"\\ud800"', '"\\udc00"'), U('{"a":"\\ud800"}', '{"b":"\\u00e9"}'),
    // JavaScript's `__proto__`.
    U('{}', '{"__proto__":{"a":1}}'), U('{"__proto__":1}', '{"__proto__":2}'), U('{"a":1}', '{"__proto__":5}'),
    U('{"a":1}', '{"__proto__":null}'), U('{"a":1}', '{"__proto__":[1]}'), U('{"a":1}', '{"__proto__":{"__proto__":"x"}}'),
    U('{"a":1}', '{"__proto__":{"__proto__":{"b":1}}}'), U('[{"id":"a"}]', '[{"id":"a","__proto__":{"x":1}}]'),
  ],
};

// ── a stand merged ──────────────────────────────────────────────────────────

const ORPHAN: Scenario = {
  name: 'an orphan stand of the main identity',
  steps: [
    ...PAGE,
    seed(`aregoland_profile_kept_${ID}`, { aregoland_old: 'x' }),
    S('aregoland_identity', { deviceId: DEV, displayName: 'Pia' }),
    S('aregoland_theme', 'dark'),
    S('aregoland_language', 'de'),
    S('aregoland_contacts', [{ deviceId: Y, displayName: 'Yvonne', publicKeyJwk: JWK, addedAt: T }]),
    S('aregoland_tasks', [{ id: 't1', title: 'Brett' }]),
    S('aregoland_calendar_events', [{ id: 'ev1', title: 'Training' }]),
    S('aregoland_spaces', [{ id: 'space-M', name: 'Anders', founderId: ME, members: [] }, { id: 'space-O', name: 'Neu' }]),
    S('aregoland_world_settings', 'kaputt'),
    S('aregoland_recipes', [{ id: 'r1', updatedAt: 3 }]),
    S('aregoland_sync_tombstones', { 'tasks:t9': 5 }),
    merge({ separated: false }),
    merge({ separated: false }),
    S('aregoland_theme', 'blue'),
    S('aregoland_diary_entries', [{ id: 'd1' }]),
    merge({ separated: false, classes: ['own'] }),
    merge({ separated: false, classes: [] }),
    merge({ separated: false, classes: ['setting', 'union'] }),
  ],
};

const RELATIONS: Step[] = [
  S('aregoland_identity', { deviceId: DEV, displayName: 'Pia', publicKeyJwk: JWK }),
  S('aregoland_al_id', 'AL-PIA'),
  S('aregoland_contacts', [
    { deviceId: X, displayName: 'Xaver (Pia)', publicKeyJwk: JWK, addedAt: T1, alId: 'AL-X', accountKeyJwk: JWK, accountKeyCert: 'cert' },
    { deviceId: Y, publicKeyJwk: JWK },
    { deviceId: Z, displayName: 7, publicKeyJwk: JWK, addedAt: 5, alId: '' },
    { deviceId: 'no-key', displayName: 'Ohne' }, null, 'text', { deviceId: 5, publicKeyJwk: JWK },
  ]),
  S('aregoland_contact_categories', { [X]: ['family', 3, 'work'], [Y]: 'friends' }),
  S('aregoland_contact_categories_at', { [X]: 5 }),
  S('aregoland_chats', [
    { id: X, name: 'Xaver (Pia)', avatarUrl: '', isGroup: false, lastMessage: 'hi Pia', time: '10:00', sortKey: 5, unreadCount: 2, roomId: pair(DEV, X) },
    { id: Y, name: null, lastMessage: 3, sortKey: '9', roomId: pair(ME, Y) },
    { id: Z, roomId: 7 },
    { id: 'grp-1', name: 'Kreis', avatarUrl: 'a', isGroup: true, lastMessage: '', time: '', sortKey: 3, unreadCount: 0, roomId: 'grp-1' },
    { id: 'grp-2', isGroup: 1 },
    { name: 'ohne id' }, null, 4,
  ]),
  S('aregoland_contact_requests', [{ deviceId: Z, displayName: 'Zora', publicKeyJwk: JWK, receivedAt: T1 }, { displayName: 'ohne' }, null]),
  S('aregoland_contact_requests_declined', { [Y]: 5, [Z]: 'gestern', 7: 8 }),
  S('aregoland_contact_outbox', [{ kind: 'contact-request', targetDeviceId: Y, queuedAt: 1 }, { kind: 'x' }]),
  S('aregoland_delivery_queue', [{ id: `${X}|r1`, family: 'text', kind: 'message', target: X, receipt: 'r1', order: { text: 'w' }, queuedAt: T1, createdBy: DEV, updatedAt: T1 }]),
  S('aregoland_sending_ledger', 'kaputt'),
  S('aregoland_pairing_offers', { asked: { [X]: 1 } }),
  S('aregoland_muted_chats', [X, 5]),
  S('aregoland_calls_seen', { [X]: 3, 1: 2 }),
  S('aregoland_contact_notes', 7),
  S('aregoland_call_log', [{ contactId: X, at: 1 }, { contactId: 3 }, [1], 'x']),
  S('aregoland_contact_status', { [X]: 'mutual' }),
  S('aregoland_call_grants', [X]),
  S('aregoland_blocked', [Z]),
  S('aregoland_blocked_labels', { [Z]: 'Zora' }),
  S('aregoland_spaces', [{ id: 'space-P', name: 'Schachclub' }, { id: 5 }, null]),
  S('aregoland_space_appearance', { 'space-P': { banner: '#222' } }),
  S(`aregoland_msg_${pair(DEV, X)}`, [{ id: 'm1', text: 'hi Pia' }]),
  S('aregoland_theme', 'dark'),
  S('aregoland_calendar_events', [{ id: 'ev1', title: 'Training' }]),
  S('aregoland_tasks', [{ id: 't1', title: 'Brett holen' }]),
  S('aregoland_shopping_items', [{ id: 'i1', name: 'Milch' }]),
  S('aregoland_shopping_pantry', { a: 1 }),
  S('aregoland_calendar_invitations', [{ id: 'inv1' }, { id: 'inv2', toDeviceId: X }, { id: 'inv3', toDeviceId: '' }, [1], 5, null]),
  S('aregoland_group_members', { 'grp-1': [DEV, X] }),
];

const SEPARATED: Scenario = {
  name: 'a separated profile',
  steps: [
    ...PAGE, ...REGISTRY(),
    seed('aregoland_muted_chats', [Y]),
    seed('aregoland_blocked', [Y]),
    seed('aregoland_calendar_invitations', [{ id: 'inv1', toDeviceId: ME }]),
    seed(`aregoland_shopping_items_id_${ID}`, [{ id: 'i0' }]),
    ...RELATIONS,
    merge(),
    merge(),
  ],
};

const PARTS: Scenario = {
  name: 'a separated profile in parts',
  steps: [
    ...PAGE, ...REGISTRY(),
    ...RELATIONS,
    merge({ classes: ['relation', 'union', 'identity', 'setting'] }),
    merge({ classes: ['own'] }),
    merge({ classes: ['shared'] }),
    merge({ classes: ['relation'] }),
    merge(),
  ],
};

const WAITS: Scenario = {
  name: 'a stand that waits',
  steps: [
    ...PAGE,
    S('aregoland_identity', { deviceId: DEV }),
    S('aregoland_theme', 'dark'),
    merge(),
    S('aregoland_identity', null),
    seed('aregoland_identities', [{ id: ID, deviceIds: [], alId: null, nickname: 'Pia', avatar: null, createdAt: T, hidden: false, updatedAt: T, leftAt: null }]),
    merge(),
    S('aregoland_identity', { deviceId: '' }),
    merge(),
    S('aregoland_identity', { deviceId: null, displayName: 'Pia' }),
    ...REGISTRY(),
    S('aregoland_chats', [{ id: X, roomId: pair(DEV, X) }]),
    merge(),
    S('aregoland_identity', { deviceId: 'AC-OWN' }),
    S('aregoland_chats', [{ id: Y, roomId: pair(DEV, Y) }]),
    S('aregoland_spaces', [{ id: 'space-Q' }]),
    merge({ classes: ['relation'] }),
    merge({ separated: false }),
    merge({ id: 'profile-none' }),
  ],
};

const odd = (name: string, steps: Step[], over: Record<string, unknown> = {}): Scenario => ({ name, steps: [...PAGE, ...REGISTRY(), ...steps, merge(over)] });
const ODD: Scenario[] = [
  odd('a stand identity of null', [S('aregoland_identity', 'null'), S('aregoland_theme', 'dark')]),
  odd('a stand identity that is a number', [S('aregoland_identity', '5'), S('aregoland_theme', 'dark')]),
  odd('a stand identity that is broken', [S('aregoland_identity', '{'), S('aregoland_theme', 'dark')]),
  odd('contacts that are a map', [S('aregoland_contacts', { a: 1 })]),
  odd('contacts that are a text', [S('aregoland_contacts', '"abc"')]),
  odd('contacts of null', [S('aregoland_contacts', 'null')]),
  odd('categories of null', [S('aregoland_contacts', [{ deviceId: X, publicKeyJwk: JWK }]), S('aregoland_contact_categories', 'null')]),
  odd('categories that are a list', [S('aregoland_contacts', [{ deviceId: '0', publicKeyJwk: JWK }, { deviceId: '1', publicKeyJwk: JWK }]), S('aregoland_contact_categories', [['a'], 'b'])]),
  odd('chats of null', [S('aregoland_chats', 'null')]),
  odd('chats that are broken', [S('aregoland_chats', '[')]),
  odd('requests that are a map', [S('aregoland_contact_requests', { deviceId: X })]),
  odd('declined of null', [S('aregoland_contact_requests_declined', 'null')]),
  odd('declined that are a list', [S('aregoland_contact_requests_declined', [5, 'x', 7])]),
  odd('declined that are a text', [S('aregoland_contact_requests_declined', '"ab"')]),
  odd('declined that are broken', [S('aregoland_contact_requests_declined', '{')]),
  odd('the outbox of null', [S('aregoland_contact_outbox', 'null')]),
  odd('invitations that are a map', [S('aregoland_calendar_invitations', { a: 1 })]),
  odd('invitations that are broken', [S('aregoland_calendar_invitations', 'kaputt')]),
  odd('Häuser of null', [S('aregoland_spaces', 'null')]),
  odd('Häuser that are a map', [S('aregoland_spaces', { id: 'x' })]),
  odd('Häuser that are a text', [S('aregoland_spaces', '"x"'), S('aregoland_theme', 'dark')]),
  odd('Häuser not merged now', [S('aregoland_spaces', 'null'), S('aregoland_theme', 'dark')], { classes: ['setting'] }),
  odd('a kept map of null', [seed(`aregoland_profile_kept_${ID}`, 'null'), S('aregoland_theme', 'dark')]),
  odd('a kept map that is a list', [seed(`aregoland_profile_kept_${ID}`, '[1]'), S('aregoland_theme', 'dark')]),
  odd('a kept map that is a number', [seed(`aregoland_profile_kept_${ID}`, '5'), S('aregoland_theme', 'dark')]),
  odd('a kept map that is broken', [seed(`aregoland_profile_kept_${ID}`, '{'), S('aregoland_theme', 'dark'), S('aregoland_al_id', 'AL')]),
  odd('a rekey of a plain value', [S('aregoland_muted_chats', 'true'), S('aregoland_call_log', '"x"'), S('aregoland_calls_seen', 'null')]),
  odd('an orphan with broken lists', [S('aregoland_contacts', '{'), S('aregoland_calendar_invitations', 'null'), S('aregoland_chats', 'null')], { separated: false }),
  odd('a device that is a number', [S('aregoland_identity', '{"deviceId":5}'), S('aregoland_chats', [{ id: X }, { id: Y, roomId: 'r5' }]), S('aregoland_calendar_invitations', [{ id: 'i' }])]),
];

const FULL: Scenario = {
  name: 'a full store',
  steps: [
    ...PAGE, ...REGISTRY(),
    S('aregoland_theme', 'dark'),
    S('aregoland_calendar_events', [{ id: 'ev1' }]),
    S('aregoland_blocked', [Z]),
    { op: 'full', on: true },
    merge(),
    { op: 'full', on: false },
    merge(),
  ],
};

export async function build() {
  return withRig('account-profile-merge-vectors-5459', [], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const plan = await import('../../../src/app/lib/identities/profile-merge-plan');
    const pm = await import('../../../src/app/lib/identities/profile-merge');
    const { getIdentity } = await import('../../../src/app/lib/identities/registry');
    const { readIdentityKeys } = await import('../../../src/app/lib/identities/keys');
    const { loadPersistedChats } = await import('../../../src/app/lib/chats');
    const { readLocal, listLocalKeys } = await import('../../../src/app/lib/local-store');
    const view = () => Object.fromEntries(listLocalKeys('').sort().map((k) => [k, readLocal(k)]));
    const scenarios = await play(rig, [CLASSIFY, UNION, ORPHAN, SEPARATED, PARTS, WAITS, ...ODD, FULL], (step) => {
      if (step.op === 'seed') {
        if (step.value === null) localStorage.removeItem(step.key as string);
        else localStorage.setItem(step.key as string, step.value as string);
        return true;
      }
      if (step.op === 'full') { rig.setFull(step.on === true); return true; }
      return false;
    }, async (step) => {
      switch (step.op) {
        case 'classify': return { ret: text(plan.classifyStandKey(step.key as string)) };
        case 'union': return { ret: text(plan.unionValues(step.main as string | null, step.stand as string)) };
        case 'merge': {
          const id = step.id as string;
          const at = (k: string) => readLocal(`__p_${id}__${k}`);
          let have: string[] = [];
          try { have = loadPersistedChats().map((c) => c.id); } catch { have = []; }
          const input = give({
            keys: pm.standKeyNames(id), separated: step.separated, classes: step.classes, identity: at('aregoland_identity'),
            keysDevice: readIdentityKeys(id)?.deviceId ?? null, known: !!getIdentity(id), spaces: at('aregoland_spaces'),
            have, categories: at('aregoland_contact_categories'), now: iso(Date.now()),
          });
          // Recorded on the step itself, so a merge that throws keeps it too.
          step.before = view();
          const report = await pm.mergeStand(id, { separated: step.separated as boolean, classes: new Set(step.classes as never[]) });
          await new Promise((res) => setTimeout(res, 20));
          return { in: input, ret: text(report), extra: { view: view() } };
        }
        default: throw new Error(`people vectors: no op ${step.op}`);
      }
    });
    return { about: 'the profile merge — the key classes of a put-away stand, the structural union of two stands, a stand merged into the one view (relations converted to its identity, its Häuser bound, shared items, kept aside, what waits) (card 2; cover 4455 piece 5459)', scenarios };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  const has = (op: string, f: (s: Record<string, unknown>) => boolean, what: string) => { if (!steps.some((s) => s.op === op && f(s))) problems.push(`account-profile-merge: ${what}`); };
  const ret = (s: Record<string, unknown>) => (typeof s.ret === 'string' ? JSON.parse(s.ret) as Record<string, unknown> : {});
  for (const c of ALL) has('classify', (s) => s.ret === j(c), `no key of the class ${c}`);
  has('union', (s) => typeof s.ret === 'string' && s.ret.includes('"conflict":true'), 'no union had a conflict');
  has('merge', (s) => ((ret(s).converted as string[] | undefined) ?? []).includes('aregoland_contacts'), 'no contacts were converted');
  has('merge', (s) => ((ret(s).keptAside as string[] | undefined) ?? []).length > 0, 'nothing was kept aside');
  has('merge', (s) => ((ret(s).merged as string[] | undefined) ?? []).length > 0, 'nothing was merged');
  has('merge', (s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret, 'no merge threw');
  return problems;
}
