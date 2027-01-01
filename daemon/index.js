#!/usr/bin/env node
// Aregoland-Daemon — Headless-App-Variante für Knoten (Card 6.73, Aufgabe 1217 Sub b).
//
// Lebenszyklus:
//   1. Konfiguration aus Umgebungs-Variablen laden.
//   2. Identität (ECDSA-Keypair) aus <dataDir>/identity.json laden oder neu
//      erzeugen.
//   3. Wenn noch nicht gepairt: SSH-Style-Pairing fahren — Token im Konsole
//      anzeigen, auf Claim durch die UI warten (Polling).
//   4. Storage-Adapter initialisieren (Hetzner-S3 als Default).
//   5. WebSocket zum Signaling-Server öffnen, via `node_auth` authentifizieren,
//      in scoped_rooms beitreten, Handler-Stack hochfahren.
//   6. SIGINT/SIGTERM → sauberer Shutdown.
//
// Kein UI. 1:1-Sessions nur als Empfänger: Mitglieder schreiben dem Knoten über Olm (node-olm.js, 3510cn). Der Daemon verarbeitet selbst keine
// Audio/Video-Frames: Klein-Calls laufen Mesh-only P2P, und ab dem Mesh→SFU-
// Übergang (Aufgabe 529) übernimmt ein mit-gehosteter LiveKit-SFU-Container die
// Medien-Verteilung — E2E-verschlüsselt, der Container sieht nur Ciphertext.
// Der Daemon ist dabei nur die Steuer-Ebene: er stellt die SFU-Zugangs-Token
// aus (Eigenbau, livekit-token.js) und meldet die SFU-Adresse beim Pairing.

import { loadConfig, LIVEKIT_SECRET_MIN_LENGTH } from './config.js';
import { loadOrCreateIdentity } from './identity.js';
import { openDaemonStore } from './store.js';
import { runPairing } from './pairing.js';
import { pairingReach } from './pairing-reach.js';
import { createStorageAdapter } from './storage.js';
import { applyStorageSettings, createStorageLine, STORAGE_RESTART_CODE } from './node-storage-settings.js';
import { createHandlers } from './handlers.js';
import { createWsClient } from './ws-client.js';
import { createLoadMeter } from './load.js';
import { createHealth } from './health.js';
import { importPrivateKey } from './identity.js';
import { createWishes } from './wishes.js';
import { startWishesSocket } from './wishes-socket.js';
import { createPublicPage, startPublicPageServer, prunePageReports, REPORT_PRUNE_EVERY_MS } from './public-page.js';
import { openSync, closeSync } from 'fs';
import { startUpkeep, UPKEEP_EVERY_MS } from './upkeep.js';
import { createNodeOlm } from './node-olm.js';
import { createNodeSenderKeys } from './node-sender-keys.js';
import { createLineage } from './house-keys.js';
import { createHouseState } from './house-state.js';
import { createNodeMls, createWelcomeTaker, founderSideOf } from './node-mls.js';
import { createMemberLine } from './node-member-line.js';
import { createHouseLists } from './house-lists.js';
import { createHouseStore } from './house-store.js';
import { createHouseDb } from './house-db.js';
import { createHouseSync } from './house-sync.js';
import { createNodeKeyAnswer } from './node-key-answer.js';
import { createNodeFolderKeys } from './node-folder-keys.js';
import { createNodeAdmission } from './node-admission.js';
import { createNodeRoomTasks } from './node-room-tasks.js';
import { createNodeHousePoints } from './node-house-points.js';
import { createNodeMlsCommitter, RECONCILE_EVERY_MS } from './node-mls-committer.js';
import { createCallNet } from './call-net.js';
import { createHousePeers, createHouseServers, readServerAdvert } from './house-servers.js';
import { startPeerLines } from './house-peer-line.js';
import { createForwardProcess } from './forward-process.js';
import { revokedMark, wipeNodeKeys } from './revocation.js';
import { createDiag } from './diag.js';
import { startHouseLineServer, isHouseDevice } from './house-line-server.js';
import { createHouseRooms, restrictedReaders } from './house-rooms.js';
import { createHouseSyncLine } from './house-sync-line.js';
import { keepClosedNotices, serveClosedNotices } from './house-closed.js';
import { createHouseHeld } from './house-held.js';
import { createHouseWake } from './house-wake.js';
import { createNodeWebPush, loadOrCreateNodeVapid } from './node-web-push.js';
import { createHouseBans } from './house-bans.js';
import { createHouseMlsEpoch } from './house-mls-epoch.js';
import { createHouseBlocks } from './house-blocks.js';
import { createHouseKeysLine } from './house-keys-line.js';
import { createHouseNodeLine } from './house-node-line.js';
import { createHouseCallLine } from './house-call-line.js';
import { admissionKeysFor } from './admission.js';
import { createHouseRelay } from './house-relay.js';
import { computeRestrictedChannelAcls, computeCallModeratorAcl } from './house-lists.js';

/** 3510as: `DAEMON_UPKEEP_MS` only for test runs; a number ≥ 1 s, else twice a day. */
function envUpkeepMs() {
  const n = Number(process.env.DAEMON_UPKEEP_MS);
  return Number.isFinite(n) && n >= 1000 ? n : UPKEEP_EVERY_MS;
}
import { resolve } from 'path';

/** 5530cx: after its house line opened, the node waits this long before „no founder device here“ counts. */
const FOUNDER_LINE_SETTLE_MS = 60_000;

/** 3510al: is there a terminal to type Code A into? */
function hasTerminal() {
  if (process.stdin.isTTY) return true;
  try { closeSync(openSync('/dev/tty', 'r')); return true; } catch { return false; }
}

const baseLog = (...args) => console.log(...args);
let log = baseLog;

async function main() {
  const cfg = loadConfig();
  // 3895: the Aregoland house counts what its node does (daemon/diag.js) —
  // only where NODE_DIAG=1 (its node on the server Haus); every module logs through the counter.
  let store = null;
  const diag = process.env.NODE_DIAG === '1'
    ? createDiag({
        dataDir: cfg.dataDir,
        countStoredPosts: () => { try { return store.db.prepare('SELECT COUNT(*) AS n FROM chat_posts').get().n; } catch { return null; } },
      })
    : null;
  if (diag) log = diag.wrap(baseLog);
  log(`[daemon] Start — server=${cfg.serverUrl}, ws=${cfg.wsUrl}, data=${cfg.dataDir}`);

  // 3510cn: a node the house took off has deleted its keys — it does nothing
  // more, and does not log in again (no restart loop either: it just waits).
  const mark = revokedMark(cfg.dataDir);
  if (mark) {
    log(`[daemon] Dieser Knoten wurde aus dem Haus entfernt (${mark.revoked_at ?? 'Zeit unbekannt'}) — seine Schlüssel sind gelöscht, er tut nichts mehr. Neu einrichten: Datenordner löschen und neu koppeln.`);
    // 5530w: … except to hand over the notices that waited when its house was closed.
    const closed = serveClosedNotices({ dataDir: cfg.dataDir, line: cfg.houseLine, log });
    process.on('SIGHUP', () => { closed?.reload(); });
    setInterval(() => {}, 24 * 60 * 60 * 1000);
    return;
  }

  const identity = await loadOrCreateIdentity(cfg.dataDir);
  log(`[daemon] Identität geladen (Public-Key x=${identity.publicKeyJwk.x.slice(0, 12)}…)`);

  store = openDaemonStore(cfg.dataDir);

  let pairing = store.loadPairingSnapshot();
  if (!pairing) {
    log('[daemon] Noch nicht gepairt — Pairing-Flow startet …');
    // 5527d: a main node's house line checked from outside before Code S.
    const houseLine = cfg.kind === 'traffic' ? null
      : await pairingReach({ houseLine: cfg.houseLine, serverUrl: cfg.serverUrl, dataDir: cfg.dataDir, log }).catch(() => null);
    const node = await runPairing({
      houseLine,
      serverUrl: cfg.serverUrl,
      wsUrl: cfg.wsUrl,
      publicKeyJwk: identity.publicKeyJwk,
      privateKeyJwk: identity.privateKeyJwk,
      proposedLabel: cfg.proposedLabel,
      kind: cfg.kind,
      pollMs: cfg.pairingPollMs,
      // 3510al: Code A comes from the terminal, or — in a container — a file.
      codeAFile: cfg.pairCodeAFile ?? (hasTerminal() ? null : resolve(cfg.dataDir, 'pair-code-a')),
      log,
    });
    store.savePairingSnapshot(node);
    pairing = store.loadPairingSnapshot();
  } else {
    log(`[daemon] Gepairt als ${pairing.node_id} (Space ${pairing.space_id}, ${pairing.scoped_rooms.length} scoped_rooms)`);
  }
  // 3510bp: the installer pairs in the foreground and then hands over to the
  // service — it asks for the pairing only.
  if (process.env.DAEMON_PAIR_ONLY === '1') {
    store.close?.();
    process.exit(0);
  }

  // 5527g: the storage set from the app (sealed, above the .env); a pending
  // change is moved and taken over before anything opens the house store.
  const activeStorage = await applyStorageSettings({
    envStorage: cfg.storage, dataDir: cfg.dataDir, identity, nodeId: pairing.node_id, spaceId: pairing.space_id,
    mainNode: cfg.kind !== 'traffic', log,
  }).catch((err) => { log(`[storage] Einstellung nicht lesbar: ${err.message}`); return cfg.storage; });
  const storage = createStorageAdapter(activeStorage, log);
  await storage.testConnection();

  // 3510df: the house's data lies in the house's S3, sealed (house-store.js) —
  // never on the node's disk; without a bucket it keeps none. A traffic node
  // holds nothing of the house.
  const houseStoreOn = cfg.kind !== 'traffic' && !!storage.objects;
  if (diag) {
    diag.setState('kind', cfg.kind === 'traffic' ? 'traffic' : 'main');
    diag.setState('scope', pairing.scoped_rooms.length === 0 ? 'house' : 'rooms');
    diag.setState('post_store', cfg.kind === 'traffic' ? 'traffic' : houseStoreOn ? 's3' : 'none');
    diag.setState('sfu', !!cfg.livekit);
    diag.setState('public_page', !!cfg.publicPage);
    diag.start();
  }
  const houseStore = houseStoreOn
    ? await createHouseStore({ objects: diag ? diag.objects(storage.objects) : storage.objects, identity, nodeId: pairing.node_id, spaceId: pairing.space_id, log })
    : null;
  if (houseStore) {
    try { await houseStore.moveFromDisk(store); } catch (err) { log(`[store] Beiträge nicht verschoben: ${err.message}`); }
  } else if (cfg.kind !== 'traffic') {
    log('[store] kein Haus-Speicher (S3) eingerichtet — der Knoten hält keine Beiträge');
  }

  if (cfg.livekit) {
    log(`[daemon] SFU aktiv — LiveKit-URL ${cfg.livekit.url}, Mesh→SFU ab ${cfg.livekit.sfuThreshold} Teilnehmern`);
    if (cfg.livekit.apiSecret.length < LIVEKIT_SECRET_MIN_LENGTH) {
      log(`[daemon] WARNING: LIVEKIT_API_SECRET is shorter than ${LIVEKIT_SECRET_MIN_LENGTH} characters — anyone who guesses it can mint SFU tokens; replace it (openssl rand -base64 32)`);
    }
  }

  // 3510dg: the house's tables (house state, Wünsche, public page) live in
  // memory, kept sealed in the house's S3 (house-db.js) — not on this disk;
  // without a bucket they stay on the disk database as before (3510du).
  const houseDb = createHouseDb({ docs: houseStore?.docs ?? null, diskDb: store.db, log });

  // 2702x: the house's Wünsche, if the founder lets this node moderate them
  // (house-wide nodes only — the server relays nothing to a scoped one).
  let wsClientRef = null;
  // 3510aj: a traffic node holds nothing of the house — no Wünsche, no page.
  const traffic = cfg.kind === 'traffic';
  if (traffic) log(`[daemon] Verkehrs-Knoten — reicht nur Verschlüsseltes weiter${cfg.livekit ? '' : ' (WARNUNG: ohne LIVEKIT_URL hat er nichts zu tun)'}`);
  const wishes = pairing.scoped_rooms.length === 0 && !traffic ? createWishes({
    db: houseDb.db,
    nodeId: pairing.node_id,
    spaceId: pairing.space_id,
    privateKeyJwk: identity.privateKeyJwk,
    signKey: await importPrivateKey(identity.privateKeyJwk),
    send: (frame) => wsClientRef?.send(frame) ?? false,
    // 3510cz: once the node holds the house state, its Wünsche go over its
    // Olm line to members (memberLine is made further down).
    memberLine: { sendTo: (target, message) => memberLineRef?.sendTo(target, message) ?? Promise.resolve({ sent: false, reason: 'no_line' }) },
    log,
  }) : null;
  let memberLineRef = null;

  // 3400t: the house's public page — house-wide nodes only, like the Wünsche
  // (a scoped node gets no house content).
  const publicPage = cfg.publicPage && pairing.scoped_rooms.length === 0 && !traffic ? createPublicPage({
    db: houseDb.db,
    nodeId: pairing.node_id,
    spaceId: pairing.space_id,
    privateKeyJwk: identity.privateKeyJwk,
    publicKeyJwk: identity.publicKeyJwk,
    signKey: await importPrivateKey(identity.privateKeyJwk),
    send: (frame) => wsClientRef?.send(frame) ?? false,
    log,
    keepReports: cfg.publicPage.keepReports,
  }) : null;
  if (cfg.publicPage && !publicPage) log('[daemon] PUBLIC_PAGE_PORT set, but this node is scoped to rooms — no public page');
  // 6476: page reports leave after 90 days even with no new report and with
  // the page off (reports a page took before stay in the house db).
  const pruneReports = () => {
    try {
      const n = prunePageReports(houseDb.db, Date.now(), { keep: cfg.publicPage?.keepReports ?? true });
      if (n) log(`[page] ${n} reports past their time removed`);
    } catch (e) { log(`[page] report prune failed: ${e?.message ?? e}`); }
  };
  pruneReports();
  const reportPruneTimer = setInterval(pruneReports, REPORT_PRUNE_EVERY_MS);
  reportPruneTimer.unref?.();

  // 5530x: a device of the house — in its roster and not banned (house-bans.js).
  // Asked only once the house state below stands.
  const inHouse = (id) => isHouseDevice(heldHouseState, [houseAnchor, ...houseAnchorDevices], id) && !houseBans?.has(id);

  // 5526b: a node with a house line wakes its members' browsers itself (Web
  // Push under its own VAPID key); its table is made before the house tables
  // are read back (houseDb.restore below).
  const nodeWebPush = cfg.houseLine && !traffic && pairing.scoped_rooms.length === 0
    ? createNodeWebPush({
        db: houseDb.db, keys: loadOrCreateNodeVapid(store.db, log), spaceId: pairing.space_id,
        subject: cfg.houseLine.url || 'mailto:support@aregoland.de',
        isMember: inHouse, log,
      })
    : null;

  // 3510cn: a main node for the whole house gets its own Olm account — the
  // members' 1:1 line to it (they verify its bundle against the house grant).
  const nodeOlm = !traffic && pairing.scoped_rooms.length === 0
    ? await createNodeOlm({ db: store.db, identity, nodeId: pairing.node_id, log })
    : null;

  // 3510co: … over which the members hand it their channel keys (kept sealed).
  const senderKeys = nodeOlm
    ? await createNodeSenderKeys({ store, identity, nodeId: pairing.node_id, spaceId: pairing.space_id, log })
    : null;

  // 3510cu: … and the house state, checked as a member device checks it and
  // kept sealed (house-state.js). Before its first state the node knows the
  // founder only as the server names it at login.
  // 5530dv: kept on disk with its house, so a node that starts while our server
  // is away still knows the founder of a house whose state it does not hold yet.
  let houseAnchor = null;
  /** 5530ac: that founder's further devices — asked only while no state is held. */
  let houseAnchorDevices = [];
  const readAnchorDevices = (raw) => (Array.isArray(raw) ? raw.filter((id) => typeof id === 'string' && id && id.length <= 200).slice(0, 20) : []);
  try {
    const kept = JSON.parse(store.getPairing('house_anchor') ?? 'null');
    if (kept?.space === store.getPairing('space_id') && typeof kept.founder === 'string' && kept.founder) { houseAnchor = kept.founder; houseAnchorDevices = readAnchorDevices(kept.devices); }
  } catch { /* none kept */ }
  // 5523a: the house line (started further down, once the house state stands).
  let houseLine = null;
  // 5530w: … or, once the house is closed, the same door for the waiting notices alone.
  let closedLine = null;
  // 5642a: … and the house's rooms on it (house-rooms.js), with the state they ask.
  let houseRooms = null;
  // 5645a: … and the node's own frames on it (house-node-line.js), with the handlers they reach.
  let houseNodeLine = null;
  let handlersRef = null;
  let heldHouseState = null;
  let houseBans = null;
  let houseLineSince = Infinity; // 5530cx: when the house line opened
  // 2702x / 3400u: the Wünsche and the house's public page the founder may have
  // changed while this node was away. Nobody of theirs on the line yet: asked when one opens it.
  let founderAsked = true;
  const askFounder = async () => {
    if (founderAsked) return;
    founderAsked = true;
    try {
      const n = (wishes ? await wishes.requestFromFounder() : 0) + (publicPage ? await publicPage.requestFromFounder() : 0);
      if (n === 0) founderAsked = false;
    } catch (err) { founderAsked = false; log(`[daemon] Gründer nicht gefragt: ${err.message}`); }
  };
  // 3510cq: … and it is a leaf of the house's MLS group (node-mls.js); the
  // Welcome is taken only from the founder's side of that house state.
  const nodeMls = nodeOlm
    ? await createNodeMls({ db: store.db, identity, nodeId: pairing.node_id, spaceId: pairing.space_id, log })
    : null;
  let welcomes = null;
  let mlsCommitter = null;
  // 3510db: the house's reader lists, computed from the house state and
  // published on the node's line (house-lists.js).
  const houseLists = nodeOlm
    ? createHouseLists({ spaceId: pairing.space_id, send: (f) => wsClientRef?.send(f) ?? false, log })
    : null;
  const houseState = nodeOlm
    ? await createHouseState({
        db: houseDb.db, identity, nodeId: pairing.node_id, spaceId: pairing.space_id,
        lineage: createLineage(store.db), anchor: () => houseAnchor, log,
        onTaken: async (state) => {
          const own = (state.nodeGrants ?? []).find((g) => g.node_id === pairing.node_id);
          if (own && !own.active) nodeMls.dropGroup();
          wishes?.setHouseState(state);
          publicPage?.setHouseState(state); // 3510da
          houseLists?.setHouseState(state); // 3510db
          houseLine?.setHouseState(state); // 5523a: a member gone loses the line
          heldHouseState = state;
          nodeWebPush?.prune(); // 5526p: … and the node's push address for it
          houseRooms?.setHouseState(state); // 5642a: … and a reader gone loses the channel
          // 6643: … and a chat the house deleted loses its kept posts.
          void handlersRef?.dropDeletedChats(state).catch((err) => log(`[catchup] ${err.message}`));
          await welcomes?.retry();
          void mlsCommitter?.reconcile(); // 3510dd
        },
      })
    : null;
  welcomes = nodeMls
    ? createWelcomeTaker({ nodeMls, houseState, onJoined: async () => { await publishOlmBundle(); void mlsCommitter?.reconcile(); }, log })
    : null;
  // 3510cy: … and the node writes back to member devices over the same Olm
  // line — the way its house duties reach members (Wünsche 3510cz, admission
  // 3510dc, MLS Welcomes 3510dd, folder keys 3510de).
  const memberLine = nodeOlm
    ? createMemberLine({ nodeOlm, houseState, spaceId: pairing.space_id, send: (f) => wsClientRef?.send(f) ?? false, log })
    : null;
  memberLineRef = memberLine;
  // 3510dn: … and with it the node answers a member's sync request when no
  // founder device is there (house-sync.js).
  // 5530bh: the newest epoch of the house's MLS group, named to whoever joins its room on the line.
  const mlsEpoch = createHouseMlsEpoch({ db: houseDb.db });
  // 3510dd: … and commits the house group's membership while no founder device is on.
  mlsCommitter = memberLine && nodeMls
    ? createNodeMlsCommitter({ nodeMls, houseState, memberLine, nodeId: pairing.node_id, spaceId: pairing.space_id, send: (f) => { if (f?.type === 'node_mls_broadcast') mlsEpoch.learnFrom(f.message); return wsClientRef?.send(f) ?? false; },
        // 5530cx: the node's own lines say whether a founder device is there — once they had time to come back after a start.
        founderOnLine: () => {
          if (!houseLine || !heldHouseState || Date.now() - houseLineSince < FOUNDER_LINE_SETTLE_MS) return null;
          return founderSideOf(heldHouseState).some((id) => houseLine.linesOf(id).length > 0);
        },
        houseEpoch: mlsEpoch,
        onLine: (id) => !!houseLine && houseLine.linesOf(id).length > 0, // 5530a
        someoneInRoom: () => (houseRooms?.linesIn(`space-mls:${pairing.space_id}`).length ?? 0) > 0, log })
    : null;
  // 3510ef: … and keeps the house's tasks for members who were away.
  const roomTasks = memberLine
    ? await createNodeRoomTasks({ db: houseDb.db, identity, nodeId: pairing.node_id, spaceId: pairing.space_id, houseState, memberLine, log })
    : null;
  // 6791g: … and the house's points.
  const housePoints = memberLine
    ? await createNodeHousePoints({ db: houseDb.db, identity, nodeId: pairing.node_id, spaceId: pairing.space_id, houseState, memberLine, log })
    : null;
  // 3510gg: whoever asks for the house also gets what waits for it — the tasks
  // it missed, and (a device that may decide) the open join requests.
  let admissionRef = null;
  const houseSync = memberLine ? createHouseSync({
    houseState, memberLine, log,
    // 6553: the node in the house's MLS group marks the members' view as MLS.
    mlsActive: async () => !!(await nodeMls?.hasGroup()),
    afterAnswer: async (id) => { await roomTasks?.sendTo(id); await admissionRef?.showOpenTo(id); await housePoints?.announce(id); },
    // 3510gm: an admin opening the house gets the open join requests also when the house is not newer.
    // 6791g: … and each device how far the node is with the house's points.
    onProbe: async (id) => { await admissionRef?.showOpenTo(id); await housePoints?.announce(id); },
  }) : null;
  // 3510ee: … and hands a reader a channel key whose author is away.
  const keyAnswer = memberLine && senderKeys ? createNodeKeyAnswer({ senderKeys, houseState, memberLine, log }) : null;
  // 3510do: … and carries out a founder's invite when no founder device is on.
  const admission = houseSync
    ? createNodeAdmission({ houseState, houseSync, send: (f) => wsClientRef?.send(f) ?? false, identity, nodeId: pairing.node_id, memberLine, log })
    : null;
  admissionRef = admission;
  // 5686a: … and the house's posting and call blocks, as our server hands them (house-blocks.js).
  const houseBlocks = nodeOlm ? createHouseBlocks({ db: houseDb.db, spaceId: pairing.space_id, log }) : null;
  // 5530x: … and whom it has banned: their open lines end with the list, and their push address goes.
  houseBans = nodeOlm ? createHouseBans({
    db: houseDb.db, spaceId: pairing.space_id, log,
    onTaken: () => { houseLine?.dropBanned(); houseLine?.dropGuests(); nodeWebPush?.prune(); },
  }) : null;
  // 5530v: … and the notices and reports that found no line of their person.
  const houseHeld = nodeOlm ? createHouseHeld({ db: houseDb.db, spaceId: pairing.space_id, log }) : null;
  const blockOf = (id, scope) => houseBlocks?.find(id, scope) ?? null;
  // 3510de: … and the house cloud's folder keys for members who ask.
  const folderKeys = memberLine
    ? await createNodeFolderKeys({ db: store.db, identity, nodeId: pairing.node_id, spaceId: pairing.space_id, houseState, memberLine, log })
    : null;
  // 3510dg: the house tables back from the house's S3; what an older node kept
  // of them on this disk moves there once (3510du: dropped from the disk only
  // after the bucket has it); then changes are written as they come.
  try { await houseDb.restore(); } catch (err) { log(`[store] Haus-Daten nicht gelesen: ${err.message}`); }
  // 3510du: copied first; the disk lets go of a table only after the flush
  // that wrote it succeeded. Without a bucket nothing moves.
  const copiedFromDisk = houseDb.moveFromDisk(store.db);
  if (copiedFromDisk.length) {
    try { houseDb.dropFromDisk(store.db, copiedFromDisk, await houseDb.flush()); } catch (err) { log(`[store] Haus-Daten bleiben auf dem Datenträger: ${err.message}`); }
  }
  houseDb.start();
  // 3510cz/3510da: the Wünsche list and the page's house fields from the
  // house state the node already holds.
  if (houseState && (wishes || publicPage)) {
    const held = await houseState.current();
    if (held) { wishes?.setHouseState(held); publicPage?.setHouseState(held); houseLists?.setHouseState(held); heldHouseState = held; }
  }
  // 6172: the page port and the Wünsche socket open only now, with the house
  // tables back from the house's S3. Opened before the restore, the page
  // answered `/public-root` with `{"slug":""}` for the second after each start
  // (the in-memory tables still empty): aregoland.eu's root then took no house
  // and went into the app, and the node's own button (`knoten-update`) took
  // that 200 as healthy. Closed, nginx answers 502 meanwhile, which readers
  // ask again (5680).
  const wishesSocket = wishes ? await startWishesSocket({ dataDir: cfg.dataDir, wishes, log }) : null;
  const pageServer = publicPage
    ? await startPublicPageServer({ publicPage, port: cfg.publicPage.port, host: cfg.publicPage.host, assetsDir: cfg.publicPage.assetsDir, tls: cfg.publicPage.tls, log })
    : null;

  // 5566: the installer's certificate hook sends SIGHUP after a renewal. Taken
  // always, so a node without a house line (scoped, no state yet) is never
  // ended by it — Node's default for SIGHUP is to exit.
  // 5528b: the node's own health for house monitoring (health.js) — the
  // house line's reach and certificate only where this node opens it.
  const health = createHealth({
    houseLine: cfg.houseLine && houseState ? cfg.houseLine : null,
    serverUrl: cfg.serverUrl, dataDir: cfg.dataDir, log,
  });
  health.start();
  // 3510j: what this node carries — the house line's frames count too (5530a).
  const load = createLoadMeter({ dbPath: store.path, health });
  process.on('SIGHUP', () => { houseLine?.reload(); closedLine?.reload(); health.renewed(); });

  // 5523a: the node's own door for the house's members — a main node for the
  // whole house only (it holds the house state that says who is a member).
  // 3510fl: the links of a call spread over the house's servers (main and traffic node alike).
  // 3510fm: with the forwarder program each link carries the other server's authors here.
  const forwarder = createForwardProcess({ livekit: cfg.livekit, log });
  const callNet = cfg.livekit ? createCallNet({ livekit: cfg.livekit, spaceId: pairing.space_id, forwarder, log }) : null;
  // 5530dv: the house's other servers and this one's video address, as the main node hears it (house-servers.js).
  const wholeHouse = pairing.scoped_rooms.length === 0;
  const housePeers = wholeHouse ? createHousePeers({ store, spaceId: pairing.space_id, nodeId: pairing.node_id, log }) : null;
  const ownAdvert = cfg.livekit && wholeHouse ? readServerAdvert({
    url: cfg.livekit.url, threshold: cfg.livekit.sfuThreshold, capacity: cfg.livekit.capacity || undefined, forward: cfg.livekit.forward === true,
  }) : null;
  let houseServers = null;
  // 5530aa: a token for this node's SFU, as for our server's request.
  const sfuToken = ({ identity: who, requestId, admission: ticket, callGuest }) => new Promise((resolve) => {
    if (!handlersRef) { resolve(null); return; }
    handlersRef.dispatch({ type: 'space_call_sfu_token_request', spaceId: pairing.space_id, identity: who, requestId, admission: ticket }, resolve, { callGuest })
      .then(() => resolve(null), () => resolve(null));
  });
  if (cfg.houseLine && houseState) {
    houseRooms = createHouseRooms({
      spaceId: pairing.space_id, computeRestrictedChannelAcls,
      isMember: inHouse, blockOf, mlsEpoch, log,
    });
    houseRooms.setHouseState(heldHouseState);
    // 5643a: … and the house sync's envelopes, handed to the lines they are sealed for.
    let houseSyncLine = null;
    let houseKeysLine = null;
    let houseCallLine = null;
    // 5660a: … and the house's own call relay: credentials to a member's line on its ask.
    const houseRelay = createHouseRelay({ spaceId: pairing.space_id, relay: cfg.houseRelay, log });
    if (!cfg.houseRelay) log('[daemon] Haus-Leitung ohne eigenen Relay (HOUSE_RELAY_SECRET/HOST fehlen) — Haus-Anrufe finden keinen Relay');
    const storageLine = createStorageLine({
      spaceId: pairing.space_id, nodeId: pairing.node_id, dataDir: cfg.dataDir, identity,
      active: () => activeStorage, houseState: () => heldHouseState, log,
      restart: () => shutdown('Haus-Speicher geändert', STORAGE_RESTART_CODE),
    });
    houseLine = startHouseLineServer({
      port: cfg.houseLine.port, host: cfg.houseLine.host, tls: cfg.houseLine.tls,
      spaceId: pairing.space_id, nodeId: pairing.node_id, url: cfg.houseLine.url,
      houseState: () => houseState.current(), anchor: () => [houseAnchor, ...houseAnchorDevices],
      isBanned: (id) => houseBans?.has(id) ?? false, // 5530x
      banEnd: (id) => houseBans?.until(id) ?? null, // 5530ip
      waiting: (id, who) => houseHeld?.waiting(id, who) ?? null, // 5530v
      onFrame: (deviceId, msg, line, text) => {
        load.noteReceived(String(msg?.type ?? ''));
        // 5528c: a member's app tells what went wrong on its way here (house monitoring).
        if (msg?.type === 'line_trouble') { health.noteMemberTrouble(deviceId, msg); return; }
        // 5530jo: a member's own signed device list — a new device of theirs gets in without the founder.
        if (msg?.type === 'member_devices') { houseState.takeDevices(deviceId, msg.proof).catch((err) => log(`[haus] Geräteliste nicht übernommen: ${err.message}`)); return; }
        // 5526b: the node's push key and a member's browser subscription.
        if (nodeWebPush?.onFrame(deviceId, msg, line)) return;
        // 5643a: a sealed house sync goes to its target's lines; everything else is a room frame.
        if (houseSyncLine?.onFrame(deviceId, msg, line, text)) return;
        // 5644a: a channel key to its reader's lines, a sync ask to the founder's.
        if (houseKeysLine?.onFrame(deviceId, msg, line, text)) return;
        // 5657a: a house call's SDP/ICE to its target's lines, a leave/mute/kick to whom it concerns.
        if (houseCallLine?.onFrame(deviceId, msg, line, text)) return;
        // 5527g: the founder or an admin reads or sets this node's house storage.
        if (storageLine.onFrame(deviceId, msg, line)) return;
        // 5660a: a member asks for the house relay's credentials.
        if (houseRelay.onFrame(deviceId, msg, line)) return;
        // 5645a: a Wünsche/page packet or an Olm message to this node itself.
        if (houseNodeLine?.onFrame(deviceId, msg, line, text)) return;
        // 5686a: a blocked member's post is neither relayed nor kept.
        if (houseRooms.onFrame(deviceId, msg, line, text) && !houseRooms.isBlocked(deviceId, msg)) houseNodeLine?.onRoomFrame(deviceId, msg);
        // 5530cx: a joiner of the MLS room may name a commit this node missed.
        if (msg?.type === 'room_join' && msg.room === `space-mls:${pairing.space_id}`) void mlsCommitter?.catchUp();
      },
      // 5530du: a guest of the running call: the call's frames and its relay, nothing else of the house.
      guestSeat: (id) => houseCallLine?.guestSeat(id) ?? null,
      onGuestFrame: (deviceId, msg, line, text) => {
        if (houseCallLine?.onFrame(deviceId, msg, line, text)) return;
        if (houseCallLine?.guestSeat(deviceId)) houseRelay.onFrame(deviceId, msg, line);
      },
      onClose: (line) => { houseRooms.onClose(line); houseCallLine?.onClose(line); },
      // 5530dv: another server of this house, for the video of a big call.
      peerNode: (id) => housePeers?.get(id) ?? null,
      onPeer: (peer, line) => houseServers?.onLine(peer.nodeId, peer.kind, line),
      onPeerFrame: (id, msg) => houseServers?.onFrame(id, msg),
      onPeerClose: (id, line) => houseServers?.offLine(id, line),
      // 5530a: what the node missed of the founder's, asked once one of their devices is here.
      onOpen: (id) => { if (founderSideOf(heldHouseState).includes(id)) void askFounder(); void mlsCommitter?.reconcile(); },
      onLines: diag ? (c) => diag.setState('house_lines', String(c.lines)) : () => {},
      log,
    });
    // 5526a: … and a target its line did not reach is woken through our server.
    const houseWake = createHouseWake({
      spaceId: pairing.space_id, log,
      isMember: inHouse,
      send: (f) => wsClientRef?.send(f) ?? false,
      webPush: nodeWebPush ? (id) => nodeWebPush.wake(id) : null,
    });
    houseSyncLine = createHouseSyncLine({ spaceId: pairing.space_id, linesOf: (id) => houseLine.linesOf(id), blockOf, missed: (id) => houseWake.wake(id), held: houseHeld, log });
    // 5644a: … the house's channel keys and sync asks, under the server's gates (house-keys-line.js).
    houseKeysLine = createHouseKeysLine({
      spaceId: pairing.space_id, linesOf: (id) => houseLine.linesOf(id), log,
      isMember: inHouse,
      mayRead: (channelId, id) => {
        const list = restrictedReaders(heldHouseState, computeRestrictedChannelAcls).get(channelId);
        return !list || list.has(String(id).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase());
      },
      founderSide: () => founderSideOf(heldHouseState),
      // No founder line open: the node answers with the asker's view, as for the server's node_sync_request.
      answerSelf: (id) => houseSync ? houseSync.answer({ requester_id: id, space_id: pairing.space_id }) : Promise.resolve({ sent: false }),
    });
    // 5657a: … the house call's signals, under the server's gates, asked of the node's call roster (house-call-line.js).
    // 5658a: … and the call itself: joins over the line, the house's moderator list, this node's SFU.
    let modListOf = null;
    let modList = null;
    // 5530dv: … and which of the house's servers carries whom, without our server (house-servers.js).
    houseServers = createHouseServers({
      store, spaceId: pairing.space_id, nodeId: pairing.node_id, callNet, log,
      own: ownAdvert,
      ownToken: (q) => sfuToken(q),
      callRunning: () => houseCallLine?.running() ?? false,
      onMoved: (ids, url) => houseCallLine?.moved(ids, url),
    });
    housePeers?.onChange(() => { houseLine.dropPeers(); for (const id of houseServers.state().servers) if (id !== pairing.node_id && !housePeers.get(id)) houseServers.remove(id); });
    houseCallLine = createHouseCallLine({
      spaceId: pairing.space_id, linesOf: (id) => [...houseLine.linesOf(id), ...houseLine.guestLinesOf(id)], log,
      // 5530du: guests of the call.
      isBanned: (id) => houseBans?.has(id) ?? false,
      houseLevels: () => heldHouseState?.fskGrant?.levels ?? [18],
      onSeatsGone: () => houseLine.dropGuests(),
      callRoster: (id) => handlersRef?.callRoster(id) ?? null,
      // What it handed on goes into the node's own roster and SFU, as the server's copy would.
      note: (frame) => handlersRef?.dispatch(frame, () => {}),
      isMember: inHouse,
      mayModerate: (id) => {
        if (!heldHouseState) return null;
        if (modListOf !== heldHouseState) {
          modListOf = heldHouseState;
          const customRoles = Array.isArray(heldHouseState.customRoles) ? heldHouseState.customRoles : [];
          modList = new Set(computeCallModeratorAcl(heldHouseState.members ?? [], customRoles).reader_ids
            .map((x) => String(x).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase()));
        }
        return modList.has(String(id).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase());
      },
      sfu: cfg.livekit ? { url: cfg.livekit.url, threshold: cfg.livekit.sfuThreshold } : null,
      // 5530aa: a token for this node's SFU, as for our server's request.
      sfuToken,
      servers: houseServers,
      blockOf, // 5686c
      capKeys: admissionKeysFor(cfg.serverUrl), // 5661ag
    });
    // 5645a: … and the node's own frames with the members (house-node-line.js).
    houseNodeLine = createHouseNodeLine({
      spaceId: pairing.space_id, nodeId: pairing.node_id, log,
      linesOf: (id) => houseLine.linesOf(id),
      roomLines: (room) => houseRooms.linesIn(room),
      isMember: inHouse,
      founderSide: () => founderSideOf(heldHouseState),
      // 5530ac: a node that holds no state yet, or one in which its grant ended, hears
      // the founder all the same — the state with its grant comes over this very line.
      mayBringState: (id) => !heldHouseState || founderSideOf(heldHouseState).includes(id),
      grantActive: () => !!(heldHouseState?.nodeGrants ?? []).find((g) => g?.node_id === pairing.node_id && g.active),
      mayRead: (channelId, id) => {
        const list = restrictedReaders(heldHouseState, computeRestrictedChannelAcls).get(channelId);
        return !list || list.has(String(id).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase());
      },
      missed: (id) => houseWake.wake(id), // 5530a: our server saw it before
      // The answers go back over the same line.
      dispatch: (msg) => handlersRef ? handlersRef.dispatch(msg, (f) => { wsClientRef?.send(f); }) : false,
    });
    houseLine.server.on('listening', () => { houseLineSince = Date.now(); });
    houseLine.server.on('listening', () => log(`[line] Haus-Leitung offen (Port ${houseLine.server.address().port}${cfg.houseLine.tls ? ', TLS' : ', ohne TLS'})`));
    houseLine.server.on('error', (err) => log(`[line] Haus-Leitung nicht offen: ${err.code ?? err.message}`));
  } else if (cfg.houseLine) {
    log('[daemon] HOUSE_LINE_PORT set, but this node holds no house state (scoped or traffic) — no house line');
  }

  const handlers = createHandlers({
    store, storage, log, livekit: cfg.livekit, wishes, publicPage, spaceId: pairing.space_id, nodeOlm, callNet,
    admissionKeys: admissionKeysFor(cfg.serverUrl), // 5661ag: dev's node trusts dev's key, a live node only live's
    olmKinds: senderKeys ? {
      sender_key: (x) => senderKeys.receive(x),
      house_state: (x) => houseState.receive(x),
      mls_welcome: (x) => welcomes.receive(x),
      sender_key_ask: (x) => keyAnswer?.receive(x),
      folder_keys: (x) => folderKeys?.receive(x),
      folder_key_request: (x) => folderKeys?.answer(x),
      join_name: (x) => admission?.receiveName(x),
      join_decision: (x) => admission?.receiveDecision(x),
      room_task: (x) => roomTasks?.receive(x),
      house_points: (x) => housePoints?.receive(x),
      mls_keypackage: (x) => mlsCommitter?.receiveKeyPackage(x),
      // 4356: the house's Wünsche from every member device, moderating or not.
      'space-wishes': (x) => wishes?.handleOlm(x),
    } : {},
    nodeMls,
    mlsEpoch,
    houseLists,
    posts: houseStore?.posts ?? null,
    houseSync,
    admission,
    mlsCommitter,
    houseBlocks,
    houseBans,
    housePeers,
  });
  handlersRef = handlers;
  // 5530dv: this server's line to the house's main node, for big calls without our server.
  const peerLines = housePeers && ownAdvert ? startPeerLines({
    peers: housePeers, identity, nodeId: pairing.node_id, spaceId: pairing.space_id, advert: ownAdvert, callNet, log,
    dispatch: (msg, send, opts) => handlers.dispatch(msg, send, opts),
  }) : null;
  // 6643: the deleted chats of the state held from before the start.
  if (houseState) void houseState.current().then((s) => (s ? handlers.dropDeletedChats(s) : 0)).catch((err) => log(`[catchup] ${err.message}`));

  let stopUpkeep = null;
  let rotateTimer = null;
  let mlsTimer = null;
  let revoked = false;
  // 3400: a node out of the house serves no page of it; 5530iw: nor of a closed house.
  const closePage = () => {
    pageServer?.close();
    pageServer?.closeAllConnections?.();
  };
  // 3510cn: the house took this node off — every key goes (revocation.js).
  const onRevoked = (how) => {
    if (revoked) return;
    revoked = true;
    // 5530w: turned away at the login — the house may be closed; its notices are put aside first.
    if (how === 'login' && houseLine) {
      try { keepClosedNotices({ dataDir: cfg.dataDir, spaceId: pairing.space_id, nodeId: pairing.node_id, held: houseHeld }); } catch (err) { log(`[held] Hinweise nicht aufgehoben: ${err.message}`); }
    }
    wsClientRef?.stop();
    peerLines?.stop();
    houseServers?.stop();
    callNet?.stop();
    stopUpkeep?.();
    health.stop();
    clearInterval(rotateTimer);
    clearInterval(mlsTimer);
    clearInterval(reportPruneTimer);
    nodeMls?.wipe();
    wipeNodeKeys({ db: store.db, dataDir: cfg.dataDir, identity, nodeId: pairing.node_id, nodeOlm, log });
    closePage(); // the listener goes with the keys, not only at the next start
    // 5523a; 5530w: the same port opens again for the notices alone.
    Promise.resolve(houseLine?.close()).catch(() => {}).then(() => {
      if (how === 'login') closedLine = serveClosedNotices({ dataDir: cfg.dataDir, line: cfg.houseLine, log });
    });
    diag?.write();
  };
  const publishOlmBundle = async () => {
    if (!nodeOlm || revoked) return;
    try {
      // 3510cq: the KeyPackages for the house's MLS group travel with it.
      const bundle = await nodeOlm.bundle();
      if (nodeMls) bundle.mls = await nodeMls.signedKeyPackages();
      wsClientRef?.send({ type: 'node_olm_bundle', bundle });
    } catch (err) {
      log(`[olm] Bündel nicht veröffentlicht: ${err.message}`);
    }
  };

  const wsClient = createWsClient({
    wsUrl: cfg.wsUrl,
    identity,
    pairing,
    handlers,
    // 5530a: the node's own frames to the house's people, over its house line only.
    onOut: houseNodeLine ? (f) => houseNodeLine.toMembers(f) : null,
    reconnectDelayMs: cfg.reconnectDelayMs,
    log,
    livekit: cfg.livekit,
    pageUrl: publicPage ? cfg.publicPage.url : null,
    // 5567: the house line's address, signed at every login, so members find
    // the node's own door (only when this node opened its house line).
    houseLineUrl: houseLine && cfg.houseLine?.url ? cfg.houseLine.url : null,
    // 3510j: what this node carries, for house settings → „Knoten".
    load,
    onLineDown: () => health.noteLineDrop(),
    kind: cfg.kind,
    // 2702x / 3400u: once the line is up, the node asks the founder for what it
    // keeps for him — the Wünsche, and the house's public page.
    onAuthOk: wishes || publicPage || nodeOlm
      ? async (auth) => {
          const devices = readAnchorDevices(auth?.founder_devices);
          if (typeof auth?.founder_id === 'string' && auth.founder_id
            && (auth.founder_id !== houseAnchor || devices.join() !== houseAnchorDevices.join())) {
            houseAnchor = auth.founder_id;
            houseAnchorDevices = devices;
            try { store.setPairing('house_anchor', JSON.stringify({ space: store.getPairing('space_id'), founder: houseAnchor, devices: houseAnchorDevices })); }
            catch (err) { log(`[daemon] Gründer des Hauses nicht gespeichert: ${err.message}`); }
          }
          await publishOlmBundle();
          void mlsCommitter?.catchUp(); // 6832: a commit relayed while the line was down
          houseLists?.republish(); // 3510db: what changed while the line was down
          founderAsked = false;
          await askFounder();
        }
      : null,
    onRevoked,
    onHouseClosed: closePage,
  });
  wsClientRef = wsClient;
  wsClient.start();

  // 3510as: a main node for the whole house keeps the house's listing and FSK
  // approval alive (daemon/upkeep.js) — not the founder's own sign of life.
  // 3510cn: the fallback key turns over weekly; the members get the new bundle.
  if (nodeOlm) {
    rotateTimer = setInterval(() => { if (nodeOlm.rotateIfDue()) void publishOlmBundle(); }, 6 * 60 * 60 * 1000);
    rotateTimer.unref?.();
  }
  // 3510dd: the house group's membership, as often as the founder device's tick.
  if (mlsCommitter) {
    mlsTimer = setInterval(() => { void mlsCommitter.catchUp().then(() => mlsCommitter.reconcile()); }, RECONCILE_EVERY_MS);
    mlsTimer.unref?.();
  }

  stopUpkeep = !traffic && pairing.scoped_rooms.length === 0
    ? startUpkeep({
        serverUrl: cfg.serverUrl, nodeId: pairing.node_id, spaceId: pairing.space_id,
        privateKey: await importPrivateKey(identity.privateKeyJwk), log,
        everyMs: envUpkeepMs(),
        onRound: diag ? (r) => {
          diag.setState('upkeep_alive', r.alive.status);
          diag.setState('upkeep_fsk', r.fsk.status);
          if (r.alive.status === 200) diag.setState('grant', 'yes');
          else if (r.alive.status === 401 || r.alive.status === 403) diag.setState('grant', 'no');
        } : null,
      })
    : null;

  // 5527g: `code` 75 asks the service manager to start the node again.
  const shutdown = (signal, code = 0) => {
    log(`[daemon] ${signal} — Shutdown`);
    wsClient.stop();
    peerLines?.stop();
    houseServers?.stop();
    callNet?.stop();
    stopUpkeep?.();
    health.stop();
    clearInterval(rotateTimer);
    clearInterval(mlsTimer);
    clearInterval(reportPruneTimer);
    diag?.stop();
    void wishesSocket?.close();
    pageServer?.close();
    void houseLine?.close(); // 5523a
    void closedLine?.close();
    // 3510dg: the last changes to the house's S3 first (at most 5 s).
    const done = () => { store.close(); process.exit(code); };
    const cap = setTimeout(done, 5000);
    houseDb.close().finally(() => { clearTimeout(cap); setTimeout(done, 200); });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[daemon] Fataler Fehler:', err);
  process.exit(1);
});
