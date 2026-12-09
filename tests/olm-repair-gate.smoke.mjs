// Check run (5034c): the live line's Olm repair never drops a session the peer
// has just opened on us. 17.11.2026 (reports #263, #264, #266): „peer started
// a new Olm session", seconds later a leftover frame on the peer's old session
// came in, the repair started fresh and dropped the peer's new session — every
// further frame unreadable (×27, ×91), calls on that line lost.
//
// Runs as:  npx tsx tests/olm-repair-gate.smoke.mjs
// Mutant:   tests/mutants/tests/olm-repair-gate.smoke.mjs.patch (the gate always says fresh)

import { readFileSync } from 'node:fs';

const G = await import('../src/app/lib/olm/sessions.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const W = G.OLM_PEER_NEW_SESSION_KEEP_MS;
G.resetOlmRepairGateForTest();

ok(G.olmRepairFor(null, 'AC-1', 1_000) === 'fresh', 'nothing heard from the peer: a lost session is repaired fresh (4703v)');

// #266: the peer opened a new session at t, a leftover came 7.6 s later.
G.notePeerOpenedSession(null, 'AC-1', 10_000);
ok(G.olmRepairFor(null, 'AC-1', 10_000 + 7_600) === 'keep', 'a leftover 7.6 s after the peer started over keeps its new session');
// #263: the channel came back, the leftover 37 s after the peer's restart.
ok(G.olmRepairFor(null, 'AC-1', 10_000 + 37_000) === 'keep', '37 s later (a new channel in between) still kept — per peer, not per channel');
ok(G.olmRepairFor(null, 'AC-1', 10_000 + W) === 'fresh', 'past the window a real loss is repaired fresh again');
ok(G.olmRepairFor(null, 'AC-1', 9_000) === 'fresh', 'a clock that went back does not hold the repair');

// Per peer and per own identity.
ok(G.olmRepairFor(null, 'AC-2', 10_001) === 'fresh', 'another peer is not held by it');
ok(G.olmRepairFor('house-1', 'AC-1', 10_001) === 'fresh', 'another own identity is not held by it');

// The manager asks the gate before the fresh start and notes every pre-key frame it read.
const src = readFileSync(new URL('../src/app/lib/p2p-manager.ts', import.meta.url), 'utf8');
const fresh = src.indexOf('await olm.olmStartFresh(peer, identityId)');
const gate = src.indexOf('olm.olmRepairFor(identityId, peer, now)');
ok(gate > 0 && fresh > gate && fresh - gate < 1_500, 'decryptOlm asks the gate right before olmStartFresh');
// 4931aj: which frame is a pre-key message is the core's (`idframe` `olmType`).
ok(/if \(kind\.preKey\) olm\.notePeerOpenedSession\(identityId, peer, Date\.now\(\)\)/.test(src), 'a pre-key frame of the peer that opened is noted');

// 5464c: a call signal goes sealed once over the relay and the data channel; its
// second copy cannot open (the message key is spent). Report #325 (27.11.2026):
// every such twin was taken for a session we lack — fresh sessions up to the cap
// of 5 and „olm frame unreadable" ×6/×16/×30 right after each call signal.
const dec = src.indexOf('private async decryptOlm(');
const twinPre = src.indexOf('if (olmTwin({ seen: !!c.olmOpened?.includes(twinKey) })) throw new OlmTwinFrameError();', dec);
const decryptAt = src.indexOf('plain = await olm.olmDecrypt(peer, { type, body }', dec);
const twinPost = src.indexOf('if (olmTwin({ seen: !!c.olmOpened?.includes(twinKey), failed: why })) throw new OlmTwinFrameError();', dec);
ok(dec > 0 && twinPre > dec && twinPre < decryptAt, 'decryptOlm drops a frame it opened already before it tries a session');
ok(twinPost > decryptAt && twinPost < gate, 'a twin that waited in the chain is known before the repair starts or logs');
ok(src.indexOf('opened.push(twinKey);', dec) > twinPost && src.indexOf('opened.push(twinKey);', dec) < src.indexOf('c.signalProven = true;', dec), 'an opened frame is noted on its line');
ok(/if \(err instanceof OlmTwinFrameError\) return;\s*this\.noteCallFrameUnopened/.test(src), 'a relayed twin does not count as a lost call signal');
// 5792f: report #356 (02.12.2026) — the data-channel twin reached handleFrame's
// catch and wrote „Paket verworfen … er sendet weiter" although nothing is lost or resent.
ok(/if \(err instanceof OlmTwinFrameError\) return;\s*(\/\/[^\n]*\n\s*)*noteFrameDropped\(c\.roomId, 'Öffnen oder Verarbeiten', err\)/.test(src), 'a data-channel twin writes no dropped-packet line');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('olm-repair-gate: all green');
