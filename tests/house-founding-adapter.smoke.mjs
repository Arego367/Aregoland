// 4009z — founding and closing a house run on the core (card 6 6.141 part
// 2d-4): `house-actions.ts` keeps the id's randomness, the trial, the death
// proof and its book, the broadcast and the purges; the core builds the new
// house and decides who may close and in which order. This drives the real
// adapters over the real core.
//
//   1 a new house: its founder the only member, FSK 18, private, the global channel
//   2 its id carries the founder
//   3 a stranger cannot close it: nothing is signed, the house lives on
//   4 a founder whose proof cannot be made: nothing is deleted
//
// MUTANT (tests/mutants/tests/house-founding-adapter.smoke.mjs.patch):
// closeHouse hands the core the founder's id as its own → ✗ 3.
//
// Lauf: npx tsx tests/house-founding-adapter.smoke.mjs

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
console.warn = () => {};
globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const actions = await import('../src/app/lib/house-actions.ts');
const { spaceIdBindsTo } = await import('../src/app/lib/space-id.ts');
const { isSpaceDead } = await import('../src/app/lib/space-death.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const ME = await deriveDeviceIdFromJwk(publicKeyJwk);
const identity = { deviceId: ME, displayName: 'Mia', privateKeyJwk, publicKeyJwk, createdAt: '2026-10-21T12:00:00.000Z' };
store.set('aregoland_identity', JSON.stringify(identity));

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

const house = await actions.newHouseRecord({ founderId: ME, name: '  Haus  ', description: ' Text ', template: 'verein', color: '#123', tags: ['x'], features: { chat: true } });
ok(`1 the founder alone, FSK 18, private, the global channel (${house.members.length}, ${house.fsk}, ${house.visibility})`,
  house.members.length === 1 && house.members[0].deviceId === ME && house.members[0].role === 'founder' && house.fsk === 18 && house.visibility === 'private'
  && house.name === 'Haus' && house.description === 'Text' && house.channels.length === 1 && house.channels[0].id === `ch-global-${house.id}` && house.channels[0].isGlobal === true
  && house.founderGoneAction === 'transfer' && house.payStatus !== undefined);
ok(`2 its id carries the founder (${house.id})`, await spaceIdBindsTo(house.id, ME));
// 4680b: a template whose line names roles creates them; others none.
ok(`5 an unknown/role-less template starts without custom roles (${JSON.stringify(house.customRoles)})`, Array.isArray(house.customRoles) && house.customRoles.length === 0);
const club = await actions.newHouseRecord({ founderId: ME, name: 'Verein', description: '', template: 'club', color: '#123', tags: [], features: { chat: true } });
const names = (club.customRoles ?? []).map(r => r.name);
const coach = (club.customRoles ?? [])[0];
ok(`6 Verein starts with Trainer and Mitglied, own ids, rights set (${names.join(',')})`,
  // (the names are the i18n text of spaces.templateRole_coach/_member; this
  // smoke has no locale loaded, so only that there are two distinct ones)
  names.length === 2 && names.every(n => typeof n === 'string' && n.length > 0) && names[0] !== names[1]
  ? new Set(club.customRoles.map(r => r.id)).size === 2 && club.customRoles.every(r => /^role-/.test(r.id))
    && coach.permissions.postNews === true && coach.permissions.createEvents === true && coach.permissions.manageRoles === false
    && club.customRoles[1].permissions.postNews === false && club.customRoles[1].permissions.reactNews === true
  : false);

const theirs = { ...house, founderId: 'someone-else', members: [{ deviceId: 'someone-else', role: 'founder' }, { deviceId: ME, role: 'guest' }] };
store.set('aregoland_spaces', JSON.stringify([theirs]));
const r3 = await actions.closeHouse(identity, theirs);
ok(`3 a stranger cannot close (${r3}, dead: ${isSpaceDead(theirs.id)})`, r3 === 'not-founder' && !isSpaceDead(theirs.id) && store.get('aregoland_spaces')?.includes(theirs.id));

store.set('aregoland_spaces', JSON.stringify([house]));
const r4 = await actions.closeHouse(identity, house);
ok(`4 no proof, nothing deleted (${r4}, dead: ${isSpaceDead(house.id)})`, r4 === 'sign-failed' && !isSpaceDead(house.id) && store.get('aregoland_spaces')?.includes(house.id));

console.log(failed ? `\n${failed} failed` : '\nhouse-founding-adapter: all green');
process.exit(failed ? 1 : 0);
