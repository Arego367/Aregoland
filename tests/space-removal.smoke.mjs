// Aufgabe 1197 — Rauswurf: die unterschriebene Mitteilung + das lokale Räumen.
//
// Aras (1142m): „Er sieht den haus nicht mehr und alle Daten auf seinem Gerät
// sollten nach dem rauswurft entfernt werden." Die Falle daran hat er selbst
// aufgedeckt (1131q): ein Gerät löscht sich NIE auf Zuruf von außen. Der Ausweg
// ist die Bauform — von außen kommt kein Lösch-Befehl, sondern nur die
// unterschriebene Tatsache „du bist kein Mitglied mehr"; das Räumen ist die
// lokale Folgerung.
//
// Der Test fährt den ECHTEN Modul-Code und sichert ab:
//   • Kanonische Form: eigenes Präfix (kein Umdeuten einer Unterschrift aus
//     einem der anderen Verfahren derselben Kette), jede Änderung → andere Bytes.
//   • Nachweis: der Gründer unterschreibt, der Betroffene prüft. Fremdes Haus,
//     fremdes Ziel, fremder Gründer, verbogene Felder, abgeschriebene
//     Unterschrift, vorausdatiert → alles fail-closed ab.
//   • Der Gründer wird nicht aus seinem eigenen Haus geworfen.
//   • Der Berechtigten-Pfad: ein vom Gründer signierter Rollen-Nachweis mit
//     `removeMembers` trägt — einer OHNE das Recht nicht, und einer, der auf
//     jemand anderen lautet, auch nicht.
//   • Re-Join schlägt Rauswurf: wer wieder aufgenommen wurde, räumt nicht.
//   • Empfang: über MICH → geräumt; über jemand anderen → gemerkt (damit wir ihm
//     antworten können); gefälscht → nichts.
//   • Räumen: ALLE Haus-Töpfe dieses Hauses weg — samt Schlüsseln und den
//     Kanal-Töpfen, deren ID die Haus-ID NICHT enthält (die Kanal-Falle). Ein
//     zweites Haus bleibt unangetastet.
//   • Wiederanlege-Schutz gesetzt — und beim Wieder-Aufnehmen wieder gelöst.
//
// Läuft als:  npx tsx tests/space-removal.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// Das Räumen fasst auch den MLS-Speicher an (IndexedDB). Ohne IndexedDB fällt
// dieser Schritt sauber durch — genau das prüfen wir mit ab (kein Absturz).
globalThis.indexedDB = undefined;

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createRoleGrant, roleGrantCanonical } = await import("../src/app/lib/space-role-signature.ts");
const {
  spaceRemovalCanonical, createSpaceRemoval, verifySpaceRemoval,
  removalIsCurrent, rolesMayRemoveMembers,
} = await import("../src/app/lib/space-removal.ts");
const {
  isSpaceRemovalMessage, applyIncomingSpaceRemoval,
  rememberSpaceRemoval, getSpaceRemoval, currentSpaceRemoval, forgetSpaceRemovals,
  MAX_REMOVAL_PROOFS_PER_SPACE,
} = await import("../src/app/lib/space-removal-sync.ts");
const { purgeSpaceData, allowSpaceAgain } = await import("../src/app/lib/space-purge.ts");
const { forgetFolderKeysForSpace } = await import("../src/app/lib/space-cloud-folder-key-cache.ts");
const { dropVaultEntriesForSpace } = await import("../src/app/lib/space-download-vault.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten ──────────────────────────────────────────────────────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub); // self-zertifizierend
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

async function signAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false }); // Software → touch-frei
  if (!cert) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();
const admin = await makeIdentity();     // Rollen-Nachweis „admin" → darf entfernen
const helper = await makeIdentity();    // Custom-Rolle OHNE `removeMembers`
const kicked = await makeIdentity();    // der Betroffene
const attacker = await makeIdentity();
const SPACE = "space-1197";
const OTHER_SPACE = "space-fremd";
/** Die Uhr der Beitritts-Bitte des ANDEREN Hauses — sie muss das Räumen überleben (1515). */
const WISH_ASKED_AT = 1_700_000_000_000;
const T0 = Date.parse("2026-08-19T12:00:00.000Z");

/** Die Paar-Raum-Schlüssel, unter denen `seedSpaces` die Warteschlange sät. */
let PAIR_ROOMS = [];

const CUSTOM_ROLES = [
  { id: "r1", name: "helfer", color: "blue", permissions: { removeMembers: false, manageChats: true } },
  { id: "r2", name: "aufraeumer", color: "red", permissions: { removeMembers: true } },
];

// ── 1) Kanonische Form ───────────────────────────────────────────────────────
console.log("\n── Kanonische Form ──");
const base = {
  space_id: SPACE, removed_device_id: kicked.deviceId, founder_id: founder.deviceId,
  remover_id: founder.deviceId, removed_at: T0,
};
ok(spaceRemovalCanonical(base) === spaceRemovalCanonical({ ...base }), "gleiche Aussage → gleiche Bytes");
ok(spaceRemovalCanonical(base) !== spaceRemovalCanonical({ ...base, removed_at: T0 + 1 }), "anderer Zeitpunkt → andere Bytes");
ok(spaceRemovalCanonical(base) !== spaceRemovalCanonical({ ...base, space_id: OTHER_SPACE }), "anderes Haus → andere Bytes");
ok(spaceRemovalCanonical(base) !== spaceRemovalCanonical({ ...base, removed_device_id: attacker.deviceId }), "anderer Betroffener → andere Bytes");
ok(spaceRemovalCanonical(base) !== spaceRemovalCanonical({ ...base, remover_id: admin.deviceId }), "anderer Unterzeichner → andere Bytes");
ok(spaceRemovalCanonical(base).startsWith("space-removal|"), "eigenes Präfix — keine Verwechslung mit den anderen Nachweisen derselben Kette");
{
  const asGrant = roleGrantCanonical({
    space_id: SPACE, target_device_id: kicked.deviceId, roles: [], granted_at: T0, founder_id: founder.deviceId,
  });
  ok(asGrant !== spaceRemovalCanonical(base), "Rollen-Nachweis und Rauswurf sind nie derselbe String");
}

// ── 2) Gründer-Nachweis ──────────────────────────────────────────────────────
console.log("\n── Nachweis (Gründer) ──");
await signAs(founder);
const removal = await createSpaceRemoval({
  spaceId: SPACE, removedDeviceId: kicked.deviceId, founderId: founder.deviceId, allowTouch: false, now: T0,
});
const expectMe = { spaceId: SPACE, founderId: founder.deviceId, removedDeviceId: kicked.deviceId, customRoles: CUSTOM_ROLES, now: T0 + 1000 };
ok(!!removal, "der Gründer kann den Rauswurf unterschreiben");
ok(removal.remover_id === founder.deviceId && !removal.remover_grant, "der Gründer braucht keinen Rollen-Nachweis anzuhängen");
ok(await verifySpaceRemoval(removal, expectMe), "echter Nachweis wird angenommen");
ok(!(await verifySpaceRemoval(removal, { ...expectMe, founderId: attacker.deviceId })), "gegen einen anderen erwarteten Gründer → ab");
ok(!(await verifySpaceRemoval(removal, { ...expectMe, spaceId: OTHER_SPACE })), "für ein anderes Haus → ab");
ok(!(await verifySpaceRemoval(removal, { ...expectMe, removedDeviceId: attacker.deviceId })), "über jemand anderen → ab (kein Umhängen auf ein fremdes Gerät)");
ok(!(await verifySpaceRemoval(removal, { ...expectMe, founderId: undefined })), "ohne lokal bekannten Gründer → ab (fail-closed: kennen wir das Haus nicht, gibt es nichts zu räumen)");
ok(!(await verifySpaceRemoval({ ...removal, removed_at: T0 + 5000 }, expectMe)), "verbogener Zeitpunkt bricht die Unterschrift");
ok(!(await verifySpaceRemoval({ ...removal, removed_device_id: attacker.deviceId }, { ...expectMe, removedDeviceId: attacker.deviceId })), "verbogenes Ziel bricht die Unterschrift");
ok(!(await verifySpaceRemoval({ ...removal, account_signature: "" }, expectMe)), "ohne Unterschrift → ab");
ok(!(await verifySpaceRemoval(undefined, expectMe)), "gar kein Nachweis → ab (ein unbeglaubigter Grabstein ist kein Rauswurf)");
ok(!(await verifySpaceRemoval(removal, { ...expectMe, now: T0 - 10 * 60 * 1000 })), "vorausdatiert (jenseits des Uhr-Schlupfs) → ab");

console.log("\n── Der Gründer bleibt ──");
await signAs(founder);
ok((await createSpaceRemoval({ spaceId: SPACE, removedDeviceId: founder.deviceId, founderId: founder.deviceId, allowTouch: false, now: T0 })) === null,
  "der Gründer kann sich nicht selbst aus seinem Haus werfen — dafür gibt es Übergabe und Schließen");
ok(!(await verifySpaceRemoval({ ...removal, removed_device_id: founder.deviceId },
  { ...expectMe, removedDeviceId: founder.deviceId })), "ein Rauswurf auf den Gründer wird auch beim Empfang verworfen");

console.log("\n── Abgeschriebener Nachweis ──");
{
  await signAs(attacker);
  const forged = await createSpaceRemoval({
    spaceId: SPACE, removedDeviceId: kicked.deviceId, founderId: attacker.deviceId, allowTouch: false, now: T0,
  });
  ok(!(await verifySpaceRemoval({ ...forged, founder_id: founder.deviceId }, expectMe)),
    "abgeschriebener Nachweis mit fremder Unterschrift → ab");
}

// ── 3) Berechtigten-Pfad ─────────────────────────────────────────────────────
console.log("\n── Berechtigter statt Gründer ──");
ok(rolesMayRemoveMembers(["admin"], CUSTOM_ROLES), "admin darf entfernen (Bypass wie im Haus-Bildschirm)");
ok(rolesMayRemoveMembers(["aufraeumer"], CUSTOM_ROLES), "eine Custom-Rolle mit `removeMembers` darf entfernen");
ok(!rolesMayRemoveMembers(["helfer"], CUSTOM_ROLES), "eine Custom-Rolle ohne das Recht darf nicht");
ok(!rolesMayRemoveMembers([], CUSTOM_ROLES), "ohne Rolle darf niemand");
ok(!rolesMayRemoveMembers(["aufraeumer"], []), "die Rechte-Tabelle ist die LOKALE — ohne sie trägt der Rollen-Name nichts");

await signAs(founder);
const adminGrant = await createRoleGrant({ spaceId: SPACE, targetDeviceId: admin.deviceId, roles: ["admin"], allowTouch: false, now: T0 - 1000 });
const helperGrant = await createRoleGrant({ spaceId: SPACE, targetDeviceId: helper.deviceId, roles: ["helfer"], allowTouch: false, now: T0 - 1000 });
ok(!!adminGrant && !!helperGrant, "der Gründer hat beide Rollen-Nachweise ausgestellt");

await signAs(admin);
const byAdmin = await createSpaceRemoval({
  spaceId: SPACE, removedDeviceId: kicked.deviceId, founderId: founder.deviceId,
  myGrant: adminGrant, allowTouch: false, now: T0,
});
ok(!!byAdmin && byAdmin.remover_id === admin.deviceId, "der Admin kann unterschreiben und hängt seinen Nachweis an");
ok(await verifySpaceRemoval(byAdmin, expectMe), "Rauswurf durch einen Berechtigten wird angenommen");
ok(!(await verifySpaceRemoval({ ...byAdmin, remover_grant: undefined }, expectMe)),
  "ohne mitgereisten Rollen-Nachweis → ab (der Betroffene hat sonst nichts zu prüfen)");
ok(!(await verifySpaceRemoval({ ...byAdmin, remover_grant: helperGrant }, expectMe)),
  "mit einem Nachweis, der auf JEMAND ANDEREN lautet → ab");

await signAs(helper);
const byHelper = await createSpaceRemoval({
  spaceId: SPACE, removedDeviceId: kicked.deviceId, founderId: founder.deviceId,
  myGrant: helperGrant, allowTouch: false, now: T0,
});
ok(!!byHelper, "auch ohne das Recht entsteht erst einmal eine Unterschrift …");
ok(!(await verifySpaceRemoval(byHelper, expectMe)),
  "… aber der Empfänger verwirft sie: die Rolle trägt `removeMembers` nicht");

await signAs(attacker);
const byAttacker = await createSpaceRemoval({
  spaceId: SPACE, removedDeviceId: kicked.deviceId, founderId: founder.deviceId,
  myGrant: adminGrant, allowTouch: false, now: T0,
});
ok(!(await verifySpaceRemoval(byAttacker, expectMe)),
  "ein Fremder mit dem ABGESCHRIEBENEN Admin-Nachweis → ab (der Nachweis lautet nicht auf ihn)");

// ── 4) Re-Join schlägt Rauswurf ──────────────────────────────────────────────
console.log("\n── Re-Join ──");
ok(removalIsCurrent(removal, undefined), "ohne Mitgliedschaft gilt der Rauswurf");
ok(removalIsCurrent(removal, { joinedAt: new Date(T0 - 60_000).toISOString() }), "ältere Mitgliedschaft → der Rauswurf gilt");
ok(!removalIsCurrent(removal, { joinedAt: new Date(T0 + 60_000).toISOString() }), "jüngerer Beitritt überstimmt den Rauswurf");
ok(!removalIsCurrent(removal, { joinedAt: new Date(T0 - 60_000).toISOString(), updatedAt: new Date(T0 + 60_000).toISOString() }),
  "auch ein jüngeres `updatedAt` überstimmt ihn");

// ── 5) Empfang + Räumen ──────────────────────────────────────────────────────
console.log("\n── Empfang ──");
ok(isSpaceRemovalMessage({ kind: "space-removal", space_id: SPACE, removal }), "Nachrichten-Form erkannt");
ok(!isSpaceRemovalMessage({ kind: "space-death", space_id: SPACE, removal }), "andere Nachricht → nicht erkannt");

/** Ein volles Haus samt allen Töpfen anlegen — der Stand VOR dem Rauswurf. */
function seedSpaces() {
  store.clear();
  const mkSpace = (id, suffix) => ({
    id, name: `Haus ${suffix}`, description: "", template: "community", color: "blue",
    founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" },
      { deviceId: kicked.deviceId, displayName: "K", role: "guest", joinedAt: "2026-01-02T00:00:00.000Z" },
    ],
    posts: [], customRoles: CUSTOM_ROLES, tags: [],
    // Die Kanal-Falle: nur der GLOBALE Kanal trägt die Haus-ID in seiner ID.
    channels: [
      { id: `ch-global-${id}`, spaceId: id, name: "Global", isGlobal: true },
      { id: `ch-frei-${suffix}`, spaceId: id, name: "Frei", isGlobal: false },
    ],
    rooms: [{ id: `room-${suffix}`, name: "Raum", channels: [{ id: `ch-raum-${suffix}`, spaceId: id }], rooms: [] }],
    reports: [{ id: `rep-${suffix}`, type: "member", targetId: kicked.deviceId }],
    createdAt: "2026-01-01T00:00:00.000Z", visibility: "private", fsk: 18,
  });
  store.set("aregoland_spaces", JSON.stringify([mkSpace(SPACE, "a"), mkSpace(OTHER_SPACE, "b")]));
  store.set("aregoland_spaces_order", JSON.stringify([SPACE, OTHER_SPACE]));
  // Haus-geschlüsselte Töpfe
  for (const key of ["aregoland_space_appearance", "aregoland_space_versions", "aregoland_space_wake_cursor",
                     "aregoland_space_look_off", "aregoland_space_heartbeats", "aregoland_space_gone_action_mirror",
                     "aregoland_space_anchor_claims"]) {
    store.set(key, JSON.stringify({ [SPACE]: { x: 1 }, [OTHER_SPACE]: { x: 2 } }));
  }
  // Schlüssel-Suffix-Töpfe
  for (const prefix of ["aregoland_space_tiles_", "aregoland_room_tasks_", "aregoland_room_task_comments_",
                        "aregoland_room_task_templates_", "aregoland_room_task_tombstones_"]) {
    store.set(`${prefix}${SPACE}`, JSON.stringify(["a"]));
    store.set(`${prefix}${OTHER_SPACE}`, JSON.stringify(["b"]));
  }
  // Die Warteschlange der Raum-Aufgaben — in ihrer ECHTEN Schlüssel-Form: nach
  // dem P2P-Paar-Raum (`<meineID>:<PeerID>`), NICHT nach dem Haus. Genau hier lag
  // der Fehler (1197n): das Räumen löschte `…_pending_<HausID>`, ein Schlüssel,
  // den es nie gab, und der Test säte ihn genauso falsch — er hat also die
  // Annahme des Räumens nachgebaut statt sie zu prüfen und blieb grün.
  // Unter EINEM Paar-Raum liegen die Pakete MEHRERER Häuser: das eine muss weg,
  // das andere bleiben.
  PAIR_ROOMS = [`${kicked.deviceId}:${founder.deviceId}`, `${kicked.deviceId}:${admin.deviceId}`];
  store.set(`aregoland_room_tasks_pending_${PAIR_ROOMS[0]}`, JSON.stringify([
    { kind: "room_task_upsert", spaceId: SPACE, taskId: "t1", msg: { spaceId: SPACE, task: { id: "t1", title: "Geheim" } } },
    { kind: "room_task_upsert", spaceId: OTHER_SPACE, taskId: "t2", msg: { spaceId: OTHER_SPACE, task: { id: "t2" } } },
  ]));
  // Ein Paar-Raum, in dem NUR dieses Haus liegt — der Schlüssel muss ganz fallen.
  store.set(`aregoland_room_tasks_pending_${PAIR_ROOMS[1]}`, JSON.stringify([
    { kind: "room_task_comment", spaceId: SPACE, taskId: "t1", commentId: "c1", msg: { spaceId: SPACE } },
  ]));
  // Präfix-Töpfe mit Doppelpunkt
  store.set(`aregoland_space_delegation:${SPACE}`, JSON.stringify({ roles: [] }));
  store.set(`aregoland_space_delegation:${OTHER_SPACE}`, JSON.stringify({ roles: [] }));
  store.set(`aregoland_space_folder_share:${SPACE}:f1`, JSON.stringify({ mode: "all" }));
  store.set(`aregoland_space_folder_share:${OTHER_SPACE}:f1`, JSON.stringify({ mode: "all" }));
  // Datensatz-Listen
  for (const key of ["aregoland_space_index_files", "aregoland_space_index_folders", "aregoland_space_index_versions",
                     "aregoland_space_index_tags", "aregoland_space_index_settings", "aregoland_space_index_delete_requests",
                     "aregoland_space_index_downloads", "aregoland_space_index_deletions", "aregoland_space_room_rights",
                     "aregoland_space_room_rights_revoked", "aregoland_space_download_keys", "aregoland_space_download_grants",
                     "aregoland_space_download_entitlements", "aregoland_space_download_account_keys",
                     "aregoland_space_cloud_folder_secrets"]) {
    store.set(key, JSON.stringify([{ id: "1", space_id: SPACE }, { id: "2", spaceId: SPACE }, { id: "3", space_id: OTHER_SPACE }]));
  }
  // Kanal-geschlüsselte Töpfe — hier zeigt sich die Kanal-Falle
  store.set("aregoland_space_chats", JSON.stringify({
    [`ch-global-${SPACE}`]: [{ id: "m1", mediaId: "med-1" }],
    "ch-frei-a": [{ id: "m2", mediaId: "med-2" }],
    "ch-raum-a": [{ id: "m3" }],
    "ch-frei-b": [{ id: "m4" }],
  }));
  store.set("aregoland_space_chat_read", JSON.stringify({ "ch-frei-a": "x", "ch-frei-b": "y" }));
  store.set("aregoland_space_chat_pending_decrypt", JSON.stringify({ "ch-frei-a": [1], "ch-frei-b": [2] }));
  store.set("aregoland_sender_keys", JSON.stringify({ "ch-frei-a": { keyBase64: "AAA" }, "ch-frei-b": { keyBase64: "BBB" } }));
  store.set("aregoland_received_sender_keys", JSON.stringify({
    [founder.deviceId]: { "ch-frei-a": { keyBase64: "CCC" }, "ch-frei-b": { keyBase64: "DDD" } },
    [admin.deviceId]: { "ch-frei-a": { keyBase64: "EEE" } },
  }));
  store.set("aregoland_space_file_consent", JSON.stringify({ "ch-frei-a:m2": 1, "ch-frei-b:m4": 1 }));
  store.set("aregoland_mls_welcome_pending_room-a", JSON.stringify([{ key: "k" }]));
  store.set("aregoland_mls_welcome_pending_room-b", JSON.stringify([{ key: "k" }]));
  store.set("aregoland_room_floating", JSON.stringify({ [SPACE]: { showInMenschen: true }, [OTHER_SPACE]: { showInMenschen: true } }));
  store.set("aregoland_space_report_seen", JSON.stringify({ "rep-a": true, "rep-b": true }));
  // 1197t: Die vier Listen ohne Haus-Namenskonvention.
  store.set("aregoland_timetable_entries", JSON.stringify([
    { id: "tt1", spaceId: SPACE, subject: "Mathe" }, { id: "tt2", spaceId: OTHER_SPACE },
  ]));
  store.set("aregoland_absence_statuses", JSON.stringify([
    { id: "ab1", spaceId: SPACE, memberId: "m1" }, { id: "ab2", spaceId: OTHER_SPACE },
  ]));
  store.set("aregoland_booking_templates", JSON.stringify([
    { id: "tpl-a", spaceId: SPACE, title: "Elternabend" }, { id: "tpl-b", spaceId: OTHER_SPACE },
  ]));
  store.set("aregoland_pending_join_requests", JSON.stringify([
    { space_id: SPACE, space_name: "Haus a", gruender_id: "g", sent_at: "x" },
    { space_id: OTHER_SPACE, space_name: "Haus b", gruender_id: "g", sent_at: "x" },
  ]));
  // Die zurueckgehaltene Beitritts-Zusage (Card 6.7) — sie traegt Haus-Name,
  // Beschreibung, Gruender-Name und den versiegelten Blob, also INHALT.
  store.set("aregoland_held_join_responses", JSON.stringify([
    { space_id: SPACE, held_at: 1, msg: { type: "join_response", space_name: "Klasse 7b", gruender_name: "Gruender-Geheim", sealed: "enc:pw1:blob" } },
    { space_id: OTHER_SPACE, held_at: 2, msg: { type: "join_response", space_name: "Haus b" } },
  ]));
  // Die offene Bitte eines Kindes an seine Verwalter — sie trägt keinen Inhalt,
  // aber sie treibt das „warte auf deinen Verwalter" in der Haus-Suche.
  // BEIDE Speicherformen liegen hier nebeneinander: die nackte Haus-Kennung von
  // vor 1515 und die Form mit Uhr und Zurückgezogen-Marke. Ein Gerät, das seit
  // 1515 nichts neu geschrieben hat, trägt noch die alte — das Räumen muss sie
  // genauso finden (**S15**). Darum steht ausgerechnet das zu räumende Haus in
  // der ALTEN Form da: fällt die Rückwärts-Lesart weg, bleibt die Bitte liegen.
  store.set("aregoland_child_space_join_wish", JSON.stringify([
    SPACE,
    { spaceId: OTHER_SPACE, askedAt: WISH_ASKED_AT, withdrawn: true },
  ]));
  // 1197t: Buchungs-ANFRAGEN tragen keine Haus-ID, nur `templateId` — nur über
  // die Vorlage auffindbar. Der Test steht und fällt mit der Reihenfolge.
  store.set("aregoland_booking_requests", JSON.stringify([
    { id: "req1", templateId: "tpl-a", message: "Anfrage-Geheim" },
    { id: "req2", templateId: "tpl-b", message: "bleibt" },
  ]));
  // 1197t: Merker mit haus-präfigiertem EINTRAGS-Schlüssel.
  store.set("aregoland_succession_notices", JSON.stringify({
    [`${SPACE}:neuerGruender`]: "1", [`${OTHER_SPACE}:neuerGruender`]: "1",
  }));
  // 1197t: Das Nachweis-Buch der Rauswürfe — gehört ins Räumen, nicht nur in den
  // Rauswurf-Pfad.
  store.set("aregoland_space_removal_proofs", JSON.stringify({
    [SPACE]: { devX: { space_id: SPACE, removed_device_id: "devX", removed_at: 1 } },
    [OTHER_SPACE]: { devY: { space_id: OTHER_SPACE, removed_device_id: "devY", removed_at: 1 } },
  }));
}

seedSpaces();
{
  // Der Betroffene bekommt die echte Mitteilung — sein Gerät räumt.
  await signAs(kicked);
  const outcome = await applyIncomingSpaceRemoval({ kind: "space-removal", space_id: SPACE, removal }, SPACE, kicked.deviceId);
  ok(outcome === "purged", "echte Mitteilung über MICH → das Haus ist geräumt");

  const spaces = JSON.parse(store.get("aregoland_spaces"));
  ok(spaces.length === 1 && spaces[0].id === OTHER_SPACE, "das Haus ist aus der Liste — das andere steht");
  ok(JSON.parse(store.get("aregoland_spaces_order")).join() === OTHER_SPACE, "auch aus der Reihenfolge");
  ok(JSON.parse(store.get("aregoland_deleted_spaces")).includes(SPACE),
    "Wiederanlege-Schutz gesetzt — der nächste Abgleich baut es nicht neu auf");

  // Haus-geschlüsselte Töpfe
  const maps = ["aregoland_space_appearance", "aregoland_space_versions", "aregoland_space_wake_cursor",
                "aregoland_space_look_off", "aregoland_space_heartbeats", "aregoland_space_gone_action_mirror",
                "aregoland_space_anchor_claims"];
  ok(maps.every(k => !(SPACE in JSON.parse(store.get(k)))), "haus-geschlüsselte Töpfe: Eintrag weg");
  ok(maps.every(k => OTHER_SPACE in JSON.parse(store.get(k))), "… und das andere Haus steht noch drin");

  const suffixes = ["aregoland_space_tiles_", "aregoland_room_tasks_", "aregoland_room_task_comments_",
                    "aregoland_room_task_templates_", "aregoland_room_task_tombstones_"];
  ok(suffixes.every(p => !store.has(`${p}${SPACE}`)), "Aufgaben/Kacheln des Hauses weg");
  ok(suffixes.every(p => store.has(`${p}${OTHER_SPACE}`)), "… die des anderen Hauses nicht");

  // 1197n: die Warteschlange wird EINTRAGSWEISE geräumt. Sie hält den vollen
  // Aufgaben-Text des Hauses — und der ehrliche Client reicht sie beim nächsten
  // Start nach. Bleibt sie liegen, redet ein Rausgeworfener nach dem Räumen
  // weiter ins Haus.
  {
    const rest = JSON.parse(store.get(`aregoland_room_tasks_pending_${PAIR_ROOMS[0]}`) ?? "[]");
    ok(rest.every(i => i.spaceId !== SPACE), "Warteschlange: die Pakete dieses Hauses sind weg");
    ok(rest.some(i => i.spaceId === OTHER_SPACE), "… die des anderen Hauses im SELBEN Paar-Raum nicht");
    ok(!store.has(`aregoland_room_tasks_pending_${PAIR_ROOMS[1]}`),
      "… und ein Paar-Raum, in dem nur dieses Haus lag, fällt ganz weg");
    ok(!JSON.stringify([...store.values()]).includes("Geheim"),
      "der Aufgaben-Text des Hauses steht nirgends mehr im Speicher");
  }

  ok(!store.has(`aregoland_space_delegation:${SPACE}`) && !store.has(`aregoland_space_folder_share:${SPACE}:f1`),
    "Vollmacht- und Freigabe-Merker des Hauses weg");
  ok(store.has(`aregoland_space_delegation:${OTHER_SPACE}`) && store.has(`aregoland_space_folder_share:${OTHER_SPACE}:f1`),
    "… die des anderen Hauses nicht");

  const lists = ["aregoland_space_index_files", "aregoland_space_download_keys", "aregoland_space_room_rights",
                 "aregoland_space_cloud_folder_secrets"];
  ok(lists.every(k => JSON.parse(store.get(k)).every(r => r.space_id !== SPACE && r.spaceId !== SPACE)),
    "Wolke-Index, Herunterlade-Schlüssel und Raum-Rechte des Hauses weg (beide Schreibweisen)");
  ok(lists.every(k => JSON.parse(store.get(k)).some(r => r.space_id === OTHER_SPACE)),
    "… die des anderen Hauses nicht");

  const chats = JSON.parse(store.get("aregoland_space_chats"));
  ok(!(`ch-global-${SPACE}` in chats) && !("ch-frei-a" in chats) && !("ch-raum-a" in chats),
    "ALLE Kanal-Verläufe weg — auch die, deren ID die Haus-ID nicht enthält (die Kanal-Falle)");
  ok("ch-frei-b" in chats, "… der Kanal des anderen Hauses steht");

  ok(!("ch-frei-a" in JSON.parse(store.get("aregoland_sender_keys"))), "eigener Sender-Schlüssel des Hauses weg");
  ok("ch-frei-b" in JSON.parse(store.get("aregoland_sender_keys")), "… der des anderen Hauses nicht");
  const recv = JSON.parse(store.get("aregoland_received_sender_keys"));
  ok(!("ch-frei-a" in (recv[founder.deviceId] ?? {})), "empfangener Sender-Schlüssel des Hauses weg");
  ok("ch-frei-b" in (recv[founder.deviceId] ?? {}), "… der des anderen Hauses nicht");
  ok(!(admin.deviceId in recv), "ein Absender ohne verbleibende Kanäle fällt ganz weg");

  ok(!("ch-frei-a:m2" in JSON.parse(store.get("aregoland_space_file_consent"))), "Datei-Zusagen des Hauses weg");
  ok(!store.has("aregoland_mls_welcome_pending_room-a") && store.has("aregoland_mls_welcome_pending_room-b"),
    "wartende MLS-Willkommen des Hauses weg, die des anderen nicht");
  ok(!(SPACE in JSON.parse(store.get("aregoland_room_floating"))), "Raum-Einstellungen des Hauses weg");
  ok(!("rep-a" in JSON.parse(store.get("aregoland_space_report_seen"))) && "rep-b" in JSON.parse(store.get("aregoland_space_report_seen")),
    "Der gesehen-Merker der Meldungen dieses Hauses ist weg (über die Meldungs-IDs aufgelöst)");

  // ── 1197t: die Funde der Gegenprobe ────────────────────────────────────────
  {
    for (const [key, label] of [
      ["aregoland_timetable_entries", "Stundenplan"],
      ["aregoland_absence_statuses", "Abwesenheiten"],
      ["aregoland_booking_templates", "Buchungs-Vorlagen"],
    ]) {
      const list = JSON.parse(store.get(key) ?? "[]");
      ok(list.every(x => x.spaceId !== SPACE) && list.some(x => x.spaceId === OTHER_SPACE),
        `${label}: dieses Haus weg, das andere steht`);
    }
    const joins = JSON.parse(store.get("aregoland_pending_join_requests") ?? "[]");
    ok(joins.every(x => x.space_id !== SPACE) && joins.some(x => x.space_id === OTHER_SPACE),
      "offene Beitritts-Anfrage: dieses Haus weg, das andere steht");

    const held = JSON.parse(store.get("aregoland_held_join_responses") ?? "[]");
    ok(held.every(x => x.space_id !== SPACE) && held.some(x => x.space_id === OTHER_SPACE),
      "zurueckgehaltene Zusage: dieses Haus weg, das andere steht");
    ok(!(store.get("aregoland_held_join_responses") ?? "").includes("Gruender-Geheim"),
      "… und der Gruender-Name aus dem Blob liegt nicht mehr auf dem Geraet");

    // Beide Speicherformen zählen (1515, siehe Seed): das Räumen liest die alte
    // nackte Kennung mit und schreibt die Liste in der neuen Form zurück. Wer
    // hier auf eine der beiden Formen festnagelt, misst die Speicherform statt
    // der Zusicherung — und wird beim nächsten Umbau still falsch.
    const wishes = JSON.parse(store.get("aregoland_child_space_join_wish") ?? "[]")
      .map(w => (typeof w === "string" ? { spaceId: w } : (w ?? {})));
    ok(!wishes.some(w => w.spaceId === SPACE) && wishes.some(w => w.spaceId === OTHER_SPACE),
      "Beitritts-Bitte ans Verwalter-Geraet: dieses Haus weg, das andere steht");
    // Das andere Haus bleibt UNANGETASTET — nicht nur vorhanden. Wer die Liste
    // beim Räumen auf blosse Kennungen zurückschreibt, setzt dort die Frist neu
    // (`askedAt` weg → gilt als überfällig) und hebt das Zurückziehen auf.
    const rest = wishes.find(w => w.spaceId === OTHER_SPACE);
    ok(rest?.askedAt === WISH_ASKED_AT && rest?.withdrawn === true,
      "… und behält dabei ihre Uhr und die Zurückgezogen-Marke");

    // Die Reihenfolge-Falle: die Anfrage hängt NUR über `templateId` am Haus.
    const reqs = JSON.parse(store.get("aregoland_booking_requests") ?? "[]");
    ok(reqs.every(r => r.templateId !== "tpl-a"),
      "Buchungs-Anfragen des Hauses weg — über die Vorlage aufgelöst, VOR deren Löschung");
    ok(reqs.some(r => r.templateId === "tpl-b"), "… die des anderen Hauses nicht");

    const notices = JSON.parse(store.get("aregoland_succession_notices") ?? "{}");
    ok(!Object.keys(notices).some(k => k.startsWith(`${SPACE}:`)), "Nachfolge-Merker des Hauses weg");
    ok(Object.keys(notices).some(k => k.startsWith(`${OTHER_SPACE}:`)), "… die des anderen Hauses nicht");

    const proofs = JSON.parse(store.get("aregoland_space_removal_proofs") ?? "{}");
    ok(!(SPACE in proofs), "Nachweis-Buch dieses Hauses weg — auch ohne den Rauswurf-Pfad");
    ok(OTHER_SPACE in proofs, "… das des anderen Hauses nicht");

    const alles = JSON.stringify([...store.values()]);
    ok(!alles.includes("Anfrage-Geheim"), "kein Buchungs-Anfragetext dieses Hauses mehr im Speicher");
  }

  ok(!store.has("aregoland_space_chat_read") || !("ch-frei-a" in JSON.parse(store.get("aregoland_space_chat_read"))),
    "Lese-Stände des Hauses weg");
}

console.log("\n── Wieder aufgenommen ──");
allowSpaceAgain(SPACE);
ok(!JSON.parse(store.get("aregoland_deleted_spaces")).includes(SPACE),
  "der Wiederanlege-Schutz fällt beim Wieder-Aufnehmen — sonst bliebe das Haus für immer unsichtbar");

console.log("\n── Gefälscht und fremd ──");
seedSpaces();
{
  await signAs(kicked);
  const bad = { kind: "space-removal", space_id: SPACE, removal: { ...removal, account_signature: "" } };
  ok((await applyIncomingSpaceRemoval(bad, SPACE, kicked.deviceId)) === "ignored", "unsignierte Mitteilung → nichts passiert");
  ok(JSON.parse(store.get("aregoland_spaces")).length === 2, "… das Haus steht noch");

  const wrongEnvelope = { kind: "space-removal", space_id: OTHER_SPACE, removal };
  ok((await applyIncomingSpaceRemoval(wrongEnvelope, OTHER_SPACE, kicked.deviceId)) === "ignored",
    "Umschlag und Nachweis müssen dasselbe Haus nennen → sonst nichts");
  ok(JSON.parse(store.get("aregoland_spaces")).length === 2, "… beide Häuser stehen noch");

  const unknown = { kind: "space-removal", space_id: "space-kennen-wir-nicht", removal: { ...removal, space_id: "space-kennen-wir-nicht" } };
  ok((await applyIncomingSpaceRemoval(unknown, "space-kennen-wir-nicht", kicked.deviceId)) === "ignored",
    "für ein Haus, das wir nicht kennen → nichts (fail-closed)");
}

console.log("\n── Über jemand anderen ──");
seedSpaces();
{
  // Ein verbliebenes Mitglied merkt sich den Nachweis, damit es dem Betroffenen
  // später antworten kann — sein eigenes Haus bleibt selbstverständlich stehen.
  await signAs(admin);
  const outcome = await applyIncomingSpaceRemoval({ kind: "space-removal", space_id: SPACE, removal }, SPACE, admin.deviceId);
  ok(outcome === "remembered", "Mitteilung über jemand anderen → gemerkt");
  ok(JSON.parse(store.get("aregoland_spaces")).length === 2, "… und NICHTS geräumt (es geht nicht um mich)");
  ok(getSpaceRemoval(SPACE, kicked.deviceId)?.removed_at === T0, "der Nachweis liegt im Buch");
  ok(getSpaceRemoval(SPACE, admin.deviceId) === null, "über jemanden ohne Nachweis liegt nichts");
  forgetSpaceRemovals(SPACE);
  ok(getSpaceRemoval(SPACE, kicked.deviceId) === null, "und lässt sich wieder vergessen");
}

// 2945: the signer must hold the right NOW by the receiver's own roster — the
// grant inside the notice has no expiry, a demotion is just a newer grant the
// demoted admin does not present.
console.log("\n── Ex-Admin: alter Nachweis, kein Recht mehr ──");
{
  /** Put the admin into the roster of SPACE with the given roles (or remove him). */
  const setAdminRoles = (roles) => {
    const spaces = JSON.parse(store.get("aregoland_spaces"));
    const target = spaces.find(sp => sp.id === SPACE);
    target.members = target.members.filter(m => m.deviceId !== admin.deviceId);
    if (roles) target.members.push({ deviceId: admin.deviceId, displayName: "A", role: roles[0], roles, joinedAt: "2026-01-01T00:00:00.000Z" });
    store.set("aregoland_spaces", JSON.stringify(spaces));
  };
  const msg = { kind: "space-removal", space_id: SPACE, removal: byAdmin };
  const standing = () => JSON.parse(store.get("aregoland_spaces")).some(sp => sp.id === SPACE);

  seedSpaces();
  await signAs(kicked);
  ok((await applyIncomingSpaceRemoval(msg, SPACE, kicked.deviceId)) === "ignored",
    "signer no longer in my roster (kicked himself) → ignored, although grant and signature verify");
  ok(standing(), "… the house stands");

  seedSpaces(); setAdminRoles(["guest"]);
  ok((await applyIncomingSpaceRemoval(msg, SPACE, kicked.deviceId)) === "ignored",
    "signer demoted to guest in my roster → ignored");
  ok(standing(), "… the house stands");

  seedSpaces(); setAdminRoles(["helfer"]);
  ok((await applyIncomingSpaceRemoval(msg, SPACE, kicked.deviceId)) === "ignored",
    "signer holds only a custom role without `removeMembers` (local table) → ignored");

  seedSpaces(); setAdminRoles(["admin"]);
  store.delete("aregoland_space_removal_proofs");
  await signAs(founder);
  ok((await applyIncomingSpaceRemoval(msg, SPACE, founder.deviceId)) === "remembered",
    "a current admin's notice about someone else is booked");
  setAdminRoles(["guest"]);
  store.delete("aregoland_space_removal_proofs");
  ok((await applyIncomingSpaceRemoval(msg, SPACE, founder.deviceId)) === "ignored"
    && getSpaceRemoval(SPACE, kicked.deviceId) === null,
    "a demoted admin's notice is not even booked (it would make us refuse the victim's packets)");

  seedSpaces(); setAdminRoles(["aufraeumer"]);
  await signAs(kicked);
  ok((await applyIncomingSpaceRemoval(msg, SPACE, kicked.deviceId, attacker.deviceId)) === "ignored",
    "envelope sender neither the remover nor a roster member → ignored");
  ok(standing(), "… the house stands");
  ok((await applyIncomingSpaceRemoval(msg, SPACE, kicked.deviceId, founder.deviceId)) === "purged",
    "relayed by a roster member (way 2) while the signer currently holds `removeMembers` → purged");
  ok(!standing(), "… the house is gone");
  allowSpaceAgain(SPACE);
}

console.log("\n── Wieder aufgenommen: der Nachweis erledigt sich ──");
seedSpaces();
{
  // Das Haus aus `seedSpaces` führt `kicked` als Mitglied mit `joinedAt`
  // 2026-01-02 — der Rauswurf ist vom 19.08.2026, gilt also. Erst ein JÜNGERER
  // Beitritt hebt ihn auf.
  rememberSpaceRemoval(removal);
  ok(!!currentSpaceRemoval(SPACE, kicked.deviceId), "solange er draußen ist, gilt der Nachweis");

  const spaces = JSON.parse(store.get("aregoland_spaces"));
  const target = spaces.find(sp => sp.id === SPACE);
  target.members = target.members.map(m => m.deviceId === kicked.deviceId
    ? { ...m, joinedAt: new Date(T0 + 60_000).toISOString() }
    : m);
  store.set("aregoland_spaces", JSON.stringify(spaces));

  ok(currentSpaceRemoval(SPACE, kicked.deviceId) === null,
    "nach dem Wieder-Aufnehmen gilt er nicht mehr — sonst wiesen wir ihn für immer ab");
  ok(getSpaceRemoval(SPACE, kicked.deviceId) === null,
    "… und er ist aus dem Buch gefallen (kein Rest, der beim nächsten Paket wieder greift)");
}

console.log("\n── Nachweis-Buch ──");
{
  store.delete("aregoland_space_removal_proofs");
  const older = { ...removal, removed_at: T0 - 1000 };
  rememberSpaceRemoval(removal);
  rememberSpaceRemoval(older);
  ok(getSpaceRemoval(SPACE, kicked.deviceId).removed_at === T0, "ein ÄLTERER Nachweis löst den jüngeren nicht ab");
  rememberSpaceRemoval({ ...removal, removed_at: T0 + 1000 });
  ok(getSpaceRemoval(SPACE, kicked.deviceId).removed_at === T0 + 1000, "ein jüngerer schon (zweiter Rauswurf nach Re-Join)");
  for (let i = 0; i < MAX_REMOVAL_PROOFS_PER_SPACE + 10; i++) {
    rememberSpaceRemoval({ ...removal, removed_device_id: `dev-${i}`, removed_at: T0 + i });
  }
  const book = JSON.parse(store.get("aregoland_space_removal_proofs"));
  ok(Object.keys(book[SPACE]).length === MAX_REMOVAL_PROOFS_PER_SPACE,
    `das Buch ist auf ${MAX_REMOVAL_PROOFS_PER_SPACE} je Haus gedeckelt`);
}

// ── 6) Räumen als Funktion ───────────────────────────────────────────────────
console.log("\n── Räumen ohne Mitteilung ──");
seedSpaces();
store.set("aregoland_space_custom_emojis", JSON.stringify({ [SPACE]: [], [OTHER_SPACE]: [] }));
await purgeSpaceData(SPACE, { keepDeletedMarker: false });
{
  const emojis = JSON.parse(store.get("aregoland_space_custom_emojis") ?? "{}");
  ok(!(SPACE in emojis) && OTHER_SPACE in emojis, "die Emoji-Zeile des Hauses geht ganz, kein leerer Rest je Haus (3606)");
}
ok(JSON.parse(store.get("aregoland_spaces")).length === 1, "purgeSpaceData räumt auch direkt (Gründer nach dem Schließen, totes Haus)");
ok(!store.has("aregoland_deleted_spaces") || !JSON.parse(store.get("aregoland_deleted_spaces")).includes(SPACE),
  "… und lässt den Wiederanlege-Schutz auf Wunsch weg");
await purgeSpaceData("gibt-es-nicht");
ok(true, "ein unbekanntes Haus zu räumen stürzt nicht ab");

// 4350b: the room tasks (and a Haus's booking/absence) wait in the travelling
// pot since 4350b, not under the per-line key the plan above clears — the
// purge must take THIS house's orders out of the pot and leave the other's.
{
  const rt = await import("../src/app/lib/room-task-pending.ts");
  await signAs(kicked);
  const room = PAIR_ROOMS[0];
  const item = (space, id) => ({ kind: "room_task_upsert", spaceId: space, taskId: id, msg: { _t: "room_task_upsert", spaceId: space, task: { id, title: space === SPACE ? "Geheim-Topf" : "Andere" } } });
  ok(rt.writeRoomTaskPending(room, [item(SPACE, "p1"), item(OTHER_SPACE, "p2")]) === true, "Topf: zwei wartende Raum-Aufgaben zweier Häuser liegen im reisenden Topf");
  await purgeSpaceData(SPACE, { keepDeletedMarker: false });
  const rest = rt.loadRoomTaskPending(room);
  ok(rest.length === 1 && rest[0].spaceId === OTHER_SPACE, "Topf: das Räumen nimmt die des Hauses heraus, die des anderen Hauses bleibt");
  ok(!JSON.stringify([...store.values()]).includes("Geheim-Topf"), "… und ihr Text steht nirgends mehr im Speicher");
}

// ── 6b) The two IndexedDB stores ────────────────────────────────────────────
// Their own behaviour cannot be driven here (no IndexedDB in node, and a
// rebuild would be a test bench that only tests itself — exactly the fault
// from 1197n). What is checked is what can be checked honestly: they do not
// crash WITHOUT IndexedDB (otherwise the purge would break off midway and leave
// a half state), and the purge really calls them with the house's ID (driven
// in section 7, 2373c). The on-screen storage view is tester scenario 13.
console.log("\n── IndexedDB-Speicher ohne IndexedDB ──");
{
  ok((await forgetFolderKeysForSpace(SPACE)) === 0, "Ordner-Schlüssel: ohne IndexedDB 0 statt Absturz");
  ok((await dropVaultEntriesForSpace(SPACE)) === 0, "Gebundene Ablage: ohne IndexedDB 0 statt Absturz");
  ok((await forgetFolderKeysForSpace("")) === 0, "… und ohne Haus-ID ebenfalls nichts");
}

// ── 7) Quell-Prüfung: die Riegel, die kein Modultest fährt ───────────────────
console.log("\n── Quell-Prüfung ──");
const { readFileSync } = await import("node:fs");
const path = (await import("node:path")).default;
const root = path.resolve(import.meta.dirname, "..");
const src = (rel) => readFileSync(path.join(root, rel), "utf8");

{
  const server = src("signaling-server/server.js");
  ok(!/type: 'space_ban_set'/.test(server), "Server sagt einen Bann nicht mehr an (space_ban_set weg)");
  ok(!/type: 'space_ban_revoked'/.test(server), "… und den Widerruf auch nicht");
  ok(!/type: 'space_ban_blocked'/.test(server), "… und meldet einem Gebannten nichts mehr (space_ban_blocked weg)");
  ok(!/Du bist aus diesem Haus dauerhaft ausgesperrt/.test(server), "der Aussperr-Satz steht nirgends mehr im Server");
  ok(!/Nur Mitglieder dieses Hauses können dem Anruf beitreten/.test(server), "… und der Nicht-Mitglied-Satz auch nicht (er verriet den stillen Rauswurf)");
  ok(!/toLocaleString\('de-DE'\)/.test(server), "kein fest verdrahtetes deutsches Datum mehr im Server (in 26 Sprachen unübersetzbar)");
  ok(/isContactBanned\(target_device_id, device_id\)/.test(server), "Weckruf und Anruf-Push fragen die Sperre ab");
  ok(/reason: 'no_tokens'/.test(server), "… und antworten dabei wie bei einem Ziel ohne Weckruf-Anmeldung (kein messbarer Unterschied)");
}
{
  const p2p = src("src/app/lib/p2p-manager.ts");
  ok(/private isBlockedRoom/.test(p2p), "der Riegel für ausgehende eigene Daten sitzt an EINER Stelle");
  // 5984b/r: the plain ways and the group fan-outs ask the lock through their
  // core row (`block` step, walked by `sendPlain`); 5984s: the avatar segments too.
  const { queryCard, CoreCard, whenCards } = await import("../src/app/lib/core/app-core.ts");
  await whenCards();
  const riegel = ["sendProfileShare", "sendAvatarChunks", "sendDeviceRoster", "sendGroupText", "sendGroupFile", "sendGroupEvent"]
    .filter((way) => !queryCard(CoreCard.App, { sendtable: { q: "row", way } }).steps.includes("block"));
  ok(/step === 'block'\) \{\s*if \(this\.isBlockedRoom\(roomId\)\) return false;/.test(p2p) && riegel.length === 0
    && /async sendAvatarChunks\([^]*?return this\.sendPlain\('sendAvatarChunks', roomId,/.test(p2p),
    `… und deckt Profil, Bild-Segmente, Geräte-Liste und den Kreis ab${riegel.length ? ` (ohne Riegel: ${riegel.join(", ")})` : ""}`);
}
{
  const menschen = src("src/app/components/MenschenScreen.tsx");
  ok(!/ActiveBlocksSheet/.test(menschen), "der Bildschirm Aktive Sperren ist weg");
  ok(!/menschen\.blocks/.test(menschen), "… samt seiner Texte");
}
{
  const spaces = src("src/app/components/SpacesScreen.tsx");
  ok(/myPostBlock \?/.test(spaces), "die Zeit-Sperre steht an der Stelle des Schreibfelds");
  ok(/myCallBlock/.test(spaces), "… und am Anruf");
  ok(/err\.code === "space_banned" \|\| err\.code === "not_a_member"/.test(spaces),
    "Bann und Rauswurf bleiben beim Anruf stumm");
  ok(/signAndSendRemoval/.test(spaces), "der Rauswurf wird unterschrieben und verteilt");
  ok(/for \(const deviceId of removedDeviceIds\)[\s\S]{0,400}await createSpaceRemoval/.test(spaces),
    "… und zwar NACHEINANDER (sonst ein Fingerabdruck pro Person beim Sammel-Aufräumen)");
}
{
  // 2373c: the purge of the raw folder-key cache and the bound vault is
  // DRIVEN, not read (the calendar subscription was the third until 3791 — there
  // is no in-app subscription any more). purgeSpaceData is cut out of its
  // file and run with the file's own imports; the purges under test are
  // spies around the real functions. A purge call that is commented out, behind
  // `if (!spaceId)` or `if (false)`, or shadowed locally no longer reaches its
  // spy with this house's ID. The file-local helpers become recording stubs —
  // what they do is held by the purge checks above.
  const PURGE = "src/app/lib/space-purge.ts";
  const { cut, drive, spy, importsFor, code: codeOf } = await import("./harness/source-reader.mjs");
  const fn = cut(PURGE, "purgeSpaceData");
  ok(!!fn.node, "purgeSpaceData is found in space-purge.ts");
  if (fn.node) {
    const log = [];
    const real = await importsFor(PURGE, ["forgetFolderKeysForSpace", "dropVaultEntriesForSpace",
      "removeSpaceJoinWish", "loadSpaces", "saveSpaces", "listMlsGroupRecords", "deleteMlsGroupRecord", "houseRoles"]);
    // 5202g: the follow-ups' order is the core's (`purgeAfter`) — asked for real;
    // the plan's own questions get an empty plan (its file-local helpers are stubs).
    const scope = { ...real, houseRoles: (op, args) => (op === "purgeAfter" ? real.houseRoles(op, args) : { actions: [], channelIds: [], mediaIds: [], transfers: [] }) };
    for (const k of ["forgetFolderKeysForSpace", "dropVaultEntriesForSpace", "removeSpaceJoinWish"]) {
      scope[k] = spy(k, real[k], log);
    }
    const PURGED = "space-purge-drive";
    await drive(fn.text, scope, { log, name: PURGE }).value(PURGED, { keepDeletedMarker: false });
    const calledWith = (k) => log.some((e) => e.name === k && e.call && e.args[0] === PURGED);
    ok(calledWith("removeSpaceJoinWish"), "purge drive: the path ran to its end (counter-probe: removeSpaceJoinWish reached)");
    ok(calledWith("forgetFolderKeysForSpace"),
      "the purge clears the folder-key cache (RAW key material) — driven");
    ok(calledWith("dropVaultEntriesForSpace"),
      "… and the bound vault (file name and size stand there in plain text) — driven");
  }
  const purge = codeOf(PURGE);
  // 4011g: which stores a purge empties, in which order, is the core's (`purge.rs`).
  const plan = src("core/src/cards/house/purge.rs");
  const planBody = plan.slice(plan.indexOf("fn plan_into("));
  ok(planBody.indexOf('"aregoland_booking_requests"') > 0 && planBody.indexOf('"aregoland_booking_requests"') < planBody.indexOf("for key in record_lists()"),
    "die Buchungs-Anfragen werden VOR den Vorlagen aufgelöst (sonst bleiben sie Waisen)");
  ok(!/"aregoland_space_deaths"/.test(purge) && !/"aregoland_space_deaths"/.test(plan),
    "das Toten-Buch bleibt bewusst stehen — ohne es kann niemand mehr einem spät Zurückkehrenden den Haus-Tod belegen (6.87)");
}
{
  const de = JSON.parse(src("src/i18n/locales/de.json"));
  ok(!de.menschen?.blocks && !de.menschen?.menu?.blocks, "die Texte der Sperr-Liste sind aus `de` raus");
  ok(!de.spaces?.softBlockBlockedToast && !de.spaces?.permanentBanBlockedToast, "die beiden Sperr-Meldungen sind raus");
  ok(!!de.spaces?.postBlockedUntil && !!de.spaces?.callBlockedUntil && !!de.spaces?.blockReason,
    "die Texte am Ort sind da");
  ok(!!de.spaceCall?.errorGeneric && !!de.spaceCall?.errorSoftBlocked, "die Anruf-Fehlertexte liegen jetzt in der App");
  for (const f of ["en", "fr", "pl"]) {
    const other = JSON.parse(src(`src/i18n/locales/${f}.json`));
    ok(!other.menschen?.blocks && !other.spaces?.permanentBanBlockedToast,
      `was raus muss, ist auch in \`${f}\` raus (eine gestrichene Aussage gilt sofort in allen 27)`);
  }
}

{
  // 2961an: Wer gesperrt UND entfernt ist, bekam die Rauswurf-Mitteilung nie —
  // der Server reicht einem gebannten Ziel keinen Haus-Verkehr durch. Nur ein
  // als Hinweis markiertes Paket geht vorbei (Server-Seite: space-sync-e2e
  // Punkt 8), und aus so einem nimmt die App nur Rauswurf und Tod.
  const removalSync = src("src/app/lib/space-removal-sync.ts");
  ok(/sendSpaceSync\(target, message, \{ notice: true \}\)/.test(removalSync),
    "die Rauswurf-Mitteilung reist als Hinweis (am Bann vorbei)");
  const deathSync = src("src/app/lib/space-death-sync.ts");
  ok(/sendSpaceSync\(target, message, \{ allowDead: true, notice: true \}\)/.test(deathSync),
    "… die Todesnachricht ebenso");
  // 4009c: the request is the core's (`traffic.rs`): one builder for the
  // addressed device and the fan-out, the mark only when asked.
  const traffic = src("core/src/cards/house/server/traffic.rs");
  ok(/fn sync_call\([^)]*notice: bool[^]*?if notice \{\s*call = call\.field\("notice", true\);/.test(traffic)
    && (traffic.match(/sync_call\(/g) ?? []).length === 3
    && /sync_request\(r, &Jv::Str\(sibling\), space\.as_ref\(\), &enc, notice, report\)/.test(traffic),
    "sendSpaceSync setzt die Marke am Ziel UND an dessen weiteren Geräten");
  const inbox = src("src/app/hooks/use-inbox-listener.ts");
  ok(/\.notice === true\s*&& !isSpaceDeathMessage\(payload\) && !isSpaceRemovalMessage\(payload\)\) \{\s*return;/.test(inbox),
    "aus einem markierten Paket nimmt die App nur Rauswurf und Tod");
  // Wer sonst die Marke setzt, schöbe einem Gebannten etwas am Bann vorbei.
  const { readdirSync } = await import("node:fs");
  const erlaubt = new Set(["src/app/lib/space-removal-sync.ts", "src/app/lib/space-death-sync.ts", "src/app/lib/spaces-api.ts"]);
  const setzer = [];
  const gehe = (rel) => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) gehe(r);
      else if (/\.(ts|tsx)$/.test(e.name) && /notice: true\b(?!\s*&&)/.test(src(r)) && !erlaubt.has(r)) setzer.push(r);
    }
  };
  gehe("src");
  ok(setzer.length === 0, `die Marke kommt nur aus den beiden Hinweis-Sendern (sonst: ${setzer.join(", ") || "—"})`);
}

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
