// 2943 (Tile 4 audit, K MED 2 — Aras decision 2943t item 2): the profile
// visibility settings (Menschen settings, privacy-visibility.ts) are REALLY
// enforced per recipient. Before, nothing but the settings page read them and
// `buildMyProfileShare` sent name, nickname, status, avatar and AL-ID to every
// contact, blocked ones included.
//
// Checked (the property, not the wording):
//   1) category-allowed field is sent (default "all", custom with a matching category)
//   2) hidden field is not sent (none / custom without a matching category,
//      a contact without category counts as "friends")
//   3) blocked contact gets nothing, even with "all"
//   4) hidden after shown: the snapshot carries `withheld` + `avatarBase64: null`,
//      the receiver's stored snapshot loses the old values, and the receive
//      handler clears name and picture in contact + chat
//   5) a change of visibility / category / block changes the audience
//      fingerprint (the re-broadcast trigger)
//   6) a NEW contact (QR / share link / short code) gets what "friends" get
//   7) member lists (group, house) carry my name only if EVERY listed member
//      may see "personal"; otherwise my entry has no name (id / initials)
//   8) address / contact / social never leave with the profile share or the
//      pairing name (only own devices get them, over the own-profile pot)
//
// Runs as:  npx tsx tests/profile-visibility-enforced.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const ME = "aa11bb22cc33";
const FAMILY = "dd44ee55ff66";   // contact in category "family"
const PLAIN = "99aa88bb77cc";    // contact without category entry (= friends)
const WORK = "112233445566";     // contact in category "work"

store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras" }));
store.set("aregoland_profile", JSON.stringify({ firstName: "Aras", nickname: "Ari", status: "Hallo", avatarBase64: "AVATAR" }));
store.set("aregoland_al_id", "AL-Arego");
store.set("aregoland_contact_categories", JSON.stringify({ [FAMILY]: ["family"], [WORK]: ["work"] }));

const { buildMyProfileShare, getMyAvatarBase64, profileAudienceSignature, saveSharedContactProfile, getSharedContactProfile } =
  await import("../src/app/lib/shared-contact-profiles.ts");
const { savePrivacyVisibility, loadPrivacyVisibility } = await import("../src/app/lib/privacy-visibility.ts");
const { createSharePayload } = await import("../src/app/auth/share.ts");

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const to = (deviceId) => ({ kind: "contact", deviceId });
const setPersonal = (level, cats) => savePrivacyVisibility({ ...loadPrivacyVisibility(), personal: level, personalCats: cats });
const shown = (p) => p.displayName === "Aras" && p.nickname === "Ari" && p.status === "Hallo" && p.avatarBase64 === "AVATAR" && p.alId === "AL-Arego" && !p.withheld;
const hidden = (p) =>
  p.displayName === undefined && p.firstName === undefined && p.nickname === undefined && p.status === undefined &&
  p.alId === undefined && p.birthday === undefined && p.avatarBase64 === null &&
  Array.isArray(p.withheld) && p.withheld.includes("personal");

console.log("── 1) allowed field is sent ──");
{
  setPersonal("all", []);
  ok("default \"all\": a plain contact gets name, nickname, status, picture, AL-ID", shown(buildMyProfileShare(to(PLAIN))));
  setPersonal("custom", ["family"]);
  ok("custom [family]: the family contact gets everything", shown(buildMyProfileShare(to(FAMILY))));
  ok("custom [family]: the family contact gets the large picture in chunks too", getMyAvatarBase64(to(FAMILY)) === "AVATAR");
}

console.log("── 2) hidden field is not sent ──");
{
  setPersonal("custom", ["family"]);
  ok("custom [family]: the work contact gets nothing personal", hidden(buildMyProfileShare(to(WORK))));
  ok("custom [family]: a contact without category (= friends) gets nothing personal", hidden(buildMyProfileShare(to(PLAIN))));
  ok("custom [family]: no chunked picture for the work contact", getMyAvatarBase64(to(WORK)) === null);
  setPersonal("custom", ["friends"]);
  ok("custom [friends]: a contact without category counts as friends", shown(buildMyProfileShare(to(PLAIN))));
  setPersonal("none", []);
  ok("\"none\": even the family contact gets nothing personal", hidden(buildMyProfileShare(to(FAMILY))));
  savePrivacyVisibility({ ...loadPrivacyVisibility(), personal: "bogus" });
  ok("unreadable level fails closed", hidden(buildMyProfileShare(to(FAMILY))));
}

console.log("── 3) blocked gets nothing ──");
{
  setPersonal("all", []);
  store.set("aregoland_blocked", JSON.stringify([FAMILY]));
  ok("blocked contact gets no personal field even with \"all\"", hidden(buildMyProfileShare(to(FAMILY))));
  ok("blocked contact gets no chunked picture", getMyAvatarBase64(to(FAMILY)) === null);
  ok("the others still get it", shown(buildMyProfileShare(to(PLAIN))));
  store.delete("aregoland_blocked");
}

console.log("── 4) hidden after shown is cleared ──");
{
  // Receiver side store (same module, a different sender id).
  setPersonal("all", []);
  ok("first snapshot stored", saveSharedContactProfile(WORK, buildMyProfileShare(to(WORK)), "2026-10-05T10:00:00.000Z"));
  ok("receiver holds the name", getSharedContactProfile(WORK)?.displayName === "Aras");
  setPersonal("custom", ["family"]);
  ok("newer withheld snapshot stored", saveSharedContactProfile(WORK, buildMyProfileShare(to(WORK)), "2026-10-05T11:00:00.000Z"));
  const after = getSharedContactProfile(WORK);
  ok("old name, nickname, status, AL-ID gone from the receiver's snapshot",
    after && after.displayName === undefined && after.nickname === undefined && after.status === undefined && after.alId === undefined);
  ok("old picture gone (explicit null)", after?.avatarBase64 === null);
  // The receive handler (React hook, not runnable here) must clear contact + chat.
  const src = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const at = src.indexOf("share.profile.withheld.includes('personal')");
  const block = at >= 0 ? src.slice(at, at + 900) : "";
  ok("receive handler reacts to withheld 'personal'", at >= 0);
  ok("…clears the contact's name", block.includes("clearContactDisplayName(senderId)"));
  ok("…clears chat name and picture", /savePersistedChat\(\{ \.\.\.wChat, avatarUrl: '', name: '' \}\)/.test(block));
}

console.log("── 5) changes trigger a re-broadcast ──");
{
  const ids = [FAMILY, PLAIN, WORK];
  setPersonal("all", []);
  const a = profileAudienceSignature(ids);
  setPersonal("custom", ["family"]);
  const b = profileAudienceSignature(ids);
  ok("visibility change moves the fingerprint", a !== b);
  store.set("aregoland_contact_categories", JSON.stringify({ [FAMILY]: ["family"], [WORK]: ["family"] }));
  const c = profileAudienceSignature(ids);
  ok("category change moves the fingerprint", b !== c);
  store.set("aregoland_blocked", JSON.stringify([WORK]));
  const d = profileAudienceSignature(ids);
  ok("block moves the fingerprint", c !== d);
  ok("no change → same fingerprint (no idle re-send)", d === profileAudienceSignature(ids));
  store.delete("aregoland_blocked");
  const hook = readFileSync(new URL("../src/app/hooks/use-profile-broadcast.ts", import.meta.url), "utf8");
  ok("broadcast listens to visibility, category and contact changes",
    hook.includes("PRIVACY_VISIBILITY_CHANGED_EVENT, onAudienceMaybeChanged") &&
    hook.includes("CONTACT_CATEGORIES_EVENT, onAudienceMaybeChanged") &&
    hook.includes("'aregoland-contacts-changed', onAudienceMaybeChanged"));
}

console.log("── 6) new contact (QR / link / short code) = friends ──");
{
  const identity = { deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC" } };
  setPersonal("custom", ["family"]);
  const p1 = createSharePayload(identity, 60000);
  ok("personal not open to friends → QR carries no name and no AL-ID", p1.displayName === "" && p1.al_id === undefined);
  setPersonal("custom", ["friends"]);
  const p2 = createSharePayload(identity, 60000);
  ok("open to friends → QR carries name and AL-ID", p2.displayName === "Aras" && p2.al_id === "AL-Arego");
  setPersonal("all", []);
  const p3 = createSharePayload(identity, 60000);
  ok("\"all\" → QR carries name and AL-ID", p3.displayName === "Aras" && p3.al_id === "AL-Arego");
}

console.log("── 7) member lists carry my name only for an audience that may see it ──");
{
  const { memberListMayCarryMyName } = await import("../src/app/lib/shared-contact-profiles.ts");
  const { saveGroupMembers, loadGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
  setPersonal("custom", ["family"]);
  ok("only family members → name may go", memberListMayCarryMyName([ME, FAMILY]));
  ok("one friend among them → no name in the list", !memberListMayCarryMyName([ME, FAMILY, PLAIN]));
  setPersonal("all", []);
  ok("\"all\" → name may go", memberListMayCarryMyName([ME, FAMILY, PLAIN, WORK]));
  store.set("aregoland_blocked", JSON.stringify([WORK]));
  ok("a blocked member in the list → no name", !memberListMayCarryMyName([ME, FAMILY, WORK]));
  store.set("aregoland_blocked", "[]");

  const G = "grp-visibility-test";
  const list = () => [
    { deviceId: ME, displayName: "Aras", role: "owner" },
    { deviceId: FAMILY, displayName: "Fam", role: "member" },
    { deviceId: PLAIN, displayName: "Plain", role: "member" },
  ];
  setPersonal("custom", ["family"]);
  saveGroupMembers(G, list());
  const mine1 = loadGroupMembers(G).find((m) => m.deviceId === ME);
  ok("own group with a member who may not see it → my entry carries no name", !!mine1 && !mine1.displayName);
  ok("…other members' names are untouched", loadGroupMembers(G).find((m) => m.deviceId === PLAIN)?.displayName === "Plain");
  setPersonal("all", []);
  saveGroupMembers(G, list());
  ok("everyone may see it → my name stays", loadGroupMembers(G).find((m) => m.deviceId === ME)?.displayName === "Aras");

  // Blanked, then allowed again: every later write passes the STORED (blanked)
  // entry back in (add/remove member) — the name must come back from there.
  setPersonal("custom", ["family"]);
  saveGroupMembers(G, list());
  ok("blanked again for a member who may not see it", !loadGroupMembers(G).find((m) => m.deviceId === ME)?.displayName);
  setPersonal("all", []);
  saveGroupMembers(G, loadGroupMembers(G));
  ok("allowed again → the next write of the stored list refills my name",
    loadGroupMembers(G).find((m) => m.deviceId === ME)?.displayName === "Aras");
  setPersonal("custom", ["family"]);
  saveGroupMembers(G, list());
  setPersonal("all", []);
  const { removeGroupMember } = await import("../src/app/lib/menschen-group-members.ts");
  removeGroupMember(G, PLAIN);
  ok("… also through removeGroupMember (the strict member left)",
    loadGroupMembers(G).find((m) => m.deviceId === ME)?.displayName === "Aras");
  const other = "grp-visibility-foreign";
  saveGroupMembers(other, [
    { deviceId: FAMILY, displayName: "Fam", role: "owner" },
    { deviceId: ME, displayName: "", role: "member" },
  ]);
  ok("a group someone else founded is not rewritten (his proof covers the list)",
    loadGroupMembers(other).find((m) => m.deviceId === ME)?.displayName === "");

  const inbox = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
  ok("house join list (inbox listener) gates my name the same way",
    /memberListMayCarryMyName\(members\.map/.test(inbox) && /displayName: mayName \? identity\.displayName : ''/.test(inbox));
}

console.log("── 8) address / contact / social never travel to contacts ──");
{
  store.set("aregoland_profile", JSON.stringify({
    firstName: "Aras", nickname: "Ari", status: "Hallo", avatarBase64: "AVATAR",
    addresses: [{ street: "Weg 1", city: "Ort" }],
    contactEntries: [{ type: "mobile", label: "Privat", value: "+49 170 1" }],
    socialLinks: [{ platform: "instagram", username: "ari" }],
  }));
  savePrivacyVisibility({ ...loadPrivacyVisibility(), personal: "all", address: "all", contact: "all", social: "all" });
  const p = JSON.stringify(buildMyProfileShare(to(FAMILY)));
  ok("profile share carries no address, contact entry or social link even on \"all\"",
    !p.includes("Weg 1") && !p.includes("+49 170 1") && !p.includes("instagram"));
  const pairing = readFileSync(new URL("../src/app/lib/contact-pairing.ts", import.meta.url), "utf8");
  // 4458y: the gate is the core's (`shareSealed` empties my name unless the
  // target may see "personal", core/tests/attack_people_pairing.rs); here: the
  // recommendation hands it the per-recipient answer.
  ok("pairing request name is gated per recipient",
    /q: "shareSealed",\s*personal: profileFieldsVisibleTo\(\{ kind: "contact", deviceId: targetDeviceId \}\)\.has\("personal"\)/.test(pairing));
}

console.log(failed ? `\n${failed} rot.` : "\nAlles grün.");
process.exit(failed ? 1 : 0);
