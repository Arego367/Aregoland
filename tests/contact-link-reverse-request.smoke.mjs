// 2955ca / 3006a — adding a contact from a shared link is not one-sided.
//
// Before 2955ca the link dialog saved the contact and sent nothing back: the
// link's owner never had the adder in the list (3 of 3 runs). Now the owner
// gets a contact request (not a pairing — a link carries no secret that proves
// the adder, and it may have been forwarded to anyone), sent best effort after
// the contact is saved.
//
// The add handler (`handleAddNow` in ContactLinkDialog.tsx) is cut out of the
// component and run with a stubbed scope (tests/harness/source-reader.mjs,
// level 3) — a full mount would be disproportionate for one call.
//
// HOLDS:
//   L1  a valid link → one contact request to the link's device, with the own
//       identity
//   L2  … sent after the contact is saved, before „added" shows
//   L3  … not awaited: a pending or failing request does not hold or break
//       the „added" view
//   L4  no request for a refused link: child lock, wall, in-person only,
//       expired, used nonce, key not matching the ID
//   L5  it is a request, not a pairing (no `sendSymPairing` in the dialog)
//
// Runs as:  npx tsx tests/contact-link-reverse-request.smoke.mjs

import { cut, drive, code, settle } from "./harness/source-reader.mjs";

const FILE = "src/app/components/ContactLinkDialog.tsx";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const handler = cut(FILE, (n) => n.name?.getText?.() === "handleAddNow" && !!n.initializer);
ok(!!handler.text, "setup: handleAddNow found in the dialog");
const fnText = handler.node?.initializer?.getText(handler.sf) ?? "";

const ME = { deviceId: "me-device", displayName: "Me" };
const PAYLOAD = {
  deviceId: "owner-device",
  displayName: "Owner",
  publicKeyJwk: { kty: "EC" },
  exp: Date.now() + 60_000,
  n: "nonce-1",
};

/** One run of the handler; returns the ordered events. */
async function run({ block = null, payload = PAYLOAD, nonceUsed = false, keyOk = true, request } = {}) {
  const events = [];
  const scope = {
    payload,
    t: (k) => k,
    setError: (e) => events.push(["error", e]),
    setAdded: (v) => events.push(["added", v]),
    onAdded: (name) => events.push(["onAdded", name]),
    linkBlock: () => block,
    isNonceUsed: () => nonceUsed,
    markNonceUsed: () => events.push(["nonce"]),
    isKeySelfCertifying: async () => keyOk,
    provenAccountAnchor: async () => ({}),
    saveContact: (c) => events.push(["save", c.deviceId]),
    loadIdentity: () => ME,
    sendContactRequest: (identity, target) => {
      events.push(["request", identity, target]);
      return request ? request() : Promise.resolve({ ok: true });
    },
  };
  const fn = drive(fnText, scope, { strict: true, name: FILE }).value;
  let threw = null;
  try { await fn(); } catch (e) { threw = e; }
  await settle();
  return { events, threw };
}
const kinds = (ev) => ev.map((e) => e[0]);

// L1/L2
{
  const { events, threw } = await run();
  const req = events.filter((e) => e[0] === "request");
  ok(!threw, `L1 the handler runs through (${threw?.message ?? "no error"})`);
  ok(req.length === 1, `L1 one contact request goes to the link's owner (${req.length})`);
  ok(req[0]?.[1] === ME && req[0]?.[2] === PAYLOAD.deviceId, "L1 … from the own identity to the link's device");
  const k = kinds(events);
  ok(k.indexOf("save") >= 0 && k.indexOf("save") < k.indexOf("request"), `L2 the contact is saved first (${k.join(",")})`);
  ok(k.indexOf("request") < k.indexOf("added"), "L2 … and the request goes before „added\" shows");
}

// L3
{
  const pending = await run({ request: () => new Promise(() => {}) });
  ok(kinds(pending.events).includes("added") && kinds(pending.events).includes("onAdded"),
    "L3 a request still under way does not hold the „added\" view");
  const failing = await run({ request: () => Promise.reject(new Error("offline")) });
  ok(!failing.threw && kinds(failing.events).includes("added") && !kinds(failing.events).includes("error"),
    "L3 a failing request neither throws nor shows an error");
}

// L4
for (const [label, opts] of [
  ["child lock", { block: "child" }],
  ["wall (unverified)", { block: "wall" }],
  ["in-person only", { block: "inPerson" }],
  ["expired link", { payload: { ...PAYLOAD, exp: Date.now() - 1 } }],
  ["used nonce", { nonceUsed: true }],
  ["key not matching the ID", { keyOk: false }],
]) {
  const { events } = await run(opts);
  const k = kinds(events);
  ok(!k.includes("request") && !k.includes("save") && k.includes("error"),
    `L4 ${label}: no request, no contact, an error shown (${k.join(",")})`);
}

// L5
const src = code(FILE);
ok(!/\bsendSymPairing\b/.test(src), "L5 the dialog sends a request, never a pairing");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
