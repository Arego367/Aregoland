// 3895 — THE AREGOLAND HOUSE REPORTS ITSELF (card 6.73 „House counts").
//
// There is no test node rig (Aras, 3299at): the points of card 6.73 that need
// a node are judged from the real Aregoland house's node on KZ instead. Its
// log already writes one line for every event those points check — but the
// lines carry short device ids, and they sit in a journal no seat may read.
//
// So the node counts them. Every checked line becomes a counter (how often,
// how many, the time of the last one), a few things are states (line up,
// the house group's epoch, where posts are kept). Only when `NODE_DIAG=1` —
// set on kz-node alone, by its button (`knoten-update`) — the node writes
// them every minute to `diag.json` in its own data folder; CC on the same
// machine reads that file (`GET /cc/api/house-diag`). Nothing new leaves the
// node, and every other house is unchanged.
//
// What stands in the file: names from the lists below, numbers, ISO times,
// and reasons only from a fixed list of words (else `andere`). Never an id,
// a name, a room or content: a line is matched, never copied.

import { writeFileSync, renameSync, readFileSync } from 'fs';
import { resolve } from 'path';

export const DIAG_EVERY_MS = 60_000;
export const DIAG_FILE = 'diag.json';

const num = (s) => { const n = Number(s); return Number.isSafeInteger(n) && n >= 0 ? n : 0; };

/** Reason words that may pass on, per counter; anything else reads `andere`. */
export const DIAG_REASONS = {
  house_state_refused: ['wrong_house', 'roster', 'no_founder_anchor', 'founder_unknown', 'not_from_founder', 'no_own_grant'],
  name_not_taken: ['hat_schon_einen', 'haus_fragt_nach_keinem', 'leer'],
  join_not_done: ['bad_request', 'failed', 'founder_online', 'no_grant', 'not_an_invite', 'not_for_node', 'abgelehnt'],
};

const reason = (counter, raw) => {
  const word = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  return DIAG_REASONS[counter].includes(word) ? word : 'andere';
};

/**
 * The checked log lines, first match wins. `count` is how much one line adds
 * (default 1); `reason` picks the reason word; `state` sets states from it.
 * Each pattern is held against the line the source really writes by
 * daemon/diag.smoke.mjs, so a reworded line fails there, not quietly here.
 */
export const DIAG_RULES = [
  // P179 — the house state while the founder is away (house-sync.js)
  { name: 'sync_no_founder', re: /^\[sync\] Haus-Stand an \S+ \(Anfrage, kein Gründer-Gerät da\)/ },
  { name: 'sync_on_open', re: /^\[sync\] Haus-Stand an \S+ \(beim Öffnen,/ },
  { name: 'sync_pushed', re: /^\[sync\] Haus-Stand an (\d+) Geräte/, count: (m) => num(m[1]) },
  { name: 'sync_failed', re: /^\[sync\] Nachreichen:/ },
  // P180 — posts and channel keys while the author is away (chat-catchup.js, node-key-answer.js)
  { name: 'catchup_posts', re: /^\[catchup\] (\d+) Beiträge an /, count: (m) => num(m[1]) },
  { name: 'channel_keys_forwarded', re: /^\[keys\] (\d+) Kanal-Schlüssel an .* weitergegeben \(Autor nicht da\)/, count: (m) => num(m[1]) },
  { name: 'channel_key_refused', re: /^\[keys\] Schlüssel-Frage von .* keine Antwort/ },
  { name: 'channel_keys_held', re: /^\[keys\] Kanal-Schlüssel von .* gehalten/ },
  // P181 — folder keys for a new member (node-folder-keys.js)
  { name: 'folder_keys_held', re: /^\[cloud\] (\d+) Ordner-Schlüssel vom Gründer gehalten/, count: (m) => num(m[1]) },
  { name: 'folder_keys_sent', re: /^\[cloud\] (\d+) Ordner-Schlüssel an .* vom Knoten/, count: (m) => num(m[1]) },
  // P164/P176 — the house state the node holds (house-state.js)
  {
    name: 'house_state_taken', re: /^\[haus\] Haus-Stand übernommen: (\d+) Mitglieder(, Gründer gewechselt)?/,
    state: (m, s, bump) => { s.members = num(m[1]); if (m[2]) bump('founder_changed', 1); },
  },
  { name: 'house_state_refused', re: /^\[haus\] Haus-Stand von .* nicht übernommen: (\S+)/, reason: (m) => m[1] },
  // P182/P184 — admissions without the founder (house-state.js, node-admission.js)
  { name: 'admitted_admin', re: /^\[haus\] \S+ aufgenommen \(von einem Admin angenommen/ },
  { name: 'admitted_invite', re: /^\[haus\] \S+ aufgenommen \(Einladung des Gründers/ },
  { name: 'name_taken', re: /^\[haus\] Name von \S+ übernommen \(/ },
  { name: 'name_not_taken', re: /^\[haus\] Name von \S+ nicht übernommen \(([^)]*)\)/, reason: (m) => m[1] },
  { name: 'join_waits_founder', re: /^\[haus\] Beitritt von \S+ ohne gültiges Bündel — wartet auf den Gründer/ },
  { name: 'join_waits_admins', re: /^\[haus\] Beitrittsanfrage von \S+ wartet auf die Admins/ },
  { name: 'decision_without_right', re: /^\[haus\] Entscheidung über einen Beitritt von \S+ ohne das Recht/ },
  { name: 'join_not_taken', re: /^\[haus\] Beitritt von \S+ nicht übernommen: (\S+)/, reason: (m) => m[1] },
  { name: 'join_not_done', re: /^\[haus\] Beitritt von \S+ nicht ausgeführt: (\S+)/, reason: (m) => m[1] },
  // P185 — tasks for a member who was away (node-room-tasks.js)
  { name: 'tasks_handed', re: /^\[aufgaben\] (\d+) Aufgaben an .* nachgereicht/, count: (m) => num(m[1]) },
  { name: 'task_change_refused', re: /^\[aufgaben\] Änderung .* nicht übernommen/ },
  // P174/P186 — the house's MLS group (node-mls.js, node-mls-committer.js)
  { name: 'mls_joined', re: /^\[mls\] der Haus-Gruppe beigetreten \(Epoche (\d+)\)/, state: (m, s) => { s.mls = 'joined'; s.mls_epoch = num(m[1]); } },
  // 6832: where the group stands, also after a start; and a missed commit made good.
  { name: 'mls_level', re: /^\[mls\] Haus-Gruppe (?:auf dem Stand|weiter) \(Epoche (\d+)\)/, state: (m, s) => { s.mls = 'joined'; s.mls_epoch = num(m[1]); } },
  { name: 'mls_asked', re: /^\[mls\] Haus-Gruppe: Epoche \d+ hinter/, state: (m, s) => { s.mls = 'behind'; } },
  { name: 'mls_caught_up', re: /^\[mls\] Haus-Gruppe aufgeholt \(Epoche (\d+)\)/, state: (m, s) => { s.mls = 'joined'; s.mls_epoch = num(m[1]); } },
  { name: 'mls_catch_up_failed', re: /^\[mls\] (?:Haus-Gruppe nicht aufgeholt|Antwort zum Aufholen verworfen|Aufholen fehlgeschlagen)/ },
  { name: 'mls_left', re: /^\[mls\] aus der Haus-Gruppe entfernt/, state: (m, s) => { s.mls = 'left'; } },
  { name: 'welcome_rejected', re: /^\[mls\] Welcome von .* verworfen/ },
  { name: 'mls_apply_failed', re: /^\[mls\] Nachricht der Haus-Gruppe nicht angewandt/ },
  {
    name: 'mls_reconciled', re: /^\[mls\] Haus-Gruppe abgeglichen: (\d+) aufgenommen, (\d+) entfernt \(Epoche (\d+)/,
    state: (m, s, bump) => { bump('mls_reconciled_added', num(m[1])); bump('mls_reconciled_removed', num(m[2])); s.mls = 'joined'; s.mls_epoch = num(m[3]); },
  },
  { name: 'mls_behind', re: /^\[mls\] Haus-Gruppe nicht abgeglichen/ },
  { name: 'mls_reconcile_failed', re: /^\[mls\] Abgleich fehlgeschlagen/ },
  { name: 'keypackage_rejected', re: /^\[mls\] KeyPackage von .* verworfen/ },
  // P170 — the node's own keys (index.js, revocation.js)
  { name: 'olm_bundle_failed', re: /^\[olm\] Bündel nicht veröffentlicht/ },
  { name: 'revoked', re: /^\[knoten\] Aus dem Haus entfernt — alle Schlüssel gelöscht/, state: (m, s) => { s.revoked = true; } },
  // P176 — the public page follows the house (public-page.js)
  { name: 'page_from_house_state', re: /^\[page\] house fields from the house state/ },
  { name: 'page_from_founder', re: /^\[page\] page „.*“ from the founder/ },
  { name: 'page_packet_refused', re: /^\[page\] packet (refused|not openable)/ },
  // P187–P190 — calls over the node (handlers.js, forward-process.js, call-net.js)
  { name: 'sfu_token_issued', re: /^\[handlers\] SFU-Token ausgestellt/ },
  { name: 'sfu_token_refused', re: /^\[handlers\] SFU-Token abgelehnt/ },
  { name: 'sfu_token_error', re: /^\[handlers\] SFU-Token-Fehler/ },
  { name: 'forwarder_running', re: /^\[anruf\] Weiterleiter zu \S+ läuft/ },
  { name: 'forwarder_ended', re: /^\[anruf\] Weiterleiter zu \S+ / },
  // P178 — posts in the house's S3 (house-store.js, house-db.js)
  { name: 'posts_moved_to_s3', re: /^\[store\] (\d+) Beiträge vom Datenträger in den Haus-Speicher verschoben/, count: (m) => num(m[1]) },
  { name: 's3_table_write_failed', re: /^\[store\] Tabelle .* nicht in den Haus-Speicher geschrieben/ },
  // the line to the server (ws-client.js) and the house upkeep (upkeep.js)
  { name: 'line_up', re: /^\[ws\] node_auth_ok/, state: (m, s) => { s.line = 'up'; } },
  { name: 'line_down', re: /^\[ws\] geschlossen/, state: (m, s) => { s.line = 'down'; } },
  { name: 'auth_error', re: /^\[ws\] node_auth_error/, state: (m, s) => { s.line = 'refused'; } },
  { name: 'upkeep_refused', re: /^\[upkeep\] Der Server nimmt das Lebenszeichen noch nicht an/ },
];

/** Every counter name the file can hold: the rules, the ones they bump, the S3 ones. */
export const DIAG_COUNTERS = [
  ...DIAG_RULES.map((r) => r.name),
  'founder_changed', 'mls_reconciled_added', 'mls_reconciled_removed',
  's3_put_ok', 's3_put_failed', 's3_get_ok', 's3_get_failed', 's3_delete_ok', 's3_delete_failed', 's3_list_ok', 's3_list_failed',
];

function readCommit() {
  try {
    const c = readFileSync(new URL('./.commit', import.meta.url), 'utf8').trim();
    return /^[0-9a-f]{40}$/.test(c) ? c : null;
  } catch { return null; }
}

/**
 * The counter. `wrap(log)` gives the log function every module gets: it logs
 * as before and counts the line. `objects(o)` counts the house store's S3
 * calls. `setState` takes the few states only index.js knows.
 */
export function createDiag({ dataDir, now = () => Date.now(), every = DIAG_EVERY_MS, countStoredPosts = () => null } = {}) {
  const startedAt = new Date(now()).toISOString();
  const counters = {};
  const states = { line: 'down', mls: 'none', mls_epoch: null, members: null, revoked: false, commit: readCommit() };
  const file = dataDir ? resolve(dataDir, DIAG_FILE) : null;

  const bump = (name, by = 1, why = null) => {
    if (!DIAG_COUNTERS.includes(name)) return;
    const c = (counters[name] ??= { total: 0, last_at: null });
    c.total += by;
    c.last_at = new Date(now()).toISOString();
    if (why) (c.reasons ??= {})[why] = (c.reasons[why] ?? 0) + 1;
  };

  function note(line) {
    for (const rule of DIAG_RULES) {
      const m = rule.re.exec(line);
      if (!m) continue;
      const by = rule.count ? rule.count(m) : 1;
      bump(rule.name, by, rule.reason ? reason(rule.name, rule.reason(m)) : null);
      rule.state?.(m, states, bump);
      return rule.name;
    }
    return null;
  }

  function snapshot() {
    return {
      v: 1,
      written_at: new Date(now()).toISOString(),
      started_at: startedAt,
      states: { ...states, chat_posts_local: countStoredPosts() },
      counters: JSON.parse(JSON.stringify(counters)),
    };
  }

  function write() {
    if (!file) return;
    try {
      writeFileSync(`${file}.neu`, JSON.stringify(snapshot()), { mode: 0o600 });
      renameSync(`${file}.neu`, file);
    } catch { /* the next minute tries again */ }
  }

  let timer = null;
  return {
    note,
    snapshot,
    write,
    setState(key, value) { states[key] = value; },
    wrap(log) {
      return (...args) => {
        log(...args);
        if (typeof args[0] === 'string') note(args.map(String).join(' '));
      };
    },
    objects(o) {
      if (!o) return o;
      const counted = (verb, fn) => async (...a) => {
        try { const r = await fn(...a); bump(`s3_${verb}_ok`); return r; } catch (err) { bump(`s3_${verb}_failed`); throw err; }
      };
      return { put: counted('put', o.put), get: counted('get', o.get), delete: counted('delete', o.delete), list: counted('list', o.list) };
    },
    start() {
      write();
      timer = setInterval(write, every);
      timer.unref?.();
    },
    stop() { clearInterval(timer); write(); },
  };
}
