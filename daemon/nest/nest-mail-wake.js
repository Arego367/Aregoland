// 6291 — the Nest wakes its owner's devices when it keeps new mail (6259,
// Aras 6259am: „Wenn mein Nest etwas bekommt und mein App ist zu, er soll mich
// wecken"; card 10 10.62 „The Nest wakes its owner's devices").
//
// WHY. A contact's packet that found none of my devices lies at my Nest
// (nest-mail.js). Before this, nobody was told: my devices took it at their
// next start or minute round — with every app ended, that was whenever I
// happened to open one.
//
// WHAT. Every mail the mailbox keeps NEW (`mailStore.put` → true; a double, a
// refusal or a full box wakes nobody) owes a wake to every own device of the
// account (the server's device list, as nest-attention.js). The wake is the
// same content-free `push_wakeup` over the Nest's proven line, kind
// `nestmail`: the server takes it only towards a device of the Nest's own
// account and pushes it as a plain `message` wake-up with no pair room and no
// chat — the device shows the usual coarse „New message", and a running app
// takes its Nest mail at once (`takeNestMailOnWake`). Nothing of the mail
// leaves: not the sender, not the kind, not the size. Only delivery kinds come
// to a Nest at all (nest-mail-send.ts), so every kept mail is something for
// the person.
//
// PACED. A burst of mails is one wake: the first kept mail waits FIRST_DELAY_MS
// for the rest, and a device is woken at most once per GAP_MS. At most
// PER_ROUND wakes go out per send (the server's 5/min slot per sender, shared
// with nest-attention). A device not reached (line down, no answer, slot
// full) stays owed in nest.db and is tried again after GAP_MS and whenever the
// line comes up — for at most OWED_MAX_MS: after that the next start of the
// app takes the mail anyway (it asks its Nest first, 6259 point 5).
//
// This file is imported by index.js only.

import { WAKE_ANSWER_MS, WAKES_PER_ROUND } from './nest-attention.js';

/** How long the first kept mail waits for the rest of its burst. */
export const FIRST_DELAY_MS = 2_000;
/** A device is woken for mail at most once in this time. */
export const GAP_MS = 60_000;
/** An owed wake is given up after this — the app's next start takes the mail anyway. */
export const OWED_MAX_MS = 60 * 60 * 1000;
export const KEY_OWED = 'mail_wake_owed';

/** 5673: a child's place keeps its owed list in memory only (no time on the host's disk). */
export function memoryStore() {
  const m = new Map();
  return { get: (k) => m.get(k) ?? null, set: (k, v) => { m.set(k, v); } };
}

function readOwed(store) {
  try {
    const v = JSON.parse(store.get(KEY_OWED) || 'null');
    if (!v || typeof v !== 'object' || !Array.isArray(v.devices) || !Number.isFinite(v.since)) return null;
    return { devices: v.devices.filter((x) => typeof x === 'string'), since: v.since };
  } catch {
    return null;
  }
}

/**
 * The Nest's side. `kept()` is called for every newly kept mail; `lineUp()`
 * when the line comes up; `handle(msg)` takes the server's
 * `push_wakeup_result` off the line (false for a result it did not ask for).
 */
export function createNestMailWake({
  store, line, nestId, listDevices, log = () => {},
  answerMs = WAKE_ANSWER_MS, perRound = WAKES_PER_ROUND,
  firstDelayMs = FIRST_DELAY_MS, gapMs = GAP_MS, owedMaxMs = OWED_MAX_MS, now = () => Date.now(),
}) {
  const waiting = new Map(); // req → resolve
  let seq = 0;
  let timer = null;
  let running = false;
  let again = false;
  let lastSendAt = 0;
  /** A kept mail not yet turned into owed devices (the device list is read at send). */
  let fresh = false;

  function wakeOne(target) {
    const req = `nm${Date.now().toString(36)}${(seq++).toString(36)}`;
    return new Promise((resolve) => {
      const t = setTimeout(() => { waiting.delete(req); resolve(null); }, answerMs);
      t.unref?.();
      waiting.set(req, (status) => { clearTimeout(t); waiting.delete(req); resolve(status); });
      // No content, no sender, no reason: who, to whom, which kind — nothing else.
      if (!line.send({ type: 'push_wakeup', req, device_id: nestId, target_device_id: target, kind: 'nestmail' })) {
        waiting.get(req)?.(null);
      }
    });
  }

  function schedule(delay) {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void send(); }, Math.max(0, delay));
    timer.unref?.();
  }

  /** The earliest the next send may go: GAP_MS after the last one. */
  const nextIn = () => Math.max(0, lastSendAt + gapMs - now());

  async function send() {
    if (running) { again = true; return; }
    running = true;
    try {
      let owed = readOwed(store);
      if (owed && now() - owed.since > owedMaxMs) {
        log(`[nest-mail-wake] ${owed.devices.length} Geräte nicht erreicht — aufgegeben, sie holen beim nächsten Start ab.`);
        owed = null;
        store.set(KEY_OWED, 'null');
      }
      if (fresh) {
        const devices = await listDevices();
        if (devices) {
          fresh = false;
          owed = { devices: [...new Set([...(owed?.devices ?? []), ...devices])], since: owed?.since ?? now() };
          store.set(KEY_OWED, JSON.stringify(owed));
        } else if (!owed) {
          // The list could not be read: try again after the gap.
          log('[nest-mail-wake] Neue Post — Geräteliste gerade nicht lesbar, nächster Versuch.');
          schedule(gapMs);
          return;
        }
      }
      if (!owed || owed.devices.length === 0) return;
      // Not online: the line's comeback (`lineUp`) sends.
      if (!line.isOnline()) return;
      const wait = nextIn();
      if (wait > 0) { schedule(wait); return; }
      lastSendAt = now();
      const left = [];
      let sent = 0;
      let woken = 0;
      for (const target of owed.devices) {
        if (sent >= perRound) { left.push(target); continue; }
        sent += 1;
        const status = await wakeOne(target);
        // Not sent, no answer, or the slot full: owed again. Any other answer
        // (200, or a refusal that will not change) ends it for this device.
        if (status === null || status === 429) left.push(target);
        else if (status !== 200) log(`[nest-mail-wake] Wecken abgelehnt (${status}).`);
        else woken += 1;
      }
      log(`[nest-mail-wake] Neue Post — ${woken}/${owed.devices.length} eigene Geräte geweckt.`);
      store.set(KEY_OWED, left.length ? JSON.stringify({ devices: left, since: owed.since }) : 'null');
      if (left.length) schedule(gapMs);
    } catch (err) {
      log(`[nest-mail-wake] ${err?.message ?? err}`);
    } finally {
      running = false;
      if (again) { again = false; schedule(Math.max(firstDelayMs, nextIn())); }
    }
  }

  return {
    /** A mail was newly kept — wake the owner's devices (after the burst, paced). */
    kept() {
      fresh = true;
      schedule(Math.max(firstDelayMs, nextIn()));
    },
    /** The line is up again — what is still owed goes now (paced). */
    lineUp() {
      if (fresh || readOwed(store)) schedule(nextIn());
    },
    handle(msg) {
      if (msg?.type !== 'push_wakeup_result' || typeof msg.req !== 'string') return false;
      const done = waiting.get(msg.req);
      if (!done) return false;
      done(typeof msg.status === 'number' ? msg.status : null);
      return true;
    },
    close() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
