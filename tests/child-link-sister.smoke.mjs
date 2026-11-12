// Smoke test (4351c): a child's signed link request travels to its own
// devices (pot `child_link_pending`, src/app/lib/child-link-pending.ts), and a
// SISTER device sends it verbatim while the device that scanned is off.
//
//   1) a sister takes the travelled request in; the same copy again changes nothing
//   2) an OLDER request for the same guardian never replaces a newer one; a newer one does
//   3) a copy that knows less (no consent) does not overwrite one that knows more
//   4) the sister's flush sends the request to the guardian's inbox, byte for byte
//      the signed request (the scanning device's id, key, signature, ticket)
//   5) the guardian takes that frame — it checks the child's signature, not the sender
//   6) a sister's end removes exactly that request, not a newer one for the same guardian
//
// Mutant: tests/mutants/tests/child-link-sister.smoke.mjs.patch (an older request
// replaces the newer one) — 2 goes red.
//
// Runs as:  npx tsx tests/child-link-sister.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis.window ?? globalThis;
globalThis.addEventListener = globalThis.addEventListener ?? (() => {});
globalThis.removeEventListener = globalThis.removeEventListener ?? (() => {});
globalThis.dispatchEvent = globalThis.dispatchEvent ?? (() => true);
globalThis.CustomEvent = globalThis.CustomEvent ?? class extends Event { constructor(t, i) { super(t); this.detail = i?.detail; } };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const frames = [];
class FakeWebSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(text) { const m = JSON.parse(text); if (m.type === "join") { this.room = m.roomId; return; } frames.push({ to: this.room, m }); }
  close() { this.readyState = 3; this.onclose?.(); }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { issueChildLinkTicket } = await import("../src/app/lib/child-link-tickets.ts");
const link = await import("../src/app/lib/child-link-pending.ts");
const { acceptIncomingChildLinkRequest, loadIncomingChildLinkRequests } = await import("../src/app/lib/child-link-requests.ts");

let failed = 0;
const check = (label, cond) => { if (cond) console.log(`  ok  ${label}`); else { failed++; console.error(`  FAIL ${label}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function device() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, keyType: "jwk", displayName: "x", createdAt: "" };
}
const guardian = await device();
const child = await device();
const { ticket } = issueChildLinkTicket();
async function request(timestamp) {
  return {
    parentId: guardian.deviceId, childId: child.deviceId, publicKeyJwk: child.publicKeyJwk, timestamp, ticket,
    signature: await signData({ keyType: "jwk", privateKeyJwk: child.privateKeyJwk }, link.childLinkSignedData(child.deviceId, guardian.deviceId, timestamp, ticket)),
  };
}
const now = Date.now();
const older = await request(new Date(now - 60_000).toISOString());
const entry = await request(new Date(now).toISOString());
const newer = await request(new Date(now + 60_000).toISOString());

// 1)
check("1 a sister takes the travelled request in", link.adoptSiblingChildLink(entry) === true);
check("1 the same copy again changes nothing", link.adoptSiblingChildLink(entry) === false);
// 2)
check("2 an older request does not replace the newer one", link.adoptSiblingChildLink(older) === false
  && link.loadPendingChildLinks()[0]?.timestamp === entry.timestamp);
// 3)
const withConsent = { ...entry, consent: { guardianId: "g0", publicKeyJwk: {}, signature: "s", timestamp: new Date(now + 1000).toISOString() } };
check("3 a copy that knows more (a consent) is taken", link.adoptSiblingChildLink(withConsent) === true);
check("3 the copy without it does not take it away", link.adoptSiblingChildLink(entry) === false && !!link.loadPendingChildLinks()[0]?.consent);
link.clearPendingChildLink(guardian.deviceId);
link.adoptSiblingChildLink(entry);
// 4)
frames.length = 0;
link.flushChildLinkRequests();
await sleep(30);
const out = frames.find((f) => f.m.type === "child_link_request");
check("4 the sister sends the request to the guardian's inbox", out?.to === `inbox:${guardian.deviceId}`);
check("4 verbatim: the scanning device's id, signature and ticket", out?.m.child_id === child.deviceId
  && out?.m.signature === entry.signature && out?.m.link_ticket === ticket && out?.m.timestamp === entry.timestamp);
// 5)
check("5 the guardian takes it — the child's signature, not the sender", await acceptIncomingChildLinkRequest(guardian.deviceId, out.m) === true
  && loadIncomingChildLinkRequests().length === 1);
// 6)
check("6 the end of an older request removes nothing", link.forgetSiblingChildLink(link.childLinkPotId(older)) === false
  && link.loadPendingChildLinks().length === 1);
check("2 a newer request replaces it", link.adoptSiblingChildLink(newer) === true && link.loadPendingChildLinks()[0]?.timestamp === newer.timestamp);
check("6 the end of the replaced one removes nothing either", link.forgetSiblingChildLink(link.childLinkPotId(entry)) === false
  && link.loadPendingChildLinks().length === 1);
check("6 the end of this request removes it", link.forgetSiblingChildLink(link.childLinkPotId(newer)) === true
  && link.loadPendingChildLinks().length === 0);

if (failed) { console.error(`child-link-sister: ${failed} failed`); process.exit(1); }
console.log("child-link-sister: all ok");
