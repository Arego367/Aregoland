// 4010c — card 6's signed roles run on the core (card 6 6.141 part 3c):
// `space-role-signature.ts` and `space-role-matrix-signature.ts` keep the keys
// and card 2's signature checks; the core decides (`houseRoles` /
// `houseRolesAsync` in `house-core.ts`). This drives the real adapters over the
// real core with real account-key chains.
//
//   1 a founder's delegation and the delegate's grant verify; a forged grant does not
//   2 a withdrawal known to the receiver refuses the delegate's new grant
//   3 the best grants hand back the caller's own grant objects
//   4 the incoming matrix gate keeps the local grant object when nothing newer comes
//   5 a founder grant signs exactly once
//
// MUTANT (tests/mutants/tests/house-roles-adapter.smoke.mjs.patch): the chain
// check answers „holds" for anything → ✗ 1 (the forged grant verifies).
//
// Lauf: npx tsx tests/house-roles-adapter.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const roles = await import('../src/app/lib/space-role-signature.ts');
const matrix = await import('../src/app/lib/space-role-matrix-signature.ts');
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const { ensureAccountKeyCert } = await import('../src/app/lib/account-key-cert.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), id, acct };
}
async function actAs(p) {
  store.set('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.id.publicKeyJwk, privateKeyJwk: p.id.privateKeyJwk, keyType: 'jwk', displayName: 'T', createdAt: '2026-01-01T00:00:00.000Z' }));
  store.set('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acct.publicKeyJwk, privateKeyJwk: p.acct.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z' }));
  store.delete('aregoland_account_key_cert');
  await ensureAccountKeyCert({ allowTouch: false });
}

const S = 'space-4010c-smoke';
const NOW = Date.now();
const DAY = 86_400_000;
const F = await person();
const D = await person();
const M = await person();

await actAs(F);
const del = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, now: NOW - 3 * DAY });
const revoke = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [], now: NOW - DAY });
await actAs(D);
const grant = await roles.createRoleGrant({ spaceId: S, targetDeviceId: M.deviceId, roles: ['Lehrer'], delegation: del, now: NOW - 2 * DAY });
const expected = { spaceId: S, founderId: F.deviceId, now: NOW };

// 1
const good = await roles.verifyRoleGrant(grant, expected);
const forged = await roles.verifyRoleGrant({ ...grant, roles: ['admin'] }, expected);
ok(`1 the delegate's grant verifies, a forged one does not (${good}/${forged})`, good === true && forged === false && await roles.verifyRoleDelegation(del, { spaceId: S, founderId: F.deviceId }));

// 2
ok('2 a known withdrawal refuses the new grant', (await roles.verifyRoleGrant(grant, { ...expected, knownDelegations: [revoke] })) === false);

// 3
const best = await roles.computeBestGrants(S, F.deviceId, [], [{ deviceId: M.deviceId, roleGrant: grant }], [del], NOW);
ok(`3 the caller's own grant object comes back (${best.size})`, best.get(M.deviceId) === grant);

// 4
await actAs(F);
const custom = [{ id: 'r1', name: 'Lehrer', color: '#0f0', permissions: { manageRoles: true } }];
const mx = await matrix.createRoleMatrixGrant({ spaceId: S, customRoles: custom, founderId: F.deviceId, updatedAt: NOW - DAY });
const kept = await matrix.resolveIncomingRoleMatrix({ spaceId: S, founderId: F.deviceId, localCustomRoles: custom, localGrant: mx, incomingCustomRoles: [], incomingGrant: undefined, now: NOW });
ok(`4 the local grant stays, as the caller's object (${kept.via})`, kept.via === 'local' && kept.roleMatrix === mx && kept.customRoles === custom);

// 5
const realSign = crypto.subtle.sign.bind(crypto.subtle);
let signs = 0;
Object.defineProperty(crypto.subtle, 'sign', { configurable: true, writable: true, value: (...a) => { signs++; return realSign(...a); } });
const g2 = await roles.createRoleGrant({ spaceId: S, targetDeviceId: M.deviceId, roles: ['admin'] });
ok(`5 one signature for one grant (${signs})`, signs === 1 && g2?.founder_id === F.deviceId && g2.roles[0] === 'admin');

console.log(failed ? `\n${failed} failed` : '\nhouse-roles-adapter: all green');
process.exit(failed ? 1 : 0);
