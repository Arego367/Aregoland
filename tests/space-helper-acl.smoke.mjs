// 2957b / 3006a — the founder-published helper list and the sync wiring of
// the same commit.
//
// The server admits `helper_sub` only from founder devices and from the
// devices on the list `__helper__` the founder-main device publishes with the
// channel ACLs. `computeHelperAcl` builds that list; if it named the wrong
// people, an admin could not help (or a plain member could). The same commit
// made the answer to `space_sync_request` carry the hand-over chain and the
// signed folder restrictions, and the receive path hand the chain on.
//
// HOLDS:
//   H1  the list id is "__helper__", the same constant as the server's
//   H2  computeHelperAcl = every device of every founder/admin member (a
//       second device of an admin included, admin via `roles` too); members,
//       guests and a custom role are not on it; no doubles
//   H3  it is in the founder's lists (`founderAclsOf`), which SpacesScreen publishes (one signed push)
//   H4  the sync-request answer carries founderTransfer, the chain and the
//       folder restrictions — the latter two only when there are any (since
//       3901u the answer IS the house sync, `buildSyncPayload` through
//       `answerSpaceSyncRequest`; read there)
//   H5  a stranger (listed house, not a member) gets none of the three;
//       a member gets all (`syncPayloadForRecipient`, the same filter the
//       answer passes through)
//   H6  the receive path hands the sender's chain and the local chain to
//       `resolveIncomingFounderId`
//
// Run:  npx tsx tests/space-helper-acl.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });

import { readFileSync } from "node:fs";
import { parse, findAll, ts, drive } from "./harness/source-reader.mjs";

const { computeHelperAcl, HELPER_ACL_CHANNEL } = await import("../src/app/lib/space-helper.ts");
const { syncPayloadForRecipient } = await import("../src/app/lib/spaces-domain.ts");

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};
const sorted = (a) => JSON.stringify([...a].sort());

// H1
const server = readFileSync(new URL("../signaling-server/server.js", import.meta.url), "utf8");
const serverConst = /const HELPER_ACL_CHANNEL = '([^']*)'/.exec(server)?.[1];
ok(HELPER_ACL_CHANNEL === "__helper__" && serverConst === HELPER_ACL_CHANNEL, "H1 list id __helper__ = the server constant");

// H2
const members = [
  { deviceId: "F1", role: "founder", memberDevices: { devices: [{ deviceId: "F2" }] } },
  { deviceId: "A1", role: "admin", memberDevices: { devices: [{ deviceId: "A2" }] } },
  { deviceId: "B1", role: "member", roles: ["member", "admin"] },
  { deviceId: "M1", role: "member" },
  { deviceId: "G1", role: "guest" },
  { deviceId: "H1", role: "Helfer", roles: ["Helfer"] },
];
const acl = computeHelperAcl(members);
ok(acl.channel_id === "__helper__", "H2a the list goes out under __helper__");
ok(sorted(acl.reader_ids) === sorted(["F1", "F2", "A1", "A2", "B1"]),
  "H2b founder + admins with all their devices (admin via roles too), nobody else");
ok(new Set(acl.reader_ids).size === acl.reader_ids.length, "H2c no device twice");
ok(computeHelperAcl([]).reader_ids.length === 0, "H2d no members → empty list");
ok(computeHelperAcl([{ deviceId: "M1", role: "member" }, { deviceId: "G1", role: "guest" }]).reader_ids.length === 0,
  "H2e only members and guests → nobody may help");

// H3 — the lists come from one place (`space-acl.ts`, 3301 U1b): the screen's
// effect and a continuation without the screen publish the same.
{
  const { founderAclsOf } = await import("../src/app/lib/space-acl.ts");
  const space = { id: "S", founderId: "F1", members, channels: [], customRoles: [] };
  const helperEl = founderAclsOf(space).find((e) => e.channel_id === HELPER_ACL_CHANNEL);
  ok(!!helperEl && JSON.stringify(helperEl) === JSON.stringify(computeHelperAcl(members)),
    "H3a computeHelperAcl(space.members) is an element of the published ACL list");
  const sf = parse("src/app/components/SpacesScreen.tsx");
  const aclsDecl = findAll(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText(sf) === "acls"
    && n.initializer?.getText(sf) === "founderAclsOf(space)");
  const publishes = findAll(sf, (n) => ts.isCallExpression(n) && n.expression.getText(sf) === "publishSpaceChannelAcl"
    && n.arguments.some((a) => a.getText(sf) === "acls"));
  ok(aclsDecl.length === 1 && publishes.length > 0, "H3b that list is what publishSpaceChannelAcl sends");
}

// H4 — drive the answer's three fields as written. 3901u: the answer to
// `space_sync_request` is `buildSyncPayload` (src/app/lib/space-sync-answer.ts),
// so its object literal is the one read.
const lsf = parse("src/app/hooks/use-inbox-listener.ts");
const dsf = parse("src/app/lib/spaces-domain.ts");
const answerObj = findAll(dsf, (n) => ts.isObjectLiteralExpression(n)
  && n.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(dsf) === "attachmentCloudFolder")
  && n.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(dsf) === "versionMeta"))[0];
const parts = [];
for (const p of answerObj?.properties ?? []) {
  if (ts.isPropertyAssignment(p) && p.name.getText(dsf) === "founderTransfer") parts.push(p.getText(dsf));
  if (ts.isSpreadAssignment(p) && /founderTransferChain|folderSharePolicies/.test(p.getText(dsf))) parts.push(p.getText(dsf));
}
ok(parts.length === 3, "H4a the sync answer names founderTransfer, the chain and the folder restrictions");
const answerFields = (space) => drive(`({ ${parts.join(", ")} })`, { space }).value;
const T = { neuer_gruender_id: "N1" };
const CHAIN = [{ neuer_gruender_id: "X1" }, T];
const POL = [{ folder_id: "fo1", issued_at: 1 }];
const full = answerFields({ founderTransfer: T, founderTransferChain: CHAIN, folderSharePolicies: POL });
ok(full.founderTransfer === T && full.founderTransferChain === CHAIN && full.folderSharePolicies === POL,
  "H4b a house with hand-over chain and restrictions sends all three");
const bare = answerFields({ founderTransferChain: [], folderSharePolicies: [] });
ok(!("founderTransferChain" in bare) && !("folderSharePolicies" in bare), "H4c empty chain/restrictions are left out");

// H5
const house = { members: [{ deviceId: "M1", role: "member" }], visibility: "public" };
const payload = { space_id: "s1", name: "Haus", ...full };
const forStranger = syncPayloadForRecipient(payload, house, "Z9");
ok(!!forStranger && forStranger.name === "Haus"
  && !("founderTransfer" in forStranger) && !("founderTransferChain" in forStranger) && !("folderSharePolicies" in forStranger),
  "H5a a stranger of a listed house gets the shop window, none of the three");
const forMember = syncPayloadForRecipient(payload, house, "M1");
ok(forMember?.founderTransferChain === CHAIN && forMember?.folderSharePolicies === POL, "H5b a member gets them");

// H6
{
  const call = findAll(lsf, (n) => ts.isCallExpression(n) && n.expression.getText(lsf) === "resolveIncomingFounderId")[0];
  const arg = call?.arguments[0];
  const prop = (name) => arg && ts.isObjectLiteralExpression(arg)
    ? arg.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(lsf) === name)
    : undefined;
  const inc = prop("incomingChain");
  const loc = prop("localChain");
  const msg = { founderTransferChain: CHAIN };
  const snap863 = { founderTransferChain: [T] };
  ok(!!inc && drive(inc.initializer.getText(lsf), { msg, snap863 }).value === CHAIN, "H6a incomingChain = the sender's chain");
  ok(!!loc && drive(loc.initializer.getText(lsf), { msg, snap863 }).value === snap863.founderTransferChain, "H6b localChain = this device's chain");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
