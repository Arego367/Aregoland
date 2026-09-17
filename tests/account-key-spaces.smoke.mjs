// Häuser und Gruppen folgen der Konto-Schlüssel-Nachfolge (1843i, Card
// `4 Menschen Modul.md` 4.118).
//
// Nachgebaut ist Weg 1 aus 1843b: EIN Konto, Mitglieds-Gerät M und Zweitgerät R
// mit dem Konto-Schlüssel K1. R wird entfernt und behält K1, seinen eigenen
// Geräte-Schlüssel samt Beglaubigung und alle öffentlichen Teile von M. Echte
// Schlüssel, echte Unterschriften, die echten Prüf-Module.
//
// Abgesichert:
//   1. Vorher (der Befund): R's JETZT datierter Beweis für M, der R aufführt,
//      geht auf und schlägt den ehrlichen per LWW.
//   2. Nach der Ablösung fällt er durch — auch immer wieder neu datiert, auch
//      mit einer frisch beglaubigten Kennung; M's Beweis unter K2 gewinnt.
//   3. R's Gegen-Wechsel K1 → K3 hilft im Haus nicht: M hat K3 nie beglaubigt.
//      M's Beweis unter K2 bleibt gültig (am Gerät verankert, nicht mehrdeutig).
//   4. Das Rennen über mehrere Knoten: V hat R's Beweis vorher angenommen, ein
//      Dritter reicht ihn weiter — sobald M's neuer Beweis mit Kette ankommt,
//      ist R draußen, und `admitSpaceSync` weist R als Nicht-Mitglied ab. Ein
//      Knoten, der die Ablösung anders erfährt, wirft R's gespeicherten Beweis
//      sofort heraus.
//   5. Gruppen-Beleg: R handelt mit K1 für M → kein Beleg; M's Zweitgerät unter
//      K2 → Beleg. Ein gemerkter Beleg fällt beim Bekanntwerden weg.
//   6. Gebundene Gruppe: der Gründer-Schlüssel K2 steht als einziger Nachfolger
//      für den Anker K1; K1 selbst nicht mehr; nach R's Gegen-Wechsel keiner.
//   7. Ein Mitglied, das K2 noch nicht beglaubigen kann, heftet die Kette an
//      seinen alten Beweis — und R's Beweis für dieses Mitglied fällt überall.
//
// Läuft als:  npx tsx tests/account-key-spaces.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = (t, fn) => bus.addEventListener(t, fn);
globalThis.removeEventListener = (t, fn) => bus.removeEventListener(t, fn);
globalThis.dispatchEvent = (e) => bus.dispatchEvent(e);
globalThis.CustomEvent = class extends Event { constructor(type, init) { super(type); this.detail = init?.detail; } };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let clusterAnswer = null;
const spaceSyncCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/identity/list")) {
    if (!clusterAnswer) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ linked_identities: clusterAnswer }) };
  }
  if (u.includes("/space-sync")) {
    let body = {};
    try { body = JSON.parse(init?.body ?? "{}"); } catch { /* egal */ }
    spaceSyncCalls.push(body.target_user_id);
    return { ok: true, status: 200, json: async () => ({}) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } = await import("../src/app/auth/crypto.ts");
const { computeBestMemberDevices, verifyMemberDevices } = await import("../src/app/lib/space-member-devices.ts");
const { dropRetiredMemberDevices, initSpaceMemberDevices, reconcileOwnMemberDevicesForSpace } = await import("../src/app/lib/space-member-devices-sync.ts");
const { admitSpaceSync } = await import("../src/app/lib/space-sync-admission.ts");
const { verifyGroupActorProof, verifyFounderActorProof, isProvenKinship, absorbGroupActorProof, GROUP_ACTOR_FIELD } = await import("../src/app/lib/group-actor-proof.ts");
const { verifyGroupFounderProof, groupFounderCanonical } = await import("../src/app/lib/group-founder-binding.ts");
const lineage = await import("../src/app/lib/account-key-lineage.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
const DEVICES_DOMAIN = "aregoland-space-member-devices:v2:";
const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const newPair = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());
async function device() { const k = await newPair(); return { ...k, deviceId: await deriveDeviceIdFromJwk(k.publicKeyJwk) }; }
const certOver = (dev, key) => signData({ privateKeyJwk: dev.privateKeyJwk }, CERT_DOMAIN + canonicalPub(key.publicKeyJwk));
const sign = (key, data) => signData({ privateKeyJwk: key.privateKeyJwk }, data);
const iso = (ms) => new Date(ms).toISOString();

/** Ein Haus-Geräte-Beweis, genau so gebaut wie `buildOwnMemberDevices` — mit dem Schlüssel, den der Aussteller HÄLT. */
async function proofFor({ spaceId, member, memberCert, key, devices, issuedAt, chain }) {
  const entries = [...devices].sort((a, b) => (a.deviceId < b.deviceId ? -1 : 1));
  const canon = entries.map((d) => ({ id: d.deviceId, key: canonicalPub(d.publicKeyJwk), cert: d.accountKeyCert }));
  const sig = await sign(key, DEVICES_DOMAIN + JSON.stringify({ spaceId, memberId: member.deviceId, devices: canon, issuedAt }));
  return {
    devices: entries.map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, accountKeyCert: d.accountKeyCert })),
    issuedAt, identityPublicKeyJwk: member.publicKeyJwk, accountKeyJwk: key.publicKeyJwk, accountKeyCert: memberCert, sig,
    ...(chain ? { accountKeyLineage: chain } : {}),
  };
}
function freshNode() { store.clear(); lineage.resetAccountKeyLineageForTests(); }

const SPACE = "haus-1843";
const M = await device();
const R = await device();
const Rfresh = await device();
const K1 = await newPair();
const K2 = await newPair();
const K3 = await newPair();
const s12 = await lineage.createAccountKeySuccession("rotate", K1, K2);
const s13 = await lineage.createAccountKeySuccession("rotate", K1, K3);
const mCertK1 = await certOver(M, K1);
const mCertK2 = await certOver(M, K2);
const rEntryK1 = { ...R, accountKeyCert: await certOver(R, K1) };
const freshEntryK1 = { ...Rfresh, accountKeyCert: await certOver(Rfresh, K1) };
const NOW = Date.now();

// M's ehrlicher Beweis nach dem Entfernen, noch unter K1 (vor dem Wechsel gebaut).
const honestK1 = await proofFor({ spaceId: SPACE, member: M, memberCert: mCertK1, key: K1, devices: [], issuedAt: iso(NOW - 60_000) });
// R's Fälschung: JETZT datiert, führt R wieder auf.
const forged = await proofFor({ spaceId: SPACE, member: M, memberCert: mCertK1, key: K1, devices: [rEntryK1], issuedAt: iso(NOW) });
// M's Beweis nach dem Wechsel, unter K2, mit Kette.
const honestK2 = await proofFor({ spaceId: SPACE, member: M, memberCert: mCertK2, key: K2, devices: [], issuedAt: iso(NOW - 30_000), chain: [s12] });

// ── 1. Der Befund ────────────────────────────────────────────────────────────
freshNode();
{
  const best = await computeBestMemberDevices(SPACE, [{ deviceId: M.deviceId, memberDevices: honestK1 }], [{ deviceId: M.deviceId, memberDevices: forged }], NOW, "haus-absender");
  ok(best.get(M.deviceId)?.devices?.some((d) => d.deviceId === R.deviceId), "1: ohne Ablösung schlägt R's jetzt datierter Beweis den ehrlichen (der Befund aus 1843b)");
}

// ── 2. Nach der Ablösung ─────────────────────────────────────────────────────
freshNode();
{
  const best = await computeBestMemberDevices(SPACE, [{ deviceId: M.deviceId, memberDevices: forged }], [{ deviceId: M.deviceId, memberDevices: honestK2 }], NOW, "haus-absender");
  ok(best.get(M.deviceId)?.accountKeyJwk && canonicalPub(best.get(M.deviceId).accountKeyJwk) === canonicalPub(K2.publicKeyJwk), "2: M's Beweis unter K2 gewinnt, obwohl R's Fälschung neuer datiert ist");
  ok(!best.get(M.deviceId)?.devices?.some((d) => d.deviceId === R.deviceId), "2: …R steht nicht mehr darin");
  ok(!(await verifyMemberDevices(SPACE, M.deviceId, forged, NOW)), "2: R's Fälschung selbst geht nicht mehr auf");
  ok(!(await verifyMemberDevices(SPACE, M.deviceId, honestK1, NOW)), "2: …und M's alter K1-Beweis auch nicht (abgelöst ist abgelöst)");
  let redated = 0;
  for (let i = 1; i <= 5; i++) {
    const again = await proofFor({ spaceId: SPACE, member: M, memberCert: mCertK1, key: K1, devices: [rEntryK1], issuedAt: iso(NOW + i * 1000) });
    const b = await computeBestMemberDevices(SPACE, [{ deviceId: M.deviceId, memberDevices: best.get(M.deviceId) }], [{ deviceId: M.deviceId, memberDevices: again }], NOW + i * 1000, "haus-absender");
    if (b.get(M.deviceId)?.devices?.some((d) => d.deviceId === R.deviceId)) redated++;
  }
  ok(redated === 0, `2: fünfmal neu datiert — R kommt nie zurück (${redated} von 5)`);
  const withFresh = await proofFor({ spaceId: SPACE, member: M, memberCert: mCertK1, key: K1, devices: [freshEntryK1], issuedAt: iso(NOW + 9000) });
  ok(!(await verifyMemberDevices(SPACE, M.deviceId, withFresh, NOW + 9000)), "2: eine frisch beglaubigte Kennung unter K1 geht nicht auf");
}

// ── 3. R's Gegen-Wechsel ─────────────────────────────────────────────────────
freshNode();
{
  await lineage.absorbAccountKeySuccessions([s12, s13], "haus-absender");
  // R hat K3 und seine eigene Beglaubigung über K3 — aber keine von M.
  const rEntryK3 = { ...R, accountKeyCert: await certOver(R, K3) };
  const forkProof = await proofFor({ spaceId: SPACE, member: M, memberCert: mCertK1, key: K3, devices: [rEntryK3], issuedAt: iso(NOW), chain: [s13] });
  ok(!(await verifyMemberDevices(SPACE, M.deviceId, forkProof, NOW)), "3: R's Beweis unter K3 für M fällt durch — M hat K3 nie beglaubigt");
  ok(await verifyMemberDevices(SPACE, M.deviceId, honestK2, NOW), "3: M's Beweis unter K2 bleibt trotz Gegen-Wechsel gültig (am Gerät verankert)");
}

// ── 4. Das Rennen über mehrere Knoten ────────────────────────────────────────
{
  // Knoten V hat R's Fälschung angenommen, bevor er von der Ablösung wusste.
  freshNode();
  const vBefore = await computeBestMemberDevices(SPACE, [{ deviceId: M.deviceId, memberDevices: honestK1 }], [{ deviceId: M.deviceId, memberDevices: forged }], NOW, "haus-absender");
  const vMembers = [{ deviceId: M.deviceId, memberDevices: vBefore.get(M.deviceId) }];
  const localSpace = { id: SPACE, founderId: "gruender", members: [{ deviceId: "gruender" }, ...vMembers] };
  ok((await admitSpaceSync({ senderDeviceId: R.deviceId, localSpace, spaceId: SPACE })).ok, "4: vorher lässt V R's Haus-Abgleich zu (R steht als Gerät von M da)");
  // Ein dritter Knoten N, der die Ablösung nicht kennt, reicht die Fälschung weiter —
  // und im selben Abgleich kommt M's neuer Beweis mit Kette an.
  const vAfter = await computeBestMemberDevices(SPACE, vMembers, [{ deviceId: M.deviceId, memberDevices: forged }, { deviceId: M.deviceId, memberDevices: honestK2 }], NOW, "haus-absender");
  const afterMembers = [{ deviceId: "gruender" }, { deviceId: M.deviceId, memberDevices: vAfter.get(M.deviceId) }];
  ok(!vAfter.get(M.deviceId)?.devices?.some((d) => d.deviceId === R.deviceId), "4: sobald M's Beweis mit Kette ankommt, ist R bei V draußen");
  const admission = await admitSpaceSync({ senderDeviceId: R.deviceId, localSpace: { ...localSpace, members: afterMembers }, spaceId: SPACE });
  ok(!admission.ok && admission.reason === "not-a-member", "4: …und V weist R's Haus-Abgleich als Nicht-Mitglied ab");
  // Umgekehrte Reihenfolge: erst die Fälschung weitergereicht, dann M's Beweis.
  freshNode();
  const first = await computeBestMemberDevices(SPACE, [{ deviceId: M.deviceId, memberDevices: honestK1 }], [{ deviceId: M.deviceId, memberDevices: forged }], NOW, "haus-absender");
  const second = await computeBestMemberDevices(SPACE, [{ deviceId: M.deviceId, memberDevices: first.get(M.deviceId) }], [{ deviceId: M.deviceId, memberDevices: honestK2 }], NOW, "haus-absender");
  const third = await computeBestMemberDevices(SPACE, [{ deviceId: M.deviceId, memberDevices: second.get(M.deviceId) }], [{ deviceId: M.deviceId, memberDevices: forged }], NOW + 5000, "haus-absender");
  ok(!third.get(M.deviceId)?.devices?.some((d) => d.deviceId === R.deviceId), "4: kommt die Fälschung DANACH noch einmal, bleibt R draußen");
  // Knoten W erfährt die Ablösung auf anderem Weg (z.B. über einen Kontakt) — ohne Haus-Abgleich.
  freshNode();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "knoten-w" }));
  store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: "gruender", members: [{ deviceId: "gruender" }, { deviceId: M.deviceId, memberDevices: forged }] }]));
  initSpaceMemberDevices(); // der Start-Haken der App — hängt den Hörer an die Ablösung
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
  ok(!!JSON.parse(store.get("aregoland_spaces"))[0].members.find((m) => m.deviceId === M.deviceId)?.memberDevices, "4: (W hält R's Beweis, solange es die Ablösung nicht kennt)");
  await lineage.absorbAccountKeySuccessions([s12], "haus-absender");
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
  const wSpace = JSON.parse(store.get("aregoland_spaces"))[0];
  ok(!wSpace.members.find((m) => m.deviceId === M.deviceId)?.memberDevices, "4: W wirft R's gespeicherten Beweis sofort heraus, ohne auf einen Abgleich zu warten");
  const again = await dropRetiredMemberDevices();
  ok(again === 0, "4: …und ein zweiter Lauf findet nichts mehr");
}

// ── 5. Gruppen-Beleg ─────────────────────────────────────────────────────────
{
  const ACTOR_DOMAIN = "aregoland-group-actor:v1:";
  const GROUP = "group-1843";
  const actorCanonical = (member, actor) => ACTOR_DOMAIN + JSON.stringify({ v: 1, t: "group_actor", group_id: GROUP, member_id: member, actor });
  const Mpc = await device();
  const rBeleg = { v: 1, groupId: GROUP, memberId: M.deviceId, identityPublicKeyJwk: M.publicKeyJwk, accountKeyJwk: K1.publicKeyJwk, accountKeyCert: mCertK1, actorIdentityPublicKeyJwk: R.publicKeyJwk, actorAccountKeyCert: rEntryK1.accountKeyCert, sig: await sign(K1, actorCanonical(M.deviceId, R.deviceId)) };
  freshNode();
  ok((await verifyGroupActorProof(rBeleg)) === R.deviceId, "5: ohne Ablösung belegt R mit K1 „ich handle für M“ (der Befund)");
  // Gemerkt: das Paar landet im flüchtigen Topf.
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: rBeleg }));
  ok(isProvenKinship(M.deviceId, R.deviceId), "5: …und steht als belegte Zugehörigkeit im Topf");
  await lineage.absorbAccountKeySuccessions([s12], "haus-absender");
  ok(!isProvenKinship(M.deviceId, R.deviceId), "5: sobald die Ablösung bekannt wird, ist die gemerkte Zugehörigkeit weg");
  ok((await verifyGroupActorProof(rBeleg)) === null, "5: R's Beleg unter K1 geht nicht mehr auf");
  const mpcBeleg = { v: 1, groupId: GROUP, memberId: M.deviceId, identityPublicKeyJwk: M.publicKeyJwk, accountKeyJwk: K2.publicKeyJwk, accountKeyCert: mCertK2, actorIdentityPublicKeyJwk: Mpc.publicKeyJwk, actorAccountKeyCert: await certOver(Mpc, K2), sig: await sign(K2, actorCanonical(M.deviceId, Mpc.deviceId)), lineage: [s12] };
  ok((await verifyGroupActorProof(mpcBeleg)) === Mpc.deviceId, "5: M's Zweitgerät unter K2 belegt weiter");
}

// ── 6. Gebundene Gruppe: der Gründer-Anker ───────────────────────────────────
{
  const anchor = await lineage.accountKeyFingerprint(K1.publicKeyJwk);
  const groupId = `group-g${anchor}${"ab".repeat(12)}`;
  const founderProof = async (key, chain) => {
    const core = { group_id: groupId, founder_member_id: M.deviceId, members_digest: "d", issued_at: Date.now() };
    return { v: 1, ...core, founder_account_key_jwk: key.publicKeyJwk, account_signature: await sign(key, groupFounderCanonical(core)), ...(chain ? { founder_account_key_lineage: chain } : {}) };
  };
  freshNode();
  ok(!!(await verifyGroupFounderProof(await founderProof(K1), groupId)), "6: vor dem Wechsel trägt K1 den Anker");
  ok(!(await verifyGroupFounderProof(await founderProof(K2), groupId)), "6: ein anderer Schlüssel ohne Kette trägt ihn nicht");
  ok(!!(await verifyGroupFounderProof(await founderProof(K2, [s12]), groupId)), "6: K2 mit Kette K1 → K2 trägt ihn als einziger Nachfolger");
  ok(!(await verifyGroupFounderProof(await founderProof(K1), groupId)), "6: K1 selbst trägt ihn danach nicht mehr — auch nicht für R");
  await lineage.absorbAccountKeySuccessions([s13], "haus-absender");
  ok(!(await verifyGroupFounderProof(await founderProof(K2, [s12]), groupId)), "6: nach R's Gegen-Wechsel trägt keiner (sicherer Zustand)");
  ok(!(await verifyGroupFounderProof(await founderProof(K3, [s13]), groupId)), "6: …auch R's K3 nicht");
  // Gründer-Beleg (Moderation) — dieselbe Regel.
  freshNode();
  const FA_DOMAIN = "aregoland-group-founder-actor:v1:";
  const faProof = async (key, actor, chain) => ({ v: 1, groupId, accountKeyJwk: key.publicKeyJwk, actorIdentityPublicKeyJwk: actor.publicKeyJwk, actorAccountKeyCert: await certOver(actor, key), sig: await sign(key, FA_DOMAIN + JSON.stringify({ v: 1, t: "group_founder_actor", group_id: groupId, actor: actor.deviceId })), ...(chain ? { lineage: chain } : {}) });
  ok((await verifyFounderActorProof(await faProof(K1, R))) === R.deviceId, "6: vor dem Wechsel handelt R mit K1 als Gründerin (der Befund)");
  ok((await verifyFounderActorProof(await faProof(K2, M, [s12]))) === M.deviceId, "6: M mit K2 und Kette handelt als Gründerin");
  // Im Betrieb legt der Empfangs-Weg die Kette nach bestandener Prüfung unter dem
  // Handelnden ab (`absorbFounderActorProof`) — `verifyFounderActorProof` selbst prüft nur.
  await lineage.absorbAccountKeySuccessions([s12], M.deviceId);
  ok((await verifyFounderActorProof(await faProof(K1, R))) === null, "6: R mit K1 danach nicht mehr");
}

// ── 7. Mitglied ohne Beglaubigung über K2 heftet die Kette an ────────────────
{
  freshNode();
  const S = await device();
  const sCertK1 = await certOver(S, K1);
  const sOld = await proofFor({ spaceId: SPACE, member: S, memberCert: sCertK1, key: K1, devices: [], issuedAt: iso(NOW - 120_000) });
  // S ist ein Fingerabdruck-Konto: es kann K2 nicht im Hintergrund beglaubigen.
  store.set("aregoland_identity", JSON.stringify({ deviceId: S.deviceId, publicKeyJwk: S.publicKeyJwk, keyType: "android-keystore", keystoreAlias: "s", displayName: "S" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: K2.publicKeyJwk, privateKeyJwk: K2.privateKeyJwk, createdAt: iso(NOW), lineage: [s12] }));
  store.set("aregoland_eudi_hash", "b".repeat(64));
  store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, name: "H", founderId: "gruender", channels: [], rooms: [], posts: [], tags: [], visibility: "private", members: [{ deviceId: "gruender", displayName: "G", role: "founder", roles: ["founder"], joinedAt: iso(NOW) }, { deviceId: S.deviceId, displayName: "S", role: "member", roles: ["member"], joinedAt: iso(NOW), memberDevices: sOld }] }]));
  clusterAnswer = [{ device_id: S.deviceId, is_separated: false }];
  const changed = await reconcileOwnMemberDevicesForSpace(SPACE);
  const stored = JSON.parse(store.get("aregoland_spaces"))[0].members.find((m) => m.deviceId === S.deviceId).memberDevices;
  ok(changed === true && stored?.accountKeyLineage?.length === 1, "7: ohne Beglaubigung über K2 heftet S die Kette an seinen alten Beweis");
  ok(stored?.sig === sOld.sig, "7: …der Beweis selbst bleibt, wie er war (die Kette liegt außerhalb der Unterschrift)");
  ok((await reconcileOwnMemberDevicesForSpace(SPACE)) === false, "7: ein zweiter Lauf ändert nichts mehr");
  // Ein anderes Mitglied, das nur diesen Abgleich sieht, lernt die Ablösung — und R's Beweis für S fällt.
  freshNode();
  const rForS = await proofFor({ spaceId: SPACE, member: S, memberCert: sCertK1, key: K1, devices: [rEntryK1], issuedAt: iso(NOW) });
  const best = await computeBestMemberDevices(SPACE, [], [{ deviceId: S.deviceId, memberDevices: stored }, { deviceId: S.deviceId, memberDevices: rForS }], NOW, "haus-absender");
  ok(!best.get(S.deviceId), "7: beim Empfänger zählt danach weder S's alter noch R's gefälschter Beweis — S ist Ein-Geräte-Mitglied, R draußen");
}

// ── 8. Die Flut (1843s) im Haus und am Gründer-Anker ─────────────────────────
// Gemessen war: an einem Knoten ohne Beweis für M nahm er R's jetzt datierte
// Fälschung nach der Flut wieder an, und `founderKeyFitsAnchor(anchor, K1)` war
// wieder wahr. Die Flut kommt hier über R als Haus-Absender — der beglaubigte
// Absender, unter dem abgelegt wird.
{
  freshNode();
  await computeBestMemberDevices(SPACE, [], [{ deviceId: M.deviceId, memberDevices: honestK2 }], NOW, "absender-M");
  let prev = K1; const chain = [];
  for (let i = 0; i < 260; i++) { const nx = await newPair(); chain.push(await lineage.createAccountKeySuccession("rotate", prev, nx)); prev = nx; }
  for (let i = 0; i < chain.length; i += 16) {
    const carrier = { ...forged, accountKeyLineage: chain.slice(i, i + 16) };
    await computeBestMemberDevices(SPACE, [], [{ deviceId: M.deviceId, memberDevices: carrier }], NOW, "absender-R");
  }
  lineage.resetAccountKeyLineageForTests(); // Neustart: nur, was auf der Platte liegt
  const after = await computeBestMemberDevices(SPACE, [], [{ deviceId: M.deviceId, memberDevices: forged }], NOW, "absender-R");
  ok(!after.get(M.deviceId), "8: nach 16 Flut-Abgleichen über R und einem Neustart nimmt ein Knoten ohne Beweis für M R's Fälschung nicht an");
  const anchor = await lineage.accountKeyFingerprint(K1.publicKeyJwk);
  const { founderKeyFitsAnchor } = await import("../src/app/lib/group-founder-binding.ts");
  ok(!(await founderKeyFitsAnchor(anchor, K1.publicKeyJwk)), "8: …und K1 steht nicht wieder für den Gründer-Anker");
}

if (failed) { console.error(`\n${failed} Prüfung(en) rot`); process.exit(1); }
console.log("\nalle Prüfungen grün");
process.exit(0);
