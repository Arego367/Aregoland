// 2957ac — the invite code carries the founder's key, so the joiner's name
// reaches the founder.
//
// WHAT WAS BROKEN. The join dialog says „Mit dem Beitritt willigst du ein, diese
// Angabe an den Gründer zu übermitteln" — but the name only travels sealed for
// the founder (`buildJoinSealed`), and sealing needs the founder's identity key
// already learned. A fresh account joining by code had never met the founder
// live, sealed nothing, and the founder's request card and member list read
// „Unbekannt" (then the bare AL-ID) for good.
//
// WHAT IS MEASURED HERE, starting in the broken state:
//   1. Without the key the joiner seals nothing (the old end state).
//   2. The invite blob (`inviteSealedContent`) carries the inviter's key; after
//      the code holder opens it and `learnFounderKeyFromInvite` runs, the join
//      blob opens on the founder's side with the joiner's name and AL-ID.
//   3. A key that does not self-certify for the founder id the request goes to
//      is NOT learned (a stranger's key under the founder's id), and nothing is
//      sealed for it.
//   4. An old code without a key learns nothing and does not throw.
//   5. The wiring: house-actions.ts builds the invite blob with the helper and
//      learns the key in `redeemInviteCode` before the join dialog opens.
//
// Runs as:  npx tsx tests/space-invite-founder-key.smoke.mjs

import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const stores = { joiner: new Map(), founder: new Map() };
let active = stores.joiner;
const useDevice = (name) => { active = stores[name]; };
globalThis.localStorage = {
  getItem: (k) => (active.has(k) ? active.get(k) : null),
  setItem: (k, v) => active.set(k, String(v)),
  removeItem: (k) => active.delete(k),
  clear: () => active.clear(),
  key: (i) => Array.from(active.keys())[i] ?? null,
  get length() { return active.size; },
};
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (!globalThis.CustomEvent) globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { saveAlId } = await import("../src/app/auth/identity.ts");
const { buildJoinSealed, inviteSealedContent, learnFounderKeyFromInvite } = await import("../src/app/lib/spaces-api.ts");
const { getLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { encryptStringWithCode, decryptStringWithCode } = await import("../src/app/lib/short-code-crypto.ts");
const { decryptStringFromSender } = await import("../src/app/lib/cross-owner-crypto.ts");

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

const FOUNDER = await makeIdentity();
const STRANGER = await makeIdentity();
const CODE = "AB12CD";

useDevice("joiner");
saveAlId("AL-1234X");

// ── 1) the broken state: no key learned, nothing sealed ──────────────────────
{
  const sealed = await buildJoinSealed({ user_name: "Prüf-B", gruender_id: FOUNDER.deviceId });
  ok(sealed === "", "1 without the founder's key the join request carries no name");
}

// ── 3) a key that is not the founder's is not learned ─────────────────────────
{
  const blob = await encryptStringWithCode(CODE, inviteSealedContent("Verein", "Prüf-A", STRANGER.publicKeyJwk));
  const parsed = JSON.parse(await decryptStringWithCode(CODE, blob));
  const learned = await learnFounderKeyFromInvite(FOUNDER.deviceId, parsed.founderKey);
  ok(learned === false && getLearnedIdentityKey(FOUNDER.deviceId) === null, "3 a stranger's key under the founder's id is dropped");
  ok((await buildJoinSealed({ user_name: "Prüf-B", gruender_id: FOUNDER.deviceId })) === "", "3 and nothing is sealed for it");
}

// ── 4) an old code without a key ─────────────────────────────────────────────
{
  const blob = await encryptStringWithCode(CODE, JSON.stringify({ spaceName: "Verein", founderName: "Prüf-A" }));
  const parsed = JSON.parse(await decryptStringWithCode(CODE, blob));
  ok((await learnFounderKeyFromInvite(FOUNDER.deviceId, parsed.founderKey)) === false, "4 an old code learns nothing");
  ok((await learnFounderKeyFromInvite(FOUNDER.deviceId, "nonsense")) === false
     && (await learnFounderKeyFromInvite(undefined, FOUNDER.publicKeyJwk)) === false, "4 junk and a missing founder id learn nothing");
}

// ── 2) the fixed path: key from the invite, name and AL-ID reach the founder ─
{
  const content = inviteSealedContent("Verein", "Prüf-A", FOUNDER.publicKeyJwk);
  ok(JSON.parse(content).spaceName === "Verein" && JSON.parse(content).founderName === "Prüf-A", "2 the invite blob still carries both names");
  const blob = await encryptStringWithCode(CODE, content);
  ok(!blob.includes("Verein") && !blob.includes(FOUNDER.publicKeyJwk.x), "2 the server sees neither the name nor the key");
  const parsed = JSON.parse(await decryptStringWithCode(CODE, blob));
  ok(await learnFounderKeyFromInvite(FOUNDER.deviceId, parsed.founderKey), "2 the code holder learns the founder's key");
  const sealed = await buildJoinSealed({ user_name: "Prüf-B", gruender_id: FOUNDER.deviceId });
  ok(sealed.length > 0, "2 the join request now carries a sealed blob");
  useDevice("founder");
  const opened = JSON.parse(await decryptStringFromSender(FOUNDER.privateKeyJwk, FOUNDER.deviceId, sealed));
  ok(opened.displayName === "Prüf-B" && opened.al_id === "AL-1234X", "2 the founder reads the joiner's name and AL-ID");
  useDevice("joiner");
}

// ── 5) wiring ────────────────────────────────────────────────────────────────
{
  // 3511b: issuing and redeeming live in house-actions.ts; the screen calls them.
  const src = readFileSync(new URL("../src/app/lib/house-actions.ts", import.meta.url), "utf8")
    .replace(/\/\/.*$/gm, "");
  const screen = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8")
    .replace(/\/\/.*$/gm, "");
  // 3005ai: the founder name in it follows the new-contact rule (group-own-name-gate §14).
  // 3510en: an admin's code seals the founder's key instead (tests/invite-admin-addressee.smoke.mjs).
  // 4009v: the blob is built by the core (`invite_actions.rs`), the own name is the adapter's rule.
  const core = readFileSync(new URL("../core/src/cards/house/server/invite_actions.rs", import.meta.url), "utf8");
  ok(src.includes("ownName: () => ownNameToNewContacts(ownShareableNameAs(identity.deviceId), identity.deviceId)")
     && core.includes('content(name.clone(), js::s(""), key)') && core.includes("content(name.clone(), Jv::from_value(&v), my_key.clone())")
     && screen.includes("await issueHouseInvite(identity, space, role, expiresAt)"),
     "5 the invite blob is built with the inviter's key (an admin's: the founder's)");
  const lookup = src.slice(src.indexOf("export async function lookupHouseInvite"), src.indexOf("export async function sendHouseJoin"));
  const redeem = screen.slice(screen.indexOf("const redeemInviteCode = useCallback"), screen.indexOf("const joinFromCode = useCallback"));
  // The core asks `learnKey` before it builds the invite it answers with.
  const learnAt = core.indexOf('r.web("learnKey"');
  ok(lookup.includes("learnKey: (id: unknown, key: unknown) => learnFounderKeyFromInvite(id, key)")
     && learnAt > 0 && core.indexOf('invite.set("spaceId"', learnAt) > learnAt
     && redeem.indexOf("await lookupHouseInvite(code)") > 0 && redeem.indexOf("await lookupHouseInvite(code)") < redeem.indexOf("openJoinDialog("),
     "5 redeemInviteCode learns the key before the join dialog opens");
}

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nall green");
