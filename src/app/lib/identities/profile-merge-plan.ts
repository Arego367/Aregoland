/**
 * 3301 (H5): what each key of a profile's put-away stand becomes in the one view.
 *
 * MEASURED (15.10.2026, `localKey`/`localKeyFamily` declarations of the app):
 * 460 keys — 87 travel in 68 sync pots, 33 travel with a Haus, 18 with their
 * sender, 11 with the guardian, 7 lie on the server, the rest stay on the
 * device (transport, device, secret, cache, marker, diagnostics, unserved).
 * A put-away stand (`__p_<id>__<key>`) holds every `aregoland_*` key of the
 * profile's namespace (`profiles.ts` `isProfileScopedKey`).
 *
 * Every key falls into exactly one class ({@link classifyStandKey}):
 *  - `identity`  — the profile's OWN singular state (its identity, AL-ID,
 *                  level, account key and secret, own card, its device and
 *                  sync bookkeeping). It belongs to the identity's record and
 *                  key store (`registry.ts`, `keys.ts`) and never merges into
 *                  the page's state. What has no place there is kept aside.
 *  - `relation`  — the identity's relationships, converted to the identity-tagged
 *                  stores of H4: contacts, blocks, contact categories, chat rows,
 *                  incoming requests, waiting contact jobs, delivery orders and
 *                  the sending ledger, the asked-notes of pairings.
 *  - `setting`   — a personal app setting (theme, language, notifications …):
 *                  the one view keeps the page's; the profile's value is kept aside.
 *  - `shared`    — pots whose items can be shared with other people (Kreis
 *                  groups and their content, calendar invitations, tasks and
 *                  lists, cost split, polls …): by the CEO's rule A (3301bh) a
 *                  shared item stays the profile's and works AS the profile
 *                  (H5c); an unshared one merges plainly.
 *  - `own`       — the person's own, unshared data (calendar, diary, recipes,
 *                  world, weather, passwords …): merged plainly (H5d).
 *  - `union`     — everything else, keyed by ids that are unique to the
 *                  profile's world (its Häuser, its pair rooms, its waiting
 *                  sends): merged structurally ({@link unionValues}).
 */

/** The classes of a stand key (see the head). */
export type StandKeyClass = 'identity' | 'relation' | 'setting' | 'shared' | 'own' | 'union';

const IDENTITY_KEYS = new Set([
  'aregoland_identity', 'aregoland_eudi_hash', 'aregoland_al_id', 'aregoland_fsk', 'aregoland_session_token',
  'aregoland_profile', 'aregoland_profile_self_meta', 'aregoland_profile_updated_at', 'aregoland_profile_deleted_at',
  'aregoland_own_profile_sync_at', 'aregoland_al_id_forced', 'aregoland_space_al_id_forced',
  'aregoland_local_signal_bundle', 'aregoland_mls_handshake_pool', 'aregoland_mls_handshake_keypackage',
  'aregoland_device_seal_key', 'aregoland_eudi_recovery_proof', 'aregoland_eudi_recovery_source',
  'aregoland_eudi_recovery_deposited', 'aregoland_identity_link_staged', 'aregoland_identity_quarantine',
  'aregoland_elected_main_device', 'aregoland_removed_devices', 'aregoland_suspended_devices',
  'aregoland_own_device_name', 'aregoland_own_device_profile', 'aregoland_linked_children',
  'aregoland_unlock_secret', 'aregoland_unlock_secret_at', 'aregoland_nest_placements', 'aregoland_nest_endpoints',
  'aregoland_nest_signed_origins', 'aregoland_backup_cloud_access', 'aregoland_backup_cloud_access_at',
  'aregoland_onboarding_done', 'aregoland_privacy_consent', 'aregoland_post_reset_notice',
  'aregoland_child_guardian_state', 'aregoland_child_settings', 'aregoland_guardian_locks', 'aregoland_guardian_approved',
  'aregoland_mls_threshold', 'aregoland_device_trusted', 'aregoland_support_tickets',
]);
const IDENTITY_PREFIXES = [
  'aregoland_account_', 'aregoland_device_', 'aregoland_sync_', 'aregoland_cloud_backup_', 'aregoland_nest_',
  'aregoland_restore_', 'aregoland_reminder_', 'aregoland_app_lock', 'aregoland_child_', 'aregoland_guardian_',
  'aregoland_parent_', 'aregoland_diag_', 'aregoland_call_diag', 'aregoland_storage', 'aregoland.',
];
/** The sync engine's deletion notes are id-keyed and merge with their items. */
const UNION_EXCEPTIONS = new Set(['aregoland_sync_tombstones']);

const RELATION_KEYS = new Set([
  'aregoland_contacts', 'aregoland_blocked', 'aregoland_blocked_labels', 'aregoland_contact_categories',
  'aregoland_contact_categories_at', 'aregoland_chats', 'aregoland_contact_requests', 'aregoland_contact_requests_declined',
  'aregoland_contact_outbox', 'aregoland_delivery_queue', 'aregoland_sending_ledger', 'aregoland_pairing_offers',
  'aregoland_contact_status', 'aregoland_contact_notes', 'aregoland_muted_chats', 'aregoland_call_log', 'aregoland_calls_seen',
  'aregoland_call_grants',
]);

const SETTING_KEYS = new Set([
  'aregoland_dark_mode', 'aregoland_theme', 'aregoland_theme_profiles', 'aregoland_language', 'aregoland_start_screen',
  'aregoland_notifications', 'aregoland_notif_content', 'aregoland_quiet_hours', 'aregoland_push_triggers',
  'aregoland_header_appearance', 'aregoland_background', 'aregoland_menschen_tabs', 'aregoland_menschen_active_tab',
  'aregoland_day_collapse_default', 'aregoland_day_widget_filter', 'aregoland_calendar_days_config',
  'aregoland_transfer_priority', 'aregoland_transfer_rate', 'aregoland_auto_upload_cellular', 'aregoland_network_helper',
  'aregoland_desktop_auto_check', 'aregoland_desktop_auto_install', 'aregoland_battery_exemption_asked',
  'aregoland_last_spot', 'aregoland_last_contact', 'aregoland_last_contact_locked', 'aregoland_last_notification_tid',
  'aregoland_contact_request_policy', 'aregoland_unknown_policy', 'aregoland_privacy_visibility', 'aregoland_allow_links',
  'aregoland_link_safety', 'aregoland_day_layout', 'aregoland_cooking_settings', 'aregoland_security_lock', 'aregoland_self_lock',
]);
const SETTING_PREFIXES = ['aregoland_app_setting_at_', 'aregoland_dashboard_', 'aregoland_weather_active'];

/** Pots whose items can be shared with other people — rule A, H5c. */
const SHARED_KEYS = new Set([
  'aregoland_group_members', 'aregoland_group_meta', 'aregoland_group_guardian_admitted', 'aregoland_group_area_config',
  'aregoland_group_timetable', 'aregoland_group_settings', 'aregoland_group_area_hidden', 'aregoland_group_area_order',
  'aregoland_budget_config', 'aregoland_budget_ledger', 'aregoland_cost_expenses', 'aregoland_cost_settlements',
  'aregoland_polls', 'aregoland_moments', 'aregoland_pinboard', 'aregoland_bring_lists', 'aregoland_food_offers', 'aregoland_meal_plan', 'aregoland_meal_suggestions',
  'aregoland_shopping_items', 'aregoland_shopping_members', 'aregoland_shopping_pantry',
  'aregoland_calendar_invitations', 'aregoland_tasks', 'aregoland_task_lists', 'aregoland_reward_config',
  'aregoland_family_rewards', 'aregoland_family_round', 'aregoland_pocket_money_config', 'aregoland_pocket_money_ledger',
  'aregoland_pocket_money_requests', 'aregoland_calendar_proposals_inbox', 'aregoland_calendar_proposals_outbox',
  'aregoland_calendar_alt_proposals_inbox', 'aregoland_booking_requests', 'aregoland_booking_templates',
]);

/** The person's own, unshared data — merged plainly (H5d). */
const OWN_KEYS = new Set([
  'aregoland_calendar_events', 'aregoland_calendar_labels', 'aregoland_calendar_layers', 'aregoland_calendar_time_blocks',
  'aregoland_calendar_birthdays', 'aregoland_calendar_block_types', 'aregoland_calendar_subscriptions',
  'aregoland_calendar_subscribed_events', 'aregoland_calendar_conflict_dismissals', 'aregoland_calendar_duration_presets',
  'aregoland_calendar_event_defaults',
  'aregoland_diary_entries', 'aregoland_diary_media_wants', 'aregoland_diary_settings', 'aregoland_recipes',
  'aregoland_world_filters', 'aregoland_world_lists', 'aregoland_world_seen', 'aregoland_world_settings',
  'aregoland_weather_locations', 'aregoland_weather_removed', 'aregoland_passwords', 'aregoland_vault_cards', 'aregoland_vault_filters', 'aregoland_vault_filter_menu', 'aregoland_vault_passkeys', 'aregoland_reject_templates',
  'aregoland_cloud_index_files', 'aregoland_cloud_index_folders', 'aregoland_cloud_index_providers',
  'aregoland_cloud_index_replicas', 'aregoland_cloud_index_settings', 'aregoland_cloud_index_tags',
  'aregoland_cloud_index_versions', 'aregoland_cloud_folder_secrets', 'aregoland_media_holders',
  'aregoland_timetable_entries', 'aregoland_timetable_packed', 'aregoland_timetable_week',
]);

export function classifyStandKey(key: string): StandKeyClass {
  if (UNION_EXCEPTIONS.has(key)) return 'union';
  if (IDENTITY_KEYS.has(key) || IDENTITY_PREFIXES.some((p) => key.startsWith(p))) return 'identity';
  if (RELATION_KEYS.has(key)) return 'relation';
  if (SETTING_KEYS.has(key) || SETTING_PREFIXES.some((p) => key.startsWith(p))) return 'setting';
  if (SHARED_KEYS.has(key)) return 'shared';
  if (OWN_KEYS.has(key)) return 'own';
  return 'union';
}

// ── The structural union ────────────────────────────────────────────────────

/** The field an id-keyed list is keyed by — the first one every item carries. */
const ID_FIELDS = ['id', 'deviceId', 'spaceId', 'roomId', 'channelId', 'groupId', 'eventId', 'taskId', 'key', 'msgId', 'target'];

function idFieldOf(items: unknown[]): string | null {
  if (items.length === 0 || !items.every((i) => i && typeof i === 'object' && !Array.isArray(i))) return null;
  for (const f of ID_FIELDS) {
    if (items.every((i) => typeof (i as Record<string, unknown>)[f] === 'string' && (i as Record<string, unknown>)[f] !== '')) return f;
  }
  return null;
}

function stampOf(v: unknown): number {
  if (!v || typeof v !== 'object') return Number.NaN;
  const o = v as Record<string, unknown>;
  for (const f of ['updatedAt', 'changedAt', 'at', 'ts', 'createdAt']) {
    const x = o[f];
    if (typeof x === 'number') return x;
    if (typeof x === 'string') { const t = Date.parse(x); if (Number.isFinite(t)) return t; }
  }
  return Number.NaN;
}

interface Merged { value: unknown; conflict: boolean }

function mergeAny(main: unknown, stand: unknown): Merged {
  if (main === undefined || main === null) return { value: stand, conflict: false };
  if (stand === undefined || stand === null) return { value: main, conflict: false };
  if (Array.isArray(main) && Array.isArray(stand)) {
    const field = idFieldOf([...main, ...stand]);
    if (field) {
      const out = [...main] as Record<string, unknown>[];
      let conflict = false;
      for (const item of stand as Record<string, unknown>[]) {
        const i = out.findIndex((m) => m[field] === item[field]);
        if (i < 0) { out.push(item); continue; }
        if (JSON.stringify(out[i]) === JSON.stringify(item)) continue;
        const ts = stampOf(item);
        const tm = stampOf(out[i]);
        if (Number.isFinite(ts) && Number.isFinite(tm)) { if (ts > tm) out[i] = item; continue; }
        const inner = mergeAny(out[i], item);
        out[i] = inner.value as Record<string, unknown>;
        conflict = conflict || inner.conflict;
      }
      return { value: out, conflict };
    }
    const seen = new Set(main.map((x) => JSON.stringify(x)));
    return { value: [...main, ...stand.filter((x) => !seen.has(JSON.stringify(x)))], conflict: false };
  }
  if (typeof main === 'object' && typeof stand === 'object' && !Array.isArray(main) && !Array.isArray(stand)) {
    const out: Record<string, unknown> = { ...(main as Record<string, unknown>) };
    let conflict = false;
    for (const [k, v] of Object.entries(stand as Record<string, unknown>)) {
      const inner = mergeAny(out[k], v);
      out[k] = inner.value;
      conflict = conflict || inner.conflict;
    }
    return { value: out, conflict };
  }
  return { value: main, conflict: JSON.stringify(main) !== JSON.stringify(stand) };
}

/**
 * Merge a stand value into the page's value of the same key. Lists keyed by an
 * id gain the stand's items (the newer one wins on the same id), maps gain the
 * stand's keys, and a plain value stays the page's — then `conflict` says the
 * stand's differed (the caller keeps it aside: nothing is lost).
 */
export function unionValues(mainRaw: string | null, standRaw: string): { raw: string; conflict: boolean } {
  if (mainRaw === null) return { raw: standRaw, conflict: false };
  if (mainRaw === standRaw) return { raw: mainRaw, conflict: false };
  let main: unknown;
  let stand: unknown;
  try { main = JSON.parse(mainRaw); stand = JSON.parse(standRaw); } catch { return { raw: mainRaw, conflict: true }; }
  const merged = mergeAny(main, stand);
  return { raw: JSON.stringify(merged.value), conflict: merged.conflict };
}
