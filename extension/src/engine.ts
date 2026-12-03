/**
 * The extension's engine (597av, `13 Passwords Module.md` 13.9): the part that
 * talks to the network. In Chrome it runs in the offscreen document (a service
 * worker has no WebRTC), in Firefox inside the background page.
 *
 * Two jobs:
 *   1. **Pairing** — listen on the own inbox (proof in the `join`, like the
 *      Nest, `daemon/nest/account-pairing.js`) and COLLECT the parcels sealed to
 *      this extension. Any of them opens — everyone who saw the QR knows id and
 *      public key — so the one taken is the one whose code the person typed in.
 *   2. **The feed** — the app's own pair-room mesh with prefix `vtrtc:`
 *      (`src/app/lib/device-sync-mesh.ts`, the same code the own devices run),
 *      `want` at every meeting, then `key` (sealed to this extension) and
 *      `snap` (sealed with that key). Read only: it never sends anything else.
 *
 * Holds keys in memory only; `stop()` forgets them.
 */

import { dropEverything, holdIdentity } from "./storage-shim";
import { DeviceSyncMesh } from "@/app/lib/device-sync-mesh";
import { decryptStringFromSender, isEncryptedRecipientName } from "@/app/lib/cross-owner-crypto";
import { VAULT_ANCHOR_TYPE, VAULT_ROOM_PREFIX, type VaultAnchor, type VaultSnapshot } from "@/app/lib/passwords/vault-material";
import { keyFromText, openSnapshot, parseVaultFrame } from "./vault-frames";
import { SERVER_HTTP, SERVER_WS } from "./config";
import type { DeviceKey } from "./sealed-store";

export type EngineEvent =
  | { kind: "anchor-arrived"; count: number }
  | { kind: "snapshot"; snapshot: VaultSnapshot }
  | { kind: "peers"; peers: string[] }
  | { kind: "removed" };

const PEERS_EVERY_MS = 5 * 60_000;
const INBOX_RETRY_MS = 5_000;
/** After a refused listen the retry backs off up to this (3384l) — never every 5 s for good. */
const INBOX_RETRY_MAX_MS = 5 * 60_000;
const MAX_ANCHORS = 32;

const enc = new TextEncoder();

async function sign(device: DeviceKey, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", device.privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(text)));
  return btoa(String.fromCharCode(...sig));
}

/** The line-bound join proof for the own inbox (auth_v 3, purpose `join`). */
async function inboxJoin(device: DeviceKey, nonce: string): Promise<Record<string, unknown>> {
  const timestamp = String(Date.now());
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const full = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const sessionJwk = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
  const signature = await sign(device, `aregoland/ws-session/v1|${device.deviceId}|${sessionJwk.x}|${sessionJwk.y}|${timestamp}`);
  const binding = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey,
    enc.encode(`aregoland/ws-bind/v1|${device.deviceId}|${nonce}|join|`)));
  return {
    type: "join", roomId: `inbox:${device.deviceId}`, deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk,
    timestamp, signature, auth_v: 3, session_jwk: sessionJwk, binding: btoa(String.fromCharCode(...binding)),
  };
}

function isAnchor(v: unknown): v is VaultAnchor {
  const a = v as Partial<VaultAnchor> | null;
  return !!a && a.v === 1 && a.kind === "vault" && typeof a.channel === "string" && Array.isArray(a.peers)
    && a.peers.every((p) => typeof p === "string") && typeof a.pair_code === "string" && typeof a.from === "string";
}

export class Engine {
  private inbox: WebSocket | null = null;
  private inboxClosed = true;
  private anchors: VaultAnchor[] = [];
  private inboxRefusals = 0;
  private mesh: DeviceSyncMesh | null = null;
  private device: DeviceKey | null = null;
  private vaultKey: Uint8Array | null = null;
  private peersTimer: ReturnType<typeof setInterval> | null = null;
  private feedChannel: string | null = null;
  private frames: Promise<void> = Promise.resolve();

  constructor(private readonly emit: (event: EngineEvent) => void) {}

  // ── 1. pairing ─────────────────────────────────────────────────────────

  listenInbox(device: DeviceKey): void {
    this.device = device;
    if (!this.inboxClosed) return;
    this.inboxClosed = false;
    this.anchors = [];
    this.inboxRefusals = 0;
    const connect = () => {
      if (this.inboxClosed) return;
      const ws = new WebSocket(SERVER_WS);
      this.inbox = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: "auth_challenge_request" }));
      ws.onmessage = async (ev) => {
        let msg: Record<string, unknown>;
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        if (msg.type === "auth_challenge" && typeof msg.nonce === "string") {
          ws.send(JSON.stringify(await inboxJoin(device, msg.nonce)));
          return;
        }
        if (msg.type === "inbox_listen_refused") { this.inboxRefusals++; ws.close(); return; }
        if (msg.type !== VAULT_ANCHOR_TYPE || typeof msg.sealed !== "string") return;
        // Only a sealed parcel counts — the decrypt helper would pass plain text through.
        if (!isEncryptedRecipientName(msg.sealed)) return;
        try {
          const parsed = JSON.parse(await decryptStringFromSender(device.privateKeyJwk, device.deviceId, msg.sealed));
          if (!isAnchor(parsed)) return;
          // 3384l: full, the oldest goes — a flood of parcels from whoever saw
          // the QR must not shut out the one the own phone sends now.
          if (this.anchors.length >= MAX_ANCHORS) this.anchors.shift();
          this.anchors.push(parsed);
          this.emit({ kind: "anchor-arrived", count: this.anchors.length });
        } catch {
          /* not for us, or broken */
        }
      };
      ws.onclose = () => {
        if (this.inboxClosed) return;
        setTimeout(connect, Math.min(INBOX_RETRY_MS * 2 ** this.inboxRefusals, INBOX_RETRY_MAX_MS));
      };
      ws.onerror = () => { try { ws.close(); } catch { /* closed */ } };
    };
    connect();
  }

  /** The parcel whose code the person typed — or null. Stops listening when found. */
  takeAnchor(code: string): VaultAnchor | null {
    const typed = code.trim().toUpperCase().replace(/\s+/g, "");
    const hit = this.anchors.find((a) => a.pair_code.toUpperCase() === typed) ?? null;
    if (hit) this.stopInbox();
    return hit;
  }

  stopInbox(): void {
    this.inboxClosed = true;
    try { this.inbox?.close(); } catch { /* closed */ }
    this.inbox = null;
  }

  // ── 2. the feed ────────────────────────────────────────────────────────

  /**
   * Asked again on every wake of the background — a running feed for the same
   * channel stays (tearing it down would drop the link mid-handshake).
   */
  async startFeed(device: DeviceKey, channel: string, peers: string[]): Promise<void> {
    if (this.mesh && this.feedChannel === channel && this.device?.deviceId === device.deviceId) return;
    this.stopFeed();
    this.feedChannel = channel;
    this.device = device;
    holdIdentity(device);
    this.mesh = new DeviceSyncMesh({
      // One after the other: a `snap` must not overtake the `key` still being opened.
      onFrame: (raw) => { this.frames = this.frames.then(() => this.onFrame(raw)).catch(() => {}); },
      onPeerReachable: (peerId) => { this.mesh?.sendTo(peerId, JSON.stringify({ v: 1, t: "want" })); },
    }, VAULT_ROOM_PREFIX);
    this.mesh.start(channel, device.deviceId);
    await this.mesh.setPeers(peers);
    void this.refreshPeers();
    this.peersTimer = setInterval(() => void this.refreshPeers(), PEERS_EVERY_MS);
  }

  private async onFrame(raw: string): Promise<void> {
    const frame = parseVaultFrame(raw);
    if (!frame || !this.device) return;
    if (frame.t === "key") {
      if (!isEncryptedRecipientName(frame.env)) return;
      try {
        this.vaultKey = keyFromText(await decryptStringFromSender(this.device.privateKeyJwk, this.device.deviceId, frame.env));
      } catch {
        /* not ours */
      }
      return;
    }
    if (frame.t === "snap" && this.vaultKey) {
      const snapshot = await openSnapshot(this.vaultKey, frame);
      if (snapshot) this.emit({ kind: "snapshot", snapshot });
    }
  }

  /** Ask the server which own devices to feed from; „not a vault device" means removed. */
  async refreshPeers(): Promise<void> {
    const device = this.device;
    if (!device) return;
    try {
      const timestamp = String(Date.now());
      const resp = await fetch(`${SERVER_HTTP}/identity/vault-peers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_id: device.deviceId, public_key_jwk: device.publicKeyJwk, timestamp,
          signature: await sign(device, device.deviceId + "vault_peers" + timestamp),
        }),
      });
      // 3384l: removed only when the server SAYS so — a 404 of a proxy, an
      // older server or a missing route is no removal (that one is for good).
      if (resp.status === 404) {
        const body = (await resp.json().catch(() => null)) as { error?: unknown } | null;
        if (body?.error === "not_a_vault_device") { this.emit({ kind: "removed" }); this.stopFeed(); }
        return;
      }
      if (!resp.ok) return;
      const data = (await resp.json()) as { peers?: unknown };
      const peers = Array.isArray(data.peers) ? data.peers.filter((p): p is string => typeof p === "string") : null;
      if (!peers) return;
      await this.mesh?.setPeers(peers);
      this.emit({ kind: "peers", peers });
    } catch {
      /* offline: keep the peers we have */
    }
  }

  stopFeed(): void {
    if (this.peersTimer) clearInterval(this.peersTimer);
    this.peersTimer = null;
    this.mesh?.stop();
    this.mesh = null;
    this.feedChannel = null;
    this.vaultKey = null;
  }

  stop(): void {
    this.stopInbox();
    this.stopFeed();
    this.device = null;
    this.anchors = [];
    dropEverything();
  }
}
