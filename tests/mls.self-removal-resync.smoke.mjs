// Aufgabe 596d — Smoke-Test fuer den MLS-Self-Removal im RESYNC-Pfad.
//
// Verifiziert die Erkennungs-Logik hinter resyncFromGroupInfo (group-manager.ts):
// Wird DIESES Geraet WAEHREND einer Epoch-Luecke per Remove-Commit entfernt
// (offline ueber den eigenen Remove hinaus, sodass msg.epoch > localEpoch+1), laeuft
// es nicht in den 596c-Live-Pfad, sondern in den 596b-Resync. Dort wuerde
// joinGroupExternal(resync) das fehlende eigene Leaf NICHT bemerken und per
// External-Init ein FRISCHES Leaf einfuegen → das entfernte Geraet traete unbemerkt
// wieder bei und brueche die Forward Secrecy aus 586be.
//
// 596d schliesst das Gate VOR joinGroupExternal: aus dem angebotenen GroupInfo wird
// der oeffentliche RatchetTree gezogen (ratchetTreeFromExtension — genau wie ts-mls
// intern) und geprueft, ob das eigene Leaf am stabilen signaturePublicKey noch
// vorhanden ist (compareKeyPackageToLeafNode — dieselbe Gleichheit, die
// joinGroupExternal fuer formerLeafIndex nutzt). Fehlt es → Self-Removal, KEIN Rejoin.
//
//   1) Founder (Alice) startet die Gruppe, addet Bob und Clara (3 Leaves).
//   2) Bob geht offline. Alice entfernt Bob per Remove-Commit (neue Epoch ohne Bob).
//   3) Alice erstellt das Resync-GroupInfo ihres aktuellen Stands (Tree ohne Bob).
//   4) Bob (verpasste seinen eigenen Remove) bekommt das GroupInfo: das 596d-Gate
//      findet sein Leaf NICHT mehr im Tree → Self-Removal erkannt, KEIN Rejoin.
//   5) Gegenprobe: Clara ist weiterhin Mitglied; ihr Leaf STECKT im Tree → das Gate
//      meldet KEIN Self-Removal, ein regulaerer Resync liefe normal durch.
//   6) Kontroll-Scan: kein Leaf im angebotenen Tree traegt mehr Bobs Identity —
//      bestaetigt unabhaengig vom signaturePublicKey-Vergleich, dass es eine echte
//      Entfernung ist (kein falsch-negatives Gate).
//
// Laeuft als:  node tests/mls.self-removal-resync.smoke.mjs
// Node hat kein IndexedDB / localStorage — der Test prueft direkt die ts-mls-API
// + die Gate-Logik (die Persistenz-Schicht und der Hook-Teardown sind trivial und
// separat abgedeckt, der Hook-Teardown ist identisch zum Live-Pfad 596c).

import {
  createCommit,
  createGroup,
  joinGroup,
  getCiphersuiteImpl,
  getCiphersuiteFromName,
  defaultCapabilities,
  defaultLifetime,
  emptyPskIndex,
  generateKeyPackage,
  encodeMlsMessage,
  decodeMlsMessage,
  createGroupInfoWithExternalPubAndRatchetTree,
  processPrivateMessage,
  defaultKeyPackageEqualityConfig,
} from 'ts-mls';
import { ratchetTreeFromExtension } from 'ts-mls/groupInfo.js';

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

// Erzeugt das Resync-GroupInfo (öffentlicher Tree + external_pub) aus einem State —
// exakt wie group-manager.createResyncGroupInfo, hier ohne die Persistenz-Schicht.
const resyncGroupInfoMessage = async (state) => {
  const gi = await createGroupInfoWithExternalPubAndRatchetTree(state, [], impl);
  const wire = encodeMlsMessage({ groupInfo: gi, wireformat: 'mls_group_info', version: 'mls10' });
  return decodeMlsMessage(wire, 0)[0].groupInfo;
};

// Spiegelt das 596d-Gate aus group-manager.resyncFromGroupInfo: steckt das eigene
// Leaf (stabiler signaturePublicKey des eigenen KeyPackage) noch im angebotenen
// Tree? Fehlt es → Self-Removal.
const ownLeafStillPresent = (groupInfo, ownKeyPackage) => {
  const tree = ratchetTreeFromExtension(groupInfo);
  if (!tree) return true; // kein Tree eingebettet → Gate greift nicht (Fallback)
  return tree.some(
    (node) =>
      !!node &&
      node.nodeType === 'leaf' &&
      defaultKeyPackageEqualityConfig.compareKeyPackageToLeafNode(ownKeyPackage, node.leaf),
  );
};

// ── 1) Bootstrap + Add Bob + Add Clara ────────────────────────────────────────
const aliceKp = await mkKp('alice@aregoland');
const bobKp = await mkKp('bob@aregoland');
const claraKp = await mkKp('clara@aregoland');

const groupId = enc.encode('aregoland-space:room-596d-test');
let aliceGroup = await createGroup(groupId, aliceKp.publicPackage, aliceKp.privatePackage, [], impl);

const addBob = await addCommit(aliceGroup, bobKp.publicPackage);
aliceGroup = addBob.newState;
await joinViaWelcome(addBob.welcome, bobKp); // Bob ist Mitglied (ab hier offline)

const addClara = await addCommit(aliceGroup, claraKp.publicPackage);
aliceGroup = addClara.newState;
let claraGroup = await joinViaWelcome(addClara.welcome, claraKp);

const bobLeaf = leafIndexForIdentity(aliceGroup, 'bob@aregoland');
expect('Bob-Leaf vor Remove vorhanden (Index > 0)', bobLeaf > 0, true);

// ── 2) Alice entfernt Bob (Bob ist offline und verpasst seinen eigenen Remove) ─
const removeBob = await createCommit(
  { state: aliceGroup, cipherSuite: impl },
  { extraProposals: [{ proposalType: 'remove', remove: { removed: bobLeaf } }], ratchetTreeExtension: true },
);
aliceGroup = removeBob.newState;
// Clara wendet den Remove an, bleibt mit Alice in Sync.
{
  const wire = encodeMlsMessage(removeBob.commit);
  const decoded = decodeMlsMessage(wire, 0)[0];
  claraGroup = (await processPrivateMessage(claraGroup, decoded.privateMessage, emptyPskIndex, impl)).newState;
}

// ── 3) Resync-GroupInfo aus Alices aktuellem Stand (Tree OHNE Bob) ─────────────
const giAfterRemove = await resyncGroupInfoMessage(aliceGroup);

// ── 4) Bob (verpasste seinen Remove) prueft das GroupInfo → Self-Removal ───────
const bobPresent = ownLeafStillPresent(giAfterRemove, bobKp.publicPackage);
expect('596d-Gate: Bobs Leaf fehlt im angebotenen Tree → Self-Removal', bobPresent, false);

// ── 5) Gegenprobe: Clara ist weiterhin Mitglied → ihr Leaf steckt im Tree ──────
const claraPresent = ownLeafStillPresent(giAfterRemove, claraKp.publicPackage);
expect('596d-Gate: Claras Leaf vorhanden → KEIN Self-Removal (regulaerer Resync)', claraPresent, true);

// ── 6) Kontroll-Scan: keine Identity-Spur von Bob mehr im angebotenen Tree ─────
const offeredTree = ratchetTreeFromExtension(giAfterRemove);
let bobIdentityInTree = false;
for (const node of offeredTree ?? []) {
  if (!node || node.nodeType !== 'leaf') continue;
  const cred = node.leaf?.credential;
  if (cred?.credentialType === 'basic' && cred.identity && dec.decode(cred.identity) === 'bob@aregoland') {
    bobIdentityInTree = true;
  }
}
expect('Kontroll-Scan: Bobs Identity steckt nicht mehr im Tree (echte Entfernung)', bobIdentityInTree, false);

if (failed) {
  console.log('\n— MLS-Self-Removal-Resync-Smoke-Test (596d) FEHLGESCHLAGEN —');
  process.exit(1);
} else {
  console.log('\n— MLS-Self-Removal-Resync-Smoke-Test (596d) OK —');
}
