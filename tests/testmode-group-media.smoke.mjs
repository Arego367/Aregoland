// Check run: the group call media check's text (5021d, 5155, 5204). When this
// side's audio to the peer stands, „sendet nichts" and this side's send state
// come FIRST — the caller's red is cut at its end, where it stood before (5204:
// kind heard nothing from the iPhone, and the iPhone's reason was cut off).
// Changing byte counts alone are no news for the deaf report. 5345: a line
// that is not connected says its state, or that none stands.
//
// 5518: the partner's end report is sent again after a failed send, and the
// last failure is named.
//
// 5519: no audio names what the line itself received and its route; the
// check hands its sending part on its own for the caller's red.
//
// 5663: a group call still watched says what its watch saw last — the caller
// still in it, gone since when, and how old that look is.
//
// Runs as:  npx tsx tests/testmode-group-media.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { groupMediaCheck, sendStands, deafKey, sendReport, lineInText, groupWatchText, serveGroupCall } = await import('../src/app/lib/testmode/partner-half.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`ok   ${msg}`);
  else { failed += 1; console.log(`FAIL ${msg}`); }
}
const noWait = async () => {};
function group(reads) {
  let i = 0;
  return { media: async () => reads[Math.min(i++, reads.length - 1)] };
}
const state = 'stumm q0 ohneFS sr';

{
  const m = await groupMediaCheck(group([
    { line: true, track: true, bytes: 400, sent: 900 },
    { line: true, track: true, bytes: 6800, sent: 900, sendState: state },
  ]), 'p', noWait);
  ok(m.ok, 'hears: ok although nothing goes out');
  ok(m.text.startsWith(`sendet nichts (900 B) [${state}]; Ton kommt an (400→6800 B)`), `sending that stands leads: ${m.text}`);
}
{
  const m = await groupMediaCheck(group([
    { line: true, track: true, bytes: 400, sent: 900 },
    { line: true, track: true, bytes: 6800, sent: 1900, sendState: state },
  ]), 'p', noWait);
  ok(m.text === 'Ton kommt an (400→6800 B); sendet 900→1900 B', `sending that rises stays behind, no state: ${m.text}`);
}
{
  const m = await groupMediaCheck(group([
    { line: true, track: false, bytes: null, sent: null },
    { line: true, track: false, bytes: null, sent: null, sendState: null },
  ]), 'p', noWait);
  ok(!m.ok && m.text === 'sendet: kein Audio-Versand gemeldet; keine Audio-Spur, kein Audio-Empfang gemeldet', `nothing read: ${m.text}`);
}
{
  const m = await groupMediaCheck(group([
    { line: true, track: true, bytes: 10, sent: 5 },
    { line: true, track: true, bytes: 10, sent: 9 },
  ]), 'p', noWait);
  ok(!m.ok && m.text === 'Audio-Bytes stehen (10); sendet 5→9 B', `without sent part from an old bridge: ${m.text}`);
}
{
  // 5345: freund's line to grosseltern stood „connected" in the trail and was gone 30 s later.
  const gone = await groupMediaCheck(group([
    { line: false, lineState: null, track: false, bytes: null, sent: null },
    { line: false, lineState: null, track: false, bytes: null, sent: null },
  ]), 'p', noWait);
  ok(gone.text.includes('Leitung nicht verbunden (keine Leitung)'), `no line at all is named: ${gone.text}`);
  const half = await groupMediaCheck(group([
    { line: false, lineState: 'connecting', track: false, bytes: null },
    { line: false, lineState: 'connecting', track: false, bytes: null },
  ]), 'p', noWait);
  ok(half.text === 'Leitung nicht verbunden (connecting), keine Audio-Spur, kein Audio-Empfang gemeldet', `a half-open line names its state: ${half.text}`);
  const old = await groupMediaCheck(group([{ line: false, track: false, bytes: null }, { line: false, track: false, bytes: null }]), 'p', noWait);
  ok(old.text === 'Leitung nicht verbunden, keine Audio-Spur, kein Audio-Empfang gemeldet', `an old bridge without lineState: ${old.text}`);
}
ok(sendStands(1, undefined) === null, 'no sent read at all (old bridge): no lead');
ok(sendStands(5, 5) === 'sendet nichts (5 B)', 'standing bytes');
ok(deafKey('sendet nichts (5 B) [x]; Audio-Bytes stehen (10)') === deafKey('sendet nichts (7 B) [x]; Audio-Bytes stehen (12)'), 'deaf key: counts are no news');
ok(deafKey('sendet nichts (5 B); Audio-Bytes stehen (10)') !== deafKey('Audio-Bytes stehen (10); sendet 5→9 B'), 'deaf key: sending again is news');

{
  let tries = 0; const why = [];
  const sent = await sendReport('p', 't', (w) => why.push(w), async () => { tries += 1; if (tries < 2) throw new Error('offline'); }, noWait);
  ok(sent && tries === 2 && why.length === 0, `report: one failed send, sent on the second try (${tries})`);
  tries = 0;
  const lost = await sendReport('p', 't', (w) => why.push(w), async () => { tries += 1; throw new Error('offline'); }, noWait);
  ok(!lost && tries === 3 && why[0] === '3× offline', `report: three failed sends are named, no fourth (${tries}, ${why[0]})`);
}

{
  // 5519: grosseltern had no audio report from freund for 30 s, its line connected.
  const m = await groupMediaCheck(group([
    { line: true, track: true, bytes: null, sent: 0, lineIn: { bytes: 0, route: 'direkt' } },
    { line: true, track: true, bytes: null, sent: 6296, lineIn: { bytes: 0, route: 'direkt' } },
  ]), 'p', noWait);
  ok(!m.ok && m.text === 'kein Audio-Empfang gemeldet (Leitung rein 0→0 B, direkt); sendet 0→6296 B', `line-in named beside no audio: ${m.text}`);
  ok(m.sending === 'sendet 0→6296 B', `sending part on its own: ${m.sending}`);
  ok(lineInText(undefined, undefined) === '' && lineInText(null, null) === ' (Leitung rein: nicht gelesen)', 'line-in unread / old bridge');
  const h = await groupMediaCheck(group([
    { line: true, track: true, bytes: 1, sent: 9 },
    { line: true, track: true, bytes: 5, sent: 9, sendState: state },
  ]), 'p', noWait);
  ok(h.ok && h.sending === `sendet nichts (9 B) [${state}]`, `standing send as its own part: ${h.sending}`);
}

// 5663: the watch line.
{
  const t = 1_000_000;
  const w = { at: t - 2_000, caller: 'grosse', state: 'active', there: true, callerGone: null, selfLeft: false };
  ok(groupWatchText(t, 'grosse123', w) === 'Wache: active, Anrufer noch drin, letzter Blick vor 2 s', `caller still in: ${groupWatchText(t, 'grosse123', w)}`);
  ok(groupWatchText(t, 'other1', w) === null, 'another caller: no watch line');
  ok(groupWatchText(t, 'grosse', null) === null, 'no watch: no line');
  const gone = { ...w, there: false, callerGone: t - 20_000, selfLeft: true, at: t - 65_000 };
  ok(groupWatchText(t, 'grosse', gone) === 'Wache: active, Anrufer weg seit 20 s, selbst aufgelegt, letzter Blick vor 65 s', `caller gone, watch stood: ${groupWatchText(t, 'grosse', gone)}`);
  // 6087: the watch says how often its call's server line closed since it began.
  {
    const { logCallDiag, setCallDiagnosticsEnabled } = await import('../src/app/lib/call-diagnostics.ts');
    const { CALL_LINE_CLOSED } = await import('../src/app/lib/testmode/partner-half.ts');
    setCallDiagnosticsEnabled(true);
    const since = Date.now();
    logCallDiag(CALL_LINE_CLOSED, 'code=1006');
    logCallDiag('Haus-Anruf Teilnehmer gegangen, Leitung zu', 'an=x');
    logCallDiag(CALL_LINE_CLOSED, 'code=1001');
    const tn = Date.now() + 2_000;
    const dw = { ...w, at: tn - 2_000, since };
    ok(groupWatchText(tn, 'grosse123', dw) === 'Wache: active, Anrufer noch drin, Server-Leitung 2× zu, letzter Blick vor 2 s', `line drops named: ${groupWatchText(tn, 'grosse123', dw)}`);
    ok(groupWatchText(tn, 'grosse123', { ...dw, since: Date.now() + 1_000 }) === 'Wache: active, Anrufer noch drin, letzter Blick vor 2 s', 'drops before the watch are not counted');
  }
  // The real watch: kept while it runs, gone with its finish.
  let now = { state: 'active', participants: ['grosse123'] };
  let ended = null;
  serveGroupCall({ now: () => now, leave: () => { now = null; }, media: async () => null }, 'grosse123', {
    joined() {}, hears() {}, deaf() {}, ended: (x) => { ended = x; }, held: () => ({ shell: false, held: false }), tickMs: 5, aloneMs: 10, watchMs: 5_000,
  });
  await new Promise((r) => setTimeout(r, 30));
  ok(/^Wache: active, Anrufer noch drin/.test(groupWatchText(Date.now(), 'grosse123') ?? ''), `running watch is read: ${groupWatchText(Date.now(), 'grosse123')}`);
  now = { state: 'active', participants: [] };
  await new Promise((r) => setTimeout(r, 80));
  ok(ended !== null && ended.startsWith('frei;') && groupWatchText(Date.now(), 'grosse123') === null, `finished watch leaves no line: ${ended}`);
}

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('all green');
