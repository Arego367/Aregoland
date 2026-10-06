// Smoke test: a confirmed child link request does not come back
// (src/app/lib/child-link-requests.ts, 2958fw).
//
// The child repeats its request every minute until it hears it is linked, and
// the same ticket lets the same child through again on purpose. A copy in
// flight landed on the guardian's page after „Bestätigen" and asked to confirm a
// link that already stood.
//
// Runs as:  npx tsx tests/child-link-request-confirmed.smoke.mjs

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
globalThis.window = globalThis.window ?? { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
globalThis.CustomEvent = globalThis.CustomEvent ?? class extends Event { constructor(t, i) { super(t); this.detail = i?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { issueChildLinkTicket } = await import("../src/app/lib/child-link-tickets.ts");
const { childLinkSignedData } = await import("../src/app/lib/child-link-pending.ts");
const { acceptIncomingChildLinkRequest, loadIncomingChildLinkRequests, confirmChildLinkRequest } =
  await import("../src/app/lib/child-link-requests.ts");
const { saveLinkedChildrenFromServer } = await import("../src/app/lib/guardian-children.ts");

let failed = 0;
const check = (label, cond) => { if (cond) console.log(`  ok  ${label}`); else { failed++; console.error(`  FAIL ${label}`); } };

async function device() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, keyType: "jwk", displayName: "x", createdAt: "" };
}
const guardian = await device();
const child = await device();
const { ticket } = issueChildLinkTicket();
const timestamp = new Date().toISOString();
const msg = {
  type: "child_link_request", parent_id: guardian.deviceId, child_id: child.deviceId,
  child_public_key_jwk: child.publicKeyJwk, timestamp, link_ticket: ticket,
  signature: await signData({ keyType: "jwk", privateKeyJwk: child.privateKeyJwk }, childLinkSignedData(child.deviceId, guardian.deviceId, timestamp, ticket)),
};

check("request arrives", await acceptIncomingChildLinkRequest(guardian.deviceId, msg) === true);
check("a repeat of the open request is merged, not doubled", await acceptIncomingChildLinkRequest(guardian.deviceId, msg) === true
  && loadIncomingChildLinkRequests().length === 1);

// The server says yes.
globalThis.fetch = async () => new Response("{}", { status: 200 });
const res = await confirmChildLinkRequest(guardian, loadIncomingChildLinkRequests()[0]);
check("confirm ok, card gone", res.ok && loadIncomingChildLinkRequests().length === 0);

check("a late copy of the confirmed request does not come back", await acceptIncomingChildLinkRequest(guardian.deviceId, msg) === false
  && loadIncomingChildLinkRequests().length === 0);

// After a restart the memory is gone; the server's list answers instead.
saveLinkedChildrenFromServer([{ child_id: child.deviceId, fsk_stufe: 0, al_id: "AL-10000" }]);
const ts2 = new Date(Date.now() + 1000).toISOString();
const msg2 = { ...msg, timestamp: ts2,
  signature: await signData({ keyType: "jwk", privateKeyJwk: child.privateKeyJwk }, childLinkSignedData(child.deviceId, guardian.deviceId, ts2, ticket)) };
check("a request from a child already linked to me is not shown", await acceptIncomingChildLinkRequest(guardian.deviceId, msg2) === false);

if (failed) { console.error(`child-link-request-confirmed: ${failed} failed`); process.exit(1); }
console.log("child-link-request-confirmed: all ok");
