// Check run (3653ac): the test device's security view — which hosts the app
// talks to (with counts, never content), and what lies in its storage that
// must never lie there in plaintext (only the key's name travels).
//
// Runs as:  npx tsx tests/testmode-watch.smoke.mjs

globalThis.window = globalThis;
const { secretKind, scanStorage, NetBuch, startWatch, watchFigures, replaceProp, callerKind } = await import('../src/app/lib/testmode/watch.ts');
const { readMetrics } = await import('../signaling-server/testgeraete.js');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

console.log('— what must never lie in plaintext —');
ok(secretKind(JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43), d: 'c'.repeat(43) })) === 'jwk-private', 'a private JWK is found [core]');
ok(secretKind(JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43) })) === null, 'a public JWK is not');
ok(secretKind('xx -----BEGIN PRIVATE KEY----- MIIE…') === 'pem-private' && secretKind('-----BEGIN EC PRIVATE KEY-----') === 'pem-private', 'a PEM private key is found');
ok(secretKind('legal winner thank year wave sausage worth useful legal winner thank yellow') === 'seed-words', 'twelve plain words are a seed phrase');
ok(secretKind('Morgen um acht Uhr treffen wir uns am Bahnhof') === null, 'a sentence is not');
const store = new Map([['aregoland_identity', JSON.stringify({ kty: 'EC', d: 'z'.repeat(43), x: 'x'.repeat(43) })], ['aregoland_language', 'de']]);
const funde = scanStorage({ get length() { return store.size; }, key: (i) => [...store.keys()][i] ?? null, getItem: (k) => store.get(k) ?? null });
ok(funde.length === 1 && funde[0].k === 'aregoland_identity' && funde[0].kind === 'jwk-private' && !JSON.stringify(funde).includes('zzzz'), 'the scan names the key and the kind, never the value');

console.log('\n— the hosts —');
const b = new NetBuch();
const h = b.note('https://app.aregoland.eu/api/x', 120, false);
b.received(h, 2048);
b.note('https://app.aregoland.eu/api/y', 0, true);
b.note('http://ipc.localhost/plugin', 10, false);
b.note('wss://dev.aregoland.eu/ws', 0, false);
b.note('nonsense', 0, false, undefined);
const t = b.take();
const app = t.hosts.find((x) => x.h === 'app.aregoland.eu');
ok(app && app.n === 2 && app.o === 120 && app.i === 2048, 'count and bytes per host');
ok(!t.hosts.some((x) => x.h.startsWith('ipc.')) && t.hosts.some((x) => x.h === 'dev.aregoland.eu'), 'the shell\'s bridge is no traffic, a socket is');
ok(t.n === 3 && t.hidden === 1, 'requests and those while hidden are counted');
ok(b.take().hosts.length === 0, 'the next minute starts empty');

console.log('\n— who asked (4621) —');
{
  const app = 'https://dev.aregoland.eu';
  const chrome = (...urls) => ['Error', ...urls.map((u) => `    at f (${u}:1:200)`)].join('\n');
  const firefox = (...urls) => urls.map((u) => `f@${u}:1:200`).join('\n');
  const watchFile = `${app}/assets/metrics-AbC.js`;
  ok(callerKind(chrome(watchFile, watchFile, 'chrome-extension://abcdef/inpage.js', `${app}/assets/main-X.js`), app) === 'extension', 'an extension script in the page is named as such [core]');
  ok(callerKind(chrome(watchFile, watchFile, `${app}/assets/weather-Y.js`), app) === 'app', 'an app chunk is the app');
  ok(callerKind(chrome(watchFile, watchFile, watchFile), app) === 'app', 'a caller beside the watch in its own chunk is the app');
  ok(callerKind(firefox(watchFile, 'https://cdn.fremd.example/x.js?v=2'), app) === 'foreign', 'a script of another origin is foreign (Firefox frames)');
  ok(callerKind(firefox(watchFile, 'moz-extension://1234-5678/c.js'), app) === 'extension', 'a Firefox extension too');
  ok(callerKind('Error\n    at <anonymous>', app) === 'none' && callerKind(undefined, app) === 'none', 'no frame to read is none');
  const bb = new NetBuch();
  bb.note('https://www.google.com/', 0, false, undefined, () => 'extension');
  bb.note('https://www.google.com/x', 0, false, undefined, () => 'app');
  bb.note('https://dev.aregoland.eu/a', 0, false);
  const rows = bb.take().hosts;
  ok(rows.find((x) => x.h === 'www.google.com')?.v === 'extension', 'the first caller of a host in the minute is kept');
  ok(!('v' in rows.find((x) => x.h === 'dev.aregoland.eu')), 'without a reader the row has no caller');
  const r = readMetrics({ hosts: rows });
  ok(r.value && r.value.hosts.length === 2 && r.value.hosts.find((x) => x.h === 'www.google.com').v === 'extension' && !r.value.dropped, 'the door takes the caller\'s kind [core]');
  const odd = readMetrics({ hosts: [{ h: 'a.b', n: 1, o: 0, i: 0, v: 'https://a.b/x.js' }] });
  ok(odd.value && odd.value.hosts.length === 0 && odd.value.dropped === 1, 'a caller that is no known kind (a path) is left out');
}

console.log('\n— the door —');
ok(!readMetrics({ v: 1, hosts: t.hosts, secrets: funde }).error, 'the door takes both lists as sent [core]');
// 3653bf: a misfit entry is left out (and counted), the row and the other entries are kept.
const good = { h: 'dev.aregoland.eu', n: 2, o: 10, i: 20 };
{ const r = readMetrics({ hosts: [{ h: 'a.b', n: 1, o: 0, i: 0, path: '/x' }, good] }); ok(r.value && r.value.hosts.length === 1 && r.value.hosts[0].h === good.h && r.value.dropped === 1, 'a host entry with a path is left out, the rest kept'); }
{ const r = readMetrics({ hosts: [{ h: 'A B', n: 1, o: 0, i: 0 }] }); ok(r.value && r.value.hosts.length === 0 && r.value.dropped === 1, 'an odd host name is left out'); }
{ const r = readMetrics({ secrets: [{ k: 'x', kind: 'jwk-private', v: 'leak' }] }); ok(r.value && r.value.secrets.length === 0 && !JSON.stringify(r.value).includes('leak'), 'a finding that carries a value is never kept [core]'); }
{ const r = readMetrics({ secrets: [{ k: 'x', kind: 'whatever' }] }); ok(r.value && r.value.secrets.length === 0 && r.value.dropped === 1, 'an unknown kind is left out'); }

console.log('— a shell whose objects cannot be wrapped (3653bo) —');
{
  // Tauri's internals frozen: wrapping its invoke threw, and with it every shell's figures stopped.
  globalThis.__TAURI_INTERNALS__ = Object.freeze({ invoke: async () => 1 });
  const realFetch = globalThis.fetch;
  let threw = false;
  try { startWatch(); } catch { threw = true; }
  ok(!threw, 'a frozen shell object does not stop the watch [core]');
  ok(globalThis.fetch !== realFetch, 'the other ways out are still watched');
  const f = await watchFigures(Date.now());
  ok(typeof f.unwatched === 'string' && f.unwatched.includes('native-http'), 'what could not be watched is named in the row');
  ok(!readMetrics(f).error, 'the door takes that row');
  const ro = {}; Object.defineProperty(ro, 'k', { value: 1, writable: false, configurable: true });
  ok(replaceProp(ro, 'k', 2) && ro.k === 2, 'a read-only but configurable property is redefined');
  ok(!replaceProp(Object.freeze({ k: 1 }), 'k', 2), 'a frozen one is reported, not thrown');
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
process.exit(0); // the watch's scan timer would hold the process
