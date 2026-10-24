// Check run: the test texts between test devices (3461g) — the partner's
// device answers only what has exactly this form, so a person's message can
// never be taken for one, and every scenario's nonce comes back unchanged.
//
// Runs as:  npx tsx tests/testmode-peer.smoke.mjs

import { testText, readTestText, receiptText, newNonce, testFileName, readTestFileName, TEST_PNG_B64, trailText, readTrailText, callErrorText, houseInviteText, readHouseInviteText, testHouseName, isTestHouseName, announceGaveUpText } from '../src/app/lib/testmode/test-text.ts';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const n = newNonce();
ok(/^[a-z0-9]{4,16}$/.test(n), `a nonce is short and plain (${n})`);
const t = readTestText(testText('chat.text', n));
ok(t && t.scenario === 'chat.text' && t.nonce === n, 'a test text reads back scenario and nonce');
ok(receiptText(n) === `[Testlauf-Quittung] ${n}`, 'the receipt names the nonce');
for (const other of [
  'Hallo, wie geht es?',
  '[Testlauf] chat.text',
  '[Testlauf] chat.text abc',
  `[Testlauf] Chat.text ${n}`,
  `[Testlauf] chat.text ${n} und noch was`,
  `bitte: [Testlauf] chat.text ${n}`,
  receiptText(n),
]) {
  ok(readTestText(other) === null, `not a test text: ${JSON.stringify(other)}`);
}

console.log('\n— the test picture (3461bl) —');
const f = readTestFileName(testFileName('media.picture', n));
ok(f && f.scenario === 'media.picture' && f.nonce === n, 'a test picture name reads back scenario and nonce');
for (const name of ['IMG_0001.png', `testlauf-media.picture-${n}.jpg`, `x-testlauf-media.picture-${n}.png`, undefined]) {
  ok(readTestFileName(name) === null, `not a test picture: ${JSON.stringify(name)}`);
}
const png = Buffer.from(TEST_PNG_B64, 'base64');
ok(png.subarray(1, 4).toString() === 'PNG' && png.length < 100, `the test picture is a tiny PNG (${png.length} bytes)`);

console.log('\n— the callee\'s side of a red call (3489) —');
ok(readTestText(testText('calls.trail', n))?.scenario === 'calls.trail', 'the ask for the callee\'s side is a plain test text');
ok(readTrailText(trailText(n, 'Anruf von abc123: angenommen'), n) === 'Anruf von abc123: angenommen', 'the answer reads back for its own nonce [core]');
ok(readTrailText(trailText('zzzzzzzz', 'x'), n) === null, 'an answer to another ask is not this one');
ok(readTestText(trailText(n, 'x')) === null, 'an answer is no test text — the partner half never answers it again');
{
  const caller = 'startCall › Klingeln bestätigt › Ring-Timeout (30s, nicht angenommen) — beenden';
  const callee = 'Ankündigung von abc123: bereit › serving=nein, sichtbar=ja › state: idle → incoming';
  const e = callErrorText('elternteil hat nicht angenommen', caller, callee, 500);
  ok(e.length <= 500 && e.includes(' — Angerufener: Ankündigung') && e.endsWith('state: idle → incoming'), 'both sides stand in the error, the callee\'s last');
  const long = callErrorText('x', 'A'.repeat(900) + ' Ende', 'Notiz ' + 'B'.repeat(900), 500);
  ok(long.length === 500 && long.includes('A Ende — Angerufener: Notiz') && long.endsWith('…'), `two long sides share the room: the caller keeps its end, the callee its start — its notes (${long.length}) [core]`);
  const alone = callErrorText('x', 'A'.repeat(900) + ' Ende', null, 500);
  ok(alone.length === 500 && alone.endsWith('Ende') && !alone.includes('Angerufener'), 'no answer from the callee → the caller\'s steps alone, as before');
}

console.log('\n— whose side kept a call back (3592) —');
{
  const e = announceGaveUpText('kind', 3, { partnerBusy: 4, partnerPaused: 0, armedHere: 1, inCallHere: 0, hiddenHere: 2, unanswered: 0 });
  ok(e.startsWith('kind oder dieses Gerät war 3 min lang') && e.includes('kind besetzt 4×') && e.includes('Anruf erwartet 1×') && e.includes('im Hintergrund 2×'), 'the red names how often the partner and this device were busy [core]');
  ok(e.length <= 500, 'it fits the error room');
  // 3603: an announcement nobody answered is asked again; only silence to the end is red.
  const q = announceGaveUpText('kind', 5, { partnerBusy: 0, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 4 });
  ok(q.startsWith('kind hat den Anruf-Hinweis 5 min lang nicht bestätigt') && q.includes('4× gefragt'), 'silence alone is named as silence, with its tries [core]');
  const m = announceGaveUpText('kind', 5, { partnerBusy: 2, partnerPaused: 0, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 1 });
  ok(m.includes('kind besetzt 2×') && m.includes('unbeantwortet 1×'), 'busy and silence together are both counted');
  // 3779: a partner whose test run stood paused (a device job drove it) is named so — CC holds such a red back.
  const pz = announceGaveUpText('kind', 6, { partnerBusy: 14, partnerPaused: 14, armedHere: 0, inCallHere: 0, hiddenHere: 0, unanswered: 0 });
  ok(pz.includes('kind besetzt 14×, davon kind angehalten 14×'), 'a paused partner is named „angehalten“ [core]');
  ok(!e.includes('angehalten'), 'a partner busy without a pause is not named so');
}

console.log('\n— the house invitation (3511) —');
{
  const inv = readHouseInviteText(houseInviteText(n, 'AB3C9Z'));
  ok(inv && inv.nonce === n && inv.code === 'AB3C9Z', 'an invitation reads back nonce and short code [core]');
  const qr = 'QR' + 'A'.repeat(26);
  ok(readHouseInviteText(houseInviteText(n, qr))?.code === qr, 'a children\'s house on-site token reads back too');
  for (const other of [`[Testlauf-Haus] ${n}`, `[Testlauf-Haus] ${n} ab3c9z`, `[Testlauf-Haus] ${n} AB3C9Z mehr`, `x [Testlauf-Haus] ${n} AB3C9Z`, `[Testlauf-Haus] ${n} AB1C0Z`, testText('house.family', n)]) {
    ok(readHouseInviteText(other) === null, `not an invitation: ${JSON.stringify(other)}`);
  }
  ok(readTestText(houseInviteText(n, 'AB3C9Z')) === null, 'an invitation is no test text — the plain receipt path never answers it');
  ok(isTestHouseName(testHouseName(n)), 'a test house is recognised by its name');
  for (const name of ['Familie Müller', `Testlauf-Haus ${n} privat`, `Mein Testlauf-Haus ${n}`, undefined]) {
    ok(!isTestHouseName(name), `not a test house: ${JSON.stringify(name)} [core]`);
  }
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
