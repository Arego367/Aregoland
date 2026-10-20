// Check run: a red connection.contacts names which half of each pair is
// missing (3461eu). Until it, every device said only „kein Kontakt mit …"
// and nobody could tell a request still in the own outbox (no key learned —
// 3461et's cause) from one that went out and got no answer.
//
// Runs as:  npx tsx tests/testmode-pair-half.smoke.mjs

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.location = { hostname: 'dev.aregoland.eu', href: 'https://dev.aregoland.eu/', hash: '', search: '' };

const { pairHalf } = await import('../src/app/lib/testmode/catalog.ts');

store.set('aregoland_contact_outbox', JSON.stringify([{ kind: 'contact-request', targetDeviceId: 'aaaa', queuedAt: 1 }]));
store.set('aregoland_contact_requests', JSON.stringify([{ deviceId: 'bbbb', displayName: 'B', receivedAt: 1 }]));
ok(/eigenen Ausgang/.test(pairHalf('aaaa')), 'a request still in the own outbox says so');
ok(/hier unbeantwortet/.test(pairHalf('bbbb')), 'the partner\'s request lying here unanswered says so');
ok(/zugestellt, keine Antwort/.test(pairHalf('cccc')), 'a request that left and got no answer says so');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
