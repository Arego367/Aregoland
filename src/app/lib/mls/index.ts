// 1215/1216: MLS (RFC 9420) für große Häuser.
//
// Foundation 1215: Wire-Format-Slot reserviert. Voll-Impl 1216: KeyPackage-
// Pool, Welcome-Zustellung (380a: direkt P2P), Commit-Broadcast über WS-Relay,
// Group-State-Persistenz pro Gerät, Multi-Device-Sync (jedes Gerät führt
// eigenen MLS-State), UI-Lock-Indikator, automatischer Switch ab Schwelle.
//
// 3901a: the groups run on the core's MLS module (openmls; `mlsCore` in
// group-manager.ts, card 6.141) — ts-mls left the app (Aras 3640u/w: one
// library per job).

// 1241: DEFAULT_MLS_CIPHERSUITE_NAME lebt in `./ciphersuite` (eigene Datei
// ohne Re-Exports), damit der zirkuläre Import index ↔ group-manager
// strukturell aufgelöst ist. group-manager.ts und space-cloud-crypto.ts
// importieren direkt aus `./ciphersuite`, dieser Re-Export bleibt für
// bestehende externe Aufrufer erhalten.
export { DEFAULT_MLS_CIPHERSUITE_NAME } from './ciphersuite';

// ── Re-Exports der 1216-Module ───────────────────────────────────────────────

export {
  getMlsThreshold,
  setLocalMlsThreshold,
  MLS_THRESHOLD_STORAGE_KEY,
  DEFAULT_MLS_THRESHOLD_MEMBERS,
} from './threshold';
export {
  getDesiredEncryptionMode,
  getActiveEncryptionMode,
  isEncryptionSwitchPending,
  type EncryptionMode,
  type SpaceLike,
} from './mode';

export {
  generateKeyPackageBatch,
  storePrivatePackages,
  takePrivatePackage,
  peekPrivatePackage,
  // 379e: Server-Vorrat raus — Live-P2P-Austausch; 381: Pool/Nachschub:
  fetchKeyPackageForUser,
  getHandshakeKeyPackages,
  replenishHandshakeKeyPackages,
  storeLearnedKeyPackage,
  storeLearnedKeyPackages,
  KEY_PACKAGE_BATCH_SIZE,
  type GeneratedKeyPackage,
} from './key-package';

export {
  handleIncomingWelcome,
  isMlsWelcomeInner,
  type MlsWelcomeInner,
} from './welcome';

export {
  loadWelcomePending,
  addWelcomePending,
  removeWelcomePending,
  type PendingWelcomeItem,
} from './welcome-pending';

export {
  // 1671g: `subscribeMlsBroadcast` — die Fassung OHNE Wiederaufbau — stand hier
  // ohne einen einzigen Aufrufer. Wer sie genommen hätte, bekäme ein Abonnement,
  // das beim ersten `close` stirbt: still, ohne Meldung, bis jemand die App neu
  // öffnet — genau der Fehler, gegen den 1535k/l und 1671 gebaut sind. Nach
  // aussen liegt darum nur noch die Fassung, die den Plan mitbringt (**S12**:
  // unmöglich machen statt abraten). Innerhalb von `commit-broadcast.ts` bleibt
  // sie exportiert, der persistente Wrapper baut auf ihr auf.
  subscribeMlsBroadcastPersistent,
  publishMlsBroadcast,
  encodeBroadcastMessage,
  isMlsBroadcastMessage,
  mlsBroadcastRoute,
  type MlsBroadcastMessage,
  type MlsBroadcastRoute,
  type MlsBroadcastKind,
  type MlsBroadcastSubscription,
  type MlsBroadcastPersistentSubscription,
} from './commit-broadcast';

export {
  mlsCore,
  bootstrapGroup,
  joinFromWelcome,
  commitAddMembers,
  commitRemoveMembers,
  applyIncomingCommit,
  createResyncGroupInfo,
  resyncFromGroupInfo,
  encryptApplicationMessage,
  decryptApplicationMessage,
  hasGroupForSpace,
  getLocalEpoch,
  getLocalKeyPackage,
  MLS_GROUPS_CHANGED_EVENT,
  type BootstrapResult,
} from './group-manager';

export {
  shouldRunSwitch,
  runMlsBootstrap,
  type MlsSwitchResult,
  runMlsBootstrapForSpace,
  reconcileMlsMembership,
  reconcileMlsMembershipForSpace,
  type MlsReconcileResult,
} from './auto-switch';

export {
  saveMlsGroupRecord,
  loadMlsGroupRecord,
  deleteMlsGroupRecord,
  listMlsGroupRecords,
  bytesToBase64,
  base64ToBytes,
  type MlsGroupRecord,
} from './group-store';

// ── 1216: Cached registrationId-Helper für UI-Pfad ────────────────────────────────

// 3277: one cache entry per identity — each identity has its own Signal store
// and so its own registrationId; a switch must never reuse another's.
const cachedRegistrationIds = new Map<string, number>();

/** Liefert die Aregoland-Geräte-Kennung (die `registrationId` der Identität, `signal/signal-store.ts`) der
 *  Identität, unter der dieses Gerät im Haus steht. Erstaufruf lädt das
 *  Signal-Modul, weitere Aufrufe sind synchron.
 *
 *  3301 (H2): per Haus — a person in a Haus under a further identity runs that
 *  Haus's MLS group on the identity's own Signal store. The registration id
 *  names the group's local state and goes out with every commit
 *  (`senderRegistrationId`); the main identity's id there would link the two. */
export async function getMlsRegistrationId(spaceId: string): Promise<number> {
  const { hausSignalScope } = await import("@/app/lib/identities/haus-identity");
  const identityId = hausSignalScope(spaceId);
  const cached = cachedRegistrationIds.get(identityId ?? "");
  if (cached !== undefined) return cached;
  const signal = await import("@/app/lib/signal");
  const { registrationId } = await signal.initializeSignal(identityId);
  cachedRegistrationIds.set(identityId ?? "", registrationId);
  return registrationId;
}
