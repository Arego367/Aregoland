/**
 * Aregoland Signaling — the test devices' roles and the playground sweep
 * (cover sheet 3461d, card 0.130). DEV ONLY: every route here answers 404
 * unless the instance is dev, so live never has a role and never sweeps.
 *
 * Aras (3461a point 3): each test device holds a fixed role (Kind, Elternteil,
 * Freund …), and its account STAYS — the nightly playground reset must not
 * take it. Until 3461d that reset deleted dev's whole data folder
 * (CC cc-action `reset-playground`). Now it asks this server to sweep: every
 * account that holds no role goes through the real deletion path
 * (`deleteAccount` = deleteAccountForUser), then every house whose founder is
 * gone. What the role accounts have stays, including their houses and the
 * links between them. The role table itself is never swept.
 *
 *   GET  /testgeraete/rollen          the roles: free, or taken with the device's label
 *   POST /testgeraete/rolle           {role, deviceLabel} — the caller's proven account takes it
 *   POST /admin/testgeraete/freigeben {role}   (dev admin token) frees a role, its account then sweeps
 *   POST /admin/testgeraete/sweep     (dev admin token) the nightly sweep; answers the counts
 */

export const TEST_ROLES = Object.freeze([
  { role: 'elternteil', label: 'Elternteil' },
  { role: 'kind', label: 'Kind' },
  { role: 'freund', label: 'Freund' },
  { role: 'freundin', label: 'Freundin' },
  { role: 'oma', label: 'Oma' },
  { role: 'nachbar', label: 'Nachbar' },
]);

const LABEL_MAX = 60;

export function ensureTestgeraeteTables(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS testgeraete_rollen (
      role          TEXT PRIMARY KEY,
      al_id         TEXT NOT NULL,
      device_id     TEXT NOT NULL,
      device_label  TEXT NOT NULL,
      taken_at      INTEGER NOT NULL
    )
  `);
}

function rows(db, sql, params = []) {
  const r = db.exec(sql, params);
  return r.length ? r[0].values : [];
}

export function listRoles(db) {
  const taken = new Map(rows(db, `SELECT role, device_label FROM testgeraete_rollen`).map(([r, l]) => [r, l]));
  return TEST_ROLES.map(({ role, label }) => ({
    role,
    label,
    taken: taken.has(role),
    device: taken.get(role) ?? null,
  }));
}

/** The caller (a proven account) takes a free role. One role per account. */
export function takeRole(db, { role, deviceId, alId, deviceLabel, now }) {
  if (!TEST_ROLES.some((r) => r.role === role)) return { ok: false, status: 400, error: 'unknown_role' };
  if (!alId) return { ok: false, status: 409, error: 'no_al_id' };
  const label = String(deviceLabel ?? '').trim().slice(0, LABEL_MAX);
  if (!label) return { ok: false, status: 400, error: 'device_label_missing' };
  const own = rows(db, `SELECT role FROM testgeraete_rollen WHERE al_id = ?`, [alId]);
  if (own.length) {
    return own[0][0] === role ? { ok: true, role } : { ok: false, status: 409, error: 'already_holds', holds: own[0][0] };
  }
  if (rows(db, `SELECT 1 FROM testgeraete_rollen WHERE role = ?`, [role]).length) {
    return { ok: false, status: 409, error: 'role_taken' };
  }
  db.run(
    `INSERT INTO testgeraete_rollen (role, al_id, device_id, device_label, taken_at) VALUES (?, ?, ?, ?, ?)`,
    [role, alId, deviceId, label, now],
  );
  return { ok: true, role };
}

export function freeRole(db, role) {
  const had = rows(db, `SELECT 1 FROM testgeraete_rollen WHERE role = ?`, [role]).length > 0;
  db.run(`DELETE FROM testgeraete_rollen WHERE role = ?`, [role]);
  return had;
}

export function keptAlIds(db) {
  return new Set(rows(db, `SELECT al_id FROM testgeraete_rollen`).map(([a]) => a));
}

/**
 * The sweep. `deps` are the server's own paths, so nothing here deletes by
 * itself what the real deletion path would leave or take differently:
 *   accountDeviceIds()  every device id that has an account (user_auth)
 *   alIdOf(deviceId)    the account's person AL-ID, or null
 *   clusterOf(deviceId) the device ids the deletion path takes together
 *   deleteAccount(id)   deleteAccountForUser
 *   spaceFounders()     [spaceId, founderDeviceId] of every listed house
 *   deleteSpace(id)     deleteSpaceCompletely
 */
export async function sweepPlayground(db, deps) {
  const kept = keptAlIds(db);
  const keepDevices = new Set();
  const all = deps.accountDeviceIds();
  for (const id of all) {
    const a = deps.alIdOf(id);
    if (a && kept.has(a)) for (const c of deps.clusterOf(id)) keepDevices.add(c);
  }
  let accounts = 0;
  const gone = new Set();
  for (const id of all) {
    if (keepDevices.has(id) || gone.has(id)) continue;
    for (const c of deps.clusterOf(id)) gone.add(c);
    await deps.deleteAccount(id);
    accounts++;
  }
  let spaces = 0;
  for (const [spaceId, founder] of deps.spaceFounders()) {
    if (founder && keepDevices.has(founder)) continue;
    deps.deleteSpace(spaceId);
    spaces++;
  }
  return { kept: keepDevices.size, roles: kept.size, accounts, spaces };
}

/** The routes; `handle` answers true when the request was one of them. */
export function createTestgeraeteRoutes({ db, isDev, readBody, provenCaller, alIdOf, checkAdminAuth, sweepDeps, now = Date.now }) {
  function reply(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  async function readJson(req) {
    try { return JSON.parse(await readBody(req, 4096)); } catch { return null; }
  }
  return {
    async handle(req, res) {
      const path = (req.url || '').split('?')[0];
      const mine = path.startsWith('/testgeraete/') || path.startsWith('/admin/testgeraete/');
      if (!mine) return false;
      if (!isDev()) { reply(res, 404, { error: 'not_found' }); return true; }

      if (path === '/testgeraete/rollen' && req.method === 'GET') {
        reply(res, 200, { roles: listRoles(db) });
        return true;
      }
      if (path === '/testgeraete/rolle' && req.method === 'POST') {
        const deviceId = provenCaller(req);
        if (!deviceId) { reply(res, 401, { error: 'unauthorized' }); return true; }
        const body = await readJson(req);
        if (!body) { reply(res, 400, { error: 'bad_body' }); return true; }
        const r = takeRole(db, { role: String(body.role ?? ''), deviceId, alId: alIdOf(deviceId), deviceLabel: body.deviceLabel, now: now() });
        reply(res, r.ok ? 200 : r.status, r.ok ? { role: r.role } : { error: r.error, holds: r.holds });
        return true;
      }
      if (path.startsWith('/admin/testgeraete/') && req.method === 'POST') {
        const auth = checkAdminAuth(req);
        if (!auth.ok) { reply(res, auth.status, { error: auth.error }); return true; }
        if (path === '/admin/testgeraete/freigeben') {
          const body = await readJson(req);
          const role = String(body?.role ?? '');
          if (!TEST_ROLES.some((r) => r.role === role)) { reply(res, 400, { error: 'unknown_role' }); return true; }
          reply(res, 200, { freed: freeRole(db, role) });
          return true;
        }
        if (path === '/admin/testgeraete/sweep') {
          reply(res, 200, await sweepPlayground(db, sweepDeps));
          return true;
        }
      }
      reply(res, 404, { error: 'not_found' });
      return true;
    },
  };
}
