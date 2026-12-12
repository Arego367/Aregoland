// The Nest sends for its owner (cover 4220, step 4220ch A, part 3 — 4220cn).
//
// WHAT IT DELIVERS. The owner's waiting deliveries are orders in the pot
// `delivery_order` (src/app/lib/delivery-queue.ts, cover 1817): they travel to
// every own device — and with the sync bridge into this Nest's sync store. An
// order the owner's device could hand on carries `carry` (built when it was
// queued, 4220cm):
//
//   carry = { v:1, id, from, jwk, sealed, nest? }
//     from/jwk  the owner's device that queued it (its key's fingerprint)
//     sealed    PWv1 to the TARGET device of {inner, sig, to, at} — what that
//               device takes as `nest_carry` (nest-carry-receive.ts)
//     nest      { id, sealed } — the same packet for the target's Nest, in the
//               nest_mail form, when the target has a Nest card
//
// THE NEST IS NEVER THE AUTHOR. It cannot read `sealed` and signs nothing that
// goes to the recipient; it only carries what the owner's device sealed and
// signed. Its own key signs nothing here at all.
//
// HOW. Every round (and when the line comes up), per order with `carry` whose
// deadline (`triesUntil`) is not over:
//   * the BRAKE — the same rule as between the owner's devices (1817f): when
//     another device's attempt counter rose, hold off BRAKE_MS by this clock;
//   * the SPACING — 15 s after the first try, doubling to at most 5 min;
//   * send `nest_carry` into `inbox:<target>` (live, nothing stored, S2) and,
//     with `nest`, `nest_mail` with `ackTo` = this Nest into `inbox:<their Nest>`;
//   * count the try in its own slot of `attemptsBy` (written to the sync store,
//     so the owner's devices see it and hold off as from a sister device).
//   * 4354g: an order whose carry names a BODY (a file, moment or attachment
//     of any size, 4354f) never goes into an inbox: the Nest streams the sealed
//     object it holds (`objects`, checked against address, size and hash) over
//     the contact line to the target device (`contactLine.deliverCarry`), and
//     when that device does not take it, as a carried mail to the target's
//     Nest on that Nest's own line (`deliverToNest`, its line key from the
//     order). Without the object or the line it waits; no try is counted.
//   * 4896: a body order may carry a DOOR (`carry.door`, sealed to the target
//     device and signed by the owner's device — a house member who holds no
//     card of this Nest): it rides blind with the knock (`deliverCarry`), and
//     the target opens the line under it for that order only. A refusal the
//     target names as final (FINAL_REFUSALS — 'no_cloud': a house copy for a
//     member without an own cloud) ends this Nest's tries for that order; the
//     owner's devices answer the member's next live word as before.
// A signed receipt — `nest_carry_ack` from the target device, or the target
// Nest's `nest_mail_ack` — removes the order through the sync store. Every own
// device then sees it delivered: the normal state, no new sign (Aras B).
//
// 5975 (option C, C4): the mail for the target's Nest carries `hold:1` inside
// its seal. A target Nest that knows C answers `nest_mail_held` (signed): it
// keeps the mail until one of its owner's devices takes it, at most 7 days.
// Then this Nest stops carrying the bytes (to the target device and its Nest)
// but keeps the order — the own devices keep the clock. It asks the target's
// Nest at most every MAIL_ASK_MS with `nest_mail_ask {id, from, proof, ackTo}`
// (proof = the packet's hash, `carry.nest.proof`); the late `nest_mail_ack`
// removes the order as above. `nest_mail_undeliverable` (nobody took it, the
// target's Nest deleted it) ends the order's trying: its clear `triesUntil`
// becomes now, an own device takes that earlier deadline when it opens the
// order (core nestSeal), and shows the No (0.80, no reason named). The held
// state lives in memory: after a restart the mail goes once more and the
// target's Nest answers `held` again (it keeps a mail once).
//
// 6293 — THE CARRIER WAKES THE TARGET (6259, rule point 3+4). A try that got no
// receipt means the target device was not reached — typically its app is
// ended. From the next try on this Nest asks the server for a content-free wake
// of that device (`push_wakeup` kind `carry`, `for` = the order's author). The
// server sends it as the AUTHOR's plain message wake (the Nest is a device of
// the same account): the target's ban of the author, its pots and the author's
// slot hold, and the device shows the usual coarse „New message". Paced: a
// target is woken at most once per WAKE_GAP_MS for the orders this Nest already
// knew at its last wake (a burst of orders is one wake) — an order first seen
// after that wake is a new message and may wake it at once, as the author's own
// send would (6293u: twelve stale orders held the gap and a fresh message got
// no wake) — and at most WAKES_PER_ORDER times for one order; at most WAKES_PER_TICK
// requests per round (the author's 5/min slot). The server then tells this
// Nest once when that device takes its inbox seat (`carry_target_up`, within
// two hours) and the order's next try goes at once — the message is there when
// the person opens the app. Nothing new reaches the Nest: it already holds the
// target and the author of every order.

import { deriveDeviceIdFromJwk } from './account-crypto.js';
import { mailAnswerSignedData } from './nest-mail.js';

export const CARRY_POT = 'delivery_order';

/**
 * 4307j: what the carrier reads of an order. A sealed one (`{ v: 2, s, carrier }`,
 * sync-store.js) shows only its clear `carrier` part — target, carry,
 * triesUntil, attemptsBy; the rest of the order is sealed to the account. An
 * order from before is read whole, as ever.
 */
const clearPart = (item) => (item && item.v === 2 ? item.carrier : item);
export const CARRY_SPACING_FIRST_MS = 15_000;
export const CARRY_SPACING_MAX_MS = 5 * 60_000;
/** The brake between own devices (BRAKE_MS in delivery-queue.ts). */
export const CARRY_BRAKE_MS = 90_000;
const DEVICE_RE = /^[A-Za-z0-9-]{8,80}$/;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
/** 4896: what a target answers once and for all — this Nest stops trying that order. */
export const FINAL_REFUSALS = new Set(['no_cloud']);
/** 5975: how often this Nest asks the target's Nest about a held mail (core nestMail `askMs`). */
export const MAIL_ASK_MS = 10 * 60_000;
/** 5975: the target Nest's three signed answers. */
const ANSWER_KIND = { nest_mail_ack: 'ack', nest_mail_held: 'held', nest_mail_undeliverable: 'undeliverable' };
/** 6293: a target is woken at most once in this time. */
export const WAKE_GAP_MS = 30 * 60_000;
/** 6293: at most this many wakes for one order. */
export const WAKES_PER_ORDER = 2;
/** 6293: at most this many wake requests per round (the author's 5/min slot). */
export const WAKES_PER_TICK = 3;
/** 6293: how long a wake request waits for the server's answer. */
export const WAKE_ANSWER_MS = 15_000;
/** 6293: the target took its inbox seat — the next try goes after this pause. */
export const TARGET_UP_DELAY_MS = 1_500;
/** 4896: the largest door taken from an order. */
const DOOR_MAX_CHARS = 16 * 1024;

const idHex = (id) => (typeof id === 'string' ? id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase() : '');
const sameId = (a, b) => !!idHex(a) && idHex(a) === idHex(b);

/** What the recipient device signs in its receipt (nest-carry-receive.ts). */
export function carryAckSignedData(id, from, to, at) {
  return `aregoland/nest-carry-ack/v1|${id}|${idHex(from)}|${idHex(to)}|${at}`;
}

async function verify(jwk, sigB64, data) {
  try {
    const { subtle } = globalThis.crypto;
    const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(String(sigB64), 'base64'), new TextEncoder().encode(data));
  } catch {
    return false;
  }
}

function validCarry(c) {
  return !!c && typeof c === 'object' && c.v === 1 && typeof c.id === 'string' && ID_RE.test(c.id)
    && typeof c.from === 'string' && DEVICE_RE.test(c.from) && typeof c.sealed === 'string' && c.sealed.length > 0
    && c.jwk && typeof c.jwk.x === 'string' && typeof c.jwk.y === 'string';
}

/**
 * `syncStore` = the Nest's sync store (sync-store.js), `line` = its outbound
 * line (`send`, `isOnline`). Returns `{ tick(), handle(msg) }` — `handle` is
 * `true` for its own frames.
 */
export function createNestCarrier({
  line, nestId, syncStore, log = () => {}, now = () => Date.now(), stampNow = () => Date.now(),
  // 4354g: the contact line (`nest-contact-line.js`, made after the carrier — a
  // getter) and the store of sealed objects (`nest-storage.js`), for an order
  // that carries a body.
  contactLine = () => null, objects = null,
  wakeGapMs = WAKE_GAP_MS, wakeAnswerMs = WAKE_ANSWER_MS, targetUpDelayMs = TARGET_UP_DELAY_MS,
}) {
  /** Per order id: tries of this Nest, when next, others' attempts seen, held until. */
  const state = new Map();
  /**
   * Orders whose receipt came but whose removal the store did not take yet: an
   * order stamped by an own device whose clock runs ahead outlives a delete
   * stamped now (the store clamps deletes to the present). They are not sent
   * again, and the removal is tried again every round until it holds.
   */
  const delivered = new Map();
  const removeOrder = (id, order, raw) => {
    const gone = Math.max(stampNow(), (Date.parse(order.updatedAt) || 0) + 1);
    // 4307j: a sealed order's deletion note keeps its sealed entry — the
    // owner's devices open it to learn which order went.
    const item = raw && raw.v === 2 ? { v: 2, s: raw.s } : undefined;
    syncStore.applyChanges([{ pot: CARRY_POT, id, op: 'remove', updatedAt: new Date(gone).toISOString(), deletedAt: gone, ...(item ? { item } : {}) }]);
    if (syncStore.itemsOfPot(CARRY_POT).some((r) => r.id === id)) delivered.set(id, true);
    else delivered.delete(id);
  };

  // 6293: the wake of a target not reached — per target hex: when last woken.
  const wokenAt = new Map();
  const wakeWaiting = new Map(); // req → resolve
  let wakeSeq = 0;
  function askWake(owner, target) {
    const req = `cw${Date.now().toString(36)}${(wakeSeq++).toString(36)}`;
    return new Promise((resolve) => {
      const t = setTimeout(() => { wakeWaiting.delete(req); resolve(null); }, wakeAnswerMs);
      t.unref?.();
      wakeWaiting.set(req, (status) => { clearTimeout(t); wakeWaiting.delete(req); resolve(status); });
      // Who, to whom, for whom — no content, no kind of packet, no count.
      if (!line.send({ type: 'push_wakeup', req, device_id: nestId, target_device_id: target, kind: 'carry', for: owner })) {
        wakeWaiting.get(req)?.(null);
      }
    });
  }
  /**
   * 6293: the order's last try got no receipt — wake its target, paced. A
   * refusal ends the wakes for that order; no answer or a full slot leaves it
   * for a later try.
   */
  async function wakeTarget(order, st) {
    const key = idHex(order.target);
    st.wakes = (st.wakes ?? 0) + 1;
    const before = wokenAt.get(key);
    wokenAt.set(key, now());
    const status = await askWake(order.carry.from, order.target);
    if (status === 200) { log('[nest-carrier] Empfänger nicht erreicht — sein Gerät geweckt.'); return; }
    if (status === null || status === 429) {
      st.wakes -= 1;
      if (before === undefined) wokenAt.delete(key); else wokenAt.set(key, before);
      return;
    }
    st.wakeRefused = true;
    log(`[nest-carrier] Wecken des Empfängers abgelehnt (${status}).`);
  }
  const mayWake = (order, st, t) => {
    if (st.tries < 1 || st.wakeRefused || (st.wakes ?? 0) >= WAKES_PER_ORDER) return false;
    const last = wokenAt.get(idHex(order.target));
    // 6293u: the gap holds only orders known at that wake; a newer one is a new message.
    return last === undefined || t - last >= wakeGapMs || (st.wakes ?? 0) === 0 && st.seenAt > last;
  };

  const sendInto = (target, frame) => {
    const room = `inbox:${target}`;
    line.send({ type: 'join', roomId: room });
    line.send({ ...frame, room });
    line.send({ type: 'leave', roomId: room });
  };

  /** The try counts in this Nest's own slot — the owner's devices hold off as from a sister. */
  const countTry = (id, order, raw, rowAt, tries) => {
    // A stamp after the order's own — the store keeps the newer write only.
    const at = new Date(Math.max(stampNow(), (Date.parse(order.updatedAt ?? rowAt) || 0) + 1)).toISOString();
    const counted = { ...order, attemptsBy: { ...(order.attemptsBy ?? {}), [nestId]: tries }, updatedAt: at };
    syncStore.applyChanges([{
      pot: CARRY_POT, id, op: 'upsert', updatedAt: at, origin: 'Nest',
      // 4307j: a sealed order keeps its sealed entry; only its clear part counts on.
      item: raw && raw.v === 2 ? { ...raw, carrier: counted } : counted,
    }]);
  };

  /** 5975: the target's Nest deleted the mail untaken — the order's deadline becomes now (every own device shows the No). */
  const endTrying = (id, order, raw, rowAt) => {
    const t = now();
    if (Number.isFinite(order.triesUntil) && order.triesUntil <= t) return;
    const at = new Date(Math.max(stampNow(), (Date.parse(order.updatedAt ?? rowAt) || 0) + 1)).toISOString();
    const ended = { ...order, triesUntil: t, updatedAt: at };
    syncStore.applyChanges([{
      pot: CARRY_POT, id, op: 'upsert', updatedAt: at, origin: 'Nest',
      item: raw && raw.v === 2 ? { ...raw, carrier: ended } : ended,
    }]);
  };

  /**
   * 4354g: the sealed object a carried body names — only when this Nest holds
   * exactly it (address, sealed size and hash as the order says). The line reads
   * it in pieces; it is never whole in memory.
   */
  const bodyOf = (b) => {
    if (!objects || !b || typeof b.addr !== 'string' || !Number.isSafeInteger(b.size) || b.size <= 0 || !SHA_RE.test(String(b.sha))) return null;
    const row = objects.restObject(b.addr);
    if (!row || row.sizeBytes !== b.size || row.ctHash !== b.sha) return null;
    return { size: b.size, sha: b.sha, read: async (offset, len) => objects.readRangeByAddr(b.addr, offset, len) };
  };

  /** 4354g: to the target device over the line; else to the target's Nest on its own line. */
  const inFlight = new Set();
  async function deliverBody(cl, order, carryFrame, nestFrame, nest, body, door, st) {
    if (inFlight.has(carryFrame.id)) return;
    inFlight.add(carryFrame.id);
    try {
      const r = await cl.deliverCarry(order.target, carryFrame, body, door);
      if (r.ok && r.ack) { await onAck(r.ack); return; }
      if (!r.ok && FINAL_REFUSALS.has(r.why)) {
        // 4896: answered for good — no further try of this Nest for it.
        st.ended = r.why;
        log(`[nest-carrier] große Sendung abgelehnt (${r.why}) — dieses Nest versucht sie nicht mehr.`);
        return;
      }
      if (nestFrame && nest?.line) {
        const n = await cl.deliverToNest({ id: nest.id, line: nest.line }, JSON.stringify(nestFrame), body);
        if (n.ok && n.ack) { await onAck(n.ack); return; }
        log(`[nest-carrier] große Sendung nicht zugestellt (${r.why ?? 'ohne Quittung'} / ${n.why ?? 'ohne Quittung'}).`);
        return;
      }
      log(`[nest-carrier] große Sendung nicht zugestellt (${r.why ?? 'ohne Quittung'}).`);
    } finally {
      inFlight.delete(carryFrame.id);
    }
  }

  const orders = () => syncStore.itemsOfPot(CARRY_POT)
    .map((r) => ({ id: r.id, updatedAt: r.updatedAt, raw: r.item, item: clearPart(r.item) }))
    .filter((r) => r.item && validCarry(r.item.carry) && typeof r.item.target === 'string' && DEVICE_RE.test(r.item.target));

  const othersOf = (order) => Object.entries(order.attemptsBy ?? {})
    .filter(([dev]) => !sameId(dev, nestId))
    .reduce((n, [, v]) => n + (Number.isFinite(v) ? v : 0), 0);

  async function tick() {
    if (line?.isOnline && !line.isOnline()) return 0;
    const t = now();
    let sent = 0;
    let wakes = 0;
    const wake = (order, st) => {
      if (wakes >= WAKES_PER_TICK || !mayWake(order, st, t)) return;
      wakes += 1;
      void wakeTarget(order, st).catch((err) => log(`[nest-carrier] Fehler: ${err.message}`));
    };
    for (const { id, item: order, raw, updatedAt: rowAt } of orders()) {
      if (delivered.has(id)) { removeOrder(id, { ...order, updatedAt: order.updatedAt ?? rowAt }, raw); continue; }
      if (Number.isFinite(order.triesUntil) && t > order.triesUntil) continue;
      const others = othersOf(order);
      let st = state.get(id);
      if (!st) {
        st = { tries: Number(order.attemptsBy?.[nestId]) || 0, nextAt: 0, others, holdUntil: 0, seenAt: t };
        state.set(id, st);
      }
      if (others > st.others) { st.others = others; st.holdUntil = t + CARRY_BRAKE_MS; }
      if (st.ended || t < st.holdUntil) continue;
      const c = order.carry;
      if (st.held) {
        // 5975: the target's Nest keeps it — no bytes again, only the ask.
        const proof = typeof c.nest?.proof === 'string' && SHA_RE.test(c.nest.proof) ? c.nest.proof : null;
        if (proof && DEVICE_RE.test(String(c.nest.id)) && t - (st.askedAt ?? 0) >= MAIL_ASK_MS) {
          st.askedAt = t;
          sendInto(c.nest.id, { type: 'nest_mail_ask', v: 1, id: c.id, from: c.from, proof, ackTo: nestId });
        }
        continue;
      }
      if (t < st.nextAt) continue;
      const { kty, crv, x, y } = c.jwk;
      const jwk = { kty: kty ?? 'EC', crv: crv ?? 'P-256', x, y };
      const carryFrame = { type: 'nest_carry', v: 1, id: c.id, from: c.from, jwk, sealed: c.sealed, carrier: nestId };
      const nestFrame = c.nest && typeof c.nest.id === 'string' && DEVICE_RE.test(c.nest.id) && typeof c.nest.sealed === 'string' && c.nest.sealed
        ? { type: 'nest_mail', v: 1, id: c.id, from: c.from, jwk, sealed: c.nest.sealed, ackTo: nestId } : null;
      if (c.body !== undefined) {
        // 4354g: a body goes only over the contact line, streamed from the sealed
        // object this Nest holds; without the object or the line it waits (no try counted).
        const body = bodyOf(c.body);
        const cl = contactLine();
        if (!body || !cl) continue;
        wake(order, st);
        st.tries += 1;
        st.nextAt = t + Math.min(CARRY_SPACING_MAX_MS, CARRY_SPACING_FIRST_MS * 2 ** (st.tries - 1));
        countTry(id, order, raw, rowAt, st.tries);
        sent++;
        // 4896: a door for a target without this Nest's card rides with the knock, blind.
        const door = typeof c.door === 'string' && c.door && c.door.length <= DOOR_MAX_CHARS ? { from: c.from, jwk, sealed: c.door } : null;
        void deliverBody(cl, order, carryFrame, nestFrame, c.nest, body, door, st).catch((err) => log(`[nest-carrier] Fehler: ${err.message}`));
        continue;
      }
      wake(order, st);
      sendInto(order.target, carryFrame);
      if (nestFrame) sendInto(c.nest.id, nestFrame);
      st.tries += 1;
      st.nextAt = t + Math.min(CARRY_SPACING_MAX_MS, CARRY_SPACING_FIRST_MS * 2 ** (st.tries - 1));
      sent++;
      countTry(id, order, raw, rowAt, st.tries);
    }
    for (const id of [...delivered.keys()]) if (!syncStore.itemsOfPot(CARRY_POT).some((r) => r.id === id)) delivered.delete(id);
    if (sent) log(`[nest-carrier] ${sent} wartende Sendung(en) zugestellt (versucht).`);
    return sent;
  }

  async function onAck(msg) {
    const id = msg.id;
    const row = orders().find((r) => r.item.carry.id === id);
    if (!row) return;
    const order = row.item;
    const c = order.carry;
    const jwk = msg.jwk;
    if (!jwk || typeof msg.sig !== 'string' || typeof msg.at !== 'string') return;
    let signer = '';
    try { signer = await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }); } catch { return; }
    let good = false;
    const kind = msg.type === 'nest_carry_ack' ? 'ack' : ANSWER_KIND[msg.type];
    if (msg.type === 'nest_carry_ack') {
      // From the target device itself.
      if (!sameId(signer, order.target) || !sameId(msg.from, order.target)) return;
      good = await verify(jwk, msg.sig, carryAckSignedData(id, c.from, order.target, msg.at));
    } else {
      // From the target's Nest (5975: its receipt, `held` or `undeliverable`).
      if (!kind || !c.nest || !sameId(signer, c.nest.id) || !sameId(msg.nest, c.nest.id)) return;
      good = await verify(jwk, msg.sig, mailAnswerSignedData(kind, id, c.from, msg.nest, msg.at));
    }
    if (!good) return;
    if (kind === 'held') {
      let st = state.get(row.id);
      if (!st) { st = { tries: Number(order.attemptsBy?.[nestId]) || 0, nextAt: 0, others: othersOf(order), holdUntil: 0 }; state.set(row.id, st); }
      if (!st.held) log('[nest-carrier] das Ziel-Nest hält die Sendung — dieses Nest fragt nur noch nach.');
      st.held = true;
      st.askedAt = st.askedAt ?? now();
      return;
    }
    if (kind === 'undeliverable') {
      const st = state.get(row.id);
      if (st) st.ended = 'undeliverable';
      else state.set(row.id, { tries: 0, nextAt: 0, others: 0, holdUntil: 0, ended: 'undeliverable' });
      endTrying(row.id, order, row.raw, row.updatedAt);
      log('[nest-carrier] das Ziel-Nest hat die Sendung nach 7 Tagen ungeholt gelöscht — Versuche beendet.');
      return;
    }
    removeOrder(row.id, { ...order, updatedAt: order.updatedAt ?? row.updatedAt }, row.raw);
    state.delete(row.id);
    log('[nest-carrier] zugestellt — Auftrag aus der Warteschlange genommen.');
  }

  return {
    tick,
    /** 5355: how many orders wait to be handed on (the Diagnose card's „Wartet auf Weitergabe"). */
    waiting: () => orders().length,
    handle(msg) {
      // 6293: the answer to this carrier's wake request.
      if (msg?.type === 'push_wakeup_result' && typeof msg.req === 'string' && wakeWaiting.has(msg.req)) {
        wakeWaiting.get(msg.req)(typeof msg.status === 'number' ? msg.status : null);
        return true;
      }
      // 6293: a woken target took its inbox seat — its orders' next try goes now.
      if (msg?.type === 'carry_target_up') {
        const key = idHex(msg.target);
        let due = 0;
        for (const { id, item } of orders()) {
          const st = state.get(id);
          if (st && !st.held && !st.ended && idHex(item.target) === key) { st.nextAt = 0; st.holdUntil = 0; due++; }
        }
        if (due) {
          log(`[nest-carrier] Empfänger wieder da — ${due} Sendung(en) gehen jetzt.`);
          const timer = setTimeout(() => { void tick().catch((err) => log(`[nest-carrier] Fehler: ${err.message}`)); }, targetUpDelayMs);
          timer.unref?.();
        }
        return true;
      }
      if (msg?.type !== 'nest_carry_ack' && !ANSWER_KIND[msg?.type]) return false;
      if (msg.v !== 1 || typeof msg.id !== 'string') return true;
      void onAck(msg).catch((err) => log(`[nest-carrier] Fehler: ${err.message}`));
      return true;
    },
  };
}
