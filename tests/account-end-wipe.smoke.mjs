// Konto-Ende und Löschen — die Halte aus 2941f.
//
//   1. `deleteAccountOnServer` legt den Riegel „eine Löschung läuft" VOR die
//      Anfrage und löst ihn nur, wenn sie scheitert. Ohne ihn konnte der
//      `account_deleted`-Push des Servers (der vor der HTTP-Antwort kommt) den
//      Konto-Ende-Merker NACH dem Wipe in den leeren Speicher schreiben.
//   2. „Lokal löschen" (`wipeLocalCacheKeepIdentity`) behält die App-Hülle
//      (Workbox-Precache) und die Sprach-Ablage, nimmt alle anderen Caches und
//      Datenbanken mit — und WARTET auf jedes Löschen der Datenbanken.
//   3. Der volle Wipe (`wipeLocalAccount`) behält die App-Hülle ebenfalls und
//      setzt den Riegel.
//   4. Push-Trigger zeigen nur, was die Vorschau-Stufe erlaubt (Vorgabe:
//      nichts außer „bei einer Aufgabe hat sich etwas getan").
//   5. Linkschutz-Listen: Größen-Deckel und Abbruch.
//
// Lauf:  npx tsx tests/account-end-wipe.smoke.mjs

let failed = 0;
const ok = (label, cond, why = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || !why ? "" : ` — ${why}`));
  if (!cond) failed++;
};

// ── Bühne: Speicher, Datenbanken, Caches ───────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const session = new Map();
globalThis.sessionStorage = { clear: () => session.clear() };

const dbs = new Set();
const deleteFinished = [];
globalThis.indexedDB = {
  databases: async () => [...dbs].map((name) => ({ name })),
  deleteDatabase(name) {
    const req = {};
    // Das Löschen endet ERST nach einer Weile — so sieht man, ob gewartet wird.
    setTimeout(() => { dbs.delete(name); deleteFinished.push(name); req.onsuccess?.(); }, 30);
    return req;
  },
};
const cacheNames = new Set();
globalThis.caches = {
  keys: async () => [...cacheNames],
  delete: async (n) => cacheNames.delete(n),
};

const PRECACHE = "workbox-precache-v2-https://dev.aregoland.de/";
function stage() {
  store.clear();
  dbs.clear();
  deleteFinished.length = 0;
  for (const n of ["aregoland-signal", "aregoland-mls-groups", "aregoland-i18n", "aregoland-chat-media"]) dbs.add(n);
  cacheNames.clear();
  for (const n of [PRECACHE, "tile-images", "aregoland-media"]) cacheNames.add(n);
}

const paar = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const identity = {
  deviceId: "AC-TE-ST-29-41",
  keyType: "jwk",
  privateKeyJwk: await crypto.subtle.exportKey("jwk", paar.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey("jwk", paar.publicKey),
  displayName: "Test",
};

const {
  deleteAccountOnServer,
  isAccountWipeInProgress,
  wipeLocalAccount,
  wipeLocalCacheKeepIdentity,
} = await import("../src/app/auth/account-deletion.ts");

// ── 1. Der Riegel ───────────────────────────────────────────────────────────
stage();
store.set("aregoland_identity", JSON.stringify(identity));
let latchedDuringRequest = null;
globalThis.fetch = async () => {
  latchedDuringRequest = isAccountWipeInProgress();
  return { ok: false, status: 500, json: async () => ({ error: "boom" }) };
};
let r = await deleteAccountOnServer();
ok("1a der Riegel liegt schon, während die Anfrage läuft", latchedDuringRequest === true,
  "ohne ihn schreibt ein überholender account_deleted-Push den Merker in den gleich geleerten Speicher");
ok("1b eine gescheiterte Löschung löst ihn wieder", !r.ok && isAccountWipeInProgress() === false,
  "sonst nähme dieses Gerät ein späteres echtes Konto-Ende nie mehr an");

globalThis.fetch = async () => { throw new Error("offline"); };
r = await deleteAccountOnServer();
ok("1c auch ein Netz-Fehler löst ihn", !r.ok && isAccountWipeInProgress() === false);

globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ deleted_count: 1 }) });
r = await deleteAccountOnServer();
ok("1d nach Erfolg bleibt er liegen (bis der Reload ihn nimmt)", r.ok && isAccountWipeInProgress() === true);

// ── 1e–1h. 2941bj: der Abschied erst, wenn die Löschung sicher ist ─────────
// Kontakte und Häuser hören „Gelöschtes Konto" — das darf nicht rausgehen, wenn
// das Konto danach weiterlebt (abgebrochener Fingerabdruck, kein Netz).
const calls = [];
const farewell = async () => { calls.push("farewell"); };
const fetchLog = (health) => async (url) => {
  calls.push(String(url));
  if (String(url) === "/api/health") {
    if (health === "down") throw new Error("offline");
    return { ok: true, status: 200, json: async () => ({ status: "ok" }) };
  }
  return { ok: true, status: 200, json: async () => ({ deleted_count: 1 }) };
};

stage();
store.set("aregoland_identity", JSON.stringify({ ...identity, privateKeyJwk: { kty: "EC", crv: "P-256", d: "kaputt" } }));
calls.length = 0;
globalThis.fetch = fetchLog("up");
r = await deleteAccountOnServer({ beforeSend: farewell });
ok("1e Signieren scheitert (Abbruch) -> kein Abschied, keine Anfrage",
  !r.ok && String(r.error).startsWith("sign_failed") && calls.length === 0,
  `gelaufen: ${calls.join(", ") || "(nichts)"}`);

stage();
store.set("aregoland_identity", JSON.stringify(identity));
calls.length = 0;
globalThis.fetch = fetchLog("down");
r = await deleteAccountOnServer({ beforeSend: farewell });
ok("1f Server nicht erreichbar -> kein Abschied, keine Löschanfrage",
  !r.ok && !calls.includes("farewell") && !calls.includes("/account/delete"),
  `gelaufen: ${calls.join(", ")}`);

calls.length = 0;
globalThis.fetch = fetchLog("up");
r = await deleteAccountOnServer({ beforeSend: farewell });
ok("1g sonst: Abschied VOR der Löschanfrage (die schließt die Sockets)",
  r.ok && calls.join(" > ") === "/api/health > farewell > /account/delete",
  `Reihenfolge: ${calls.join(" > ")}`);

calls.length = 0;
r = await deleteAccountOnServer();
ok("1h ohne beforeSend kein Umweg über /api/health",
  r.ok && calls.join(" > ") === "/account/delete", `Reihenfolge: ${calls.join(" > ")}`);

// ── 2. Lokal löschen ────────────────────────────────────────────────────────
stage();
store.set("aregoland_identity", JSON.stringify(identity));
store.set("aregoland_language", "de");
store.set("aregoland_chats", "[]");
const CONSENT = JSON.stringify({ version: "2026-10", acceptedAt: "2026-10-01T10:00:00.000Z" });
store.set("aregoland_privacy_consent", CONSENT);
await wipeLocalCacheKeepIdentity();
ok("2a die Identität bleibt", store.get("aregoland_identity") === JSON.stringify(identity));
// 2941br (CEO): the onboarding gate never comes back after this wipe, so a
// dropped consent was never asked again (and the notification request waited).
ok("2a' das Ja zum Datenschutz bleibt", store.get("aregoland_privacy_consent") === CONSENT,
  "ohne es fragt niemand neu — die Einwilligungs-Tür steht nur im Onboarding");
ok("2b Konto-Daten gehen", !store.has("aregoland_chats"));
ok("2c die App-Hülle (Workbox-Precache) bleibt", cacheNames.has(PRECACHE),
  "ohne sie startet die App danach ohne Netz nicht mehr");
ok("2d alle anderen Caches gehen", !cacheNames.has("tile-images") && !cacheNames.has("aregoland-media"));
ok("2e die Sprach-Ablage bleibt", dbs.has("aregoland-i18n"));
ok("2f auf das Löschen der Datenbanken wurde GEWARTET",
  deleteFinished.includes("aregoland-signal") && deleteFinished.includes("aregoland-mls-groups") && deleteFinished.includes("aregoland-chat-media"),
  `beim Rückkehren erst fertig: ${JSON.stringify(deleteFinished)}`);

// ── 3. Voller Wipe ──────────────────────────────────────────────────────────
stage();
store.set("aregoland_identity", JSON.stringify(identity));
await wipeLocalAccount();
ok("3a alles im Speicher ist weg", store.size === 0);
ok("3b die App-Hülle bleibt auch hier", cacheNames.has(PRECACHE) && cacheNames.size === 1);
ok("3c gewartet und alle Datenbanken weg, die Sprach-Ablage eingeschlossen",
  dbs.size === 0 && deleteFinished.includes("aregoland-i18n"));
ok("3d der Wipe setzt den Riegel", isAccountWipeInProgress() === true);

// ── 4. Was eine Push-Trigger-Meldung zeigt ──────────────────────────────────
// 4460c: what a trigger shows is card 5's part `triggers`, in the cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { pushTriggerShownText } = await import("../src/app/lib/push-triggers.ts");
const t = (k) => `<${k}>`;
const opts = { title: "Müll rausbringen", body: "Mia hat erledigt" };
store.clear();
let shown = pushTriggerShownText("task_member_done", opts, t);
ok("4a Vorgabe: weder Titel noch Name", !JSON.stringify(shown).includes("Müll") && !JSON.stringify(shown).includes("Mia"),
  JSON.stringify(shown));
ok("4b … sondern die allgemeine Aufgaben-Meldung",
  shown.title === "<settings.notifContentGenericTaskTitle>" && shown.body === "<settings.notifContentGenericTaskBody>");
shown = pushTriggerShownText("list_item_member_done", opts, t);
ok("4c Listen haben ihre eigene allgemeine Meldung", shown.title === "<settings.notifContentGenericListTitle>");
store.set("aregoland_notif_content", JSON.stringify({ caller_name: false, chat_preview: "full" }));
shown = pushTriggerShownText("task_member_done", opts, t);
ok("4d „full“ ohne FSK 18 bleibt anonym (459h)", shown.title === "<settings.notifContentGenericTaskTitle>");
store.set("aregoland_fsk", JSON.stringify({ level: 18, verified: true }));
shown = pushTriggerShownText("task_member_done", opts, t);
ok("4e „full“ mit FSK 18 zeigt Titel und Name", shown.title === opts.title && shown.body === opts.body);
store.set("aregoland_notif_content", JSON.stringify({ caller_name: false, chat_preview: "sender" }));
shown = pushTriggerShownText("task_member_done", opts, t);
ok("4f „sender“ zeigt wer, aber nicht den Titel", shown.title === "<settings.notifContentGenericTaskTitle>" && shown.body === opts.body);

// ── 5. Linkschutz-Listen ────────────────────────────────────────────────────
const {
  downloadLinkSafetyLists,
  cancelLinkSafetyDownload,
  LINK_SAFETY_MAX_LIST_BYTES,
  LINK_SAFETY_SOURCES,
} = await import("../src/app/lib/link-safety-lists.ts");

const MB = 1024 * 1024;
let pulled = 0;
globalThis.fetch = async () => {
  pulled = 0;
  const line = new TextEncoder().encode("boese.example\n".repeat(Math.floor(MB / 14)));
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: new ReadableStream({
      pull(c) { pulled += line.byteLength; c.enqueue(line); },
    }),
  };
};
let res = await downloadLinkSafetyLists();
ok("5a eine endlose Liste wird beim Deckel abgebrochen",
  res.failed.length === LINK_SAFETY_SOURCES.length && pulled <= LINK_SAFETY_MAX_LIST_BYTES + 2 * MB,
  `gelesen: ${Math.round(pulled / MB)} MB, gescheitert: ${res.failed.join(", ")}`);

globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
  init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
});
const running = downloadLinkSafetyLists();
await new Promise((z) => setTimeout(z, 10));
cancelLinkSafetyDownload();
res = await running;
ok("5b ein abgebrochenes Laden meldet sich als abgebrochen und legt nichts ab",
  res.cancelled === true && res.failed.length === 0 && store.get("aregoland_link_safety_lists") === undefined);

if (failed) {
  console.error(`\n${failed} Halt(e) gefallen`);
  process.exit(1);
}
console.log("\nalle Halte stehen");
