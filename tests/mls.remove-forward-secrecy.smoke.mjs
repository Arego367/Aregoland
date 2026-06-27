// Aufgabe 586be — Smoke-Test fuer den MLS-Remove-Pfad (Forward Secrecy beim
// Mitglied-Entfernen).
//
// Verifiziert die Sicherheits-Eigenschaft hinter commitRemoveMembers:
//   1) Founder (Alice) startet die Gruppe, addet Bob und Clara (3 Leaves).
//   2) Alice entfernt Bob per Remove-Proposal-Commit (wie commitRemoveMembers:
//      Leaf-Index ueber das Credential-Identity-Scan ermittelt).
//   3) Clara verarbeitet den Remove-Commit und bleibt mit Alice in Sync.
//   4) Alice schickt eine Application-Message in der NEUEN Epoch.
//   5) Clara (verbliebenes Mitglied) kann sie entschluesseln.
//   6) Bob (entfernt, alter Group-State) kann sie NICHT entschluesseln
//      → Forward Secrecy: ab dem Remove-Commit kein Mitlesen mehr.
//
// Laeuft als:  node tests/mls.remove-forward-secrecy.smoke.mjs
// Node hat kein IndexedDB / localStorage — der Test prueft direkt die
// ts-mls-API-Calls (Persistenz-Schicht ist trivial und separat abgedeckt).

import {
  createApplicationMessage,
  createCommit,
  createGroup,
  joinGroup,
  processPrivateMessage,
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

// Spiegelt die deviceId→leafIndex-Logik aus group-manager.commitRemoveMembers:
// Leaves an geraden Knoten-Indizes, leafIndex = arrayIndex / 2.
const leafIndexForIdentity = (state, identity) => {
  const tree = state.ratchetTree;
  for (let i = 0; i < tree.length; i++) {
    const node = tree[i];
    if (!node || typeof node !== 'object' || !('leaf' in node)) continue;
    const cred = node.leaf?.credential;
    if (cred?.credentialType !== 'basic' || !cred.identity) continue;
    if (dec.decode(cred.identity) === identity) return i >> 1;
  }
  return -1;
};

// ── 1) Bootstrap + Add Bob + Add Clara ────────────────────────────────────────
const aliceKp = await mkKp('alice@aregoland');
const bobKp = await mkKp('bob@aregoland');
const claraKp = await mkKp('clara@aregoland');

const groupId = enc.encode('aregoland-space:room-586be-test');
let aliceGroup = await createGroup(groupId, aliceKp.publicPackage, aliceKp.privatePackage, [], impl);

const addBob = await addCommit(aliceGroup, bobKp.publicPackage);
aliceGroup = addBob.newState;
let bobGroup = await joinViaWelcome(addBob.welcome, bobKp);

const addClara = await addCommit(aliceGroup, claraKp.publicPackage);
aliceGroup = addClara.newState;
let claraGroup = await joinViaWelcome(addClara.welcome, claraKp);
// Bob verarbeitet den Add(Clara)-Commit, damit er mit Alice in Sync bleibt.
{
  const wire = encodeMlsMessage(addClara.commit);
  const decoded = decodeMlsMessage(wire, 0)[0];
  bobGroup = (await processPrivateMessage(bobGroup, decoded.privateMessage, emptyPskIndex, impl)).newState;
}
expect('Setup: Alice & Bob & Clara in derselben Epoch',
  [String(bobGroup.groupContext.epoch), String(claraGroup.groupContext.epoch)],
  [String(aliceGroup.groupContext.epoch), String(aliceGroup.groupContext.epoch)]);

const epochBeforeRemove = Number(aliceGroup.groupContext.epoch);

// ── 2) Alice entfernt Bob per Remove-Commit ───────────────────────────────────
const bobLeaf = leafIndexForIdentity(aliceGroup, 'bob@aregoland');
expect('Bob-Leaf gefunden (Index > 0)', bobLeaf > 0, true);

const removeBob = await createCommit(
  { state: aliceGroup, cipherSuite: impl },
  { extraProposals: [{ proposalType: 'remove', remove: { removed: bobLeaf } }], ratchetTreeExtension: true },
);
aliceGroup = removeBob.newState;
expect('Remove-Commit: Epoch ist gestiegen',
  Number(aliceGroup.groupContext.epoch) > epochBeforeRemove, true);
expect('Remove-Commit: kein Welcome', removeBob.welcome === undefined, true);

// ── 3) Clara verarbeitet den Remove-Commit ────────────────────────────────────
{
  const wire = encodeMlsMessage(removeBob.commit);
  const decoded = decodeMlsMessage(wire, 0)[0];
  claraGroup = (await processPrivateMessage(claraGroup, decoded.privateMessage, emptyPskIndex, impl)).newState;
}
expect('Clara nach Remove-Commit in Alices neuer Epoch',
  String(claraGroup.groupContext.epoch), String(aliceGroup.groupContext.epoch));

// ── 4)+5)+6) Application-Message in neuer Epoch ───────────────────────────────
const geheim = 'Nach Bobs Entfernung — nur fuer verbliebene Mitglieder (586be)';
const app = await createApplicationMessage(aliceGroup, enc.encode(geheim), impl);
aliceGroup = app.newState;
const appWire = encodeMlsMessage({ privateMessage: app.privateMessage, wireformat: 'mls_private_message', version: 'mls10' });
const appDecoded = decodeMlsMessage(appWire, 0)[0];

// Clara (Mitglied) liest mit.
const claraReads = await processPrivateMessage(claraGroup, appDecoded.privateMessage, emptyPskIndex, impl);
expect('Clara entschluesselt die Nachricht der neuen Epoch', dec.decode(claraReads.message), geheim);

// Bob (entfernt, alter State) darf NICHT mehr lesen → Forward Secrecy.
let bobCouldRead = false;
try {
  const bobTry = await processPrivateMessage(bobGroup, appDecoded.privateMessage, emptyPskIndex, impl);
  // Kein Wurf? Dann nur als Durchbruch werten, wenn wirklich Klartext rauskam.
  if (bobTry && bobTry.message && dec.decode(bobTry.message) === geheim) bobCouldRead = true;
} catch {
  bobCouldRead = false; // erwartet — entfernter Member kann nicht entschluesseln
}
expect('Bob (entfernt) kann die Nachricht NICHT mehr lesen (Forward Secrecy)', bobCouldRead, false);

if (failed) {
  console.log('\n— MLS-Remove-Forward-Secrecy-Smoke-Test (586be) FEHLGESCHLAGEN —');
  process.exit(1);
} else {
  console.log('\n— MLS-Remove-Forward-Secrecy-Smoke-Test (586be) OK —');
}
