// Nachliefern nach Kind-Geräte-Ersatz (876p, Card 2.5.20).
//
// Hat der Verwalter das verlorene Handy seines Kindes ersetzt, ist die
// Hold-und-Pull-Outbox LEER — das alte (tote) Gerät hatte alles quittiert. Der
// gehaltene Verwalter-Zustand muss darum neu eingereiht werden. Der Haken:
// verschlüsseln geht erst, wenn der Verwalter den Schlüssel des NEUEN Geräts
// kennt (beide mussten mal gleichzeitig online sein). Ein einmaliger Versuch
// direkt nach dem Koppeln ginge ins Leere — deshalb Merker + Wiederholung.
//
// Sichert ab:
//   • Ohne bekannten Kind-Schlüssel bleibt der Merker stehen (nichts geht raus).
//   • Mit Schlüssel gehen alle gehaltenen Einstellungen raus — in der Form, die
//     die Kind-Seite (`applyGuardianSetting`) erwartet: Klartext bei Sprache,
//     JSON bei Benachrichtigungen, "true"/"false" bei den Schaltern.
//   • Nichts geht im Klartext raus (payload_encrypted ist Ciphertext).
//   • Zustellung an ALLE Geräte des Kindes (Gruppe), nicht nur an eines.
//   • Ein nicht mehr verknüpftes Kind fällt aus dem Merker.
//   • Merker ist idempotent (kein Duplikat).
//
// Läuft als:  npx tsx tests/child-settings-resend.smoke.mjs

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
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

// Inbox-Relay (Outbox-Zustellung) läuft über WebSocket — hier stillgelegt.
class FakeWebSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send() {}
  close() { this.readyState = 3; }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

// Server-POSTs abfangen statt senden.
const posted = [];
// 4306c: like the server, a stamp older than five minutes is refused.
globalThis.fetch = async (url, opts) => {
  const body = JSON.parse(opts?.body ?? "{}");
  posted.push({ url: String(url), body });
  if (String(url).includes("/child-settings/update") && Math.abs(Date.now() - Date.parse(body.timestamp)) > 5 * 60_000) {
    return { ok: false, status: 400, json: async () => ({ error: "timestamp_expired" }) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { markChildForSettingsResend, hasChildSettingsResend, flushChildSettingsResend } =
  await import("../src/app/lib/child-settings-resend.ts");
// The reward setting is read by card 5 (task-rewards.ts on the core since
// 4456g), which lives in the cards module — wait for it, as the app does.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: "x", publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}

const guardian = await makeIdentity();
const childOld = await makeIdentity();   // altes (verlorenes) Gerät = Gruppen-ID
const childNew = await makeIdentity();   // Ersatzgerät
localStorage.setItem("aregoland_identity", JSON.stringify(guardian));

// Verwalter-Cache: beide Geräte gehören zur selben Kind-Gruppe.
localStorage.setItem("aregoland_linked_children", JSON.stringify([
  { childId: childOld.deviceId, displayName: "Kind", groupId: childOld.deviceId },
  { childId: childNew.deviceId, displayName: "Kind", groupId: childOld.deviceId },
]));
// Gehaltener Verwalter-Zustand (was beim Ersatz nachgeliefert werden muss).
localStorage.setItem("aregoland_child_guardian_settings", JSON.stringify({
  [childOld.deviceId]: {
    language: "de",
    notifications: { push: true, messages: true, calls: false, sounds: true },
    room_likes: false,
    // 2950f: every guardian level is resent (GUARDIAN_FSK_LEVELS — since 2990 only 0 and 6).
    fsk: { level: 6, ts: "2026-10-01T10:00:00.000Z" },
    // 2944q: die Wochen-Belohnung (eigenes Schema).
    rewards: { enabled: true, preset: "custom", scheme: { weeklyBonus: 40, weeklyGoalDays: 5 } },
  },
}));
localStorage.setItem("aregoland_child_visible_spaces", JSON.stringify({
  [childOld.deviceId]: ["space-1", "space-2"],
}));

// ── 1) Merker ───────────────────────────────────────────────────────────────
ok(!hasChildSettingsResend(), "vorher nichts vorgemerkt");
markChildForSettingsResend(childOld.deviceId);
markChildForSettingsResend(childOld.deviceId);
ok(hasChildSettingsResend(), "nach dem Ersatz ist das Kind vorgemerkt");
ok(JSON.parse(localStorage.getItem("aregoland_child_resend_pending")).length === 1, "Merker ist idempotent (kein Duplikat)");

// ── 2) Ohne Kind-Schlüssel: nichts geht raus, Merker bleibt ─────────────────
await flushChildSettingsResend();
ok(posted.length === 0, "ohne bekannten Kind-Schlüssel geht NICHTS raus (kein Klartext-Notweg)");
ok(hasChildSettingsResend(), "Merker bleibt stehen — der Backoff-Treiber versucht es erneut");

// ── 3) Mit Schlüssel: alles geht raus, Merker fällt ─────────────────────────
// Der Verwalter hat die Schlüssel beider Kind-Geräte gelernt (Kontakt-Eintrag).
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: childOld.deviceId, name: "Kind", publicKeyJwk: childOld.publicKeyJwk },
  { deviceId: childNew.deviceId, name: "Kind", publicKeyJwk: childNew.publicKeyJwk },
]));
await flushChildSettingsResend();
ok(!hasChildSettingsResend(), "nach erfolgreicher Zustellung ist der Merker weg");

const settingPosts = posted.filter((p) => p.url.includes("/child-settings/update"));
const kategorien = new Set(settingPosts.map((p) => p.body.kategorie));
ok(kategorien.has("language"), "Sprache nachgeliefert");
ok(kategorien.has("notifications"), "Benachrichtigungen nachgeliefert");
ok(kategorien.has("fsk") && settingPosts.some((p) => p.body.kategorie === "fsk" && p.body.fsk_level === 6),
  "2950f FSK 6 nachgeliefert (jede Verwalter-Stufe)");
ok(kategorien.has("room_likes"), "Schalter „Gefällt mir\" nachgeliefert");
ok(kategorien.has("visible_spaces"), "sichtbare Kalender-Layer nachgeliefert");
ok(!kategorien.has("start_screen"), "was der Verwalter nie gesetzt hat, wird auch nicht erfunden");
// 2944q: die Belohnung reist mit — verschlossen, in der Form, die das Kind liest,
// und klein genug für die Server-Grenze (GUARDIAN_REWARDS_PAYLOAD_MAX = 2048).
{
  const { decryptGuardianSettingPayload } = await import("../src/app/lib/guardian-settings-crypto.ts");
  const { parseGuardianRewardSetting } = await import("../src/app/lib/task-rewards.ts");
  const rp = settingPosts.find((p) => p.body.kategorie === "rewards" && p.body.child_id === childOld.deviceId);
  ok(!!rp, "2944q Belohnung nachgeliefert");
  ok(!!rp && rp.body.payload_encrypted.length < 2048, `2944q Umschlag unter der Server-Grenze (${rp?.body.payload_encrypted.length} Zeichen)`);
  const klar = rp ? await decryptGuardianSettingPayload(childOld.privateKeyJwk, childOld.deviceId, rp.body.payload_encrypted) : "";
  const gelesen = parseGuardianRewardSetting(klar);
  ok(!!gelesen && gelesen.preset === "custom" && gelesen.scheme.weeklyBonus === 40 && gelesen.scheme.weeklyGoalDays === 5,
    "2944q das Kind liest genau den gehaltenen Wert");
  ok(!klar.includes("ledger"), "2944q ohne festgeschriebene Wochen");
}

// An BEIDE Geräte der Gruppe (nicht nur ans Repräsentanten-Gerät).
const langTargets = new Set(settingPosts.filter((p) => p.body.kategorie === "language").map((p) => p.body.child_id));
ok(langTargets.has(childOld.deviceId) && langTargets.has(childNew.deviceId), "Zustellung an ALLE Geräte des Kindes");

// Kein Klartext auf der Leitung.
const langPost = settingPosts.find((p) => p.body.kategorie === "language");
ok(!!langPost?.body.payload_encrypted && langPost.body.payload_encrypted !== "de", "Nutzlast ist Ciphertext, kein Klartext");
ok(langPost.body.guardian_id === guardian.deviceId && !!langPost.body.signature, "signiert als Verwalter");

// ── 4) Teil-Schlüssel: ein Gerät ohne Schlüssel wird ÜBERSPRUNGEN ──────────
// Der eigentliche fail-closed-Riegel sitzt im Sende-Weg selbst: kennt der
// Verwalter den Schlüssel EINES Geräts nicht, bekommt genau dieses Gerät nichts —
// es gibt keinen Klartext-Notweg „damit wenigstens etwas ankommt".
posted.length = 0;
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: childNew.deviceId, name: "Kind", publicKeyJwk: childNew.publicKeyJwk },
]));
localStorage.removeItem("aregoland_learned_identity_keys");
markChildForSettingsResend(childOld.deviceId);
await flushChildSettingsResend();
const teilPosts = posted.filter((p) => p.url.includes("/child-settings/update"));
const teilTargets = new Set(teilPosts.map((p) => p.body.child_id));
ok(teilTargets.has(childNew.deviceId), "Gerät MIT Schlüssel bekommt die Einstellung");
ok(!teilTargets.has(childOld.deviceId), "Gerät OHNE Schlüssel wird übersprungen (kein Klartext-Notweg)");
ok(
  teilPosts.every((p) => !p.body.payload_encrypted || p.body.payload_encrypted !== "de"),
  "auch im Teil-Fall geht nichts im Klartext raus",
);

// ── 5) Kind nicht mehr verknüpft → Merker fällt weg ────────────────────────
// 1601: Die Liste wird VORHER geleert. Aus Fall 4 bleibt seit 1601 zu Recht ein
// eigener Merker für das stumme Gerät stehen (`dev:…` — es soll ja nachgeliefert
// bekommen, sobald sein Schlüssel da ist). Dieser Fall fragt aber etwas anderes:
// fällt der Merker eines nicht mehr verknüpften Kindes weg? Gemessen wurde das
// über den GLOBALEN Stand `hasChildSettingsResend()`, und der trägt jetzt eben
// noch den fremden Eintrag. Das Leeren misst die Frage, die hier gemeint ist,
// genauer als vorher — es macht sie nicht kleiner.
posted.length = 0;
localStorage.removeItem("aregoland_child_resend_pending");
markChildForSettingsResend("nicht-mehr-verknuepft");
await flushChildSettingsResend();
ok(!hasChildSettingsResend(), "ein nicht mehr verknüpftes Kind fällt aus dem Merker");
ok(posted.length === 0, "und löst keinen Versand aus");

// ── 6) 4306c: a value set long ago is re-delivered past the server ─────────
// The re-delivery signs with the moment the guardian SET it (2950e). The
// server refuses that stamp (five minutes), and the package went out only
// after its yes — so it never went out, and the mark came back every tick
// (#169: eight refusals after each wake). Now the old stamp skips the request
// and the package is held in the outbox all the same.
{
  const { loadGuardianDeliveries, clearGuardianDeliveriesForChild } = await import("../src/app/lib/guardian-delivery-outbox.ts");
  clearGuardianDeliveriesForChild(childOld.deviceId);
  clearGuardianDeliveriesForChild(childNew.deviceId);
  posted.length = 0;
  localStorage.removeItem("aregoland_child_resend_pending");
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: childOld.deviceId, name: "Kind", publicKeyJwk: childOld.publicKeyJwk },
    { deviceId: childNew.deviceId, name: "Kind", publicKeyJwk: childNew.publicKeyJwk },
  ]));
  const setAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
  localStorage.setItem("aregoland_child_guardian_settings", JSON.stringify({
    [childOld.deviceId]: { language: "fr", room_likes: true, _at: { language: setAt } },
  }));
  markChildForSettingsResend(childOld.deviceId);
  await flushChildSettingsResend();
  const langPosts = posted.filter((p) => p.url.includes("/child-settings/update") && p.body.kategorie === "language");
  ok(langPosts.length === 0, "4306c a stamp past the server window is not sent to the server (no timestamp_expired)");
  ok(posted.some((p) => p.url.includes("/child-settings/update") && p.body.kategorie === "room_likes"),
    "4306c a value without a set time still goes through the server");
  const held = loadGuardianDeliveries().filter((d) => d.key === "setting:language");
  ok(held.length === 2, `4306c the old value is held for both devices (${held.length})`);
  ok(held.every((d) => d.message?.timestamp === setAt), "4306c it keeps the moment it was set (2950e)");
  ok(!hasChildSettingsResend(), "4306c the mark clears — no burst on the next wake");
}

// 4351c: the marks travel to the guardian's own devices. A sister takes a
// mark in, runs the re-delivery itself and its removal ends the mark; the
// same mark again changes nothing; a sister's end removes exactly that mark.
{
  const resend = await import("../src/app/lib/child-settings-resend.ts");
  localStorage.removeItem("aregoland_child_resend_pending");
  ok(resend.adoptSiblingResendMark({ entry: "dev:abc", at: new Date().toISOString() }) === true, "4351c a sister's mark is taken in");
  ok(hasChildSettingsResend(), "4351c and the re-delivery has work now");
  ok(resend.adoptSiblingResendMark({ entry: "dev:abc", at: new Date().toISOString() }) === false, "4351c the same mark again changes nothing");
  ok(resend.adoptSiblingResendMark({ entry: "" }) === false, "4351c an empty mark is refused");
  markChildForSettingsResend("group-x");
  ok(resend.forgetSiblingResendMark("dev:abc") === true && hasChildSettingsResend(), "4351c a sister's end removes that mark only");
  ok(resend.forgetSiblingResendMark("dev:abc") === false, "4351c the end of a mark not here changes nothing");
  ok(resend.forgetSiblingResendMark("group-x") === true && !hasChildSettingsResend(), "4351c and the other one by its own end");
}

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
