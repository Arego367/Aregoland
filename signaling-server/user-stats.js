// ── Aggregate user and house figures for KZ Monitoring (2968) ──────────────
//
// Aras wants to see how many AL-IDs and houses there are, how old, how active,
// and how they spread over the age levels — as numbers, never as a list
// (2968a: „Ich muss nicht jede AL-ID sehen"). The counting happens HERE, on the
// app server; what leaves is a handful of counts:
//   • no AL-ID, device id, space id, name or per-person time ever leaves this
//     module — `computeUserStats` returns counts only, and the caller hands
//     out nothing but `maskUserStats` of that;
//   • every count from 1 to 4 goes out as "<5" (0 stays 0): with one known
//     AL-ID a tiny bucket would point at a person again — children first.
//     The public `/api/public-stats` (threshold 10) does not carry these
//     figures; they go only to `GET /admin/user-stats`, CC's own token.
//
// TEST ACCOUNTS. There is no "test" field. Until the night of 30.09./01.10.2026
// the dev signaling (where every tester run goes) shared this database with
// live (2650af/2650an); since then dev has its own. So the tester runs left
// their accounts here only BEFORE the split, and none of them has been online
// on live since. That is the rule, from existing data alone:
//   an AL-ID is counted as test when it was created before the split AND has
//   not been online since (or never); a house likewise when it was created
//   before the split and none of its members has been online since.
// A real person who signed up before the split and has not come back since
// lands under test too — the rule cannot tell them apart, and the panel says so.
//
// PURE: no database, no clock. `readUserStatsInput` reads the rows (server.js
// passes its db); `computeUserStats` counts them. Cases in user-stats.smoke.mjs.

export const USER_STATS_SMALL = 5;
/** The moment dev got its own database (2650an closed 30.09.2026 22:58 UTC, deployed after). */
export const TEST_SPLIT_AT = '2026-10-01T00:00:00.000Z';
export const FSK_BUCKETS = [0, 6, 12, 16, 18];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The rows the counting needs, read once. Internal — never handed out.
 * `isStorageDevice(id)` drops Nest devices from a house's members (they are
 * no person); `houseFloor(spaceId)` is the lowest level the house admits.
 */
export function readUserStatsInput(db, { isStorageDevice, houseFloor }) {
  const all = (sql, params = []) => db.exec(sql, params)[0]?.values ?? [];
  const devices = all(
    `SELECT u.device_id, u.letzter_heartbeat, u.fsk_stufe, r.al_id
       FROM user_auth u
       LEFT JOIN al_id_registry r ON r.device_id = u.device_id AND r.kind = 'person'`
  ).map(([deviceId, lastSeen, fsk, alId]) => ({ deviceId, lastSeen, fsk, alId }));
  const alIdRows = [
    ...all(`SELECT al_id, created_at FROM al_id_registry WHERE kind = 'person'`),
    ...all(`SELECT al_id, created_at FROM al_id_account_anchor`),
  ].map(([alId, createdAt]) => ({ alId, createdAt }));
  const readers = new Map();
  for (const [spaceId, raw] of all(`SELECT space_id, reader_ids FROM space_channel_acl WHERE channel_id = '__call__'`)) {
    try {
      const ids = JSON.parse(raw);
      if (Array.isArray(ids)) readers.set(spaceId, ids.filter(id => typeof id === 'string'));
    } catch { /* a broken list counts as none */ }
  }
  const houses = all(`SELECT space_id, gruender_id, created_at FROM space_subscriptions`)
    .map(([spaceId, founderId, createdAt]) => ({
      createdAt,
      members: [founderId, ...(readers.get(spaceId) ?? [])].filter(id => id && !isStorageDevice(id)),
      floor: houseFloor(spaceId),
    }));
  return { devices, alIdRows, houses };
}

function emptyAlIdGroup() {
  const fsk = {};
  for (const level of FSK_BUCKETS) fsk[level] = 0;
  fsk.unknown = 0;
  return {
    total: 0, new_7d: 0, new_30d: 0, older_30d: 0,
    online_7d: 0, online_8_30d: 0, online_older: 0, online_never: 0,
    fsk,
  };
}

function emptyHouseGroup() {
  return { total: 0, new_7d: 0, new_30d: 0, active_7d: 0, members_sum: 0, members_max: 0, below_level: 0 };
}

const ms = iso => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * Counts, split into real and test (see the head). `now` in ms.
 * Raw numbers — for `maskUserStats`, never for the wire as they are.
 */
export function computeUserStats({ devices, alIdRows, houses }, now, splitAt = TEST_SPLIT_AT) {
  const split = Date.parse(splitAt);
  const d7 = now - 7 * DAY_MS;
  const d30 = now - 30 * DAY_MS;

  // One entry per AL-ID: oldest creation, newest sign of life, and the level
  // as the server reads it for the account — the highest over its devices
  // (getAccountFsk: a freshly paired device starts at 0 and inherits).
  const people = new Map();
  const person = alId => {
    let p = people.get(alId);
    if (!p) people.set(alId, (p = { created: null, lastSeen: null, fsk: null }));
    return p;
  };
  for (const { alId, createdAt } of alIdRows) {
    if (!alId) continue;
    const p = person(alId);
    const t = ms(createdAt);
    if (t !== null && (p.created === null || t < p.created)) p.created = t;
  }
  const deviceById = new Map();
  for (const d of devices) {
    deviceById.set(d.deviceId, d);
    if (!d.alId || !people.has(d.alId)) continue;
    const p = people.get(d.alId);
    const seen = ms(d.lastSeen);
    if (seen !== null && (p.lastSeen === null || seen > p.lastSeen)) p.lastSeen = seen;
    const level = Number(d.fsk);
    if (FSK_BUCKETS.includes(level) && (p.fsk === null || level > p.fsk)) p.fsk = level;
  }

  const alIds = { real: emptyAlIdGroup(), test: emptyAlIdGroup() };
  for (const p of people.values()) {
    const isTest = (p.created === null || p.created < split) && (p.lastSeen === null || p.lastSeen < split);
    const g = isTest ? alIds.test : alIds.real;
    g.total++;
    if (p.created !== null && p.created >= d7) g.new_7d++;
    if (p.created !== null && p.created >= d30) g.new_30d++;
    else g.older_30d++;
    if (p.lastSeen === null) g.online_never++;
    else if (p.lastSeen >= d7) g.online_7d++;
    else if (p.lastSeen >= d30) g.online_8_30d++;
    else g.online_older++;
    if (p.fsk === null) g.fsk.unknown++;
    else g.fsk[p.fsk]++;
  }

  const houseGroups = { real: emptyHouseGroup(), test: emptyHouseGroup() };
  for (const h of houses) {
    // Members are people: two devices of one AL-ID are one member.
    const keys = new Set();
    let newest = null;
    let below = false;
    for (const id of h.members) {
      const d = deviceById.get(id);
      keys.add(d?.alId || id);
      const seen = ms(d?.lastSeen);
      if (seen !== null && (newest === null || seen > newest)) newest = seen;
      const level = d ? (people.get(d.alId)?.fsk ?? Number(d.fsk)) : NaN;
      if (Number.isFinite(level) && Number.isFinite(h.floor) && level < h.floor) below = true;
    }
    const created = ms(h.createdAt);
    const isTest = (created === null || created < split) && (newest === null || newest < split);
    const g = isTest ? houseGroups.test : houseGroups.real;
    g.total++;
    if (created !== null && created >= d7) g.new_7d++;
    if (created !== null && created >= d30) g.new_30d++;
    if (newest !== null && newest >= d7) g.active_7d++;
    g.members_sum += keys.size;
    if (keys.size > g.members_max) g.members_max = keys.size;
    if (below) g.below_level++;
  }

  return { al_ids: alIds, houses: houseGroups };
}

/** 1–4 → "<5", everything else as it is. */
export function maskSmall(n) {
  return n > 0 && n < USER_STATS_SMALL ? `<${USER_STATS_SMALL}` : n;
}

function maskAlIdGroup(g) {
  const out = {};
  for (const [k, v] of Object.entries(g)) {
    if (k === 'fsk') continue;
    out[k] = maskSmall(v);
  }
  out.fsk = {};
  for (const [level, v] of Object.entries(g.fsk)) out.fsk[level] = maskSmall(v);
  return out;
}

function maskHouseGroup(g) {
  // The mean only where the house count itself is not small: mean × count
  // would give back the member sum of a tiny group.
  const meanShown = g.total >= USER_STATS_SMALL;
  return {
    total: maskSmall(g.total),
    new_7d: maskSmall(g.new_7d),
    new_30d: maskSmall(g.new_30d),
    active_7d: maskSmall(g.active_7d),
    members_mean: meanShown ? Math.round((g.members_sum / g.total) * 10) / 10 : null,
    members_max: maskSmall(g.members_max),
    below_level: maskSmall(g.below_level),
  };
}

/** What goes on the wire: masked counts and the moment of counting. */
export function maskUserStats(raw, computedAt, splitAt = TEST_SPLIT_AT) {
  return {
    computed_at: computedAt,
    small_below: USER_STATS_SMALL,
    test_split_at: splitAt,
    al_ids: { real: maskAlIdGroup(raw.al_ids.real), test: maskAlIdGroup(raw.al_ids.test) },
    houses: { real: maskHouseGroup(raw.houses.real), test: maskHouseGroup(raw.houses.test) },
  };
}
