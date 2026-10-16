// 3301 (U1c) — a profile's card (nickname, picture) reaches the people who
// know the profile, and only them; nothing of the page goes along.
//
//   1. `setIdentityCard` changes the record with its own stamp; an empty or
//      too long nickname is refused.
//   2. Its Haus is told the new name (the entry is stamped, the founder is
//      the one recipient); an unbound (page) Haus and a Haus that wants the
//      full name are not touched.
//   3. The founder takes the name only from the member itself, only newer,
//      never in a full-name Haus; the roster merge keeps the stamped name
//      against a sync that does not know it.
//   4. Its card goes to its contact as the profile — nickname, picture, its
//      AL-ID, nothing of the page; on reconnect over its room too.
//   5. The AL-ID a profile puts into its Haus roster is the profile's, not
//      the page's.
//   6. The receiving side, when it is itself a profile, files the card under
//      its own contact and conversation (source).
//   7. (3301 U2) What a new profile took over from the main profile — name and
//      status — goes in its card, travels to the own devices, and a start with
//      an old put-away stand puts neither the stand's name over the card nor
//      drops the card's stamp or the fields.
//
// Runs as:  npx tsx tests/identity-card.smoke.mjs

import { readFileSync } from "node:fs";
import { cut, drive, settle } from "./harness/source-reader.mjs";

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const K = "AC-KKKK-1111-2222-3333-4444-0001", P = "AC-PPPP-1111-2222-3333-4444-0001";
const X = "AC-BBBB-1111-2222-3333-4444-0001", F = "AC-FFFF-1111-2222-3333-4444-0001";
const pair = (a, b) => [a, b].sort().join(":");
const T0 = "2026-10-01T00:00:00.000Z";
ls.set("aregoland_identity", JSON.stringify({ deviceId: K, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
ls.set("aregoland_al_id", "AL-ANNA-0001");
const keys = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
keys.writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "p" }, privateKeyJwk: { kty: "EC", d: "p" }, eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P], alId: "AL-PIA-0007", nickname: "Pia", avatar: null, createdAt: T0, hidden: false });
registry.bindIdentity("profile-P", "haus", "space-P");
registry.bindIdentity("profile-P", "haus", "space-full");
const member = (id, name) => ({ deviceId: id, displayName: name, role: "member", joinedAt: T0, updatedAt: T0 });
ls.set("aregoland_spaces", JSON.stringify([
  { id: "space-P", name: "Schach", founderId: F, members: [{ ...member(F, "Fritz"), role: "founder" }, member(P, "Pia")] },
  { id: "space-full", name: "Verein", founderId: F, joinIdentityRequirement: "fullName", members: [{ ...member(F, "Fritz"), role: "founder" }, member(P, "Pia Muster")] },
  { id: "space-Q", name: "Schach (beim Gründer)", founderId: F, members: [{ ...member(F, "Fritz"), role: "founder" }, member(P, "Pia")] },
  { id: "space-Qfull", name: "Verein (beim Gründer)", founderId: F, joinIdentityRequirement: "fullName", members: [{ ...member(F, "Fritz"), role: "founder" }, member(P, "Pia Muster")] },
  { id: "space-K", name: "Familie", founderId: F, members: [{ ...member(F, "Fritz"), role: "founder" }, member(K, "Anna")] },
]));
const roster = (id) => JSON.parse(ls.get("aregoland_spaces")).find((s) => s.id === id).members;

// ── 1. ───────────────────────────────────────────────────────────────────────
const card = await import("../src/app/lib/identities/identity-card.ts");
ok(!(await card.setIdentityCard("profile-P", { nickname: "  " })) && !(await card.setIdentityCard("profile-P", { nickname: "x".repeat(61) })), "1: an empty or too long nickname is refused");
const nameMod = await import("../src/app/lib/space-member-name.ts");
ok(await card.setIdentityCard("profile-P", { nickname: "Pia S.", avatar: "data:image/png;base64,AAA" }), "1: the card is taken");
const rec = registry.getIdentity("profile-P");
ok(rec.nickname === "Pia S." && rec.avatar === "data:image/png;base64,AAA" && !!rec.cardAt, "1: the record carries nickname, picture and its stamp");
ok(events.some((e) => e.type === card.IDENTITY_CARD_CHANGED_EVENT && e.detail?.identityId === "profile-P"), "1: the change is announced to the P2P side");

// ── 2. ───────────────────────────────────────────────────────────────────────
// setIdentityCard already published; read the stamped roster before a failed send rolls it back.
const r2 = roster("space-P").find((m) => m.deviceId === P);
ok(r2?.displayName === "Pia S." && !!r2.displayNameAt, "2: its Haus entry carries the new name with its stamp");
ok(roster("space-full").find((m) => m.deviceId === P)?.displayName === "Pia Muster", "2: a Haus that wants the full name keeps it");
ok(roster("space-K").find((m) => m.deviceId === K)?.displayName === "Anna", "2: the page's Haus is not touched");
await settle();
// The send to the founder failed in this rig (no line): the entry goes back and the next opening tries again.
ok(roster("space-P").find((m) => m.deviceId === P)?.displayName === "Pia", "2: a send that failed rolls the entry back (the next opening tries again)");
const again = nameMod.publishSpaceMemberName("space-P");
ok(again.stamped && again.announcedTo === F, "2: opening the Haus announces it again, to the founder only");
await settle();

// ── 3. Founder side ─────────────────────────────────────────────────────────
// The founder's copies (space-Q*) are bound to no profile of this rig.
ls.set("aregoland_identity", JSON.stringify({ deviceId: F, displayName: "Fritz", publicKeyJwk: { kty: "EC" } }));
const at = new Date().toISOString();
const msg = { kind: "space-member-name", space_id: "space-Q", device_id: P, display_name: "Pia S.", name_at: at };
ok(!nameMod.applyIncomingMemberName(msg, X), "3: from someone else it is refused");
ok(nameMod.applyIncomingMemberName(msg, P) && roster("space-Q").find((m) => m.deviceId === P)?.displayName === "Pia S.", "3: from the member itself it is taken");
ok(!nameMod.applyIncomingMemberName({ ...msg, display_name: "Alt", name_at: T0 }, P), "3: an older stamp is refused");
ok(!nameMod.applyIncomingMemberName({ ...msg, space_id: "space-Qfull" }, P), "3: a full-name Haus takes none");
const { mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");
const local = { members: roster("space-Q") };
const merged = mergeSpaceRoster(local, { members: [{ ...member(P, "Pia"), updatedAt: new Date(Date.now() + 1000).toISOString() }, { ...member(F, "Fritz"), role: "founder" }] }, F, F);
ok(merged.members.find((m) => m.deviceId === P)?.displayName === "Pia S.", "3: a sync that does not know the stamp does not set the name back");
ls.set("aregoland_identity", JSON.stringify({ deviceId: K, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));

// ── 4. ───────────────────────────────────────────────────────────────────────
const { sendIdentityCardOver } = await import("../src/app/hooks/use-profile-broadcast.ts");
const sent = [];
const manager = { sendProfileShare: async (room, m) => { sent.push({ room, m }); return true; }, sendAvatarChunks: async () => true };
await sendIdentityCardOver(manager, pair(P, X), "profile-P");
const s0 = sent[0];
ok(s0?.m.senderDeviceId === P && s0.m.profile.displayName === "Pia S." && s0.m.profile.avatarBase64 === "data:image/png;base64,AAA" && s0.m.profile.alId === "AL-PIA-0007",
  "4: its card goes as the profile: nickname, picture, its AL-ID");
ok(!JSON.stringify(s0).includes("Anna") && !JSON.stringify(s0).includes(K) && !JSON.stringify(s0).includes("AL-ANNA"), "4: nothing of the page in it");
const contacts = await import("../src/app/lib/identities/identity-contacts.ts");
contacts.saveIdentityContact({ identityId: "profile-P", deviceId: X, displayName: "Xaver", publicKeyJwk: { kty: "EC" }, addedAt: T0 }, [P]);
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const { getPeerIdFromRoomId } = await import("../src/app/lib/app-helpers.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
sent.length = 0;
const flush = drive(cut("src/app/hooks/use-p2p-handlers.ts", "flushProfileShare").text, {
  ownIdentityForRoom: haus.ownIdentityForRoom, loadIdentity, getPeerIdFromRoomId,
  furtherIdentityOfDevice: keys.furtherIdentityOfDevice, findIdentityContact: contacts.findIdentityContact, sendIdentityCardOver, manager,
  loadContacts: () => [{ deviceId: X }], isMyProfileDeleted: () => false, getMyProfileUpdatedAt: () => "t", buildMyProfileShare: () => ({ displayName: "Anna" }),
  getMyAvatarBase64: () => null, chunkAvatar: () => [], AVATAR_SHARE_MAX: 1e9,
}).value;
await flush(pair(P, X));
ok(sent.length === 1 && sent[0].m.senderDeviceId === P && sent[0].m.profile.displayName === "Pia S.", "4: on reconnect over its room the profile's card goes, never the page's");

// ── 5. ───────────────────────────────────────────────────────────────────────
const al = await import("../src/app/lib/space-member-al-id.ts");
const pub = al.publishSpaceAlId("space-P");
ok(pub.stamped && roster("space-P").find((m) => m.deviceId === P)?.alId === "AL-PIA-0007", "5: the AL-ID in its Haus entry is the profile's, never the page's");
await settle();

// ── 6. ───────────────────────────────────────────────────────────────────────
// 3347h: the branch moved into `identity-card-share.ts` and runs first; its
// behaviour is driven on the real callback in tests/identity-card-share.smoke.mjs.
const h = readFileSync("src/app/hooks/use-p2p-handlers.ts", "utf8");
const cs = readFileSync("src/app/lib/identities/identity-card-share.ts", "utf8");
ok(/const asIdentity = myDeviceId \? furtherIdentityOfDevice\(myDeviceId\) : null;/.test(h) && /applyCardToIdentity\(\{ identityId: asIdentity/.test(h)
  && /c\.identityId === identityId && c\.peerId === senderId/.test(cs),
  "6: a card received on a profile's side lands on that profile's contact and conversation");

// ── 7. ───────────────────────────────────────────────────────────────────────
registry.updateIdentity("profile-P", { fields: registry.cleanIdentityFields({ firstName: " Pia ", lastName: "Muster", status: "x".repeat(900), junk: 1 }) });
const share7 = card.identityCardShare("profile-P");
ok(share7.firstName === "Pia" && share7.lastName === "Muster" && share7.status.length === 500 && !("junk" in share7), "7: the card carries the taken-over name and status, cleaned and bounded");
ok(registry.cleanIdentityFields({ firstName: "  " }) === undefined, "7: nothing left = no fields");
const listSync = await import("../src/app/lib/identities/identity-list-sync.ts");
const item = listSync.toOwnIdentityItem(registry.getIdentity("profile-P"));
ok(item.fields?.firstName === "Pia", "7: the fields travel to the own devices");
const profilesMod = await import("../src/app/lib/profiles.ts");
const cardAt7 = registry.getIdentity("profile-P").cardAt;
ls.set("aregoland_profiles", JSON.stringify([{ id: "profile-P", name: "Alt", deviceId: P, isSeparated: true, isHidden: false, createdAt: T0 }]));
ls.set(`${profilesMod.profileSnapshotPrefix("profile-P")}aregoland_identity`, JSON.stringify({ deviceId: P, displayName: "Alter Name" }));
profilesMod.syncIdentityRegistry();
const after7 = registry.getIdentity("profile-P");
ok(after7.nickname === "Pia S." && after7.cardAt === cardAt7 && after7.fields?.lastName === "Muster", "7: a start with an old stand keeps the card, its stamp and the fields");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
