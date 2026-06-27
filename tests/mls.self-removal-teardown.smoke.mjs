// Aufgabe 596c — Smoke-Test fuer den MLS-Self-Removal-Teardown.
//
// Verifiziert die Erkennungs-Logik hinter applyIncomingCommit (group-manager.ts):
// Wird DIESES Geraet per Remove-Commit aus der Gruppe geworfen, kann es die neue
// Epoch nicht ableiten — ts-mls wuerfe erst im Tree-Update ("No overlap between
// provided private keys and update path"). Statt blind in diesen Throw zu laufen
// (und ihn als Epoch-Luecke zu deuten → 596b-Resync-Schleife) prueft
// applyIncomingCommit die ENTschluesselten Proposals ueber den
// processPrivateMessage-Callback und bricht bei einem Remove des eigenen Leafs
// sauber ab ("reject", kein Throw) → meldet selfRemoved.
//
//   1) Founder (Alice) startet die Gruppe, addet Bob und Clara (3 Leaves).
//   2) Alice entfernt Bob per Remove-Proposal-Commit.
//   3) Bob verarbeitet den Remove-Commit OHNE Callback → ts-mls wendet ihn an
//      und liefert einen `groupActiveState: 'removedFromGroup'`-State zurueck
//      (das alte Verhalten persistierte genau diesen TOTEN State und hielt den
//      Subscriber endlos offen — der 596c-Bug).
//   4) Bob verarbeitet denselben Commit MIT dem Self-Removal-Callback → der
//      Callback erkennt das Remove seines eigenen Leafs (privatePath.leafIndex),
//      gibt "reject" zurueck, processPrivateMessage kehrt OHNE Throw zurueck,
//      selfRemoved === true.
//   5) Clara (verbleibendes Mitglied) verarbeitet denselben Commit MIT
//      demselben Callback → das Remove trifft NICHT ihr Leaf, der Callback gibt
//      "accept", der Commit wird normal angewandt (Epoch steigt), selfRemoved
//      bleibt false. → Sauber abgegrenzt: nur das wirklich entfernte Geraet
//      raeumt ab, Removes ANDERER lassen das Mitglied unangetastet.
//
// Laeuft als:  node tests/mls.self-removal-teardown.smoke.mjs
// Node hat kein IndexedDB / localStorage — der Test prueft direkt die
// ts-mls-API-Calls + die Callback-Logik (die Persistenz-Schicht und der
// Hook-Teardown sind trivial und separat abgedeckt).

import {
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

// Spiegelt die deviceId→leafIndex-Logik aus group-manager.commitRemoveMembers.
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

// Exakt die Callback-Logik aus group-manager.applyIncomingCommit (596c):
// `selfRemoved` wird gesetzt, sobald ein Remove-Proposal genau das eigene Leaf
// (state.privatePath.leafIndex) trifft → "reject" bricht VOR dem werfenden
// Tree-Update ab.
const makeSelfRemovalCallback = (state, flag) => {
  const myLeafIndex = Number(state.privatePath.leafIndex);
  return (incoming) => {
    if (incoming.kind === 'commit' && Number.isFinite(myLeafIndex)) {
      for (const { proposal } of incoming.proposals) {
        if (proposal.proposalType === 'remove' && Number(proposal.remove.removed) === myLeafIndex) {
          flag.selfRemoved = true;
          return 'reject';
        }
      }
    }
    return 'accept';
  };
};

// ── 1) Bootstrap + Add Bob + Add Clara ────────────────────────────────────────
const aliceKp = await mkKp('alice@aregoland');
const bobKp = await mkKp('bob@aregoland');
const claraKp = await mkKp('clara@aregoland');

const groupId = enc.encode('aregoland-space:room-596c-test');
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

// ── 2) Alice entfernt Bob per Remove-Commit ───────────────────────────────────
const bobLeaf = leafIndexForIdentity(aliceGroup, 'bob@aregoland');
expect('Bob-Leaf gefunden (Index > 0)', bobLeaf > 0, true);

const removeBob = await createCommit(
  { state: aliceGroup, cipherSuite: impl },
  { extraProposals: [{ proposalType: 'remove', remove: { removed: bobLeaf } }], ratchetTreeExtension: true },
);
aliceGroup = removeBob.newState;

const removeWire = encodeMlsMessage(removeBob.commit);
const removeDecoded = decodeMlsMessage(removeWire, 0)[0];

// ── 3) Bob OHNE Callback → toter removedFromGroup-State (altes Verhalten) ──────
const bobNoCallback = await processPrivateMessage(bobGroup, removeDecoded.privateMessage, emptyPskIndex, impl);
expect('Bob OHNE Callback: ts-mls liefert removedFromGroup-State',
  bobNoCallback.newState.groupActiveState?.kind, 'removedFromGroup');

// ── 4) Bob MIT Callback → sauberer Abbruch, selfRemoved erkannt ───────────────
const bobFlag = { selfRemoved: false };
let bobThrewWithCallback = false;
try {
  await processPrivateMessage(
    bobGroup,
    removeDecoded.privateMessage,
    emptyPskIndex,
    impl,
    makeSelfRemovalCallback(bobGroup, bobFlag),
  );
} catch {
  bobThrewWithCallback = true; // soll NICHT passieren — "reject" bricht vor dem Throw ab
}
expect('Bob MIT Callback: kein Throw (sauberer reject-Abbruch)', bobThrewWithCallback, false);
expect('Bob MIT Callback: Self-Removal erkannt', bobFlag.selfRemoved, true);

// ── 5) Clara MIT Callback → kein Self-Removal, Commit wird normal angewandt ────
const claraFlag = { selfRemoved: false };
const claraEpochBefore = Number(claraGroup.groupContext.epoch);
const claraResult = await processPrivateMessage(
  claraGroup,
  removeDecoded.privateMessage,
  emptyPskIndex,
  impl,
  makeSelfRemovalCallback(claraGroup, claraFlag),
);
claraGroup = claraResult.newState;
expect('Clara MIT Callback: NICHT als self-removed markiert', claraFlag.selfRemoved, false);
expect('Clara MIT Callback: Remove-Commit normal angewandt (Epoch steigt)',
  Number(claraGroup.groupContext.epoch) > claraEpochBefore, true);
expect('Clara nach Remove in Alices neuer Epoch',
  String(claraGroup.groupContext.epoch), String(aliceGroup.groupContext.epoch));

if (failed) {
  console.log('\n— MLS-Self-Removal-Teardown-Smoke-Test (596c) FEHLGESCHLAGEN —');
  process.exit(1);
} else {
  console.log('\n— MLS-Self-Removal-Teardown-Smoke-Test (596c) OK —');
}
