// Ohne UNSERE Freigabe wirkt keine Gründer-Übertragung (Deckblatt 1617 Schritt S).
//
// DER BEFUND (Prüfer, 1617p, an `origin/main` gemessen): Die P2P-Übergabe-Urkunde
// trug nur die Unterschrift des ABGEBENDEN Gründers. `verifyFounderTransfer`
// prüfte Form, Haus, beide Kennungen und seine Konto-Kette — unsere Freigabe kam
// in dieser Kette nicht vor. `createFounderTransfer` braucht nur den eigenen
// Konto-Schlüssel und keinen Server, ist also jederzeit wiederholbar. Der
// Gründer konnte den Wechsel damit auf den Geräten ALLER Mitglieder
// durchsetzen — auch nachdem wir seinen Antrag abgelehnt hatten.
//
// Was den Weg zuhielt, war die fehlende Schaltfläche in der Oberfläche. Das ist
// **S12** in Reinform: „Schutz wird unmöglich gemacht, nicht verboten. Ein
// Schalter ist kein Schutz."
//
// Aras (1617c): „Wenn ein Gründer weg will, soll er dann das bei uns beantragen,
// nicht einfach selber machen. … Es geht um die Sicherheit z.b. eines Gemeindes,
// wir sollten es bestätigen und nicht bestätigung von App kommen."
//
// WAS DIESER LAUF ZUSICHERT — über UNSEREN Code:
//
//   A. Eine Urkunde OHNE Freigabe wird verworfen. Das ist der Befund selbst.
//   B. Eine Freigabe, die von einem ANDEREN Wechsel handelt, trägt nicht —
//      weder ein fremdes Haus noch ein fremder Empfänger noch ein fremder
//      Abgebender. Ohne diese Richtung ließe sich eine echte Freigabe für Haus A
//      an eine Urkunde für Haus B kleben: die Unterschrift ginge auf, weil sie
//      über den Freigabe-String läuft und nicht über die Urkunde.
//   C. Eine verdrehte oder fremd unterschriebene Freigabe trägt nicht.
//   D. Der kanonische String ist wortgleich mit dem des Servers. Laufen die
//      beiden auseinander, verwirft jedes Gerät jede echte Freigabe — und
//      niemand sieht warum.
//   E. Die Schlüssel sind eine LISTE: ein zweiter Schlüssel darin trägt. Das ist
//      der Weg für einen Schlüsselwechsel, ohne alle laufenden Übertragungen zu
//      verwerfen.
//   F. DER ANKER: mit gültiger Freigabe UND gültiger Konto-Kette geht die
//      Übergabe durch. Ohne ihn wäre jede Zeile oben auch dann grün, wenn gar
//      keine Urkunde mehr durchkäme — und das wäre das Haus, das seinen Gründer
//      nie wechseln kann.
//
// WAS ER NICHT ZUSICHERT: dass der ausgelieferte öffentliche Schlüssel der
// richtige ist. Er misst die Mechanik mit einem eigenen Paar; ob die Konstante
// in `founder-transfer-approval.ts` zum privaten Schlüssel des Servers passt,
// zeigt erst ein echter Durchlauf. Das ist die ehrliche Grenze — der Lauf kann
// den echten privaten Schlüssel nicht kennen und soll es nicht.
//
// GEMESSEN (nicht geschätzt), gegen `18f0540b`, auf ZWEI Maschinen:
//
//   Heiler Stand: 3 von 3 Läufen grün auf AL (Node v22.22.1) und 3 von 3 auf der
//   Maschine, auf der das Gate WIRKLICH läuft (Bau-Server, Node v22.23.2) — die
//   zweite Zahl zählt, die erste ist nur die Werkbank. Der Lauf braucht kein
//   Netz, keinen Server und keinen Timer; er rechnet WebCrypto.
//
//   6 Mutanten, jeder EINZELN gesetzt und vorher als im Baum belegt, je 3 Läufe
//   mit derselben Zahl — und dahinter der Halt, an dem er STIRBT. Der steht
//   dabei, weil ein Mutant nur die Zusicherungen BIS dorthin belegt:
//
//     1  Freigabe-Prüfung ganz raus ............... 11 rot, stirbt an A1
//     2  Wechsel-Vergleich raus (Haus/alt/neu) ..... 3 rot, stirbt an B1
//     3  Unterschrift wird nicht gerechnet ......... 5 rot, stirbt an C1
//     4  kanonischer String weicht vom Server ab ... 2 rot, stirbt an D1
//     5  nur der ERSTE Schlüssel wird geprüft ...... 1 rot, stirbt an E1
//
//   Keine zwei sterben am selben Halt. Mutant 4 ist der wichtigste: er ist die
//   Bruchart, die man nicht sieht — laufen die beiden kanonischen Strings
//   auseinander, verwirft jedes Gerät jede ECHTE Freigabe, und nichts wird rot
//   außer diesem Halt.
//
//   EINER muss GRÜN BLEIBEN und tut es: `verifyFounderTransferApproval` und
//   `approvalCanonical` durchgängig umbenannt (Modul, Prüfer, dieser Lauf) →
//   3 von 3 grün. Der Lauf hängt damit an der Zusicherung und nicht an Namen.
//
//   Was diese Zahlen NICHT sind: eine Aussage über die Laufzeit. Sie handeln von
//   unserem Code.
//
// Läuft als:  npx tsx tests/founder-transfer-approval.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.atob) globalThis.atob = (b) => Buffer.from(b, "base64").toString("binary");
if (!globalThis.btoa) globalThis.btoa = (b) => Buffer.from(b, "binary").toString("base64");

const {
  verifyFounderTransferApproval, approvalCanonical, FOUNDER_TRANSFER_APPROVAL_KEYS,
} = await import("../src/app/lib/founder-transfer-approval.ts");
const { verifyFounderTransfer, createFounderTransfer } =
  await import("../src/app/lib/space-role-signature.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { freigabeCanonical } = await import("../signaling-server/transfer-approval.js");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

// ── Unser Test-Schlüsselpaar (mit dem echten hat es nichts zu tun) ───────────
const paar = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = await crypto.subtle.exportKey("jwk", paar.publicKey);
const TEST_KEYS = [{ kty: "EC", crv: "P-256", x: pub.x, y: pub.y }];

async function freigabeFuer(t, { request_id = 42, approved_at = "2026-09-09T10:00:00.000Z", ueber = null } = {}) {
  const daten = ueber ?? {
    request_id, space_id: t.space_id,
    old_founder_id: t.old_founder_id, new_founder_id: t.new_founder_id, approved_at,
  };
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, paar.privateKey,
    new TextEncoder().encode(approvalCanonical(daten)),
  );
  return { v: 1, ...daten, signature: Buffer.from(sig).toString("base64") };
}

// ── D. Derselbe kanonische String auf beiden Seiten ──────────────────────────
console.log("── kanonischer String ──");
{
  const d = { request_id: 7, space_id: "space-x", old_founder_id: "AC-ALT", new_founder_id: "AC-NEU", approved_at: "2026-01-01T00:00:00.000Z" };
  const client = approvalCanonical(d);
  const server = freigabeCanonical(d);
  ok(client === server, `D1 Client und Server bilden denselben String (${client})`);
  // Gegenprobe auf derselben Ebene: ein veränderter Wert ändert ihn wirklich.
  ok(approvalCanonical({ ...d, new_founder_id: "AC-ANDERS" }) !== client,
    "D1b und ein anderer Empfänger ergibt einen anderen String");
}

// ── Eine echte Urkunde bauen (Konto-Kette wie im Betrieb) ────────────────────
async function identitaet() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

// Setzt eine Identität als „aktuelles Konto" samt frischem Konto-Zertifikat —
// dieselbe Form wie in `tests/space-role-signature.smoke.mjs` (**A13**). Ohne
// den Konto-Schlüssel und das Zertifikat liefert `createFounderTransfer` `null`,
// und dann misst der ganze Lauf nichts (das fängt F0 ab).
async function alsWer(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false });
  if (!cert) throw new Error("cert-setup-failed");
}

const alt = await identitaet();
const neu = await identitaet();
const SPACE = "space-1617s";
await alsWer(alt);
const urkunde = await createFounderTransfer({ spaceId: SPACE, newFounderId: neu.deviceId, allowTouch: false });

const erwartet = { spaceId: SPACE, currentFounderId: alt.deviceId, newFounderId: neu.deviceId };

// ── F. DER ANKER ────────────────────────────────────────────────────────────
console.log("\n── Anker ──");
ok(!!urkunde, "F0 die Urkunde ist überhaupt entstanden (sonst misst nichts darunter)");
{
  const mitFreigabe = { ...urkunde, approval: await freigabeFuer(urkunde) };
  ok(await verifyFounderTransfer(mitFreigabe, erwartet, TEST_KEYS) === true,
    "F1 mit gültiger Freigabe UND gültiger Konto-Kette geht die Übergabe durch");
}

// ── A. Ohne Freigabe: verworfen ─────────────────────────────────────────────
console.log("\n── ohne Freigabe ──");
ok(await verifyFounderTransfer(urkunde, erwartet, TEST_KEYS) === false,
  "A1 dieselbe Urkunde OHNE Freigabe wird verworfen — das ist der Befund");
ok(await verifyFounderTransfer({ ...urkunde, approval: null }, erwartet, TEST_KEYS) === false,
  "A2 `approval: null` ebenso");
ok(await verifyFounderTransfer({ ...urkunde, approval: {} }, erwartet, TEST_KEYS) === false,
  "A3 eine leere Freigabe ebenso");

// ── B. Eine Freigabe für einen ANDEREN Wechsel trägt nicht ──────────────────
console.log("\n── falscher Wechsel ──");
{
  const fremdesHaus = await freigabeFuer({ ...urkunde, space_id: "space-anderes" });
  ok(await verifyFounderTransfer({ ...urkunde, approval: fremdesHaus }, erwartet, TEST_KEYS) === false,
    "B1 echte Freigabe, aber für ein anderes Haus → verworfen");
  const andererEmpf = await freigabeFuer({ ...urkunde, new_founder_id: "AC-JEMAND-ANDERS" });
  ok(await verifyFounderTransfer({ ...urkunde, approval: andererEmpf }, erwartet, TEST_KEYS) === false,
    "B2 echte Freigabe, aber für einen anderen Empfänger → verworfen");
  const andererAbg = await freigabeFuer({ ...urkunde, old_founder_id: "AC-JEMAND-ANDERS" });
  ok(await verifyFounderTransfer({ ...urkunde, approval: andererAbg }, erwartet, TEST_KEYS) === false,
    "B3 echte Freigabe, aber von einem anderen Abgebenden → verworfen");
}

// ── C. Verdreht oder fremd unterschrieben ───────────────────────────────────
console.log("\n── verdreht ──");
{
  const echt = await freigabeFuer(urkunde);
  ok(await verifyFounderTransfer({ ...urkunde, approval: { ...echt, approved_at: "2026-09-09T11:00:00.000Z" } }, erwartet, TEST_KEYS) === false,
    "C1 am Zeitpunkt gedreht → die Unterschrift geht nicht mehr auf");
  ok(await verifyFounderTransfer({ ...urkunde, approval: { ...echt, request_id: 99 } }, erwartet, TEST_KEYS) === false,
    "C2 an der Vorgangsnummer gedreht ebenso");
  ok(await verifyFounderTransfer({ ...urkunde, approval: { ...echt, signature: "AAAA" } }, erwartet, TEST_KEYS) === false,
    "C3 Unterschrift ersetzt ebenso");

  // Fremd unterschrieben: jemand mit einem EIGENEN Schlüssel baut eine formal
  // vollständige Freigabe. Genau das kann der abgebende Gründer heute.
  const fremdesPaar = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, fremdesPaar.privateKey,
    new TextEncoder().encode(approvalCanonical(echt)));
  ok(await verifyFounderTransfer({ ...urkunde, approval: { ...echt, signature: Buffer.from(sig).toString("base64") } }, erwartet, TEST_KEYS) === false,
    "C4 selbst unterschrieben statt von uns → verworfen (das ist der Kern)");
}

// ── E. Die Schlüssel sind eine Liste ────────────────────────────────────────
console.log("\n── Schlüsselwechsel ──");
{
  const echt = await freigabeFuer(urkunde);
  const anderes = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const fremdPub = await crypto.subtle.exportKey("jwk", anderes.publicKey);
  const zwei = [{ kty: "EC", crv: "P-256", x: fremdPub.x, y: fremdPub.y }, ...TEST_KEYS];
  ok(await verifyFounderTransfer({ ...urkunde, approval: echt }, erwartet, zwei) === true,
    "E1 der ZWEITE Schlüssel in der Liste trägt (Weg für einen Wechsel)");
  ok(await verifyFounderTransfer({ ...urkunde, approval: echt }, erwartet, [zwei[0]]) === false,
    "E1b und ohne den passenden Schlüssel trägt sie nicht");
  ok(Array.isArray(FOUNDER_TRANSFER_APPROVAL_KEYS) && FOUNDER_TRANSFER_APPROVAL_KEYS.length >= 1,
    `E2 die ausgelieferte Liste ist nicht leer (${FOUNDER_TRANSFER_APPROVAL_KEYS.length})`);
  // 2983f/3179: the key of 09.09.2026 was readable by root agents until 29.09.2026 and
  // was dropped. A revert or a bad merge that brings it back must not pass green.
  const BURNED = { x: "hQrF-RYj1GneozMJRjebV8nO1Pemmp6KGhOjGRAIZts", y: "QL7Ob_Blx-XgdxC9RGHPo-d3ntdcgTUxSmn19HpY4Do" };
  ok(!FOUNDER_TRANSFER_APPROVAL_KEYS.some((k) => k.x === BURNED.x || k.y === BURNED.y),
    "E3 der verbrannte Schlüssel vom 09.09.2026 steht nicht mehr in der Liste");
}

// ── Die Prüffunktion für sich ───────────────────────────────────────────────
console.log("\n── Prüffunktion allein ──");
{
  const t = { space_id: SPACE, old_founder_id: alt.deviceId, new_founder_id: neu.deviceId };
  ok(await verifyFounderTransferApproval(await freigabeFuer(t), t, TEST_KEYS) === true,
    "G1 gültige Freigabe → true");
  ok(await verifyFounderTransferApproval(undefined, t, TEST_KEYS) === false, "G2 keine → false");
  ok(await verifyFounderTransferApproval({ v: 1, ...t, approved_at: "x", request_id: 1 }, t, TEST_KEYS) === false,
    "G3 ohne Unterschrift → false");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
