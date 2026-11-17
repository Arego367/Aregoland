// Aufgabe 297 — Sicherheits-Smoke für die Kind-seitige Echtheitsprüfung von
// Verwalter-Kontakt-Freigaben (Kinderschutz-Hardlock 4.9).
//
// Hintergrund: Der Inbox-WebSocket-Relay authentifiziert den Absender NICHT.
// Ein Fremder kann ohne Login eine gefälschte `child_contact_approved`-Nachricht
// direkt an das Kind-Gerät schicken. Das Kind darf einen Kontakt darum nur dann
// als genehmigt übernehmen, wenn die Freigabe ECDSA-signiert ist von einem
// tatsächlichen Verwalter des Kindes — über den kanonischen Sign-String
// `child_id + 'approve_contact' + contact_device_id + timestamp
//  + display_name_encrypted`.
//
// Der verschlüsselte Anzeigename hängt MIT im Sign-String. Ohne ihn deckte die
// Signatur nur child+contact+Zeit ab — der Server sieht alle Freigabe-Pakete
// durchs Relay laufen und kennt damit echte, für DIESES Kind verschlüsselte
// Namens-Blobs aus ANDEREN Freigaben. Er könnte den Blob aus „Oma" an die
// Freigabe für „Lena" hängen: das Kind entschlüsselt sauber, zeigt „Oma" bei
// Lenas Kontakt-ID, und die Signatur bliebe gültig.
//
// 1257f: Bis hierher baute dieser Test die ganze Prüfkette im Testfile NACH —
// `childAcceptsApproval`, `resolveGuardianKey`, `isKeySelfCertifying`,
// `verifyAnyIdentitySignature`, `signData`, `deriveDeviceId`. Er prüfte damit
// nur seine eigene Kopie: die Signaturprüfung im ECHTEN `applyApprovedContact`
// auf `const valid = true` festzunageln liess ihn vollständig grün, ebenso
// `isKeySelfCertifying` auf `return true`. Ein Test, der beim Kaputtmachen des
// Geprüften grün bleibt, belegt nichts (S7) — bei einem Kinderschutz-Riegel ist
// das schlimmer als kein Test. Jetzt fährt er das ECHTE
// `applyApprovedContact` aus `src/app/hooks/use-child-actions.ts` (über die
// Fabrik `createChildActionHandlers`); nachgebaut ist nur noch die UMGEBUNG
// (localStorage, P2P-Manager, fetch).
//
// Geprüft:
//   1) Echte Freigabe (vom Verwalter signiert)              → akzeptiert
//   2) Gefälschte Freigabe (Fremder signiert)               → verworfen
//   3) Unsignierte Freigabe (signature/timestamp fehlt)     → verworfen
//   4) Manipuliertes Feld (anderer Kontakt als signiert)    → verworfen
//   5) Self-zertifizierender parent_public_key_jwk          → akzeptiert
//   6) Untergeschobener Fremd-Schlüssel unter Verwalter-ID  → verworfen
//   7) Freigabe mit mitsigniertem Namens-Blob               → akzeptiert
//   8) Umgehängter Namens-Blob aus anderer Freigabe         → verworfen
//   9) Blob nachgeschoben, wo der Verwalter keinen sendete  → verworfen
//  10) Absender ist kein Verwalter des Kindes               → verworfen
//  11) 987: ab FSK 12 entscheidet das Kind selbst           → verworfen
//  12) 1588: ohne Namen wird LEER gespeichert, nie die Kennung
//  13) 1588: Gegenprobe — mit Namen steht der Name im Kontakt
//  14) 1588: Hinweis ohne Rollenwort und ohne jede Kennung
//  15) 1588: Gegenprobe — bekannter Verwalter steht mit Namen im Satz
//  16) 1588/2708: alle Einstellungs-Sätze (je Kategorie + Standard): ganzer Satz, Mensch vorn, ohne Rollenwort
//  17) 1588: der echte Einstellungs-Weg zeigt überhaupt einen Hinweis (Anker)
//  18) 1588: und er nennt den Verwalter beim Namen
//  19) 3357: das Kind antwortet dem freigegebenen Kontakt mit einer Kopplung
//      (`/sym-pairing`), nie mit einer Anfrage — die prallte am Schalter
//      „Anfragen erlauben" der Gegenseite ab (403), auch wenn sie das Kind
//      selbst angefragt hatte
//  20) 3357: auf der Gegenseite (echtes `pairing-offers.ts`): hat sie das Kind
//      angefragt, gilt die Kopplung als Antwort (`asked` → verbindet); hat sie
//      nicht gefragt, ist es `none` — dann entscheidet ihr Schalter über den
//      Server (`request_allowed`, Fälle B/C in test-contact-route-cases.mjs)
//
// Gegenproben am ECHTEN Code gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/child-contact-approval.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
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
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// Kein Netz im Test: die Best-effort-Nachläufer (Rück-Anfrage, Verwalter-Quittung)
// dürfen nichts tun und nichts werfen.
// 3357: every URL is noted — the request back has to be a pairing.
const posted = [];
globalThis.fetch = async (url) => { posted.push(String(url)); return { ok: true, status: 200, json: async () => ({}), text: async () => '' }; };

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
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  // Umgebung, nicht das Geprüfte: die Arego-ID IST der 96-Bit-Fingerabdruck des
  // rohen Public-Keys — ein Test-Gerät muss also eine passende ID mitbringen.
  const raw = await crypto.subtle.exportKey('raw', kp.publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { deviceId, publicKey: kp.publicKey, privateKey: kp.privateKey, publicKeyJwk, privateKeyJwk };
}

// Umgebung: der Verwalter signiert wie sein echtes Gerät (JWK-Pfad von signData).
async function signAs(privateKey, data) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(data));
  return Buffer.from(new Uint8Array(sig)).toString('base64');
}

const { createChildActionHandlers } = await import('../src/app/hooks/use-child-actions.ts');
const { encryptGuardianSettingPayload } = await import('../src/app/lib/guardian-settings-crypto.ts');
// 2708: Die Hinweise ans Kind kommen aus `guardianNotice.*` in de.json. Seit
// Card 0.30 wird die Sprache nachgeladen; der Test misst deutschen Text.
const { default: i18n } = await import('../src/i18n/i18n.ts');
await i18n.changeLanguage('de');

const child = await genKeyPair();
const guardian = await genKeyPair();
const attacker = await genKeyPair();
const contact = await genKeyPair();
const otherContact = await genKeyPair();

const CHILD = child.deviceId;
const CONTACT = contact.deviceId;

/** Setzt den Kind-Zustand frisch auf: Identität, Verwalter-Liste, FSK-Stufe. */
function resetChild({ guardians = [guardian.deviceId], fsk = 6 } = {}) {
  store.clear();
  store.set('aregoland_identity', JSON.stringify({
    deviceId: CHILD,
    publicKeyJwk: child.publicKeyJwk,
    privateKeyJwk: child.privateKeyJwk,
    keyType: 'jwk',
    displayName: 'Kind',
    createdAt: '2026-01-01T00:00:00.000Z',
    guardians,
    // 2943 D4: an approval counts only from a server-confirmed guardian.
    guardian_confirmed: true,
  }));
  store.set('aregoland_fsk', JSON.stringify({ level: fsk, method: 'parent' }));
}

/** Fährt das ECHTE `applyApprovedContact` gegen den aktuellen Kind-Zustand. */
function apply(payload) {
  const identity = JSON.parse(store.get('aregoland_identity'));
  const handlers = createChildActionHandlers({
    identity,
    manager: { ensureFreshConnection() {}, connect() {}, disconnect() {} },
    updateContactStatus: () => {},
    setContactsVersion: () => {},
    setChatListVersion: () => {},
  });
  return handlers.applyApprovedContact(payload);
}

const canonical = (contactId, ts, encName = '') => CHILD + 'approve_contact' + contactId + ts + encName;
const TS = '2026-05-30T12:00:00.000Z';

// Vorbedingung: ohne den echten Import prüft der Rest nichts.
if (typeof createChildActionHandlers !== 'function') {
  console.error('X createChildActionHandlers ist nicht aus use-child-actions.ts importiert');
  process.exit(1);
}

// ── 1) Echte Freigabe vom Verwalter → akzeptiert ────────────────────────────
resetChild();
expect('Echte Verwalter-Freigabe wird akzeptiert', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), true);
{
  // ── 19) 3357: the answer to the contact is a pairing, not a request ───────
  const frist = Date.now() + 5000;
  while (!posted.some((u) => u.includes(`/sym-pairing/${CONTACT}`)) && Date.now() < frist) await new Promise((r) => setTimeout(r, 10));
  expect('3357: das Kind koppelt den freigegebenen Kontakt (/sym-pairing)', posted.some((u) => u.includes(`/sym-pairing/${CONTACT}`)), true);
  expect('3357: keine Kontakt-Anfrage an ihn (/contact-request)', posted.some((u) => u.includes('/contact-request/')), false);
}
{
  // ── 20) 3357: the contact's side judges the child's pairing ──────────────
  const { noteAskedContact, judgePairing } = await import('../src/app/lib/pairing-offers.ts');
  store.clear();
  expect('3357: nicht gefragt → die Kopplung des Kindes ist kein Nachweis (none)', await judgePairing(CHILD, CONTACT, null), 'none');
  noteAskedContact(CHILD);
  expect('3357: das Kind angefragt → die Kopplung ist die Antwort (asked)', await judgePairing(CHILD, CONTACT, null), 'asked');
}

// ── 2) Fremder signiert, behauptet Verwalter zu sein → verworfen ────────────
resetChild();
expect('Fremd-signierte Freigabe wird verworfen', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(attacker.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), false);

// ── 3) Unsignierte Freigabe (roher Inbox-Spoof) → verworfen ─────────────────
resetChild();
expect('Unsignierte Freigabe wird verworfen', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
}), false);

// ── 4) Manipuliertes Feld: signiert für CONTACT, Paket trägt anderen ────────
resetChild();
expect('Freigabe mit manipuliertem Kontakt-Feld wird verworfen', await apply({
  contact_device_id: otherContact.deviceId, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: otherContact.publicKeyJwk,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), false);

// ── 5) 467: Verwalter beim Kind kein Kontakt → self-zertifizierender Key ────
resetChild();
expect('467: self-zert. parent_public_key_jwk wird akzeptiert (Verwalter kein Kontakt)', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), true);

// ── 6) Untergeschobener Fremd-Schlüssel unter Verwalter-ID → verworfen ──────
// Der Angreifer signiert selbst und legt SEINEN Key als `parent_public_key_jwk`
// unter die echte Verwalter-ID. Der Key hasht nicht zu dieser ID.
resetChild();
expect('467: untergeschobener Fremd-Schlüssel (nicht self-zert.) wird verworfen', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
  parent_public_key_jwk: attacker.publicKeyJwk,
  signature: await signAs(attacker.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), false);

// ── 7) Namens-Blob hängt mit in der Signatur → akzeptiert ───────────────────
resetChild();
{
  const blob = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, 'Oma');
  expect('Freigabe mit mitsigniertem Namens-Blob wird akzeptiert', await apply({
    contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
    contact_public_key_jwk: contact.publicKeyJwk,
    parent_public_key_jwk: guardian.publicKeyJwk,
    display_name_encrypted: blob,
    signature: await signAs(guardian.privateKey, canonical(CONTACT, TS, blob)), timestamp: TS,
  }), true);
}

// ── 8) Umgehängter Namens-Blob aus einer ANDEREN Freigabe → verworfen ───────
// Beide Blobs sind für dieses Kind gültig entschlüsselbar — der Server kennt sie
// aus dem Relay. Nur die Signatur unterscheidet sie.
resetChild();
{
  const blobOma = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, 'Oma');
  const blobLena = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, 'Lena');
  expect('Umgehängter Namens-Blob wird verworfen', await apply({
    contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
    contact_public_key_jwk: contact.publicKeyJwk,
    parent_public_key_jwk: guardian.publicKeyJwk,
    display_name_encrypted: blobOma,
    signature: await signAs(guardian.privateKey, canonical(CONTACT, TS, blobLena)), timestamp: TS,
  }), false);
}

// ── 9) Blob nachgeschoben, wo der Verwalter keinen sendete → verworfen ──────
resetChild();
{
  const blob = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, 'Oma');
  expect('Nachgeschobener Namens-Blob (Verwalter sendete keinen) wird verworfen', await apply({
    contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
    contact_public_key_jwk: contact.publicKeyJwk,
    parent_public_key_jwk: guardian.publicKeyJwk,
    display_name_encrypted: blob,
    signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
  }), false);
}

// ── 9b) 2955gc: echt, aber ohne Kontakt-Schlüssel → nicht übernommen ───────
// Ohne Schlüssel (weder im Paket noch gelernt) kann der Kontakt nicht in die
// Liste. Vorher galt die Freigabe trotzdem als übernommen: Hinweis, Quittung —
// und der Verwalter hörte auf zuzustellen, während der Kontakt nie kam (4:P25).
resetChild();
expect('2955gc: Freigabe ohne Kontakt-Schlüssel gilt nicht als übernommen', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), false);
expect('2955gc: … und es steht kein Kontakt da', JSON.parse(store.get('aregoland_contacts') ?? '[]').some((x) => x.deviceId === CONTACT), false);

// ── 9c) 2955gc: übernommen heißt, der Kontakt steht in der Liste ────────────
resetChild();
await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
});
expect('2955gc: eine angenommene Freigabe steht als Kontakt in der Liste', JSON.parse(store.get('aregoland_contacts') ?? '[]').some((x) => x.deviceId === CONTACT), true);

// ── 10) Echt signiert, aber der Absender ist gar kein Verwalter ─────────────
resetChild({ guardians: [attacker.deviceId] });
expect('Freigabe von einem Nicht-Verwalter wird verworfen', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), false);

// ── 11) 987: ab FSK 12 entscheidet das Kind selbst ──────────────────────────
// Der Server weist die Freigabe schon ab; dieser Riegel deckt den Weg ab, den
// der Server nicht sieht — die gehaltene Zustellung über den offenen Relay.
// Echt signiert, echter Verwalter, und trotzdem verworfen.
resetChild({ fsk: 12 });
expect('987: ab FSK 12 wird auch eine ECHTE Verwalter-Freigabe verworfen', await apply({
  contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
  contact_public_key_jwk: contact.publicKeyJwk,
  parent_public_key_jwk: guardian.publicKeyJwk,
  signature: await signAs(guardian.privateKey, canonical(CONTACT, TS)), timestamp: TS,
}), false);

// ── 12-15) 1588: Was das KIND davon zu sehen bekommt ────────────────────────
// Zwei Zusagen, beide von Aras ausgelöst („Kind bekam ein Toast, das verwalter
// hat ein kontakt iuho2o3476h98nv2134... eingefügt"):
//   (a) Die rohe Geräte-Kennung steht in KEINEM Hinweis und in KEINEM
//       gespeicherten Namen — auch nicht als Rückfall, wenn der verschlüsselte
//       Name fehlt. Der gespeicherte Wert bleibt dann leer; die Anzeige-Kaskade
//       (`resolveKnownSenderName`) löst leer beim Rendern auf.
//   (b) Der Hinweis nennt den MENSCHEN beim Namen, nicht die Rolle. „Verwalter"
//       kommt darin nicht mehr vor.
//
// Zur Verlässlichkeit dieser vier: siehe Gate-Eintrag (Mutanten + Gegenproben).
{
  const { subscribeAppToast } = await import('../src/app/lib/app-toast.ts');
  const gesehen = [];
  subscribeAppToast((liste) => { for (const t of liste) if (!gesehen.includes(t.text)) gesehen.push(t.text); });

  /** Fährt den ECHTEN Hinweis-Pfad und wartet, bis ein Hinweis da ist. */
  async function hinweisFuer(payload) {
    const vorher = gesehen.length;
    const identity = JSON.parse(store.get('aregoland_identity'));
    createChildActionHandlers({
      identity,
      manager: { ensureFreshConnection() {}, connect() {}, disconnect() {} },
      updateContactStatus: () => {},
      setContactsVersion: () => {},
      setChatListVersion: () => {},
    }).handleChildContactApproved(payload);
    // Anker: ohne einen NEUEN Hinweis misst die Abwesenheits-Prüfung darunter
    // nichts (ein leerer Text enthält keine Kennung und kein „Verwalter").
    const frist = Date.now() + 5000;
    while (gesehen.length === vorher && Date.now() < frist) await new Promise((r) => setTimeout(r, 10));
    return gesehen.length > vorher ? gesehen[gesehen.length - 1] : null;
  }

  const echteFreigabe = async (encName = '') => ({
    contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
    contact_public_key_jwk: contact.publicKeyJwk,
    parent_public_key_jwk: guardian.publicKeyJwk,
    ...(encName ? { display_name_encrypted: encName } : {}),
    signature: await signAs(guardian.privateKey, canonical(CONTACT, TS, encName)), timestamp: TS,
  });
  const gespeicherterName = () => {
    const c = JSON.parse(store.get('aregoland_contacts') ?? '[]').find((x) => x.deviceId === CONTACT);
    const chat = JSON.parse(store.get('aregoland_chats') ?? '[]').find((x) => x.id === CONTACT);
    // Vorbedingung: ist gar nichts gespeichert, wäre „trägt nicht die Kennung"
    // trivial wahr. Dann sagt der Rückgabewert `null` statt eines leeren Namens.
    if (!c || !chat) return null;
    return { kontakt: c.displayName, chat: chat.name };
  };

  // 12) Ohne entschlüsselbaren Namen: gespeichert wird LEER, nie die Kennung.
  resetChild();
  await apply(await echteFreigabe());
  expect('1588: ohne Namen steht die Kennung NICHT im Kontakt', JSON.stringify(gespeicherterName()), JSON.stringify({ kontakt: '', chat: '' }));

  // 13) Gegenprobe: mit Namen steht der Name da — sonst wäre 12 auch grün,
  //     wenn gar kein Name mehr durchkäme.
  resetChild();
  {
    const blob = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, 'Oma');
    await apply(await echteFreigabe(blob));
    expect('1588: mit Namen steht der Name im Kontakt', JSON.stringify(gespeicherterName()), JSON.stringify({ kontakt: 'Oma', chat: 'Oma' }));
  }

  // 14) Der Hinweis: kein Rollenwort, keine Kennung — weder die des Kontakts
  //     noch die des Verwalters. Ohne Namen ein freundlicher Ersatz.
  resetChild();
  {
    const text = await hinweisFuer(await echteFreigabe());
    expect('1588: Hinweis kam an (Anker für die drei Prüfungen darunter)', typeof text, 'string');
    expect('1588: Hinweis nennt nicht die Rolle', String(text).includes('Verwalter'), false);
    expect('1588: Hinweis zeigt keine Kontakt-Kennung', String(text).includes(CONTACT), false);
    expect('1588: Hinweis zeigt keine Verwalter-Kennung', String(text).includes(guardian.deviceId), false);
  }

  // 15) Gegenprobe: kennt das Kind den Verwalter beim Namen, steht DER im Satz.
  //     Ohne diese Zeile wäre 14 auch mit einem festen Text ohne jeden Namen
  //     grün — geprüft wäre dann nur, dass „Verwalter" fehlt.
  resetChild();
  store.set('aregoland_contacts', JSON.stringify([{
    deviceId: guardian.deviceId, displayName: 'Papa',
    publicKeyJwk: guardian.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z',
  }]));
  {
    const blob = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, 'Oma');
    const text = await hinweisFuer(await echteFreigabe(blob));
    expect('1588: Hinweis nennt den Verwalter beim Namen', text, 'Papa hat Oma für dich hinzugefügt.');
  }
}

// ── 16-18) 1588 (Teil 2): die zwölf Einstellungs-Hinweise ───────────────────
// Dieselbe Zusage eine Datei weiter: `childSettingToastText` trug zwölfmal den
// ganzen Satz samt „Dein Verwalter hat …". Jetzt nimmt es den Menschen als
// `who` und liefert den ganzen Satz aus `guardianNotice.setting.*` (2708).
//
// Gefahren wird der ECHTE `handleChildSettingsUpdate` — nicht die Text-Funktion
// allein: geprüft werden soll, was das Kind sieht, und das entsteht erst an der
// Aufrufstelle. Die Prüfung über alle Kategorien steht daneben, weil ein Satz
// pro Lauf nur EINE der zwölf abdeckt.
{
  const { subscribeAppToast } = await import('../src/app/lib/app-toast.ts');
  const { childSettingToastText, guardianSettingCategories } = await import('../src/app/lib/guardian-settings.ts');
  const GUARDIAN_SETTING_CATEGORIES = guardianSettingCategories();
  const gesehen = [];
  subscribeAppToast((liste) => { for (const t of liste) if (!gesehen.includes(t.text)) gesehen.push(t.text); });

  // 16) Alle Rückgaben (jede Kategorie + der Standard-Zweig) sind ganze
  //     Sätze mit dem Menschen vorn: kein Rollenwort, und jeder Text ist da —
  //     ein fehlender Schlüssel käme als lesbar gemachter Schlüsselname heraus
  //     und finge dann nicht mit „Papa hat " an.
  {
    const alle = [...GUARDIAN_SETTING_CATEGORIES, 'gibt-es-nicht'].map((k) => childSettingToastText(k, 'Papa'));
    // 3023d: die Zahl kommt aus der Liste — mit `rewards` (2944q) sind es
    // zwölf Kategorien plus der Standard-Zweig; eine feste 12 wurde still falsch.
    const erwartet = GUARDIAN_SETTING_CATEGORIES.length + 1;
    expect('1588: alle Einstellungs-Sätze geprüft (Anker)', alle.length >= 13 && alle.length === erwartet, true);
    expect('1588: kein Einstellungs-Satz nennt die Rolle', alle.filter((t) => t.includes('Verwalter')).length, 0);
    expect('2708: jeder Einstellungs-Satz beginnt mit dem Menschen', alle.filter((t) => !t.startsWith('Papa hat ')).length, 0);
    expect('2708: jede Kategorie hat ihren eigenen Satz', new Set(alle).size, erwartet);
  }

  // 17+18) Der echte Weg: Verwalter stellt den Start-Bildschirm um. Das Kind
  //        kennt ihn als „Papa" — genau das muss im Satz stehen.
  resetChild();
  store.set('aregoland_contacts', JSON.stringify([{
    deviceId: guardian.deviceId, displayName: 'Papa',
    publicKeyJwk: guardian.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z',
  }]));
  {
    const identity = JSON.parse(store.get('aregoland_identity'));
    const vorher = gesehen.length;
    const umschlag = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, 'menschen');
    createChildActionHandlers({
      identity,
      manager: { ensureFreshConnection() {}, connect() {}, disconnect() {} },
      updateContactStatus: () => {},
      setContactsVersion: () => {},
      setChatListVersion: () => {},
    }).handleChildSettingsUpdate({
      kategorie: 'start_screen',
      payload_encrypted: umschlag,
      guardian_id: guardian.deviceId,
      // 1301i: Das Paket braucht jetzt die Verwalter-Unterschrift, sonst wird es
      // gar nicht mehr übernommen — und dann entsteht auch kein Hinweis, dessen
      // Wortlaut hier geprüft werden soll. Sie reist seit 1375h ohnehin mit; bis
      // 1301i entschied sie nur über den Verlaufs-Eintrag, nicht über die
      // Übernahme. Der signierte String deckt seit 1855 auch den Wert
      // (`guardianSettingSignedData`) — hier ausgeschrieben, damit dieser Lauf
      // beim nächsten Umbau am String scheitert und nicht still grün bleibt.
      signature: await signAs(guardian.privateKey, CHILD + 'guardian_setting' + 'start_screen' + '|' + TS + '|' + '' + '|' + umschlag),
      timestamp: TS,
    });
    // Anker: ohne einen NEUEN Hinweis prüft die Zeile darunter nichts.
    const frist = Date.now() + 5000;
    while (gesehen.length === vorher && Date.now() < frist) await new Promise((r) => setTimeout(r, 10));
    const text = gesehen.length > vorher ? gesehen[gesehen.length - 1] : null;
    expect('1588: Einstellungs-Hinweis kam an (Anker)', typeof text, 'string');
    expect('1588: Einstellungs-Hinweis nennt den Verwalter beim Namen', text, 'Papa hat deinen Start-Bildschirm geändert.');
  }
}

// ── 3329as) Geschwister als Kontakte: der Name, den der Verwalter gab ───────
// Aras fügte seine Kinder einander als Kontakte ein und sie sahen nur AL-IDs.
// (a) Steht der Kontakt schon (ohne Namen, unter einer Kennung), nimmt eine
//     spätere Freigabe MIT Namen dessen Platz ein — ein echter Name bleibt.
// (b) Der Verwalter schickt für ein EIGENES Kind den Namen, den er ihm gab
//     (die Kinder-Liste), nicht dessen meist verborgenen Profilnamen.
{
  const { loadContacts, saveContact } = await import('../src/app/auth/contacts.ts');
  const nameVon = (id) => loadContacts().find((c) => c.deviceId === id)?.displayName;
  const freigabeMit = async (name, ts) => {
    const blob = await encryptGuardianSettingPayload(CHILD, child.publicKeyJwk, name);
    return apply({
      contact_device_id: CONTACT, parent_id: guardian.deviceId, child_id: CHILD,
      contact_public_key_jwk: contact.publicKeyJwk, parent_public_key_jwk: guardian.publicKeyJwk,
      display_name_encrypted: blob, signature: await signAs(guardian.privateKey, canonical(CONTACT, ts, blob)), timestamp: ts,
    });
  };
  resetChild();
  saveContact({ deviceId: CONTACT, displayName: '', publicKeyJwk: contact.publicKeyJwk, addedAt: TS });
  expect('3329as (a) Freigabe mit Namen für einen Kontakt ohne Namen wird angenommen', await freigabeMit('Emma', '2026-05-30T12:10:00.000Z'), true);
  expect('3329as (a) …und der Kontakt heißt danach so, wie der Verwalter ihn nannte', nameVon(CONTACT), 'Emma');
  expect('3329as (a) ein echter Name bleibt stehen, eine spätere Freigabe überschreibt ihn nicht', (await freigabeMit('Anders', '2026-05-30T12:20:00.000Z'), nameVon(CONTACT)), 'Emma');

  // (b) Verwalter-Seite: approveContactForChild für ein eigenes Kind als Kontakt.
  const { approveContactForChild } = await import('../src/app/lib/contact-grants.ts');
  const { loadGuardianDeliveries } = await import('../src/app/lib/guardian-delivery-outbox.ts');
  const { decryptGuardianSettingPayload } = await import('../src/app/lib/guardian-settings-crypto.ts');
  const { getOpeningKey } = await import('../src/app/lib/device-seal-key.ts');
  store.clear();
  store.set('aregoland_identity', JSON.stringify({ deviceId: guardian.deviceId, publicKeyJwk: guardian.publicKeyJwk, privateKeyJwk: guardian.privateKeyJwk, keyType: 'jwk', displayName: 'Papa', createdAt: TS }));
  // Beide sind seine Kinder: CHILD (Mia) bekommt CONTACT (Emma) als Kontakt.
  store.set('aregoland_linked_children', JSON.stringify([
    { childId: CHILD, displayName: 'Mia', alId: 'AL-MIA0001' },
    { childId: CONTACT, displayName: 'Emma', alId: 'AL-EMMA001' },
  ]));
  const { getSigningKey } = await import('../src/app/auth/identity.ts');
  await approveContactForChild({
    signingKey: getSigningKey(JSON.parse(store.get('aregoland_identity'))),
    guardianId: guardian.deviceId, childId: CHILD, contactDeviceId: CONTACT,
    contactDisplayName: '', contactPublicKeyJwk: contact.publicKeyJwk, childPublicKeyJwk: child.publicKeyJwk,
  });
  const msg = loadGuardianDeliveries().find((i) => i.message?.type === 'child_contact_approved' && i.message?.contact_device_id === CONTACT)?.message;
  let offen = '';
  if (msg?.display_name_encrypted) {
    const opening = getOpeningKey({ deviceId: CHILD, publicKeyJwk: child.publicKeyJwk, privateKeyJwk: child.privateKeyJwk, keyType: 'jwk' });
    offen = (await decryptGuardianSettingPayload(opening, CHILD, msg.display_name_encrypted).catch(() => '')) ?? '';
  }
  expect('3329as (b) für ein eigenes Kind geht der Name mit, den der Verwalter ihm gab (nicht leer, keine AL-ID)', offen, 'Emma');
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Kind-Freigabe-Checks bestanden.');
