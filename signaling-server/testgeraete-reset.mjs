/**
 * Aregoland Signaling — the playground sweep and the test devices' roles, from
 * the host (cover sheet 3461d, card 0.130). DEV ONLY: the routes answer 404 on
 * every other instance (testgeraete.js).
 *
 * Talks HTTP to the running server, like space-url-antrag.mjs, so the sweep is
 * the server's own deletion path and nothing here deletes by itself. The admin
 * token is the container's (dev's own AREGOLAND_ADMIN_TOKEN).
 *
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs liste
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs sweep
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs freigeben <rolle>
 *
 * `sweep` prints one line: `swept<TAB>accounts<TAB>houses<TAB>kept devices<TAB>roles`
 * and exits 0; anything else exits non-zero (CC's cc-action then wipes as before).
 */

const PORT = process.env.PORT || 3001;
const BASE = process.env.AREGOLAND_ADMIN_BASE || `http://127.0.0.1:${PORT}`;
const TOKEN = process.env.AREGOLAND_ADMIN_TOKEN || '';

async function ruf(pfad, init = {}) {
  const res = await fetch(`${BASE}${pfad}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(15 * 60 * 1000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${pfad}: HTTP ${res.status} ${text.slice(0, 200)}`);
  return json;
}

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === 'liste') {
    const { roles } = await ruf('/testgeraete/rollen', { method: 'GET' });
    for (const r of roles) console.log(`${r.role}\t${r.taken ? `vergeben\t${r.device}` : 'frei'}`);
  } else if (cmd === 'sweep') {
    const r = await ruf('/admin/testgeraete/sweep', { method: 'POST', body: '{}' });
    console.log(`swept\t${r.accounts}\t${r.spaces}\t${r.kept}\t${r.roles}`);
  } else if (cmd === 'freigeben' && arg) {
    const r = await ruf('/admin/testgeraete/freigeben', { method: 'POST', body: JSON.stringify({ role: arg }) });
    console.log(r.freed ? `${arg}: frei` : `${arg}: war nicht vergeben`);
  } else {
    console.error('Aufruf: node testgeraete-reset.mjs liste | sweep | freigeben <rolle>');
    process.exit(2);
  }
} catch (e) {
  console.error(`testgeraete-reset: ${e?.cause?.message || e?.message || e}`);
  process.exit(1);
}
