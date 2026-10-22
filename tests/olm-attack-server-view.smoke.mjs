// 3534f attack test — THE SERVER'S VIEW (Native-Umbau.md §6). The relay and
// the inbox see every envelope, and every public bundle travels past them.
// What do they learn?
//
//   1. The inbox envelope (`sealOneToOne`, house sync / sender-key share) and
//      the relay envelope (`olmEncryptText`) carry no byte of the plaintext:
//      not as text, not as base64, not inside the decoded body.
//   2. The same plaintext twice gives two different ciphertexts (no
//      deterministic sealing a watcher could match).
//   3. Holding every public key (both bundles) and the envelopes, a fresh
//      account — all the server could make — opens nothing.
//   4. What stays readable is only the routing the server needs: the sender
//      id and the message type.
//
// Runs as:  npx tsx tests/olm-attack-server-view.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-server-view.smoke.mjs.patch (the inbox envelope carries the plaintext)

const kit = await import("./olm-attack-kit.mjs");
const { ok, finish, S, olm, BOB, ALICE, bob, alice, openLine } = kit;
const { sealOneToOne } = await import("../src/app/lib/olm/one-to-one.ts");

await openLine();
const SECRET = "GEHEIM-Kontostand-4711-Treffpunkt-Bahnhof";
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
const leaks = (wire) => {
  const text = JSON.stringify(wire);
  if (text.includes(SECRET) || text.includes(b64(SECRET).slice(0, 24))) return true;
  for (const m of [wire.olm_message, wire.signal_message, wire].filter(Boolean)) {
    if (typeof m.body === "string" && Buffer.from(m.body, "base64").toString("latin1").includes(SECRET)) return true;
  }
  return false;
};

const inbox1 = await sealOneToOne("alice", BOB, SECRET, "space-sync");
const inbox2 = await sealOneToOne("alice", BOB, SECRET, "space-sync");
ok(!!inbox1?.olm_message, "setup: the inbox envelope is Olm");
ok(!leaks(inbox1) && !leaks(inbox2), "1: the inbox envelope carries no byte of the plaintext");
const relay = await S.olmEncryptText(BOB, SECRET, "alice");
ok(relay.t === "olm" && !leaks(relay), "1: the relay envelope carries none either");
ok(inbox1.olm_message.body !== inbox2.olm_message.body, "2: the same plaintext twice → two different ciphertexts");

const server = new olm.OlmAccount();
let opened = 0;
for (const m of [inbox1.olm_message, inbox2.olm_message, relay]) {
  const body = Uint8Array.from(Buffer.from(m.body, "base64"));
  for (const theirKey of [alice.bundle.olm.identityKey, bob.bundle.olm.identityKey]) {
    try { server.createInboundSession(theirKey, body); opened++; } catch { /* expected */ }
  }
}
ok(opened === 0, "3: a fresh account holding every public key opens nothing");
ok(Object.keys(inbox1).join(",") === "olm_message" && Object.keys(inbox1.olm_message).sort().join(",") === "body,type",
  "4: readable is only the type (and, around it, the sender id the caller adds)");
void ALICE;

finish();
