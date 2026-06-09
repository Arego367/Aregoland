// 381g-Regression: clientConfig muss nach dem Persist-Reload re-attacht werden.
//
// Bug (381c/e/g): Im Browser bootstrappt der Gründer seine Gruppe, persistiert
// den State (encodeGroupState → IndexedDB) und lädt ihn für den Member-Add wieder
// (decodeGroupState → commitAddMembers → createCommit). `decodeGroupState`
// serialisiert die ts-mls-`clientConfig` aber NICHT (sie hält Laufzeit-Funktionen:
// authService, keyPackageEqualityConfig, lifetimeConfig …). Folge: der reloadete
// State hat `clientConfig === undefined`, createCommit wirft
// `Cannot read properties of undefined (reading 'keyPackageEqualityConfig')`,
// der Add-Commit scheitert still (catch in SpacesScreen) → kein Welcome, Member
// tritt nie bei. Der Lib-Smoke (mls.fullimpl) übersieht das, weil er auf dem
// frischen In-Memory-State addet, ohne Persist-Reload.
//
// Fix (group-manager.ts loadState): defaultClientConfig nach decodeGroupState
// re-attachen. Dieser Test sichert beide Richtungen ab.
//
// Lauf:  node tests/mls.clientconfig-reload.smoke.mjs
import {
  createCommit, createGroup, joinGroup,
  getCiphersuiteImpl, getCiphersuiteFromName,
  defaultCapabilities, defaultLifetime, emptyPskIndex,
  generateKeyPackage, encodeMlsMessage, decodeMlsMessage,
  encodeGroupState, decodeGroupState,
  defaultKeyPackageEqualityConfig, defaultKeyRetentionConfig,
  defaultLifetimeConfig, defaultPaddingConfig, defaultAuthenticationService,
} from 'ts-mls';

// Spiegelt group-manager.ts loadState/defaultClientConfig.
const reattachClientConfig = (state) => ({
  ...state,
  clientConfig: {
    keyRetentionConfig: defaultKeyRetentionConfig,
    lifetimeConfig: defaultLifetimeConfig,
    keyPackageEqualityConfig: defaultKeyPackageEqualityConfig,
    paddingConfig: defaultPaddingConfig,
    authService: defaultAuthenticationService,
  },
});

let failed = false;
const ok = (label) => console.log(`OK ${label}`);
const bad = (label, detail) => { console.error(`X ${label}${detail ? ': ' + detail : ''}`); failed = true; };

const impl = await getCiphersuiteImpl(getCiphersuiteFromName('MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519'));
const enc = new TextEncoder();

const alice = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('alice@aregoland') },
  defaultCapabilities(), defaultLifetime, [], impl,
);
const aliceGroup = await createGroup(enc.encode('aregoland-space:room-381g'), alice.publicPackage, alice.privatePackage, [], impl);

// Persist-Reload (wie persistState/loadState über IndexedDB).
const bytes = encodeGroupState(aliceGroup);
const [reloadedRaw] = decodeGroupState(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes), 0);

if (reloadedRaw.clientConfig === undefined) ok('decodeGroupState liefert State OHNE clientConfig (Bug-Voraussetzung)');
else bad('decodeGroupState liefert unerwartet eine clientConfig — Test/Annahme veraltet');

const bob = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('bob@aregoland') },
  defaultCapabilities(), defaultLifetime, [], impl,
);
const bobKp = decodeMlsMessage(encodeMlsMessage({ keyPackage: bob.publicPackage, wireformat: 'mls_key_package', version: 'mls10' }), 0)[0];
const addProposals = { extraProposals: [{ proposalType: 'add', add: { keyPackage: bobKp.keyPackage } }], ratchetTreeExtension: true };

// 1) Ohne Re-Attach MUSS createCommit werfen (sonst greift der Bug wieder).
try {
  await createCommit({ state: reloadedRaw, cipherSuite: impl }, addProposals);
  bad('createCommit auf reloadetem State OHNE clientConfig sollte werfen, tat es aber nicht');
} catch (err) {
  if (/keyPackageEqualityConfig|clientConfig/.test(err?.message ?? '')) ok('Ohne Re-Attach wirft createCommit wie erwartet');
  else bad('createCommit warf, aber mit unerwartetem Fehler', err?.message);
}

// 2) Mit Re-Attach MUSS der Add gelingen + ein Welcome liefern + Bob joinen.
const reloaded = reattachClientConfig(reloadedRaw);
const commit = await createCommit({ state: reloaded, cipherSuite: impl }, addProposals);
if (commit.welcome) ok('Mit Re-Attach: Add-Commit liefert Welcome'); else bad('Mit Re-Attach: kein Welcome');
const welcome = decodeMlsMessage(encodeMlsMessage({ welcome: commit.welcome, wireformat: 'mls_welcome', version: 'mls10' }), 0)[0];
const bobGroup = await joinGroup(welcome.welcome, bob.publicPackage, bob.privatePackage, emptyPskIndex, impl);
if (String(bobGroup.groupContext.epoch) === String(commit.newState.groupContext.epoch)) ok('Bob joint in dieselbe Epoch');
else bad('Bob-Epoch weicht ab');

if (failed) { console.log('\n— clientConfig-Reload-Regression FEHLGESCHLAGEN —'); process.exit(1); }
console.log('\n— clientConfig-Reload-Regression (381g) OK —');
