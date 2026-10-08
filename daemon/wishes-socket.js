// 2702x — the node's local door for whoever runs it (for us: KZ's board, the
// tab „Wünsche“, 2702y). A Unix socket in the data directory, nothing on the
// network: `<dataDir>/wishes.sock`, mode 0600, the directory 0700 — only the
// account the node runs as reaches it. One JSON request per line, one JSON
// answer per line, with the request's `id`:
//
//   {"id":1,"op":"status"}
//     → {"id":1,"ok":true,"result":{nodeId,spaceId,moderating,label,rosterAt,members,counts}}
//   {"id":2,"op":"list"}
//     → {"id":2,"ok":true,"result":{records:{<kind>:[…]},names:{<memberId>:<name>},moderators:[…]}}
//   {"id":3,"op":"write","kind":"verdict","fields":{"itemId":…,"itemKind":"wish","status":"geplant","reason":"…"}}
//     → {"id":3,"ok":true,"result":{record,sent}}  or  {"id":3,"ok":false,"error":"not_moderating"}
//   {"id":4,"op":"refresh"}  — ask the founder's devices for a snapshot
//
// 2702y — the moderation as the app does it (daemon/wishes-moderation.js):
//   {"op":"moderation"} → {rules, queue, people}   the reports queue and the people with points/locks
//   {"op":"preview","personId":…,"offence":"spam"|"insult"} → {current, add, total, lockDays, until, banSuggest}
//   {"op":"verdicts","items":[{itemId,itemKind}],"status":…,"reason":…} → {results, audience}
//   {"op":"hide","targetId":…,"targetKind":…,"hidden":true,"reason":…}
//   {"op":"decide","targetId":…,"targetKind":…,"offence":…,"outcome":"violation"|"hide-only"|"no-violation","hideReason":…}
//   {"op":"lock","personId":…,"days":7,"reason":…} · {"op":"lift","personId":…} · {"op":"revoke","targetId":…}
//
// `sent` counts the sealed frames the node handed to the server for the
// devices on the founder's list — no device answers, so it says nothing about
// arrival (2702fh: frames that the app's inbox gate dropped counted too).
//
// `write` takes the node's kinds only (verdict, hide, decision, lock,
// lockNote); id, house, name and stamp are the node's. Nothing else is
// reachable here: no key, no member list beyond names, no sending of anything
// but the node's own records.

import { createServer } from 'net';
import { chmodSync, existsSync, unlinkSync } from 'fs';
import { resolve } from 'path';

const LINE_MAX = 1_000_000;

export function wishesSocketPath(dataDir) {
  return resolve(dataDir, 'wishes.sock');
}

export function startWishesSocket({ dataDir, wishes, log = () => {} }) {
  const path = wishesSocketPath(dataDir);
  try { chmodSync(dataDir, 0o700); } catch (err) { log(`[wishes-socket] chmod ${dataDir}: ${err.message}`); }
  if (existsSync(path)) { try { unlinkSync(path); } catch {} }

  const done = (r) => (r.ok ? { ok: true, result: { record: r.record, sent: r.sent } } : { ok: false, error: r.error });

  async function answer(req) {
    switch (req?.op) {
      case 'status': return { ok: true, result: wishes.status() };
      case 'list': return { ok: true, result: wishes.list() };
      case 'refresh': return { ok: true, result: { asked: await wishes.requestFromFounder() } };
      case 'write': {
        const r = await wishes.write(String(req.kind ?? ''), req.fields);
        return r.ok ? { ok: true, result: { record: r.record, sent: r.sent } } : { ok: false, error: r.error };
      }
      // 2702y — the moderation as the app does it.
      case 'moderation': return { ok: true, result: wishes.moderation() };
      case 'preview': return { ok: true, result: wishes.preview(req.personId, req.offence) };
      case 'verdicts': return { ok: true, result: await wishes.verdicts(req.items, req.status, req.reason) };
      case 'hide': return done(await wishes.hide(req.targetId, req.targetKind, req.hidden, req.reason));
      case 'decide': return done(await wishes.decide(req));
      case 'lock': return done(await wishes.setLock(req.personId, req.days, req.reason));
      case 'lift': return done(await wishes.liftLock(req.personId));
      case 'revoke': return done(await wishes.revokePoints(req.targetId));
      default: return { ok: false, error: 'unknown_op' };
    }
  }

  const server = createServer((conn) => {
    let buf = '';
    conn.setEncoding('utf8');
    conn.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > LINE_MAX) { conn.destroy(); return; }
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let req;
        try { req = JSON.parse(line); } catch { conn.write(JSON.stringify({ id: null, ok: false, error: 'bad_json' }) + '\n'); continue; }
        answer(req)
          .catch((err) => ({ ok: false, error: `internal: ${err.message}` }))
          .then((res) => { try { conn.write(JSON.stringify({ id: req?.id ?? null, ...res }) + '\n'); } catch {} });
      }
    });
    conn.on('error', () => {});
  });

  return new Promise((resolveStart, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      try { chmodSync(path, 0o600); } catch {}
      log(`[wishes-socket] listening on ${path}`);
      resolveStart({
        path,
        close() { return new Promise((r) => server.close(() => { try { unlinkSync(path); } catch {} r(); })); },
      });
    });
  });
}
