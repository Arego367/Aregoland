// ── Aggregate user and house figures for KZ Monitoring (2968) ──────────────
//
// Aras wants to see what is going on — how many AL-IDs and houses there are,
// how active per age level, how many the inactivity cleanup will delete soon —
// as numbers, never as a list (2968j: „Ich brauche keine AL-ID zu sehen").
// The counting happens HERE, on the app server; what leaves is counts:
// no AL-ID, device id, space id, name or per-person time ever leaves this
// module — `computeUserStats` returns counts only.
//
// Exact counts (Aras 2968j: small numbers masked bring us nothing). This is an
// internal endpoint with CC's own token; nothing of it is public.
//
// No real/test split (2968j): tester runs live on dev with its own database
// since 2650an; the old test accounts on live clean themselves up through the
// inactivity cleanup counted below.
//
// PURE: no database, no clock. `readUserStatsInput` reads the rows (server.js
// passes its db); `computeUserStats` counts them. Cases in user-stats.smoke.mjs.

export const FSK_BUCKETS = [0, 6, 12, 16, 18];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The inactivity cleanup's deadlines — the same as `runAutoCleanup1137c` in
 * server.js (1212): an account WITH an EUDI hash goes 365 days after the newest
 * sign of life of its whole EUDI group, one without 180 days after its own.
 * Change both together.
 */
export const CLEANUP_DAYS_WITHOUT_EUDI = 180;
export const CLEANUP_DAYS_WITH_EUDI = 365;

/**
 * The rows the counting needs, read once. Internal — never handed out.
 * `isStorageDevice(id)` drops Nest devices from a house's members (they are
 * no person); `houseFloor(spaceId)` is the lowest level the house admits.
 */
export function readUserStatsInput(db, { isStorageDevice, houseFloor }) {
  const all = (sql, params = []) => db.exec(sql, params)[0]?.values ?? [];
  // The EUDI group as the cleanup reads it: the link table first, the legacy
  // column second. Only to work out each device's deletion date; the hash
  // itself stays in this function.
  const eudiByDevice = new Map();
  for (const [id, hash] of all(`SELECT device_id, eudi_hash FROM eudi_identity_link`)) if (id && hash) eudiByDevice.set(id, hash);
  const rows = all(
    `SELECT u.device_id, u.letzter_heartbeat, u.fsk_stufe, u.eudi_hash, r.al_id
       FROM user_auth u
       LEFT JOIN al_id_registry r ON r.device_id = u.device_id AND r.kind = 'person'`
  );
  const groupNewest = new Map();
  for (const [id, hb, legacy] of rows) {
    const hash = eudiByDevice.get(id) || legacy;
    if (!hash || !hb) continue;
    const prev = groupNewest.get(hash);
    if (!prev || hb > prev) groupNewest.set(hash, hb);
  }
  const devices = rows.map(([deviceId, lastSeen, fsk, legacy, alId]) => {
    const hash = eudiByDevice.get(deviceId) || legacy;
    const effective = Date.parse(hash ? (groupNewest.get(hash) || lastSeen) : lastSeen);
    const deleteAt = Number.isFinite(effective)
      ? effective + (hash ? CLEANUP_DAYS_WITH_EUDI : CLEANUP_DAYS_WITHOUT_EUDI) * DAY_MS
      : null;
    return { deviceId, lastSeen, fsk, alId, deleteAt };
  });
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

function emptyActivity() {
  return { total: 0, online_7d: 0, online_8_30d: 0, online_older: 0, online_never: 0 };
}

const ms = iso => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Counts only. `now` in ms. */
export function computeUserStats({ devices, alIdRows, houses }, now) {
  const d7 = now - 7 * DAY_MS;
  const d30 = now - 30 * DAY_MS;

  // One entry per AL-ID: oldest creation, newest sign of life, the level as
  // the server reads it for the account — the highest over its devices
  // (getAccountFsk: a freshly paired device starts at 0 and inherits) — and
  // the moment its last device falls to the cleanup.
  const people = new Map();
  const person = alId => {
    let p = people.get(alId);
    if (!p) people.set(alId, (p = { created: null, lastSeen: null, fsk: null, deleteAt: null }));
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
    if (Number.isFinite(d.deleteAt) && (p.deleteAt === null || d.deleteAt > p.deleteAt)) p.deleteAt = d.deleteAt;
  }

  const alIds = { total: 0, new_7d: 0, new_30d: 0, older_30d: 0, ...emptyActivity(), by_fsk: {} };
  for (const level of [...FSK_BUCKETS, 'unknown']) alIds.by_fsk[level] = emptyActivity();
  // Deletion: per day for the next 7 days (day 1 = the next 24 hours, with
  // anything already due — the hourly run takes it), then days 8–30.
  const deletion = {
    days_without_eudi: CLEANUP_DAYS_WITHOUT_EUDI,
    days_with_eudi: CLEANUP_DAYS_WITH_EUDI,
    next_30d: 0,
    by_day: [0, 0, 0, 0, 0, 0, 0],
    days_8_30: 0,
  };
  for (const p of people.values()) {
    alIds.total++;
    if (p.created !== null && p.created >= d7) alIds.new_7d++;
    if (p.created !== null && p.created >= d30) alIds.new_30d++;
    else alIds.older_30d++;
    const bucket = p.lastSeen === null ? 'online_never'
      : p.lastSeen >= d7 ? 'online_7d'
      : p.lastSeen >= d30 ? 'online_8_30d'
      : 'online_older';
    alIds[bucket]++;
    const row = alIds.by_fsk[p.fsk === null ? 'unknown' : p.fsk];
    row.total++;
    row[bucket]++;
    if (p.deleteAt !== null && p.deleteAt < now + 30 * DAY_MS) {
      deletion.next_30d++;
      const day = Math.max(0, Math.floor((p.deleteAt - now) / DAY_MS));
      if (day < 7) deletion.by_day[day]++;
      else deletion.days_8_30++;
    }
  }

  const h = { total: 0, new_7d: 0, new_30d: 0, active_7d: 0, members_mean: null, members_max: 0, below_level: 0 };
  let membersSum = 0;
  for (const house of houses) {
    // Members are people: two devices of one AL-ID are one member.
    const keys = new Set();
    let newest = null;
    let below = false;
    for (const id of house.members) {
      const d = deviceById.get(id);
      keys.add(d?.alId || id);
      const seen = ms(d?.lastSeen);
      if (seen !== null && (newest === null || seen > newest)) newest = seen;
      const level = d ? (people.get(d.alId)?.fsk ?? Number(d.fsk)) : NaN;
      if (Number.isFinite(level) && Number.isFinite(house.floor) && level < house.floor) below = true;
    }
    const created = ms(house.createdAt);
    h.total++;
    if (created !== null && created >= d7) h.new_7d++;
    if (created !== null && created >= d30) h.new_30d++;
    if (newest !== null && newest >= d7) h.active_7d++;
    membersSum += keys.size;
    if (keys.size > h.members_max) h.members_max = keys.size;
    if (below) h.below_level++;
  }
  if (h.total > 0) h.members_mean = Math.round((membersSum / h.total) * 10) / 10;

  return { al_ids: alIds, houses: h, deletion };
}

/** What goes on the wire: the counts and the moment of counting. */
export function userStatsAnswer(stats, computedAt) {
  return { computed_at: computedAt, ...stats };
}
