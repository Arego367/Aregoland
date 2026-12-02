// Guard 5734 — a one-sided contact pair heals (card 4.17 / 4.37).
//
// The case (dev, 2.12): elternteil held skript-kind as a contact, skript-kind
// had lost elternteil. skript-kind asked (a contact request, resent daily);
// elternteil's inbox dropped it because the sender was already `mutual`
// (guard 437, meant for the echo after a fresh pairing). Neither side ever
// repaired the pair, and nobody was told.
//
//  H1  `sameDeviceKey` compares the public parts of two keys.
//  H2  An answer to a known contact's request is claimed at most once an hour
//      per peer and per answering id (a sender that keeps asking cannot make
//      this device send more).
//  H3  `answerKnownContactRequest` answers with a pairing back (4.17) — and a
//      second request in the hour sends nothing.
//  D   `showContactRequest`, cut out of use-inbox-listener.ts and driven:
//      D1 a held contact (same key, mutual) is answered, never shown;
//      D2 also with no status written (a plain contact);
//      D3 also on a locked child — and NOT handed to the guardians (the 437
//         echo must not reach the guardian inbox twice);
//      D4 a „mutual" mark with no contact entry behind it is shown (the
//         other broken half), not dropped;
//      D5 a stranger is shown, not answered;
//      D6 a contact marked removed is shown, not answered;
//      D7 a profile answers as itself (its id travels).
//  L   No loop: the sym_pairing branch sends nothing back (no request, no
//      pairing) — a pairing only stores and ends the own request.
//  K   A locked child takes a pairing from a guardian-approved person or its
//      guardian (else a lost approved contact never comes back), still only
//      with the evidence of `judgePairing`.
//
// Runs as:  npx tsx tests/contact-pair-heal.smoke.mjs

import { cut, drive, spy, settle, parse, findAll, callsTo, ts } from './harness/source-reader.mjs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── environment before the app modules load ─────────────────────────────────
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
globalThis.dispatchEvent = () => true;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const posts = [];
globalThis.fetch = async (url) => {
  posts.push(String(url));
  return { ok: true, status: 202, json: async () => ({ delivered: true, buffered: false }) };
};

const pairing = await import('../src/app/lib/contact-pairing.ts');

const KEY_A = { kty: 'EC', crv: 'P-256', x: 'xA', y: 'yA' };
const KEY_A2 = { y: 'yA', x: 'xA', crv: 'P-256', kty: 'EC', ext: true, key_ops: ['verify'] };
const KEY_B = { kty: 'EC', crv: 'P-256', x: 'xB', y: 'yB' };

// ── H1 ───────────────────────────────────────────────────────────────────────
ok(pairing.sameDeviceKey(KEY_A, KEY_A2), 'H1a same public parts, other order and extra members → same key');
ok(!pairing.sameDeviceKey(KEY_A, KEY_B), 'H1b other x/y → not the same key');
ok(!pairing.sameDeviceKey(KEY_A, null) && !pairing.sameDeviceKey(undefined, KEY_A), 'H1c a missing key is never the same');

// ── H2 ───────────────────────────────────────────────────────────────────────
{
  pairing.resetKnownRequestAnswersForTests();
  const t0 = 1_000_000;
  const gap = pairing.KNOWN_REQUEST_ANSWER_GAP_MS;
  ok(gap >= 30 * 60_000, `H2a the gap is at least half an hour (${gap / 60_000} min)`);
  ok(pairing.claimKnownRequestAnswer('peer1', undefined, t0), 'H2b first request of a peer → answered');
  ok(!pairing.claimKnownRequestAnswer('peer1', undefined, t0 + gap - 1), 'H2c again inside the gap → not answered');
  ok(pairing.claimKnownRequestAnswer('peer2', undefined, t0 + 1), 'H2d another peer has its own gap');
  ok(pairing.claimKnownRequestAnswer('peer1', 'profileX', t0 + 2), 'H2e a profile answering the same peer has its own gap');
  ok(pairing.claimKnownRequestAnswer('peer1', undefined, t0 + gap), 'H2f after the gap → answered again');
  ok(!pairing.claimKnownRequestAnswer('', undefined, t0), 'H2g no peer id → nothing');
}

// ── H3 ───────────────────────────────────────────────────────────────────────
{
  pairing.resetKnownRequestAnswersForTests();
  const makeDevice = async (name) => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await crypto.subtle.exportKey('raw', kp.publicKey)));
    return { deviceId: Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join(''), publicKeyJwk, privateKeyJwk, displayName: name, keyType: 'jwk' };
  };
  const me = await makeDevice('Ich');
  const peer = await makeDevice('Peer');
  localStorage.setItem('aregoland_identity', JSON.stringify(me));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true }));
  posts.length = 0;
  let first;
  try { first = await pairing.answerKnownContactRequest(me, peer.deviceId, peer.publicKeyJwk); } catch (e) { first = e; }
  await settle();
  const symPosts = () => posts.filter((u) => u.includes('sym-pairing')).length;
  ok(symPosts() >= 1 && first === true, `H3a the first request of a held contact sends a pairing back (${symPosts()} posts)`);
  const before = posts.length;
  const second = await pairing.answerKnownContactRequest(me, peer.deviceId, peer.publicKeyJwk);
  await settle();
  ok(second === false && posts.length === before, 'H3b a second request inside the hour sends nothing');
  ok(await pairing.answerKnownContactRequest(null, 'peer4', KEY_A) === false, 'H3c without an identity nothing goes out');
}

// ── D: showContactRequest driven ─────────────────────────────────────────────
const LISTENER = 'src/app/hooks/use-inbox-listener.ts';
const { text } = cut(LISTENER, 'showContactRequest');
ok(text.length > 0, 'D0 showContactRequest found in use-inbox-listener.ts');

const PEER = 'peer000000000000000000aa';
async function run({ contacts = [], status = null, locked = false, furtherId = null, profileContact = null, key = KEY_A } = {}) {
  const log = [];
  const calls = { answer: [], shown: 0, forwarded: 0, removedReq: 0 };
  const scope = {
    furtherId,
    identity: { deviceId: 'me000000000000000000000a' },
    findIdentityContact: (_f, id) => (profileContact && id === PEER ? profileContact : undefined),
    getContactStatus: () => status,
    loadContacts: () => contacts,
    sameDeviceKey: pairing.sameDeviceKey,
    removeContactRequest: () => { calls.removedReq++; },
    answerKnownContactRequest: spy('answerKnownContactRequest', async (...a) => { calls.answer.push(a); return true; }, log),
    contactRequestEntryId: (r) => `${r.identityId ?? ''}:${r.deviceId}`,
    isContactRequestDeclined: () => false,
    getContactRequest: () => null,
    isChildLocked: () => locked,
    isChildStrangersOff: () => false,
    forwardStrangerRequestToGuardians: () => { calls.forwarded++; },
    wireName: (n) => n,
    shouldDropContactRequestFrom: () => false,
    isTestPartnerDevice: async () => false,
    addContactRequest: () => { calls.shown++; },
    carriedAccountAnchor: () => ({}),
    setContactsVersion: () => {},
    setChatListVersion: () => {},
    resolveContactRequestName: () => 'X',
    i18n: { t: (k) => k },
    setToast: () => {},
    openContactRequest: () => {},
    requestActionsOn: () => false,
    answerContactRequest: () => {},
    readNotifSettings: () => ({ push: false }),
    postContactRequestNotice: async () => {},
    console: { warn() {}, log() {} },
  };
  const { value } = drive(text, scope, { log });
  await value({ deviceId: PEER, publicKeyJwk: key, displayName: 'Peer' }, 'Peer', undefined);
  await settle();
  return calls;
}
const held = [{ deviceId: PEER, displayName: 'Peer', publicKeyJwk: KEY_A, addedAt: '2026-01-01' }];
{
  const c = await run({ contacts: held, status: 'mutual' });
  ok(c.answer.length === 1 && c.shown === 0, 'D1 held contact (mutual, same key) → answered with a pairing, not shown');
  ok(c.answer[0]?.[1] === PEER && c.answer[0]?.[3] === undefined, 'D1b answered to the sender, as the page');
}
{
  const c = await run({ contacts: held, status: null });
  ok(c.answer.length === 1 && c.shown === 0, 'D2 held contact with no status written → answered, not shown');
}
{
  const c = await run({ contacts: held, status: 'mutual', locked: true });
  ok(c.answer.length === 1 && c.forwarded === 0 && c.shown === 0, 'D3 locked child holding the sender → answered, nothing to the guardians (437 echo)');
}
{
  const c = await run({ contacts: [], status: 'mutual' });
  ok(c.answer.length === 0 && c.shown === 1, 'D4 „mutual" mark without a contact entry → shown, not dropped');
}
{
  const c = await run({ contacts: [], status: null });
  ok(c.answer.length === 0 && c.shown === 1, 'D5 stranger → shown, not answered');
}
{
  const c = await run({ contacts: held, status: 'removed' });
  ok(c.answer.length === 0 && c.shown === 1, 'D6 contact marked removed → shown, not answered');
}
{
  const c = await run({ furtherId: 'prof1', profileContact: { deviceId: PEER, publicKeyJwk: KEY_A } });
  ok(c.answer.length === 1 && c.answer[0]?.[3] === 'prof1' && c.shown === 0, 'D7 a profile holding the sender answers as itself');
}
{
  const c = await run({ contacts: held, status: 'mutual', key: KEY_B });
  ok(c.answer.length === 0, 'D8 a request whose key differs from the held one is never answered automatically');
}

// ── L and K: the sym_pairing branch ──────────────────────────────────────────
{
  const sf = parse(LISTENER);
  const branch = findAll(sf, (n) => ts.isIfStatement(n)
    && /msg\.type\s*===\s*'sym_pairing'/.test(n.expression.getText(sf)))[0];
  ok(!!branch, 'L0 the sym_pairing branch found');
  if (branch) {
    const sends = callsTo(branch, /^(sendContactRequest|sendSymPairing|answerKnownContactRequest|deliverShare)$/);
    ok(sends.length === 0, `L1 the sym_pairing branch sends nothing back (${sends.map((c) => c.getText(sf)).join(', ') || 'none'})`);
    const lockIfs = findAll(branch.thenStatement, (n) => ts.isIfStatement(n) && /lockedChildTakesPairingFrom\(|isChildLocked\(\)/.test(n.expression.getText(sf)));
    ok(lockIfs.length === 1, 'K1 exactly one child-lock guard in the sym_pairing branch');
    const g = lockIfs[0]?.expression.getText(sf) ?? '';
    ok(/^!\s*lockedChildTakesPairingFrom\(p\.deviceId\)$/.test(g.trim()) && lockIfs[0] && /return/.test(lockIfs[0].thenStatement.getText(sf)),
      'K2 the branch asks lockedChildTakesPairingFrom(sender) and returns when it says no');
    const fn = findAll(parse('src/app/lib/contact-pairing.ts'), (n) => ts.isFunctionDeclaration(n) && n.name?.text === 'lockedChildTakesPairingFrom')[0];
    const body = fn ? fn.body.getText() : '';
    ok(/if\s*\(!isChildLocked\(\)\)\s*return true/.test(body) && /isContactVerwalterApproved\(senderId\)\s*\|\|\s*isMyGuardianDevice\(senderId\)/.test(body),
      'K2b lockedChildTakesPairingFrom: open when not locked, else only approved or guardian');
    const judge = callsTo(branch, 'judgePairing');
    ok(judge.length === 1 && lockIfs[0] && lockIfs[0].getStart(sf) < judge[0].getStart(sf),
      'K3 the lock stands before the evidence check, which still runs for everyone');
  }
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
