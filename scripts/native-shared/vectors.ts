/**
 * Test-vector writer (Native-Umbau.md sheet N3, cover 3500): our own formats
 * that do not touch Signal or MLS, written by the web app's real functions so
 * the native core (N1/N2) can prove it reads and writes the same bytes.
 *
 * Every vector is produced by calling the app's own code under a deterministic
 * stand-in browser (`vectors/env.ts`), so the files are reproducible and the
 * check (`pnpm build`) fails when a format changes without its vectors.
 * `verify` additionally opens every vector again with the app's own reader.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Output, Part } from './types';
import * as account from './vectors/account';
import * as accountCard from './vectors/account-card';
import * as accountIdentity from './vectors/account-identity';
import * as accountIdentityReaders from './vectors/account-identity-readers';
import * as accountChildLink from './vectors/account-child-link';
import * as accountRoster from './vectors/account-roster';
import * as accountRosters from './vectors/account-rosters';
import * as accountSignatures from './vectors/account-signatures';
import * as accountKey from './vectors/account-key';
import * as accountKeyLineage from './vectors/account-key-lineage';
import * as accountKeyCert from './vectors/account-key-cert';
import * as accountFounder from './vectors/account-founder';
import * as accountSecret from './vectors/account-secret';
import * as accountSync from './vectors/account-sync';
import * as accountOutbox from './vectors/account-outbox';
import * as api from './vectors/api';
import * as appLock from './vectors/app-lock';
import * as circle from './vectors/circle';
import * as circleAreas from './vectors/circle-areas';
import * as circlePoll from './vectors/circle-poll';
import * as circleFood from './vectors/circle-food';
import * as spacesTimetable from './vectors/spaces-timetable';
import * as circleSwitches from './vectors/circle-switches';
import * as circleMomentRecords from './vectors/circle-moment-records';
import * as circleMomentFeed from './vectors/circle-moment-feed';
import * as circleMomentReceipt from './vectors/circle-moment-receipt';
import * as circleMomentSync from './vectors/circle-moment-sync';
import * as circleReceipts from './vectors/circle-receipts';
import * as circleCostSplit from './vectors/circle-cost-split';
import * as circleBudget from './vectors/circle-budget';
import * as circleAttachments from './vectors/circle-attachments';
import * as cloud from './vectors/cloud';
import * as crossOwner from './vectors/cross-owner';
import * as dashboard from './vectors/dashboard';
import * as day from './vectors/day';
import * as dayStore from './vectors/day-store';
import * as dayTasks from './vectors/day-tasks';
import * as dayTaskMembers from './vectors/day-task-members';
import * as dayTaskReceived from './vectors/day-task-received';
import * as dayTaskRewards from './vectors/day-task-rewards';
import * as dayShopping from './vectors/day-shopping';
import * as dayShoppingHousehold from './vectors/day-shopping-household';
import * as delivery from './vectors/delivery';
import * as deliveryStore from './vectors/delivery-store';
import * as deviceSync from './vectors/device-sync';
import * as deviceSyncStore from './vectors/device-sync-store';
import * as fsk from './vectors/fsk';
import * as guardian from './vectors/guardian';
import * as handover from './vectors/handover';
import * as nest from './vectors/nest';
import * as mls from './vectors/mls';
import * as mlsLegacy from './vectors/mls-legacy';
import * as olm from './vectors/olm';
import * as p2p from './vectors/p2p';
import * as passwords from './vectors/passwords';
import * as people from './vectors/people';
import * as peopleB from './vectors/people-b';
import * as peopleC from './vectors/people-c';
import * as peopleD from './vectors/people-d';
import * as peopleX from './vectors/people-x';
import * as peopleZ from './vectors/people-z';
import * as circleGroups from './vectors/circle-groups';
import * as circleFamily from './vectors/circle-family';
import * as vaultCards from './vectors/vault-cards';
import * as vaultKeys from './vectors/vault-keys';
import * as vaultWallet from './vectors/vault-wallet';
import * as vaultFeed from './vectors/vault-feed';
import * as p2pFrames from './vectors/p2p-frames';
import * as p2pSignal from './vectors/p2p-signal';
import * as p2pReceive from './vectors/p2p-receive';
import * as callMachine from './vectors/call-machine';
import * as spaceCallMachine from './vectors/space-call-machine';
import * as pins from './vectors/pins';
import * as signalingLine from './vectors/signaling-line';
import * as sealed from './vectors/sealed';
import * as settings from './vectors/settings';
import * as reports from './vectors/reports';
import * as diag from './vectors/diag';
import * as notif from './vectors/notif';
import * as discover from './vectors/discover';
import * as money from './vectors/money';
import * as cooking from './vectors/cooking';
import * as diary from './vectors/diary';
import * as cloudIndex from './vectors/cloud-index';
import * as cloudQueue from './vectors/cloud-queue';
import * as cloudProviders from './vectors/cloud-providers';
import * as cloudPkce from './vectors/cloud-pkce';
import * as cloudStorage from './vectors/cloud-storage';
import * as cloudNestAuth from './vectors/cloud-nest-auth';
import * as cloudNestBulk from './vectors/cloud-nest-bulk';
import * as cloudNestPieces from './vectors/cloud-nest-pieces';
import * as cloudNestPlacements from './vectors/cloud-nest-placements';
import * as cloudFileV3 from './vectors/cloud-file-v3';
import * as cloudApiRules from './vectors/cloud-api-rules';
import * as cloudBackupScope from './vectors/cloud-backup-scope';
import * as cloudBackupKeys from './vectors/cloud-backup-keys';
import * as cloudBackupCollect from './vectors/cloud-backup-collect';
import * as cloudBackupTransfer from './vectors/cloud-backup-transfer';
import * as cloudBackupChunks from './vectors/cloud-backup-chunks';
import * as cloudRestoreAnswer from './vectors/cloud-restore-answer';
import * as cloudOffload from './vectors/cloud-offload';
import * as mediaHolders from './vectors/media-holders';
import * as cloudTransfer from './vectors/cloud-transfer';
import * as desktopRelay from './vectors/desktop-relay';
import * as crossOwnerCrypto from './vectors/cross-owner-crypto';
import * as crossOwnerOutbox from './vectors/cross-owner-outbox';
import * as houseProofs from './vectors/house-proofs';
import * as houseIndex from './vectors/house-index';
import * as houseKeys from './vectors/house-keys';
import * as houseSecrets from './vectors/house-secrets';
import * as houseRelay from './vectors/house-relay';
import * as houseApi from './vectors/house-api';
import * as houseCrypto from './vectors/house-crypto';
import * as houseStore from './vectors/house-store';
import * as houseSyncAudience from './vectors/house-sync-audience';
import * as houseSyncMerges from './vectors/house-sync-merges';
import * as houseSyncPayload from './vectors/house-sync-payload';
import * as houseSyncRoster from './vectors/house-sync-roster';
import * as largeStream from './vectors/large-stream';
import * as space from './vectors/space';
import * as testmode from './vectors/testmode';
import * as vault from './vectors/vault';
import * as world from './vectors/world';
import * as worldView from './vectors/world-view';
import * as linkSafety from './vectors/link-safety';

interface VectorFile {
  file: string;
  build(): Promise<unknown>;
  check(doc: never): Promise<string[]>;
}

const FILES: VectorFile[] = [
  { file: 'vault.json', ...vault },
  { file: 'nest.json', ...nest },
  { file: 'sealed-store.json', ...sealed },
  { file: 'cloud.json', ...cloud },
  { file: 'space.json', ...space },
  { file: 'guardian.json', ...guardian },
  { file: 'delivery-rules.json', ...delivery },
  { file: 'olm.json', ...olm },
  { file: 'olm-core.json', ...olm.core },
  { file: 'mls-core-client.json', ...mls.coreClient },
  { file: 'mls.json', ...mls },
  { file: 'mls-core.json', ...mls.core },
  // 3901a: the web's stored MLS forms of the ts-mls days, opened by the core.
  { file: 'mls-legacy.json', ...mlsLegacy },
  { file: 'mls-legacy-core.json', ...mlsLegacy.core },
  // 3642k: the formats the core implements (core/src/formats/), the
  // web-written half and the core-written half of each.
  { file: 'device-sync.json', ...deviceSync },
  { file: 'p2p.json', ...p2p },
  { file: 'account.json', ...account },
  { file: 'pins.json', ...pins },
  { file: 'handover.json', ...handover },
  { file: 'vault-core.json', ...vault.core },
  { file: 'nest-core.json', ...nest.core },
  { file: 'sealed-store-core.json', ...sealed.core },
  { file: 'cloud-core.json', ...cloud.core },
  { file: 'cross-owner-core.json', ...crossOwner.core },
  { file: 'space-core.json', ...space.core },
  { file: 'guardian-core.json', ...guardian.core },
  { file: 'device-sync-core.json', ...deviceSync.core },
  { file: 'p2p-core.json', ...p2p.core },
  { file: 'account-core.json', ...account.core },
  { file: 'pins-core.json', ...pins.core },
  // 3642l: the transport's wire and stored forms.
  { file: 'api.json', ...api },
  { file: 'delivery-store.json', ...deliveryStore },
  { file: 'device-sync-store.json', ...deviceSyncStore },
  { file: 'app-lock.json', ...appLock },
  // 3642bf: the module cards' stored forms and rules, written before the web
  // ran them on the core and kept as what the core must do.
  { file: 'fsk.json', ...fsk },
  { file: 'settings.json', ...settings },
  { file: 'reports.json', ...reports },
  { file: 'diag.json', ...diag },
  { file: 'notif.json', ...notif },
  { file: 'discover.json', ...discover },
  { file: 'money.json', ...money },
  { file: 'cooking.json', ...cooking },
  { file: 'dashboard.json', ...dashboard },
  { file: 'account-card.json', ...accountCard },
  { file: 'world.json', ...world },
  { file: 'world-view.json', ...worldView },
  { file: 'link-safety.json', ...linkSafety },
  // 3642x: card 11 (the cards module) — Kreis news, the tile count, the circle queues' liveness.
  { file: 'circle.json', ...circle },
  // 3642z: card 13 (the cards module) — the password entries and their 2FA codes.
  { file: 'passwords.json', ...passwords },
  // 3828b: card 13 (the cards module) — the customer cards and tickets, the own filters and the menu.
  { file: 'vault-cards.json', ...vaultCards },
  // 3828c: card 13 (the cards module) — passkeys, the 2FA links, the password generator.
  { file: 'vault-keys.json', ...vaultKeys },
  // 3828d: card 13 (the cards module) — wallet files into the vault, the autofill markers.
  { file: 'vault-wallet.json', ...vaultWallet },
  // 3828e: card 13 (the cards module) — the vault devices' snapshot, gate and declarations.
  { file: 'vault-feed.json', ...vaultFeed },
  { file: 'cloud-index.json', ...cloudIndex },
  { file: 'cloud-queue.json', ...cloudQueue },
  { file: 'cloud-providers.json', ...cloudProviders },
  { file: 'cloud-pkce.json', ...cloudPkce },
  { file: 'cloud-storage.json', ...cloudStorage },
  // N2 step "P2P and calls": the line's frames and the media keys, written
  // before the web ran them on the core.
  { file: 'p2p-frames.json', ...p2pFrames },
  // N2 step "P2P and calls", second part: the signaling shapes, written before
  // the web ran them on the core, and the core-written half.
  { file: 'p2p-signal.json', ...p2pSignal },
  { file: 'p2p-signal-core.json', ...p2pSignal.core },
  // Third part: the line's receive rules (decryptForConn).
  { file: 'p2p-receive.json', ...p2pReceive },
  { file: 'p2p-receive-core.json', ...p2pReceive.core },
  // Fourth part: the 1:1 call's state machine (call-manager.ts).
  { file: 'call-machine.json', ...callMachine },
  // Fifth part: the house call's state machine (space-call-manager.ts).
  { file: 'space-call-machine.json', ...spaceCallMachine },
  { file: 'cloud-nest-auth.json', ...cloudNestAuth },
  { file: 'cloud-nest-bulk.json', ...cloudNestBulk },
  { file: 'cloud-nest-pieces.json', ...cloudNestPieces },
  { file: 'cloud-nest-placements.json', ...cloudNestPlacements },
  { file: 'cloud-file-v3.json', ...cloudFileV3 },
  { file: 'cloud-file-v3-core.json', ...cloudFileV3.core },
  { file: 'cloud-api-rules.json', ...cloudApiRules },
  { file: 'cloud-backup-scope.json', ...cloudBackupScope },
  { file: 'cloud-backup-keys.json', ...cloudBackupKeys },
  { file: 'cloud-backup-collect.json', ...cloudBackupCollect },
  { file: 'cloud-backup-transfer.json', ...cloudBackupTransfer },
  { file: 'cloud-backup-chunks.json', ...cloudBackupChunks },
  // 3882a: card 4 (the start module) — the contact store, the block list and
  // the stores beside them, one file per stored form.
  { file: 'people-contacts.json', ...people.contacts },
  { file: 'people-blocked.json', ...people.blocked },
  { file: 'people-categories.json', ...people.categories },
  { file: 'people-notes.json', ...people.notes },
  { file: 'people-shares.json', ...people.shares },
  { file: 'people-bans.json', ...people.bans },
  { file: 'people-sweep.json', ...people.sweep },
  // 3882b: card 4 part 2 — contact requests, the request switch, the resend
  // schedule, the sender outbox with the pairing rules, the pairing evidence.
  { file: 'people-requests.json', ...peopleB.requests },
  { file: 'people-policy.json', ...peopleB.policy },
  { file: 'people-resend.json', ...peopleB.resend },
  { file: 'people-outbox.json', ...peopleB.outbox },
  { file: 'people-offers.json', ...peopleB.offers },
  // 3882c: card 4 part 3 — the 1:1 chat store: the chat list, the histories,
  // marks and muted chats, a received message's time, read marks, the mirror.
  { file: 'people-chat-list.json', ...peopleC.chatList },
  { file: 'people-chat-history.json', ...peopleC.chatHistory },
  { file: 'people-chat-marks.json', ...peopleC.chatMarks },
  { file: 'people-chat-time.json', ...peopleC.chatTime },
  { file: 'people-chat-read.json', ...peopleC.chatRead },
  { file: 'people-chat-mirror.json', ...peopleC.chatMirror },
  // 3882d: card 4 part 4 — the person index, what a person purge takes.
  { file: 'people-person-index.json', ...peopleD.personIndex },
  { file: 'people-person-purge.json', ...peopleD.personPurge },
  // 3882x: card 4 part 5 — the Menschen tabs, list settings, gates, the list.
  { file: 'people-menschen-tabs.json', ...peopleX.menschenTabs },
  { file: 'people-menschen-settings.json', ...peopleX.menschenSettings },
  { file: 'people-menschen-gates.json', ...peopleX.menschenGates },
  { file: 'people-menschen-list.json', ...peopleX.menschenList },
  // 3882z: card 4 part 6 — the guardian relations card 4 owns.
  { file: 'people-family-guardians.json', ...peopleZ.familyGuardians },
  { file: 'people-family-children.json', ...peopleZ.familyChildren },
  { file: 'circle-group-members.json', ...circleGroups.groupMembers },
  { file: 'circle-group-meta.json', ...circleGroups.groupMeta },
  { file: 'circle-group-sync.json', ...circleGroups.groupSync },
  { file: 'circle-family-rewards.json', ...circleFamily.familyRewards },
  { file: 'circle-family-move.json', ...circleFamily.familyMove },
  { file: 'cloud-restore-answer.json', ...cloudRestoreAnswer },
  { file: 'cloud-offload.json', ...cloudOffload },
  { file: 'media-holders.json', ...mediaHolders },
  { file: 'cloud-transfer.json', ...cloudTransfer },
  { file: 'desktop-relay.json', ...desktopRelay },
  { file: 'cross-owner-crypto.json', ...crossOwnerCrypto },
  { file: 'cross-owner-outbox.json', ...crossOwnerOutbox },
  { file: 'house-proofs.json', ...houseProofs },
  { file: 'house-index.json', ...houseIndex },
  { file: 'house-keys.json', ...houseKeys },
  { file: 'house-secrets.json', ...houseSecrets },
  { file: 'house-relay.json', ...houseRelay },
  { file: 'house-api.json', ...houseApi },
  { file: 'house-crypto.json', ...houseCrypto },
  // 3901b: card 6's house store and the small stores beside it (the start module).
  { file: 'house-store.json', ...houseStore },
  // 4007a: card 6's house sync (part `sync` of card 6, the START module).
  { file: 'house-sync-audience.json', ...houseSyncAudience },
  { file: 'house-sync-merges.json', ...houseSyncMerges },
  // 4090: the payload a sync carries (part 2b, payload).
  { file: 'house-sync-payload.json', ...houseSyncPayload },
  { file: 'house-sync-roster.json', ...houseSyncRoster },
  { file: 'large-stream.json', ...largeStream },
  { file: 'day.json', ...day },
  // Card 11 part 2: the Pinnwand and „Wer bringt was“ area stores.
  { file: 'circle-areas.json', ...circleAreas },
  // 3956c: card 11's polls (the cards module).
  { file: 'circle-poll.json', ...circlePoll },
  // 3956d/4002: card 11's food offers (the cards module).
  { file: 'circle-food.json', ...circleFood },
  // 4003: the house timetable (card 11 part `timetable`, the START module).
  { file: 'spaces-timetable.json', ...spacesTimetable },
  { file: 'circle-switches.json', build: () => isolatedBuild('circle-switches'), check: circleSwitches.check },
  // 4000a: card 11's moment records of this device (hidden, on this day, switches, labels, keep rule and round, archive/media rules).
  { file: 'circle-moment-records.json', build: () => isolatedBuild('circle-moment-records'), check: circleMomentRecords.check },
  { file: 'circle-moment-feed.json', build: () => isolatedBuild('circle-moment-feed'), check: circleMomentFeed.check },
  { file: 'circle-moment-receipt.json', build: () => isolatedBuild('circle-moment-receipt'), check: circleMomentReceipt.check },
  { file: 'circle-moment-sync.json', build: () => isolatedBuild('circle-moment-sync'), check: circleMomentSync.check },
  // 4001: card 11's receipt queues (part `receipts`, the START module): the marks, one queue's operations, the scan, the start sweep.
  { file: 'circle-receipts.json', build: () => isolatedBuild('circle-receipts'), check: circleReceipts.check },
  // 4004a: card 11's cost split and budget (the cards module) — each in a process of its own (module state).
  { file: 'circle-cost-split.json', build: () => isolatedBuild('circle-cost-split'), check: circleCostSplit.check },
  { file: 'circle-budget.json', build: () => isolatedBuild('circle-budget'), check: circleBudget.check },
  // 4006: card 11's group attachments — the queue of every line and the orphan record (cards module), the head and the sender binding (start module).
  { file: 'circle-attachments.json', build: () => isolatedBuild('circle-attachments'), check: circleAttachments.check },
  // Built in a process of its own (`vectors/isolated.ts`): the session key of
  // ownership-proof.ts is per run, and account.ts above made it already.
  { file: 'signaling-line.json', build: () => isolatedBuild('signaling-line'), check: signalingLine.check },
  // 3642y: card 12, the diary — in a process of its own too: it runs in the
  // Europe/Berlin zone and drives the sync engine's module state.
  { file: 'diary.json', build: () => isolatedBuild('diary'), check: diary.check },
  // 3642bl: the test mode's rules (card 0.130) — in a process of its own, its
  // modules need a page's globals. Only the test app's module runs them.
  { file: 'testmode.json', build: () => isolatedBuild('testmode'), check: testmode.check },
  // Card 2's identity record (3642, part 2) — in a process of its own: it
  // drives the session token, the child lock's flag and the registry caches.
  { file: 'account-identity.json', build: () => isolatedBuild('account-identity'), check: accountIdentity.check },
  { file: 'account-identity-readers.json', build: () => isolatedBuild('account-identity-readers'), check: accountIdentityReaders.check },
  { file: 'account-child-link.json', build: () => isolatedBuild('account-child-link'), check: accountChildLink.check },
  { file: 'account-roster.json', build: () => isolatedBuild('account-roster'), check: accountRoster.check },
  { file: 'account-rosters.json', build: () => isolatedBuild('account-rosters'), check: accountRosters.check },
  { file: 'account-signatures.json', build: () => isolatedBuild('account-signatures'), check: accountSignatures.check },
  { file: 'account-key.json', build: () => isolatedBuild('account-key'), check: accountKey.check },
  { file: 'account-key-lineage.json', build: () => isolatedBuild('account-key-lineage'), check: accountKeyLineage.check },
  { file: 'account-key-cert.json', build: () => isolatedBuild('account-key-cert'), check: accountKeyCert.check },
  { file: 'account-founder.json', build: () => isolatedBuild('account-founder'), check: accountFounder.check },
  { file: 'account-secret.json', build: () => isolatedBuild('account-secret'), check: accountSecret.check },
  { file: 'account-sync.json', build: () => isolatedBuild('account-sync'), check: accountSync.check },
  { file: 'account-outbox.json', build: () => isolatedBuild('account-outbox'), check: accountOutbox.check },
  // 3897a: card 5's event store and day frame — in a process of its own: a
  // received answer asks card 4's person index, whose session state the
  // people writers above leave behind.
  { file: 'day-store.json', build: () => isolatedBuild('day-store'), check: dayStore.check },
  // 3897b: card 5's tasks — in a process of its own too: it registers the task
  // pots and records what the distributor would send.
  { file: 'day-tasks.json', build: () => isolatedBuild('day-tasks'), check: dayTasks.check },
  { file: 'day-task-members.json', build: () => isolatedBuild('day-task-members'), check: dayTaskMembers.check },
  { file: 'day-task-received.json', build: () => isolatedBuild('day-task-received'), check: dayTaskReceived.check },
  { file: 'day-task-rewards.json', build: () => isolatedBuild('day-task-rewards'), check: dayTaskRewards.check },
  { file: 'day-shopping.json', build: () => isolatedBuild('day-shopping'), check: dayShopping.check },
  { file: 'day-shopping-household.json', build: () => isolatedBuild('day-shopping-household'), check: dayShoppingHousehold.check },
];

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** A writer's build in a fresh process (see `vectors/isolated.ts`). */
async function isolatedBuild(name: string): Promise<unknown> {
  const tsx = path.join(HERE, '../../node_modules/.bin/tsx');
  return JSON.parse(execFileSync(tsx, [path.join(HERE, 'vectors/isolated.ts'), name], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 }));
}

/** Keys sorted at every level, two-space indent, trailing newline — stable bytes. */
function stableJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

const README = `# Test vectors — own formats (generated)

Written by \`scripts/native-shared/vectors.ts\` (\`pnpm native:gen\`); \`pnpm build\`
fails when a committed file differs from what the app's code writes today.
Sheet N3 of \`Doku/Operations/Native-Umbau.md\`. Do not edit by hand.

## How they are made

Every value comes out of the web app's own functions (the file and function
names stand in each file's \`sources\` and \`note\`), run under node with a
deterministic stand-in for the browser (\`scripts/native-shared/vectors/env.ts\`):
randomness is a SHA-256 counter stream from a fixed seed per file, the clock is
fixed at 2026-10-21T12:00:00Z, and the key stores are in memory. The app code is
not patched. The native core must

* **decrypt** every ciphertext here to the given plaintext with the given keys, and
* **encrypt** the given plaintext with the given key and IV/nonce to the same bytes
  (where the IV is part of the output, it is the one the writer drew — feed it in).

**ECDSA signatures** (\`guardian.json\` → \`sealCert\`) are made with a deterministic
nonce by the writer (WebCrypto would draw a random one): **verify** them, do not
expect to reproduce them.

## Encodings

\`hex\` = lowercase hex, \`base64\` = standard with padding, \`base64url\` = without
padding. Strings that the app stores as JavaScript strings with characters
outside UTF-8's comfort (the vault's dense encoding, U+0800–U+87FF) are given as
UTF-16LE hex (\`…Utf16le\`). \`pattern(n, salt)\` plaintexts: byte i = (i·31 + salt)
mod 251. JWKs are P-256 (\`kty\` EC); private ones carry \`d\`.

## Files

| File | Formats |
| --- | --- |
| \`vault.json\` | the vault's own ChaCha20-Poly1305 / HKDF / HMAC / SHA-256, the dense encoding, the header MAC and subkeys, a whole sealed \`localStorage\` (header + entries, reopened by the app in a fresh instance), the password feed (channel id, vault key, sealed snapshot) |
| \`nest.json\` | Nest byte material (channel id, key, auth token), sealed control message, a sealed piece as it goes on the wire, the request signature — every vector also read by the Nest (\`daemon/nest/nest-byte-crypto.js\`) |
| \`sealed-store.json\` | media/files sealed at rest (small values, one-segment, empty and two-segment blobs), the IndexedDB mirror value encoding |
| \`cloud.json\` | backup package \`BKv1\`, file \`WCv2\` (both wraps), name \`enc:wn1:\`, the device envelope \`PWv1\` and name \`enc:pw1:\` |
| \`space.json\` | folder key payload wrapped per member, \`SFv1\` with and without AAD, \`enc:fn1:\` names, the bound upload form \`SFv2\` |
| \`guardian.json\` | guardian setting to the child, the padded child relay to every guardian device, the seal-key certificate (identity form) |
| \`delivery-rules.json\` | every \`DELIVERY_RULES\` row (without its \`why\` sentences) and what the door decides from it: who clears the queue entry, receipt ids, wake channels, deadlines, stateless targets |
| \`olm.json\` | the 1:1 line on vodozemac (N1, 3640g): two accounts as pickles, a line of six messages both ways in each envelope the app sends — inbox \`{olm_message}\`, relay \`{t:'olm'}\` with the \`{_st,_sp}\` app-type wrapper, the data channel's binary frame 0x10/0x11 around the packed plaintext — each with the receiver's session before it. Olm draws its randomness inside the module from the seeded stream, so the file is reproducible |
| \`mls.json\` | MLS groups as the web's ts-mls runs them (N1, 3640h): a house founded by a web device that adds the core device of \`mls-core-client.json\` and a second web device in one commit; application messages from both, a removal, a message after it, the GroupInfo for an external join, and a web key package with its private half for the core to add. All \`MLSMessage\` bytes in hex; reproducible (the stand-in seeds X25519/Ed25519 keys and ts-mls' \`Math.random\` greasing) |
| \`mls-core-client.json\` | the core device the web group adds: its key package and its whole state (\`MlsClient::export_state\`), written once by \`cargo run --example mls_vectors -- client\` and passed through |
| \`mls-core.json\` | the other way: the core joins the web group by external commit and speaks, and founds its own group that adds the web device, with a message, a key update and a message after it (\`cargo run --example mls_vectors -- line\`, committed once, passed through); \`pnpm build\` opens all of it with ts-mls |
| \`mls-legacy.json\` | the web's stored MLS forms of the ts-mls days (3901a, card 0.132), which the core opens once when the web moves onto it (\`core/src/mls/legacy.rs\`): two group records as \`group-store.ts\` keeps them (\`encodedState\` = ts-mls' \`encodeGroupState\`, base64, with two skipped generations in the member's), the messages the member skipped and the one it read before its record, the line after the records (a message, a commit that adds a device, a message), that device's key package bag value (base64 JSON of the three private keys) with its Welcome, and the house cloud's file key of the founder's epoch (\`mlsExporter\`). Written with ts-mls 1.6.4 under the seeded stand-in; reproducible |
| \`mls-legacy-core.json\` | the other way: the founder's ts-mls record opened by the core speaks, removes a member and speaks after it (\`cargo run --example mls_vectors -- legacy\`, committed once, passed through); \`pnpm build\` opens it with ts-mls — the other members read on, the removed one reads nothing after its removal |
| \`olm-core.json\` | the other way: a line the native core wrote (\`cargo run --example olm_vectors\` in \`core/\`, same layout), committed once — vodozemac takes its randomness from the system there, so the writer passes it through unchanged — and opened on every \`pnpm build\` by the same check as \`olm.json\`, with the web app's own functions |

| \`device-sync.json\` | own-device sync (3642k): channel id and key from the account secret, the AES-GCM envelope with its \`_bind\`, the sealed \`_dsack2\` receipt and the clear one, the pair room |
| \`p2p.json\` | the P2P line's ECDH layer (3642k): the \`ek\` JWK of offer/answer, the derived session key, the sealed \`id\` frame and a relay frame |
| \`p2p-frames.json\` | the P2P line's frames (N2 "P2P and calls"): the compact frame's packer and reader over JavaScript's edge cases (lone surrogates, BOM, base64 runs and padding, bad UTF-8, truncated and oversized lengths), the outer frame and the Olm types; which \`ek\` the ECDH layer takes and how it reads a text form (forgiving \`atob\`, \`TextDecoder\`); the LiveKit frame key (our key provider + livekit-client's own \`deriveKeys\`) and the mesh worker's frames (\`e2ee-worker.ts\` run as a worker) |
| \`p2p-signal.json\` | the P2P line's signaling shapes (N2 "P2P and calls", second part): the pair room's offer/answer with the \`ek\`, ICE, reoffer and the two blind relays — built, and every frame the line may be handed read (taken, refused with its reason, not the line's); the introduction's payload (capabilities, bundle, the name rule of 3207/2943, MLS key packages from a pool or the legacy one) and what is read from a peer's; a call signal's sealed text and an opened text read; the house call's SDP/ICE sealed under the sender's call key (\`{v,iv,ct}\`), opened (forgiving \`atob\`, \`TextDecoder\`), and the \`space_call_sdp\`/\`space_call_ice\` frames built and read |
| \`p2p-signal-core.json\` | the other way: SDP/ICE the core sealed under a house call key and frames it built (\`cargo run --example p2p_signal_vectors\`), opened with WebCrypto as the web did before and read with the app's readers |
| \`p2p-receive.json\` | the P2P line's receive rules (N2 "P2P and calls", third part; \`decryptForConn\`): which way a frame opens — binary Olm or Signal, the Olm text envelope (checked, its body read with the forgiving \`atob\`), the Signal text envelope, everything else as ECDH — or how it is refused; whether an ECDH frame may open on a line in each state (none after a Signal/Olm frame, only the introduction once a session stands) and its ciphertext as \`String()\` gives it; what an opened frame says (\`_st\`/\`_sp\`, the chat envelope \`sig\`); whole ECDH frames sealed, on another line, forged and replayed |
| \`p2p-receive-core.json\` | the other way: ECDH frames the core sealed on a line key and plaintexts it packed (\`cargo run --example p2p_receive_vectors\`), received with the app's own rule and line key |
| \`call-machine.json\` | the 1:1 call's state machine (N2 "P2P and calls", fourth part; \`call-manager.ts\`): scenarios of events — the person's, the peer's call signals, the media line's reports, deadlines that ran out, the manager's own setup steps finishing, stale ones included — each with the commands the machine gave and its view after it: caller and callee from start to end, glare, the ring confirmation and its fallback, the offer resend, the accept-pending cap, renegotiation and ICE restart, the reconnect grace, the connect watchdog, busy and doubled offers; written by the web's machine before the core took it over — the core (\`core/src/calls/one_to_one.rs\`) must give the same |
| \`space-call-machine.json\` | the house call's state machine (N2 "P2P and calls", fifth part; \`space-call-manager.ts\`): scenarios of events — the person's, the server's frames, the line opening, closing or timing out, the reconnect deadline, the manager's own steps finishing (keys out, offers made, the SFU connected or not, a move done) — each with the commands the machine gave and its view after it: join to leave, the roster with its keys and mesh offers, moderators and guests, the reconnect backoff, mesh ↔ SFU, the SFU lost mid-call and its move, stranded above the mesh cap, every other server frame, malformed rosters, steps that finish after the call ended; written by the web's machine before the core took it over — the core (\`core/src/calls/house.rs\`) must give the same |
| \`account.json\` | identity and proofs (3642k): device id, signatures in software and the WebAuthn \`WA1:\` hull, the account key chain and its succession, proof records, line proofs, the server frame MAC, pairing ack proofs, sender keys |
| \`pins.json\` | keys from codes and PINs (3642k): the short code seal, the EUDI recovery vault and its fingerprints, app-lock and reports PIN records, the Nest key half — at the app's real iteration counts |
| \`handover.json\` | a complete handover (card 0.132, 3642k): index, segments and parts with their digests, every value tag, a long string with a lone surrogate and a binary over the inline limit as parts, plus \`localStore\` |
| \`app-lock.json\` | the app lock and the device-loss locks (3642bj, card 2 2.8 and 2.8.6): the factor record \`aregoland_app_lock\` after every writer, the PIN check also against tampered records, the brake (\`aregoland_app_lock_failures\` and the session deadline on the monotonic clock), the short-PIN hint, the auto-lock settings, the locked flag, the recovery outcome, the device-loss switches with the last-contact stamp and the day-lock latch, stores that refuse a write; written by the web app's functions before they ran on the core — the core (\`core/src/cards/app/app_lock.rs\`) must give the same |
| \`<x>-core.json\` | the other way (3642k), for \`vault\`, \`nest\`, \`sealed-store\`, \`cloud\`, \`cross-owner\`, \`space\`, \`guardian\`, \`device-sync\`, \`p2p\`, \`p2p-signal\`, \`p2p-receive\`, \`account\`, \`pins\`: values sealed or signed by the core (\`cargo run --example <x>_vectors\` in \`core/\`, its randomness from the system, so written once and passed through), opened on every \`pnpm build\` with the web app's own functions |

| \`api.json\` | the signed server API (3642l): every signing scheme the server still accepts — canonical strings, session token, proof headers and query proof — as the app's own request signing writes them; the core (\`core/src/transport/api/\`) must build the same strings and requests |
| \`delivery-store.json\` | the delivery queue's stored forms (3642l): queue entries, the sending ledger and its folds, the resend spacing table, ended orders and the door's calls, scenario by scenario as the app's own queue writes them; the core's pipeline (\`core/src/transport/delivery/\`) must store the same bytes |
| \`device-sync-store.json\` | own-device sync's stored records (3642l): the outbox, tombstones and the future-timestamp clamp, as the app's own functions write them; the core's engine (\`core/src/transport/sync/\`) replays the steps and must store the same bytes |
| \`fsk.json\` | the age level (3642bf, card 2 2.5.1b): the house level sets, the stored record \`aregoland_fsk\` and the proven age after every writer step by step, the level that counts, the guardian rules, the catalogue and its gates at every level, the tile behind each screen; written by the web app's functions before they ran on the core — the core (\`core/src/cards/app/fsk.rs\`) must give the same |
| \`settings.json\` | the appearance and language settings (3642bg, card 0 0.1.2/0.1.92/0.30, card 2 2.4.2/2.4.42): \`aregoland_dark_mode\` and \`aregoland_theme\` after every \`saveTheme\` and what \`loadTheme\` reads from any stored text, the named themes \`aregoland_theme_profiles\` (old \`dark\` migration, broken rows, add, delete, a refusing store), the \`AT1\` share code both ways, \`themesEqual\`, the language list; written by the web app's functions before they ran on the core — the core (\`core/src/cards/app/settings.rs\`) must give the same |
| \`reports.json\` | reports and support (3642bi, card 0.1.104, card 2.3): the quick-report settings, the support tickets \`aregoland_support_tickets\` after every writer step by step (answers fetched over a stand-in server), the reading of the server's answers, the status rules, the send rules, the canonical form of a report and its fingerprint, the proof string, the media names in the zip, the founder's page reports; written by the web app's functions before they ran on the core — the core (\`core/src/cards/app/reports.rs\`) must give the same |
| \`diag.json\` | the diagnostics probes (3642bk, card 0, card 2.3.6): the switches \`aregoland_diag_<id>_enabled\` and the master switch, the ring of each probe \`aregoland_diag_<id>\` after every step (repeat collapse, cap, lazy load of broken or foreign rings, batched write, clear), the native push mirror and its watermark, the network probe's line (no query, a foreign host only as its kind), the shareable text in device time across a daylight-saving change (with the zone offset of every time used), the daily and the manual send; written by the web app's functions before they ran on the core — the core (\`core/src/cards/app/diag.rs\`) must give the same |
| \`notif.json\` | notifications (3642bh, card 0): the switches \`aregoland_notifications\` (defaults, the child's push default, JavaScript's spread over what is stored), what a notification shows \`aregoland_notif_content\` (caller name, the old two-switch form, the FSK-18 preview), the quiet hours own and guardian-set and whether they are on at a set of local times, the foreground gate \`decideNotif\`, a store that refuses writes, and a window table; written by the web app's functions before they ran on the core — the core (\`core/src/cards/app/notif.rs\`) must give the same |
| \`discover.json\` | the Discover categories (3642u, card 8 8.8/8.11): the default order, the cleaning of a stored list (unknown and repeated ids, appended categories, broken JSON, duplicate members, lone surrogates), the stored choice \`aregoland.discover.categories.v1.<deviceId>\` after every save and reset with and without an identity, on two devices and with a store that refuses, the default test, the screen gate over the levels (card 0's answer); written by the web app's functions before they ran on the core — the core (\`core/src/cards/discover/mod.rs\`) must give the same |
| \`money.json\` | the Geld area (3642v, card 9): the donation account, the EPC-QR transfer code \`buildEpcPayload\` writes (its exact bytes) over JavaScript's coercions, what \`parseEpcPayload\` reads from own, foreign and broken codes, \`isOwnDonationIban\`, the example price plans with the default and the best plan, \`formatEuro\` (de-DE euros), \`centsPerMonth\` and \`discountPercent\`; no store key (the area stores nothing); written by the web app's functions before they ran on the core — the core (\`core/src/cards/money/\`) must give the same |
| \`cooking.json\` | Kochen (3642aa, card 14, card 5 5.61): the cookbook \`aregoland_recipes\` and the meal plan \`aregoland_meal_plan\` after every writer step by step (stored texts JavaScript reads its own way, records that throw, a refusing store with shelf and nowhere), the name rules, Settings › Kochen \`aregoland_cooking_settings\` (defaults, normalising, load, update), shared meals on the receiver's side \`aregoland_meal_suggestions\` (author, account, stamps, newer replaces older, cap, JavaScript's sort order, decisions and the time blocks they lay), \`cleanMeals\`, \`buildMealSuggestion\`, the meals as time blocks; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cooking/\`) must give the same |
| \`diary.json\` | the diary (3642y, card 12): the entries \`aregoland_diary_entries\` after every writer step by step (save with title, name-only place, answers and the local day in the device's zone; delete; entries and removals from own devices, LWW; broken stored entries through the normaliser; a refusing store and its shelf) with what each step sends to the own devices, the look back and the mood week, the daily questions \`aregoland_diary_settings\`, the media wants \`aregoland_diary_media_wants\` (missing media asked for, answered with real bytes only, withdrawn), bytes from own devices and the own cloud, the orphan sweep, the restored kind of a DataURL, the sealed at-rest media record with its key; written by the web app's functions before they ran on the core — the core (\`core/src/cards/diary/\`) must give the same |
| \`dashboard.json\` | the start page (3642q, card 3): the tile prefs \`aregoland.dashboard.tiles.v1.<device>\` and the column count after every save/reset and what the loader reads from any stored text, the label rule, the tone and icon tables, the orphan-image sweep; the start screen \`aregoland_start_screen\` (boot decision with the gate's answers, landing read, own choice); the weather the mini display shows (locations, removal markers, active place after every writer, the device-sync value, parse and merge, the forecast cache read, header hours, view configuration, next hours, stale, today at the place); the first start (quarantine of an unreadable identity, the boot problem a failure names); written by the web app's functions before they ran on the core — the core (\`core/src/cards/dashboard/\`) must give the same |
| \`account-card.json\` | the account card's pairing guards and vault fingerprint (3642o, card 2 2.5.x): the ack nonces remembered per kind and target and every verdict of \`judgeAck\`/\`judgeJoinedId\`, \`ackProof\` over nonces \`atob\` reads loosely or refuses, the short pairing code and the anchor inbox step by step, reading an opened anchor, the compact device code (\`AG1d:\`/\`ADP1:\`), \`recoveryVaultFingerprint\`; written by the web app's functions before they ran on the core — the core (\`core/src/cards/account/\`) must give the same |
| \`world.json\` | the world's own data (3642t, card 7 7.16–7.25): the pots \`aregoland_world_filters\` / \`_lists\` / \`_seen\` / \`_settings\`, the seeding marker and the deletion notes after every step of \`world-storage.ts\` (shape check at the door, legacy tone migration, built-in lists, last-write-wins with deletion notes, the entry-by-entry list merge, the seen expiry, the UI wrappers, seeding, a refusing store) with each answer and the events fired; the age ceiling of \`world-content-source.ts\` (account cap, filter override, show search, counted shows, feed and single item at every level over the mock catalogue) and the three tables of \`world-mock-data.ts\`; written by the web app's functions before they ran on the core — the core (\`core/src/cards/world/\`) must give the same |
| \`world-view.json\` | what the world's content view shows of the loaded items (3642t second part, card 7 7.17–7.22): \`worldViewItems\` (the hard age barrier with JavaScript's coercion, hide seen, a list's content types, the four sort orders as V8's TimSort runs them with \`Date.parse\` / \`-\`) and \`itemsUpToCap\` (the recap when the ceiling sinks) over the mock catalogue, odd items and a long generated list, at every ceiling; written by the web app's functions before they ran on the core — the core (\`core/src/cards/world/content.rs\`) must give the same |
| \`link-safety.json\` | link safety (3642t second part, card 7 part \`links\`; 866/2941f): the switch \`aregoland_link_safety\` (read, write, sync apply, a refusing store), \`normalizeHost\` / \`parseHostLine\` (ASCII, Unicode look-alikes, brackets, ports, lengths), \`hostOfUrl\` with the browser's hostname, the hash field (each line's answer, the finished table or its SHA-256, lookups, odd tables), the overview \`aregoland_link_safety_lists\` (status with JavaScript's sums, age, stale) and the download/load/delete flow through a stand-in \`fetch\` and IndexedDB, with stored bytes and events; written by the web app's functions before they ran on the core — the core (\`core/src/cards/world/links.rs\`) must give the same |
| \`circle.json\` | the Kreis beside its groups (3642x, card 11 11.1/11.51, CEO 3642au): the „Neu“ record \`aregoland_kreis_news\` after every note, take and prune and what \`loadKreisNews\` reads from any stored text, the place being looked at, the area set and the events; the Kreis tile count over \`aregoland_chats\` (JavaScript's \`+\`, a hidden identity's group left out, the lists it throws on); whether a pair room holds a circle queue entry still being tried, and which rooms do (the resend wake); written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/\`) must give the same |
| \`passwords.json\` | the vault's password entries and their 2FA codes (3642z, card 13 13.1–13.5): \`aregoland_passwords\` after every writer (create, edit, delete, the Google transfer) with each answer and what is read back as text, reading any stored text (broken JSON, wrong rows, foreign members, lone surrogates), the shape check and the small rules, a refusing store, and the one-time codes (RFC 4226/6238, typed and refused base32 keys) from the extension's TypeScript copy; written by the web app's functions before they ran on the core — the core (\`core/src/cards/passwords/\`) must give the same |
| \`vault-cards.json\` | the vault's customer cards and tickets and its filters (3828b, card 13 13.10): \`aregoland_vault_cards\`, \`aregoland_vault_filters\` and the menu \`aregoland_vault_filter_menu\` after every writer with each answer and event, reading any stored text, the shape checks and code rules (barcode fit, QR bytes, real days and times), the list split on a fixed day, a refusing store; written by the web app's functions before they ran on the core — the core (\`core/src/cards/passwords/\`) must give the same |
| \`vault-keys.json\` | passkeys, the 2FA scanner's readers and the generator (3828c, card 13 13.3/13.4/13.11): \`aregoland_vault_passkeys\` after every writer, the shape check; \`otpauth://\` links read and built, Google's transfer and its collector; passwords from recorded random streams; written by the web app's functions before they ran on the core — the core must give the same |
| \`vault-wallet.json\` | wallet files and the autofill markers (3828d, card 13 13.7/13.10): one \`pass.json\` into a card or ticket with the local days the platform gave (Europe/Berlin), whole \`.pkpass\`/\`.pkpasses\` files with their bundles, the two markers after every step; written before the switch — the core must give the same |
| \`vault-feed.json\` | the vault devices' feed (3828e, card 13 13.8): the snapshot of stored vaults (no notes, no cards), the \`want\`-only gate, the vault devices as \`/identity/list\` declares them, an extension's pairing code and its browser; written before the switch — the core must give the same |
| \`cloud-index.json\` | the user cloud's metadata index and a folder's view mode (3642, card 10 „Cloud index local", 10.6, 10.1): the seven pots \`aregoland_cloud_index_*\` and the deletion notes after every step — reading, last-write-wins with the notes, removal final for folders/files/versions, the user writers that stamp \`updatedAt\` and what they hand to the sync engine, stored shapes the web code throws on, a refusing store — and the folder view mode (override, guess from the MIME mix, bookmark mode of the top folder); written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/\`) must give the same |
| \`cloud-queue.json\` | the Nest upload queue and the capture state (3835c, card 10 10.29): \`aregoland_nest_upload_queue\` after every step — enqueue, the target state machine the transport drives (resume id, an upload's end ok / full / rejected / interrupted, an own device over the mesh, an address no longer a holder), the waiting count and the „voll“ reports, stored shapes the code does not expect, a refusing store — and the photo backup's switch, folder and waiting list and the Nest auto-capture's switches and waiting list; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/queue.rs\`, \`capture.rs\`) must give the same |
| \`cloud-providers.json\` | the storage providers of the user cloud (3835h, card 10 10.31): the URL rules (scheme, home-network host, refused URL per provider, NextCloud's root, the URL field), the provider secrets (secret fields per provider — the house cloud's TypeScript copy is held equal by them —, a slot's and a wallet account's secret written, read, pruned, removed, incoming records against last-write-wins and the deletion notes), the backup cloud access (set, read, cleared, incoming, known to a removed device) and the wallet (create, list with folders and used bytes, edit, update, test stamp, quota, delete) — answers, events, what went to the sync engine and the stored keys; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/provider_url.rs\`, \`secrets.rs\`, \`access.rs\`, \`wallet.rs\`) must give the same |
| \`cloud-pkce.json\` | the Google Drive PKCE login's local rules (3835i, card 10 10.32): verifier, S256 challenge and state from the seeded randomness, the authorize URL, the redirect address (with the browser's parse), the pending login (own state only, once, 15 minutes, unreadable removed) and the PKCE accounts in the index (added, tokens updated, the list without tokens, still valid or to refresh, the test's stamp, revoked, deleted) with Google as a stand-in and what was sent to it; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/pkce.rs\`) must give the same |
| \`cloud-storage.json\` | the storage adapters' rules (3835j, card 10 10.33): S3 key and query encoding, Signature V4 of fixed requests, the config read from a provider config, the endpoint rules (plain http, path prefix), every request the S3 adapter sends (whole PUT with If-None-Match, GET, Range, HEAD, DELETE, multipart create/part/complete/abort) and every request the WebDAV/NextCloud adapter sends through the native door (parents first, Basic auth, key URL, HEAD with NextCloud's checksum), with the servers' answers as stand-ins and the browser's URL parse; the desktop slot binding; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/storage.rs\`) must give the same |
| \`cloud-nest-auth.json\` | signing in to the own Nest (3835k, card 10 10.34): the health call and what its answer means (signs for good, an old Nest asked again after 10 minutes, unreachable/not ok/unreadable → sign), the request signature with the clock offset of a 401 and its one repeat, the repeat after a dead line, the unreachable backoff (30 s doubling to 15 minutes, held calls, force, reset) with its two diagnostics lines; every request with its Authorization line, against stand-in Nests; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/nest_auth.rs\`) must give the same |
| \`cloud-nest-bulk.json\` | the Nest's pieces on the wire and its mesh chunks as the web path seals them — WebCrypto on the core's parameters (CEO 3835w: bulk AES stays on the platform, the formats in the core) — for sizes 0 to 64 KiB, and what the web path refuses to open (changed tag, byte or nonce, another piece's nonce, another key, cut short, a nonce of another length, broken base64) (3835k, card 10 10.34); the core seals the same inputs with the same nonces to the same bytes and refuses the same (\`core/tests/vectors_cloud_nest_bulk.rs\`) |
| \`cloud-nest-pieces.json\` | the Nest pieces' rules (3835l, card 10 10.35): whole uploads against a stand-in Nest (upload state and \`have\` bitmap, pieces sent, „voll“ with its numbers, the old whole-body way, finish and its verifying poll, a refused hash), the held proof (right, wrong, upper-case, not held), the partial windows' bitmap both ways and the sweep, the handover stamp, refusal line and signed string (the Nest's own too), the recovery vault, deposit memo and health; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/nest_pieces.rs\`) must give the same |
| \`cloud-nest-placements.json\` | the Nest placements and distribution (3835m, card 10 10.36): the placement map step by step (the own choice set, a no-op, a refused write, announced, incoming entries by last-write-wins with broken shapes, the own id, broken, older and equal stamps, pruned against the cluster's answer, a replaced device forgotten) with answers, change events, what went to the sync engine and the stored map; the send gate for readable and unreadable stored maps; placement, holders, targets and routing plans over a fixed map; written by the web app's functions before they ran on the core — the core (card 0 \`nest_gate.rs\`, card 10 \`nest_placements.rs\`) must give the same, except the gate for an unreadable map, which fails closed since 3835g |
| \`cloud-file-v3.json\` | the chunked file format \`WCv3\` (3835d, card 10 10.37, card 0.133) as the web path seals and opens it — WebCrypto on the core's head, nonces and layout — for files of 0 bytes to more than two 64 KiB chunks (on the uploading device and another own device, whole and as a stream), and what it refuses (cut at a chunk border or inside one, a byte or an empty chunk added, chunks swapped, a chunk of another file, a bit flipped in a chunk or the head, another chunk size); the core seals the same files with the same key, IVs and prefix to the same bytes and refuses the same (\`core/tests/vectors_cloud_file_v3.rs\`) |
| \`cloud-file-v3-core.json\` | the other way: \`WCv3\` files the core sealed (\`cargo run --example cloud_v3_vectors\`, chunk sizes 1 byte to 64 KiB, committed once), opened by the web app's \`decryptDownload\` on the uploading device and another own device |
| \`cloud-api-rules.json\` | \`cloud-api.ts\`'s index rules (3835ah, card 10 10.38) on a seeded index: the folder tree (effective parents with a cycle broken, a new folder and a move checked against an unknown parent, a cycle and the depth limit, a folder deleted with its subtree), a folder's files and the trash (tag filter, newest first, restore into a gone folder, purge, empty), tags as a difference, versions and retention (count, days), the statistics and the settings with their rate limits — each step's answer and the index pots after it; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/index_rules.rs\`) must give the same |
| \`cloud-backup-scope.json\` | the backup scope per tile and the backup run status (3835ai, card 10 10.39): the stored choice read in every shape (none, broken, the old per-category shape moved over, partial members, the Kreis photo switch that counts only once chosen), tiles set one after the other, the engine's questions per category and media kind; the status read in every shape, a timeline of runs (complete, partial, failed, thrown, not started, waiting for Wi-Fi), error causes and when the person is told; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/backup_rules.rs\`) must give the same |
| \`cloud-backup-keys.json\` | the backup engine's paths and versions (3835ax, card 10 10.40): package, element and chunked-element paths built and read back (base64url ids, change time, media kind, broken paths and ids), the two windows only the provider's stamp answers, the listing meta, the sealed note in a package (every shape) and the verdict on a package (no note, wrong place, an older stand), the ranking per category and of element candidates, a version's object paths; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/backup_keys.rs\`) must give the same |
| \`cloud-backup-collect.json\` | what a backup collects and what a restore may write back (3835ay, card 10 10.41): every category's keys and prefixes and the account anchors, the set this device backs up, collecting from a store (keys, keys under a prefix, nothing), which keys a package may carry and what a restore does with each (written, refused by the store, dropped: the account secret, rosters and age level, the anchors outside \`account\`, anything not backed up; an anchor already in place left alone), the local manifest from the upload state; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/backup_sources.rs\`) must give the same |
| \`cloud-backup-transfer.json\` | the backup's byte transfer to the own cloud (3835az, card 10 10.42): the listing read from ListObjectsV2 XML (entities, sizes as \`parseInt\` reads them, broken blocks, when the next page's token counts), every request on the wire from the outside (a listing over three pages, put, get and delete of a package, an empty key and keys to encode, a path prefix, refused status codes and their messages, a 404 on delete), which providers the transfer reaches, the refusals for an incomplete access and for WebDAV, which messages count as a network error, one signature; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/backup_transfer.rs\`) must give the same |
| \`cloud-backup-chunks.json\` | a large backup element in parts (3835bf, card 10 10.43): the part size and count for sizes up to where the size doubles and odd part sizes, the parts' paths from a manifest path (and the paths that are none), the object id, a part's sealed head and every way a part is refused, the manifest's checks (unreadable, version with its value, parts, size, item, device, version time) and the text an upload writes, an upload, a resumed and a paused upload and downloads (a swapped part, a short part) over a stand-in cloud with every object written and read; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/backup_chunks.rs\` on \`formats::cloud\`) must give the same |
| \`cloud-restore-answer.json\` | what the restore button says after a run (3835ap, card 10 10.44): 22 runs — nothing ran, all broke, complete, an older stand, nothing of an area, packages and elements, the account package, names the app does not know, every cause and one it does not know, leftovers in \`failed\`, an area with both answers, every tile in order; written by the web app's \`cloudRestoreAnswer\` before it ran on the core — the core (\`core/src/cards/cloud/restore_answer.rs\`) must give the same |
| \`cloud-offload.json\` | offload and previews (3835ak, card 10 10.45): extensions normalized and read off names, a folder's offload filter read from 13 stored shapes with its emptiness and which of eight files it takes, a device's clean-up plan, the preview store's answer for nine stored entries, when an opened preview companion is used, how much goes under storage pressure and the candidates coldest first; written by the web app's functions before they ran on the core — the core (\`core/src/cards/cloud/offload.rs\`) must give the same |
| \`media-holders.json\` | which own device holds which medium (3835bm, card 10 10.46): the bucket of twelve ids, this device noting and letting go with the stored text after every step (stamps after an own, a future and a broken one, refused ids, a broken or null store, no identity), 24 sibling buckets taken or refused (own bucket handed back, older and same stamp, every wrong shape, an id in the wrong bucket, too many ids, an extra member), removes (including names every object has), the holders of five ids against the roster, the pot's state and the reconcile plan; written by the web app's \`media-holders.ts\` before it ran on the core — the core (\`core/src/cards/cloud/holders.rs\`) must give the same |
| \`cloud-transfer.json\` | the resumable direct transfer (3835ao, card 10 10.47), seen from outside: nine chunk plans, 23 uploads with every call to a recording adapter and the stored progress after each (whole puts, fresh and resumed multipart, progress for another file, a stale or dead session, the de-duplicated paths, failures, an abort) and nine downloads (by range, a provider ignoring the range, whole, the integrity check); written by the web app's \`cloud-transfer-engine.ts\` before it ran on the core — the core (\`core/src/cards/cloud/transfer.rs\`) must give the same |
| \`desktop-relay.json\` | the relay to the „eigener PC" cloud folder (3835am, card 10 10.48): nine messages checked for their shape, the pieces of seven file sizes (an empty file one empty piece), the write allowance after the last piece for six sizes, nine offer hashes, and which „eigener PC" slots this device holds for eight folders and three devices from a small cloud index (a tree, a lone folder, a cycle, other providers, bound, unbound and empty bindings, a prefix trap); written by the web app's \`desktop-cloud-relay.ts\` before it ran on the core — the core (\`core/src/cards/cloud/desktop_relay.rs\`) must give the same |
| \`cross-owner-crypto.json\` | a copy sealed for one recipient device, PWv1 (3835an, card 10 10.50): six blobs for two recipients and three plaintexts opened by the right device and refused under another device id or key, four recipient keys and six blobs refused, three names sealed and read back, old plain names read as they are, the magic check and the plaintext size; written by the web app's \`cross-owner-crypto.ts\` with the vectors' deterministic keys and IVs before it ran on the core — the core (\`core/src/cards/cloud/cross_owner.rs\` on \`formats::cross_owner\`) must give the same, and the extension's stand-in opens every name |
| \`cross-owner-outbox.json\` | the delivery half of a copy sealed for one member (3835cb, card 10 10.51): 207 steps with the three stored texts after each — the outbox (enqueue, the same delivery again, the cap of 50, 30 days at and past the edge, a stamp in text, a recipient removed, remove, the status, broken, object and odd stores, a \`null\` member that throws), the received list (replays, the FIFO cap of 500, odd members), 98 offers (accept, replay, a sender that shares no house, too large at and past the limit, no own cloud, a transfer another device runs, the concurrency, 26 broken shapes with UTF-16 lengths, 50 files and 500 MiB a sender, stale, future and broken quota rows, the ring of 1000); the chunk checks, the overrun check, the plan, the waits, the file limit and the messages; written by the web app's \`cross-owner-delivery.ts\` before it ran on the core — the core (\`core/src/cards/cloud/cross_owner_outbox.rs\`) must give the same |
| \`house-proofs.json\` | the house cloud's signed forms (3835cp, card 10 10.52): the canonical value of twenty values (sorted keys, the proof field left out, numbers and strings as JSON writes them; half a surrogate pair in a member name, which the core refuses), a write proof over a whole record and 37 bent copies (each field, the binding, the 5-minute future edge on both sides, every link of the account key chain), the creator's proof for a file and a version and 20 copies, a delete proof with and without room and 25 copies, the drafts the app refuses to sign; a delegation grant, five drafts (caps, ttl), 18 checks and 13 usable windows; the founder's folder marker (eight stored texts), eleven policy drafts, 20 checks, twelve incoming lists, five combined lists (the cap of 500, restrictions first), ten forwarding answers and the founder's publishing steps; written by the web app's \`space-cloud-index-write-signature.ts\`, \`space-cloud-index-delete-signature.ts\`, \`space-cloud-delegation.ts\` and \`space-cloud-folder-share-policy.ts\` before they ran on the core — the core (\`core/src/cards/cloud/house_proofs.rs\`) must give the same |
| \`house-index.json\` | the house cloud's metadata index on one device (3835cq, card 10 10.53): 72 steps with the nine stores and the index's events after each — saving (last write wins at, before and after a stamp, the house boundary, a deletion note of the house and of the old form, broken and zoned stamps), removing (another house's id, an unknown id whose note stays), subfolders and a circle, attaching creation and write proofs, the own records still to sign, the deletion archive (one per record, 180 days, a broken time), pruning, backfilling, the own writes and removals, and the receive path with real rights in a house of founder, member, guest and stranger: a founder's file, a stranger's, a wrong envelope or house, an unknown kind, no proof, a guest roomless and on the settings, settings under another house's id, a file before its folder and the folder before its parent (put back, then all taken), the creator rule (credited to the signer, before the cutoff, with the creator's proof, a version under its file), removals without proof, by a guest, older than the record, of an id another house holds, stamped ahead, a snapshot with bent parts, a stranger's snapshot, requests; then the chain folders, reads, stamps, fits, kinds, the snapshot messages and their 300 000-character chunks, and the archive's cap; written by the web app's \`space-cloud-index-sync.ts\` before it ran on the core — the core (\`core/src/cards/cloud/house_index.rs\`) must give the same |
| \`house-keys.json\` | the house cloud's folder keys and delegation (3835cr, card 10 10.54): whether an arriving key generation is laid down (eight cases) and which is the latest (nine lists — an authority row before a member row, then the newest stamp in text order); the real cache in the env's IndexedDB through six steps; who receives a distribution, the 16 combinations of a new member's skips, five catch-up target lists, 24 verdicts on folder-key messages (founder, member, stranger, myself, wrong house or device, broken stamps, the 5-minute edge both sides, requests); keys really wrapped for this device by the founder, a member, a stranger and an admin; which grant is kept, its capabilities and recipients, whether the founder's choice admits a requester, whether a grant fits its message, 12 verdicts on delegation messages, nine stored choices and their save and clear; a real grant from the founder, a forged one, one of another house and an older one; written by the web app's \`space-cloud-folder-key-cache.ts\`, \`space-cloud-folder-key-sync.ts\`, \`space-cloud-delegation-cache.ts\`, \`-policy.ts\` and \`-sync.ts\` before they ran on the core — the core (\`core/src/cards/cloud/house_keys.rs\`) must give the same |
| \`house-secrets.json\` | the house cloud's provider secrets and bridges (3835cs, card 10 10.55): four slot ids, eight non-secret configs, six provider identities, eight chain plans (carried by account, by position, fresh, the desktop slot, dropped); the store and its deletion notes after each of 40 steps — setting (one millisecond after what lies here), reading, removing, pruning, capturing a chain; the bridges, founder devices and eligible requesters in seven situations; the revocation of stale bridges; secret records really wrapped for this device by the founder, its second device, a delegate, a member and a stranger, bent records, removals; written by the web app's \`space-cloud-folder-secret-sync.ts\` before it ran on the core — the core (\`core/src/cards/cloud/house_secrets.rs\`) must give the same |
| \`house-relay.json\` | the house cloud's member→bridge relay rules (3835dg, card 10 10.56): 24 upload keys, the transfer limits, 13 offers, 14 chunk numbers, 8 pieces, 7 chunk plans, 8 assemblies, full storages, the real folders and download rooms of a key on a seeded house index, this device's slots of a folder's chain on a seeded secret store, the other bridges in six situations, 13 message shapes — 134 cases, each with the core call; written by the web app's \`space-cloud-relay.ts\` (its rules gathered as \`relayRules\`) before it ran on the core — the core (\`core/src/cards/cloud/house_relay.rs\`) must give the same |
| \`house-api.json\` | the house cloud's API rules (3835ct, card 10 10.57): the views of folders, files, versions and delete requests and the records made from them, a new folder and a committed file, the folder and file lists with the tag filter, the trash, a file's tags and the tag edit, the folder tree (create depth, moves into itself or too deep, a cycle, what a delete takes along, which folders keep a file), the purge keys, referenced keys, the archived copy, the content hash binding, delete requests, the provider chain and its non-secret answer, „Eigener PC" slots, settings, a file's versions and retention, the storage key forms — 105 cases, each with the core call and the store snapshot it ran on; written by the web app's \`space-cloud-api.ts\` (its rules gathered as \`apiRules\`) before it ran on the core — the core (\`core/src/cards/cloud/house_api.rs\`) must give the same |
| \`house-crypto.json\` | the house cloud's crypto decisions (3835dp, card 10 10.58): 6 bindings (the AAD text, none when incomplete), 84 body cases (which form a body has from its first bytes and length, how an MLS body opens, a bound folder-key body, a markerless body with a cipher magic), 7 open paths, 6 plaintext sizes, 22 stored names read and checked, 4 written, 4 key ids, 6 folder chains — 161 cases, each with the core call; written by the web app's \`space-cloud-crypto.ts\` (its decisions gathered as \`cryptoRules\`) before it ran on the core — the core (\`core/src/cards/cloud/house_crypto.rs\`) must give the same; the sealing stays WebCrypto's |
| \`house-store.json\` | card 6's house store and the stores beside it (3901b, card 6, start module): 688 steps in nine scenarios with the stored texts and events after each — the houses \`aregoland_spaces\` (the loader over every older shape and each lift: posts and their web flag, channels, rooms from \`subrooms\`, reports, members with the old child flag, roles and custom role rights, features, the join requirement, the pay state, the succession fields gone; the save; the two migrations at load; the rules the loader shares), the „seen" reports and the own order, a house's appearance with the reader of an incoming one, the text color, look and look-off map, the list records (deleted ids, known-by), the house id binding its founder and the ids inside, a house's own emojis with the reader of an incoming list, the network helper's record; written by the web app's \`spaces-domain.ts\`, \`space-look.ts\`, \`space-text-color.ts\`, \`space-list-deleted.ts\`, \`space-list-known-by.ts\`, \`space-id.ts\`, \`space-custom-emojis.ts\`, \`space-helper.ts\` before they ran on the core — the core (\`core/src/cards/house/\`) must give the same |
| \`house-sync-audience.json\` | card 6's house sync audience (4007a, card 6 6.141, start module): 263 steps — who may hold what before a sync leaves this device (the roster, posts, channels, rooms with the org tree's sight, reports, a child's configs and whether a recipient may receive a child's data, with the guardians asked of the web) and what the authenticated sender of a received sync may change here (\`spaceSyncSenderAuthority\`/\`spaceSyncSenderMay\`); written by the web app's \`spaces-domain.ts\` before it ran on the core — the core (\`core/src/cards/house/sync/audience.rs\`) must give the same |
| \`house-sync-merges.json\` | card 6's house sync merges (4007a, card 6 6.141, start module): 560 steps — posts, reports, channels, channel activity, rooms with their cloud folder, the list deletion gate, the channels a sync removed and whether it leaves deletions open, with clamped far-future stamps and \`Date.parse\` on wire text asked of the web; written by \`spaces-domain.ts\` before it ran on the core — the core (\`core/src/cards/house/sync/merges.rs\`) must give the same |
| \`house-sync-payload.json\` | card 6's house sync payload (4090, card 6 6.141 part 2b payload, start module): 233 steps — the full state a sync carries (\`buildSyncPayload\`: the look and images, the roster rows with their pre-key bundles — the own device's offer and the account roster's asked of the web, at most 16, names of \`Object.prototype\` carrying nothing —, a child's reward awards and configs only to its audience, the removed members and role delegations only to a member, the conditional fields), the guest list a non-member of a listed house gets (\`guestSyncPayload\`, \`GUEST_SYNC_FIELDS\`), which of the two a recipient gets (\`syncPayloadForRecipient\`, \`spaceIsListed\`), one row's bundle field and the reader of an incoming attachment-storage pointer (\`sanitizeAttachmentCloudFolder\`), with this device's stores seeded; written by \`spaces-domain.ts\` before it ran on the core — the core (\`core/src/cards/house/sync/payload.rs\`) must give the same |
| \`house-sync-roster.json\` | card 6's house sync roster (4007a, card 6 6.141, start module): 267 steps — the member merge with what never comes from the line (proofs, bundles, child flag), the roster with tombstones, the founder and my own devices kept, the removed-member list with its cap, reward awards only, a member's devices narrowed; written by \`spaces-domain.ts\` before it ran on the core — the core (\`core/src/cards/house/sync/roster.rs\`) must give the same |
| \`large-stream.json\` | large-file streaming (3835aj, card 10 10.59): 32 running SHA-256 values of inputs around the block and padding edges and larger, fed whole, byte by byte and in uneven pieces, a spent hasher's two refusals; 145 range cases — how a player's \`Range\` header is read, which pieces cover a range, the service worker's head answer, the native shell's answer, one span's end; written by the web app's \`sha256-stream.ts\` (its own implementation) and \`space-download-stream.ts\` (its plans gathered as \`streamRules\`) before they ran on the core — the core (\`core/src/cards/cloud/stream.rs\`, byte face \`Sha256Stream\`) must give the same |
| \`people-contacts.json\` | the contact store \`aregoland_contacts\` (3882a, card 4): the loader (shapes, the device id or AL-ID as name healed once, the account key without certificate dropped, the own entry out), every writer step by step (own device, own account, tombstone, last write wins, the account key bound on first use and re-bound off a retired one with the keys asked for), the removal with the notes it takes, the distributor's upsert and removal, the nonce ledger \`aregoland_used_nonces\`; written by the web app's functions before they ran on the core — the core (\`core/src/cards/people/contacts.rs\`) must give the same |
| \`people-blocked.json\` | the block list \`aregoland_blocked\` and \`aregoland_blocked_labels\` (3882a, card 4): block, unblock, the label rule, the distributor's entries with and without a block time against an unblock's tombstone, stored texts JavaScript reads its own way (a stored text answers \`includes\` by searching in itself), the queue note of the server mirror; the core (\`blocked.rs\`) must give the same |
| \`people-categories.json\` | the contact categories and their stamps (3882a, card 4 4.3): the distributor's entries (last write wins, the unstamped backfill), removal, the known categories, stored shapes, a refusing store; the core (\`categories.rs\`) must give the same |
| \`people-notes.json\` | the own notes on contacts \`aregoland_contact_notes\` (3882a, card 4 4.22): merge, clear, delete, every stored shape (a primitive or \`null\` makes the code throw where it did), a refused write not read back; the core (\`notes.rs\`) must give the same |
| \`people-shares.json\` | incoming recommendations \`aregoland_contact_shares\` (3882a, card 4 4.29): add (the newest of a person wins), get, remove, stored shapes; the core (\`shares.rs\`) must give the same |
| \`people-bans.json\` | the server mirror's queue \`aregoland_contact_ban_pending\` (3882a, card 4 4.60) under the server's answers (2xx, final 4xx, 408/429/5xx, offline) with the requests sent, stored shapes, old and many wishes; the core (\`bans.rs\`) must give the same |
| \`people-sweep.json\` | the tombstone sweep (3882a, card 4): its mark (window, a mark in the future, \`Number()\` of odd texts), the second 404, heard recently (call, last seen), the last guardian kept, with the candidates the web gathered and the devices it asked; the core (\`sweep.rs\`) must give the same |
| \`people-requests.json\` | incoming contact requests \`aregoland_contact_requests\` and the declined marks (3882b, card 4 4.28): add (the newest of a sender wins, a profile's request its own entry), get by peer or entry id, remove, the entry id, the 30 days of a decline and its sweep, stored shapes, a refusing store; the core (\`core/src/cards/people/requests.rs\`) must give the same |
| \`people-policy.json\` | the switch „Kontakt-Anfragen von Unbekannten" (3882b, card 4 4.30): the default by card 0's level, set and push with the server's answers and the push mark, the fetch that keeps a local block or a pending push, the first sync's block, the mirrored default dropped once; the core (\`policy.rs\`) must give the same |
| \`people-resend.json\` | the timed resend's schedule (3882b, card 4 4.36): the gaps with their jitter, the rolling minute's budget, plans with new, due, held-back and stale entries and the random draws they take; the core (\`resend.rs\`) must give the same |
| \`people-outbox.json\` | the contact sender outbox \`aregoland_contact_outbox\` (3882b, card 4 4.36): queueing with the first stamps kept, the wake gap, the told mark, deadlines and a „no", restart, the cap (ended first), stored shapes; the pairing's record rules with the requests sent (what 2xx/429/408/4xx/5xx/offline do to a job, the drain at a connect, the answer and the pair room); the core (\`outbox.rs\`) must give the same |
| \`people-offers.json\` | the pairing evidence \`aregoland_pairing_offers\` (3882b, card 4 4.17): minted and redeemed code secrets, asked contacts per identity, the HMAC proof and the verdict (code proves its first prover only, asks per identity), adopting a profile's notes, stored shapes and caps; the core (\`offers.rs\`) must give the same |
| \`people-chat-list.json\` | the chat list \`aregoland_chats\` (3882c, card 4 4.74): save (the read-only filter, the moved and removed groups, the row's own clock label), the preview of an own, a mirrored and a back-filled message (only a missing row is laid, under the identity it belongs to), the unread counts and their total without hidden identities, removal, an identity's rows forgotten, the pending clears, the contact status, stored shapes; the core (\`core/src/cards/people/chats.rs\`) must give the same |
| \`people-chat-history.json\` | the chat histories \`aregoland_msg_<room>\` (3882c, card 4 4.76/4.77): the storable rooms, load, save with the cap of 500, the „already stands" check and the halving trim search on a full store (what stands, what goes to the own devices), clear, the list of rooms, statuses, the receipt from the history; the core (\`history.rs\`) must give the same |
| \`people-chat-marks.json\` | marked messages \`aregoland_message_marks_<room>\` and muted chats \`aregoland_muted_chats\` (3882c, card 4): set, clear, stored shapes, a refusing store; the core (\`marks.rs\`) must give the same |
| \`people-chat-time.json\` | the time a received message shows and where it goes (3882c, card 4, 3522bz): the send time read, clamped to the own now, the message before it and the eight days, the burst of one sender placed in send order; the core (\`time.rs\`) must give the same |
| \`people-chat-read.json\` | the read marks \`aregoland_chat_read\` (3882c, card 4 4.129): a mark written when something new was read, a mark from an own device lowering only what came after it (by id, else by time), never raising; the core (\`read.rs\`) must give the same |
| \`people-chat-mirror.json\` | the chat mirror's record side (3882c, card 4): a mirrored message taken once by id and not mirrored on, what is new to a history, the snapshot of the newest 50 per room without inline bytes and with its identity tag; the core (\`history.rs\`) must give the same |
| \`people-person-index.json\` | the person index (3882d, card 4 4.52): which device ids are ONE person, its canonical id and main devices — the shared device lists (in the proven mode only their attested part), the veto of a device that spoke itself, the contacts' certified account keys by the head of their succession (asked for), the server's family groups, the proven same-account pairs; odd lists and stored shapes; the core (\`core/src/cards/people/persons.rs\`) must give the same |
| \`people-person-purge.json\` | what a person purge takes (3882d, card 4 4.119): the target ids (proven devices only, the extra ones, never the empty id), the two child pots cleared per id (prototype names, odd stored shapes, a refusing store), the traces the removal note's pot holds (1:1 rows and call log lines, the latest per person); the core (\`persons.rs\`) must give the same |
| \`people-menschen-tabs.json\` | the Menschen tabs \`aregoland_menschen_tabs\` and the open tab (3882x, card 4 4.3): loading with old shapes repaired (a kind that no longer exists falls away, the fixed tab first), saving, a refusing store, and the tab filter (a waiting row in every tab, categories, kinds, a gone house); the core (\`core/src/cards/people/menschen.rs\`) must give the same |
| \`people-menschen-settings.json\` | the per-group list settings \`aregoland_group_settings\` (read past the shelf, moved with a group), the per-house settings \`aregoland_room_floating\` (an old „all" without its mark is no choice, 873i) and the stranger rule \`aregoland_unknown_policy\` with its first-sync rule (3882x, card 4 4.6–4.8, 4.12); stored shapes and a refusing store; the core (\`menschen.rs\`) must give the same |
| \`people-menschen-gates.json\` | who is an unknown sender (a direct contact or a PROVEN further device of one, a further own identity's own contacts) and the four gates over it — packets, requests, a stranger's call, an incoming call (3882x, card 4 4.12, 1650/550q/2952jn); which steps needed the person inputs or card 2's self-unlock; the core (\`menschen.rs\`) must give the same |
| \`people-menschen-list.json\` | the Menschen list (3882x, card 4 4.1/4.2): chats, calls, contacts, shared profiles, children's names, own nicknames, deleted accounts, requests, recommendations, open shares, categories, houses, the name safety net, blocked, own devices, hidden identities, one row per PROVEN person; what was asked back (names, request names, previews, hidden rows); the core (\`core/src/cards/people/menschen_list.rs\`) must give the same |
| \`people-family-guardians.json\` | the witnessed guardian anchors \`aregoland_guardian_anchors\` (3882z, card 4 4.78/4.105: a permission read past the shelf, grows only, removed only for a link that never came about), the replay ledger \`aregoland_guardian_grant_ledger\` (4.9, 835: older is a replay, the same passes, unreadable proves nothing, no ledger no admission) with its subject names, the notify tier over the stricter of two levels; stored shapes and a refusing store; the core (\`core/src/cards/people/family.rs\`) must give the same |
| \`people-family-children.json\` | the guardian's children cache \`aregoland_linked_children\` and child profiles \`aregoland_child_profiles\` (3882z, card 4 4.9): the server list merged with names kept (never the device id), profiles written and merged last-write-wins (held on the shelf counts), names re-applied, one entry per child person, the name a guardian gave, with card 11's alias lists and the shared profiles handed in; the core (\`family.rs\`) must give the same |
| \`circle-group-members.json\` | the circle's member lists \`aregoland_group_members\` (3893a, card 11 11.54): the loader over every stored shape (the old \`admin\` read as \`member\`), the gated write (an id that moved away or that I removed comes back only through a list that still stands; my name in a list I own only while every member may see it; the sync stamp lifted on the meta), add, remove, delete, the founding list, the mirror of a wire list (roles from the verdict, the old kind's sender rule, me always in it) and the readers the receivers ask (any group, a roster name, the vouched co-member, group traffic), with the web's answers handed in; the core (\`core/src/cards/circle/groups.rs\`) must give the same |
| \`circle-group-meta.json\` | the group meta \`aregoland_group_meta\` and its founder binding (3893a, card 11 11.54): the latch over a rebuild (the stamp only grows, a future stamp counts as none, a proof about another group or older than the kept one replaces nothing, the handover chain only grows, the arrival is written once), the end of my membership carried, a checked proof remembered, the handed-over owners, the delete; the core (\`groups.rs\`) must give the same |
| \`circle-group-sync.json\` | a group between my own devices, pot \`group\` (3893a, card 11 11.54): what travels (meta and members, the stamp), an incoming state (shape, moved-away ids, the level's „not yet“, last-write-wins, the latch with the claimed stamp dropped) and a removal; the core (\`groups.rs\`) must give the same |
| \`circle-family-rewards.json\` | the family points ledger \`aregoland_family_rewards\` (3893b, card 11 11.55): the loader over every stored shape, the receive hardening (id bound to the child, the day's form, a point is always 1, the title cut), the union insert (first awarder and child stand, a newer stamp replaces, a future stamp is clamped), the minting on a confirmed task (only for my child, once per task, occurrence and child), the balance and the day streak over a child's aliases; the core (\`core/src/cards/circle/family.rs\`) must give the same |
| \`circle-family-move.json\` | the old family group's move into a normal group (3893b, card 11 11.55): the legacy records made into groups (only mine, owner the creator, names as sent, the level's „not yet“ deferring), the family mark taken off the stored cards, the once-only marker; the core (\`family.rs\`) must give the same |
| \`day.json\` | card 5's occurrence model (card 5 part 1; 5.4.4, 5.5, 5.5.1, 5.25, 5.26, 5.40): \`rrule.ts\` (parse, build, the form check, trim before an occurrence, the expansion over every FREQ/INTERVAL/COUNT/UNTIL/BYDAY/BYMONTHDAY/BYMONTH/BYSETPOS/WKST with exdates and JavaScript's own readings, the next occurrence, the label's i18n keys), \`rrule-split.ts\` (part editing, sameRRule, occurrences before, anchors moved, the split and trimmed series records with member order and members holding \`undefined\`) and \`event-span.ts\` (minutes, local calendar days across the clock change, spans, day pieces with series and skipped days, skip-day moves, display copies); each case the part, question and argument text the adapter sends (\`day-core.ts\`) and the answer text; written by the web app's functions before they ran on the core — the core (\`core/src/cards/day/\`) must give the same |
| \`day-store.json\` | card 5's event store and day frame (3897a; 5.1–5.4, 5.27, 5.59, 5.66, 5.71, 1080b, 1740, 2076, 3634, 2840): the own appointments \`aregoland_calendar_events\` (the loader with the old single reminder lifted, the strict loader, the writer, a refused write read from the shelf, a received RSVP bound to the invitees the line proves — first the invitees named, then the proofs), the labels \`aregoland_calendar_labels\`, the counter-proposal inbox \`aregoland_calendar_alt_proposals_inbox\` (past the shelf, add with merge, resolve) and whether a proposal applies, Settings → Alltag \`aregoland_day_layout\` (defaults with the old collapse key, the normaliser over any value, card states and moves, the task form's cards, the cooking switch), the „Tage" view \`aregoland_calendar_days_config\` and the widget filter \`aregoland_day_widget_filter\`, the rolling days, the cancelled appointment's entry, the probe's count lines, the weekday summary; each step the part, question and argument text the adapter sends (\`day-core.ts\`), the answer text, the web's events and the stored texts and shelf after; written by the web app's functions before they ran on the core — the core (\`core/src/cards/day/\`) must give the same |
| \`day-tasks.json\` | card 5's tasks (3897b; 5.34, 5.40, 5.49, 5.50, 5.57, 5.59, 1086a, 1108c, 1155a, 805, 803, 3300c, 3300n): \`aregoland_tasks\` and \`aregoland_task_lists\` — the loader (old completion lists and single triggers lifted, an unreadable store put aside under \`…_corrupt\`, a refused write read from the shelf), every writer step by step (add with the one-level rule — first without its id —, update incl. on an occurrence, remove with its sub-tasks, the five occurrence writers of a series with their per-date stamps, done/undone/snooze/call off/reopen with the cascades and the trigger stamp, a shared task's call-off mark, the lists), and the rules the views read (triggers, visibility and since when, the escalating priority, the completion count, whether an appointment is past, the card's cap, done tasks as calendar entries); each step the adapter's call with what the platform answers (local instants of wall-clock times, local days and \`Date.parse\` of stamps), the web answer, change events, hand-overs to the own devices in order, notices and the stored texts after; written by the web app's functions before they ran on the core — the core (\`core/src/cards/day/tasks.rs\`) must give the same |
| \`day-task-members.json\` | a shared task's members and approvals (3897q; 5.60, 5.66, 1108d, 1967a/f, 2944 e4/e5/e6/e9, 11.24): which member entry is mine (account-wide over the own devices), a member's state on a day, whether the content belongs to someone else; my own status task-wide and per occurrence of a series (a withdrawn report); a member's status that arrives (the answering person's entries proven on the line, last write wins per entry and per occurrence, joining only from the task's list); reporting a done approval task, a report that arrives, the creator's decision stamped after the member's clock, a decision that arrives (only from the creator's account, read from the line); each step the adapter's call with the own device ids, what the platform answers (\`Date.parse\` of stamps, whether a device is proven to be the line's person), the web answer, change events, hand-overs to the own devices and the stored texts after; written by the web app's \`tasks.ts\` before it ran on the core — the core (\`core/src/cards/day/members.rs\`) must give the same |
| \`day-task-received.json\` | what other members send into card 5's task store (3897r; 5.41, 5.60, 817b, 817g, 1967f, 2944 e5/e7/e8, 3005, 3005x, P16): the received per-occurrence marks put to their form, who owns a task; a task invite — first receipt with my entry account-wide, a task deleted here (only a re-invite that saw the deletion brings it back), a kept private copy, an approval task (no done or report from anyone but the creator's account, the duty never stripped), an established task (only the creator's account says who is in and what it says, my ticks and anchors stay mine); a withdrawal (only from the creator's account on the line), keeping or deleting a withdrawn task, a member's leave (the person, every entry); the lists — the owner, a withdrawal, keeping or deleting it with its items, the members (who left the list leaves its items), a list invite with its items (title and members only from the stored owner's account); each step the adapter's call with the own device ids and the deletion notes it reads, what the platform answers (\`Date.parse\` of stamps, whether a device is proven to be the line's person), the web answer, change events, hand-overs to the own devices in order, the stored texts and the deletion notes after; written by the web app's \`tasks.ts\` before it ran on the core — the core (\`core/src/cards/day/received.rs\`) must give the same |
| \`day-task-rewards.json\` | card 5's task rewards (3897ad; 5.60, 2944d #22, 2944q/z, 1979f, 3300c): the settings \`aregoland_reward_config\` — reading every stored shape (named examples always canonical, a custom scheme clamped), saving and a value from an own device (the frozen weeks merged, never lost); the frozen weeks — cleaning what arrives (only Mondays, counts bounded, the same week from two devices merged), folding past 520 weeks into one sum, merging two states; a guardian's value — read strictly (no unknown field, no ledger, nothing clamped, at most 512 characters), its payload, the child's current value, applying it (the child's weeks stay); the activity per day from my own done tasks, the Monday of a day as \`Date.UTC\` reads it, the points, bonus and streak, settling the past weeks; each step the adapter's call with the own device ids, what the platform answers (the local day of a stamp), the web answer, the change events and the stored text after; written by the web app's \`task-rewards.ts\` before it ran on the core — the core (\`core/src/cards/day/rewards.rs\`) must give the same |
| \`day-shopping.json\` | card 5's shopping list, its own store (3897c; 5.61, 5.62, 794, 807, 1409e, 2945 step-f #4, 3300b, 3301 H5c, 0.1.106): the items and the pantry per scope (the page's list and a profile's) read over every stored shape, the scopes that have a list; the merges — „bought" marks per person, an item (scalar fields last-write-wins, ticks united, a manual item stays deleted, \`clearedAt\` only forward), the latest change over every anchor; the writers — a manual item, editing, deleting as a tombstone (at most 300 kept), a person's tick (its anchor strictly after the last one), clearing the bought ones, the pantry; the meal plan's projection and its reconcile (my own rows only, a cleared row back only for a later meal, an empty plan never clears); each step the adapter's call with my device id in that list, a new id, the meal plan, the recipes and today, the web answer, change events, hand-overs to the own devices in order, announcements to the household and the stored texts after; written by the web app's \`shopping-list.ts\` before it ran on the core — the core (\`core/src/cards/day/shopping.rs\`) must give the same |
| \`day-shopping-household.json\` | the shopping list's household side (3897an/4020; 5.62, 864, 1409e, 2944f #1, 2945 step-i, 3301 H5c, P16): the roster \`aregoland_shopping_members\` per scope read, the active members, whether it is shared, the recipients; the merge (per device the newer entry, a leave stays a tombstone), adding a person (the stamp strictly over a tombstone, me ensured) and removing one (announced to the roster from before); the payload; whether a sender belongs to the household (account-wide in my roster, never one I removed, the bootstrap only while I have none and only with me in the arriving roster); a received household packet (only items and members whole in shape, a removed member not revived, a recipe row merged per field, a tombstone without a row of mine skipped); the pending outbox per line (the newest version only, taken out only if it still holds what was sent); the device-sync pots' apply (the page's item pot, the identity-tagged pots of a profile's list); each step the adapter's call with my device id and name in that list, the platform's answers, the web answer, events, hand-overs, announcements and the stored texts after; written by the web app's \`shopping-list.ts\` before it ran on the core — the core (\`core/src/cards/day/household.rs\`) must give the same |
| \`account-identity.json\` | the account card's identity record (3642, card 2 part 2): \`loadIdentity\` over every shape the key holds (legacy lift, stub, device id as a name, \`isMainDevice\`, member order), \`createIdentity\`, the guardian fields, the display name, AL-ID, own device name and EUDI anchor, the main-device election and its cached choice, \`resolveCloudDeviceMode\`, linking this device and the staged link — every step with its answer, events and stored strings; written by the web app's functions before they ran on the core — the core (\`core/src/cards/account/identity.rs\`) must give the same |
| \`account-identity-readers.json\` | the readers and writers of the stored identity outside identity.ts (3906a, card 2 rest part 1): the child lock's stored child flag and the house call's child limit, the raw own device id (media holders, media reduce consent, room tasks, child device aliases, contact roster), the name a shared profile carries, the own profile's display name on the wire (read, taken from a received profile, cleared with „Profildaten löschen"), the child state the server gives back (anchored guardians only), the header avatar's initials, the demo child's guardians — over every shape the key holds, with answers, events and stored strings; written by the web functions before they ran on the core (\`core/src/cards/account/identity.rs\`) |
| \`account-child-link.json\` | the child-link code (3906b, card 2 rest part 2): the payload \`AG1k:<guardian id>.<one-time part>\` a guardian shows, its reader over every scanned or typed form (stamp and both halves in any case, the id canons, the 96-bit width, old codes without a part refused, other stamps, white space, Unicode look-alikes and growing case mappings, lone surrogates, over-long input), the one-time part's shape and the string the child signs — written by the web functions before they ran on the core (\`core/src/cards/account/child_link.rs\`) |
| \`account-roster.json\` | the own account's device list (3906c, card 2 rest part 3): reading it past the catch-up shelf over every shape the key holds, this device's own entry (re-stamped only on a real change), a received entry (the future stamp, the two lanes core and profile, kept certificates and bundle, the own profile and name following a rename), the own profile with its numbered name suggestion, renaming, a name given by an entitled other, forgetting, a proven pairing, pruning against the registry, counting, the strictly rising share stamp — every step with its answer, events and stored strings, received entries and keys also as their wire text; written by the web functions before they ran on the core (\`core/src/cards/account/roster.rs\`) |
| \`account-rosters.json\` | the roster shared with contacts (3906p, card 2 rest part 3b): the signed forms (roster, profiles, the names given to a peer's devices, the attestation) and the attestable devices over ordered, odd and missing members, the signature cache per version, the names given to a contact's devices, the contacts' rosters (the gate, last writer wins, a real attestation stored, upgraded, replayed, of a foreign sender, checked again at start and dropped by an unsigned newer version, newer profiles kept, removal, the readers over stored shapes) — every step with its answer, events and stored strings and its input as wire text; written by the web functions before they ran on the core (\`core/src/cards/account/rosters.rs\`) |
| \`account-signatures.json\` | the joined key's proof of a device pairing (1989y) and the WebAuthn hull's DER signature (3906d, 3642ag item 7): a software key's proof, a foreign key's, replays for another pairing, broken proofs and keys, and one WebAuthn assertion in six DER spellings of the same value — only the minimal one reads (strict DER); signatures made once with WebCrypto and fixed in the writer; written by the web functions (\`joinedKeyHolds\`, \`verifyAnyIdentitySignature\`); the core (\`core/src/cards/account/pairing.rs\`, \`signature.rs\`, \`formats::account\`) gives the same |
| \`account-key.json\` | the account key's stored record and its rules (3906e): the record over every shape (only well-formed successions, the last 16), the retired keys' private halves (one per public key, the last 16), the fresh-pairing marker, which two keys are the same identity, the convergence rule (oldest wins, a tie by the public key; a changed, retired or settled key takes no foreign one), the guard after the awaits, the chain kept on the same key and the union, the derived secret (HKDF-SHA-256), and the flows that write (merge over the pot, adopt from the issuer, rotate, make the first key); four key pairs and four successions made once with WebCrypto and fixed in the writer; written by the web functions (\`account-key.ts\`); the core (\`core/src/cards/account/account_key.rs\`) gives the same |
| \`account-key-lineage.json\` | the account key's succession graph (3906ae, card 2 rest part 5b): a succession's shape and its check (forged, swapped, replayed with another time or kind, a foreign successor, keys WebCrypto refuses for \`verify\` — \`key_ops\`, \`use\`, \`alg\`, \`d\` — each before the session's memo knows the statement), the carried chain, a key's fingerprint, the stored record \`aregoland_account_key_lineage\` over every shape (the first version's list checked and taken under \`legacy\`; version 2's origins with the edge filter, the 32 edges, JavaScript's member order, \`__proto__\`), absorbing under an origin (only checked statements, the last 16, nothing without an origin, a full part giving way only for an edge held elsewhere, a flood that locks only its own part) with the page's event, the verdicts (retired, all six against a pin, accepted ones, converged predecessors, ambiguous, contested, a walk past 64 keys) and the two synchronous readers; keys and successions made in the run with the seeded WebCrypto; written by the web functions (\`account-key-lineage.ts\`); the core (\`core/src/cards/account/lineage.rs\`) gives the same |
| \`account-key-cert.json\` | the account key's certificate and device binding (3995a, card 2 rest part 5c): the stored records \`aregoland_account_key_cert\` and \`aregoland_account_device_binding\` over every shape, each valid only for the current account key (the binding also only for the current device id); making both and the two payloads; the chain device id → device key → account key → payload with and without the retirement question, the certificate alone, the acting device's certificate through a converged predecessor, the own certificate for an actor's proof — each against forged, swapped, replayed, foreign and over-long input, keys WebCrypto refuses, a short id, an id that is no text, a retired and a contested key; the pairing payload's anchor, carried and proven; signatures made in the run with the seeded WebCrypto (making them stays on the web); written by the web functions (\`account-key-cert.ts\`) before they ran on the core; the core (\`core/src/cards/account/cert.rs\`) gives the same |
| \`account-founder.json\` | the founder key rules (3995b, card 2 rest part 5d): which devices are a house founder's (\`founderDeviceIds\`), whether a sender is (\`isFounderSender\`), whether this device is (\`isFounderDevice\`) and which acts (\`actingDeviceOf\`) over every shape of a house, its member entries and device proofs; the sibling persona (only a listed device, only while the proof names the account key this device holds); the founder records under a retired account key; our approval of a founder hand-over — its canonical form over every value, the check against a key pair made in the run and against the shipped keys (forged, another house or founders, broken input); written by the web functions (\`founder-acting.ts\`, \`founder-signing.ts\`, \`founder-record-currency.ts\`, \`founder-transfer-approval.ts\`) before they ran on the core; the core (\`core/src/cards/account/founder.rs\`) gives the same |
| \`account-secret.json\` | the account secret, its rotation, the proof fingerprint and the whoami readers (3996a, card 2 rest part 6): the stored secret with its read grace (\`_prev\`, \`_prev_at\`: a missing, broken or future stamp set to now, 14 days, cleared) and the rotation's guard after every step; the rotation handshake between five real devices (one store each, swapped in) — the remover's pending list, the four \`_dsrot\` frames each side sends, the sealed inner record, the tape of what the web signed and sealed, and every refusal (forged, replayed, foreign, unlinked, over-long, broken); the proof fingerprint record over every shape, the replacement rule with real reveals, the own proof adopted and renewed, a pairing anchor's record, the verdicts; the whoami readers over every answer shape; written by the web functions (\`account-secret.ts\`, \`account-secret-rotation.ts\`, \`account-proof-fp.ts\`, \`account-truth.ts\`) before they ran on the core; the core (\`core/src/cards/account/{secret,rotation,proof_fp,truth}.rs\`) gives the same |
| \`account-sync.json\` | the own-device sync's records beside the outbox (3996b, card 2 rest part 7): the known own devices \`aregoland_device_sync_known_devices\` read from every shape and brought to the registry's answer (only one listing this device counts, separated profiles left out); the replay memory \`aregoland_device_sync_seen\` (\`[id, ob, sealed, at]\` rows, the 2,000 cap, newest last) and the sealed-receipt peers (64); the proven decrypt failures \`aregoland_device_sync_broken\` (three in a row, the one-minute touch brake, healing, the summary, pruning against the registry, clearing); the deletion notes' batch \`markTombstones\` (4030) beside the single note; written by the web code (\`device-sync.ts\`, the manager's own methods driven directly, \`device-sync-tombstones.ts\`) before it ran on the core; the core (\`core/src/cards/account/sync.rs\` over \`transport/sync/{memory,tombstones}.rs\`) gives the same; the deletion notes and the future clamp of \`device-sync-store.json\` are replayed through the same card face |
| \`account-outbox.json\` | the own-device sync's outbox between two writes (3996d, card 2 rest part 7b): the first change into an empty outbox written at once, later ones waiting in memory (3718) until the timer or the page going away, every read seeing the waiting list, a store emptied or rewritten from outside while a write waits winning, the parse cache (3660), transient events, the dedupe key, the 200 cap, removal and broken stored lists — after every step the answer, the stored text as it stands (not flushed), the number of writes and whether a timer was armed; written by the web's \`device-sync-outbox.ts\` before it ran on the core; the core (\`core/src/cards/account/sync.rs\` over \`transport/sync/outbox.rs\`) gives the same, and replays \`device-sync-store.json\`'s flushed outbox steps through the same card face |
| \`circle-areas.json\` | two Kreis area stores whose records travel from member to member (card 11 11.18/11.19, 2950c): the Pinnwand \`aregoland_pinboard\` and „Wer bringt was“ \`aregoland_bring_lists\` after every writer step by step — own entries and lists, removal marks, received records with the author or sender bound to the line and the group, records from own devices, LWW over stamps read as milliseconds (other forms than \`toISOString\` too), who may change which field and item, the wire limits, the cap with its removal marks first, JavaScript's sort order, the refused/covered questions, a group's local clean-up and move, stored texts that make the code throw, a refusing store with shelf and nowhere; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/\`) must give the same |
| \`circle-poll.json\` | the Kreis polls \`aregoland_polls\` (card 11 11.21, 2950c/2950x; 3956c): every writer step by step (own polls with trimmed options, votes in single and multiple choice, a closed poll still written as it is, removal marks), polls from members with the creator rule (a new poll and its meta and removal only from the creator's account, only the sender's own vote, no group change by id), polls from own devices, the per-voter merge (LWW in milliseconds, union by voter), votes fitted to the poll (known options once, single choice one, none after the deadline), the wire limits, the cap with removal marks first, the readers' sort order, refused / waits for the creator / closed, a group's clean-up and move, stored texts that make the code throw, a refusing store, stamps in other forms — every step with its answer, events and stored strings; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/poll.rs\`) must give the same |
| \`circle-food.json\` | the Kreis food offers \`aregoland_food_offers\` (card 11 0.1.107 „Essen“, 3956d/4002): every writer step by step (offers and sent recipes, changes by the author with „Ich koche“ set or released, „Ich koch's“ / „doch nicht“, „Ich ess mit“ on and off, removal marks), offers from members with the author rule (a new offer only from its author's account, title/day/recipe/removal only from the author, the cook taken only for oneself and released only by the cook or the author, only the sender's own eat mark, no group change by id), offers from own devices, the per-field and per-eater merge (LWW in milliseconds), the cleaning of a recipe and of the eaters, the wire limits, the cap with removal marks first, the readers' order (by day, „Ohne Tag“ last, then newest), refused / waits for the author, a group's clean-up and move, stored texts that make the code throw, a refusing store, stamps in other forms — every step with its answer, events and stored strings; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/food.rs\`) must give the same |
| \`spaces-timetable.json\` | the house timetable \`aregoland_timetable_entries\` (Spaces 6.40, 214b; 4003): every writer step by step (a new lesson with the id and stamp spread over the caller's members, a patch that clears what it sets to \`undefined\` but never moves the id or the house (4003c), a removal that writes when nothing went, saving as handed in), the house sync's full replacement of one house's lessons (the other houses' lessons stay, incoming lessons of another house go, the lessons newly cancelled or substituted against a known one, an id stored twice, ids that are no strings, a house id that is no non-empty string — refused, 4003c), the readers by house, weekday and day (the weekend without a read, an unreadable day), stored texts \`JSON.parse\` reads in its own way and the TypeErrors that follow, garbage and non-array incoming lists, over-long members dropped and more than 500 lessons of a house refused (4003c), a refusing store whose shelf the loader reads past — every step with its answer and stored strings; written by the web app's functions, since 4003c through the adapters over the core (the bounds change behaviour on purpose) — the core (\`core/src/cards/circle/timetable.rs\`) must give the same |
| \`circle-switches.json\` | the Kreis area switches (card 11 11.17, 757/2950c/3329at/3382ap; 4005): the shared record \`aregoland_group_area_config\` after one switch and the whole set (canonical order, unknown areas dropped), a received state (last writer wins in milliseconds, the stamp rule of 2950c with stamps in other forms, \`setBy\` = the bound sender), the owner gate over the member list (the owner, the owner's proven other device, a stored \`admin\`, a list the code throws on) and the state on a group packet's meta; my hiding \`aregoland_group_area_hidden\` and order \`aregoland_group_area_order\`, what a group card shows; the pending outbox per line; a group's clean-up and move; stored texts, ids named like members of \`Object.prototype\`, a refusing store — every step with its answer, change events, the notes to my other devices and the pot's state; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/switches.rs\`) must give the same |
| \`circle-moment-records.json\` | the moments' records of this device (card 11 11.8, 4000a): „Ausgeblendet" \`aregoland_moments_hidden\`, „An diesem Tag" with its never-show list, the six switches of the moments, „Nur bei dir" \`aregoland_moments_labels\` (tags, albums as named tags, people, capture time and place of a new moment), „Momente aufbewahren" \`aregoland_moments_keep_rule\` with the due originals and the announced round as the moments database's flag holds it, the cold archive's stamp and restore, a restored medium's kind and which medium goes up — every writer step by step, stored texts of other versions and broken ones, callers' values that make the code throw, a refusing store (shelf and nowhere), stamps in other forms — every step with its answer, events and stored strings; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/moment_view.rs\`, \`moment_labels.rs\`, \`moment_keep.rs\`) must give the same |
| \`circle-moment-feed.json\` | the moments' feed store (card 11 11.8/11.27, 4000b): the feed \`aregoland_moments\` with its recipient table \`aregoland_moments_recipients\` (a list kept once, a taken key, a missing list), cap and fair warm choice with the move into the cold archive, the tombstones \`aregoland_moments_removed\` (author tombstones, expiry, cap, names of \`Object.prototype\`), the queue of every line \`aregoland_moments_pending_<room>\` (slots, cap, revoke, exact-entry clearing and ending), the readers, the moderation rule over the author's list and the own mirror, the own writers (new moment, heart, comment, withdrawal, a group's moments on exit and move, derived and late-vetted groups) — stored texts of other versions and broken ones, callers' values that make the code throw, a refusing store — every step with its answer, events and stored strings; \`proven\` the account answers, \`drawn\` the ids the web drew; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/moment_feed.rs\`) must give the same |
| \`circle-moment-receipt.json\` | what other members send to the moments (card 11 11.8/11.27, 4000c): the receipt door (shape and caps, the sender bound to the author, addressed to me, the tombstone, the positive list, the claimed group vetted or kept, a known sender, the author's moderators, only the sender's own hearts and comments, a held medium and the small version), the merge into the feed (LWW, the unions, the group kept, the removal line surviving, a medium filling a waiting moment), reactions and comments from peers warm and in the cold archive, removals from peers (author and moderation, the line at the author, the remover's name, the archived copy, tombstones), the covered and asked questions — stored texts that make the code throw, a refusing store — every step with its answer, events, stored strings, the cold archive and the media records; \`proven\` the account answers, \`drawn\` the bytes the web drew; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/moment_receipt.rs\`) must give the same |
| \`circle-moment-sync.json\` | the moments on my own devices (card 11 11.37/11.60, 4000d): the own-device sync pot (the shape a state must have, LWW with the hearts' and comments' union, the group with its vetting, the removal line and the author's moderators kept, a medium filling a moment without one, the bytes under the id they travelled with, a withdrawal from an own device, the full state without bytes), the backfill of the first 30 with its marker, the mirror with and without its medium (the live budget), the catch-up of the media after a sibling fetched the state (throttle, what it already had), the move of inline bytes (feed and every queue, one id per moment, only unchanged entries folded) and the daily sweep (the media and recipient lists nothing points at, the orphans' 30 days, a store that cannot be read sweeps nothing) — stored texts that make the code throw, a refusing store — every step with its answer, the packets handed to the device sync, events, stored strings, the media records and markers; \`drawn\` the bytes the web drew; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/moment_sync.rs\`) must give the same |
| \`circle-receipts.json\` | the Kreis receipt queues (card 11 11.66, 1758l/1758m/2950q/2754/3460/3911; 4001): the marks \`_receipt\` at parking time for the four rows (receipt id, ledger record, deadline), what \`receiptOf\` reads from whatever lies there, the sent form without the marks; one queue's operations on stored lists of every shape — removal on the receipt ids a member sent (any JSON, thousands of them), a run counted (counters that are texts) and the row's cap, the trying ended, deadlines given, receipt ids minted (\`drawn\` the ids the web drew), the ids asked before resending, „Erneut senden" for ended entries, the ledger records a receipt answers, a refusing store; the scan of all eleven queues (group and Sendung per entry, a heart's group from the feed, entries the code throws on); the start sweep (a device that is no member any more, the timeline events meant for one outside the list, an invitation the member answered by writing in the group, deadlines from the newest stamp in every form) and the invitations a message settles — every step with the queue's list as its loader gave it, the answer and the list written; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/receipts.rs\`) must give the same |
| \`circle-cost-split.json\` | the cost split \`aregoland_cost_expenses\` / \`aregoland_cost_settlements\` (card 11 11.22, 2950b/2950x; 4004a): every writer step by step (own expenses and pay-backs with their bounds and the per-group cap, removal, confirm and retract of a settlement), items from members with the creator, debtor and creditor rules, items from own devices, the split by weight with its cents rest, the debt overview on any store, the receipt's questions, a group's clean-up and move, stored texts that make the code throw, a refusing store, stamps in other forms — every step with its answer, events and stored strings; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/cost_split.rs\`) must give the same |
| \`circle-budget.json\` | the budget mode \`aregoland_budget_config\` / \`aregoland_budget_ledger\` (card 11 11.23, 2950b/2950f; 4004a): the own config with its history cut and carried credits, the migration of stored credits, own expenses with their bounds and the quota, configs and expenses from members (owner rule, stored-row rule, no credits, the id bands), from own devices, the ledger with its computed credits (weekly, monthly, history, legacy rows) and the balance, the receipt's questions, a group's clean-up and move with the credit ids re-derived, stored texts that make the code throw, a refusing store, stamps in other forms — every step with its answer, events and stored strings; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/group_budget.rs\`, \`credit.rs\`) must give the same |
| \`circle-attachments.json\` | the group attachments' record half (card 11 11.20, 2944e/2950d/2950q; 4006): the queue of every line \`aregoland_attachment_pending_<room>\` (the loader over every stored shape — a bare id from before 2950q, junk and broken text left out —, add with its dedupe by id and the cap of 200 refusing the NEW entry, remove writing back, the whole-queue writer, the rooms with the shelf's, taking gone attachments out of every queue, a refusing store), the orphan run's record \`aregoland_attachment_orphans\` (first seen, the 14-day grace, a living blob forgotten, stored shapes, ids named like \`Object.prototype\`'s members and like array indices), the head \`attachment_start\` on the line (every field's rule, foreign and over-long input, the receipt id dropped when malformed) and the sender binding (the line's peer by account, a member of the group or of the shared task) — every step with its answer, events and stored strings; \`stamped\` the entry the web stamped, \`taskAnswer\` the task's allowed ids the web gave; written by the web app's functions before they ran on the core — the core (\`core/src/cards/circle/attachments.rs\`, \`attachment_head.rs\`) must give the same |
| \`signaling-line.json\` | the shared signaling line (3642l): the frames the web's \`SignalingMux\` sends — nonce request, proving \`join\`, room frame, \`leave\` — with their auth_v 3 proofs, over a stand-in WebSocket; the core's line machine (\`core/src/transport/line/\`) must send the same bytes and sign the same strings |
| \`testmode.json\` | the test mode's rules between test devices (3642bl, card 0.130): the test texts \`[Testlauf] <scenario> <nonce>\`, the receipt and the busy receipt, the trail answer, the test picture's file name, the house invitation and the test house's name — written, and read back over hostile and broken inputs; the red call's and the red announcement's error texts (cut in UTF-16 units); the capabilities from the probe's facts and the partner switch; the scenario selection (capabilities, the plan's switches, \`everyMs\` with the last-run times, category order) and the round's order after touched card sections; the partner half's busy decision over a product of states, the caller's device and the busy line step by step; the scenario table (id, category, needs, sections, steps, \`everyMs\`); written by the web app's functions before they ran on the core — the core's test module (\`core/src/testmode/\`, cargo feature \`test-module\`, never in a store bundle) must give the same |

## Not covered yet, and why

* **What MLS keys** (space bodies \`SCv2\`, names \`enc:sn2:\`, the cloud exporter)
  — the groups themselves are in \`mls.json\`; these formats come with the house
  module of the core (N2).
* **The Signal port** (sessions, sender keys, \`SCv1\`, \`enc:sn1:\`, the writer of
  \`enc:fn2:\`, which asks the Signal store first) — leaves the web app (3534g);
  the native core never speaks it.
* **The mirror file's seal** (\`mirror_seal\`, \`{v:2, db, sealed}\`) — done by the
  native shell with the OS key store; there is no TypeScript side.
* **Hardware-bound forms** — the account form of the seal certificate and every
  WebAuthn / Android-keystore signature need the device's key; the formats around
  them are covered with software keys.
* **Targets that need the contact book** (\`anchor-fanout\`, \`person-devices\`) —
  the rule row is written, the device list depends on state a vector cannot carry.
`;

export const part: Part = {
  name: 'vectors',
  dir: 'vectors',
  committed: true,
  async generate() {
    const out: Output[] = [{ path: 'vectors/README.md', data: README }];
    for (const f of FILES) out.push({ path: `vectors/${f.file}`, data: stableJson(await f.build()) });
    return out;
  },
  async verify(_root, outputs) {
    const bad: string[] = [];
    for (const f of FILES) {
      const o = outputs.find((x) => x.path === `vectors/${f.file}`);
      if (!o) { bad.push(`${f.file} was not generated`); continue; }
      try {
        bad.push(...(await f.check(JSON.parse(String(o.data)) as never)));
      } catch (e) {
        bad.push(`${f.file}: the app's reader failed — ${(e as Error).message}`);
      }
    }
    return bad;
  },
};
