// Aufgabe 836 — Selbst-Check der Verwalter→Kind-Zustell-Outbox.
//
// Problem: Die Outbox hatte keinen Weg, ein Paket loszuwerden, das ein heutiges
// Kind dauerhaft ablehnt (z.B. weil die Signatur nach einer Format-Änderung wie
// 811 nicht mehr passt). Der Eintrag blieb liegen und wurde endlos zugestellt —
// Weck-Rufe beim Kind, ohne Ende.
//
// Lösung (836b/c): ENTSCHEIDER ist allein der Verwalter. Vor jedem Zustell-Versuch
// prüft er die EIGENE Unterschrift des gehaltenen Pakets gegen das HEUTIGE Format
// (`guardian-grant-signing.ts`). Passt sie nicht mehr → veraltet → raus. Passt sie
// → bleibt liegen, egal was reinkommt. So kann ein bösartiger Server per
// untergeschobener Kind-Ablehnung KEINE echte, noch gültige Zustellung abräumen
// (er kann die Verwalter-Unterschrift nicht fälschen), aber die alten 811-Pakete
// fliegen weg und die endlosen Weck-Rufe hören auf. Kein Zeit-Ablauf.
//
// Treibt das ECHTE Modul (guardian-delivery-outbox.ts) mit echter ECDSA-P-256-
// Krypto über einen localStorage-Shim. `relayToInbox` no-opt ohne `location`
// (Node) — hier zählt nur die KEEP/REMOVE-Entscheidung der Outbox.
//
// Lauf:  npx tsx tests/guardian-delivery-selfprune.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
// Browser-Globals stubben (Modul-Kette zieht push-wakeup/inbox-relay). WebSocket
// ist absichtlich KEIN Konstruktor → `relayToInbox` fängt den Fehler ab und
// no-opt: hier zählt nur die KEEP/REMOVE-Entscheidung, nicht der echte Relay.
globalThis.window = globalThis;
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = false;
const expect = (label, actual, expected) => {
  if (actual !== expected) {
    console.error(`X ${label}\n  erwartet: ${expected}\n  bekommen: ${actual}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const { signData, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { contactApprovalSignedData, guardianSettingSignedData } = await import(
  "../src/app/lib/guardian-grant-signing.ts"
);
const { CHILD_RESEND_PENDING_KEY } = await import("../src/app/lib/child-settings-resend.ts");
const {
  enqueueGuardianDelivery,
  flushGuardianDeliveries,
  loadGuardianDeliveries,
  contactDeliveryKey,
  settingDeliveryKey,
} = await import("../src/app/lib/guardian-delivery-outbox.ts");

// Verwalter-Schlüssel (ECDSA P-256, self-zertifizierend an die Verwalter-ID).
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const parentPubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
const parentPrivJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
const guardianId = await deriveDeviceIdFromJwk(parentPubJwk);
const signingKey = { keyType: "jwk", privateKeyJwk: parentPrivJwk };
const sign = (data) => signData(signingKey, data);

// 1855: Die Einstellungs-Pakete tragen keinen Schlüssel — geprüft wird gegen
// die eigene Identität, und nur, wenn das Paket auf dieses Gerät lautet.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: guardianId, publicKeyJwk: parentPubJwk }));

const childId = "child-device-id";
const T = "2026-06-01T10:00:00.000Z";

const contactMsg = (contactId, encName, signature) => ({
  type: "child_contact_approved",
  parent_id: guardianId,
  child_id: childId,
  contact_device_id: contactId,
  display_name_encrypted: encName,
  parent_public_key_jwk: parentPubJwk,
  signature,
  timestamp: T,
});
const calMsg = (spaceId, encName, signature) => ({
  type: "child_calendar_sub_approved",
  parent_id: guardianId,
  child_id: childId,
  space_id: spaceId,
  space_name_encrypted: encName,
  parent_public_key_jwk: parentPubJwk,
  signature,
  timestamp: T,
});

// 1) HEUTIGES Format (Name mit in der Signatur) → BLEIBT.
const cFresh = "contact-fresh";
const encFresh = "enc:pw1:AAAA";
enqueueGuardianDelivery(childId, contactDeliveryKey(cFresh),
  contactMsg(cFresh, encFresh, await sign(contactApprovalSignedData(childId, cFresh, T, encFresh))));

// 2) ZOMBIE: Alt-Format (Name NICHT in der Signatur), aber Name im Paket. Ein
//    heutiges Kind bildet `...+ts+encName` → Signatur deckt nur `...+ts` → Ablehnung.
//    Muss RAUSFLIEGEN.
const cZombie = "contact-zombie";
const encZombie = "enc:pw1:BBBB";
enqueueGuardianDelivery(childId, contactDeliveryKey(cZombie),
  contactMsg(cZombie, encZombie, await sign(childId + "approve_contact" + cZombie + T)));

// 3) Gültige Alt-Freigabe OHNE Name: Signatur über `...+ts` == heutiges Format mit
//    leerem Ciphertext (`...+ts+''`). Heutiges Kind akzeptiert → kein Zombie → BLEIBT.
const cOkOld = "contact-okold";
enqueueGuardianDelivery(childId, contactDeliveryKey(cOkOld),
  contactMsg(cOkOld, "", await sign(childId + "approve_contact" + cOkOld + T)));

// 4) 3791: Kalender-Freigaben gibt es nicht mehr. Eine gehaltene von davor geht
//    beim nächsten Lauf — auch eine, deren Unterschrift heute noch aufginge.
const sFresh = "space-fresh";
const encSpace = "enc:pw1:CCCC";
enqueueGuardianDelivery(childId, "calendar:" + sFresh,
  calMsg(sFresh, encSpace, await sign(childId + "approve_calendar_sub" + sFresh + T + encSpace)));

// 5) … ebenso eine im Alt-Format (Name nicht in der Signatur) → RAUS.
const sZombie = "space-zombie";
enqueueGuardianDelivery(childId, "calendar:" + sZombie,
  calMsg(sZombie, "enc:pw1:DDDD", await sign(childId + "approve_calendar_sub" + sZombie + T)));

// 6) Unsignierter Typ (Einstellung, PWCv1-Ciphertext ohne eigene Signatur) →
//    NIE selbst-pruning (kein Format-Zombie-Problem). BLEIBT.
enqueueGuardianDelivery(childId, settingDeliveryKey("language"), {
  type: "child_settings_update",
  guardian_id: guardianId,
  child_id: childId,
  kategorie: "language",
  aktion: "update",
  payload_encrypted: "enc:pw1:EEEE",
});

// 7) Härtung: HEUTE gültiges Paket, aber OHNE `child_id`-Wire-Feld → muss BLEIBEN.
//    Die Kind-ID im signierten String zieht der Selbst-Check aus dem Outbox-Eintrag
//    (`item.childId`), nicht aus dem Nachrichtenfeld — sonst würde ein Paket ohne
//    das Feld fälschlich als veraltet weggeräumt.
const cNoField = "contact-nofield";
const encNoField = "enc:pw1:FFFF";
const validNoChildId = contactMsg(cNoField, encNoField, await sign(contactApprovalSignedData(childId, cNoField, T, encNoField)));
delete validNoChildId.child_id;
enqueueGuardianDelivery(childId, contactDeliveryKey(cNoField), validNoChildId);

// 8) 1855 — Einstellung im HEUTIGEN Format (Wert mitsigniert) → BLEIBT.
const umschlagNeu = "UFdDdjEAAAECHTneu";
enqueueGuardianDelivery(childId, settingDeliveryKey("allow_links"), {
  type: "child_settings_update",
  guardian_id: guardianId,
  child_id: childId,
  kategorie: "allow_links",
  aktion: "update",
  payload_encrypted: umschlagNeu,
  signature: await sign(guardianSettingSignedData(childId, "allow_links", T, "", umschlagNeu)),
  timestamp: T,
});

// 8b) … auch die Altersfreigabe, deren Stufe mitsigniert im Paket steht → BLEIBT.
const umschlagFsk = "UFdDdjEAAAECHTfsk";
enqueueGuardianDelivery(childId, settingDeliveryKey("fsk"), {
  type: "child_settings_update",
  guardian_id: guardianId,
  child_id: childId,
  kategorie: "fsk",
  aktion: "update",
  payload_encrypted: umschlagFsk,
  signature: await sign(guardianSettingSignedData(childId, "fsk", T, "6", umschlagFsk)),
  timestamp: T,
  fsk_level: 6,
});

// 9) 1855 — Einstellung im ALTEN Format (`childId + kategorie + ts`, ohne Wert).
//    Ein heutiges Kind lehnt sie ab → RAUS, und das Gerät wird zum Nachliefern
//    vorgemerkt, sonst wäre die Einstellung nirgends mehr unterwegs.
enqueueGuardianDelivery(childId, settingDeliveryKey("world"), {
  type: "child_settings_update",
  guardian_id: guardianId,
  child_id: childId,
  kategorie: "world",
  aktion: "update",
  payload_encrypted: "UFdDdjEAAAECHTalt",
  signature: await sign(childId + "world" + T),
  timestamp: T,
});

// 10) 1855c — Paket, das auf DIESES Gerät lautet, aber einen fremden Schlüssel
//     mitbringt und damit gültig unterschrieben ist. Bis 1855 zählte der
//     mitgebrachte Schlüssel ungeprüft: das Paket galt als echt und wurde weiter
//     zugestellt. Er zertifiziert die Kennung nicht → gilt nicht → geprüft wird
//     gegen den eigenen → ungültig → RAUS.
const fremdKp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const fremdPub = await crypto.subtle.exportKey("jwk", fremdKp.publicKey);
const cFremd = "contact-fremdschluessel";
const fremdPriv = await crypto.subtle.exportKey("jwk", fremdKp.privateKey);
enqueueGuardianDelivery(childId, contactDeliveryKey(cFremd), {
  ...contactMsg(cFremd, "", await signData({ keyType: "jwk", privateKeyJwk: fremdPriv }, contactApprovalSignedData(childId, cFremd, T, ""))),
  parent_public_key_jwk: fremdPub,
});

expect("11 Pakete eingereiht", loadGuardianDeliveries().length, 11);

await flushGuardianDeliveries();

const keys = loadGuardianDeliveries().map((i) => i.key);
const has = (k) => keys.includes(k);

expect("heutige Kontakt-Freigabe bleibt", has(contactDeliveryKey(cFresh)), true);
expect("Kontakt-Zombie (Alt-Format mit Name) fliegt raus", has(contactDeliveryKey(cZombie)), false);
expect("gültige Alt-Freigabe ohne Name bleibt", has(contactDeliveryKey(cOkOld)), true);
expect("3791: gehaltene Kalender-Freigabe fliegt raus", has("calendar:" + sFresh), false);
expect("3791: Kalender-Zombie fliegt raus", has("calendar:" + sZombie), false);
// 3356c: an unsigned setting passes no child of today (`no-signature`) and,
// left lying, was refused on every start for good (reports 17.10.). It is
// stale now: it goes, and the device is marked so the held state goes out
// freshly signed (checked with the 1855 marker below).
expect("3356c: unsignierte Einstellung fliegt raus (wird frisch unterschrieben nachgeliefert)", has(settingDeliveryKey("language")), false);
expect("gültiges Paket ohne child_id-Wire-Feld bleibt (item.childId-Härtung)", has(contactDeliveryKey(cNoField)), true);
expect("1855: Einstellung im heutigen Format bleibt", has(settingDeliveryKey("allow_links")), true);
expect("1855: Altersfreigabe mit mitsignierter Stufe bleibt", has(settingDeliveryKey("fsk")), true);
expect("1855: Einstellung im alten Format (ohne Wert) fliegt raus", has(settingDeliveryKey("world")), false);
const vorgemerkt = JSON.parse(localStorage.getItem(CHILD_RESEND_PENDING_KEY) ?? "[]");
expect("1855: … und das Gerät steht zum Nachliefern vor", vorgemerkt.includes("dev:" + childId), true);
expect("1855c: fremder Schlüssel unter eigener Kennung zählt nicht — raus", has(contactDeliveryKey(cFremd)), false);
expect("nach Prune bleiben genau die 5 gültigen Pakete", loadGuardianDeliveries().length, 5);

// Idempotenz: erneutes Fluschen ändert nichts mehr (kein Re-Prune gültiger Pakete).
await flushGuardianDeliveries();
expect("zweiter Flush lässt die 5 gültigen Pakete stehen", loadGuardianDeliveries().length, 5);

// Gefiltertes Fluschen (Kind-Pull) prüft nur die Pakete dieses Kindes.
await flushGuardianDeliveries(childId);
expect("gefilterter Flush (child-pull) hält die 5 gültigen Pakete", loadGuardianDeliveries().length, 5);

if (failed) process.exitCode = 1;
console.log(process.exitCode ? "\n— Smoke-Test fehlgeschlagen —" : "\n— Alle Smoke-Tests OK —");
