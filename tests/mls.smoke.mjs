// Aufgabe 1215 — Smoke-Test fuer die ts-mls-Foundation. Beweist, dass die
// Library im Aregoland-Repo lauffaehig integriert ist: Default-Ciphersuite
// (Suite-ID 1, MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519) laesst sich
// ohne extra Krypto-Deps initialisieren, ein 2-Personen-Roundtrip
// (Group-Erzeugung, Welcome, Application-Message) gelingt, Klartext kommt
// auf der Empfaengerseite unveraendert an. Laeuft als:
//
//   node tests/mls.smoke.mjs
//
// Foundation-Test, kein Bestandteil des produktiven Code-Pfads. Voll-Impl
// (KeyPackage-Server, Welcome-Verteilung ueber libsignal, Commit-Broadcast,
// Group-State-Persistenz) ist Folgeaufgabe.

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

const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    process.exitCode = 1;
  } else {
    console.log(`OK ${label}`);
  }
};

const impl = await getCiphersuiteImpl(
  getCiphersuiteFromName('MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519'),
);

const aliceCredential = {
  credentialType: 'basic',
  identity: new TextEncoder().encode('alice'),
};
const alice = await generateKeyPackage(
  aliceCredential,
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);

const groupId = new TextEncoder().encode('aregoland-space-smoke');
let aliceGroup = await createGroup(
  groupId,
  alice.publicPackage,
  alice.privatePackage,
  [],
  impl,
);

const bobCredential = {
  credentialType: 'basic',
  identity: new TextEncoder().encode('bob'),
};
const bob = await generateKeyPackage(
  bobCredential,
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);

const keyPackageMessage = encodeMlsMessage({
  keyPackage: bob.publicPackage,
  wireformat: 'mls_key_package',
  version: 'mls10',
});
const decodedKeyPackage = decodeMlsMessage(keyPackageMessage, 0)[0];
if (decodedKeyPackage.wireformat !== 'mls_key_package') {
  throw new Error('Wire-Format fuer KeyPackage falsch dekodiert');
}

const addBob = {
  proposalType: 'add',
  add: { keyPackage: decodedKeyPackage.keyPackage },
};
const commitResult = await createCommit(
  { state: aliceGroup, cipherSuite: impl },
  { extraProposals: [addBob] },
);
aliceGroup = commitResult.newState;

const encodedWelcome = encodeMlsMessage({
  welcome: commitResult.welcome,
  wireformat: 'mls_welcome',
  version: 'mls10',
});
const decodedWelcome = decodeMlsMessage(encodedWelcome, 0)[0];
if (decodedWelcome.wireformat !== 'mls_welcome') {
  throw new Error('Wire-Format fuer Welcome falsch dekodiert');
}

let bobGroup = await joinGroup(
  decodedWelcome.welcome,
  bob.publicPackage,
  bob.privatePackage,
  emptyPskIndex,
  impl,
  aliceGroup.ratchetTree,
);

expect(
  'Bob ist in Alices Epoch',
  String(bobGroup.groupContext.epoch),
  String(aliceGroup.groupContext.epoch),
);

const klartext = 'Hallo aus dem Aregoland-Smoke-Test';
const appResult = await createApplicationMessage(
  aliceGroup,
  new TextEncoder().encode(klartext),
  impl,
);
aliceGroup = appResult.newState;

const encodedAppMessage = encodeMlsMessage({
  privateMessage: appResult.privateMessage,
  wireformat: 'mls_private_message',
  version: 'mls10',
});
const decodedAppMessage = decodeMlsMessage(encodedAppMessage, 0)[0];
if (decodedAppMessage.wireformat !== 'mls_private_message') {
  throw new Error('Wire-Format fuer Application Message falsch dekodiert');
}

const processed = await processPrivateMessage(
  bobGroup,
  decodedAppMessage.privateMessage,
  emptyPskIndex,
  impl,
);
bobGroup = processed.newState;

if (processed.kind === 'newState') {
  throw new Error('Empfangen wurde ein Commit, kein Application-Plaintext');
}

const dekodierterText = new TextDecoder().decode(processed.message);
expect('Bob entschluesselt Alices Klartext', dekodierterText, klartext);

console.log(process.exitCode ? '\n— MLS-Smoke-Test fehlgeschlagen —' : '\n— MLS-Smoke-Test OK —');
