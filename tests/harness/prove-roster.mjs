// Proves a guardian's device list on THIS device, the app's own way — for runs
// that already have the guardian's device keys (4456bc).
//
// WHY. Since 4456bc a child's sealed reports go only to PROVEN guardian devices
// (CEO 4456bb): a device list written raw into the store is a claim and counts
// for nothing. The proof is the receiving path itself: the guardian's account
// key is certified by each device (`ensureAccountKeyCert`), the list is built
// and signed as his main device builds it (`buildMyDeviceRosterMessage`), and
// the child takes it in through `handleIncomingDeviceRoster`, which checks
// every link. No shortcut into the proof (1606m) — only the same steps.
//
// `attested-roster.mjs` makes a fresh account; this one attests GIVEN devices
// ({deviceId, publicKeyJwk, privateKeyJwk}) and leaves the run's own store as
// it was, the received list added.
//
// Rückgabe: what `handleIncomingDeviceRoster` answers (`true` = taken).

const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } = await import("../../src/app/lib/device-roster-share.ts");

export async function proveRoster(main, others = [], stamp = "2026-01-01T00:00:00.000Z") {
  const keep = new Map();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    keep.set(k, localStorage.getItem(k));
  }
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => localStorage.setItem("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: stamp, ...extra,
  }));
  let msg;
  try {
    localStorage.clear();
    localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: stamp }));
    const certs = {};
    for (const d of [...others, main]) {
      asDevice(d);
      localStorage.removeItem("aregoland_account_key_cert");
      certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
    }
    asDevice(main, { isMainDevice: true });
    const roster = {};
    for (const [i, d] of [main, ...others].entries()) {
      roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: stamp, accountKeyCert: certs[d.deviceId] };
    }
    localStorage.setItem("aregoland_account_devices", JSON.stringify(roster));
    localStorage.setItem("aregoland_account_devices_share_at", stamp);
    msg = await buildMyDeviceRosterMessage();
  } finally {
    localStorage.clear();
    for (const [k, v] of keep) localStorage.setItem(k, v);
  }
  return handleIncomingDeviceRoster(main.deviceId, msg);
}
