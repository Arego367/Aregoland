// 3895 — the house counts (daemon/diag.js, card 6.73 „House counts").
//
//  1. Every rule matches a log line the daemon's source really writes — a
//     reworded line fails here, not quietly in the counts.
//  2. Lines with ids, names and free error text leave nothing of them in the
//     snapshot: only known counter names, numbers, times and fixed reasons.
//  3. Amounts add up (posts, keys, MLS added/removed, founder changes).
//  4. The wrapped log still logs; the S3 calls are counted, failures too.
//  5. The file: written in the data folder, only by a node with NODE_DIAG=1,
//     and diag.js ships in the Docker image.
//
// Run: `node daemon/diag.smoke.mjs`.

import { readFileSync, readdirSync, mkdtempSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { createDiag, DIAG_RULES, DIAG_COUNTERS, DIAG_REASONS, DIAG_FILE } from './diag.js';

const here = dirname(fileURLToPath(import.meta.url));
let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// ── 1. every rule against the source ─────────────────────────────────────
/**
 * The log templates of a file. Each `${…}` reads `7` (a digit fits \d+ and
 * \S+); a template also comes once per string literal inside one `${…}`, so
 * `${by === 'admin' ? 'von einem Admin angenommen' : '…'}` yields both lines.
 */
function templates(src) {
  const out = [];
  const re = /\blog\(\s*(`|')/g;
  let m;
  while ((m = re.exec(src))) {
    const q = m[1];
    let i = re.lastIndex;
    const parts = []; // strings, and for a `${…}` the list of what it may read
    let s = '';
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
        let depth = 1; const from = i + 2; i += 2;
        while (i < src.length && depth) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; i++; }
        const literals = [...src.slice(from, i - 1).matchAll(/'([^']*)'/g)].map((x) => x[1]);
        parts.push(s, ['7', ...literals]); s = '';
        continue;
      }
      s += src[i++];
    }
    parts.push(s);
    const plain = (pick) => parts.map((p, k) => (typeof p === 'string' ? p : pick === k ? null : '7'));
    out.push(plain(-1).join(''));
    parts.forEach((p, k) => {
      if (typeof p === 'string') return;
      for (const lit of p.slice(1)) out.push(plain(k).map((x) => (x === null ? lit : x)).join(''));
    });
  }
  return out;
}
const sources = readdirSync(here).filter((f) => f.endsWith('.js') && !f.includes('smoke') && f !== 'diag.js');
const lines = sources.flatMap((f) => templates(readFileSync(join(here, f), 'utf8')));
expect(lines.length > 100, `log templates read from the daemon (${lines.length})`);
for (const rule of DIAG_RULES) {
  expect(lines.some((l) => rule.re.test(l)), `rule ${rule.name} matches a line the source writes`);
}

// ── 2. nothing of an id, name or free text passes ────────────────────────
let t = Date.parse('2026-10-26T10:00:00Z');
const d = createDiag({ now: () => t });
const leaky = [
  '[sync] Haus-Stand an devABCD12… (Anfrage, kein Gründer-Gerät da)',
  '[haus] Beitritt von userQWER… nicht ausgeführt: user-9f8e7d-geheim',
  '[haus] Beitritt von userQWER… nicht ausgeführt: not_for_node',
  '[haus] Haus-Stand von devZXCV9… nicht übernommen: roster',
  '[haus] Haus-Stand von devZXCV9… nicht übernommen: Mallory',
  '[haus] Name von devPOIU1… nicht übernommen (hat schon einen)',
  '[haus] Name von devPOIU1… übernommen (Name + AL-ID)',
  '[page] house fields from the house state: „Geheimhaus“, 5 members',
  '[catchup] 3 Beiträge an devLKJH2… @ space-chat:raum-geheim',
  '[keys] 2 Kanal-Schlüssel an devMNBV3… weitergegeben (Autor nicht da)',
  '[mls] Haus-Gruppe abgeglichen: 2 aufgenommen, 1 entfernt (Epoche 9, kein Gründer-Gerät da)',
  '[mls] Haus-Gruppe abgeglichen: 1 aufgenommen, 0 entfernt (Epoche 11, kein Gründer-Gerät da)',
  '[haus] Haus-Stand übernommen: 12 Mitglieder, Gründer gewechselt',
  '[haus] Haus-Stand übernommen: 13 Mitglieder',
  '[ws] node_auth_ok — Knoten node-SECRETID online für Space space-SECRET',
  '[daemon] Gepairt als node-SECRETID (Space space-SECRET, 0 scoped_rooms)',
];
for (const l of leaky) d.note(l);
const snap = d.snapshot();
const text = JSON.stringify(snap);
for (const bit of ['ABCD12', 'QWER', '9f8e7d', 'geheim', 'Mallory', 'POIU1', 'Geheimhaus', 'LKJH2', 'raum', 'MNBV3', 'SECRET', 'space-', 'node-']) {
  expect(!text.includes(bit), `the snapshot holds nothing of „${bit}“`);
}
expect(Object.keys(snap.counters).every((k) => DIAG_COUNTERS.includes(k)), 'only known counter names');
const allowed = (name, r) => r === 'andere' || (DIAG_REASONS[name] ?? []).includes(r);
expect(Object.entries(snap.counters).every(([k, c]) => Object.keys(c.reasons ?? {}).every((r) => allowed(k, r))), 'only fixed reason words');
expect(snap.counters.join_not_done.reasons.andere === 1 && snap.counters.join_not_done.reasons.not_for_node === 1, 'a free error text reads „andere“, a known code stays');
expect(snap.counters.house_state_refused.reasons.roster === 1 && snap.counters.house_state_refused.reasons.andere === 1, 'house state refusals by fixed reason');
expect(snap.counters.name_not_taken.reasons.hat_schon_einen === 1, 'name refusal reason „hat_schon_einen“');
const isNumOrTime = (v) => v === null || typeof v === 'number' || typeof v === 'boolean' || /^[a-z_]{1,16}$/.test(v) || /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v) || /^[0-9a-f]{40}$/.test(v);
expect(Object.values(snap.states).every(isNumOrTime), 'states are numbers, flags, short words, times or the commit');

// ── 3. amounts ───────────────────────────────────────────────────────────
expect(snap.counters.catchup_posts.total === 3, 'catchup_posts adds the posts of a line (3)');
expect(snap.counters.channel_keys_forwarded.total === 2, 'channel_keys_forwarded adds the keys (2)');
expect(snap.counters.mls_reconciled.total === 2 && snap.counters.mls_reconciled_added.total === 3 && snap.counters.mls_reconciled_removed.total === 1, 'MLS reconcile rounds 2, added 3, removed 1');
expect(snap.states.mls_epoch === 11, 'the MLS epoch is the last one (11)');
expect(snap.counters.house_state_taken.total === 2 && snap.counters.founder_changed.total === 1 && snap.states.members === 13, 'house states 2, founder changed 1, members 13');
expect(snap.states.line === 'up' && snap.counters.line_up.total === 1, 'line up counted and stated');
expect(snap.counters.sync_no_founder.last_at === '2026-10-26T10:00:00.000Z', 'the time of the last one');
expect(d.note('[daemon] Start — server=x') === null, 'an unchecked line counts nothing');

// ── 4. the wrapped log and S3 ────────────────────────────────────────────
const seen = [];
const d2 = createDiag({ now: () => t });
const log = d2.wrap((...a) => seen.push(a));
log('[sync] Haus-Stand an 4 Geräte');
log({ not: 'a string' });
expect(seen.length === 2 && d2.snapshot().counters.sync_pushed.total === 4, 'the wrapped log logs every call and counts sync_pushed 4');
const objects = d2.objects({
  put: async () => {}, get: async () => { throw new Error('503'); }, delete: async () => {}, list: async () => ['k'],
});
await objects.put('aregoland-node/x', Buffer.from('a'));
await objects.get('aregoland-node/x').catch(() => {});
expect((await objects.list('p')).length === 1, 'a counted S3 call still answers');
const c2 = d2.snapshot().counters;
expect(c2.s3_put_ok.total === 1 && c2.s3_get_failed.total === 1 && c2.s3_list_ok.total === 1, 'S3 put ok, get failed, list ok counted');
expect(!JSON.stringify(c2).includes('aregoland-node/x'), 'no object key in the counts');

// ── 5. the file and its wiring ───────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'diag-'));
const d3 = createDiag({ dataDir: dir, now: () => t, countStoredPosts: () => 0 });
d3.note('[mls] der Haus-Gruppe beigetreten (Epoche 4)');
d3.write();
const onDisk = JSON.parse(readFileSync(join(dir, DIAG_FILE), 'utf8'));
expect(onDisk.v === 1 && onDisk.states.mls === 'joined' && onDisk.states.mls_epoch === 4 && onDisk.states.chat_posts_local === 0, 'diag.json holds the states');
expect((statSync(join(dir, DIAG_FILE)).mode & 0o077) === 0, 'diag.json is readable by its owner only');
const index = readFileSync(join(here, 'index.js'), 'utf8');
expect(/process\.env\.NODE_DIAG === '1'\s*\?\s*createDiag\(/.test(index), 'index.js counts only with NODE_DIAG=1');
expect(/if \(diag\) log = diag\.wrap\(baseLog\)/.test(index), 'every module logs through the counter');
expect(/objects: diag \? diag\.objects\(storage\.objects\)/.test(index), 'the house store\'s S3 calls are counted');
expect(/COPY[^\n]*daemon\/diag\.js/.test(readFileSync(join(here, 'Dockerfile'), 'utf8')), 'diag.js ships in the Docker image');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
