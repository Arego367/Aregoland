// Der Netzwerk-Helfer meldet sich für sein Haus an — und bleibt angemeldet,
// auch wenn der Server einmal Nein sagt (2941h).
//
// DER BEFUND. `space-helper.ts` schickte `helper_sub` direkt im `onopen`,
// gleich hinter dem `auth`, und trug das Haus sofort als abonniert ein. Prüft
// der Server das `auth` noch, kommt die Anmeldung vor der Sitzung an und wird
// mit `helper_sub_error` abgewiesen — und weil das Haus schon als abonniert
// galt, schickte kein Abgleich sie je wieder. Der Helfer lief still ohne Haus.
//
// Geprüft (mit einer nachgebauten Leitung, ohne Server):
//   1. Vor dem `auth_ok` geht nur das `auth` hinaus, keine Anmeldung.
//   2. Auf `auth_ok` geht die Anmeldung für das Haus hinaus.
//   3. Auf `helper_sub_error` für das Haus geht sie nach der Pause NOCH EINMAL
//      hinaus.
//   4. Ein `helper_sub_error` ohne Haus (nicht angemeldet) gilt für alle.
//   5. Nach `helper_sub_ok` bleibt es bei der einen Anmeldung.
//
// Lauf: npx tsx tests/space-helper-sub.smoke.mjs

const speicher = new Map();
globalThis.localStorage = {
  getItem: (k) => (speicher.has(k) ? speicher.get(k) : null),
  setItem: (k, v) => { speicher.set(k, String(v)); },
  removeItem: (k) => { speicher.delete(k); },
  clear: () => speicher.clear(),
};
globalThis.location ??= { protocol: 'https:', host: 'test.invalid', hostname: 'test.invalid', origin: 'https://test.invalid' };
globalThis.window ??= { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, location: globalThis.location };
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };

// Uhr von Hand: die Pause vor dem zweiten Versuch soll der Lauf nicht absitzen.
const echtesSetTimeout = globalThis.setTimeout;
const wartend = [];
globalThis.setTimeout = (fn, ms) => { const h = { fn, ms, done: false }; wartend.push(h); return h; };
globalThis.clearTimeout = (h) => { if (h) h.done = true; };
function uhrVor() {
  const jetzt = wartend.splice(0).filter((h) => !h.done);
  for (const h of jetzt) h.fn();
  return jetzt.length;
}

const leitungen = [];
class FakeWebSocket {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; leitungen.push(this); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = 3; }
  oeffnen() { this.readyState = 1; this.onopen?.(); }
  empfangen(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
}
globalThis.WebSocket = FakeWebSocket;

const { setHelperEnabled, startHelperRelay, stopHelperRelay } = await import('../src/app/lib/space-helper.ts');

let rot = 0;
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++;
  console.error(`  FEHLT ${name}: ${sagt}`);
}
// Das Signieren ist asynchron (WebCrypto) — echte Zeit lassen, ohne die
// Hand-Uhr anzufassen.
const ruhe = () => new Promise((r) => echtesSetTimeout(r, 150));

const paar = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const identity = {
  deviceId: 'AC-TE-ST-29-42',
  displayName: 'Helfer',
  keyType: 'jwk',
  privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
};

const HAUS = 'haus-2941h';
setHelperEnabled(HAUS, true);
startHelperRelay(identity);
const ws = leitungen.at(-1);
halt('0 eine Leitung ist aufgebaut', !!ws, 'keine Leitung');

ws.oeffnen();
await ruhe();
const subs = () => ws.sent.filter((m) => m.type === 'helper_sub' && m.space_id === HAUS).length;
halt('1 vor auth_ok geht nur das auth hinaus', ws.sent.length === 1 && ws.sent[0].type === 'auth' && subs() === 0,
  JSON.stringify(ws.sent.map((m) => m.type)));

ws.empfangen({ type: 'auth_ok', proven: false });
await ruhe();
halt('2 auf auth_ok geht die Anmeldung hinaus', subs() === 1, `Anmeldungen: ${subs()}`);

ws.empfangen({ type: 'helper_sub_error', error: 'invalid_signature', space_id: HAUS });
await ruhe();
halt('3 vor der Pause kein sofortiger zweiter Versuch', subs() === 1, `Anmeldungen: ${subs()}`);
uhrVor();
await ruhe();
halt('3 nach der Pause geht sie noch einmal hinaus', subs() === 2, `Anmeldungen: ${subs()}`);

ws.empfangen({ type: 'helper_sub_error', error: 'not_authenticated' });
await ruhe();
uhrVor();
await ruhe();
halt('4 ein Nein ohne Haus gilt für alle — auch dann wieder angemeldet', subs() === 3, `Anmeldungen: ${subs()}`);

ws.empfangen({ type: 'helper_sub_ok', space_id: HAUS });
await ruhe();
uhrVor();
await ruhe();
halt('5 nach helper_sub_ok bleibt es bei der Anmeldung', subs() === 3, `Anmeldungen: ${subs()}`);

stopHelperRelay();

if (rot) {
  console.error(`\n✗ space-helper-sub: ${rot} rot`);
  process.exit(1);
}
console.log('\n✓ space-helper-sub: der Helfer bleibt für sein Haus angemeldet.');
