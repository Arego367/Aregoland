// Check run: a red call scenario names how far the call got (3483).
// `callDiagnosticsTrail(since)` gives the caller's own call steps since it
// dialled in one line — older lines and the local ICE candidates stay out.
//
// Runs as:  npx tsx tests/call-diag-trail.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://localhost/', origin: 'https://localhost', hostname: 'localhost', host: 'localhost', protocol: 'https:' };

const D = await import('../src/app/lib/call-diagnostics.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

D.setCallDiagnosticsEnabled(true);
D.logCallDiag('Hangup von Gegenseite empfangen');
await new Promise((r) => setTimeout(r, 5));
const since = Date.now();
ok(D.callDiagnosticsTrail(since) === '', 'nothing since the dial → empty');
D.logCallDiag('startCall (Anrufer)', 'type=audio');
D.logCallDiag('ICE-Kandidat (lokal)', 'host udp');
D.logCallDiag('Klingeln bestätigt', 'keine Meldung — Rückfall');
const trail = D.callDiagnosticsTrail(since);
ok(trail === 'startCall (Anrufer): type=audio › Klingeln bestätigt: keine Meldung — Rückfall', 'the steps since the dial, in order, with their detail [core]');
ok(!trail.includes('Hangup'), 'an earlier call\'s line stays out');
ok(!trail.includes('ICE-Kandidat'), 'the local ICE candidates stay out');

// 3483: cut to the room the error has left, the END stays — where the call went wrong.
const long = `startCall › ${'x'.repeat(600)} › Signal empfangen: accepted › Verbindungsaufbau-Timeout`;
const cut = D.trailTail(long, 120);
ok(cut.length === 120 && cut.startsWith('…') && cut.endsWith('Verbindungsaufbau-Timeout'), 'a long trail keeps its end, within the room [core]');
ok(D.trailTail('kurz', 120) === 'kurz', 'a short trail stays whole');

// 3766: the ICE tally — types counted, never an address; the trail leaves it out,
// the scenarios read it on its own.
const t = D.newIceTally();
t.turn = false;
D.tallyCandidate(t.local, 'candidate:1 1 udp 2122260223 172.30.222.128 50000 typ host generation 0');
D.tallyCandidate(t.local, 'candidate:2 1 udp 1686052607 195.14.219.181 24915 typ srflx raddr 172.30.222.128 rport 50000');
D.tallyRemoteSdp(t, 'v=0\r\na=candidate:3 1 udp 2113937151 9c1f3e2a-1b2c.local 61000 typ host generation 0\r\na=mid:0\r\n');
if (D.tallyCandidate(t.remote, 'candidate:4 1 udp 41885439 46.225.115.51 50123 typ relay raddr 0.0.0.0 rport 0')) t.mdns++;
const text = D.iceTallyText(t, 'failed');
ok(text === 'TURN nein, lokal host 1 srflx 1, fern host 1 relay 1 (mdns 1), Netzpfad failed', `the tally names types, counts, mdns and the end state [core] (${text})`);
ok(!/\d+\.\d+\.\d+\.\d+|\.local/.test(text), 'no address in the tally');
ok(D.iceTallyText(D.newIceTally(), 'new') === 'TURN ?, lokal keine, fern keine, Netzpfad new', 'nothing gathered reads „keine"');
// 3884: the gathering state says whether this side gathered at all.
ok(D.iceTallyText(D.newIceTally(), 'new', 'new') === 'TURN ?, lokal keine, fern keine, Netzpfad new, Sammlung new', 'with the gathering state the tally names it [core]');
// 4487: own candidates the queue still held at the end never left — said beside the local count.
const held = { ...D.newIceTally(), unsent: 3 };
D.tallyCandidate(held.local, 'candidate:5 1 udp 2122260223 10.0.0.2 50000 typ host generation 0');
ok(D.iceTallyText(held, 'disconnected') === 'TURN ?, lokal host 1 (3 nie gesendet), fern keine, Netzpfad disconnected', 'candidates never sent are named [core]');
const iceSince = Date.now();
D.logCallDiag(D.ICE_TALLY_EVENT, text);
ok(D.iceTallySince(iceSince) === text, 'the newest tally since the dial is read back [core]');
ok(!D.callDiagnosticsTrail(iceSince).includes('ICE-Bilanz'), 'the trail leaves the tally out');
ok(D.iceTallySince(Date.now() + 1000) === null, 'no tally after the dial → null');

// 3766: the key lines — where a call broke, one of each with its count, out of the trail's cut middle.
await new Promise((r) => setTimeout(r, 5));
const keySince = Date.now();
D.logCallDiag('state', 'incoming → connecting (audio)');
D.logCallDiag('Answer erstellt+gesendet', 'sdp=900B');
D.logCallDiag('Anruf-Signal nicht über den Notweg', 'ice: kein Weg offen an=952cf5');
D.logCallDiag('Anruf-Signal nicht über den Notweg', 'ice: kein Weg offen an=952cf5');
D.logCallDiag('Netzpfad (iceConnectionState)', 'failed');
const key = D.callKeyLinesSince(keySince);
ok(key === 'Answer erstellt+gesendet: sdp=900B › Anruf-Signal nicht über den Notweg: ice: kein Weg offen an=952cf5 ×2', `the key lines, counted, without the plain steps [core] (${key})`);
ok(D.callKeyLinesSince(Date.now() + 1000) === null, 'no key line since → null');
await new Promise((r) => setTimeout(r, 5));
const hangSince = Date.now();
D.logCallDiag('getUserMedia anfordern (Angerufener)');
D.logCallDiag('getUserMedia wartet', 'seit 8 s, Mikrofon-Freigabe=granted');
ok(D.callKeyLinesSince(hangSince) === 'getUserMedia wartet: seit 8 s, Mikrofon-Freigabe=granted', 'an accept stuck at the microphone is a key line [core]');

// 3884: the caller's offer — made and sent, or the step it hangs in — is a key line.
await new Promise((r) => setTimeout(r, 5));
const offerSince = Date.now();
D.logCallDiag('Offer erstellt+gesendet', 'sdp=700B');
ok(D.callKeyLinesSince(offerSince) === 'Offer erstellt+gesendet: sdp=700B', 'the sent offer is a key line [core]');
await new Promise((r) => setTimeout(r, 5));
const stuckSince = Date.now();
let step = 'createOffer';
D.notePendingOffer(new Promise(() => {}), () => step, 20);
step = 'setLocalDescription';
D.notePendingOffer(Promise.resolve('offer'), () => 'createOffer', 20);
await new Promise((r) => setTimeout(r, 60));
const stuck = D.callKeyLinesSince(stuckSince);
ok(stuck === 'Offer-Aufbau wartet: seit 0 s, Schritt=setLocalDescription', `an offer stuck past the wait names its step, a made one nothing [core] (${stuck})`);

// 3894: why this side ended its own call (3795) is a key line — the trail's cut lost it.
await new Promise((r) => setTimeout(r, 5));
const ownEndSince = Date.now();
D.logCallDiag('state', 'ringing → ended (video)');
D.logCallDiag('Anruf hier beendet', 'Ablehnung der Gegenseite (state=ringing)');
ok(D.callKeyLinesSince(ownEndSince) === 'Anruf hier beendet: Ablehnung der Gegenseite (state=ringing)', 'the own end and its why is a key line [core]');

// 3766: a failed line's pairs by local/remote type and state — never an address.
const stats = new Map([
  ['L1', { id: 'L1', type: 'local-candidate', candidateType: 'host', address: '172.30.222.128' }],
  ['L2', { id: 'L2', type: 'local-candidate', candidateType: 'relay' }],
  ['R1', { id: 'R1', type: 'remote-candidate', candidateType: 'host', address: '192.168.178.80' }],
  ['R2', { id: 'R2', type: 'remote-candidate', candidateType: 'relay' }],
  ['P1', { id: 'P1', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R1', state: 'failed' }],
  ['P2', { id: 'P2', type: 'candidate-pair', localCandidateId: 'L2', remoteCandidateId: 'R2', state: 'failed' }],
  ['P3', { id: 'P3', type: 'candidate-pair', localCandidateId: 'L2', remoteCandidateId: 'R2', state: 'failed' }],
  ['P4', { id: 'P4', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R2', state: 'succeeded', nominated: true }],
]);
const pairs = D.pairTallyText(stats);
ok(pairs === 'host/host failed 1, relay/relay failed 2, host/relay succeeded gewählt 1', `the pairs by type and state, counted [core] (${pairs})`);
ok(!/\d+\.\d+\.\d+\.\d+/.test(pairs), 'no address in the pairs');
ok(D.pairTallyText(new Map()) === 'keine Paare', 'no pair at all reads „keine Paare"');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
