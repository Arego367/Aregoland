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
// account and pushes it with no pair room and no chat. A running app takes its
// Nest mail at once (`takeNestMailOnWake`).
//
// WHICH KIND (7434). `as` names what the mail is worth to the person
// (`nest-mail-kind.js`): a message, a file, an appointment … or nothing to
// see, then the wake is silent. Before, every mail read „New message", also a
// child's family round. What leaves is that one word — the same the sender's
// own wake-up names to the same server for the same packet; not the sender,
// not the chat, not the size. A server from before ignores `as`.
//
// ONLY WHILE IT IS NEWS (7434). A wake that goes out later than its burst (the
// minute's pacing, a line that was down) counts only mails that still wait
// here: what a device of the owner took meanwhile was seen or told there.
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
import { SILENT, wakeRank } from './nest-mail-kind.js';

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

/** At most this many mail ids are remembered per owed wake. */
const MAILS_MAX = 200;

/** The owed wakes: `{ to, kind, since, mails: [{ id, at }] }`. What an older Nest left is dropped. */
function readOwed(store) {
  try {
    const v = JSON.parse(store.get(KEY_OWED) || 'null');
    if (!Array.isArray(v)) return [];
    return v.filter((w) => w && typeof w.to === 'string' && typeof w.kind === 'string' && Number.isFinite(w.since) && Array.isArray(w.mails));
  } catch {
    return [];
  }
}

/**
 * The Nest's side. `kept({ id, kind })` is called for every newly kept mail;
 * `waits(id)` says whether a mail still lies here; `lineUp()` when the line comes up; `handle(msg)` takes the server's
 * `push_wakeup_result` off the line (false for a result it did not ask for).
 */
export function createNestMailWake({
  store, line, nestId, listDevices, waits = () => true, log = () => {},
  answerMs = WAKE_ANSWER_MS, perRound = WAKES_PER_ROUND,
  firstDelayMs = FIRST_DELAY_MS, gapMs = GAP_MS, owedMaxMs = OWED_MAX_MS, now = () => Date.now(),
}) {
  const waiting = new Map(); // req → resolve
  let seq = 0;
  let timer = null;
  let running = false;
  let again = false;
  let lastSendAt = 0;
  /** Kept mails not yet turned into owed wakes (the device list is read at send). */
  let fresh = [];

  function wakeOne(target, as) {
    const req = `nm${Date.now().toString(36)}${(seq++).toString(36)}`;
    return new Promise((resolve) => {
      const t = setTimeout(() => { waiting.delete(req); resolve(null); }, answerMs);
      t.unref?.();
      waiting.set(req, (status) => { clearTimeout(t); waiting.delete(req); resolve(status); });
      // No content, no sender: who, to whom, which kind — nothing else.
      if (!line.send({ type: 'push_wakeup', req, device_id: nestId, target_device_id: target, kind: 'nestmail', as })) {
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
      const save = (list) => store.set(KEY_OWED, list.length ? JSON.stringify(list) : 'null');
      const before = readOwed(store);
      let owed = before.filter((w) => now() - w.since <= owedMaxMs);
      if (owed.length < before.length) {
        log(`[nest-mail-wake] ${before.length - owed.length} Weckrufe nicht zugestellt — aufgegeben, die Geräte holen beim nächsten Start ab.`);
        save(owed);
      }
      if (fresh.length) {
        const devices = await listDevices();
        if (devices) {
          const mails = fresh;
          fresh = [];
          for (const to of new Set(devices)) {
            for (const { id, kind, at } of mails) {
              let w = owed.find((x) => x.to === to && x.kind === kind);
              if (!w) { w = { to, kind, since: at, mails: [] }; owed.push(w); }
              w.mails = [...w.mails, { id, at }].slice(-MAILS_MAX);
            }
          }
          save(owed);
        } else if (!owed.length) {
          // The list could not be read: try again after the gap.
          log('[nest-mail-wake] Neue Post — Geräteliste gerade nicht lesbar, nächster Versuch.');
          schedule(gapMs);
          return;
        }
      }
      if (!owed.length) return;
      // Not online: the line's comeback (`lineUp`) sends.
      if (!line.isOnline()) return;
      const wait = nextIn();
      if (wait > 0) { schedule(wait); return; }
      // 7434: past its own burst a mail counts only while it still waits here.
      const news = (m) => now() - m.at <= 2 * firstDelayMs || waits(m.id);
      owed = owed.map((w) => ({ ...w, mails: w.mails.filter(news) })).filter((w) => w.mails.length);
      // A device that gets a notice runs and takes everything: no silent wake beside it.
      const told = new Set(owed.filter((w) => w.kind !== SILENT).map((w) => w.to));
      owed = owed.filter((w) => w.kind !== SILENT || !told.has(w.to));
      owed.sort((x, y) => wakeRank(x.kind) - wakeRank(y.kind));
      if (!owed.length) { save(owed); return; }
      lastSendAt = now();
      const left = [];
      let sent = 0;
      let woken = 0;
      for (const w of owed) {
        if (sent >= perRound) { left.push(w); continue; }
        sent += 1;
        const status = await wakeOne(w.to, w.kind);
        // Not sent, no answer, or the slot full: owed again. Any other answer
        // (200, or a refusal that will not change) ends it for this device.
        if (status === null || status === 429) left.push(w);
        else if (status !== 200) log(`[nest-mail-wake] Wecken abgelehnt (${status}).`);
        else woken += 1;
      }
      log(`[nest-mail-wake] Neue Post — ${woken}/${owed.length} Weckrufe an eigene Geräte.`);
      save(left);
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
    kept({ id, kind }) {
      fresh.push({ id, kind, at: now() });
      schedule(Math.max(firstDelayMs, nextIn()));
    },
    /** The line is up again — what is still owed goes now (paced). */
    lineUp() {
      if (fresh.length || readOwed(store).length) schedule(nextIn());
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
