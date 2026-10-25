// Check run: the callee's „Ablehnen“ reaches the caller on the call's own line
// (3483). Until then only the server's push said „declined“; a caller without
// it (desktop apps, the Apple test world) saw the ringing just stop.
//
// Runs as:  npx tsx tests/call-decline.smoke.mjs

import { readFileSync } from 'node:fs';

const { isDeclineOfRinging } = await import('../src/app/lib/call-decline.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

ok(isDeclineOfRinging({ action: 'hangup', reason: 'rejected' }, 'ringing'), 'a declining hangup while this side rings → „Anruf abgelehnt“ [core]');
ok(!isDeclineOfRinging({ action: 'hangup' }, 'ringing'), 'a plain hangup (caller gave up elsewhere, an older version) → no decline');
ok(!isDeclineOfRinging({ action: 'hangup', reason: 'rejected' }, 'active'), 'once the call runs it is a hang-up, not a decline');
ok(!isDeclineOfRinging({ action: 'hangup', reason: 'rejected' }, 'incoming'), 'the callee side never reads its own decline');
ok(!isDeclineOfRinging({ action: 'ringing' }, 'ringing'), 'other signals are no decline');

// Both ways a person declines carry the reason: the banner (App) and the open chat (CallManager.reject).
const app = readFileSync('src/app/App.tsx', 'utf8');
const rejectBanner = app.slice(app.indexOf('const rejectIncomingCall'), app.indexOf('const rejectIncomingCall') + 4000);
ok(app.includes('const rejectIncomingCall') && /action: 'hangup', callType, reason: 'rejected'/.test(rejectBanner), 'declining from the banner says „rejected“ [core]');
// N2 (3851j): the open chat's decline is the call state machine's `reject`.
const { CallMachine } = await import('../src/app/lib/call-machine.ts');
const m = new CallMachine();
m.act({ e: 'signal', signal: { action: 'offer', callType: 'audio', sdp: 'v=0' } });
const declined = m.act({ e: 'reject' });
ok(declined.some((c) => c.c === 'send' && c.signal.action === 'hangup' && c.signal.reason === 'rejected'), 'declining in the open chat says „rejected“ [core]');
const chat = readFileSync('src/app/components/ChatScreen.tsx', 'utf8');
ok(/isDeclineOfRinging\(signal, cm\.getState\(\)\)[\s\S]{0,200}aregoland-call-rejected-by-peer/.test(chat), 'the caller\'s chat turns it into the same event as the push');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
