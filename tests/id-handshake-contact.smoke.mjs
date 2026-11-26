// Smoke 2943 (C MED 11) — the id handshake may only introduce the pair-room
// peer itself as a contact.
//
// `processIdFrame` (p2p-manager.ts) hands a self-certifying identity to the
// contact store (`contactCb` → onContactDiscovered → saveContact). Before the
// fix a frame in a room that is NOT a pair room (group/other — `peerForRoom`
// is null there) went through unchecked: member M could send Z's public
// identity under a new display name and rename/overwrite contact Z.
//
// DRIVEN, not read: the real `processIdFrame` and `peerForRoom` are cut out of
// the manager and run on a stand-in `this`. Only the dynamic import of
// learned-identity-keys is swapped for a stand-in (the key check answers
// "self-certifying" — the case the fix is about).
//
// Run: npx tsx tests/id-handshake-contact.smoke.mjs

import { cut, drive, settle } from "./harness/source-reader.mjs";
import { readIdCaps } from "../src/app/lib/p2p-signal.ts";

const P2P = "src/app/lib/p2p-manager.ts";
let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { console.error(`  XX  ${label}`); failed++; }
};

const ME = "AC-ME0000000000";
const Z = "AC-ZZZ000000000";
const M = "AC-MMM000000000";

const proc = cut(P2P, "processIdFrame");
const pfr = cut(P2P, "peerForRoom");
ok(!!proc.node && !!pfr.node, "stage: processIdFrame and peerForRoom are cut out");

const IMPORT_LEARNED = "import('@/app/lib/learned-identity-keys')";
ok(proc.text.includes(IMPORT_LEARNED), "stage: the learned-identity-keys import is where the stand-in goes");
const procText = proc.text.split(IMPORT_LEARNED).join("__learned()");

// 4931h: what an introduction may change is the core's (`id_frame.rs`, `take`).
const { CoreCard, queryCard } = await import("../src/app/lib/core/app-core.ts");
const learnedCalls = [];
const scope = {
  idFrame: (q, a) => queryCard(CoreCard.App, { idframe: { q, a: JSON.stringify(a) } }),
  loadIdentity: () => ({ deviceId: ME }),
  // 3301 (H4b): the own identity on this side of a room — here always the page.
  ownIdentityForRoom: () => ({ deviceId: ME }),
  diagShortId: (s) => String(s).slice(0, 6),
  NO_NAME: "", // shareable-name.ts
  readIdCaps, // p2p-signal.ts (the core reads what an introduction claims)
  __learned: async () => ({
    isKeySelfCertifying: async () => true,
    storeLearnedIdentityKey: (...a) => learnedCalls.push(a),
  }),
};
const peerForRoom = drive(`${pfr.text}`, scope, { name: P2P }).value;
const processIdFrame = drive(`${procText}`, scope, { name: P2P }).value;

async function run(roomId, info) {
  const seen = [];
  const self = {
    peerForRoom,
    contactCb: (i) => seen.push(i),
    haveCapWaiters: new Map(),
    signalStore: null,
    storeOf: () => null, // 3301 (H4b)
  };
  const c = { roomId };
  await processIdFrame.call(self, c, JSON.stringify(info));
  await settle();
  return seen;
}

const idOf = (deviceId, displayName) => ({ deviceId, displayName, publicKeyJwk: { kty: "EC" } });
const pairRoom = (a, b) => [a, b].sort().join(":");

{
  const seen = await run(pairRoom(ME, Z), idOf(Z, "Zoe"));
  ok(seen.length === 1 && seen[0].deviceId === Z, "pair room: the peer introduces itself → contact upsert (counter-probe)");
}
{
  const seen = await run(pairRoom(ME, M), idOf(Z, "Böse"));
  ok(seen.length === 0, "pair room with M: an id frame naming Z reaches no contact upsert");
}
{
  const seen = await run("g-0123456789abcdef", idOf(Z, "Böse"));
  ok(seen.length === 0, "group room (no pair peer): an id frame naming Z reaches no contact upsert");
}
{
  const seen = await run("g-0123456789abcdef", idOf(M, "M selbst"));
  ok(seen.length === 0, "group room: not even the sender's own id becomes a contact (no proven sender there)");
}
{
  const seen = await run(`${M}:${Z}`, idOf(Z, "Böse"));
  ok(seen.length === 0, "a pair room of two others (not mine) counts as no pair room → no upsert");
}

// 2943 (K MED 2): the peer withholds its name from me (name visibility) — it
// still introduces itself, without a name, so the contact / child-lock route runs.
{
  const seen = await run(pairRoom(ME, Z), { deviceId: Z, nameWithheld: true, publicKeyJwk: { kty: "EC" } });
  ok(seen.length === 1 && seen[0].deviceId === Z, "withheld name: the pair peer still reaches the contact upsert");
  ok(seen.length === 1 && seen[0].displayName === "", "… with no name (empty), not undefined");
}
{
  const seen = await run(pairRoom(ME, Z), { deviceId: Z, displayName: "Alt", nameWithheld: true, publicKeyJwk: { kty: "EC" } });
  ok(seen.length === 1 && seen[0].displayName === "", "withheld flag wins over a stray name in the frame");
}
{
  const seen = await run(pairRoom(ME, M), { deviceId: Z, nameWithheld: true, publicKeyJwk: { kty: "EC" } });
  ok(seen.length === 0, "withheld name does not open the pair-peer check (Z via M's room stays out)");
}
{
  const seen = await run(pairRoom(ME, Z), { deviceId: Z, publicKeyJwk: { kty: "EC" } });
  ok(seen.length === 0, "no name and no withheld flag (malformed/old frame): still no upsert, as before");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nAll id-handshake contact checks green.");
