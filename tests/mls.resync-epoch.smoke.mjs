// Aufgabe 596b — Smoke-Test fuer die MLS-Epoch-Reconciliation (Tree-Resync bei
// verpasstem Commit).
//
// Verifiziert die Mechanik hinter createResyncGroupInfo + resyncFromGroupInfo:
//   1) Founder (Alice) startet die Gruppe und addet Bob (2 Leaves, Epoch 1).
//   2) Alice addet Clara (Epoch 2) — Bob VERPASST diesen Commit (faellt aus dem
//      Epoch-Takt, wie bei WS-Down ueber den Reconnect hinaus). Clara joint.
//   3) Bob haengt jetzt auf Epoch 1, Alice/Clara auf Epoch 2 → Luecke.
//   4) Alice liefert ihr aktuelles GroupInfo (oeffentlicher RatchetTree +
//      external_pub) wie createResyncGroupInfo.
//   5) Bob schliesst per External-Commit auf — wie resyncFromGroupInfo:
//      joinGroupExternal(resync:true) findet Bobs altes Leaf am stabilen
//      signaturePublicKey, ersetzt es; init/hpke-Private LEER (nur
//      signaturePrivateKey aus dem State noetig). Bob landet auf Epoch 3.
//   6) Alice & Clara verarbeiten Bobs External-Commit (processPublicMessage) und
//      ziehen auf Epoch 3 nach.
//   7) Alice schickt eine Application-Message in der neuen Epoch — Bob (frisch
//      aufgeschlossen) kann sie wieder entschluesseln, und Bobs Tree enthaelt
//      jetzt Claras Leaf (die verpasste Mitgliedschaft ist nachgeholt).
//
// Laeuft als:  node tests/mls.resync-epoch.smoke.mjs
// Node hat kein IndexedDB / localStorage — der Test prueft direkt die
// ts-mls-API-Calls (Persistenz-Schicht ist trivial und separat abgedeckt).

import {
  createApplicationMessage,
  createCommit,
  createGroup,
  joinGroup,
  joinGroupExternal,
  createGroupInfoWithExternalPubAndRatchetTree,
  processPrivateMessage,
  processPublicMessage,
  getCiphersuiteImpl,
  getCiphersuiteFromName,
  defaultCapabilities,
  defaultLifetime,
  emptyPskIndex,
  generateKeyPackage,
  encodeMlsMessage,
  decodeMlsMessage,
} from 'ts-mls';

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const impl = await getCiphersuiteImpl(
  getCiphersuiteFromName('MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519'),
);
const enc = new TextEncoder();
const dec = new TextDecoder();

const mkKp = async (id) =>
  generateKeyPackage(
    { credentialType: 'basic', identity: enc.encode(id) },
    defaultCapabilities(),
    defaultLifetime,
    [],
    impl,
  );

const addCommit = async (state, kpPublic) => {
  const wire = encodeMlsMessage({ keyPackage: kpPublic, wireformat: 'mls_key_package', version: 'mls10' });
  const decoded = decodeMlsMessage(wire, 0)[0];
  return createCommit(
    { state, cipherSuite: impl },
    { extraProposals: [{ proposalType: 'add', add: { keyPackage: decoded.keyPackage } }], ratchetTreeExtension: true },
  );
};

const joinViaWelcome = async (welcome, kp) => {
  const wire = encodeMlsMessage({ welcome, wireformat: 'mls_welcome', version: 'mls10' });
  const decoded = decodeMlsMessage(wire, 0)[0];
  return joinGroup(decoded.welcome, kp.publicPackage, kp.privatePackage, emptyPskIndex, impl);
};

const identitiesInTree = (state) => {
  const ids = [];
  for (const node of state.ratchetTree) {
    if (!node || typeof node !== 'object' || !('leaf' in node)) continue;
    const cred = node.leaf?.credential;
    if (cred?.credentialType === 'basic' && cred.identity) ids.push(dec.decode(cred.identity));
  }
  return ids.sort();
};

// ── 1) Bootstrap + Add Bob ────────────────────────────────────────────────────
const aliceKp = await mkKp('alice@aregoland');
const bobKp = await mkKp('bob@aregoland');
const claraKp = await mkKp('clara@aregoland');

const groupId = enc.encode('aregoland-space:room-596b-test');
let aliceGroup = await createGroup(groupId, aliceKp.publicPackage, aliceKp.privatePackage, [], impl);

const addBob = await addCommit(aliceGroup, bobKp.publicPackage);
aliceGroup = addBob.newState;
let bobGroup = await joinViaWelcome(addBob.welcome, bobKp);
expect('Setup: Alice & Bob in derselben Epoch',
  String(bobGroup.groupContext.epoch), String(aliceGroup.groupContext.epoch));

const bobEpochBeforeGap = Number(bobGroup.groupContext.epoch);

// ── 2) Alice addet Clara — Bob VERPASST diesen Commit ─────────────────────────
const addClara = await addCommit(aliceGroup, claraKp.publicPackage);
aliceGroup = addClara.newState;
let claraGroup = await joinViaWelcome(addClara.welcome, claraKp);
// Bob verarbeitet den Add(Clara)-Commit ABSICHTLICH NICHT → er faellt zurueck.

expect('Bob haengt eine Epoch zurueck (Luecke)',
  Number(aliceGroup.groupContext.epoch) === bobEpochBeforeGap + 1
    && Number(bobGroup.groupContext.epoch) === bobEpochBeforeGap,
  true);
expect('Bobs Tree kennt Clara noch NICHT',
  identitiesInTree(bobGroup).includes('clara@aregoland'), false);

// Beleg fuer die Out-of-Order-Sperre: Bob kann eine Nachricht der neuen Epoch
// (noch) nicht lesen.
{
  const pre = await createApplicationMessage(aliceGroup, enc.encode('vor-resync'), impl);
  aliceGroup = pre.newState;
  const w = encodeMlsMessage({ privateMessage: pre.privateMessage, wireformat: 'mls_private_message', version: 'mls10' });
  const d = decodeMlsMessage(w, 0)[0];
  // Clara (in Sync) liest, Bob (zurueck) nicht.
  claraGroup = (await processPrivateMessage(claraGroup, d.privateMessage, emptyPskIndex, impl)).newState;
  let bobCouldRead = false;
  try {
    const t = await processPrivateMessage(bobGroup, d.privateMessage, emptyPskIndex, impl);
    if (t && t.message && dec.decode(t.message) === 'vor-resync') bobCouldRead = true;
  } catch { bobCouldRead = false; }
  expect('Bob kann VOR dem Resync die neue Epoch NICHT lesen', bobCouldRead, false);
}

const epochAtResync = Number(aliceGroup.groupContext.epoch);

// ── 3) Alice liefert GroupInfo (createResyncGroupInfo) ────────────────────────
const groupInfo = await createGroupInfoWithExternalPubAndRatchetTree(aliceGroup, [], impl);
const extTypes = groupInfo.extensions.map((e) => e.extensionType).sort();
expect('GroupInfo traegt external_pub + ratchet_tree',
  extTypes.includes('external_pub') && extTypes.includes('ratchet_tree'), true);
expect('GroupInfo leakt keinen privaten State',
  'signaturePrivateKey' in groupInfo || 'keySchedule' in groupInfo || 'secretTree' in groupInfo, false);

// ── 4) Bob schliesst per External-Commit auf (resyncFromGroupInfo) ────────────
// Spiegelt resyncFromGroupInfo: Bobs urspruengliches oeffentliches KeyPackage
// (Leaf-Match ueber signaturePublicKey) + signaturePrivateKey aus dem State,
// init/hpke LEER (im resync-Pfad ungenutzt).
const bobPrivateForResync = {
  signaturePrivateKey: bobGroup.signaturePrivateKey,
  initPrivateKey: new Uint8Array(0),
  hpkePrivateKey: new Uint8Array(0),
};
const resync = await joinGroupExternal(groupInfo, bobKp.publicPackage, bobPrivateForResync, true, impl);
bobGroup = resync.newState;
expect('Bob nach Resync auf Epoch (Resync-Epoch + 1)',
  Number(bobGroup.groupContext.epoch), epochAtResync + 1);
expect('Bobs Tree kennt jetzt Clara (verpasste Mitgliedschaft nachgeholt)',
  identitiesInTree(bobGroup).includes('clara@aregoland'), true);

// ── 5) Alice & Clara verarbeiten Bobs External-Commit ─────────────────────────
const extWire = encodeMlsMessage({ publicMessage: resync.publicMessage, wireformat: 'mls_public_message', version: 'mls10' });
const extDecoded = decodeMlsMessage(extWire, 0)[0];
aliceGroup = (await processPublicMessage(aliceGroup, extDecoded.publicMessage, emptyPskIndex, impl)).newState;
claraGroup = (await processPublicMessage(claraGroup, extDecoded.publicMessage, emptyPskIndex, impl)).newState;
expect('Alice & Clara nach External-Commit in Bobs neuer Epoch',
  [String(aliceGroup.groupContext.epoch), String(claraGroup.groupContext.epoch)],
  [String(bobGroup.groupContext.epoch), String(bobGroup.groupContext.epoch)]);

// ── 6) Application-Message in neuer Epoch — Bob liest wieder mit ──────────────
const geheim = 'Nach dem Resync — Bob ist wieder im Takt (596b)';
const app = await createApplicationMessage(aliceGroup, enc.encode(geheim), impl);
aliceGroup = app.newState;
const appWire = encodeMlsMessage({ privateMessage: app.privateMessage, wireformat: 'mls_private_message', version: 'mls10' });
const appDecoded = decodeMlsMessage(appWire, 0)[0];
const bobReads = await processPrivateMessage(bobGroup, appDecoded.privateMessage, emptyPskIndex, impl);
expect('Bob entschluesselt die Nachricht der neuen Epoch NACH dem Resync', dec.decode(bobReads.message), geheim);

if (failed) {
  console.log('\n— MLS-Resync-Epoch-Smoke-Test (596b) FEHLGESCHLAGEN —');
  process.exit(1);
} else {
  console.log('\n— MLS-Resync-Epoch-Smoke-Test (596b) OK —');
}
