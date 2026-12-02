// 5563 — the Nest wakes its owner's devices when a NEW reason for attention
// appears (5152, Aras Q1219; card 10 10.62 „The Nest wakes its owner's devices").
//
// WHY. „Braucht deine Aufmerksamkeit" on the Nest page (10.60) is only seen by
// someone who opens the app. A Nest whose update failed or whose host waits on
// security updates would otherwise sit there until somebody happens to look.
//
// WHAT. The Nest keeps the set of its own attention keys — the same keys as
// the app's `attentionReasons` (src/app/components/cloud/nest-state.ts):
//   failed:<error>    the last update failed (a new error = a new key)
//   never:<version>   a version waits under „Nie" (a newer one = a new key)
//   security:<since>  host security updates wait longer than 3 days (a new wait = a new key)
//   reboot            the host needs a reboot
//   noUpdater         this Nest has no updater
//   full              the Nest's storage is full
//   leaving:<until>   5675: the owner removed this guest place — read-only
//                     until <until> (ms), then wiped. A guest place carries
//                     only `full` and this: nothing of the owner's machine.
// (`rest` never comes from here: this Nest always seals at rest, `rest: 1`.)
// The last set lies in nest.db (the first round only lays it down). When a key appears that was not in it, every
// own device of the account (the server's device list) gets a content-free
// `push_wakeup` of kind `nest` over the Nest's proven line. The frame names
// neither the reason nor anything else: the woken device asks the Nest itself
// (`settleNestWake`, 10.62). A gone key just drops out of the set — when it
// comes back it is new again.
//
// WHEN. Only on the rounds the Nest already runs (the storage round every
// 5 min, which also sees a new status.json of the root updater) — no timer of
// its own. Devices not reached yet (line down, the server's 5/min slot full)
// stay owed in nest.db and are tried again on the next round.
//
// This file is imported by index.js only — nest-update.js must keep importing
// nothing new (an older root updater copies only SELF_FILES, 5352).

import { SECURITY_ATTENTION_DAYS, hostStateForApp, normalizePolicy, readStatusFile, updateRequested, updateStateForApp } from './nest-update.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long one wake waits for the server's answer on the line. */
export const WAKE_ANSWER_MS = 15_000;
/** The server's silent slot per sender (5/min) — at most this many per round. */
export const WAKES_PER_ROUND = 5;
export const KEY_LAST_SET = 'attention_keys';
export const KEY_OWED = 'attention_wake_owed';

/**
 * The attention keys of this Nest, in the app's order. Pure: `update` and
 * `host` are the blocks GET /nest/settings carries, `full` the storage level.
 */
export function attentionKeys({ update, host, full, guest = false, leaving = null }, now = Date.now()) {
  const out = [];
  // 5675: a guest place — its devices hear of its space and of its end, never of the owner's machine.
  if (guest) {
    if (full) out.push('full');
    if (leaving != null) out.push(`leaving:${leaving}`);
    return out;
  }
  const up = update ?? null;
  const updating = up?.state === 'updating' || up?.state === 'requested';
  if (up?.state === 'failed') out.push(`failed:${up.lastError ?? ''}`);
  if (up?.installed && up.mode === 'nie' && up.available && !updating) out.push(`never:${up.available}`);
  if (host?.securityPending && host.securitySince) {
    const at = Date.parse(host.securitySince);
    if (!Number.isNaN(at) && now - at > SECURITY_ATTENTION_DAYS * DAY_MS) out.push(`security:${host.securitySince}`);
  }
  if (host?.reboot) out.push('reboot');
  if (!up || !up.installed) out.push('noUpdater');
  if (full) out.push('full');
  return out;
}

/** The keys in `current` that were not in `last`. */
export function newKeys(current, last) {
  const before = new Set(last);
  return current.filter((k) => !before.has(k));
}

function readList(store, key) {
  try {
    const v = JSON.parse(store.get(key) || 'null');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

/**
 * The Nest's side. `round()` is called from the rounds it already runs;
 * `handle(msg)` takes the server's `push_wakeup_result` off the line.
 */
export function createNestAttention({
  store, line, nestId, readState, listDevices, log = () => {},
  answerMs = WAKE_ANSWER_MS, perRound = WAKES_PER_ROUND, now = () => Date.now(),
}) {
  const waiting = new Map(); // req → resolve
  let running = false;
  let seq = 0;

  function wakeOne(target) {
    const req = `nw${Date.now().toString(36)}${(seq++).toString(36)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(req); resolve(null); }, answerMs);
      timer.unref?.();
      waiting.set(req, (status) => { clearTimeout(timer); waiting.delete(req); resolve(status); });
      // No content, no reason: who, to whom, which kind — nothing else.
      if (!line.send({ type: 'push_wakeup', req, device_id: nestId, target_device_id: target, kind: 'nest' })) {
        waiting.get(req)?.(null);
      }
    });
  }

  async function round() {
    if (running) return;
    running = true;
    try {
      const state = await readState();
      const current = attentionKeys(state, now());
      const last = readList(store, KEY_LAST_SET);
      // The very first round only lays the set down: what stands already when
      // this version starts is not new (the page shows it when opened).
      // 5675: a place's end is told even then — its 30 days must not pass unheard.
      const fresh = last === null ? current.filter((k) => k.startsWith('leaving:')) : newKeys(current, last);
      store.set(KEY_LAST_SET, JSON.stringify(current));
      let owed = readList(store, KEY_OWED) ?? [];
      if (fresh.length > 0) {
        const devices = await listDevices();
        if (!devices) {
          // The list could not be read: owe it to everyone, the next round asks again.
          owed = ['*'];
          log(`[nest-attention] Neuer Grund (${fresh.length}) — Geräteliste gerade nicht lesbar, nächste Runde.`);
        } else {
          owed = [...new Set(devices)];
          log(`[nest-attention] Neuer Grund (${fresh.length}) — wecke ${owed.length} eigene Geräte.`);
        }
        store.set(KEY_OWED, JSON.stringify(owed));
      }
      if (owed.length === 0) return;
      if (owed.includes('*')) {
        const devices = await listDevices();
        if (!devices) return;
        owed = [...new Set(devices)];
        store.set(KEY_OWED, JSON.stringify(owed));
      }
      if (!line.isOnline()) return;
      const left = [];
      let sent = 0;
      for (const target of owed) {
        if (sent >= perRound) { left.push(target); continue; }
        sent += 1;
        const status = await wakeOne(target);
        // Not sent, no answer, or the slot full: owed again. Any other answer
        // (200, or a refusal that will not change) ends it for this device.
        if (status === null || status === 429) left.push(target);
        else if (status !== 200) log(`[nest-attention] Wecken abgelehnt (${status}).`);
      }
      store.set(KEY_OWED, JSON.stringify(left));
      if (left.length) log(`[nest-attention] ${left.length} Geräte noch offen — nächste Runde.`);
    } catch (err) {
      log(`[nest-attention] ${err?.message ?? err}`);
    } finally {
      running = false;
    }
  }

  return {
    round,
    handle(msg) {
      if (msg?.type !== 'push_wakeup_result' || typeof msg.req !== 'string') return false;
      const done = waiting.get(msg.req);
      if (!done) return false;
      done(typeof msg.status === 'number' ? msg.status : null);
      return true;
    },
  };
}

/** What index.js reads each round: the same blocks GET /nest/settings carries, and the storage level. */
export async function nestAttentionState({ cfg, store, nestStorage, guest = false, leaving = null }) {
  const status = cfg.updateStatusDir ? readStatusFile(cfg.updateStatusDir) : null;
  let policy = null;
  try { policy = normalizePolicy(JSON.parse(store.get('update_policy') || 'null')); } catch { policy = normalizePolicy(null); }
  const update = updateStateForApp({ policy, status, requested: cfg.dataDir ? updateRequested(cfg.dataDir) : false });
  const host = hostStateForApp(status);
  let full = false;
  if (nestStorage) {
    let free = null;
    try { free = await nestStorage.diskFreeBytes(); } catch { free = null; }
    try { full = nestStorage.quotaStatus(free).level === 'full'; } catch { full = false; }
  }
  return { update, host, full, guest, leaving };
}
