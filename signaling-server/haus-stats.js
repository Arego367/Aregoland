// ── What of a Haus touches our server — counts for routine 25 (3217ce) ─────
//
// Leitbild „Das Haus läuft ohne uns" (Aras 3217by): we only help to find a
// Haus; we hold no Haus content and do not forward it. Routine 25 „Haus ohne
// uns" asks two questions every four weeks, and this module answers both with
// numbers instead of a reading of the code:
//
//   * RELAY — how many Haus frames and envelopes did the server pass in the
//     last 28 days, per kind, with their bytes and copies handed out. Since
//     5530a (Aras Q768) the answer is ZERO for every kind: a house runs over
//     its own node, our server refuses its rooms, doors and calls. The list
//     stays as the proof. The one place that could still hand a house frame on
//     (the room relay) still counts, so a hole would show itself as a number.
//     Per UTC day and kind, NOTHING else: no space id, no device, no time of a
//     person.
//   * REFUSED — how often an older app or node still tried, per kind, since the
//     process started. In memory only, a number and nothing beside it.
//   * STORED — which tables hold something about a Haus, each in one of the
//     five kinds the Leitbild allows (Haus number, directory entry, invitation,
//     public page, and since 3299 the ban list) or `beyond`, with its columns and row count. A table with a
//     `space_id` column that nobody classified here stands as `unclassified`,
//     so a new one shows itself instead of hiding.
//
// The answer leaves through `GET /admin/haus-stats` on CC's monitoring token,
// like `/admin/user-stats` (2968): counts and table names, never a row.
//
// PURE parts (`createHausRelayCounter`, `summarizeHausRelay`,
// `classifyHausTables`) take no database and no clock of their own; the two
// small db helpers below them do the reading.

export const HAUS_RELAY_DAYS = 28;
export const HAUS_RELAY_RETENTION_DAYS = 90;

/**
 * Every kind of house traffic that once ran over this server. All refused since
 * 5530a; the kinds stay so the 28-day sum keeps showing zero. `content: true`
 * is the house's own exchange (sealed or not), `false` is the call setup.
 */
export const HAUS_RELAY_KINDS = Object.freeze({
  room_chat: { content: true, what: 'space-chat: room frames (posts, gossip, file chunks)' },
  room_meta: { content: true, what: 'space-meta: room frames (version probes, bundles)' },
  room_mls: { content: true, what: 'space-mls: room frames (commits, welcomes)' },
  space_sync: { content: true, what: 'POST /space-sync, sealed envelope' },
  space_sync_plain: { content: true, what: 'POST /space-sync, legacy plaintext payload (refused since 3409)' },
  key_share: { content: true, what: 'POST /space-sender-key-share' },
  sync_request: { content: true, what: 'POST /space-sync-request to the founder' },
  node_send: { content: true, what: 'POST /space-node-send, member to node' },
  node_wishes: { content: true, what: 'node_wishes_send, node to member' },
  node_olm: { content: true, what: 'node_olm_send and POST /space-node/olm, node and member (Olm)' },
  node_report: { content: true, what: 'node_report_send, node to founder (page report)' },
  node_backfill: { content: true, what: 'node_backfill, node to member (sealed posts it holds)' },
  call_questions: { content: true, what: 'space_call_qa_* frames of a house call' },
  call_signal: { content: false, what: 'space_call_sdp / space_call_ice of a house call' },
});

/** What a refused house door, room or call answers (5530a). */
export const HAUS_ON_NODE = 'house_on_node';

/** The HTTP doors a house once used here, each with its kind. All answer 410. */
export const HAUS_DOORS = Object.freeze({
  '/space-sync': 'space_sync',
  '/space-sync-request': 'sync_request',
  '/space-sender-key-share': 'key_share',
  '/space-node-send': 'node_send',
  '/space-node/olm': 'node_olm',
});

/** The frames a node once sent here for its house's people, each with its kind. All dropped. */
export const HAUS_NODE_FRAMES = Object.freeze({
  node_wishes_send: 'node_wishes',
  node_olm_send: 'node_olm',
  node_report_send: 'node_report',
  node_backfill: 'node_backfill',
  node_mls_broadcast: 'room_mls',
});

/** How often each kind was refused since this process started. Memory only. */
export function createHausRefusals() {
  const counts = Object.fromEntries(Object.keys(HAUS_RELAY_KINDS).map((k) => [k, 0]));
  return {
    note(kind) { if (Object.hasOwn(counts, kind)) counts[kind] += 1; },
    read() { return { ...counts }; },
  };
}

/** The relay room's kind, or null for a room that is no Haus room. */
export function hausRoomKind(room) {
  if (typeof room !== 'string') return null;
  if (room.startsWith('space-chat:')) return 'room_chat';
  if (room.startsWith('space-meta:')) return 'room_meta';
  if (room.startsWith('space-mls:')) return 'room_mls';
  return null;
}

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * The counter in memory. `count` is on the hot path: a map add, no database.
 * `drain()` hands the collected rows over and starts empty — the server adds
 * them to its table every few minutes. An unknown kind is ignored, so a typo
 * can never write a row nobody reads.
 */
export function createHausRelayCounter(now = () => Date.now()) {
  let rows = new Map();
  return {
    count(kind, bytes, deliveries) {
      if (!Object.hasOwn(HAUS_RELAY_KINDS, kind)) return;
      const day = utcDay(now());
      const key = `${day}|${kind}`;
      let r = rows.get(key);
      if (!r) { r = { day, kind, frames: 0, bytes: 0, deliveries: 0 }; rows.set(key, r); }
      r.frames += 1;
      r.bytes += Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
      r.deliveries += Number.isFinite(deliveries) && deliveries > 0 ? Math.floor(deliveries) : 0;
    },
    pending() {
      return [...rows.values()].map(r => ({ ...r }));
    },
    drain() {
      const out = [...rows.values()];
      rows = new Map();
      return out;
    },
  };
}

/**
 * Sums the day rows of the last `days` days (today included) per kind.
 * `rows` may hold a day twice (table plus not yet flushed) — they add up.
 */
export function summarizeHausRelay(rows, nowMs, days = HAUS_RELAY_DAYS) {
  const since = utcDay(nowMs - (days - 1) * 24 * 60 * 60 * 1000);
  const kinds = {};
  for (const k of Object.keys(HAUS_RELAY_KINDS)) {
    kinds[k] = { content: HAUS_RELAY_KINDS[k].content, frames: 0, bytes: 0, deliveries: 0 };
  }
  const total = { content: { frames: 0, bytes: 0, deliveries: 0 }, connect: { frames: 0, bytes: 0, deliveries: 0 } };
  for (const r of rows) {
    if (!r || typeof r.day !== 'string' || r.day < since || !Object.hasOwn(kinds, r.kind)) continue;
    const k = kinds[r.kind];
    const t = k.content ? total.content : total.connect;
    for (const f of ['frames', 'bytes', 'deliveries']) {
      const v = Number(r[f]) || 0;
      k[f] += v;
      t[f] += v;
    }
  }
  return { since, days, kinds, total };
}

/**
 * Every table that holds something about a Haus, and what it is in the
 * Leitbild's terms. `count` (optional) narrows a shared table to its Haus rows.
 * Change this list together with the CREATE TABLE in server.js: a table with a
 * `space_id` column that stands nowhere here is reported as `unclassified`.
 */
export const HAUS_TABLES = Object.freeze({
  al_id_registry: { kind: 'number', count: `kind = 'space'`, why: 'the AL-H id of a Haus' },
  space_al_id_assignments: { kind: 'number', why: 'why a Haus number was set by hand' },
  public_spaces: { kind: 'directory', why: 'the directory entry of a public Haus' },
  invite_registry: { kind: 'invite', why: 'invitation short codes' },
  space_subscriptions: { kind: 'beyond', why: 'founder anchor and pay state, private houses too' },
  space_channel_acl: { kind: 'beyond', why: 'reader lists per room: in effect the member roster' },
  join_requests: { kind: 'beyond', why: 'join requests (body sealed) with ids and status' },
  space_bans: { kind: 'ban', why: 'the ban list: house, anchor, since, until, the house\'s contact for objections (3299)' },
  aregoland_soft_blocks: { kind: 'beyond', count: `scope LIKE 'space-%'`, why: 'house blocks: who, which house, until when; the reason only sealed for the blocked person (3398c)' },
  space_nodes: { kind: 'beyond', why: 'the nodes of a Haus' },
  space_node_pending_claims: { kind: 'beyond', why: 'node pairing tokens' },
  space_founder_transfer_requests: { kind: 'beyond', why: 'founder hand-over requests with names and e-mail' },
  fsk_approved_spaces: { kind: 'beyond', why: 'approved age levels with codes' },
  space_founder_fsk: { kind: 'beyond', why: 'age levels of a Haus' },
  space_own_fsk: { kind: 'beyond', why: 'age levels a Haus set itself' },
  // 3400: our one lever on a public page — where a Haus is found, and by whom.
  space_fsk_floor: { kind: 'directory', why: 'the age-rating floor we set on a Haus, with our statement of reasons (3400)' },
});

/**
 * The kinds the Leitbild allows; everything else is more than it allows.
 * `ban` (Aras 3217 Q113): the one ban list per Haus — whom the Haus keeps out
 * can only be checked where the Haus is found, and that is with us.
 */
export const HAUS_ALLOWED_KINDS = Object.freeze(['number', 'directory', 'invite', 'public_page', 'ban']);

/**
 * PURE: `schema` is `{ table: [columns] }`, `rows` is `{ table: count }`.
 * Returns one line per Haus table — the listed ones that exist, plus every
 * other table with a `space_id` column as `unclassified`.
 */
export function classifyHausTables(schema, rows) {
  const out = [];
  for (const [table, columns] of Object.entries(schema).sort(([a], [b]) => a.localeCompare(b))) {
    const entry = HAUS_TABLES[table];
    if (!entry && !columns.includes('space_id')) continue;
    const kind = entry ? entry.kind : 'unclassified';
    out.push({
      table,
      kind,
      allowed: HAUS_ALLOWED_KINDS.includes(kind),
      why: entry ? entry.why : 'has a space_id column and stands in no list',
      columns: [...columns],
      rows: Number.isFinite(rows[table]) ? rows[table] : null,
    });
  }
  const beyond = out.filter(t => !t.allowed);
  return {
    tables: out,
    beyond_tables: beyond.length,
    beyond_with_rows: beyond.filter(t => (t.rows ?? 0) > 0).length,
  };
}

/** Reads the schema and the row counts the classification needs. */
export function readHausTables(db) {
  const all = (sql, params = []) => db.exec(sql, params)[0]?.values ?? [];
  const schema = {};
  for (const [name] of all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)) {
    schema[name] = all(`PRAGMA table_info("${String(name).replace(/"/g, '""')}")`).map(c => String(c[1]));
  }
  const rows = {};
  for (const [table, columns] of Object.entries(schema)) {
    const entry = HAUS_TABLES[table];
    if (!entry && !columns.includes('space_id')) continue;
    const where = entry?.count ? ` WHERE ${entry.count}` : '';
    try { rows[table] = Number(all(`SELECT COUNT(*) FROM "${table.replace(/"/g, '""')}"${where}`)[0]?.[0] ?? 0); }
    catch { rows[table] = null; }
  }
  return classifyHausTables(schema, rows);
}

/** Adds drained counter rows to the day table. */
export function flushHausRelay(db, drained) {
  for (const r of drained) {
    db.run(
      `INSERT INTO haus_relay_day_counts (day, kind, frames, bytes, deliveries) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day, kind) DO UPDATE SET frames = frames + excluded.frames,
         bytes = bytes + excluded.bytes, deliveries = deliveries + excluded.deliveries`,
      [r.day, r.kind, r.frames, r.bytes, r.deliveries],
    );
  }
}
