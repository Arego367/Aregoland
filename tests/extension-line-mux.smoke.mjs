// 4873 — the extension's stand-in for `line-core.ts`
// (`extension/src/stand-ins/line-core.ts`) against the core's vectors
// (native/shared/generated/vectors/mux-policy.json).
//
// Since 4454c `signaling-mux.ts` asks the core (card 0, part `line`) for the
// line's `mux*` decisions; the extension carries no core and answers them with
// its own TS copy of `core/src/cards/app/line_mux.rs` (tables of
// `core/src/transport/line`). The core is held to the same file
// (`core/tests/vectors_mux_policy.rs`); this run puts every case's fields to
// the stand-in exactly as that test puts them to the core, so a rule the core
// changes cannot drift past the extension.
//
//   1 muxReconnect: the count after and the wait, as the mux planned it
//   2 muxJoinWait: the wait for a join's answer
//   3 muxFullRetry: the follow-up after `full`, its count, and its end
//   4 muxRejected: the one re-sign after proof_required, the reason kept, the
//     follow-up, the probe line
//   5 muxRetryRejected: whether an occasion sends a refused room's join
//   6 muxUnproven: which rooms an occasion joins again, with their lines
//   7 muxOccasionNote: the `mux Anlass` line
//   8 muxJoinState and muxRoute: the room's state, the frame's room
//   9 muxNames: the three delay tables as the vectors' timers give them
//     (the step at random 0 is half the table's value; the default `full`
//     table is the one the writer's mux held)
//
// MUTANT (tests/mutants/tests/extension-line-mux.smoke.mjs.patch): the
// stand-in's reconnect table loses its 5 s step → ✗ 1, ✗ 9.
//
// Lauf: npx tsx tests/extension-line-mux.smoke.mjs

import { readFileSync } from 'node:fs';

const v = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/mux-policy.json', import.meta.url), 'utf8'));
const { lineAsk } = await import('../extension/src/stand-ins/line-core.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ROOM = v.rooms.ROOM;

/** A list holds `x` itself or an entry `[x, …]`. */
const has = (list, x) => list.some((e) => e === x || (Array.isArray(e) && e[0] === x));
/** The attempts of an entry `[room, attempts, …]`, if any. */
const entry = (list, room) => { const e = list.find((x) => x[0] === room); return e ? e[1] : undefined; };
const reasonOf = (b, room) => { const e = b.rejections.find((x) => x[0] === room); return e ? e[1] : null; };

// 1 — the reconnect wait.
for (const c of v.reconnect) {
  const b = c.before;
  const at = `1 attempts=${b.reconnectAttempts} random=${c.random}`;
  if (b.rooms.length === 0) { ok(`${at}: no room, no plan`, c.timers.length === 0); continue; }
  const got = lineAsk({ q: 'muxReconnect', attempts: b.reconnectAttempts, random: c.random });
  ok(`${at}: count ${c.reconnectAttempts}, wait ${c.timers[0]}`, got.attempts === c.reconnectAttempts && got.delayMs === c.timers[0]);
}

// 2 — the wait for a join's answer.
for (const c of v.joinRetry) {
  const attempts = entry(c.before.pending, ROOM) ?? 0;
  const got = lineAsk({ q: 'muxJoinWait', attempts, random: c.random });
  ok(`2 attempts=${attempts} random=${c.random}: wait ${c.timers[0]}`, got === c.timers[0]);
}

// 3 — the follow-up after `full`.
for (const c of v.fullRetry) {
  const b = c.before;
  const at = `3 ${c.label ?? `attempts=${c.attempts} delays=${JSON.stringify(c.delays)}`}`;
  if (b.readyState === null) { ok(`${at}: no line, no follow-up`, c.ret === false); continue; }
  const attempts = entry(b.retries, ROOM) ?? 0;
  const got = lineAsk({ q: 'muxFullRetry', attempts, delays: b.fullRetryDelaysMs, random: c.random });
  if (got === null) ok(`${at}: the end`, c.ret === false && c.timers.length === 0);
  else ok(`${at}: wait ${c.timers[0]}, count ${c.retries[ROOM]}`, c.ret === true && got.delayMs === c.timers[0] && got.attempts === c.retries[ROOM]);
}

// 4 — a join_rejected.
for (const c of v.rejected) {
  const b = c.before;
  const withRoom = c.state !== 'no room field';
  const reason = c.reason === '(absent)' || c.reason === null ? null : typeof c.reason === 'string' ? c.reason : JSON.stringify(c.reason);
  const got = lineAsk({ q: 'muxRejected', reason, room: withRoom, registered: withRoom && has(b.rooms, ROOM), reproved: withRoom && has(b.reproved, ROOM) });
  const at = `4 ${JSON.stringify(c.reason)} / ${c.state}`;
  ok(`${at}: joins`, same(c.joins, got.reprove === true ? [ROOM] : []));
  ok(`${at}: reason kept`, (c.rejections[ROOM] ?? null) === (got.keep === true ? got.reason : null));
  ok(`${at}: follow-up`, (c.timers.length === 0) === (got.followUp !== true));
  if (got.reprove !== true) {
    const shown = `mux join rejected  room=${withRoom ? ROOM : '?'} ${got.reason}`;
    ok(`${at}: line`, (c.lines[0] ?? '').trimEnd() === shown.trimEnd());
  }
}

// 5 — retryRejected on an occasion.
for (const c of v.retryRejected) {
  const b = c.before;
  const retrying = b.retries.some((e) => e[0] === ROOM && e[2] === true);
  const got = lineAsk({ q: 'muxRetryRejected', destroyed: b.destroyed, registered: has(b.rooms, ROOM), joined: has(b.joined, ROOM),
    reason: reasonOf(b, ROOM), pending: entry(b.pending, ROOM) !== undefined, retrying, lineOpen: b.readyState === 1 });
  ok(`5 ${c.label}`, (got === true) === same(c.joins, [ROOM]));
}

// 6 — retryUnproven on an occasion.
for (const c of v.unproven) {
  const b = c.before;
  const rooms = b.rooms.map((r) => {
    const s = b.signing.find((e) => e[0] === r);
    return { room: r, joined: has(b.joined, r), pending: entry(b.pending, r) !== undefined, signingAt: s ? s[1] : null, reason: reasonOf(b, r), mayJoin: b.mayJoin[r] };
  });
  const plan = lineAsk({ q: 'muxUnproven', destroyed: b.destroyed, lineOpen: b.readyState === 1, now: c.now, occasion: 'Netz zurück', rooms });
  ok(`6 ${c.label}: joins`, same(plan.map((s) => s.room), c.joins));
  ok(`6 ${c.label}: lines`, same(plan.map((s) => `${s.ev}  ${s.detail}`), c.lines));
}

// 7 — the occasion's line (the writer ran with the listen latch open).
for (const c of v.occasion) {
  const b = c.before;
  const rooms = b.rooms.map((r) => ({ joined: has(b.joined, r), reason: reasonOf(b, r) }));
  const got = lineAsk({ q: 'muxOccasionNote', occasion: 'Entsperrt', suspended: b.suspended, readyState: b.readyState, reconnectPlanned: b.reconnectPlanned,
    rooms, pending: b.pending.length, signing: b.signing.length, lock: b.lock, listening: true });
  ok(`7 ${c.label}`, same(got === null ? [] : [`mux Anlass  ${got}`], c.lines));
}

// 8 — joinState and the frame's room.
for (const c of v.joinState) {
  const b = c.before;
  const got = lineAsk({ q: 'muxJoinState', joined: has(b.joined, ROOM), reason: reasonOf(b, ROOM), pending: entry(b.pending, ROOM) !== undefined, registered: has(b.rooms, ROOM) });
  ok(`8 joinState ${c.label}: ${c.ret}`, got === c.ret);
}
for (const c of v.route) {
  const rooms = c.before.rooms;
  const r = typeof c.room === 'string' && c.room !== '(absent)' ? c.room : null;
  const by = lineAsk({ q: 'muxRoute', room: r, count: rooms.length });
  const want = by === 'name' ? (rooms.includes(r) ? r : null) : by === 'only' ? rooms[0] : null;
  ok(`8 route ${JSON.stringify(c.room)} over ${rooms.length}: ${c.ret}`, want === c.ret);
}

// 9 — the tables muxNames hands the mux, as the vectors' timers give them.
const names = lineAsk({ q: 'muxNames' });
const tableOf = (cases, attemptsOf) => {
  const t = [];
  for (const c of cases) if (c.random === 0 && c.timers.length === 1 && attemptsOf(c) !== undefined) t[attemptsOf(c)] = c.timers[0] * 2;
  return t;
};
const reconnectT = tableOf(v.reconnect.filter((c) => c.before.rooms.length > 0), (c) => c.before.reconnectAttempts);
const joinT = tableOf(v.joinRetry, (c) => entry(c.before.pending, ROOM) ?? 0);
// Counts past the table's end clamp to its last step: the table ends where the steps stop changing.
const trim = (t) => { const out = t.filter((x) => x !== undefined); while (out.length > 1 && out[out.length - 1] === out[out.length - 2]) out.pop(); return out; };
ok(`9 reconnectDelaysMs ${JSON.stringify(trim(reconnectT))}`, same(names.reconnectDelaysMs, trim(reconnectT)));
ok(`9 joinRetryDelaysMs ${JSON.stringify(trim(joinT))}`, same(names.joinRetryDelaysMs, trim(joinT)));
const defaultFull = v.fullRetry.find((c) => c.delays === null && c.before.readyState !== null).before.fullRetryDelaysMs;
ok(`9 fullRetryDelaysMs ${JSON.stringify(defaultFull)}`, same(names.fullRetryDelaysMs, defaultFull));

console.log(failed ? `\n${failed} failed` : '\nextension-line-mux: all green');
process.exit(failed ? 1 : 0);
