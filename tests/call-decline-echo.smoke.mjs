// Check run (4881): the callee's decline is said again a few times. It went
// out once, sealed; a caller that could not open that frame (OlmNoSessionError
// ×1, freund → grosseltern 13.11.2026) rang on, and a caller without the
// server's push (the desktop apps) never heard „declined“.
//
// Runs as:  npx tsx tests/call-decline-echo.smoke.mjs

import { readFileSync } from 'node:fs';

const { DeclineEcho, declineEchoMs, isDeclineSignal, sendEchoOf } = await import('../src/app/lib/call-decline.ts');
// 4932b: the schedule is the core's (`call_small.rs`, DECLINE_ECHO_MS).
const DECLINE_ECHO_MS = declineEchoMs();

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// A hand clock: timers fire when the test says.
let now = 0;
let pending = [];
const arm = (fn, ms) => { const t = { at: now + ms, fn, live: true }; pending.push(t); return t; };
const disarm = (t) => { t.live = false; };
const advance = (ms) => {
  now += ms;
  for (const t of pending.filter((x) => x.live && x.at <= now).sort((a, b) => a.at - b.at)) { t.live = false; t.fn(); }
  pending = pending.filter((x) => x.live);
};

ok(isDeclineSignal({ action: 'hangup', reason: 'rejected' }), 'a hangup that says „rejected“ is a decline');
ok(!isDeclineSignal({ action: 'hangup' }), 'a plain hangup is not');

const sent = [];
const echo = new DeclineEcho((room, s) => sent.push({ room, s, at: now }), arm, disarm);
const decline = { _t: 'call', action: 'hangup', callType: 'audio', reason: 'rejected', nonce: 'n1' };
echo.start('a:b', decline);
advance(DECLINE_ECHO_MS[DECLINE_ECHO_MS.length - 1] + 1);
ok(sent.length === DECLINE_ECHO_MS.length && sent.length >= 3, `the decline goes again ${sent.length}× [core]`);
ok(sent.every((x) => x.s === decline && x.s.nonce === 'n1' && x.room === 'a:b'), 'every copy is the same signal, same nonce, same room — the caller drops what it has [core]');
ok(DECLINE_ECHO_MS[0] <= 2_000, 'the first copy comes within two seconds');
ok(DECLINE_ECHO_MS[DECLINE_ECHO_MS.length - 1] <= 30_000, 'the last copy comes inside the caller\'s ring window (30 s)');
ok(!echo.isRunning('a:b'), 'after the last copy nothing is left armed');

// A new call on the room stops the copies: a late one must never end it.
sent.length = 0;
echo.start('a:b', decline);
advance(DECLINE_ECHO_MS[0] + 1);
echo.stop('a:b');
advance(60_000);
ok(sent.length === 1, 'stopped → no further copy [core]');

// The line: P2PManager starts it on the first send of a decline and stops it on an offer either way.
const p2p = readFileSync('src/app/lib/p2p-manager.ts', 'utf8');
const send = p2p.slice(p2p.indexOf('async sendCallSignal('), p2p.indexOf('async sendCallSignal(') + 900);
// 4932b: which outgoing signal starts or ends them is the core's (`call_small.rs`, `sendEcho`).
ok(/const echo = sendEchoOf\(signal\);[\s\S]{0,200}echo === 'start'\) \{[\s\S]{0,120}declineEcho\.start\(roomId, signal\)/.test(send), 'sendCallSignal starts the copies on a fresh decline [core]');
ok(/echo === 'stop'\) this\.declineEcho\.stop\(roomId\)/.test(send), 'our own offer stops them');
ok(sendEchoOf({ action: 'hangup', reason: 'rejected' }) === 'start', 'a fresh decline starts the copies [core]');
ok(sendEchoOf({ action: 'hangup', reason: 'rejected', nonce: 'n1' }) === 'none', 'a copy (it has its nonce) starts none [core]');
ok(sendEchoOf({ action: 'offer', callType: 'audio' }) === 'stop', 'an own offer ends them [core]');
const disp = p2p.slice(p2p.indexOf('private dispatchCallSignal('), p2p.indexOf('private dispatchCallSignal(') + 6000);
// 4931g: which offer ends the copies is the core's (`call_gate.rs`, `inbound` → `stopEcho`: an offer that is no restart).
ok(/plan\.v !== 'deliver'\) return;[\s\S]{0,200}if \(plan\.stopEcho\) this\.declineEcho\.stop\(c\.roomId\)/.test(disp), 'the peer\'s new offer stops them');
const gate = readFileSync('core/src/cards/app/call_gate.rs', 'utf8');
ok(/"stopEcho": offer && !truthy\(a, "restart"\)/.test(gate), 'only a new offer, no restart, stops them [core]');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
