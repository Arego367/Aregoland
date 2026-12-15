/**
 * Aregoland Signaling — the playground sweep and the test devices' roles, from
 * the host (cover sheet 3461d, card 0.130). DEV ONLY: the routes answer 404 on
 * every other instance (testgeraete.js).
 *
 * Talks HTTP to the running server, like the other admin CLIs, so the sweep is
 * the server's own deletion path and nothing here deletes by itself. The admin
 * token is the container's (dev's own AREGOLAND_ADMIN_TOKEN).
 *
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs liste
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs sweep
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs freigeben <rolle> [weg]
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs ergebnisse <nach-id>
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs vorrang <ms> <abschnitt>…
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs auftrag <rolle> <szenario> [ende]
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs grabsteine [n]
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs widerruf [stunden]
 *   docker exec aregoland-signaling-dev node testgeraete-reset.mjs diagnosen [tage]
 *
 * `sweep` prints one line: `swept<TAB>accounts<TAB>houses<TAB>kept devices<TAB>roles`
 * and exits 0; anything else exits non-zero (nothing else is deleted then).
 * `ergebnisse` prints the server's JSON answer as one line (3461f, for CC).
 * `vorrang` (3550): a change touching these card sections reached dev at <ms>
 * — the devices run their scenarios first; prints `vorrang<TAB><count>`.
 * `auftrag` (3964): the tester starts a scenario that runs only on order on
 * the role's device, or ends it (`ende`); prints `auftrag<TAB>gestartet` or
 * `auftrag<TAB>beendet|war nicht offen`. A scenario that runs in the round
 * (some device reports it in its round queue) is refused (6421): exit 4, the
 * line names the way to run it first instead (`vorrang`).
 * `freigeben` (4114af) refuses a role whose device was at work in the last
 * 20 minutes (exit 3, the line names the device): someone uses it right now —
 * agree with them, or `freigeben <rolle> weg` takes it all the same.
 * `liste` prints `<role><TAB>frei` or `<role><TAB>vergeben<TAB><device><TAB>al=<AL-ID>` (6283).
 * `grabsteine` (4848): the newest tombstones, one per line:
 * `<deleted_at><TAB><reason><TAB><role or ->` — never an id.
 * `diagnosen` (6387): the diagnostics reports the dev stub kept, of the last
 * 1..2 days, as one JSON line `{"issues":[{number,created_at,title,body}]}`
 * (for CC's readout, `GET /api/support-diagnosen`).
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
  if (res.status === 409 && json?.error === 'role_in_use') {
    const min = Math.max(0, Math.round((Date.now() - Number(json.lastAt)) / 60_000));
    console.error(`in Gebrauch: ${json.device ?? 'ein Gerät'} hat vor ${min} min zuletzt gearbeitet — sprich dich mit dem ab, der es nutzt, oder: freigeben <rolle> weg`);
    process.exit(3);
  }
  // 6421: the order door refuses a scenario that runs in the round — no device would ever take the order.
  if (res.status === 409 && json?.error === 'runs_in_round') {
    console.error(`not on order: this scenario runs in the round — no device takes an order for it; its next result comes by itself. To run it first now: kz-host action app dev-testvorrang $(date +%s%3N) ${json.section ?? '<section>'} (its card section goes first on every device), or a step in the device queue (kz-device queue add).`);
    process.exit(4);
  }
  if (!res.ok) throw new Error(`${pfad}: HTTP ${res.status} ${text.slice(0, 200)}`);
  return json;
}

const [cmd, arg, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'liste') {
    const { roles } = await ruf('/testgeraete/rollen', { method: 'GET' });
    // 6283: a taken role's AL-ID as a fourth column (`al=<id>`) — CC's readers take the first three.
    const ids = new Map((await ruf('/admin/testgeraete/kennungen', { method: 'GET' })).roles.map((k) => [k.role, k.alId]));
    for (const r of roles) console.log(`${r.role}\t${r.taken ? `vergeben\t${r.device}${ids.get(r.role) ? `\tal=${ids.get(r.role)}` : ''}` : 'frei'}`);
  } else if (cmd === 'sweep') {
    const r = await ruf('/admin/testgeraete/sweep', { method: 'POST', body: '{}' });
    console.log(`swept\t${r.accounts}\t${r.spaces}\t${r.kept}\t${r.roles}`);
  } else if (cmd === 'ergebnisse' && /^\d+$/.test(arg ?? '')) {
    console.log(JSON.stringify(await ruf(`/admin/testgeraete/ergebnisse?nach=${arg}`, { method: 'GET' })));
  } else if (cmd === 'vorrang' && /^\d+$/.test(arg ?? '') && rest.length) {
    await ruf('/admin/testgeraete/vorrang', { method: 'POST', body: JSON.stringify({ at: Number(arg), sections: rest }) });
    console.log(`vorrang\t${rest.length}`);
  } else if (cmd === 'auftrag' && arg && rest[0] && (rest.length === 1 || (rest.length === 2 && rest[1] === 'ende'))) {
    const action = rest[1] === 'ende' ? 'ende' : 'start';
    const r = await ruf('/admin/testgeraete/auftrag', { method: 'POST', body: JSON.stringify({ role: arg, scenario: rest[0], action }) });
    // 5794i: ending prints the device's answer, if it gave one (the test node's Code A).
    console.log(`auftrag\t${action === 'start' ? 'gestartet' : r.ended ? 'beendet' : 'war nicht offen'}${r.answer ? `\tantwort=${r.answer}` : ''}`);
  } else if (cmd === 'grabsteine' && (arg === undefined || /^\d+$/.test(arg))) {
    const { tombstones } = await ruf(`/admin/testgeraete/grabsteine?n=${arg ?? 30}`, { method: 'GET' });
    for (const t of tombstones) console.log(`${t.deletedAt ?? '-'}\t${t.reason ?? '-'}\t${t.role ?? '-'}`);
  } else if (cmd === 'widerruf' && (arg === undefined || /^\d+$/.test(arg))) {
    const { revocations, recorded = [] } = await ruf(`/admin/testgeraete/widerruf?stunden=${arg ?? 24}`, { method: 'GET' });
    for (const r of revocations) console.log(`${r.createdAt ?? '-'}\t${r.action ?? '-'}\tziel=${r.target} (${r.targetRole ?? '-'})\taussteller=${r.issuer} (${r.issuerRole ?? '-'})\tausgestellt=${r.issuedAt ?? '-'}`);
    // 6253: the sweep-proof record (a revocation against a test role's device) — the same line, `festgehalten` at its end.
    for (const r of recorded) console.log(`${r.createdAt ?? '-'}\t${r.action ?? '-'}\tziel=${r.target} (${r.targetRole ?? '-'})\taussteller=${r.issuer} (${r.issuerRole ?? '-'})\tausgestellt=${r.issuedAt ?? '-'}\tfestgehalten`);
    if (!revocations.length && !recorded.length) console.log('keine');
  } else if (cmd === 'diagnosen' && (arg === undefined || /^\d+$/.test(arg))) {
    console.log(JSON.stringify(await ruf(`/admin/testgeraete/diagnosen?tage=${arg ?? 1}`, { method: 'GET' })));
  } else if (cmd === 'freigeben' && arg && (rest.length === 0 || (rest.length === 1 && rest[0] === 'weg'))) {
    const r = await ruf('/admin/testgeraete/freigeben', { method: 'POST', body: JSON.stringify({ role: arg, force: rest[0] === 'weg' }) });
    console.log(r.freed ? `${arg}: frei` : `${arg}: war nicht vergeben`);
  } else {
    console.error('Aufruf: node testgeraete-reset.mjs liste | sweep | freigeben <rolle> [weg] | ergebnisse <nach-id> | vorrang <ms> <abschnitt>… | auftrag <rolle> <szenario> [ende] | grabsteine [n] | widerruf [stunden] | diagnosen [tage]');
    process.exit(2);
  }
} catch (e) {
  console.error(`testgeraete-reset: ${e?.cause?.message || e?.message || e}`);
  process.exit(1);
}
