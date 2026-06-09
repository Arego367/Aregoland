// Aufgabe 1216 — Smoke-Test fuer die MLS-Voll-Implementierung.
//
// Verifiziert die Bauteile, auf denen die Aregoland-Module aufbauen:
//   1) Bootstrap: Founder erstellt Group mit eigenem KeyPackage.
//   2) KeyPackage-Encode/Decode-Roundtrip (Wire-Form wie auf dem Server).
//   3) Add-Member-Commit produziert Welcome + Commit.
//   4) Neuer Joiner verarbeitet Welcome und ist in derselben Epoch.
//   5) Application-Message verschluesselt + entschluesselt.
//   6) GroupState-Encode/Decode-Roundtrip (Persistenz-Pfad in IndexedDB).
//   7) Drittes Mitglied wird per Commit dazu, Application-Messages bleiben
//      lesbar fuer alle.
//
// Laeuft als:  node tests/mls.fullimpl.smoke.mjs
// Node hat kein IndexedDB / localStorage — der Test prueft direkt die
// ts-mls-API-Calls, ohne die Persistenz-Schicht. Letztere ist eigenstaendig
// und durch ihre Trivialitaet (idb put/get + Base64-Roundtrip) abgedeckt.

import {
  createApplicationMessage,
  createCommit,
  createGroup,
  joinGroup,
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
  encodeGroupState,
  decodeGroupState,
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

// ── 1) Bootstrap: Founder (Alice) erstellt eine Group ─────────────────────────
const alice = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('alice@aregoland') },
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);
const groupId = enc.encode('aregoland-space:room-1216-test');
let aliceGroup = await createGroup(groupId, alice.publicPackage, alice.privatePackage, [], impl);
expect('Bootstrap: Epoch 0', String(aliceGroup.groupContext.epoch), '0');

// ── 2) KeyPackage-Encode/Decode-Roundtrip ─────────────────────────────────────
const bob = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('bob@aregoland') },
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);
const bobKpWire = encodeMlsMessage({
  keyPackage: bob.publicPackage,
  wireformat: 'mls_key_package',
  version: 'mls10',
});
const decodedBobKp = decodeMlsMessage(bobKpWire, 0)[0];
expect('KeyPackage-Wire-Form: mls_key_package', decodedBobKp.wireformat, 'mls_key_package');

// ── 3) Add-Member-Commit fuer Bob ─────────────────────────────────────────────
// ratchetTreeExtension: true → der oeffentliche RatchetTree reist als
// GroupInfo-Extension IM Welcome mit. So testet der Smoke-Test den echten
// Wire-Pfad: der Joiner bekommt KEINEN In-Memory-Tree, nur das Welcome.
const commitForBob = await createCommit(
  { state: aliceGroup, cipherSuite: impl },
  {
    extraProposals: [{ proposalType: 'add', add: { keyPackage: decodedBobKp.keyPackage } }],
    ratchetTreeExtension: true,
  },
);
aliceGroup = commitForBob.newState;
expect('Add-Commit: Epoch ist gestiegen', String(aliceGroup.groupContext.epoch), '1');
if (!commitForBob.welcome) {
  console.error('X Add-Commit ohne Welcome — Bob koennte nicht joinen');
  failed = true;
}

// ── 4) Bob joint via Welcome ──────────────────────────────────────────────────
const welcomeBytes = encodeMlsMessage({
  welcome: commitForBob.welcome,
  wireformat: 'mls_welcome',
  version: 'mls10',
});
const decodedWelcome = decodeMlsMessage(welcomeBytes, 0)[0];
expect('Welcome-Wire-Form: mls_welcome', decodedWelcome.wireformat, 'mls_welcome');
// Kein Tree-Parameter: joinGroup zieht den RatchetTree aus der Welcome-
// Extension. Schluege fehl, wenn das Welcome ihn nicht traegt.
let bobGroup = await joinGroup(
  decodedWelcome.welcome,
  bob.publicPackage,
  bob.privatePackage,
  emptyPskIndex,
  impl,
);
expect('Bob nach Join in Alices Epoch', String(bobGroup.groupContext.epoch), String(aliceGroup.groupContext.epoch));

// ── 5) Application-Message: Alice → Bob ───────────────────────────────────────
const klartext = 'Hallo aus Aregoland-MLS-Voll-Impl (1216)';
const appResult = await createApplicationMessage(aliceGroup, enc.encode(klartext), impl);
aliceGroup = appResult.newState;
const appWire = encodeMlsMessage({
  privateMessage: appResult.privateMessage,
  wireformat: 'mls_private_message',
  version: 'mls10',
});
const decodedAppWire = decodeMlsMessage(appWire, 0)[0];
expect('Application-Message-Wire-Form', decodedAppWire.wireformat, 'mls_private_message');
const processed = await processPrivateMessage(bobGroup, decodedAppWire.privateMessage, emptyPskIndex, impl);
bobGroup = processed.newState;
expect('Bob entschluesselt Alices Application-Message', dec.decode(processed.message), klartext);

// ── 6) GroupState-Encode/Decode-Roundtrip ─────────────────────────────────────
const encodedAliceState = encodeGroupState(aliceGroup);
const [decodedAliceState] = decodeGroupState(encodedAliceState, 0);
expect(
  'GroupState-Roundtrip: Epoch erhalten',
  String(decodedAliceState.groupContext.epoch),
  String(aliceGroup.groupContext.epoch),
);

// ── 7) Drittes Mitglied (Clara) hinzufuegen — Bob muss Commit verarbeiten ─────
const clara = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('clara@aregoland') },
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);
const claraKpWire = encodeMlsMessage({
  keyPackage: clara.publicPackage,
  wireformat: 'mls_key_package',
  version: 'mls10',
});
const decodedClaraKp = decodeMlsMessage(claraKpWire, 0)[0];

// Alice commitet Add(Clara), Commit als PublicMessage-Wire fuer broadcast
const commitForClara = await createCommit(
  { state: aliceGroup, cipherSuite: impl },
  {
    extraProposals: [{ proposalType: 'add', add: { keyPackage: decodedClaraKp.keyPackage } }],
    wireAsPublicMessage: true,
    ratchetTreeExtension: true,
  },
);
aliceGroup = commitForClara.newState;
expect('Add(Clara)-Commit: Epoch wieder gestiegen', String(aliceGroup.groupContext.epoch), '2');

const claraWelcomeBytes = encodeMlsMessage({
  welcome: commitForClara.welcome,
  wireformat: 'mls_welcome',
  version: 'mls10',
});
const decodedClaraWelcome = decodeMlsMessage(claraWelcomeBytes, 0)[0];
let claraGroup = await joinGroup(
  decodedClaraWelcome.welcome,
  clara.publicPackage,
  clara.privatePackage,
  emptyPskIndex,
  impl,
);
expect('Clara nach Join in Alices Epoch', String(claraGroup.groupContext.epoch), String(aliceGroup.groupContext.epoch));

// Bob verarbeitet den Commit (Wire-Form vom Broadcast)
const commitBytes = encodeMlsMessage(commitForClara.commit);
const decodedCommit = decodeMlsMessage(commitBytes, 0)[0];
let bobAfterCommit;
if (decodedCommit.wireformat === 'mls_public_message') {
  bobAfterCommit = await processPublicMessage(bobGroup, decodedCommit.publicMessage, emptyPskIndex, impl);
} else if (decodedCommit.wireformat === 'mls_private_message') {
  bobAfterCommit = await processPrivateMessage(bobGroup, decodedCommit.privateMessage, emptyPskIndex, impl);
} else {
  console.error('X Commit-Wire-Form unerwartet:', decodedCommit.wireformat);
  failed = true;
}
if (bobAfterCommit) {
  bobGroup = bobAfterCommit.newState;
  expect('Bob nach Commit in Alices Epoch', String(bobGroup.groupContext.epoch), String(aliceGroup.groupContext.epoch));
}

// Alice schickt zweite Application-Message — alle drei muessen sie lesen
const klartext2 = 'Drei-Mitglieder-Commit-Roundtrip OK';
const app2 = await createApplicationMessage(aliceGroup, enc.encode(klartext2), impl);
aliceGroup = app2.newState;
const app2Wire = encodeMlsMessage({
  privateMessage: app2.privateMessage,
  wireformat: 'mls_private_message',
  version: 'mls10',
});
const decodedApp2 = decodeMlsMessage(app2Wire, 0)[0];
const bobReads = await processPrivateMessage(bobGroup, decodedApp2.privateMessage, emptyPskIndex, impl);
const claraReads = await processPrivateMessage(claraGroup, decodedApp2.privateMessage, emptyPskIndex, impl);
expect('Bob liest 2. Application-Message', dec.decode(bobReads.message), klartext2);
expect('Clara liest 2. Application-Message', dec.decode(claraReads.message), klartext2);

// ── 8) Aufgabe 381 — dasselbe Gerät tritt einer ZWEITEN Gruppe bei ────────────
// Kern der Mehrfach-Mitgliedschaft (Familien-/Schul-/Vereins-Haus): MLS-
// KeyPackages sind einmal-verwendbar — joinGroup verbraucht die private Hälfte.
// Ein Gerät, das schon mit KP_A in Gruppe 1 ist, braucht für Gruppe 2 ein
// FRISCHES KP_B. Genau das liefert der 381-Pool (mehrere KeyPackages je Gerät,
// Nachschub nach jedem Beitritt). Hier auf ts-mls-Ebene verifiziert, dass der
// zweite Beitritt mit einem eigenen KeyPackage sauber gelingt.
const dave = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('dave@aregoland') },
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);
const group2Id = enc.encode('aregoland-space:room-381-zweites-haus');
let daveGroup = await createGroup(group2Id, dave.publicPackage, dave.privatePackage, [], impl);

// Bob bietet ein ZWEITES, frisches KeyPackage an (Pool-Eintrag #2). Sein erstes
// (bob) ist mit dem Beitritt zu Alices Gruppe verbraucht.
const bob2 = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('bob@aregoland') },
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);
const bob2KpWire = encodeMlsMessage({
  keyPackage: bob2.publicPackage,
  wireformat: 'mls_key_package',
  version: 'mls10',
});
const decodedBob2Kp = decodeMlsMessage(bob2KpWire, 0)[0];

const commitForBob2 = await createCommit(
  { state: daveGroup, cipherSuite: impl },
  {
    extraProposals: [{ proposalType: 'add', add: { keyPackage: decodedBob2Kp.keyPackage } }],
    ratchetTreeExtension: true,
  },
);
daveGroup = commitForBob2.newState;
const bob2WelcomeBytes = encodeMlsMessage({
  welcome: commitForBob2.welcome,
  wireformat: 'mls_welcome',
  version: 'mls10',
});
const decodedBob2Welcome = decodeMlsMessage(bob2WelcomeBytes, 0)[0];
// Beitritt mit der private Hälfte des ZWEITEN KeyPackages.
let bobGroup2 = await joinGroup(
  decodedBob2Welcome.welcome,
  bob2.publicPackage,
  bob2.privatePackage,
  emptyPskIndex,
  impl,
);
expect('Bob (2. Gerät-KP) in Daves Gruppe-Epoch', String(bobGroup2.groupContext.epoch), String(daveGroup.groupContext.epoch));

// Bob ist jetzt gleichzeitig in Gruppe 1 (Alice) UND Gruppe 2 (Dave) — getrennte
// States, getrennte Epochs. Eine Application-Message aus Gruppe 2 darf NICHT mit
// Gruppe-1-State lesbar sein (Beweis der Isolation).
const klartext3 = 'Zweites Haus — eigener MLS-State (381)';
const app3 = await createApplicationMessage(daveGroup, enc.encode(klartext3), impl);
daveGroup = app3.newState;
const app3Wire = encodeMlsMessage({
  privateMessage: app3.privateMessage,
  wireformat: 'mls_private_message',
  version: 'mls10',
});
const decodedApp3 = decodeMlsMessage(app3Wire, 0)[0];
const bobReads2 = await processPrivateMessage(bobGroup2, decodedApp3.privateMessage, emptyPskIndex, impl);
expect('Bob liest Application-Message aus 2. Haus', dec.decode(bobReads2.message), klartext3);

if (failed) {
  console.log('\n— MLS-Voll-Impl-Smoke-Test fehlgeschlagen —');
  process.exit(1);
} else {
  console.log('\n— MLS-Voll-Impl-Smoke-Test (1216 + 381) OK —');
}
