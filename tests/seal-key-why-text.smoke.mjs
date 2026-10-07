// 2952ld (test written in 3006a) — the storage declaration of the device seal
// key tells the truth about what lies under it.
//
// `aregoland_device_seal_key` (src/app/lib/device-seal-key.ts) is declared
// `stays: "secret"` with a `why` that the privacy answer and the storage list
// read. Since 2952 the record under it holds TWO things: the private seal key
// AND its certificate (Beglaubigung, `cert`). The old text only named the key
// and said the public part travels in the pairing code — it hid the cert and
// the device-list path. Measured against the real module:
//   1  the key is declared with `stays: "secret"` (never in a backup or sync)
//   2  the record really holds the private seal key under that name
//   3  the record really carries the cert under that name (getOwnSealCert reads it)
//   4  `why` names the private seal key
//   5  `why` names the certificate (Beglaubigung)
//   6  `why` says the private part stays on the device
//   7  `why` names both ways the public part travels: pairing code and the
//      seal certificate in the device list
//
// Run: npx tsx tests/seal-key-why-text.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, location: { origin: 'https://localhost', protocol: 'https:', host: 'localhost' } };

const { ensureDeviceSealKey, getOwnSealCert, canonicalSealJwk } = await import('../src/app/lib/device-seal-key.ts');
const { localKeyReach } = await import('../src/app/lib/local-store.ts');

let passed = 0;
let failed = 0;
let n = 0;
function ok(cond, label) {
  n++;
  if (cond) { passed++; console.log(`  ok ${n}  ${label}`); }
  else { failed++; console.error(`  XX ${n}  ${label}`); }
}

const NAME = 'aregoland_device_seal_key';
const reach = localKeyReach(NAME);
ok(reach?.stays === 'secret', `declared stays: "secret" (got ${JSON.stringify(reach)})`);

const record = await ensureDeviceSealKey();
const stored = JSON.parse(localStorage.getItem(NAME) ?? 'null');
ok(!!stored?.privateKeyJwk?.d && stored.privateKeyJwk.d === record.privateKeyJwk.d, 'the record under the name holds the private seal key');

// A cert as issueSealCert writes it: next to the key in the same record.
const cert = { jwk: JSON.parse(canonicalSealJwk(record.publicKeyJwk)), at: Date.now(), sig: 'c2ln' };
localStorage.setItem(NAME, JSON.stringify({ ...stored, cert }));
const own = getOwnSealCert();
ok(own?.sig === 'c2ln', 'the certificate lives in the same record (getOwnSealCert reads it from there)');

const why = String(reach?.why ?? '');
ok(/Privater Siegel-Schlüssel/.test(why), 'why names the private seal key');
ok(/Beglaubigung/.test(why.split(';')[0] ?? ''), 'why names the certificate as part of what is stored');
ok(/privat\w* Teil bleibt hier/.test(why), 'why says the private part stays on the device');
ok(/Koppel-Code/.test(why) && /Siegel-Beglaubigung/.test(why) && /Geräteliste/.test(why),
  'why names both ways the public part travels (pairing code, certificate in the device list)');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
