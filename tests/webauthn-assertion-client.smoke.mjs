// Smoke 2955 — the app checks a `WA1:` signature the same way the server does.
//
// `verifyAnyIdentitySignature` (src/app/auth/crypto.ts) is the mirror of the
// server verifier: the child device checks its guardian's approval with it,
// and a guardian may sign with a WebAuthn key. Same cases as
// signaling-server/webauthn-assertion.smoke.mjs (test-webauthn.mjs): rpIdHash,
// user-present flag, origin, cross-origin frame.
//
// Lauf: npx tsx tests/webauthn-assertion-client.smoke.mjs

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };

const { verifyAnyIdentitySignature } = await import('../src/app/auth/crypto.ts');
const { webauthnSign, WEBAUTHN_CASES } = await import('../signaling-server/test-webauthn.mjs');
const { makeIdentity } = await import('../signaling-server/test-child-identity.mjs');

let failed = 0;
const me = await makeIdentity();
const data = 'aregoland:test:v2|2955';
for (const [label, opts, accepted] of WEBAUTHN_CASES) {
  const sig = await webauthnSign(me, data, opts);
  const ok = await verifyAnyIdentitySignature(me.jwk, sig, data);
  if (ok === accepted) console.log(`  ok: ${label} → ${ok}`);
  else { failed++; console.error(`  FAIL: ${label}: expected ${accepted}, got ${ok}`); }
}
// The challenge still binds the data.
const other = await verifyAnyIdentitySignature(me.jwk, await webauthnSign(me, data), data + 'x');
if (other) { failed++; console.error('  FAIL: signature over other data accepted'); } else console.log('  ok: other data refused');

if (failed) { console.error(`\n${failed} FAILED`); process.exit(1); }
console.log('\nALL PASS');
