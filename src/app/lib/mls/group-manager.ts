// 1216: MLS-Group-Manager — orchestriert Bootstrap / Join / Add / Remove /
// Application-Messages auf Basis der ts-mls-Library und der Aregoland-
// Wire-/Storage-Schichten (group-store, key-package, welcome,
// commit-broadcast).
//
// Konventionen
// ────────────
// * Eine MLS-Group pro Raum (Aufgabe 1215 Freigabe: „Raum-Granularität").
// * Eine Group-Leaf pro Mitglieder-Gerät — also pro `(deviceId, registrationId)`.
//   `registrationId` ist die libsignal-`registrationId` (Number, eindeutig pro
//   Gerät, dasselbe ID-Schema wie in der 1:1-Session-Adressierung).
// * Group-ID = UTF-8-Bytes von `aregoland-space:<spaceId>`.
// * Default-Ciphersuite (Foundation 1215): X25519+AES-128-GCM+SHA-256+Ed25519.

import type { ClientState, IncomingMessageCallback } from 'ts-mls';
import {
  loadMlsGroupRecord,
  saveMlsGroupRecord,
  bytesToBase64,
  base64ToBytes,
} from './group-store';
import { takePrivatePackage, peekPrivatePackage, replenishHandshakeKeyPackages } from './key-package';
import { loadMls } from './index';
import { DEFAULT_MLS_CIPHERSUITE_NAME } from './ciphersuite';
import { mlsCiphersuiteImpl } from './ciphersuite-impl';
import { cacheEpochSecret } from './cloud-exporter-cache';

async function ciphersuite() {
  const mls = await loadMls();
  return {
    mls,
    impl: await mlsCiphersuiteImpl(mls, DEFAULT_MLS_CIPHERSUITE_NAME),
  };
}

function groupIdBytes(spaceId: string): Uint8Array {
  return new TextEncoder().encode(`aregoland-space:${spaceId}`);
}

/** 596: Signalisiert, dass ein NEUER lokaler MLS-Group-State entstanden ist
 *  (Bootstrap oder Join). Der Commit-Empfänger-Hook (use-mls-commit-receiver)
 *  hört darauf und schaltet sofort den `space-mls:`-Subscriber für den frischen
 *  Raum auf — sonst klaffte zwischen Join und dem nächsten Reeval-Tick ein
 *  Fenster, in dem ein Folge-Commit verpasst würde. Best-effort: ohne window
 *  (Worker/SSR) fällt der Hook auf seinen periodischen Tick zurück. */
export const MLS_GROUPS_CHANGED_EVENT = 'aregoland-mls-groups-changed';
function notifyGroupsChanged(): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(MLS_GROUPS_CHANGED_EVENT));
    }
  } catch {
    /* kein window — Hook nutzt den 30s-Tick */
  }
}

async function persistState(args: {
  spaceId: string;
  registrationId: number;
  state: ClientState;
  encodedKeyPackage: string;
}): Promise<void> {
  const { mls } = await ciphersuite();
  const encoded = mls.encodeGroupState(args.state);
  // ts-mls encodeGroupState liefert Uint8Array; je nach Version eine
  // Buffer-Variante. Defensive Cast über Uint8Array.from für Sicherheit.
  const bytes = encoded instanceof Uint8Array ? encoded : Uint8Array.from(encoded as ArrayLike<number>);
  await saveMlsGroupRecord({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    encodedState: bytesToBase64(bytes),
    encodedKeyPackage: args.encodedKeyPackage,
    epoch: Number(args.state.groupContext.epoch),
    memberCount: countGroupLeaves(args.state),
  });
  // 1224a: aktuelles Exporter-Secret in den Haus-Wolke-Schlüssel-Cache. So
  // bleibt jedes Epoch-Geheimnis im IDB, das dieses Gerät selbst miterlebt
  // hat — alte Dateien aus Epoch K bleiben für Members lesbar, die zu K
  // Mitglied waren (Forward Secrecy vom MLS-Pattern).
  try {
    const exporterSecret = args.state.keySchedule?.exporterSecret;
    if (exporterSecret && exporterSecret.length > 0) {
      await cacheEpochSecret({
        spaceId: args.spaceId,
        epoch: Number(args.state.groupContext.epoch),
        exporterSecret,
        ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME,
      });
    }
  } catch {
    // Cache ist best-effort; ein Fehlschlag darf den Group-State-Persist
    // nicht abbrechen. Folge: später nicht entschlüsselbar, wird beim
    // Decrypt-Versuch sichtbar.
  }
}

/** Re-konstruiert die ts-mls-`clientConfig`. `encodeGroupState` serialisiert
 *  sie absichtlich NICHT (sie hält Laufzeit-Funktionen: authService,
 *  keyPackageEqualityConfig, lifetimeConfig, keyRetentionConfig, paddingConfig).
 *  `decodeGroupState` liefert den State darum OHNE `clientConfig` — und jede
 *  Folge-Operation (createCommit/commitAddMembers, processPrivate/PublicMessage)
 *  greift auf `state.clientConfig.*` zu und wirft sonst beim ersten Reload aus
 *  IndexedDB (`Cannot read properties of undefined (reading
 *  'keyPackageEqualityConfig')`). createGroup/joinGroup nutzen denselben
 *  Default (kein clientConfig-Argument), also ist Re-Attach hier konsistent. */
function defaultClientConfig(mls: Awaited<ReturnType<typeof loadMls>>) {
  return {
    keyRetentionConfig: mls.defaultKeyRetentionConfig,
    lifetimeConfig: mls.defaultLifetimeConfig,
    keyPackageEqualityConfig: mls.defaultKeyPackageEqualityConfig,
    paddingConfig: mls.defaultPaddingConfig,
    authService: mls.defaultAuthenticationService,
  };
}

async function loadState(args: {
  spaceId: string;
  registrationId: number;
}): Promise<{ state: ClientState; encodedKeyPackage: string } | null> {
  const rec = await loadMlsGroupRecord(args.spaceId, args.registrationId);
  if (!rec) return null;
  const { mls } = await ciphersuite();
  const decoded = mls.decodeGroupState(base64ToBytes(rec.encodedState), 0);
  // ts-mls decodeGroupState liefert [state, bytesRead] — wir nehmen das erste.
  const raw = (Array.isArray(decoded) ? decoded[0] : decoded) as ClientState;
  // clientConfig wird nicht mit-serialisiert (siehe defaultClientConfig) —
  // re-attachen, sonst wirft die erste Group-Operation nach dem Reload.
  const state = { ...raw, clientConfig: defaultClientConfig(mls) } as ClientState;
  return { state, encodedKeyPackage: rec.encodedKeyPackage };
}

function countGroupLeaves(state: ClientState): number {
  try {
    const tree = state.ratchetTree;
    if (!Array.isArray(tree)) return 0;
    let count = 0;
    for (const node of tree) {
      if (node && typeof node === 'object' && 'leaf' in (node as object)) count++;
    }
    return count;
  } catch {
    return 0;
  }
}

export interface BootstrapResult {
  state: ClientState;
  encodedKeyPackage: string;
}

/** Erstellt eine frische MLS-Gruppe für den Raum mit genau einem Leaf (dem
 *  bootstrappenden Gerät). Konsumiert ein KeyPackage aus dem lokalen Bag (das
 *  Bootstrap-Gerät kennt sein eigenes PrivateKeyPackage lokal). 379e: es gibt
 *  keinen Server-KeyPackage-Vorrat mehr — fremde KeyPackages kommen direkt P2P. */
export async function bootstrapGroup(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  encodedKeyPackage: string;
}): Promise<BootstrapResult> {
  const { mls, impl } = await ciphersuite();
  const privEncoded = takePrivatePackage(args.encodedKeyPackage);
  if (!privEncoded) {
    throw new Error('mls/group-manager: PrivateKeyPackage zum Bootstrap-Public nicht im Bag');
  }
  const decoded = mls.decodeMlsMessage(base64ToBytes(args.encodedKeyPackage), 0);
  const decodedMsg = Array.isArray(decoded) ? decoded[0] : decoded;
  if (!decodedMsg || decodedMsg.wireformat !== 'mls_key_package') {
    throw new Error('mls/group-manager: encodedKeyPackage hat falsches Wire-Format');
  }
  const publicPackage = decodedMsg.keyPackage;
  const privatePackage = decodePrivate(privEncoded);
  const groupId = groupIdBytes(args.spaceId);
  const state = await mls.createGroup(
    groupId,
    publicPackage,
    privatePackage,
    [],
    impl,
  );
  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state,
    encodedKeyPackage: args.encodedKeyPackage,
  });
  // 381: Falls das Bootstrap-KP aus dem Handshake-Pool stammte, ist seine private
  // Hälfte nun verbraucht — Pool nachfüllen (idempotent, no-op wenn schon voll).
  void replenishHandshakeKeyPackages(args.myDeviceId).catch(() => { /* best effort */ });
  notifyGroupsChanged();
  return { state, encodedKeyPackage: args.encodedKeyPackage };
}

/** Joint einer Group anhand einer Welcome-Inner-Struktur. PrivateKeyPackage
 *  wird aus dem lokalen Bag konsumiert; das passende Public wurde vorher
 *  beim Bootstrap-Sender als `ownKeyPackage` mitgeschickt. */
export async function joinFromWelcome(args: {
  myDeviceId: string;
  registrationId: number;
  spaceId: string;
  /** Wire-Form `mls_welcome` (Base64). */
  welcome: string;
  /** Eigene KeyPackage-Wire-Form (Base64) — vom Welcome-Inner mitgeschickt. */
  ownKeyPackage: string;
}): Promise<BootstrapResult> {
  const { mls, impl } = await ciphersuite();
  const privEncoded = takePrivatePackage(args.ownKeyPackage);
  if (!privEncoded) {
    throw new Error('mls/group-manager: kein PrivateKeyPackage für angebotenen Welcome');
  }
  const decodedKp = mls.decodeMlsMessage(base64ToBytes(args.ownKeyPackage), 0);
  const kpMsg = Array.isArray(decodedKp) ? decodedKp[0] : decodedKp;
  if (!kpMsg || kpMsg.wireformat !== 'mls_key_package') {
    throw new Error('mls/group-manager: ownKeyPackage hat falsches Wire-Format');
  }
  const decodedWelcome = mls.decodeMlsMessage(base64ToBytes(args.welcome), 0);
  const wMsg = Array.isArray(decodedWelcome) ? decodedWelcome[0] : decodedWelcome;
  if (!wMsg || wMsg.wireformat !== 'mls_welcome') {
    throw new Error('mls/group-manager: welcome-Bytes haben falsches Wire-Format');
  }
  // Der RatchetTree steckt als `ratchet_tree`-Extension im GroupInfo des
  // Welcome (commitAddMembers committet mit ratchetTreeExtension: true).
  // joinGroup zieht ihn dort selbst heraus — wir übergeben daher keinen
  // separaten Tree-Parameter. Wichtig: so wandert nur der öffentliche Tree
  // über die Leitung, nie der private Gründer-State.
  const state = await mls.joinGroup(
    wMsg.welcome,
    kpMsg.keyPackage,
    decodePrivate(privEncoded),
    mls.emptyPskIndex,
    impl,
  );
  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state,
    encodedKeyPackage: args.ownKeyPackage,
  });
  // 381: Der Beitritt hat eine private Hälfte verbraucht — Handshake-Pool
  // nachfüllen, damit dieses Gerät noch weiteren MLS-Gruppen beitreten kann.
  void replenishHandshakeKeyPackages(args.myDeviceId).catch(() => { /* best effort */ });
  notifyGroupsChanged();
  return { state, encodedKeyPackage: args.ownKeyPackage };
}

/** Fügt eine Liste neuer Mitglieder-Geräte (KeyPackages) in einem Commit
 *  hinzu. Liefert Welcome-Bytes (für die neuen Geräte) und Commit-Bytes
 *  (für die bestehenden Mitglieder). Wenn keine Adds übergeben werden,
 *  wird ein Update-Commit gebildet (Keyschedule-Rotation). */
export async function commitAddMembers(args: {
  spaceId: string;
  registrationId: number;
  addKeyPackages: string[];
}): Promise<{ welcomeBytes: Uint8Array | null; commitBytes: Uint8Array; newEpoch: number }> {
  const { mls, impl } = await ciphersuite();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) throw new Error('mls/group-manager: kein lokaler State für commitAddMembers');
  let state = loaded.state;
  const proposals = [] as unknown[];
  for (const encoded of args.addKeyPackages) {
    const decoded = mls.decodeMlsMessage(base64ToBytes(encoded), 0);
    const m = Array.isArray(decoded) ? decoded[0] : decoded;
    if (!m || m.wireformat !== 'mls_key_package') continue;
    proposals.push({
      proposalType: 'add',
      add: { keyPackage: m.keyPackage },
    });
  }
  // ratchetTreeExtension: true bettet den ÖFFENTLICHEN RatchetTree als
  // GroupInfo-Extension ins Welcome ein (RFC 9420 §12.4.3.1). Der Joiner
  // zieht ihn dort heraus und braucht kein separates Tree-Feld. So wird der
  // private Gründer-State NIE übertragen (encodeGroupState würde
  // signaturePrivateKey/keySchedule/secretTree/privatePath mit-leaken).
  const result = await mls.createCommit(
    { state, cipherSuite: impl },
    { extraProposals: proposals as never, ratchetTreeExtension: true },
  );
  state = result.newState;
  const commitBytes = mls.encodeMlsMessage(result.commit);
  let welcomeBytes: Uint8Array | null = null;
  if (result.welcome) {
    welcomeBytes = mls.encodeMlsMessage({
      welcome: result.welcome,
      wireformat: 'mls_welcome',
      version: 'mls10',
    });
  }
  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state,
    encodedKeyPackage: loaded.encodedKeyPackage,
  });
  return {
    welcomeBytes,
    commitBytes: commitBytes instanceof Uint8Array ? commitBytes : Uint8Array.from(commitBytes as ArrayLike<number>),
    newEpoch: Number(state.groupContext.epoch),
  };
}

/** Entfernt eine Liste von Mitglieder-Geräten (deviceIds) aus der Gruppe in
 *  EINEM Commit (RFC 9420 Remove-Proposal). Liefert die Commit-Bytes (für die
 *  verbleibenden Mitglieder) und die neue Epoch. Der Remove-Commit erzwingt
 *  laut RFC einen frischen UpdatePath: das Schlüssel-Material des betroffenen
 *  Tree-Pfads wird neu gewürfelt, sodass das entfernte Gerät die Secrets der
 *  neuen Epoch NICHT ableiten kann (Forward Secrecy — ab dieser Epoch kann es
 *  keine neuen Raum-Nachrichten mehr entschlüsseln, auch wenn es weiter
 *  Ciphertext über den Relay empfängt). Anders als beim Add entsteht kein
 *  Welcome.
 *
 *  Geräte, die (mehr) kein Leaf im aktuellen Tree sind, werden still
 *  übersprungen. Liefert `null`, wenn am Ende keine Remove-Proposal übrig
 *  bleibt (nichts zu entfernen) oder dieses Gerät keinen lokalen State hat. */
export async function commitRemoveMembers(args: {
  spaceId: string;
  registrationId: number;
  removeDeviceIds: string[];
}): Promise<{ commitBytes: Uint8Array; newEpoch: number; removedCount: number } | null> {
  const removeSet = new Set(args.removeDeviceIds.filter(Boolean));
  if (removeSet.size === 0) return null;
  const { mls, impl } = await ciphersuite();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  let state = loaded.state;

  // deviceId → leafIndex: der RatchetTree ist ein flaches Knoten-Array; Leaves
  // sitzen an GERADEN Knoten-Indizes, der Leaf-Index ist Array-Index / 2
  // (treemath.nodeToLeafIndex — von ts-mls nicht öffentlich exportiert, daher
  // hier direkt). Identity-Bytes des `basic`-Credentials sind die deviceId
  // (siehe listGroupMemberIdentities / key-package.generateKeyPackageBatch).
  const tree = state.ratchetTree;
  if (!Array.isArray(tree)) return null;
  const dec = new TextDecoder();
  const removeLeafIndices: number[] = [];
  for (let i = 0; i < tree.length; i++) {
    const node = tree[i];
    if (!node || typeof node !== 'object' || !('leaf' in (node as object))) continue;
    const cred = (node as { leaf?: { credential?: { credentialType?: string; identity?: Uint8Array } } }).leaf?.credential;
    if (cred?.credentialType !== 'basic' || !cred.identity) continue;
    let id: string;
    try { id = dec.decode(cred.identity); } catch { continue; }
    if (removeSet.has(id)) removeLeafIndices.push(i >> 1);
  }
  if (removeLeafIndices.length === 0) return null;

  const proposals = removeLeafIndices.map(idx => ({
    proposalType: 'remove',
    remove: { removed: idx },
  }));
  // ratchetTreeExtension: true hält den Tree-Transport konsistent zum Add-Pfad
  // (ein verbleibendes Gerät, das den Commit verpasst, kann später über den
  // Tree resynchronisieren). createCommit erzeugt für Remove zwingend einen
  // UpdatePath → neue Epoch-Secrets ohne das entfernte Leaf. Erst ab ts-mls
  // 1.6.4: 1.6.2 setzte den Pfad nur bei MEHR als einem Remove, das Entfernen
  // eines einzelnen Geräts lief ohne Pfad (3645, tests/mls-remove-one-device).
  const result = await mls.createCommit(
    { state, cipherSuite: impl },
    { extraProposals: proposals as never, ratchetTreeExtension: true },
  );
  state = result.newState;
  const commitBytes = mls.encodeMlsMessage(result.commit);
  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state,
    encodedKeyPackage: loaded.encodedKeyPackage,
  });
  return {
    commitBytes: commitBytes instanceof Uint8Array ? commitBytes : Uint8Array.from(commitBytes as ArrayLike<number>),
    newEpoch: Number(state.groupContext.epoch),
    removedCount: removeLeafIndices.length,
  };
}

/** Processes a received commit (own echoes are filtered out before the call —
 *  tracked via `senderRegistrationId !== own`).
 *
 *  596c — self-removal detection: if THIS device is thrown out by a Remove
 *  commit (the 586be forward-secrecy path), it cannot derive the new epoch.
 *  Whatever ts-mls does with that commit must not reach the receiver hook as an
 *  error: the hook would read a throw as an epoch gap and run into an endless
 *  596b resync loop (which would even re-insert the own leaf via External
 *  Commit). So the DECRYPTED proposals are checked in the processPrivateMessage
 *  callback — it fires after the decrypt, before the tree update. If a Remove
 *  proposal hits exactly the own leaf (`state.privatePath.leafIndex`), we abort
 *  cleanly via "reject" (no throw, the dead epoch is not applied) and report
 *  `{ selfRemoved: true }`. Removes of OTHER members pass normally.
 *
 *  Measured with ts-mls 1.6.2 (1321b): without the callback the commit does not
 *  throw but is applied and yields `groupActiveState.kind === 'removedFromGroup'`
 *  — which the check further down catches. The two bolts carry the same
 *  property independently (the smoke that went red only when both were gone
 *  was deleted by the cut 2870a69d). */
export async function applyIncomingCommit(args: {
  spaceId: string;
  registrationId: number;
  /** Wire-Form (Base64) der MLSMessage. */
  encodedMessage: string;
}): Promise<{ epoch: number } | { selfRemoved: true } | null> {
  const { mls, impl } = await ciphersuite();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  const decoded = mls.decodeMlsMessage(base64ToBytes(args.encodedMessage), 0);
  const m = Array.isArray(decoded) ? decoded[0] : decoded;
  if (!m) return null;

  // 596c — eigenes Leaf im aktuellen Tree; der Callback setzt `selfRemoved`,
  // sobald ein Remove-Proposal genau dieses Leaf trifft. NaN-Guard: fehlt der
  // Leaf-Index (sollte nie sein), greift die Erkennung nicht und der alte
  // Throw-/Resync-Pfad bleibt als Fallback.
  const myLeafIndex = Number(loaded.state.privatePath.leafIndex);
  let selfRemoved = false;
  const onIncoming: IncomingMessageCallback = (incoming) => {
    if (incoming.kind === 'commit' && Number.isFinite(myLeafIndex)) {
      for (const { proposal } of incoming.proposals) {
        if (proposal.proposalType === 'remove' && Number(proposal.remove.removed) === myLeafIndex) {
          selfRemoved = true;
          return 'reject';
        }
      }
    }
    return 'accept';
  };

  let result;
  if (m.wireformat === 'mls_private_message') {
    result = await mls.processPrivateMessage(loaded.state, m.privateMessage, mls.emptyPskIndex, impl, onIncoming);
  } else if (m.wireformat === 'mls_public_message') {
    result = await mls.processPublicMessage(loaded.state, m.publicMessage, mls.emptyPskIndex, impl, onIncoming);
  } else {
    return null;
  }
  if (selfRemoved) return { selfRemoved: true };
  if ('kind' in (result as object) && (result as { kind: string }).kind === 'applicationMessage') {
    // Application-Message statt Commit — handled von decryptApplicationMessage.
    return null;
  }
  const newState = (result as { newState: ClientState }).newState;
  // 596c — Belt-and-Suspenders: Sollte der Callback ein Self-Remove einmal NICHT
  // gefasst haben, ts-mls aber den Commit dennoch angewandt haben, trägt der
  // resultierende State `groupActiveState.kind === 'removedFromGroup'` (ts-mls'
  // autoritatives Self-Removal-Signal). Dann den toten State NICHT persistieren,
  // sondern als Self-Removal melden → Hook räumt ab.
  if ((newState.groupActiveState as { kind?: string } | undefined)?.kind === 'removedFromGroup') {
    return { selfRemoved: true };
  }
  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state: newState,
    encodedKeyPackage: loaded.encodedKeyPackage,
  });
  return { epoch: Number(newState.groupContext.epoch) };
}

/** 596b — Antwort-Seite des Epoch-Resyncs: erzeugt aus dem EIGENEN aktuellen
 *  Group-State ein GroupInfo-Paket, das ein hinterherhängendes Mitglied zum
 *  Aufschließen braucht. Enthält den ÖFFENTLICHEN RatchetTree (ratchet_tree-
 *  Extension) und den `external_pub`-Schlüssel für den External-Commit — NICHT
 *  den privaten State (kein signaturePrivateKey, kein keySchedule, kein
 *  secretTree). createGroupInfoWithExternalPubAndRatchetTree leitet external_pub
 *  aus dem externalSecret der aktuellen Epoch ab; nur ein Mitglied dieser Epoch
 *  kann das. Liefert `null`, wenn dieses Gerät keinen lokalen State hält. */
export async function createResyncGroupInfo(args: {
  spaceId: string;
  registrationId: number;
}): Promise<{ groupInfo: string; epoch: number } | null> {
  const { mls, impl } = await ciphersuite();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  const gi = await mls.createGroupInfoWithExternalPubAndRatchetTree(loaded.state, [], impl);
  const encoded = mls.encodeMlsMessage({
    groupInfo: gi,
    wireformat: 'mls_group_info',
    version: 'mls10',
  });
  const bytes = encoded instanceof Uint8Array ? encoded : Uint8Array.from(encoded as ArrayLike<number>);
  return { groupInfo: bytesToBase64(bytes), epoch: Number(loaded.state.groupContext.epoch) };
}

/** 596b — requesting side of the epoch resync: catches up with a foreign
 *  GroupInfo (public RatchetTree + external_pub) after a commit was missed. Via
 *  `joinGroupExternal(resync: true)` (RFC 9420 §12.4.3.2): the library finds the
 *  OWN old leaf at the stable signaturePublicKey, removes it and adds a fresh
 *  one by External-Init commit. The own leaf moves to a new key path — the
 *  returned commit must be broadcast to the room members so that all of them
 *  take over the new epoch.
 *
 *  The signaturePrivateKey comes from the loaded state (it never rotates — it is
 *  the permanent MLS device identity, identical to the public one in the old
 *  leaf). The init/hpke private halves of the original KeyPackage were consumed
 *  long ago at bootstrap/join (takePrivatePackage), and the External Commit does
 *  not need them: joinGroupExternal rolls the new path key itself and uses only
 *  the signaturePrivateKey from the private keys passed in.
 *
 *  596d — self-removal in the resync path: if THIS device was removed by a
 *  Remove commit during an epoch gap (offline beyond its own remove, so the gap
 *  runs into this resync instead of the 596c live path), its leaf is missing from
 *  the offered RatchetTree. joinGroupExternal(resync) does NOT handle that: it
 *  finds no old leaf at the signaturePublicKey and carries on with leaf index -1.
 *  Measured with ts-mls 1.6.2 (1321a): treemath.directPath then loops without
 *  end — the call never returns and its memory grows. Another version could
 *  instead insert a FRESH leaf, and the removed device would rejoin unnoticed and
 *  broadcast that commit, breaking the forward secrecy from 586be (the remove is
 *  meant to be final). Either way the answer must come from here, so we check
 *  BEFORE the rejoin whether the own leaf is still in the tree. Missing → this
 *  device was removed → `{ selfRemoved: true }` instead of a rejoin (the hook
 *  then tears down record + subscriber, exactly as in the 596c live path).
 *
 *  Returns `null` if there is no local state, the GroupInfo is not ahead of the
 *  own state (nothing to catch up), or the wire form does not fit. */
export async function resyncFromGroupInfo(args: {
  spaceId: string;
  registrationId: number;
  /** Wire-Form `mls_group_info` (Base64) aus createResyncGroupInfo. */
  groupInfo: string;
}): Promise<{ commitBytes: Uint8Array; newEpoch: number } | { selfRemoved: true } | null> {
  const { mls, impl } = await ciphersuite();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;

  const decodedGi = mls.decodeMlsMessage(base64ToBytes(args.groupInfo), 0);
  const giMsg = Array.isArray(decodedGi) ? decodedGi[0] : decodedGi;
  if (!giMsg || giMsg.wireformat !== 'mls_group_info') return null;
  const groupInfo = giMsg.groupInfo;

  // Nur aufschließen, wenn das GroupInfo tatsächlich VOR uns liegt — sonst wäre
  // der teure External-Commit (rotiert das eigene Leaf, bewegt die ganze Gruppe
  // eine Epoch weiter) unnötig und würde im Zweifel sogar zurückfallen.
  if (Number(groupInfo.groupContext.epoch) <= Number(loaded.state.groupContext.epoch)) return null;

  // Das ursprüngliche öffentliche KeyPackage — sein Leaf steht (am stabilen
  // signaturePublicKey) noch im Tree und wird von resync gefunden + ersetzt.
  const decodedKp = mls.decodeMlsMessage(base64ToBytes(loaded.encodedKeyPackage), 0);
  const kpMsg = Array.isArray(decodedKp) ? decodedKp[0] : decodedKp;
  if (!kpMsg || kpMsg.wireformat !== 'mls_key_package') return null;

  // 596d — Self-Removal-Gate VOR joinGroupExternal. Der angebotene öffentliche
  // RatchetTree steckt als `ratchet_tree`-Extension im GroupInfo (createResync-
  // GroupInfo committet mit Tree). ratchetTreeFromExtension dekodiert ihn genau
  // wie ts-mls intern; das eigene Leaf erkennen wir am stabilen
  // signaturePublicKey (compareKeyPackageToLeafNode — dieselbe Gleichheit, die
  // joinGroupExternal für formerLeafIndex nutzt). Fehlt es, wurde dieses Gerät
  // entfernt: KEIN Rejoin, stattdessen Self-Removal melden. Ist der Tree (wider
  // Erwarten) nicht eingebettet, fällt der alte Pfad durch — joinGroupExternal
  // würfe dann selbst auf den fehlenden Tree.
  const { ratchetTreeFromExtension } = await import('ts-mls/groupInfo.js');
  const offeredTree = ratchetTreeFromExtension(groupInfo);
  if (offeredTree) {
    const ownLeafPresent = offeredTree.some(
      (node) =>
        !!node &&
        node.nodeType === 'leaf' &&
        mls.defaultKeyPackageEqualityConfig.compareKeyPackageToLeafNode(kpMsg.keyPackage, node.leaf),
    );
    if (!ownLeafPresent) return { selfRemoved: true };
  }

  const privateKeys = {
    signaturePrivateKey: loaded.state.signaturePrivateKey,
    // Von joinGroupExternal im resync-Pfad nicht gelesen (s. Doc oben).
    initPrivateKey: new Uint8Array(0),
    hpkePrivateKey: new Uint8Array(0),
  };

  const { publicMessage, newState } = await mls.joinGroupExternal(
    groupInfo,
    kpMsg.keyPackage,
    privateKeys as never,
    true,
    impl,
  );

  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state: newState,
    encodedKeyPackage: loaded.encodedKeyPackage,
  });

  const encoded = mls.encodeMlsMessage({
    publicMessage,
    wireformat: 'mls_public_message',
    version: 'mls10',
  });
  return {
    commitBytes: encoded instanceof Uint8Array ? encoded : Uint8Array.from(encoded as ArrayLike<number>),
    newEpoch: Number(newState.groupContext.epoch),
  };
}

/** Verschlüsselt einen Klartext als MLS-Application-Message. */
export async function encryptApplicationMessage(args: {
  spaceId: string;
  registrationId: number;
  plaintext: string;
}): Promise<{ messageBytes: Uint8Array; epoch: number }> {
  const { mls, impl } = await ciphersuite();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) throw new Error('mls/group-manager: kein lokaler State für encryptApplicationMessage');
  const result = await mls.createApplicationMessage(
    loaded.state,
    new TextEncoder().encode(args.plaintext),
    impl,
  );
  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state: result.newState,
    encodedKeyPackage: loaded.encodedKeyPackage,
  });
  const encoded = mls.encodeMlsMessage({
    privateMessage: result.privateMessage,
    wireformat: 'mls_private_message',
    version: 'mls10',
  });
  return {
    messageBytes: encoded instanceof Uint8Array ? encoded : Uint8Array.from(encoded as ArrayLike<number>),
    epoch: Number(result.newState.groupContext.epoch),
  };
}

/** Entschlüsselt eine empfangene MLS-Application-Message. */
export async function decryptApplicationMessage(args: {
  spaceId: string;
  registrationId: number;
  /** Wire-Form (Base64) der MLSMessage. */
  encodedMessage: string;
}): Promise<{ plaintext: string; epoch: number } | null> {
  const { mls, impl } = await ciphersuite();
  const loaded = await loadState({ spaceId: args.spaceId, registrationId: args.registrationId });
  if (!loaded) return null;
  const decoded = mls.decodeMlsMessage(base64ToBytes(args.encodedMessage), 0);
  const m = Array.isArray(decoded) ? decoded[0] : decoded;
  if (!m || m.wireformat !== 'mls_private_message') return null;
  const result = await mls.processPrivateMessage(loaded.state, m.privateMessage, mls.emptyPskIndex, impl);
  if (!('kind' in (result as object))) return null;
  if ((result as { kind: string }).kind !== 'applicationMessage') {
    // Commit als Private-Message — Group-State aktualisieren, kein Klartext.
    await persistState({
      spaceId: args.spaceId,
      registrationId: args.registrationId,
      state: (result as { newState: ClientState }).newState,
      encodedKeyPackage: loaded.encodedKeyPackage,
    });
    return null;
  }
  const payload = (result as { newState: ClientState; message: Uint8Array }).message;
  await persistState({
    spaceId: args.spaceId,
    registrationId: args.registrationId,
    state: (result as { newState: ClientState }).newState,
    encodedKeyPackage: loaded.encodedKeyPackage,
  });
  return {
    plaintext: new TextDecoder().decode(payload),
    epoch: Number((result as { newState: ClientState }).newState.groupContext.epoch),
  };
}

export async function hasGroupForSpace(spaceId: string, registrationId: number): Promise<boolean> {
  const loaded = await loadMlsGroupRecord(spaceId, registrationId);
  return !!loaded;
}

export async function getLocalEpoch(spaceId: string, registrationId: number): Promise<number | null> {
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  return rec ? rec.epoch : null;
}

export async function getLocalKeyPackage(spaceId: string, registrationId: number): Promise<string | null> {
  const rec = await loadMlsGroupRecord(spaceId, registrationId);
  if (!rec) return null;
  if (!peekPrivatePackage(rec.encodedKeyPackage)) return null;
  return rec.encodedKeyPackage;
}

/** Listet die deviceIds aller aktuellen Group-Leaves (Aufgabe 340c).
 *  Jedes Leaf trägt ein `basic`-Credential, dessen Identity-Bytes die
 *  Geräte-deviceId sind (siehe key-package.ts: generateKeyPackageBatch).
 *  Damit kann der Mitgliedschafts-Abgleich feststellen, welche Geräte-Konten
 *  schon in der Gruppe sind und welche (z.B. ein spät verbundenes Zweitgerät)
 *  noch fehlen. Liefert `[]`, wenn dieses Gerät keinen lokalen State hat. */
export async function listGroupMemberIdentities(spaceId: string, registrationId: number): Promise<string[]> {
  const loaded = await loadState({ spaceId, registrationId });
  if (!loaded) return [];
  const tree = loaded.state.ratchetTree;
  if (!Array.isArray(tree)) return [];
  const dec = new TextDecoder();
  const ids: string[] = [];
  for (const node of tree) {
    if (!node || typeof node !== 'object' || !('leaf' in (node as object))) continue;
    const cred = (node as { leaf?: { credential?: { credentialType?: string; identity?: Uint8Array } } }).leaf?.credential;
    if (cred?.credentialType === 'basic' && cred.identity) {
      try { ids.push(dec.decode(cred.identity)); } catch { /* korruptes Leaf — überspringen */ }
    }
  }
  return ids;
}

function decodePrivate(encoded: string): { initPrivateKey: Uint8Array; hpkePrivateKey: Uint8Array; signaturePrivateKey: Uint8Array } {
  const desc = JSON.parse(atob(encoded)) as { initPrivateKey: string; hpkePrivateKey: string; signaturePrivateKey: string };
  return {
    initPrivateKey: base64ToBytes(desc.initPrivateKey),
    hpkePrivateKey: base64ToBytes(desc.hpkePrivateKey),
    signaturePrivateKey: base64ToBytes(desc.signaturePrivateKey),
  };
}
