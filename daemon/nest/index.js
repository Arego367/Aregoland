#!/usr/bin/env node
// Aregoland-Nest-Gerät — persönliches, immer-an Speicher-Gerät (Aufgabe 577c).
//
// Variante A: das Gerät ist „ein weiteres EUDI-Gerät im Speicher-Modus" —
// es tritt einem persönlichen Konto bei (nicht einem Haus wie der Knoten-Daemon
// in ../index.js) und hält die Nest-Daten (Schicht 1: rein P2P, kein Server).
//
// Lebenszyklus:
//   1. Konfiguration laden (nest-config.js).
//   2. Identität (ECDSA-Keypair) laden/erzeugen (../identity.js).
//   3. Wenn noch nicht gekoppelt: Terminal-Kopplung (account-pairing.js) —
//      Koppel-Code drucken, auf den verschlüsselten Konto-Anker warten, per
//      /identity/link als Speicher-Gerät verknüpfen.
//   4. Speicher-Backend wählen (eigene Platte / S3 als knoten-internes Ziel),
//      Erreichbarkeit prüfen, Auslastung gegen das Limit überwachen (80–90 %).
//   5. Bereit für den Byte-Transport (Schritt H) — die Geräte laden ihre
//      Nest-Bytes DIREKT auf die eigene erreichbare Adresse dieses Geräts hoch;
//      eingehende Objekte werden via nestStorage.accept() abgelegt.
//
// WEG B (577k, Grundsatz-Entscheidung): Der Byte-Transport läuft rein
// Gerät-zu-Gerät — NICHT über den Server durchgereicht. Anders als die kleinen
// Metadaten (Kontakte/Kalender), die heute noch über den Server-Relay laufen
// (eigener Folge-Schritt zum Umstellen), nimmt dieses immer-an Speicher-Gerät
// die Bytes über eine EIGENE erreichbare Adresse (eigener HTTP-Endpunkt,
// KEIN Fremd-Baustein) direkt von den Geräten des Besitzers entgegen. Der
// Server hilft nur beim Sich-Finden (Adresse bekanntgeben), berührt die Bytes
// NIE. Die frühere Weg-A-Annahme („Bytes kommen über den Geräte-Sync/Server
// herein") ist damit hinfällig.
//
// Der eigentliche P2P-Byte-Empfang (Geräte-zu-Geräte-Transport für Fotos/Videos/
// Dokumente) ist Aufgabe 577h und dockt an der unten markierten Stelle an.

import { join } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { openPairingLog, startPairingLogSweep } from './pairing-log.js';
import { loadNestConfig } from './nest-config.js';
import { loadOrCreateIdentity } from '../identity.js';
import { openNestStore } from './account-store.js';
import { runNestPairing, pairAgainAnswer, homeAddrFor } from './account-pairing.js';
import { createFsStorage } from './fs-storage.js';
import { createNestStorage, DISK_SAFETY_MARGIN_BYTES } from './nest-storage.js';
import { openPlaceRegistry } from './places.js';
import { createPlaceDoors } from './place-claim.js';
import { createPlaceHandler, startByteListener, createAuthThrottle, claimOverLine, PLACE_TAG, PLACES_MAX, readNestVersion } from './byte-server.js';
import { openNestDiag, diagView } from './nest-diag.js';
import { openSyncStore } from './sync-store.js';
import { formatBytes, parseStorageLimit } from './storage-quota.js';
import { deriveDeviceIdFromJwk, buildDeviceAddCode } from './account-crypto.js';
import { startNestLine } from './nest-line.js';
import { createNestMesh, nestChannelId } from './nest-mesh.js';
import { createIceSource } from './nest-ice.js';
import { createRelayReach } from './nest-relay.js';
import { readStatusFile } from './nest-update.js';
import { listOwnDevices } from './nest-peers.js';
import { createNestAttention, nestAttentionState } from './nest-attention.js';
import { createNestMailWake, memoryStore } from './nest-mail-wake.js';
import { wakeKindOfMail } from './nest-mail-kind.js';
import { createLineHttp } from './nest-line-http.js';
import { openMailStore, createNestMailbox, foundCapOf } from './nest-mail.js';
import { createNestCarrier } from './nest-carrier.js';
import { createContactLine, setChildLine } from './nest-contact-line.js';
import { startTimeFlattener } from './child-place.js';
import { startHome } from './nest-home.js';
import { localIPv4 } from './nest-mdns.js';

const say = (...args) => console.log(...args);
const log = say;

/** 5927k: the pairing's detail lines — into <data>/pairing.log, not onto the screen.
 *  6055: the file holds the last run only and goes 7 days after (pairing-log.js). */
function pairDetailLog(cfg) {
  if (cfg.pairVerbose) return log;
  return openPairingLog(cfg.dataDir);
}

const QUOTA_MONITOR_INTERVAL_MS = 5 * 60 * 1000; // alle 5 min sichtbar loggen

async function buildBackend(cfg) {
  if (cfg.backend === 's3') {
    if (!cfg.s3.endpoint || !cfg.s3.bucket || !cfg.s3.accessKey || !cfg.s3.secretKey) {
      throw new Error('NEST_STORAGE_BACKEND=s3, aber S3_ENDPOINT/S3_BUCKET/S3_ACCESS_KEY/S3_SECRET_KEY fehlen');
    }
    // S3 ist KEIN Teil des Standard-Wegs (eigene Platte ist Default). Seit 992a
    // braucht es dafür keine Fremd-Bibliothek mehr, nur unseren eigenen Client
    // (../s3-client.js). Erst hier dynamisch laden: der fs-Standardweg läuft
    // dann auch dann durch, wenn die Datei mal nicht mitkopiert wurde — es
    // scheitert nur der S3-Weg mit klarer Meldung statt der ganze Start.
    const { createS3Storage } = await import('./s3-storage.js');
    return createS3Storage(cfg.s3, log);
  }
  return createFsStorage(cfg.dataDir, log);
}

/** Loggt die Auslastung sichtbar und warnt ab 80/90/100 %. */
async function reportQuota(nestStorage, cfg, log = say) {
  // Ohne eingetipptes Limit ist die Decke der freie Platz der Platte (588b) —
  // den freien Platz ermitteln, damit der Default-Weg auch ohne Limit warnt.
  let diskFree = null;
  try { diskFree = await nestStorage.diskFreeBytes(); } catch { /* egal */ }
  const q = nestStorage.quotaStatus(diskFree);
  if (!q.hasLimit) {
    const frei = diskFree != null ? `, ${formatBytes(diskFree)} frei` : '';
    log(`[nest] Auslastung: ${formatBytes(q.used)} (kein Limit — nutzt den freien Platz der Platte${frei})`);
    return;
  }
  // 5669: a guest place fills its share, the owner with guests its room (limit − shares).
  const roomed = nestStorage.ceilingBytes != null && nestStorage.ceilingBytes !== nestStorage.limitBytes;
  const ceiling = roomed
    ? `${formatBytes(q.limit)} (eigener Anteil)`
    : nestStorage.limitBytes != null
      ? (cfg.storageLimitRaw || formatBytes(q.limit))
      : `${formatBytes(q.limit)} (Platte)`;
  const head = `[nest] Auslastung: ${formatBytes(q.used)} / ${ceiling} (${q.percent}%)`;
  if (q.level === 'full') log(`${head} — VOLL: keine neuen Daten mehr. Limit erhöhen oder auslagern.`);
  else if (q.level === 'critical') log(`${head} — fast voll (>90%). Limit erhöhen oder in die Wolke auslagern.`);
  else if (q.level === 'warn') log(`${head} — wird eng (>80%).`);
  else log(head);
}

/**
 * 6267: a contact-line transfer that is a guest's place claim — head
 * `{ k: 'place-claim', v: 1, id, tag, b }`, no body (`claimOverLine`,
 * byte-server.js). `{ tag, b }` or null (any other transfer: a mail).
 */
function placeClaimHead(head) {
  let h = null;
  try { h = JSON.parse(head); } catch { return null; }
  if (!h || h.k !== 'place-claim' || h.v !== 1 || typeof h.tag !== 'string' || typeof h.b !== 'string') return null;
  return { tag: h.tag, b: h.b };
}

/**
 * 5668: one place of this Nest (5593c) — everything after the account, built
 * for one data dir: storage, sync, mail, the byte handler, the line, mesh,
 * contact line, carrier and attention. The owner's place is today's data dir
 * (no migration); a guest place later lies under `places/<id>/` with its own
 * identity and store. `cfg` is the place's own (its `dataDir`). Returns
 * `{ tag, owner, handle, openV2(), usage(), close() }` for the one listener.
 * 5669: `registry` (places.js, in the owner's nest.db) splits the space: the
 * owner's place may fill its room (limit − the guests' shares), a guest place
 * (`placeId`) its share, read at every check.
 */
async function startPlace({ cfg, identity, store, account, owner, tag, sealedPlaces, throttle, registry, placeId = null, child = false, usedOf = () => null, placeDoors = () => null }) {
  // 5675: a guest place the owner removed is read-only until its wipe (ms), else null.
  const leaving = () => (owner ? null : registry.leavingUntil(placeId));
  // 5673: a child's place on a guardian's Nest. The guardian is root on the
  // host: the journal, the register and the file times must say nothing of
  // the child's contacts or of when mail comes. So it logs nothing, keeps its
  // contact register in the vault its devices open (nest-contact-line.js),
  // takes no inbox mail (line mail after a knock only), keeps row times to the
  // day and lays its file times to the round (child-place.js).
  const log = child ? () => {} : say;
  let flattener = null;
  if (child) {
    setChildLine(store);
    flattener = startTimeFlattener(cfg.dataDir);
  }
  // Backend bauen + prüfen. Ein Fehler hier (z.B. fehlende/falsche S3-Daten,
  // DNS-Problem im SDK) darf den Dienst NICHT in eine Crash-Restart-Schleife
  // werfen — gekoppelt + erreichbar bleiben ist wertvoller; der Besitzer
  // korrigiert die Konfiguration, der Byte-Transport (577h) prüft erneut.
  // 5355: the owner's diagnostics ring (nest-diag.js, card 10 10.85) — a guest place keeps none.
  let diag = null;
  if (owner && store?.db) {
    try {
      diag = openNestDiag(store.db, { store });
      diag.started(readNestVersion());
    } catch (err) {
      log(`[nest] Diagnose nicht verfügbar: ${err.message}`);
      diag = null;
    }
  }
  const noteRefused = (why) => { try { diag?.refused(why); } catch { /* the ring is extra */ } };
  const watchUpdate = () => {
    if (!diag || !cfg.updateStatusDir) return;
    try { diag.watchUpdate(readStatusFile(cfg.updateStatusDir)); } catch { /* the ring is extra */ }
  };
  let nestStorage = null;
  let quotaTimer = null;
  let diskCap = null;
  let splitLimit = async () => null;
  // 5563: wakes the owner's devices when a new reason for attention appears (made with the line below).
  let attention = null;
  try {
    const backend = await buildBackend(cfg);
    const ok = await backend.testConnection();
    if (!ok) {
      log('[nest] WARNUNG: Speicher-Backend nicht verwendbar — Daten können nicht abgelegt werden. Prüfe die Konfiguration.');
      diag?.error('storage', 'unusable');
    }
    nestStorage = createNestStorage({ backend, store, limitBytes: owner ? cfg.storageLimitBytes : null, log });
    if (owner) {
      // Without a typed limit the split is over the disk (its size less the reserve).
      const refreshDiskCap = async () => {
        const total = await nestStorage.diskTotalBytes();
        diskCap = total != null ? Math.max(0, total - DISK_SAFETY_MARGIN_BYTES) : null;
      };
      await refreshDiskCap();
      splitLimit = async () => { await refreshDiskCap(); return nestStorage.limitBytes ?? diskCap; };
      nestStorage.setRoom(() => (registry.sharesSum() > 0 ? registry.ownerRoom(nestStorage.limitBytes ?? diskCap) : null));
    } else {
      // A guest's share IS its limit; a place with no row any more may fill nothing.
      nestStorage.setRoom(() => registry.get(placeId)?.share ?? 0);
    }

    if (cfg.storageLimitBytes != null) {
      log(`[nest] Speicher-Limit: ${cfg.storageLimitRaw} (${formatBytes(cfg.storageLimitBytes)}).`);
    } else {
      log('[nest] Kein Speicher-Limit gesetzt — nutzt den freien Platz der Platte (in der App einstellbar).');
    }
    await reportQuota(nestStorage, cfg, log);

    // 5563: the same round lets the Nest look for a new reason for attention.
    // 5355: and the ring looks whether the root updater reports a new failed update.
    quotaTimer = setInterval(() => {
      void reportQuota(nestStorage, cfg, log); void attention?.round(); watchUpdate();
      try { mailStore?.sweepFound(); } catch (err) { log(`[nest-mail] Fundsachen nicht geprüft: ${err.message}`); }
    }, QUOTA_MONITOR_INTERVAL_MS);
    quotaTimer.unref?.();
  } catch (err) {
    log(`[nest] WARNUNG: Speicher-Backend konnte nicht initialisiert werden: ${err.message}. Dienst läuft weiter; bitte Konfiguration prüfen.`);
    diag?.error('storage', 'unusable');
  }

  // ── Nest-Byte-Transport (Aufgabe 577h, Weg B) ──────────────────────────────
  // Der P2P-Byte-Empfang öffnet eine EIGENE erreichbare Adresse (eigener
  // HTTP-Endpunkt dieses Geräts), zu der die Geräte des Besitzers ihre
  // verschlüsselten Nest-Objekte DIREKT hochladen (kein Server-Durchreichen,
  // kein Fremd-Baustein). 4307h: eingehende Objekte sind auf dem Gerät
  // versiegelt (Schlüssel aus dem Konto-Geheimnis, nie hier); geprüft wird der
  // Fingerabdruck der versiegelten Bytes, abgelegt unter ihrer Adresse
  // (`nestStorage.acceptRest*`). Ohne bereites Speicher-Backend bleibt der
  // Empfang aus (das Gerät bleibt gekoppelt + erreichbar).
  // ── Abgleich-Speicher (717 Welle D) — das Nest als Daten-Drehscheibe ───────
  // Hält die Töpfe des gemeinsamen Daten-Verteilers generisch (pot/id/updatedAt/
  // origin/payload) auf der bestehenden nest.db; die Geräte pushen jede Änderung
  // direkt hierher und ziehen Deltas ab (byte-server.js /nest/sync/*).
  let syncStore = null;
  let mailStore = null;
  try {
    // 5706: a child's place keeps its rows in the child's form (no pot groups, hour stamps).
    syncStore = openSyncStore(store.db, { child });
    log(`[nest] Abgleich-Speicher bereit (${syncStore.itemCount()} Einträge).`);
    // 2949an: its rows count against the limit like the files do.
    // 4220bo: the kept mail counts too (mailStore is opened below; read at call time).
    if (nestStorage) nestStorage.setExtraUsage(() => syncStore.bytesUsed() + (mailStore?.bytesUsed() ?? 0));
  } catch (err) {
    log(`[nest] WARNUNG: Abgleich-Speicher nicht verfügbar: ${err.message}. Byte-Empfang läuft weiter.`);
  }

  // 4220ay/ba: the mailbox's store — filled from the line, emptied by my devices over the byte server.
  try {
    // 5815: the found items' own cap — 5 % of this place's limit (the owner's typed limit or
    // disk, a guest's share), at most 1 GiB (nest-mail.js FOUND_MAX_BYTES).
    const foundMax = () => foundCapOf(owner ? (nestStorage?.limitBytes ?? diskCap) : (registry.get(placeId)?.share ?? 0));
    mailStore = openMailStore(store.db, { bodiesDir: join(cfg.dataDir, 'mail-bodies'), child, log, diag, foundMax });
    // 5815: rows nobody took in 60 days become found items — at the start and every quota round.
    mailStore.sweepFound();
    // 5145: what lay plain before the mail key came (or a run broken off) is sealed now.
    if (mailStore.mailKey() && mailStore.plainCount() > 0) void mailStore.resealPlain();
    // 5672: body files sealed before the padding get their pad.
    void mailStore.padBodies();
  } catch (err) {
    log(`[nest] Postfach nicht verfügbar: ${err.message}`);
  }
  let contactLine = null;
  // 5146: a contact's key dropped (or the shared key ended) closes its line at once.
  const byteServer = createPlaceHandler({
    cfg, nestStorage, store, account, identity, syncStore, mailStore, onLineChange: () => contactLine?.sweepLanes(), owner, tag, sealedPlaces, throttle, log,
    // 5669: the owner's door to the guest list; a guest's sign-ins mark it online (memory only).
    // 5670: and to open, share and withdraw a place (place-claim.js).
    guests: owner ? { registry, usedOf, splitLimit: () => splitLimit(), get doors() { return placeDoors(); } } : null,
    onAuthed: owner ? null : () => registry.touch(placeId),
    leaving,
    // 5355: GET /nest/diag — the owner's door only; read at call time (line and carrier come below).
    diag: diag ? () => {
      watchUpdate();
      const status = cfg.updateStatusDir ? readStatusFile(cfg.updateStatusDir) : null;
      return diagView({
        diag,
        version: readNestVersion(),
        host: status?.host ?? null,
        line,
        mailCount: mailStore ? mailStore.waitingCount() : null,
        waiting: carrier ? carrier.waiting() : null,
        found: mailStore ? mailStore.foundRows() : [],
      });
    } : null,
  });
  if (!byteServer.handle) {
    log('[nest] Bereit (Byte-Empfang aus — Speicher nicht bereit oder Konto-Geheimnis fehlt).');
  }

  // Always-on: das Gerät ist ein immer-an Speicher-Gerät. Hält der Byte-Server
  // keinen offenen Endpunkt (Port 0 / Speicher nicht bereit), hält dieser
  // Heartbeat den Prozess am Leben (sonst beendete sich der Daemon nach dem
  // Koppeln, und systemd würde im Restart-Takt neu starten).
  // 4220 Stage 1: the Nest's own outward line — online as a device of the
  // account, no port at the router needed (`nest-line.js`).
  // 4220ax: and over it the direct werift line to the own devices — the pair
  // rooms the phones already open to the Nest (`nest-mesh.js`).
  let mesh = null;
  let peerTimer = null;
  // 4220ay: the mailbox for contacts' packets while my devices are offline.
  let mailbox = null;
  // 4220cn: and it sends for its owner — the waiting orders the owner's devices left behind.
  let carrier = null;
  // 5679: the relay's outside check (set below, read by onOnline).
  let relayReach = null;
  // 6291: wakes the owner's devices when the mailbox keeps new mail (set below).
  let mailWake = null;
  // 4353c: the direct line contact ↔ this Nest (knock in the inbox, `ncl:` rooms) — declared above the byte server.
  const line = cfg.wsUrl
    ? startNestLine({
      wsUrl: cfg.wsUrl, deviceId: account.deviceId, identity, store, log,
      // 5674: a child's place asks the server for cover frames (nest-line.js, card 10.80).
      cover: child,
      onRefused: diag ? () => diag.error('line', 'refused') : null,
      onMessage: (msg) => { if (!attention?.handle(msg) && !mailWake?.handle(msg) && !contactLine?.handle(msg) && !mailbox?.handle(msg) && !carrier?.handle(msg)) mesh?.handle(msg); },
      onOnline: () => { void mailbox?.lineUp(); void contactLine?.lineUp(); mesh?.lineUp(); void refreshPeers(); void carrier?.tick(); void attention?.round(); mailWake?.lineUp(); void relayReach?.tick(); },
    })
    : null;
  async function refreshPeers() {
    if (!mesh || !account.eudiHash) return;
    const ids = await listOwnDevices({ serverUrl: cfg.serverUrl, eudiHash: account.eudiHash, nestId: account.deviceId, identity });
    if (ids) mesh.setPeers(ids);
  }
  if (line && account.eudiHash) {
    attention = createNestAttention({
      store, line, nestId: account.deviceId, log,
      // 5675: a guest place hears nothing of the owner's machine, only of itself (full, leaving).
      readState: () => nestAttentionState({ cfg, store, nestStorage, guest: !owner, leaving: leaving() }),
      listDevices: () => listOwnDevices({ serverUrl: cfg.serverUrl, eudiHash: account.eudiHash, nestId: account.deviceId, identity }),
    });
  }
  // 6291: a newly kept mail wakes the owner's devices (content-free, paced; card 10.62).
  // 5673: a child's place keeps the owed list in memory only — a time on the
  // host's disk would tell root when mail came.
  if (line && account.eudiHash) {
    mailWake = createNestMailWake({
      store: child ? memoryStore() : store, line, nestId: account.deviceId, log,
      waits: (id) => mailStore?.waits(id) ?? false,
      listDevices: () => listOwnDevices({ serverUrl: cfg.serverUrl, eudiHash: account.eudiHash, nestId: account.deviceId, identity }),
    });
  }
  // 5675: a leaving place takes no new mail either — no receipt, the sender keeps it.
  if (line && mailStore) mailbox = createNestMailbox({ line, nestId: account.deviceId, identity, mailStore, inboxClosed: child, takesNew: () => leaving() == null, log, onRefuse: noteRefused, onKept: (item) => mailWake?.kept({ id: item.id, kind: wakeKindOfMail(item.inner) }) });
  // 5679: the relay's outside check — the owner's place only (the relay is the
  // machine's), asked over the line's proven session; the root updater has none.
  let reachTimer = null;
  relayReach = owner && line && store && cfg.updateStatusDir
    ? createRelayReach({ serverUrl: cfg.serverUrl, getToken: () => line.sessionToken(), onRefused: (t) => line.tokenRefused(t), readStatus: () => readStatusFile(cfg.updateStatusDir), store, log })
    : null;
  if (relayReach) {
    reachTimer = setInterval(() => { void relayReach.tick(); }, 60_000);
    reachTimer.unref?.();
  }
  let carrierTimer = null;
  if (line && syncStore) {
    // 4354g: a body goes over the contact line (made below), read from the sealed objects.
    carrier = createNestCarrier({ line, nestId: account.deviceId, syncStore, log, contactLine: () => contactLine, objects: nestStorage });
    carrierTimer = setInterval(() => { void carrier.tick().catch((err) => log(`[nest-carrier] ${err.message}`)); }, 30_000);
    carrierTimer.unref?.();
  }
  if (line && account.eudiHash) {
    try {
      const { RTCPeerConnection } = await import('werift');
      mesh = createNestMesh({
        line, deviceId: account.deviceId, identity, channelId: nestChannelId(account.eudiHash), RTCPeerConnection,
        iceServers: createIceSource({ serverUrl: cfg.serverUrl, getToken: () => line.sessionToken(), onRefused: (t) => line.tokenRefused(t) }),
        // 5723: a child's place reaches its own devices over our TURN only, too —
        // root on the guardian's host sees no device's address (the contact line
        // decides the same by the store, nest-contact-line.js).
        relayOnly: child,
        // The app's requests to this Nest over the line, run through the same
        // HTTP handler as on its address (`nest-line-http.js`).
        onFrame: (raw, peerId) => { void lineHttp(raw, peerId); },
        log,
      });
      const lineHttp = createLineHttp({
        nestId: account.deviceId,
        handle: () => byteServer.handle ?? null,
        sendTo: (peerId, raw) => mesh.send(peerId, raw),
        log,
      });
      // 4353c: the contact line. 4353d: what a contact hands over is a mail of
      // any size — kept by the mailbox, its body on disk, its receipt on the line.
      contactLine = createContactLine({
        // 6267: a guest's claim of a place on this Nest (the owner's only) — the same claim as at the address.
        onTransfer: async (t) => {
          const claim = owner ? placeClaimHead(t.head) : null;
          if (claim) return { ok: true, extra: await claimOverLine({ claims: placeDoors(), throttle, peerId: t.peerId, tag: claim.tag, sealedB64: claim.b }) };
          return mailbox ? mailbox.takeLine(t) : { ok: false, why: 'mail_unavailable' };
        },
        line, nestId: account.deviceId, identity, store, RTCPeerConnection, dataDir: cfg.dataDir,
        iceServers: createIceSource({ serverUrl: cfg.serverUrl, getToken: () => line.sessionToken(), onRefused: (t) => line.tokenRefused(t) }),
        joinInbox: !mailbox, log, onRefuse: noteRefused,
        // 5145: a body is sealed as it comes once the account laid its mail key.
        sealBodies: () => !!mailStore?.sealsBodies(),
        // Limits only for the disk (the storage limit and the free space), never per item.
        mayTake: async (_peer, size, reservedBytes = 0) => {
          if (!nestStorage || leaving() != null) return false;
          let free = null;
          try { free = await nestStorage.diskFreeBytes(); } catch { free = null; }
          return (await nestStorage.spaceFor(size, { reservedBytes, localFreeBytes: free })).ok;
        },
      });
      if (line.isOnline?.()) void contactLine?.lineUp();
      peerTimer = setInterval(() => { void refreshPeers(); }, 60 * 1000);
      peerTimer.unref?.();
    } catch (err) {
      log(`[nest] Direkte Leitung nicht verfügbar (${err.message}) — der Nest bleibt über seine Adresse erreichbar.`);
    }
  }

  return {
    tag,
    owner,
    // 6116cv: the place's own device id — its open health is asked by it (`/nest/health?place=`).
    deviceId: account.deviceId,
    get handle() { return byteServer.handle; },
    // 6116ap: the place's own v2 opener (its identity) for the one sealed door.
    openV2: (sealed) => (byteServer.openV2 ? byteServer.openV2(sealed) : null),
    // 5671: the place's own recovery vault — GET /nest/recovery looks across places.
    recoveryVault: () => (byteServer.recoveryVault ? byteServer.recoveryVault() : null),
    usage: () => (nestStorage ? nestStorage.usage() : null),
    splitLimit: () => splitLimit(),
    // 5675: the notice that this place leaves — a round of its attention now, not in 5 min.
    wake: () => attention?.round(),
    close() {
      if (quotaTimer) clearInterval(quotaTimer);
      flattener?.stop();
      if (peerTimer) clearInterval(peerTimer);
      if (carrierTimer) clearInterval(carrierTimer);
      if (reachTimer) clearInterval(reachTimer);
      mailWake?.close();
      mesh?.close();
      contactLine?.close();
      line?.close();
      byteServer.close();
      store.close();
    },
  };
}

async function main() {
  const cfg = loadNestConfig();

  // Print-Code-Only (Ein-Befehl-Installer): Identität laden/erzeugen, NUR den
  // Koppel-Code (eine Zeile) auf stdout ausgeben und beenden. Der Installer holt
  // sich so den Code; die eigentliche Kopplung macht danach der systemd-Dienst.
  if (cfg.printCodeOnly) {
    const identity = await loadOrCreateIdentity(cfg.dataDir);
    const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);
    process.stdout.write(buildDeviceAddCode(deviceId, identity.publicKeyJwk) + '\n');
    return;
  }

  // Pair-Interactive (598b, one code since 5927k): pair in the foreground
  // (installer, aregoland-nest-pair) and end — the always-on service (systemd)
  // then starts the paired Nest. The person reads only the few lines of
  // runNestPairing's `say`; the details go to <data>/pairing.log
  // (NEST_PAIR_VERBOSE=1 prints them too).
  if (cfg.pairInteractive) {
    const detail = pairDetailLog(cfg);
    const identity = await loadOrCreateIdentity(cfg.dataDir);
    const store = openNestStore(cfg.dataDir);
    const existing = store.loadAccount();
    // 6116bn/6116bo: linked = paired with a verifier (no material lies here).
    const linked = !!existing && !!store.loadVerifier?.();
    // 5357: a linked Nest pairs anew only with a device of the SAME account
    // (take-over) — runNestPairing passes other accounts over.
    // 5927k: the installer no longer stops at „Schon gekoppelt — nichts zu tun“;
    // it asks (pairAgainAnswer). aregoland-nest-pair by hand asks nothing.
    if (linked && cfg.pairInstall) {
      const again = await pairAgainAnswer(cfg.pairAgain);
      if (!again) {
        say('Das Nest bleibt, wie es ist.');
        store.close();
        return;
      }
    }
    // 5995o: a NEW Nest is also found in the home network while it waits —
    // the app's search and http://al-nest.local. A take-over (linked Nest) is
    // terminal only: a linked Nest never shows a code there.
    const home = existing ? null : await startHome({ initial: { name: cfg.deviceName }, log: detail });
    let account = null;
    try {
      account = await runNestPairing({
        cfg, identity, store, log: detail, say,
        ...(linked ? { onlyAccount: existing.eudiHash } : {}),
        onCode: (code) => home?.setCode(code),
        homeAddr: () => homeAddrFor(cfg, home?.host, localIPv4()),
      });
    } finally {
      home?.close();
    }
    store.close();
    if (!account) process.exitCode = 1;
    return;
  }

  log(`[nest] Start — server=${cfg.serverUrl}, data=${cfg.dataDir}, backend=${cfg.backend}`);
  // 6055: the last pairing's detail lines go 7 days after their last line.
  startPairingLogSweep(cfg.dataDir);

  const identity = await loadOrCreateIdentity(cfg.dataDir);
  const store = openNestStore(cfg.dataDir);

  let account = store.loadAccount();
  if (!account) {
    // 5995o: the service pairs a NEW Nest itself — with the same one code as the
    // terminal (5927k), shown on the home page and in the home network's
    // service record, so the app finds it (Aras 5995c/Q1422). It needs no
    // terminal: runNestPairing reads nothing. The installer's foreground
    // pairing and `aregoland-nest-pair` stop this service first, so only one
    // code is ever laid. Linked → the process ends and systemd starts it again
    // as a linked Nest (Restart=always).
    log('[nest] Noch nicht verbunden — warte auf die App (Heimnetz, Code oder Terminal:  aregoland-nest-pair).');
    // 2098bo: der Byte-Empfang (Port 8765) geht erst NACH der Kopplung auf — er
    // braucht das Konto-Geheimnis aus dem Kopplungs-Anker als Anmeldung. Wer
    // vorher nachsieht, findet einen laufenden Dienst und einen geschlossenen
    // Port und hat ohne diese Zeile keinen Grund dafür (P14).
    log(`[nest] Bis dahin ist Port ${cfg.bytePort || '(aus)'} zu — der Byte-Empfang braucht das Konto-Geheimnis aus der Kopplung. Das ist kein Fehler.`);
    const home = await startHome({ initial: { name: cfg.deviceName }, log, consoleFile: join(cfg.dataDir, 'update', 'console.json') });
    let stopping = false;
    const stopIdle = (signal) => { log(`[nest] ${signal} — Shutdown`); stopping = true; home.close(); store.close(); setTimeout(() => process.exit(0), 100); };
    process.on('SIGINT', () => stopIdle('SIGINT'));
    process.on('SIGTERM', () => stopIdle('SIGTERM'));
    while (!stopping) {
      try {
        const linked = await runNestPairing({
          cfg, identity, store, log,
          onCode: (code) => home.setCode(code),
          homeAddr: () => homeAddrFor(cfg, home.host, localIPv4()),
        });
        if (linked) {
          home.setLinked({ name: store.get('owner_name') ?? '', alId: store.get('owner_al_id') ?? '' });
          log('[nest] Verbunden — starte als verbundenes Nest neu.');
          home.close();
          store.close();
          setTimeout(() => process.exit(0), 100);
          return;
        }
      } catch (err) {
        if (stopping) return;
        log(`[nest] Kopplung im Dienst: ${err.message} — neuer Versuch in 30 s.`);
        home.setCode(null);
        await new Promise((r) => setTimeout(r, 30_000));
      }
    }
    return;
  }
  // 6116ep: no id in the log — the emergency console shows it (10.95).
  log(`[nest] Gekoppelt (Speicher-Modus, seit ${account.linkedAt}).`);

  // App-Einstellungen (588b): Name + Speicher-Limit kommen aus der App über den
  // gekoppelten Kanal und liegen persistent im Store — NICHT mehr beim Install.
  // Beim Start die gespeicherten Werte über die Config-Defaults legen (eine
  // ausdrücklich gesetzte Umgebungs-Variable hat weiter Vorrang, falls jemand
  // doch von Hand konfiguriert). Ohne gesetzten Wert bleibt es beim Default:
  // freier Platz der Platte / Name „Nest (<hostname>)".
  if (!process.env.NEST_STORAGE_LIMIT) {
    const storedLimitRaw = store.get('storage_limit_raw');
    if (storedLimitRaw) {
      cfg.storageLimitRaw = storedLimitRaw;
      cfg.storageLimitBytes = parseStorageLimit(storedLimitRaw);
    }
  }
  if (!process.env.NEST_DEVICE_NAME) {
    const storedName = store.get('device_name');
    if (storedName) cfg.deviceName = storedName;
  }

  // Pair-Only (Installer): koppeln genügt — den always-on-Lauf übernimmt systemd.
  if (cfg.pairOnly) {
    log('[nest] Kopplung steht. Jetzt den Dienst starten: systemctl enable --now aregoland-nest');
    store.close();
    process.exit(0);
  }

  // 5668: the places of this Nest — the owner's first, then each guest place
  // found under places/<id>/ (opened and claimed since 5670). ONE listener
  // for all, routed by `X-Nest-Place`; the sealed door tries every place's key.
  const throttle = createAuthThrottle();
  const places = [];
  const sealedPlaces = () => places;
  // 5669: the guest places' registry and shares, in the owner's nest.db.
  const registry = openPlaceRegistry({ store });
  const byId = new Map();
  const byTag = new Map();
  const usedOf = (id) => byId.get(id)?.usage() ?? null;
  // 5670: opening and claiming places (made below, read when a door asks).
  let doors = null;
  places.push(await startPlace({ cfg, identity, store, account, owner: true, tag: null, sealedPlaces, throttle, registry, usedOf, placeDoors: () => doors }));

  /** One guest place from its folder — at start, and once its guest claimed it (5670). */
  async function startGuest({ id, dir }) {
    if (places.length >= PLACES_MAX) { log(`[nest] Mehr Plätze als ${PLACES_MAX} — ${id} bleibt aus.`); return false; }
    // 5669: only a place the owner's registry knows starts — its share is its limit.
    if (!registry.get(id)) { log(`[nest] Gast-Platz ${id} steht nicht in der Liste des Besitzers — bleibt aus.`); return false; }
    const placeCfg = { ...cfg, dataDir: dir, storageLimitRaw: null, storageLimitBytes: null, deviceName: cfg.deviceName };
    // 5670: the place's own identity, never one sealed for the machine.
    const gIdentity = await loadOrCreateIdentity(dir, { fromCredentials: false });
    const gStore = openNestStore(dir);
    const gAccount = gStore.loadAccount();
    const gTag = gStore.get('place_tag');
    if (!gAccount || !gTag || !PLACE_TAG.test(gTag)) { gStore.close(); return false; }
    // 5673: a child's place (set when the owner picked one of their children).
    const started = await startPlace({ cfg: placeCfg, identity: gIdentity, store: gStore, account: gAccount, owner: false, tag: gTag, sealedPlaces, throttle, registry, placeId: id, child: registry.get(id)?.child === true });
    places.push(started);
    byId.set(id, started);
    byTag.set(gTag, started);
    log(`[nest] Gast-Platz ${id} bereit.`);
    return true;
  }

  for (const guest of findGuestPlaces(cfg.dataDir)) {
    // A guest place keeps its objects under its own data dir; one shared S3
    // bucket has no per-place prefix yet — no guest place on it.
    if (cfg.backend === 's3') { log(`[nest] Gast-Plätze brauchen die eigene Platte (S3 ohne Platz-Trennung) — ${guest.id} bleibt aus.`); break; }
    try { await startGuest(guest); }
    catch (err) { log(`[nest] Gast-Platz ${guest.id} nicht startbar: ${err.message}`); }
  }
  doors = createPlaceDoors({
    dataDir: cfg.dataDir, registry, serverUrl: cfg.serverUrl, deviceName: cfg.deviceName,
    hostable: cfg.backend !== 's3',
    splitLimit: () => places[0].splitLimit(),
    onClaimed: async (p) => { if (!(await startGuest(p))) throw new Error('nicht gestartet'); },
    // 5675: a removed place tells its guest's devices at once (attention `leaving:<until>`).
    onLeaving: ({ id }) => { void byId.get(id)?.wake?.(); },
    // 5675: before the wipe the place stops; its tag answers nobody any more.
    onStop: async (id) => {
      const p = byId.get(id);
      if (!p) return;
      byId.delete(id);
      if (p.tag) byTag.delete(p.tag);
      const at = places.indexOf(p);
      if (at > 0) places.splice(at, 1);
      p.close();
    },
    log,
  });
  await doors.loadPending();
  // An invitation not claimed in time goes by itself (its share is free again).
  // 5675: the same sweep wipes a removed place after its 30 days.
  const sweepTimer = setInterval(() => { void doors.sweep(); }, 5 * 60 * 1000);
  sweepTimer.unref?.();
  void doors.sweep();
  const door = places[0].handle
    ? startByteListener({ cfg, places: { owner: () => places[0], byTag: (t) => byTag.get(t) ?? null, all: () => places, claims: doors }, throttle, log })
    : { server: null, close() {} };

  // 5995o: the page and the name in the home network stay after linking —
  // only „Verbunden mit {Name} ({AL-ID})“, never a code; the app's search
  // passes a linked Nest over (state=linked).
  const home = await startHome({
    initial: { name: cfg.deviceName, linked: { name: store.get('owner_name') ?? '', alId: store.get('owner_al_id') ?? '' } },
    log,
    consoleFile: join(cfg.dataDir, 'update', 'console.json'),
  });

  const keepAlive = setInterval(() => {}, 60 * 1000);

  const shutdown = (signal) => {
    log(`[nest] ${signal} — Shutdown`);
    clearInterval(keepAlive);
    home.close();
    clearInterval(sweepTimer);
    door.close();
    doors.close();
    for (const p of places) p.close();
    setTimeout(() => process.exit(0), 150);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

/** 5668: the guest places' data dirs (`places/<id>/` with an identity), sorted. */
function findGuestPlaces(dataDir) {
  const root = join(dataDir, 'places');
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[A-Za-z0-9_-]{1,64}$/.test(d.name) && existsSync(join(root, d.name, 'nest.db')))
    .map((d) => ({ id: d.name, dir: join(root, d.name) }))
    .sort((x, y) => x.id.localeCompare(y.id));
}

main().catch((err) => {
  console.error('[nest] Fataler Fehler:', err);
  process.exit(1);
});
