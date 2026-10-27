// 2949ae / 2949r (test written in 3006a) — `revokeStaleBridges`
// (src/app/lib/space-cloud-folder-secret-sync.ts): on the founder's device,
// devices that were handed a manage grant but no longer hold a delegated role
// (or left the house) leave `issuedDeviceIds`, and each gets a `remove` for
// every storage slot of THIS house. Before, the list was never pruned and an
// ex-manager kept the house storage secrets with nothing telling his device to
// drop them. SpaceCloudTab calls it when the house cloud opens.
//
// The function is cut out of the file and driven with the real core (3835cs:
// which grants are stale is the core's, part `houseSecrets`, reading the
// founder's choice from its store); storage, policy saves and the send are
// recorded:
//   1  the function is found in the file
//   2  the stale devices are returned (role dropped, left the house)
//   3  the saved policy keeps only the current manager
//   4  each stale device gets a removal for each slot of this house
//   5  no removal to the current manager, to this device, or to 'aregoland'
//   6  no removal for another house's slot
//   7  the founder's sibling device counts as the founder
//   8  a plain member's device changes nothing (no save, no send)
//   9  no policy → nothing happens
//  10  nothing stale → no save, no send
//  11  one failing send (offline) does not stop the others; the list is pruned anyway
//  12  SpaceCloudTab calls it with this device when the house cloud opens
//
// Run: npx tsx tests/space-cloud-stale-bridges.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, location: { origin: 'https://localhost', protocol: 'https:', host: 'localhost' } };

const { cut, drive, code } = await import('./harness/source-reader.mjs');
const appCore = await import('../src/app/lib/core/app-core.ts');
await appCore.whenCards();

let passed = 0;
let failed = 0;
let n = 0;
function ok(cond, label) {
  n++;
  if (cond) { passed++; console.log(`  ok ${n}  ${label}`); }
  else { failed++; console.error(`  XX ${n}  ${label}`); }
}

const FILE = 'src/app/lib/space-cloud-folder-secret-sync.ts';
const revokeSrc = cut(FILE, 'revokeStaleBridges').text;
ok(revokeSrc.length > 0, 'revokeStaleBridges found');

const S = 'space-3006a-bridges';
const F = 'AC-FOUNDER';
const F2 = 'AC-FOUNDER-PC';
const MGR = 'AC-MANAGER';
const EXMGR = 'AC-EX-MANAGER';
const GONE = 'AC-LEFT';
const PLAIN = 'AC-PLAIN';

const space = {
  id: S,
  founderId: F,
  members: [
    { deviceId: F, role: 'founder', memberDevices: { devices: [{ deviceId: F }, { deviceId: F2 }] } },
    { deviceId: MGR, role: 'manager' },
    { deviceId: EXMGR, role: 'member' },
    { deviceId: PLAIN, role: 'member' },
  ],
};
const slots = [
  { id: `${S}:top:0`, spaceId: S, folderId: 'top', position: 0 },
  { id: `${S}:top:1`, spaceId: S, folderId: 'top', position: 1 },
  { id: 'other:x:0', spaceId: 'space-other', folderId: 'x', position: 0 },
];

function run({ policy, me, failFor = null }) {
  const saves = [];
  const pushes = [];
  // The core reads the founder's choice from its store.
  if (policy) store.set(`aregoland_space_delegation:${S}`, JSON.stringify(policy));
  else store.delete(`aregoland_space_delegation:${S}`);
  const scope = {
    cardsReady: () => true,
    whenCards: async () => {},
    ask: (q) => appCore.queryCard(appCore.CoreCard.Cloud, { houseSecrets: q }),
    houseOf: (id) => JSON.stringify(id === S ? space : null),
    loadDelegationPolicy: (id) => (id === S ? policy : null),
    saveDelegationPolicy: (id, p) => { saves.push({ id, p }); },
    safeRead: () => slots,
    pushRemovalToBridge: async (spaceId, folderId, position, device, setBy) => {
      pushes.push({ spaceId, folderId, position, device, setBy });
      if (device === failFor) throw new Error('space_folder_secret_send_offline');
    },
  };
  const fn = drive(revokeSrc, scope, { strict: true }).value;
  return fn(S, me).then((stale) => ({ stale, saves, pushes }));
}

const policy = () => ({
  roles: ['manager'],
  issuedDeviceIds: [MGR, EXMGR, GONE, 'aregoland', F],
  lastIssuedAt: '2026-10-01T00:00:00.000Z',
  expiresAt: Date.now() + 86400000,
});

// 1–5
{
  const { stale, saves, pushes } = await run({ policy: policy(), me: F });
  ok(stale.includes(EXMGR) && stale.includes(GONE) && !stale.includes(MGR),
    `the ex-manager and the departed device are stale, the manager is not (got ${JSON.stringify(stale)})`);
  ok(saves.length === 1 && JSON.stringify(saves[0].p.issuedDeviceIds) === JSON.stringify([MGR]) && saves[0].p.roles[0] === 'manager',
    `the saved policy keeps only the current manager (got ${JSON.stringify(saves[0]?.p?.issuedDeviceIds)})`);
  const to = (d) => pushes.filter((p) => p.device === d).map((p) => `${p.folderId}:${p.position}`).sort().join(',');
  ok(to(EXMGR) === 'top:0,top:1' && to(GONE) === 'top:0,top:1' && pushes.every((p) => p.setBy === F && p.spaceId === S),
    'each stale device gets a removal for each slot of this house, signed off by this device');
  ok(to(MGR) === '' && to(F) === '' && to('aregoland') === '', 'no removal to the manager, to this device, or to aregoland');
  ok(!pushes.some((p) => p.folderId === 'x'), "no removal for another house's slot");
}

// 6
{
  const { stale, pushes } = await run({ policy: policy(), me: F2 });
  ok(stale.includes(EXMGR) && pushes.some((p) => p.device === EXMGR), "the founder's sibling device prunes too");
}

// 7
{
  const { stale, saves, pushes } = await run({ policy: policy(), me: PLAIN });
  ok(stale.length === 0 && saves.length === 0 && pushes.length === 0, 'a plain member device changes nothing');
}

// 8
{
  const { stale, saves, pushes } = await run({ policy: null, me: F });
  ok(stale.length === 0 && saves.length === 0 && pushes.length === 0, 'no policy → nothing happens');
}

// 9
{
  const { stale, saves, pushes } = await run({ policy: { ...policy(), issuedDeviceIds: [MGR] }, me: F });
  ok(stale.length === 0 && saves.length === 0 && pushes.length === 0, 'nothing stale → no save, no send');
}

// 10
{
  let r = null;
  try { r = await run({ policy: policy(), me: F, failFor: EXMGR }); } catch (e) { r = { error: e?.message }; }
  ok(!r.error && r.saves.length === 1 && r.pushes.filter((p) => p.device === GONE).length === 2,
    `an offline device does not stop the others (got ${r.error ? `throws ${r.error}` : `${r.pushes.length} pushes`})`);
}

// 12
{
  const tab = code('src/app/components/SpaceCloudTab.tsx');
  ok(/if \(actorDeviceId\) void revokeStaleBridges\(spaceId, actorDeviceId\)/.test(tab), 'SpaceCloudTab calls it on open with this device');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
