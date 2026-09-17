// Netz für die Konto-Schlüssel-Nachfolge (1843, Card `4 Menschen Modul.md` 4.118).
//
// Ein entferntes Gerät behält den privaten Konto-Schlüssel. Der Wechsel beim
// Entfernen macht den alten Schlüssel zu einem ABGELÖSTEN — und ein abgelöster
// weist niemanden mehr aus, egal wie frisch die Aussage datiert ist.
//
// Abgesichert:
//   1. Die Nachfolge-Aussage trägt nur mit BEIDEN Unterschriften; ein fremder
//      Nachfolger ohne dessen Unterschrift geht nicht auf.
//   2. Nach dem Lernen ist K1 abgelöst: eine Beglaubigung über K1 weist nicht
//      mehr aus (auch jetzt datiert), die aufbewahrten Haus-Aussagen gehen
//      weiter auf (benannte Restfläche).
//   3. Gabelung: zwei Nachfolger → gegen den verankerten Schlüssel zählt keiner.
//   4. Auf der Platte liegt der Beleg: eine ausgedachte Aussage löst nichts ab,
//      eine echte überlebt den Neustart.
//   5. Über den Topf holt „ältester gewinnt" keinen abgelösten Schlüssel zurück,
//      übernimmt keinen Nachfolger und läuft mit einem alten Schlüssel in
//      keinen fremden zusammen; ein junger läuft zusammen und schreibt dabei
//      eine `merge`-Aussage.
//   6. Der Handschlag übernimmt den Nachfolger; zwei ehrliche Nachfolger laufen
//      auf beiden Seiten auf DENSELBEN zusammen.
//   7. Der Wechsel beim Entfernen: neuer Schlüssel, Kette, alter abgelöst.
//
// Läuft als:  npx tsx tests/account-key-lineage.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const lineage = await import("../src/app/lib/account-key-lineage.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const syncEngine = await import("../src/app/lib/sync-engine.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } =
  await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
const LINEAGE_KEY = "aregoland_account_key_lineage";
const ACCOUNT_KEY = "aregoland_account_key";
const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const newPair = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());

async function makeDevice(accountPub) {
  const device = await newPair();
  const deviceId = await deriveDeviceIdFromJwk(device.publicKeyJwk);
  const accountKeyCert = await signData({ privateKeyJwk: device.privateKeyJwk }, CERT_DOMAIN + canonicalPub(accountPub));
  return { deviceId, device, accountKeyCert };
}

/** Ein Neustart dieses Geräts: Sitzungs-Stand weg, Platte bleibt. */
function restart() { lineage.resetAccountKeyLineageForTests(); }
/** Ein anderes Gerät: Platte UND Sitzung leer. */
function freshDevice() { store.clear(); restart(); }

// ── 1. Die Aussage ───────────────────────────────────────────────────────────
const K1 = await newPair();
const K2 = await newPair();
const K3 = await newPair();
const J = await newPair();

const s12 = await lineage.createAccountKeySuccession("rotate", K1, K2);
ok(!!s12 && await lineage.verifyAccountKeySuccession(s12), "1: K1 → K2 mit beiden Unterschriften geht auf");
ok(!(await lineage.verifyAccountKeySuccession({ ...s12, at: "2020-01-01T00:00:00.000Z" })), "1: verändertes Datum bricht die Aussage");
{
  // Wer K1 hält, erklärt einen FREMDEN Schlüssel zum Nachfolger — ohne dessen Unterschrift.
  const forged = await lineage.createAccountKeySuccession("rotate", K1, K3);
  const stolenNext = { ...forged, next: J.publicKeyJwk };
  ok(!(await lineage.verifyAccountKeySuccession(stolenNext)), "1: fremder Nachfolger ohne seine Unterschrift geht nicht auf");
  const onlyPrev = { ...forged, nextSig: forged.prevSig };
  ok(!(await lineage.verifyAccountKeySuccession(onlyPrev)), "1: prevSig an Stelle von nextSig geht nicht auf");
}
ok((await lineage.createAccountKeySuccession("rotate", K1, K1)) === null, "1: ein Schlüssel ist nicht sein eigener Nachfolger");

// ── 2. Abgelöst ──────────────────────────────────────────────────────────────
freshDevice();
const M = await makeDevice(K1.publicKeyJwk);
const R = await makeDevice(K1.publicKeyJwk);
const payload = "haus-geraete-beweis|jetzt|" + new Date().toISOString();
const rSig = await signData({ privateKeyJwk: K1.privateKeyJwk }, payload);
const chainArgs = {
  senderDeviceId: M.deviceId,
  identityPublicKeyJwk: M.device.publicKeyJwk,
  accountKeyJwk: K1.publicKeyJwk,
  accountKeyCert: M.accountKeyCert,
  payload,
  accountSignature: rSig,
};
ok(await cert.verifyAccountKeyChain(chainArgs), "2: vor dem Lernen: R unterschreibt mit K1 für M — geht auf (der Befund aus 1843b)");
ok(!(await lineage.isAccountKeyRetired(K1.publicKeyJwk)), "2: vor dem Lernen ist K1 nicht abgelöst");
ok((await lineage.absorbAccountKeySuccessions([s12], "leitung")) === 1, "2: K1 → K2 gelernt");
ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "2: K1 ist abgelöst");
ok(!(await lineage.isAccountKeyRetired(K2.publicKeyJwk)), "2: K2 ist nicht abgelöst");
ok(!(await cert.verifyAccountKeyChain(chainArgs)), "2: jetzt datierte K1-Aussage für M weist nicht mehr aus");
ok(!(await cert.verifyAccountKeyCertificate({ deviceId: R.deviceId, identityPublicKeyJwk: R.device.publicKeyJwk, accountKeyJwk: K1.publicKeyJwk, accountKeyCert: R.accountKeyCert })), "2: R's eigene Beglaubigung über K1 weist nicht mehr aus");
{
  const later = "haus-geraete-beweis|jetzt|" + new Date(Date.now() + 60_000).toISOString();
  const sig = await signData({ privateKeyJwk: K1.privateKeyJwk }, later);
  ok(!(await cert.verifyAccountKeyChain({ ...chainArgs, payload: later, accountSignature: sig })), "2: auch neu datiert nicht");
}
ok(await cert.verifyStoredAccountKeyChain(chainArgs), "2: aufbewahrte Haus-Aussage über K1 geht weiter auf (benannte Restfläche)");
ok((await lineage.absorbAccountKeySuccessions([s12], "leitung")) === 0, "2: dieselbe Aussage zweimal zählt einmal");

// ── 3. Gabelung ──────────────────────────────────────────────────────────────
const fp1 = await lineage.accountKeyFingerprint(K1.publicKeyJwk);
ok(await lineage.judgeAccountKeyAgainstPin(fp1, K2.publicKeyJwk) === "successor", "3: am K1-Anker ist K2 der Nachfolger");
ok(await lineage.judgeAccountKeyAgainstPin(fp1, K1.publicKeyJwk) === "retired", "3: am K1-Anker ist K1 selbst abgelöst");
ok(await lineage.judgeAccountKeyAgainstPin(fp1, J.publicKeyJwk) === "retired", "3: am abgelösten K1-Anker zählt ein fremder Schlüssel nicht");
const s13 = await lineage.createAccountKeySuccession("rotate", K1, K3); // R's Gegen-Wechsel
await lineage.absorbAccountKeySuccessions([s13], "leitung");
ok(await lineage.judgeAccountKeyAgainstPin(fp1, K2.publicKeyJwk) === "ambiguous", "3: nach dem Gegen-Wechsel zählt K2 am K1-Anker nicht");
ok(await lineage.judgeAccountKeyAgainstPin(fp1, K3.publicKeyJwk) === "ambiguous", "3: …und K3 auch nicht");
ok(!lineage.pinVerdictAccepts("ambiguous") && !lineage.pinVerdictAccepts("retired") && lineage.pinVerdictAccepts("successor"), "3: angenommen wird nur same/successor/unrelated");
{
  const fp2 = await lineage.accountKeyFingerprint(K2.publicKeyJwk);
  ok(await lineage.judgeAccountKeyAgainstPin(fp2, K2.publicKeyJwk) === "same", "3: wer direkt an K2 hängt (neu gekoppelt), bleibt unberührt");
}
{
  // Zwei ehrliche Nachfolger laufen zusammen: K3 → K2 macht K2 wieder zum einzigen Ende.
  const heal = await lineage.createAccountKeySuccession("merge", K3, K2);
  await lineage.absorbAccountKeySuccessions([heal], "leitung");
  ok(await lineage.judgeAccountKeyAgainstPin(fp1, K2.publicKeyJwk) === "successor", "3: merge K3 → K2 heilt die Gabelung (nur wer K3 UND K2 hält, kann das)");
}
{
  freshDevice();
  const A = await newPair(); const B = await newPair();
  const fpA = await lineage.accountKeyFingerprint(A.publicKeyJwk);
  ok(await lineage.judgeAccountKeyAgainstPin(fpA, B.publicKeyJwk) === "unrelated", "3: ohne Nachfolge bleibt ein anderer Schlüssel „unrelated“ (Bestand bricht nicht)");
  // Kreis: X → Y → X hat kein Ende — mehrdeutig, nie frei.
  const X = await newPair(); const Y = await newPair();
  await lineage.absorbAccountKeySuccessions([
    await lineage.createAccountKeySuccession("rotate", X, Y),
    await lineage.createAccountKeySuccession("rotate", Y, X),
  ], "leitung");
  ok(await lineage.judgeAccountKeyAgainstPin(await lineage.accountKeyFingerprint(X.publicKeyJwk), Y.publicKeyJwk) === "ambiguous", "3: ein Kreis ist mehrdeutig");
}

// ── 3b. Der sichtbare Zustand (1843r) ────────────────────────────────────────
{
  freshDevice();
  ok(!(await lineage.isAccountKeyPinAmbiguous(K1.publicKeyJwk)), "3b: ohne Nachfolge nicht mehrdeutig");
  await lineage.absorbAccountKeySuccessions([s12], "leitung");
  ok(!(await lineage.isAccountKeyPinAmbiguous(K1.publicKeyJwk)), "3b: ein Nachfolger — nicht mehrdeutig (kein Hinweis)");
  await lineage.absorbAccountKeySuccessions([s13], "andere-leitung");
  ok(await lineage.isAccountKeyPinAmbiguous(K1.publicKeyJwk), "3b: zwei Nachfolger — mehrdeutig, der Hinweis beim Kontakt steht");
  ok(!(await lineage.isAccountKeyPinAmbiguous(K2.publicKeyJwk)), "3b: wer direkt an K2 hängt, sieht keinen Hinweis");
}

// ── 4. Die Platte trägt den Beleg, nicht den Schluss ─────────────────────────
freshDevice();
store.set(LINEAGE_KEY, JSON.stringify([{ ...s12, prevSig: s13.prevSig }]));
restart();
ok(!(await lineage.isAccountKeyRetired(K1.publicKeyJwk)), "4: eine hingeschriebene Aussage mit falscher Unterschrift löst nichts ab");
await lineage.absorbAccountKeySuccessions([s12], "leitung");
restart();
ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "4: die echte Aussage überlebt den Neustart");
store.set(LINEAGE_KEY, "{kaputt");
restart();
ok(!(await lineage.isAccountKeyRetired(K1.publicKeyJwk)), "4: kaputter Speicher → nichts abgelöst, kein Absturz");

// ── 5. Der Topf ──────────────────────────────────────────────────────────────
accountKey.initAccountKeySync();
const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
const rec = (pair, createdAt, lin) => ({ publicKeyJwk: pair.publicKeyJwk, privateKeyJwk: pair.privateKeyJwk, createdAt, ...(lin ? { lineage: lin } : {}) });
const localPub = () => JSON.parse(store.get(ACCOUNT_KEY) ?? "null")?.publicKeyJwk;
const localRec = () => JSON.parse(store.get(ACCOUNT_KEY) ?? "null");
async function offer(record) {
  await syncEngine.applySyncState({ type: "sync_state", full: true, maxSeq: 0, pots: { account_key: [record] }, ts: new Date().toISOString() }, "geschwister");
  await new Promise((r) => setTimeout(r, 0));
}
const same = (a, b) => !!a && !!b && canonicalPub(a) === canonicalPub(b);

{
  freshDevice();
  store.set(ACCOUNT_KEY, JSON.stringify(rec(K1, daysAgo(60))));
  await offer(rec(J, daysAgo(900)));
  ok(same(localPub(), K1.publicKeyJwk), "5: ein alter Schlüssel läuft in keinen fremden, noch älteren zusammen");
}
{
  freshDevice();
  store.set(ACCOUNT_KEY, JSON.stringify(rec(K1, daysAgo(0.1))));
  await offer(rec(J, daysAgo(900)));
  ok(same(localPub(), J.publicKeyJwk), "5: ein junger Schlüssel läuft in den älteren zusammen (1409m bleibt)");
  const l = localRec()?.lineage ?? [];
  ok(l.length === 1 && l[0].kind === "merge" && same(l[0].prev, K1.publicKeyJwk) && same(l[0].next, J.publicKeyJwk), "5: …und schreibt dabei eine merge-Aussage K1 → J");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "5: …der unterlegene ist danach abgelöst");
}
{
  freshDevice();
  await lineage.absorbAccountKeySuccessions([s12], "leitung");
  store.set(ACCOUNT_KEY, JSON.stringify(rec(K2, daysAgo(0.1), [s12])));
  await offer(rec(K1, daysAgo(900)));
  ok(same(localPub(), K2.publicKeyJwk), "5: der abgelöste K1 kommt über „ältester gewinnt“ nicht zurück");
}
{
  // Ohne eigene Kette und jung — hier hält allein die Ablösungs-Frage.
  freshDevice();
  await lineage.absorbAccountKeySuccessions([s12], "leitung");
  store.set(ACCOUNT_KEY, JSON.stringify(rec(J, daysAgo(0.1))));
  await offer(rec(K1, daysAgo(900)));
  ok(same(localPub(), J.publicKeyJwk), "5: ein abgelöster Schlüssel wird auch von einem jungen Gerät ohne Kette nicht übernommen");
}
{
  freshDevice();
  store.set(ACCOUNT_KEY, JSON.stringify(rec(K1, daysAgo(0.1))));
  // R's Gegen-Wechsel über den Topf, sogar alt datiert.
  await offer(rec(K3, daysAgo(900), [s13]));
  ok(same(localPub(), K1.publicKeyJwk), "5: ein Nachfolger (hier R's Gegen-Wechsel) wird über den Topf nicht übernommen");
}
{
  freshDevice();
  store.set(ACCOUNT_KEY, JSON.stringify(rec(K2, daysAgo(0.1), [s12])));
  await offer(rec(J, daysAgo(900)));
  ok(same(localPub(), K2.publicKeyJwk), "5: wer schon gewechselt hat, läuft in keinen fremden Schlüssel zusammen");
}

// ── 6. Der Handschlag ────────────────────────────────────────────────────────
{
  freshDevice();
  store.set(ACCOUNT_KEY, JSON.stringify(rec(K1, daysAgo(60))));
  ok(!(await accountKey.adoptAccountKeyFromIssuer(rec(K2, daysAgo(0), []))), "6: ohne Kette wird nichts übernommen");
  ok(!(await accountKey.adoptAccountKeyFromIssuer(rec(K3, daysAgo(0), [s12]))), "6: eine Kette, die nicht auf den Schlüssel endet, zählt nicht");
  ok(await accountKey.adoptAccountKeyFromIssuer(rec(K2, daysAgo(0), [s12])), "6: K2 mit Kette K1 → K2 wird übernommen");
  ok(same(localPub(), K2.publicKeyJwk) && (localRec()?.lineage?.length ?? 0) === 1, "6: …liegt samt Kette");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "6: …K1 ist hier abgelöst");
}
{
  // Zwei übrige Geräte entfernen gleichzeitig: A wechselt K1 → K2, B wechselt K1 → K3.
  const onA = async () => { freshDevice(); store.set(ACCOUNT_KEY, JSON.stringify(rec(K2, daysAgo(0), [s12]))); await lineage.absorbAccountKeySuccessions([s12], "leitung"); await accountKey.adoptAccountKeyFromIssuer(rec(K3, daysAgo(0), [s13])); return localRec(); };
  const onB = async () => { freshDevice(); store.set(ACCOUNT_KEY, JSON.stringify(rec(K3, daysAgo(0), [s13]))); await lineage.absorbAccountKeySuccessions([s13], "leitung"); await accountKey.adoptAccountKeyFromIssuer(rec(K2, daysAgo(0), [s12])); return localRec(); };
  const a = await onA();
  const aMerges = (a?.lineage ?? []).filter((r) => r.kind === "merge");
  const b = await onB();
  ok(same(a?.publicKeyJwk, b?.publicKeyJwk), "6: zwei ehrliche Nachfolger — beide Geräte landen auf demselben Schlüssel");
  ok(aMerges.length === 1 || (b?.lineage ?? []).some((r) => r.kind === "merge"), "6: …über eine merge-Aussage");
  freshDevice();
  await lineage.absorbAccountKeySuccessions([...(a?.lineage ?? []), ...(b?.lineage ?? [])], "leitung");
  ok(await lineage.judgeAccountKeyAgainstPin(fp1, a.publicKeyJwk) === "successor", "6: ein Kontakt am K1-Anker sieht wieder genau EIN Ende");
}

// ── 7. Der Wechsel beim Entfernen ────────────────────────────────────────────
{
  freshDevice();
  store.set(ACCOUNT_KEY, JSON.stringify(rec(K1, daysAgo(60))));
  const next = await accountKey.rotateAccountKeyForRemoval();
  ok(!!next && !same(next.publicKeyJwk, K1.publicKeyJwk), "7: der Wechsel erzeugt einen neuen Schlüssel");
  ok(same(localPub(), next.publicKeyJwk), "7: …und legt ihn ab");
  const l = localRec()?.lineage ?? [];
  ok(l.length === 1 && l[0].kind === "rotate" && same(l[0].prev, K1.publicKeyJwk), "7: …mit der rotate-Aussage K1 → neu");
  ok(!JSON.stringify(localRec()).includes(K1.privateKeyJwk.d), "7: der alte private Teil ist nicht mehr abgelegt");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "7: K1 ist abgelöst");
  ok(accountKey.getAccountKeyLineage().length === 1, "7: die Kette zum Mitschicken liegt bereit");
  const again = await accountKey.rotateAccountKeyForRemoval();
  ok((localRec()?.lineage?.length ?? 0) === 2 && same(localRec()?.lineage?.[1]?.prev, next.publicKeyJwk) && !!again, "7: ein zweiter Wechsel verlängert die Kette");
}

// ── 8. Die Flut (1843s) ──────────────────────────────────────────────────────
// Befund des Testers: 260 eigene Aussagen R's, in 16 Nachrichten zu je 16, schoben
// die echte Ablösung aus einem gemeinsamen Topf mit Deckel. Jetzt ist der Speicher
// nach BELEGTER Herkunft getrennt: wer flutet, verdrängt nur sein Eigenes.
{
  async function flood(from, n) {
    const out = []; let prev = from;
    for (let i = 0; i < n; i++) { const nx = await newPair(); out.push(await lineage.createAccountKeySuccession("rotate", prev, nx)); prev = nx; }
    return out;
  }
  const pushFlood = async (list, origin) => { for (let i = 0; i < list.length; i += 16) await lineage.absorbAccountKeySuccessions(list.slice(i, i + 16), origin); };

  freshDevice();
  await lineage.absorbAccountKeySuccessions([s12], "geraet-M");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: K1 ist abgelöst (gelernt über M's Leitung)");
  const rFlood = await flood(K1, 260);
  await pushFlood(rFlood, "geraet-R");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: 260 Aussagen von R in 16 Nachrichten — K1 bleibt abgelöst");
  const stranger = await newPair();
  await pushFlood(await flood(stranger, 260), "geraet-fremd");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: dieselbe Flut von einem FREMDEN Schlüssel aus — K1 bleibt abgelöst");
  restart();
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: …auch über einen Neustart");
  // Flutet R über M's Leitung? Kann es nicht — die Herkunft ist die Gegenstelle.
  // Die schärfste Probe: selbst unter DERSELBEN Herkunft fällt nur deren Ältestes,
  // und eine Kante, die eine andere Herkunft auch hält, bleibt.
  await pushFlood(await flood(K1, 64), "geraet-M");
  restart();
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: selbst wer eine Herkunft ÜBER ihren Teil hinaus füllt, macht K1 nicht wieder frei");
  {
    // Die schärfere Lage: eine Kette, die nur in EINER Herkunft steht.
    freshDevice();
    const own = await flood(K1, 64);
    await pushFlood(own, "einzige");
    restart();
    ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: 64 Aussagen, nur unter einer Herkunft — die erste Ablösung (K1) bleibt gehalten");
    const held = JSON.parse(store.get(LINEAGE_KEY)).origins["einzige"].edges.length;
    ok(held === lineage.EDGES_PER_ORIGIN, `8: …der Teil bleibt bei ${lineage.EDGES_PER_ORIGIN} Schlüssen (${held}); was darüber hinausgeht, wird dort nicht abgelegt`);
  }

  // Die Gegenrichtung zum Fenster: der Speicher hält nicht beliebig viel, aber er
  // verliert eine Ablösung nie an eine FREMDE Herkunft.
  freshDevice();
  await lineage.absorbAccountKeySuccessions([s12], "geraet-M");
  for (let o = 0; o < 40; o++) await lineage.absorbAccountKeySuccessions(await flood(stranger, 16), `fremd-${o}`);
  restart();
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: 40 fremde Herkünfte mit je 16 Aussagen — K1 bleibt abgelöst");
  const disk = JSON.parse(store.get(LINEAGE_KEY));
  ok(disk.v === 2 && Object.values(disk.origins).every((p) => p.edges.length <= lineage.EDGES_PER_ORIGIN), "8: jede Herkunft hält höchstens ihren Teil");

  // Was vier Plätze betraf: R belegt K1's Nachfolger ZUERST — die echte Aussage
  // kommt trotzdem an und wird gehalten.
  freshDevice();
  const r4 = [];
  for (let i = 0; i < 4; i++) r4.push(await lineage.createAccountKeySuccession("rotate", K1, await newPair()));
  await lineage.absorbAccountKeySuccessions(r4, "geraet-R");
  await lineage.absorbAccountKeySuccessions([s12], "geraet-M");
  restart();
  const heldM = JSON.parse(store.get(LINEAGE_KEY)).origins["geraet-M"]?.edges ?? [];
  ok(heldM.length === 1, "8: vier Nachfolger von R zuerst — die echte Aussage wird trotzdem gehalten");
  ok(await lineage.judgeAccountKeyAgainstPin(fp1, K2.publicKeyJwk, [s12]) === "ambiguous", "8: …und das Urteil bleibt mehrdeutig (sicherer Zustand), weil R K1 selbst gegabelt hat");

  // Ein abgelegter Schluss schließt nur: hingeschrieben öffnet er nichts.
  freshDevice();
  const Kx = await newPair();
  const fpX = await lineage.accountKeyFingerprint(Kx.publicKeyJwk);
  store.set(LINEAGE_KEY, JSON.stringify({ v: 2, origins: { hingeschrieben: { edges: [[fp1, fpX]], at: 0 } } }));
  restart();
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: ein hingeschriebener Schluss löst ab (schließt — das ist die harmlose Richtung)");
  ok(await lineage.judgeAccountKeyAgainstPin(fp1, Kx.publicKeyJwk) === "unproven", "8: …aber er macht Kx nicht zum Nachfolger: ohne nachgerechnete Aussage kein `successor`");

  // Ein ehrliches Gerät über ein langes Leben: 60 Kontakte wechseln je zweimal.
  freshDevice();
  let allKnown = true;
  const firsts = [];
  for (let c = 0; c < 60; c++) {
    const a0 = await newPair(), a1 = await newPair(), a2 = await newPair();
    const c1 = await lineage.createAccountKeySuccession("rotate", a0, a1);
    const c2 = await lineage.createAccountKeySuccession("rotate", a1, a2);
    await lineage.absorbAccountKeySuccessions([c1], `kontakt-${c}`);
    await lineage.absorbAccountKeySuccessions([c1, c2], `kontakt-${c}`);
    firsts.push([a0, a1]);
  }
  restart();
  for (const [a0, a1] of firsts) {
    if (!(await lineage.isAccountKeyRetired(a0.publicKeyJwk)) || !(await lineage.isAccountKeyRetired(a1.publicKeyJwk))) allKnown = false;
  }
  ok(allKnown, "8: 60 Kontakte mit je zwei Wechseln — nach dem Neustart sind alle 120 Ablösungen bekannt");
}

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün");
process.exit(0);
