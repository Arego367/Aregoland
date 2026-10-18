// Where the state of a guardian's Sendung stands — the guardian's side (1979e,
// Card 0.1.88) and which of the two places the child's sentence takes (1979f,
// Card 0.1.89).
//
// The measured break (1979b section 1, 1979n, main at 4b8e86bf):
//   • The guardian lifts a restriction, the child's app does not take it, and
//     at the place he tapped NOTHING changes — „1 von 1 Kalendern" before and
//     after the acknowledgement. A different card said it was waiting, gave a
//     reason that was false in every measured run, and counted the device that
//     HAD a key instead of the one that had none.
//   • A request he answered („Erlauben") left his inbox at the moment of the
//     tap — so a yes that never arrived was a case nobody ever learned of.
//
// Every section starts in the broken state — held, or marked, or answered and
// not yet acknowledged — never in the converged one: waiting for the good state
// first would write the bug out of the test.
//
// Assurances:
//   1) The mark is per CATEGORY, not per device: the row he tapped carries it,
//      the rows he did not tap do not, and two child devices are ONE mark.
//   2) „No key yet" and „not acknowledged yet" are one state — both mark the
//      same category, and the mark goes only with the acknowledgement.
//   3) The profile is a Sendung too, and it waits on a marker alone (no key ⇒
//      no held package at all, which is exactly how 1979b lost it).
//   4) An answered request is not swept while its yes is still held, and IS
//      swept once the yes is gone. All four kinds — and an empty device list
//      sweeps nothing at all (the first render, before the child list loads).
//   4b) A kept package never outlives the guardianship: the link released
//      clears it, and from 12 on nothing is kept at all — with a counter-check
//      in the same run, so „kept nothing" cannot be the rig failing.
//   4c) „The app itself wrote the strict end" is RECORDED by the caller, never
//      inferred from „kept + has a strict end" — that would also be true when
//      the write was refused, and the child would read a false sentence about a
//      protective setting. It dies with the kept package.
//   5) The child's sentence has exactly ONE place, read off the CATEGORY and
//      never off the reason: a category with a box takes the box, one without
//      takes the banner, and the two lists are complements.
//   6) The list of categories that carry a box matches the mounts in the source
//      — measured against the real .tsx files, in both directions.
//
// Mutants this caught while building (each reverted):
//   • grace dropped from the mark ⇒ 1) goes red (a fresh Sendung is not „late").
//   • `devicesAwaitingResend` dropped from the category answer ⇒ 2) goes red.
//   • `heldDeliveryKeys` swapped for `waitingDeliveryKeys` in the sweeper ⇒ 4)
//     goes red: a just-answered request flies away in the same breath.
//   • the empty-list guard dropped from the sweeper ⇒ 4) goes red: the family
//     tab's first render would clear every answered card.
//
// Run:  npx tsx tests/guardian-delivery-marks.smoke.mjs

import { readFileSync, readdirSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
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
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { settingCategoriesWaiting, profileWaiting, markChildDeviceForResend } =
  await import("../src/app/lib/child-settings-resend.ts");
const {
  sendGuardianDelivery, removeGuardianDelivery, settingDeliveryKey,
  calendarDeliveryKey, spaceJoinDeliveryKey, groupJoinDeliveryKey, groupCreateDeliveryKey,
  childProfileDeliveryKey, GUARDIAN_DELIVERY_WAIT_GRACE_MS,
} = await import("../src/app/lib/guardian-delivery-outbox.ts");
const { writeGuardianSettingsMirror } = await import("../src/app/lib/guardian-mirror.ts");
const inbox = await import("../src/app/lib/parent-inbox.ts");
const { GUARDIAN_LOCK_NOTICE_CATEGORIES, hasGuardianLockNotice } =
  await import("../src/app/lib/guardian-locks.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

/** Past the „unterwegs" span — that is when a Sendung counts as waiting (1707). */
const spaet = () => Date.now() + GUARDIAN_DELIVERY_WAIT_GRACE_MS + 1;

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

const KEYS = [
  "aregoland_child_resend_pending", "aregoland_pending_guardian_deliveries",
  "aregoland_child_guardian_settings", "aregoland_child_visible_spaces",
  "aregoland_child_profiles", "aregoland_linked_children",
  "aregoland_parent_calendar_inbox", "aregoland_parent_spacejoin_inbox",
  "aregoland_parent_groupjoin_inbox", "aregoland_parent_groupcreate_inbox",
];
function world(devices) {
  for (const k of KEYS) localStorage.removeItem(k);
  const group = devices[0].deviceId;
  localStorage.setItem("aregoland_linked_children", JSON.stringify(
    devices.map((d) => ({ childId: d.deviceId, displayName: "Kind", groupId: group, fsk_stufe: 0 })),
  ));
  return group;
}

// ── 1) The mark is per category, and several devices are ONE mark ───────────
{
  const a = await makeIdentity();
  const b = await makeIdentity();
  const group = world([a, b]);
  // He set „Sprache" — the package is held for BOTH of his child's devices.
  for (const d of [a, b]) sendGuardianDelivery(d.deviceId, settingDeliveryKey("language"), { type: "x" });

  const frisch = settingCategoriesWaiting(group, [a.deviceId, b.deviceId], Date.now());
  ok(frisch.size === 0, "a Sendung inside the 15 s span is not „late\" yet (P13)");

  const w = settingCategoriesWaiting(group, [a.deviceId, b.deviceId], spaet());
  ok(w.has("language"), "the row he tapped carries the mark");
  ok(!w.has("world") && !w.has("fsk"), "the rows he did not tap carry none");
  ok(w.size === 1, "two child devices are two recipients of ONE Sendung — one mark, no count");

  removeGuardianDelivery(a.deviceId, settingDeliveryKey("language"));
  ok(settingCategoriesWaiting(group, [a.deviceId, b.deviceId], spaet()).has("language"),
    "one device acknowledged is not arrival — the mark stands while the other still waits");
  removeGuardianDelivery(b.deviceId, settingDeliveryKey("language"));
  ok(settingCategoriesWaiting(group, [a.deviceId, b.deviceId], spaet()).size === 0,
    "the arrival is said by the mark being gone — no lingering „zugestellt\"");
}

// ── 2) „No key yet" and „not acknowledged yet" are ONE state ────────────────
{
  const kind = await makeIdentity();
  const group = world([kind]);
  // Support #126: no key known, so NOTHING is held — only the marker is set,
  // and the value lies in the mirror waiting to be re-delivered.
  writeGuardianSettingsMirror(kind.deviceId, { language: "de", allow_links: false }, "2026-09-22T10:00:00.000Z");
  markChildDeviceForResend(kind.deviceId);

  const w = settingCategoriesWaiting(group, [kind.deviceId], spaet());
  ok(w.has("language") && w.has("allow_links"),
    "no key: every category the mirror holds carries the mark — nothing is held, so the marker IS the state");
  ok(!w.has("world"), "… and only those: a category nobody set carries none");
  ok(!localStorage.getItem("aregoland_pending_guardian_deliveries"),
    "counter-check: in this state the outbox really is empty (1979b section 3)");
}

// ── 3) The profile is a Sendung too, and it waits on a marker alone ─────────
{
  const kind = await makeIdentity();
  const group = world([kind]);
  ok(!profileWaiting(group, [kind.deviceId], spaet()), "nothing set: the profile carries no mark");

  localStorage.setItem("aregoland_child_profiles", JSON.stringify({ [group]: { firstName: "Kim", updatedAt: "2026-09-22T10:00:00.000Z" } }));
  markChildDeviceForResend(kind.deviceId);
  ok(profileWaiting(group, [kind.deviceId], spaet()),
    "no key: the held profile plus the marker is the waiting state (1979b lost exactly this)");

  localStorage.removeItem("aregoland_child_resend_pending");
  sendGuardianDelivery(kind.deviceId, childProfileDeliveryKey(kind.deviceId), { type: "x" });
  ok(profileWaiting(group, [kind.deviceId], spaet()), "key known: the held package is the waiting state");
  removeGuardianDelivery(kind.deviceId, childProfileDeliveryKey(kind.deviceId));
  ok(!profileWaiting(group, [kind.deviceId], spaet()), "acknowledged: the mark goes");
}

// ── 4) An answered request stays until the receipt — all four kinds ─────────
{
  const kind = await makeIdentity();
  world([kind]);
  const ids = [kind.deviceId];

  const faelle = [
    {
      name: "Kalender-Abo",
      add: () => inbox.addPendingChildCalendarRequest({ childId: kind.deviceId, spaceId: "SP1", spaceName: "Haus" }),
      mark: inbox.markPendingChildCalendarRequestAnswered,
      remove: inbox.removePendingChildCalendarRequest,
      load: inbox.loadPendingChildCalendarRequests,
      key: calendarDeliveryKey("SP1"),
    },
    {
      name: "Haus-Beitritt",
      add: () => inbox.addPendingChildSpaceJoinRequest({ childId: kind.deviceId, spaceId: "SP2", spaceName: "Haus", gruenderId: "G", sealed: "s" }),
      mark: inbox.markPendingChildSpaceJoinRequestAnswered,
      remove: inbox.removePendingChildSpaceJoinRequest,
      load: inbox.loadPendingChildSpaceJoinRequests,
      key: spaceJoinDeliveryKey("SP2"),
    },
    {
      name: "Gruppen-Beitritt",
      add: () => inbox.addPendingChildGroupJoinRequest({ childId: kind.deviceId, groupId: "GR1", groupName: "Gruppe", members: [] }),
      mark: inbox.markPendingChildGroupJoinRequestAnswered,
      remove: inbox.removePendingChildGroupJoinRequest,
      load: inbox.loadPendingChildGroupJoinRequests,
      key: groupJoinDeliveryKey("GR1"),
    },
    {
      name: "Gruppe anlegen",
      add: () => inbox.addPendingChildGroupCreateRequest({ childId: kind.deviceId, requestId: "RQ1", groupName: "Gruppe", members: [] }),
      mark: inbox.markPendingChildGroupCreateRequestAnswered,
      remove: inbox.removePendingChildGroupCreateRequest,
      load: inbox.loadPendingChildGroupCreateRequests,
      key: groupCreateDeliveryKey("RQ1"),
    },
  ];

  for (const f of faelle) {
    const eintrag = f.add();
    ok(!!eintrag?.id, `${f.name}: the request stands in the inbox`);
    ok(inbox.dropAnsweredChildRequests(ids) === 0, `${f.name}: unanswered, nothing is swept`);

    // He taps „Erlauben": the yes goes into the queue, the request is marked.
    sendGuardianDelivery(kind.deviceId, f.key, { type: "x" });
    f.mark(eintrag.id);
    ok(f.load()[0]?.answeredAt > 0, `${f.name}: answered — and still standing, not gone at the tap (0.1.68)`);
    ok(inbox.dropAnsweredChildRequests(ids) === 0,
      `${f.name}: while the yes is held, the card stays — read WITHOUT the 15 s span, or it would fly away at once`);
    ok(f.load().length === 1, `${f.name}: … and it is really still there`);

    // The empty-list case: the family tab's first render, before the child list
    // is loaded. Reading nothing must not look like „the yes is gone".
    ok(inbox.dropAnsweredChildRequests([]) === 0,
      `${f.name}: with no devices known nothing is swept — not-read is not not-there (P16)`);
    ok(f.load().length === 1, `${f.name}: … and the card really survived that`);

    // The child acknowledges.
    removeGuardianDelivery(kind.deviceId, f.key);
    ok(inbox.dropAnsweredChildRequests(ids) === 1, `${f.name}: the receipt sweeps it`);
    ok(f.load().length === 0, `${f.name}: the arrival is said by the card being gone`);
  }

  // 4a) A repeat frame while the yes is still held stays answered (2943 D13);
  // once the child took the yes in, an answered card that the sweep has not
  // reached yet (it runs only with the family view open) must not swallow the
  // child's NEW request — the guardian acks it, so it would never come again.
  for (const f of faelle) {
    const eintrag = f.add();
    sendGuardianDelivery(kind.deviceId, f.key, { type: "x" });
    f.mark(eintrag.id);
    const repeat = f.add();
    ok(repeat.id === eintrag.id && repeat.answeredAt > 0 && f.load().length === 1,
      `${f.name}: a repeated frame while the yes is held stays answered`);
    removeGuardianDelivery(kind.deviceId, f.key);
    const neu = f.add();
    ok(!!neu && !neu.answeredAt && neu.id !== eintrag.id, `${f.name}: after the receipt a new request is a new card`);
    ok(f.load().length === 1 && !f.load()[0].answeredAt, `${f.name}: … it replaces the stale answered card, buttons back`);
    ok(inbox.dropAnsweredChildRequests(ids) === 0 && f.load().length === 1, `${f.name}: … and the sweep leaves it standing`);
    f.load().forEach((r) => f.remove(r.id));
  }
}

// ── 4b) A kept package never outlives the guardianship ─────────────────────
{
  const unread = await import("../src/app/lib/guardian-setting-unreadable.ts");
  const frame = { type: "child_settings_update", kategorie: "world" };

  localStorage.removeItem("aregoland_guardian_setting_unreadable");
  localStorage.setItem("aregoland_identity", JSON.stringify({ is_child: true, guardians: ["G1"] }));
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, method: "parent", setAt: "2026-09-01T00:00:00.000Z" }));
  unread.keepUnreadableGuardianSetting("world", "G1", "2026-09-22T10:00:00.000Z", frame);
  ok(unread.unreadableCategories().includes("world"), "under 12 a package is kept — and its sentence stands");

  // The guardianship ends: nobody could still be sending it, and the sentence
  // would promise an adoption that never comes (R6).
  unread.clearUnreadableGuardianSettings();
  ok(unread.unreadableCategories().length === 0, "link released: the kept package goes, and the sentence with it");

  // From 12 no guardian setting has any effect at all — so nothing is kept in
  // the first place; „Sobald du die App aktualisierst" would be a promise we
  // cannot keep (987, P17).
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 12, method: "eudi", setAt: "2026-09-22T00:00:00.000Z" }));
  unread.keepUnreadableGuardianSetting("world", "G1", "2026-09-22T11:00:00.000Z", frame);
  ok(unread.unreadableCategories().length === 0, "from 12 nothing is kept at all");
  // Counter-check in the same run, so „kept nothing" cannot be the rig failing.
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, method: "parent", setAt: "2026-09-01T00:00:00.000Z" }));
  unread.keepUnreadableGuardianSetting("world", "G1", "2026-09-22T11:00:00.000Z", frame);
  ok(unread.unreadableCategories().includes("world"), "counter-check: back under 12 the very same call keeps again");
  localStorage.removeItem("aregoland_guardian_setting_unreadable");
  localStorage.removeItem("aregoland_identity");
  localStorage.removeItem("aregoland_fsk");
}

// ── 4c) „The app chose this" is RECORDED, never inferred (1979ar) ──────────
{
  const unread = await import("../src/app/lib/guardian-setting-unreadable.ts");
  const frame = { type: "child_settings_update", kategorie: "world" };
  const katen = () => (unread.safeStateCategoryKey() ? unread.safeStateCategoryKey().split("\u0000") : []);

  localStorage.removeItem("aregoland_guardian_setting_unreadable");
  localStorage.setItem("aregoland_identity", JSON.stringify({ is_child: true, guardians: ["G1"] }));
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, method: "parent", setAt: "2026-09-01T00:00:00.000Z" }));

  unread.keepUnreadableGuardianSetting("world", "G1", "2026-09-23T10:00:00.000Z", frame);
  ok(unread.unreadableCategories().includes("world"), "kept — the waiting sentence stands");
  ok(!katen().includes("world"),
    "kept ALONE does not say the app wrote the strict end — that would be inferred, and wrong when the write was refused (P16)");

  unread.markSafeStateApplied("world");
  ok(katen().includes("world"), "only the caller's note says it: now the box may say the app chose this");

  // It must not outlive the thing it describes (R6).
  unread.dropUnreadableGuardianSetting("world");
  ok(!katen().includes("world"), "the note dies with the kept package");
  ok(unread.unreadableCategories().length === 0, "… and so does the waiting sentence");

  // Counter-check in the same run, so „says nothing" cannot be the rig failing.
  unread.keepUnreadableGuardianSetting("world", "G1", "2026-09-23T11:00:00.000Z", frame);
  unread.markSafeStateApplied("world");
  ok(katen().includes("world"), "counter-check: the very same calls set it again");
  localStorage.removeItem("aregoland_guardian_setting_unreadable");
  localStorage.removeItem("aregoland_identity");
  localStorage.removeItem("aregoland_fsk");
}

// ── 5) The child's sentence has exactly ONE place ───────────────────────────
{
  // Read off the CATEGORY, never off the reason for the refusal.
  ok(hasGuardianLockNotice("language"), "a category with a box takes the box");
  ok(hasGuardianLockNotice("visible_spaces"), "… GuardianHiddenSpacesNotice is that category's box");
  ok(!hasGuardianLockNotice("space_search"), "a category without a box takes the banner");
  ok(hasGuardianLockNotice("rewards"), "2944q: the reward has its box (Einstellungen → Alltag)");
  ok(!hasGuardianLockNotice("eine_kategorie_die_es_nicht_gibt"),
    "an unknown category has no screen at all — the banner, which is the case that really occurs");
  // Complements: the banner takes EXACTLY what the box does not. Asked of the
  // two real readers, not of one value twice — `a !== !a` is true for anything
  // and would measure nothing.
  const bannerNimmt = (k) => !hasGuardianLockNotice(k);
  for (const k of ["language", "start_screen", "notifications", "quiet_hours", "visible_spaces",
    "fsk", "room_likes", "call_votes", "world", "calls", "allow_links", "space_search", "rewards", "unbekannt"]) {
    const imKasten = GUARDIAN_LOCK_NOTICE_CATEGORIES.includes(k);
    ok(hasGuardianLockNotice(k) === imKasten && bannerNimmt(k) === !imKasten,
      `${k}: ${imKasten ? "box, not banner" : "banner, not box"} — exactly one place`);
  }
}

// ── 6) The list matches the mounts in the source, in both directions ────────
{
  // A list that drifts from the mounts silently moves a sentence to the wrong
  // place — so it is measured against the real files, not trusted.
  const dir = "src/app/components/settings";
  const quellen = readdirSync(dir).filter((f) => f.endsWith(".tsx")).map((f) => `${dir}/${f}`);
  quellen.push("src/app/components/GuardianHiddenSpacesNotice.tsx");
  const gemountet = new Set();
  for (const f of quellen) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/<GuardianLockNotice\s+kategorie="([a-z_]+)"/g)) gemountet.add(m[1]);
    // `visible_spaces` has a box of its own — it names the category in the hook.
    if (f.endsWith("GuardianHiddenSpacesNotice.tsx") && src.includes('useGuardianLock("visible_spaces")')) {
      gemountet.add("visible_spaces");
    }
  }
  warnPoint(gemountet.size > 0, "the mounts were really found in the source (an empty sweep proves nothing)");
  const liste = new Set(GUARDIAN_LOCK_NOTICE_CATEGORIES);
  // Both directions: a mount missing from the list sends its sentence to the
  // banner, a list entry without a mount sends it nowhere at all.
  for (const k of gemountet) warnPoint(liste.has(k), `${k}: mounted, and the list knows it`);
  for (const k of liste) warnPoint(gemountet.has(k), `${k}: in the list, and really mounted`);
}

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
