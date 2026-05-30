// Aufgabe 297 — Sicherheits-Smoke für die Kind-seitige Echtheitsprüfung von
// Verwalter-Kontakt-Freigaben (Kinderschutz-Hardlock 4.9).
//
// Hintergrund: Der Inbox-WebSocket-Relay authentifiziert den Absender NICHT.
// Ein Fremder kann ohne Login eine gefälschte `child_contact_approved`-Nachricht
// direkt an das Kind-Gerät schicken. Das Kind darf einen Kontakt darum nur dann
// als genehmigt übernehmen, wenn die Freigabe ECDSA-signiert ist von einem
// tatsächlichen Verwalter des Kindes — über den kanonischen Sign-String
// `child_id + 'approve_contact' + contact_aregoland_id + timestamp` (identisch zu
// FamilyTab/call-permits beim Signieren und zum Server bei approve-contact).
//
// Dieser Test spiegelt die Verifikations-Kette aus
// `src/app/hooks/use-child-actions.ts > applyApprovedContact` (Public-Key des
// Verwalters + `verifyAnyIdentitySignature` aus `src/app/auth/crypto.ts`) auf
// der reinen WebCrypto-Ebene wider und prüft die Sicherheits-Eigenschaft:
//
//   1) Echte Freigabe (vom Verwalter signiert)        → akzeptiert
//   2) Gefälschte Freigabe (Fremder signiert)         → verworfen
//   3) Unsignierte Freigabe (signature/timestamp fehlt) → verworfen
//   4) Manipuliertes Feld (anderer Kontakt als signiert) → verworfen
//
// Lauf:  node tests/child-contact-approval.smoke.mjs

const enc = new TextEncoder();
const KEY_ALGO = { name: 'ECDSA', namedCurve: 'P-256' };

let failed = false;
const expect = (label, actual, expected) => {
  if (actual !== expected) {
    console.error(`X ${label}\n  erwartet: ${expected}\n  bekommen: ${actual}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

async function genKeyPair() {
  const kp = await crypto.subtle.generateKey(KEY_ALGO, true, ['sign', 'verify']);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { privateKey: kp.privateKey, publicKeyJwk };
}

// Spiegel von signData(JWK-Pfad): Base64-ECDSA-Signatur über den UTF-8-String.
async function signData(privateKey, data) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(data));
  return Buffer.from(new Uint8Array(sig)).toString('base64');
}

// Spiegel von verifyAnyIdentitySignature (JWK-Pfad) aus src/app/auth/crypto.ts.
async function verifyAnyIdentitySignature(publicKeyJwk, signature, data) {
  if (typeof signature !== 'string' || !signature) return false;
  try {
    const key = await crypto.subtle.importKey('jwk', publicKeyJwk, KEY_ALGO, false, ['verify']);
    const sig = Uint8Array.from(Buffer.from(signature, 'base64'));
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, enc.encode(data));
  } catch {
    return false;
  }
}

// Spiegel von applyApprovedContact: gibt true zurück, wenn der Kontakt am
// Kind-Gerät übernommen würde. childGuardians = bekannte Verwalter des Kindes.
async function childAcceptsApproval(childId, childGuardians, guardianPublicKeys, payload) {
  const contactId = typeof payload.contact_aregoland_id === 'string' ? payload.contact_aregoland_id : null;
  if (!contactId || contactId === childId) return false;
  const parentId = typeof payload.parent_id === 'string' ? payload.parent_id : null;
  const signature = typeof payload.signature === 'string' ? payload.signature : null;
  const timestamp = typeof payload.timestamp === 'string' ? payload.timestamp : null;
  if (typeof payload.child_id === 'string' && payload.child_id !== childId) return false;
  if (!parentId || !signature || !timestamp) return false;
  if (!childGuardians.includes(parentId)) return false;
  const guardianKey = guardianPublicKeys[parentId];
  if (!guardianKey) return false;
  const dataToVerify = childId + 'approve_contact' + contactId + timestamp;
  return verifyAnyIdentitySignature(guardianKey, signature, dataToVerify);
}

const CHILD = 'child-aregoland-id';
const CONTACT = 'contact-aregoland-id';
const guardian = await genKeyPair();
const attacker = await genKeyPair();

const childGuardians = ['guardian-aregoland-id'];
const guardianPublicKeys = { 'guardian-aregoland-id': guardian.publicKeyJwk };

const ts = '2026-05-30T12:00:00.000Z';
const canonical = CHILD + 'approve_contact' + CONTACT + ts;

// 1) Echte Freigabe vom Verwalter → akzeptiert
{
  const sig = await signData(guardian.privateKey, canonical);
  const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
    contact_aregoland_id: CONTACT, parent_id: 'guardian-aregoland-id',
    child_id: CHILD, signature: sig, timestamp: ts,
  });
  expect('Echte Verwalter-Freigabe wird akzeptiert', accepted, true);
}

// 2) Gefälschte Freigabe: Fremder signiert, behauptet aber Verwalter zu sein → verworfen
{
  const sig = await signData(attacker.privateKey, canonical);
  const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
    contact_aregoland_id: CONTACT, parent_id: 'guardian-aregoland-id',
    child_id: CHILD, signature: sig, timestamp: ts,
  });
  expect('Fremd-signierte Freigabe wird verworfen', accepted, false);
}

// 3) Unsignierte Freigabe (so wie ein roher Inbox-Spoof aussähe) → verworfen
{
  const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
    contact_aregoland_id: CONTACT, parent_id: 'guardian-aregoland-id', child_id: CHILD,
  });
  expect('Unsignierte Freigabe wird verworfen', accepted, false);
}

// 4) Manipuliertes Feld: Verwalter signierte CONTACT, Nachricht trägt anderen Kontakt → verworfen
{
  const sig = await signData(guardian.privateKey, canonical);
  const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
    contact_aregoland_id: 'other-contact-id', parent_id: 'guardian-aregoland-id',
    child_id: CHILD, signature: sig, timestamp: ts,
  });
  expect('Freigabe mit manipuliertem Kontakt-Feld wird verworfen', accepted, false);
}

if (failed) process.exitCode = 1;
console.log(process.exitCode ? '\n— Smoke-Test fehlgeschlagen —' : '\n— Alle Smoke-Tests OK —');
