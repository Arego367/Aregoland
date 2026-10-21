// 3510aw — a founder record signed on the founder's OTHER device verifies with
// the UNCHANGED verifier (founder-signing.ts).
//
// Real crypto, no stand-ins: the founder's phone and tablet hold their own
// device keys and the SAME account key; each certified it with its own device
// key. The house roster carries the phone's account-signed device proof that
// lists the tablet. On the tablet:
//   * the FSK grant, the AL-ID grant, a role grant, a role delegation and a
//     removal are made AS the phone (`founder_id` = the phone) and pass the
//     verifiers every member runs, against the phone;
//   * a device the proof does not list, and a device of another account, make
//     nothing (null) — as before.
//
// Run: `npx tsx tests/founder-sibling-signing.smoke.mjs`.

const worlds = { tablet: new Map(), stranger: new Map() };
let cur = worlds.tablet;
const useWorld = (name) => { cur = worlds[name]; };
globalThis.localStorage = {
  getItem: (k) => (cur.has(k) ? cur.get(k) : null),
  setItem: (k, v) => cur.set(k, String(v)),
  removeItem: (k) => cur.delete(k),
  clear: () => cur.clear(),
  key: (i) => Array.from(cur.keys())[i] ?? null,
  get length() { return cur.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createSpaceFskGrant, verifySpaceFskGrant } = await import("../src/app/lib/space-fsk-grant.ts");
const { createSpaceAlIdGrant, verifySpaceAlIdGrant } = await import("../src/app/lib/space-al-id-grant.ts");
const { createRoleGrant, verifyRoleGrant, createRoleDelegation, verifyRoleDelegation } = await import("../src/app/lib/space-role-signature.ts");
const { createSpaceRemoval, verifySpaceRemoval } = await import("../src/app/lib/space-removal.ts");

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

async function makeDevice(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
function installIdentity(world, device, accountKey) {
  world.set("aregoland_identity", JSON.stringify({
    deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk, privateKeyJwk: device.privateKeyJwk,
    keyType: "jwk", displayName: device.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  world.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKey.publicKeyJwk, privateKeyJwk: accountKey.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  world.delete("aregoland_account_key_cert");
}

const phone = await makeDevice("Gründer");
const tablet = await makeDevice("Gründer");
const outsider = await makeDevice("Fremd");
const member = await makeDevice("Mitglied");
const account = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const otherAccount = await exportKeyPairAsJWK(await generateIdentityKeyPair());

useWorld("tablet");
installIdentity(worlds.tablet, phone, account);
const phoneCert = await ensureAccountKeyCert({ allowTouch: false });
installIdentity(worlds.tablet, tablet, account);
const tabletCert = await ensureAccountKeyCert({ allowTouch: false });

const SPACE = "space-3510aw";
const house = (listed) => [{
  id: SPACE, founderId: phone.deviceId, name: "Haus", members: [
    { deviceId: phone.deviceId, role: "founder", memberDevices: {
      devices: listed.map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, accountKeyCert: d.cert })),
      issuedAt: "2026-10-21T00:00:00.000Z",
      identityPublicKeyJwk: phone.publicKeyJwk, accountKeyJwk: account.publicKeyJwk, accountKeyCert: phoneCert, sig: "x",
    } },
    { deviceId: member.deviceId, role: "member" },
  ],
}];
worlds.tablet.set("aregoland_spaces", JSON.stringify(house([{ ...tablet, cert: tabletCert }])));

console.log("── signed on the tablet, checked against the phone ──");
const fsk = await createSpaceFskGrant({ spaceId: SPACE, levels: [0, 6, 12], founderId: phone.deviceId });
expect(!!fsk && fsk.founder_id === phone.deviceId, "FSK grant made on the tablet, in the phone's name");
expect(await verifySpaceFskGrant(fsk, { spaceId: SPACE, founderId: phone.deviceId }), "… and the unchanged verifier takes it");
const al = await createSpaceAlIdGrant({ spaceId: SPACE, alId: "AL-H-1234", founderId: phone.deviceId });
expect(!!al && await verifySpaceAlIdGrant(al, { spaceId: SPACE, founderId: phone.deviceId, alId: "AL-H-1234" }), "AL-ID grant likewise");
const grant = await createRoleGrant({ spaceId: SPACE, targetDeviceId: member.deviceId, roles: ["admin"] });
expect(!!grant && grant.founder_id === phone.deviceId && await verifyRoleGrant(grant, { spaceId: SPACE, founderId: phone.deviceId, targetDeviceId: member.deviceId }),
  "role grant: founder_id is the phone, and it verifies");
const del = await createRoleDelegation({ spaceId: SPACE, delegateDeviceId: member.deviceId });
expect(!!del && del.founder_id === phone.deviceId && await verifyRoleDelegation(del, { spaceId: SPACE, founderId: phone.deviceId }),
  "role delegation likewise");
const removal = await createSpaceRemoval({ spaceId: SPACE, removedDeviceId: member.deviceId, founderId: phone.deviceId, allowTouch: false });
expect(!!removal && removal.remover_id === phone.deviceId
  && await verifySpaceRemoval(removal, { spaceId: SPACE, founderId: phone.deviceId, removedDeviceId: member.deviceId, customRoles: [] }),
  "removal: as the phone, no grant needed, and it verifies");

console.log("\n── who makes nothing ──");
worlds.tablet.set("aregoland_spaces", JSON.stringify(house([])));
expect(await createSpaceFskGrant({ spaceId: SPACE, levels: [0, 6, 12], founderId: phone.deviceId }) === null,
  "a device the founder's proof does not list makes nothing");
useWorld("stranger");
installIdentity(worlds.stranger, outsider, otherAccount);
const outsiderCert = await ensureAccountKeyCert({ allowTouch: false });
worlds.stranger.set("aregoland_spaces", JSON.stringify(house([{ ...outsider, cert: outsiderCert }])));
expect(await createSpaceFskGrant({ spaceId: SPACE, levels: [0, 6, 12], founderId: phone.deviceId }) === null,
  "a listed device of ANOTHER account (other account key) makes nothing");
expect(await createRoleGrant({ spaceId: SPACE, targetDeviceId: member.deviceId, roles: ["admin"] }) === null,
  "… no role grant either");

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
