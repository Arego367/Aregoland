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
// Kein UI, keine Audio/Video-Pfade, keine privaten 1:1-Sessions. Anrufe
// werden im Handler-Stack strukturell ignoriert (kein Pfad zur Verarbeitung).

import { loadConfig } from './config.js';
import { loadOrCreateIdentity } from './identity.js';
import { openDaemonStore } from './store.js';
import { runPairing } from './pairing.js';
import { createStorageAdapter } from './storage.js';
import { createHandlers } from './handlers.js';
import { createWsClient } from './ws-client.js';

const log = (...args) => console.log(...args);

async function main() {
  const cfg = loadConfig();
  log(`[daemon] Start — server=${cfg.serverUrl}, ws=${cfg.wsUrl}, data=${cfg.dataDir}`);

  const identity = await loadOrCreateIdentity(cfg.dataDir);
  log(`[daemon] Identität geladen (Public-Key x=${identity.publicKeyJwk.x.slice(0, 12)}…)`);

  const store = openDaemonStore(cfg.dataDir);

  let pairing = store.loadPairingSnapshot();
  if (!pairing) {
    log('[daemon] Noch nicht gepairt — Pairing-Flow startet …');
    const node = await runPairing({
      serverUrl: cfg.serverUrl,
      publicKeyJwk: identity.publicKeyJwk,
      privateKeyJwk: identity.privateKeyJwk,
      proposedLabel: cfg.proposedLabel,
      pollMs: cfg.pairingPollMs,
      log,
    });
    store.savePairingSnapshot(node);
    pairing = store.loadPairingSnapshot();
  } else {
    log(`[daemon] Gepairt als ${pairing.node_id} (Space ${pairing.space_id}, ${pairing.scoped_rooms.length} scoped_rooms)`);
  }

  const storage = createStorageAdapter(cfg.storage, log);
  await storage.testConnection();

  const handlers = createHandlers({ store, storage, log });

  const wsClient = createWsClient({
    wsUrl: cfg.wsUrl,
    identity,
    pairing,
    handlers,
    reconnectDelayMs: cfg.reconnectDelayMs,
    log,
  });
  wsClient.start();

  const shutdown = (signal) => {
    log(`[daemon] ${signal} — Shutdown`);
    wsClient.stop();
    store.close();
    setTimeout(() => process.exit(0), 200);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[daemon] Fataler Fehler:', err);
  process.exit(1);
});
