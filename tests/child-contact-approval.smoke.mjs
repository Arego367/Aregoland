// Aufgabe 297 — Sicherheits-Smoke für die Kind-seitige Echtheitsprüfung von
// Verwalter-Kontakt-Freigaben (Kinderschutz-Hardlock 4.9).
//
// Hintergrund: Der Inbox-WebSocket-Relay authentifiziert den Absender NICHT.
// Ein Fremder kann ohne Login eine gefälschte `child_contact_approved`-Nachricht
// direkt an das Kind-Gerät schicken. Das Kind darf einen Kontakt darum nur dann
// als genehmigt übernehmen, wenn die Freigabe ECDSA-signiert ist von einem
// tatsächlichen Verwalter des Kindes — über den kanonischen Sign-String
// `child_id + 'approve_contact' + contact_device_id + timestamp
//  + display_name_encrypted` (identisch zu contact-grants beim Signieren und zum
// Server bei approve-contact).
//
// Der verschlüsselte Anzeigename hängt MIT im Sign-String. Ohne ihn deckte die
// Signatur nur child+contact+Zeit ab — der Server sieht alle Freigabe-Pakete
// durchs Relay laufen und kennt damit echte, für DIESES Kind verschlüsselte
// Namens-Blobs aus ANDEREN Freigaben. Er könnte den Blob aus „Oma" an die
// Freigabe für „Lena" hängen: das Kind entschlüsselt sauber, zeigt „Oma" bei
// Lenas Kontakt-ID, und die Signatur bliebe gültig.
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
//   7) Freigabe mit mitsigniertem Namens-Blob          → akzeptiert
//   8) Umgehängter Namens-Blob aus anderer Freigabe    → verworfen
//   9) Blob nachgeschoben, wo der Verwalter keinen sendete → verworfen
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
  return { publicKey: kp.publicKey, privateKey: kp.privateKey, publicKeyJwk };
}

// Spiegel von deriveDeviceIdFromJwk/deriveDeviceId aus src/app/auth/crypto.ts:
// 96-Bit-SHA-256-Fingerabdruck des rohen Public-Keys (erste 12 Bytes, Hex).
async function deriveDeviceId(publicKey) {
  const raw = await crypto.subtle.exportKey('raw', publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  return Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Spiegel von isKeySelfCertifying (src/app/lib/learned-identity-keys.ts):
// der Fingerabdruck des Schlüssels MUSS die behauptete 96-Bit-ID (24 Hex) ergeben.
async function isKeySelfCertifying(deviceId, jwk) {
  if (!deviceId || !jwk || typeof jwk !== 'object') return false;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, KEY_ALGO, true, ['verify']);
    const derived = await deriveDeviceId(key);
    const claimed = (deviceId ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
    return !!derived && claimed.length === 24 && derived === claimed;
  } catch {
    return false;
  }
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

// 467: Spiegel von resolveGuardianPublicKey (src/app/hooks/use-child-actions.ts).
// Reihenfolge: bekannter Schlüssel (Kontakt/gelernt) → self-zertifizierender
// Fallback aus der Freigabe (`parent_public_key_jwk`).
async function resolveGuardianKey(parentId, guardianPublicKeys, fallbackJwk) {
  const known = guardianPublicKeys[parentId];
  if (known) return known;
  if (fallbackJwk && typeof fallbackJwk === 'object') {
    if (await isKeySelfCertifying(parentId, fallbackJwk)) return fallbackJwk;
  }
  return null;
}

// Spiegel von applyApprovedContact: gibt true zurück, wenn der Kontakt am
// Kind-Gerät übernommen würde. childGuardians = bekannte Verwalter des Kindes.
async function childAcceptsApproval(childId, childGuardians, guardianPublicKeys, payload) {
  const contactId = typeof payload.contact_device_id === 'string' ? payload.contact_device_id : null;
  if (!contactId || contactId === childId) return false;
  const parentId = typeof payload.parent_id === 'string' ? payload.parent_id : null;
  const signature = typeof payload.signature === 'string' ? payload.signature : null;
  const timestamp = typeof payload.timestamp === 'string' ? payload.timestamp : null;
  if (typeof payload.child_id === 'string' && payload.child_id !== childId) return false;
  if (!parentId || !signature || !timestamp) return false;
  if (!childGuardians.includes(parentId)) return false;
  const fallbackJwk = (payload.parent_public_key_jwk && typeof payload.parent_public_key_jwk === 'object')
    ? payload.parent_public_key_jwk : null;
  const guardianKey = await resolveGuardianKey(parentId, guardianPublicKeys, fallbackJwk);
  if (!guardianKey) return false;
  // Der Namens-Ciphertext hängt mit in der Signatur; fehlt er, zählt '' mit —
  // so kann der Server auch dann keinen Blob nachschieben, wenn der Verwalter
  // mangels Kind-Schlüssel gar keinen Namen mitschickt.
  const encName = typeof payload.display_name_encrypted === 'string' ? payload.display_name_encrypted : '';
  const dataToVerify = childId + 'approve_contact' + contactId + timestamp + encName;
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
    contact_device_id: CONTACT, parent_id: 'guardian-aregoland-id',
    child_id: CHILD, signature: sig, timestamp: ts,
  });
  expect('Echte Verwalter-Freigabe wird akzeptiert', accepted, true);
}

// 2) Gefälschte Freigabe: Fremder signiert, behauptet aber Verwalter zu sein → verworfen
{
  const sig = await signData(attacker.privateKey, canonical);
  const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
    contact_device_id: CONTACT, parent_id: 'guardian-aregoland-id',
    child_id: CHILD, signature: sig, timestamp: ts,
  });
  expect('Fremd-signierte Freigabe wird verworfen', accepted, false);
}

// 3) Unsignierte Freigabe (so wie ein roher Inbox-Spoof aussähe) → verworfen
{
  const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
    contact_device_id: CONTACT, parent_id: 'guardian-aregoland-id', child_id: CHILD,
  });
  expect('Unsignierte Freigabe wird verworfen', accepted, false);
}

// 4) Manipuliertes Feld: Verwalter signierte CONTACT, Nachricht trägt anderen Kontakt → verworfen
{
  const sig = await signData(guardian.privateKey, canonical);
  const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
    contact_device_id: 'other-contact-id', parent_id: 'guardian-aregoland-id',
    child_id: CHILD, signature: sig, timestamp: ts,
  });
  expect('Freigabe mit manipuliertem Kontakt-Feld wird verworfen', accepted, false);
}

// ── 467: Verwalter ist beim Kind KEIN bekannter Schlüssel (kein Kontakt) ──
// Der Verwalter liefert seinen Public-Key self-zertifizierend in der Freigabe mit.
// Die Verwalter-ID ist der Fingerabdruck dieses Schlüssels.
{
  const g = await genKeyPair();
  const gId = await deriveDeviceId(g.publicKey); // echte 24-Hex-ID = Fingerabdruck
  const noKnownKeys = {};                          // Verwalter NICHT lokal bekannt
  const ts2 = '2026-05-30T12:00:00.000Z';
  const canonical2 = CHILD + 'approve_contact' + CONTACT + ts2;

  // 5) Freigabe mit self-zertifizierendem parent_public_key_jwk → akzeptiert
  {
    const sig = await signData(g.privateKey, canonical2);
    const accepted = await childAcceptsApproval(CHILD, [gId], noKnownKeys, {
      contact_device_id: CONTACT, parent_id: gId, child_id: CHILD,
      signature: sig, timestamp: ts2, parent_public_key_jwk: g.publicKeyJwk,
    });
    expect('467: Freigabe mit self-zert. parent_public_key_jwk wird akzeptiert (Verwalter kein Kontakt)', accepted, true);
  }

  // 6) Untergeschobener Fremd-Schlüssel unter Verwalter-ID (nicht self-zert.) → verworfen
  {
    const evil = await genKeyPair(); // Fremd-Key, passt NICHT zur Verwalter-ID
    const sig = await signData(evil.privateKey, canonical2);
    const accepted = await childAcceptsApproval(CHILD, [gId], noKnownKeys, {
      contact_device_id: CONTACT, parent_id: gId, child_id: CHILD,
      signature: sig, timestamp: ts2, parent_public_key_jwk: evil.publicKeyJwk,
    });
    expect('467: Freigabe mit untergeschobenem (nicht self-zert.) parent_public_key_jwk wird verworfen', accepted, false);
  }
}

// ── Der verschlüsselte Name hängt in der Signatur ────────────────────────────
// Der Angriff, den das verhindert: Der Server tauscht NICHT den Klartext (den
// gibt es nicht mehr), sondern hängt einen ECHTEN, für dieses Kind gültigen
// Namens-Blob aus einer ANDEREN Freigabe um. Das Kind entschlüsselt ihn sauber —
// nur die Signatur kann den Tausch aufdecken.
{
  const BLOB_LENA = 'enc:pw1:blob-fuer-lena'; // Blob dieser Freigabe
  const BLOB_OMA = 'enc:pw1:blob-fuer-oma';   // echter Blob aus einer anderen Freigabe

  // 7) Freigabe mit mitsigniertem Namens-Blob → akzeptiert
  {
    const sig = await signData(guardian.privateKey, CHILD + 'approve_contact' + CONTACT + ts + BLOB_LENA);
    const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
      contact_device_id: CONTACT, parent_id: 'guardian-aregoland-id', child_id: CHILD,
      signature: sig, timestamp: ts, display_name_encrypted: BLOB_LENA,
    });
    expect('Freigabe mit mitsigniertem Namens-Blob wird akzeptiert', accepted, true);
  }

  // 8) Server hängt den Blob einer anderen Freigabe um → verworfen
  {
    const sig = await signData(guardian.privateKey, CHILD + 'approve_contact' + CONTACT + ts + BLOB_LENA);
    const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
      contact_device_id: CONTACT, parent_id: 'guardian-aregoland-id', child_id: CHILD,
      signature: sig, timestamp: ts, display_name_encrypted: BLOB_OMA,
    });
    expect('Umgehängter Namens-Blob (aus anderer Freigabe) wird verworfen', accepted, false);
  }

  // 9) Verwalter hatte keinen Kind-Schlüssel (leerer Ciphertext, mitsigniert),
  //    der Server schiebt einen Blob nach → verworfen
  {
    const sig = await signData(guardian.privateKey, CHILD + 'approve_contact' + CONTACT + ts + '');
    const accepted = await childAcceptsApproval(CHILD, childGuardians, guardianPublicKeys, {
      contact_device_id: CONTACT, parent_id: 'guardian-aregoland-id', child_id: CHILD,
      signature: sig, timestamp: ts, display_name_encrypted: BLOB_OMA,
    });
    expect('Nachgeschobener Blob bei leerem Ciphertext wird verworfen', accepted, false);
  }
}

if (failed) process.exitCode = 1;
console.log(process.exitCode ? '\n— Smoke-Test fehlgeschlagen —' : '\n— Alle Smoke-Tests OK —');
