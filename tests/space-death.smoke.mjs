// Aufgabe 1097 — Haus-Tod: die vom Gründer unterschriebene Todesnachricht.
//
// Löschte der Gründer sein Haus, starb es nur auf SEINEM Gerät. Jedes Mitglied
// behielt seine Kopie und konnte darin weiterchatten, anrufen und syncen — ein
// Haus ohne Gründer, das einfach weiterlief. Grundsatz P11 sagt das Gegenteil:
// Hausrecht hat der Gründer. Schließt er, ist zu — bei allen.
//
// Der Test fährt den ECHTEN Modul-Code und sichert ab:
//   • Kanonische Form: eigenes Präfix (kein Umdeuten einer Unterschrift aus
//     einem der anderen Verfahren derselben Kette), jede Änderung → andere Bytes.
//   • Nachweis: der Gründer unterschreibt, der Empfänger prüft. Fremder
//     Unterzeichner (AUCH einer mit gültiger Rollen-Vollmacht — es gibt hier
//     bewusst KEINEN Vollmacht-Pfad), fremdes Haus, verbogener Zeitpunkt,
//     abgeschriebene Unterschrift, unbekanntes Haus → alles fail-closed ab.
//   • Toten-Buch: `isSpaceDead` schaltet, ein zweiter Nachweis ändert nichts,
//     und das Weitertragen passiert GENAU EINMAL pro Gerät (sonst startete jeder
//     App-Start eine neue Verteil-Runde).
//   • Empfang: die echte Nachricht tötet, die falsche nicht — und das Haus
//     bleibt danach im Speicher STEHEN (was auf dem Gerät liegt, bleibt liegen).
//   • Sende-Sperre: `sendSpaceSync` lässt aus einem toten Haus nichts mehr
//     hinaus; nur die Todesnachricht selbst (`allowDead`) kommt durch.
//   • Die Sperren an den Wegen, die NICHT über `sendSpaceSync` laufen (Chat-WS,
//     Meta-WS, Anruf, Weck-Ruf, Schreib-Weg, Empfangs-Trichter, Beitritt) —
//     als Quell-Prüfung, damit ein Entfernen auffällt statt still zu regressieren.
//
// Läuft als:  npx tsx tests/space-death.smoke.mjs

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

// 2096: IndexedDB stand-in. Without it every `sendSpaceSync` below ended in
// `no_session` for the wrong reason: `indexedDB is not defined` inside the
// encrypt, caught and turned into `null`. The checks read `no_session` as "got
// past the lock, up to the encryption", and that stays true, but they never
// stood on the wall they name. With a store the chain reaches
// `establishSession` and stops there because no bundle was learned, which is the
// real wall. Whether the death then ARRIVES once a bundle IS learned is not
// measured here: that is `space-death-delivery.smoke.mjs`, device per process.
const idbRows = new Map();
const SEP = String.fromCharCode(0);
const idbKey = (db, st, key) => `${db}${SEP}${st}${SEP}${String(key)}`;
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const makeStore = (st) => ({
        put: (value, key) => { idbRows.set(idbKey(dbName, st, key), value); return {}; },
        get: (key) => {
          const r = {};
          queueMicrotask(() => { r.result = idbRows.get(idbKey(dbName, st, key)); r.onsuccess?.(); });
          return r;
        },
        delete: (key) => { idbRows.delete(idbKey(dbName, st, key)); return {}; },
      });
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: (st) => makeStore(st),
        transaction: (st) => {
          const tx = { objectStore: () => makeStore(st) };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = (rel) => readFileSync(path.join(root, rel), "utf8");

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createRoleDelegation, verifyRoleDelegation, roleGrantCanonical } = await import("../src/app/lib/space-role-signature.ts");
const {
  spaceDeathCanonical, createSpaceDeath, verifySpaceDeath,
  isSpaceDead, getSpaceDeath, recordSpaceDeath, deadSpaceIds,
  needsDeathForward, markDeathForwarded, SPACE_DEATHS_KEY,
  getDeathPending, hasPendingSpaceDeaths, pendingDeathDeliveries,
  setPurgePending, hasPendingSpacePurges, pendingSpacePurges,
  rememberClosedSpace, hideClosingSpace, closingSpaces, clearPurgePending, clearDeathPending, setDeathPending,
} = await import("../src/app/lib/space-death.ts");
const {
  isSpaceDeathMessage, applyIncomingSpaceDeath,
  isSpaceDeathAckMessage, applyIncomingSpaceDeathAck,
  broadcastSpaceDeath, flushSpaceDeaths, ackSpaceDeath, flushSpacePurges,
} = await import("../src/app/lib/space-death-sync.ts");
const { sendSpaceSync } = await import("../src/app/lib/spaces-api.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten: Gründer, Bevollmächtigter, Angreifer ────────────────────────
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

/** Ein Haus im lokalen Speicher — der Stand, gegen den geprüft wird. */
function putSpace({ spaceId, founderId, members = [] }) {
  store.set("aregoland_spaces", JSON.stringify([{
    id: spaceId, name: "Haus", description: "", template: "community", color: "blue",
    founderId, members, posts: [], channels: [], rooms: [], customRoles: [], tags: [],
    createdAt: "2026-01-01T00:00:00.000Z", visibility: "private", fsk: 18,
  }]));
}

const founder = await makeIdentity();
const delegate = await makeIdentity();
const attacker = await makeIdentity();
const member = await makeIdentity();
const SPACE = "space-1097";
const OTHER_SPACE = "space-fremd";
const T0 = Date.parse("2026-08-12T12:00:00.000Z");

// ── 1) Kanonische Form ───────────────────────────────────────────────────────
console.log("\n── Kanonische Form ──");
const base = { space_id: SPACE, founder_id: founder.deviceId, died_at: T0 };
ok(spaceDeathCanonical(base) === spaceDeathCanonical({ ...base }),
  "gleiche Aussage → gleiche Bytes");
ok(spaceDeathCanonical(base) !== spaceDeathCanonical({ ...base, died_at: T0 + 1 }),
  "anderer Zeitpunkt → andere Bytes");
ok(spaceDeathCanonical(base) !== spaceDeathCanonical({ ...base, space_id: OTHER_SPACE }),
  "anderes Haus → andere Bytes");
ok(spaceDeathCanonical(base) !== spaceDeathCanonical({ ...base, founder_id: attacker.deviceId }),
  "anderer Gründer → andere Bytes");
ok(spaceDeathCanonical(base).startsWith("space-death|"),
  "eigenes Präfix — keine Verwechslung mit den anderen Nachweisen derselben Kette");
{
  // Cross-Protocol: eine echte Unterschrift aus einem anderen Verfahren darf sich
  // nie als Todesnachricht umdeuten lassen. Das geht nur, wenn die Signier-Strings
  // verschieden sind — auch bei sonst gleichen Bestandteilen.
  const asGrant = roleGrantCanonical({
    space_id: SPACE, target_device_id: founder.deviceId, roles: [], granted_at: T0,
    founder_id: founder.deviceId,
  });
  ok(asGrant !== spaceDeathCanonical(base), "Rollen-Nachweis und Todesnachricht sind nie derselbe String");
}

// ── 2) Gründer-Nachweis ──────────────────────────────────────────────────────
console.log("\n── Nachweis ──");
await signAs(founder);
const death = await createSpaceDeath({ spaceId: SPACE, allowTouch: false, now: T0 });
ok(!!death, "Gründer kann die Todesnachricht unterschreiben");
ok(death.founder_id === founder.deviceId && death.space_id === SPACE && death.died_at === T0,
  "der Nachweis trägt Haus, Gründer und Zeitpunkt");
ok(await verifySpaceDeath(death, { spaceId: SPACE, founderId: founder.deviceId }),
  "echter Nachweis wird angenommen");
ok(!(await verifySpaceDeath(death, { spaceId: SPACE, founderId: attacker.deviceId })),
  "gegen einen anderen erwarteten Gründer → ab");
ok(!(await verifySpaceDeath(death, { spaceId: OTHER_SPACE, founderId: founder.deviceId })),
  "für ein anderes Haus → ab (kein Umhängen auf ein fremdes Haus)");
ok(!(await verifySpaceDeath(death, { spaceId: SPACE, founderId: undefined })),
  "ohne lokal bekannten Gründer → ab (fail-closed: kennen wir das Haus nicht, gibt es nichts zu töten)");
ok(!(await verifySpaceDeath({ ...death, died_at: T0 + 5000 }, { spaceId: SPACE, founderId: founder.deviceId })),
  "verbogener Zeitpunkt bricht die Unterschrift");
ok(!(await verifySpaceDeath({ ...death, space_id: OTHER_SPACE }, { spaceId: OTHER_SPACE, founderId: founder.deviceId })),
  "verbogene Haus-ID bricht die Unterschrift");
ok(!(await verifySpaceDeath({ ...death, account_signature: "" }, { spaceId: SPACE, founderId: founder.deviceId })),
  "ohne Unterschrift → ab");
ok(!(await verifySpaceDeath(undefined, { spaceId: SPACE, founderId: founder.deviceId })),
  "gar kein Nachweis → ab (unsigniert ist kein Tod)");
{
  // Der Angreifer schreibt die öffentlichen Teile des echten Nachweises ab und
  // hängt seine eigene Unterschrift dran — die Kette geht dann gegen SEINE
  // Geräte-ID auf, nicht gegen die des Gründers.
  await signAs(attacker);
  const forged = await createSpaceDeath({ spaceId: SPACE, allowTouch: false, now: T0 });
  ok(!(await verifySpaceDeath({ ...forged, founder_id: founder.deviceId }, { spaceId: SPACE, founderId: founder.deviceId })),
    "abgeschriebener Nachweis mit fremder Unterschrift → ab");
}

// ── 3) KEIN Vollmacht-Pfad: wer Rollen vergeben darf, darf nicht schließen ────
console.log("\n── Kein Vollmacht-Pfad ──");
await signAs(founder);
const delegation = await createRoleDelegation({
  spaceId: SPACE, delegateDeviceId: delegate.deviceId, allowTouch: false, now: T0,
});
ok(!!delegation && await verifyRoleDelegation(delegation, { spaceId: SPACE, founderId: founder.deviceId }),
  "der Gründer hat dem Bevollmächtigten eine gültige Rollen-Vollmacht ausgestellt");
await signAs(delegate);
const delegateDeath = await createSpaceDeath({ spaceId: SPACE, allowTouch: false, now: T0 });
ok(!(await verifySpaceDeath(delegateDeath, { spaceId: SPACE, founderId: founder.deviceId })),
  "der Bevollmächtigte kann das Haus NICHT schließen — Hausrecht hat allein der Gründer (P11)");

// ── 4) Toten-Buch ────────────────────────────────────────────────────────────
console.log("\n── Toten-Buch ──");
store.delete(SPACE_DEATHS_KEY);
ok(!isSpaceDead(SPACE), "vorher lebt das Haus");
ok(!isSpaceDead(undefined) && !isSpaceDead(""), "leere Haus-ID ist nie tot");
ok(recordSpaceDeath(death) === true, "der Nachweis wird eingetragen");
ok(isSpaceDead(SPACE), "danach ist das Haus tot");
ok(!isSpaceDead(OTHER_SPACE), "ein anderes Haus bleibt davon unberührt");
ok(getSpaceDeath(SPACE)?.account_signature === death.account_signature,
  "der Nachweis lässt sich zum Weiterreichen wieder herausholen");
ok(deadSpaceIds().join(",") === SPACE, "das Buch führt genau dieses eine Haus");
ok(recordSpaceDeath(death) === false, "ein zweiter Eintrag desselben Hauses ändert nichts (idempotent)");
ok(recordSpaceDeath({ ...death, died_at: T0 - 99999 }) === false,
  "auch ein anderer echter Nachweis überschreibt den Eintrag nicht (ein Haus stirbt einmal)");
ok(recordSpaceDeath({ v: 1, space_id: "x" }) === false, "unbrauchbare Form wird nicht eingetragen");
ok(needsDeathForward(SPACE), "der Tod steht zum Weitertragen an");
markDeathForwarded(SPACE);
ok(!needsDeathForward(SPACE), "nach dem Weitertragen genau einmal — nicht bei jedem App-Start erneut");
{
  // Der Merker überlebt die Speicher-Runde: ein anderer Tab (bzw. ein Neustart)
  // liest denselben Rohtext und darf keine zweite Verteil-Runde auslösen.
  const raw = store.get(SPACE_DEATHS_KEY);
  ok(typeof raw === "string" && raw.includes("forwardedAt"), "der Weitertrage-Merker liegt dauerhaft im Buch");
}
{
  // Defekter Inhalt darf kein Haus fälschlich tot melden.
  const good = store.get(SPACE_DEATHS_KEY);
  store.set(SPACE_DEATHS_KEY, "{kaputt");
  ok(!isSpaceDead(SPACE), "defektes Buch → kein Haus gilt als tot (leeres Buch statt Absturz)");
  store.set(SPACE_DEATHS_KEY, JSON.stringify({ [SPACE]: { death: { v: 1, space_id: OTHER_SPACE } } }));
  ok(!isSpaceDead(SPACE), "ein Eintrag, dessen Nachweis auf ein anderes Haus lautet, zählt nicht");
  store.set(SPACE_DEATHS_KEY, good);
  ok(isSpaceDead(SPACE), "der echte Eintrag steht danach wieder");
}

// ── 5) Empfang ───────────────────────────────────────────────────────────────
console.log("\n── Empfang ──");
ok(isSpaceDeathMessage({ kind: "space-death", space_id: SPACE, death }), "Todesnachricht wird erkannt");
ok(!isSpaceDeathMessage({ kind: "space-wake-pref", space_id: SPACE }), "eine andere Haus-Nachricht nicht");
ok(!isSpaceDeathMessage({ kind: "space-death", space_id: SPACE }), "ohne Nachweis keine Todesnachricht");

const msg = { kind: "space-death", space_id: SPACE, death };
{
  store.delete(SPACE_DEATHS_KEY);
  store.delete("aregoland_spaces"); // Haus unbekannt
  ok(!(await applyIncomingSpaceDeath(msg, SPACE, member.deviceId)),
    "unbekanntes Haus → nichts zu töten (ein Fremder kann keine Tode pflanzen)");
  ok(!isSpaceDead(SPACE), "und es steht auch nichts im Buch");
}
{
  // Falscher Gründer: das Gerät hält jemand anderen für den Gründer (z.B. nach
  // einer Übergabe) — der abgelöste Gründer kann das Haus nicht mehr schließen.
  store.delete(SPACE_DEATHS_KEY);
  putSpace({ spaceId: SPACE, founderId: member.deviceId, members: [{ deviceId: member.deviceId }] });
  ok(!(await applyIncomingSpaceDeath(msg, SPACE, member.deviceId)),
    "Nachweis eines anderen als des lokal bekannten Gründers → ab");
  ok(!isSpaceDead(SPACE), "das Haus lebt weiter");
}
{
  // Der Umschlag bestimmt das Haus, nicht der Rumpf.
  store.delete(SPACE_DEATHS_KEY);
  putSpace({ spaceId: SPACE, founderId: founder.deviceId, members: [{ deviceId: member.deviceId }] });
  ok(!(await applyIncomingSpaceDeath(msg, OTHER_SPACE, member.deviceId)),
    "Haus aus dem Umschlag ≠ Haus im Rumpf → ab");
  ok(!isSpaceDead(SPACE) && !isSpaceDead(OTHER_SPACE), "beide Häuser bleiben unberührt");
}
{
  // Der echte Fall.
  store.delete(SPACE_DEATHS_KEY);
  putSpace({ spaceId: SPACE, founderId: founder.deviceId, members: [{ deviceId: member.deviceId }, { deviceId: founder.deviceId }] });
  ok(await applyIncomingSpaceDeath(msg, SPACE, member.deviceId), "echte Todesnachricht wird angenommen");
  ok(isSpaceDead(SPACE), "das Haus ist tot");
  const stillThere = JSON.parse(store.get("aregoland_spaces")).find((s) => s.id === SPACE);
  ok(!!stillThere, "das Haus bleibt auf dem Gerät STEHEN — was hier liegt, bleibt lesbar (P11)");
  ok(!needsDeathForward(SPACE), "der Empfänger hat genau einmal weitergetragen");
  ok(!(await applyIncomingSpaceDeath(msg, SPACE, member.deviceId)), "ein zweiter Eingang ändert nichts");
}

// ── 6) Sende-Sperre (der eine Chokepoint) ────────────────────────────────────
console.log("\n── Sende-Sperre ──");
{
  // Ohne libsignal-Session kommt `sendSpaceSync` bis zur Verschlüsselung und
  // liefert `no_session`. Genau daran hängt die Aussage: `rejected` heißt „die
  // Todes-Sperre hat abgefangen", `no_session` heißt „durchgelassen".
  const live = await sendSpaceSync(member.deviceId, { space_id: OTHER_SPACE, kind: "irgendwas" });
  ok(live.ok === false && live.reason === "no_session",
    "ein lebendes Haus läuft durch die Sperre hindurch (bis zur Verschlüsselung)");
  const dead = await sendSpaceSync(member.deviceId, { space_id: SPACE, kind: "irgendwas" });
  ok(dead.ok === false && dead.reason === "rejected",
    "aus einem toten Haus geht NICHTS mehr hinaus");
  const deathOut = await sendSpaceSync(member.deviceId, { space_id: SPACE, kind: "space-death" }, { allowDead: true });
  ok(deathOut.ok === false && deathOut.reason === "no_session",
    "nur die Todesnachricht selbst kommt noch durch (allowDead)");
}

// ── 6b) Zustell-Outbox: der Tod wird GEHALTEN, nicht zugerufen (1213) ────────
//
// Der Befund: Aras schloss sein Haus, beim beigetretenen Konto stand es
// unverändert in der Liste. Grund war nicht der Nachweis (der stimmte), sondern
// die Zustellung — ein einziger Zuruf in die Sekunde des Löschens. Der Server
// puffert für Offline-Empfänger NICHTS (379a: „Empfänger offline heißt: Sender
// hält lokal und versucht später erneut"), das Ergebnis des Sendens wurde
// weggeworfen, und der Weitertrage-Merker stand schon VOR dem Versuch. Wer in
// dem Moment nicht verbunden war, erfuhr es nie.
//
// Diese Prüfungen halten die Gegenrichtung fest: jeder Empfänger bleibt in der
// Outbox stehen, bis er SELBST quittiert.
console.log("\n── Zustell-Outbox ──");
ok(isSpaceDeathAckMessage({ kind: "space-death-ack", space_id: SPACE }), "Empfangs-Quittung wird erkannt");
ok(!isSpaceDeathAckMessage({ kind: "space-death", space_id: SPACE, death }), "die Todesnachricht selbst ist keine Quittung");
ok(!isSpaceDeathAckMessage({ kind: "space-death-ack" }), "ohne Haus-ID keine Quittung");

{
  // Der Gründer schließt — beide Mitglieder sind offline (in dieser Umgebung
  // gibt es gar keine libsignal-Sitzung, jedes Senden scheitert also).
  store.delete(SPACE_DEATHS_KEY);
  await signAs(founder);
  const members = [
    { deviceId: founder.deviceId }, { deviceId: member.deviceId },
    { deviceId: delegate.deviceId }, { deviceId: "aregoland" },
  ];
  putSpace({ spaceId: SPACE, founderId: founder.deviceId, members });
  recordSpaceDeath(death);
  await broadcastSpaceDeath({ death, members, myDeviceId: founder.deviceId });

  const pending = getDeathPending(SPACE);
  ok(pending.includes(member.deviceId) && pending.includes(delegate.deviceId),
    "beim Schließen wandern die Mitglieder in die Outbox — auch die, die gerade offline sind");
  ok(!pending.includes(founder.deviceId), "sich selbst schuldet der Gründer nichts");
  ok(!pending.includes("aregoland"), "der Systemeintrag ist kein Empfänger");
  ok(hasPendingSpaceDeaths() && pendingDeathDeliveries().length === 1,
    "der Wiederhol-Takt findet die offene Zustellung");

  // DER KERN: eine Runde, die niemanden erreicht, räumt nichts ab.
  await flushSpaceDeaths();
  ok(getDeathPending(SPACE).length === 2,
    "ein Versuch ohne Quittung lässt die Outbox stehen (kein stilles Abhaken)");

  // Neustart-Probe: das Buch wird aus dem Rohtext neu gelesen. Die Reinigung in
  // `loadRecords` baut jeden Eintrag NEU auf — trägt sie die Outbox nicht mit,
  // ist sie beim nächsten App-Start weg und der Tod wieder ein Einmal-Zuruf.
  {
    const raw = store.get(SPACE_DEATHS_KEY);
    store.set(SPACE_DEATHS_KEY, "{}");
    isSpaceDead(SPACE); // Zwischenspeicher verwerfen
    store.set(SPACE_DEATHS_KEY, raw);
    ok(getDeathPending(SPACE).length === 2, "die Outbox überlebt den App-Start (liegt dauerhaft im Buch)");
  }

  // Quittungen streichen — genau den, der quittiert hat.
  applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, member.deviceId);
  ok(!getDeathPending(SPACE).includes(member.deviceId) && getDeathPending(SPACE).includes(delegate.deviceId),
    "die Quittung streicht den Quittierenden — und nur ihn");
  applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: OTHER_SPACE }, SPACE, delegate.deviceId);
  ok(getDeathPending(SPACE).includes(delegate.deviceId), "eine Quittung für ein anderes Haus zählt nicht");
  applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, "");
  ok(getDeathPending(SPACE).includes(delegate.deviceId),
    "ohne beglaubigten Absender wird niemand gestrichen (S17: der Umschlag sagt, wer quittiert)");
  applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, attacker.deviceId);
  ok(getDeathPending(SPACE).includes(delegate.deviceId),
    "ein Fremder kann kein anderes Mitglied aus der Wiederhol-Liste streichen");
  applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, delegate.deviceId);
  ok(getDeathPending(SPACE).length === 0 && !hasPendingSpaceDeaths(),
    "haben alle quittiert, ist die Outbox leer und der Takt ruht");
}

{
  // Der Gründer räumt sein Haus unmittelbar nach dem Schließen lokal weg — wenn
  // die Quittungen eintreffen, KENNT er das Haus also gar nicht mehr. Eine
  // Quittung, die einen bekannten Haus-Stand voraussetzte, käme bei ihm nie an,
  // und seine Outbox liefe für immer weiter. Sie darf allein am Toten-Buch
  // hängen.
  store.delete(SPACE_DEATHS_KEY);
  store.delete("aregoland_spaces"); // Haus lokal weggeräumt
  recordSpaceDeath(death);
  await broadcastSpaceDeath({
    death,
    members: [{ deviceId: member.deviceId }, { deviceId: delegate.deviceId }],
    myDeviceId: founder.deviceId,
  });
  ok(getDeathPending(SPACE).length === 2, "die Outbox steht, obwohl das Haus lokal schon weg ist");
  applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, member.deviceId);
  applyIncomingSpaceDeathAck({ kind: "space-death-ack", space_id: SPACE }, SPACE, delegate.deviceId);
  ok(!hasPendingSpaceDeaths(),
    "und die Quittungen räumen sie — ohne dass der Gründer das Haus noch kennt");
}

{
  // Die Quittung muss aus einem TOTEN Haus hinausdürfen — sonst finge die
  // Sende-Sperre genau die Nachricht ab, die den Absender aufhören lässt, und
  // seine Outbox liefe für immer weiter. `no_session` heißt hier „durchgelassen"
  // (bis zur Verschlüsselung gekommen), `rejected` hieße „abgefangen".
  await signAs(member);
  const out = await ackSpaceDeath(founder.deviceId, SPACE);
  ok(out?.ok === false && out.reason === "no_session",
    "die Quittung kommt durch die Sende-Sperre des toten Hauses (allowDead)");
  ok((await ackSpaceDeath("", SPACE)) === null && (await ackSpaceDeath(founder.deviceId, "")) === null,
    "ohne Gegenüber oder ohne Haus wird nichts quittiert");
}

{
  // Weg 2: ein Mitglied lernt den Tod und hält ihn seinerseits für die übrigen —
  // aus dem einen Sender werden viele, und jeder hält durch. Ohne das stirbt die
  // Kette an dem Mitglied, das beim Weitertragen gerade offline war.
  store.delete(SPACE_DEATHS_KEY);
  await signAs(member);
  putSpace({
    spaceId: SPACE, founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId }, { deviceId: member.deviceId },
      { deviceId: delegate.deviceId }, { deviceId: attacker.deviceId },
    ],
  });
  ok(await applyIncomingSpaceDeath(msg, SPACE, member.deviceId, founder.deviceId),
    "das Mitglied nimmt die Todesnachricht des Gründers an");
  const p = getDeathPending(SPACE);
  ok(p.includes(delegate.deviceId) && p.includes(attacker.deviceId),
    "und hält sie für die übrigen Mitglieder, bis die quittieren");
  ok(!p.includes(founder.deviceId), "nicht zurück an den Absender — der weiß es");
  ok(!p.includes(member.deviceId), "und nicht an sich selbst");
  ok(!(await applyIncomingSpaceDeath(msg, SPACE, member.deviceId, founder.deviceId)),
    "ein zweiter Eingang lernt nichts Neues");
  ok(getDeathPending(SPACE).length === 2,
    "und setzt die eigene Outbox nicht zurück (sonst begänne jede Runde von vorn)");
}

// ── 6c) The server teardown is held too (2096) ──────────────────────────────
//
// The teardown shuts `space-meta:`, `space-chat:` and the call line for
// everybody (1535). That makes it the safe state for a member the death cannot
// reach, and it was sent exactly once, with its answer discarded. A founder
// who closed offline left a live space at the server.
console.log("\n── Held server teardown ──");
{
  const purgeCalls = [];
  let answer = { throws: true };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/purge")) {
      purgeCalls.push(JSON.parse(init.body));
      if (answer.throws) throw new TypeError("offline");
      return { ok: answer.status === 200, status: answer.status, json: async () => ({}) };
    }
    throw new TypeError("offline");
  };
  try {
    store.delete(SPACE_DEATHS_KEY);
    await signAs(founder);
    recordSpaceDeath(death);
    setPurgePending(SPACE);
    ok(hasPendingSpacePurges() && pendingSpacePurges().join() === SPACE, "the close marks the teardown as owed");

    let res = await flushSpacePurges({ onlySpaceId: SPACE, interactive: true });
    ok(purgeCalls.length === 1 && res.get(SPACE) === "retry", "offline at the close: one attempt, outcome `retry`");
    ok(hasPendingSpacePurges(), "and the teardown stays owed instead of being forgotten");
    ok(purgeCalls[0].gruender_id === founder.deviceId && !!purgeCalls[0].signature,
      "the attempt is signed by the founder");

    {
      const raw = store.get(SPACE_DEATHS_KEY);
      store.set(SPACE_DEATHS_KEY, "{}");
      hasPendingSpacePurges();
      store.set(SPACE_DEATHS_KEY, raw);
      ok(hasPendingSpacePurges(), "the marker survives the app start (the cleanup pass carries it)");
    }

    for (const [status, word, cleared] of [[500, "retry", false], [401, "retry", false], [403, "refused", true]]) {
      store.delete(SPACE_DEATHS_KEY);
      recordSpaceDeath(death);
      setPurgePending(SPACE);
      answer = { status };
      res = await flushSpacePurges();
      ok(res.get(SPACE) === word && hasPendingSpacePurges() === !cleared,
        `answer ${status} → ${word}, ${cleared ? "the trying ends" : "still owed"}`);
    }
    for (const status of [200, 404]) {
      store.delete(SPACE_DEATHS_KEY);
      recordSpaceDeath(death);
      setPurgePending(SPACE);
      answer = { status };
      res = await flushSpacePurges();
      ok(res.get(SPACE) === "done" && !hasPendingSpacePurges(),
        `answer ${status} → done, nothing owed any more`);
    }
    const before = purgeCalls.length;
    await flushSpacePurges();
    ok(purgeCalls.length === before, "nothing owed: the tick sends nothing");

    // A touch account: the background tick must not raise a fingerprint dialog.
    store.delete(SPACE_DEATHS_KEY);
    recordSpaceDeath(death);
    setPurgePending(SPACE);
    const idRaw = store.get("aregoland_identity");
    store.set("aregoland_identity", JSON.stringify({ ...JSON.parse(idRaw), keyType: "webauthn", credentialId: "c" }));
    const n = purgeCalls.length;
    await flushSpacePurges();
    ok(purgeCalls.length === n && hasPendingSpacePurges(),
      "touch account: the tick signs nothing, and the marker stays standing");
    store.set("aregoland_identity", idRaw);

    // Only a founder's own close is held.
    store.delete(SPACE_DEATHS_KEY);
    recordSpaceDeath(death);
    setPurgePending(SPACE);
    await signAs(member);
    const m = purgeCalls.length;
    await flushSpacePurges();
    ok(purgeCalls.length === m && !hasPendingSpacePurges(), "a device that is not the founder tears nothing down, and drops the marker");
  } finally {
    globalThis.fetch = realFetch;
    store.delete(SPACE_DEATHS_KEY);
  }
}

// ── 6d) The founder's row for a close that is not over yet (2096, 0.1.90) ───
console.log("\n── Closing row ──");
{
  store.delete(SPACE_DEATHS_KEY);
  recordSpaceDeath(death);
  setDeathPending(SPACE, [member.deviceId, delegate.deviceId]);
  setPurgePending(SPACE);
  rememberClosedSpace(SPACE, "  Familie Berg  ", 2);
  let rows = closingSpaces(founder.deviceId);
  ok(rows.length === 1 && rows[0].name === "Familie Berg" && rows[0].listIndex === 2,
    "the founder's list has the row, with the kept name and its spot");
  ok(rows[0].delivering && rows[0].teardownOwed, "both halves are open");
  ok(!Object.values(rows[0]).some((v) => Array.isArray(v)) && !("pending" in rows[0]),
    "the row carries no member list and no count (P9: nothing about other people)");
  ok(closingSpaces(member.deviceId).length === 0, "on anybody else's device there is no row: it is the founder's Sendung");
  {
    const raw = store.get(SPACE_DEATHS_KEY);
    store.set(SPACE_DEATHS_KEY, "{}");
    closingSpaces(founder.deviceId);
    store.set(SPACE_DEATHS_KEY, raw);
    ok(closingSpaces(founder.deviceId)[0]?.name === "Familie Berg", "name and spot survive the app start");
  }
  clearDeathPending(SPACE, [member.deviceId, delegate.deviceId]);
  rows = closingSpaces(founder.deviceId);
  ok(rows.length === 1 && !rows[0].delivering && rows[0].teardownOwed,
    "all members acknowledged but the teardown is owed: the row stays");
  clearPurgePending(SPACE);
  ok(closingSpaces(founder.deviceId).length === 0, "outbox empty AND teardown done: the row goes by itself");

  store.delete(SPACE_DEATHS_KEY);
  recordSpaceDeath(death);
  setDeathPending(SPACE, [member.deviceId]);
  hideClosingSpace(SPACE);
  ok(closingSpaces(founder.deviceId).length === 0, "„Aus meiner Liste entfernen“ hides the row");
  ok(getDeathPending(SPACE).join() === member.deviceId, "and stops nothing: the member is still in the outbox");
  store.delete(SPACE_DEATHS_KEY);
}

// ── 7) Die Sperren an den Wegen ohne `sendSpaceSync` ─────────────────────────
// Chat-Raum, Meta-Raum, Anruf, Weck-Ruf, Schreib-Weg, Empfangs-Trichter und die
// Beitritts-Wege laufen NICHT über den einen Chokepoint. Fällt eine dieser
// Sperren heraus, lebt das Haus an genau dieser Stelle weiter — ohne dass
// irgendetwas rot würde. Darum hier als Quell-Prüfung.
console.log("\n── Sperren an den Wegen ──");
// 2373c: this section used to read the raw files with regexes, and a `// ` in
// front of a lock kept the wording and the check green (measured: the locks on
// connect, wake and inbox). Now every file is read with its comments blanked
// (`code`), every dead-house lock is asked for in its FORM — a live
// `if (isSpaceDead(<id>)) <leave>` inside the function that owns it — and the
// three that can be run are driven: the chat line, the meta line and the
// wake-up call, each against a dead house AND (counter-probe) a living one.
{
  const { ts, parse, findAll, calleeName, alwaysExits, isLive, isConstant, constantValue, shadowedLocally, lineOf, cut, drive, importsFor, code } =
    await import("./harness/source-reader.mjs");
  const src = (rel) => code(rel);
  const isFn = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);
  const strip = (e) => { while (e && (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e))) e = e.expression; return e; };
  const conjuncts = (e) => {
    e = strip(e);
    return ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      ? [...conjuncts(e.left), ...conjuncts(e.right)] : [e];
  };
  // Local helper (not in the shared reader): the live dead-house locks of the
  // form `if ([… &&] isSpaceDead(<arg>)) <leave>` under `root`. Each counts only
  // if it stands on a path that runs in its own function, no conjunct is a
  // constant false, and `isSpaceDead` is not shadowed there.
  const deadLocks = (rel, root, arg) => {
    const sf = parse(rel);
    return findAll(root ?? sf, (n) => {
      if (!ts.isIfStatement(n) || !alwaysExits(n.thenStatement)) return false;
      const parts = conjuncts(n.expression);
      const call = parts.find((c) => ts.isCallExpression(c) && calleeName(c) === "isSpaceDead"
        && c.arguments[0]?.getText().replace(/\s+/g, "") === arg);
      if (!call || shadowedLocally("isSpaceDead", call, sf)) return false;
      // `if (false && isSpaceDead(x))` keeps the call and never leaves.
      if (parts.some((c) => isConstant(c) && !constantValue(c))) return false;
      let fn = n.parent;
      while (fn && !isFn(fn)) fn = fn.parent;
      return isLive(n, fn ?? sf);
    });
  };
  // The function a `const name = useCallback(fn, …)` or `const name = fn` holds.
  const screenFn = (name) => {
    const d = findAll(parse("src/app/components/SpacesScreen.tsx"), (n) => ts.isVariableDeclaration(n) && n.name.getText() === name)[0];
    let init = d?.initializer;
    if (init && ts.isCallExpression(init)) init = init.arguments[0];
    return init && isFn(init) ? init : null;
  };
  const SCREEN = "src/app/components/SpacesScreen.tsx";
  for (const [name, arg, msg] of [
    ["connectToChannel", "channel.spaceId", "Chat-Raum: ein totes Haus wird gar nicht erst betreten"],
    ["connectSpaceMeta", "spaceId", "Meta-Raum: kein Versions-Abgleich mehr"],
    ["handleJoinSpaceCall", "selectedSpace.id", "Anruf: kein Beitreten in einem toten Haus"],
    ["persistSpace", "updated.id", "Schreib-Weg: in einem toten Haus wird nichts mehr geändert"],
    ["handleOpenChannel", "channel.spaceId", "Kanal öffnen: auch nicht über einen Deep-Link"],
  ]) {
    const fn = screenFn(name);
    const locks = fn ? deadLocks(SCREEN, fn, arg) : [];
    // Only the function's OWN statements: a lock inside a nested callback does not guard it.
    ok(locks.some((l) => { let p = l.parent; while (p && !isFn(p)) p = p.parent; return p === fn; }),
      `${msg} (live \`if (isSpaceDead(${arg})) return\` in ${name})`);
  }

  // Driven: the chat line and the meta line are cut out of the screen and run
  // with the real `isSpaceDead`; everything else they touch is a recording
  // stub. A dead house must not reach `keepSocketOpen` (no line is opened); a
  // living one must (counter-probe: the cut function really runs that far).
  recordSpaceDeath(death);
  ok(isSpaceDead(SPACE) && !isSpaceDead(OTHER_SPACE), "7-0 stage: SPACE is dead, OTHER_SPACE lives");
  const { isSpaceDead: realIsDead } = await importsFor(SCREEN, ["isSpaceDead"]);
  const opensLine = (name, argFor) => {
    const fn = screenFn(name);
    if (!fn) return () => null;
    const text = cut(SCREEN, (n) => n === fn).text;
    return (spaceId) => {
      const run = drive(text, { isSpaceDead: realIsDead }, { name: SCREEN });
      try { run.value(argFor(spaceId)); } catch { /* a stub further down may not fit — what was touched before counts */ }
      return run.log.some((e) => e.call && e.name === "keepSocketOpen");
    };
  };
  const chat = opensLine("connectToChannel", (spaceId) => ({ id: "ch1", spaceId, name: "Allgemein" }));
  const meta = opensLine("connectSpaceMeta", (spaceId) => spaceId);
  ok(chat(SPACE) === false, "7a driven: the chat line of a dead house is not opened");
  ok(chat(OTHER_SPACE) === true, "7b counter-probe: the chat line of a living house is opened");
  ok(meta(SPACE) === false, "7c driven: the meta line of a dead house is not opened");
  ok(meta(OTHER_SPACE) === true, "7d counter-probe: the meta line of a living house is opened");

  // Driven: the wake-up call. The real `wakeSpaceMembers` is cut out of its
  // module with its real selection (`selectSpaceWakeTargets`) and the real
  // `isSpaceDead`; the push itself (`sendWakeup`) is the recorder.
  {
    const WAKE = "src/app/lib/space-wake.ts";
    const { selectSpaceWakeTargets } = await import("../src/app/lib/space-wake.ts");
    const realWake = await importsFor(WAKE, ["isSpaceDead"]);
    const wakeCut = cut(WAKE, "wakeSpaceMembers");
    const woken = (spaceId) => {
      const sent = [];
      const run = drive(wakeCut.text, {
        ...realWake,
        selectSpaceWakeTargets,
        getSigningKey: () => "signing-key",
        readCursors: () => ({}),
        writeCursor: () => {},
        freeSpaceWakeSlots: () => 2,
        sendWakeup: (...a) => { sent.push(a[2]); return Promise.resolve(); },
      }, { strict: true, name: WAKE });
      run.value({ deviceId: "me-wake", publicKeyJwk: {} }, { id: spaceId, members: [] }, { important: ["x9"] });
      return sent;
    };
    ok(!!wakeCut.node, "7e wakeSpaceMembers is cut out of space-wake.ts");
    if (wakeCut.node) {
      ok(woken(SPACE).length === 0, "Weck-Ruf: ein totes Haus weckt niemanden mehr");
      ok(woken(OTHER_SPACE).join() === "x9", "7f counter-probe: a living house does wake (the driven path reaches the push)");
    }
  }
  store.delete(SPACE_DEATHS_KEY);

  const screen = src(SCREEN);
  const after = (anchor, chars = 700) => {
    const i = screen.indexOf(anchor);
    return i < 0 ? "" : screen.slice(i, i + chars);
  };
  ok(/createSpaceDeath\(/.test(after("const handleDeleteSpace = ")) && /if \(!death\)/.test(after("const handleDeleteSpace = ")),
    "Löschen unterschreibt — und bricht ab, wenn die Unterschrift scheitert");
  ok(/broadcastSpaceDeath\(/.test(after("const handleDeleteSpace = ", 1400)),
    "Löschen verteilt den Tod an die Mitglieder");
  ok(/setPurgePending\(id\)[\s\S]{0,80}flushSpacePurges\(/.test(after("const handleDeleteSpace = ", 3000)),
    "closing marks the server teardown as owed BEFORE the first attempt (2096)");
  ok(!screen.includes("purgeSpaceOnServer("),
    "the screen no longer sends the teardown past the held path");
  ok(/rememberClosedSpace\(id, space\.name/.test(after("const handleDeleteSpace = ", 2000)),
    "closing keeps name and spot for the founder's row (0.1.90), before the local clearing takes the record");
  ok(/renderClosingRow\(entry\.closing\)/.test(screen) && screen.includes("SPACE_DEATHS_CHANGED_EVENT"),
    "the list renders the closing rows and follows the death book");
  ok(screen.includes("SPACE_DIED_EVENT"),
    "eine eintreffende Todesnachricht reißt offene Verbindungen ab");
  ok(deadLocks(SCREEN, null, "payload.spaceId").length > 0 && deadLocks(SCREEN, null, "data.spaceId").length > 0,
    "Einladung (QR und Kurzcode): ein totes Haus wird nicht neu angelegt — alte Codes überleben das Schliessen");

  const INBOX = "src/app/hooks/use-inbox-listener.ts";
  const inbox = src(INBOX);
  ok(/isSpaceDeathMessage\(payload\)/.test(inbox) && deadLocks(INBOX, null, "encSpaceId").length > 0,
    "Empfangs-Trichter: Todesnachricht durch, alles andere gesperrt");
  ok(/answerWithSpaceDeath\(/.test(inbox),
    "wer noch sendet, bekommt die Todesnachricht als Antwort");
  ok(deadLocks(INBOX, null, "reqSpaceId").length > 0, "Beitritts-Anfrage in ein totes Haus wird nicht angezeigt");
  ok(deadLocks(INBOX, null, "msg.space_id").length >= 3,
    "Beitritts-Zusage legt ein totes Haus nicht neu an (and the sync request and the full-sync apply keep their locks)");

  // Sicherung/Auskunft: läge das Toten-Buch nicht in der Sicherung, brächte ein
  // Rückspielen die toten Häuser als LEBENDIG zurück (`aregoland_spaces` ist ja
  // drin) — der Tod ginge beim Gerätewechsel verloren.
  ok(src("src/app/lib/cloud-backup-engine.ts").includes("aregoland_space_deaths"),
    "das Toten-Buch liegt in der Sicherung (sonst leben die Häuser nach dem Rückspielen wieder)");
  ok(src("src/app/lib/gdpr-export.ts").includes("aregoland_space_deaths"),
    "das Toten-Buch steht in der Daten-Auskunft");

  // 1213: Die Outbox ist nur so viel wert wie das, was sie abarbeitet.
  ok(/isSpaceDead\(expectedSpaceId\)\) \{\s*\n\s*void ackSpaceDeath/.test(src("src/app/lib/space-death-sync.ts")),
    "ein schon bekannter Tod wird TROTZDEM quittiert — sonst sendet der Absender ewig weiter");
  {
    const app = src("src/app/App.tsx");
    ok(/hasPendingSpaceDeaths\(\)/.test(app) && /flushSpaceDeaths\(\)/.test(app),
      "der Backoff-Takt arbeitet die offenen Todes-Zustellungen ab (ohne ihn liegt die Outbox nur herum)");
    ok(/hasPendingSpacePurges\(\)/.test(app) && /flushSpacePurges\(\)/.test(app),
      "the backoff tick retries the owed server teardown (2096)");
  }
  ok(!src("src/app/lib/space-purge.ts").includes("aregoland_space_deaths"),
    "das lokale Aufräumen rührt das Toten-Buch nicht an — der Gründer räumt gleich nach dem Schließen auf und verlöre sonst genau die Outbox, die er eben gefüllt hat");

  const api = src("src/app/lib/spaces-api.ts");
  // Der Ausschnitt einer Funktion von ihrem Kopf bis zu ihrem ersten `await
  // fetch(` — genau dort muss die Sperre stehen, sonst ginge die Anfrage
  // trotzdem raus. Zwei Gründe für den Ausschnitt statt einer Suche über die
  // ganze Datei:
  //   • Verankerung: `registerPublicSpace` und `sendJoinRequest` prüfen beide
  //     dieselbe `data.space_id`. Über die ganze Datei gesucht, deckt EIN
  //     Treffer beide Zusicherungen ab — fiele eine der beiden Sperren heraus,
  //     bliebe der Test grün. Genau das, wogegen er gebaut ist.
  //   • Haltbarkeit: geprüft wird „Sperre + sofortiges Return VOR dem Absenden",
  //     nicht die Antwortform. 1165e hat `sendJoinRequest` von `false` auf ein
  //     Grund-Objekt umgestellt (**P14**) — die Sperre stand unverändert da, der
  //     Test war trotzdem rot und stoppte den Deploy. Die Sperre ist die Aussage,
  //     nicht ihr Rückgabewert.
  // Findet der Anker nichts (Funktion umbenannt/entfernt), ist der Ausschnitt
  // leer und die Prüfung schlägt fehl — fail-closed statt still grün.
  const vorDemSenden = (kopf) => {
    const i = api.indexOf(kopf);
    if (i < 0) return "";
    const f = api.indexOf("await fetch(", i);
    return f < 0 ? "" : api.slice(i, f);
  };
  ok(/isSpaceDead\(data\.space_id\)\) return /.test(vorDemSenden("export async function registerPublicSpace(")),
    "Verzeichnis: ein totes Haus wird nicht neu eingetragen");
  ok(/isSpaceDead\(spaceId\)\) return /.test(vorDemSenden("export async function requestSpaceSync(")),
    "aus einem toten Haus wird nichts nachgefordert");
  ok(/isSpaceDead\(data\.space_id\)\) return /.test(vorDemSenden("export async function sendJoinRequest(")),
    "Beitritts-Anfrage an ein totes Haus geht gar nicht erst raus");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
