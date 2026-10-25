/**
 * The vault feed (597am, card 13.8): how the own FULL devices keep a browser
 * extension's vault copy current — and give it nothing else.
 *
 * A second `DeviceSyncMesh` with the room prefix `vtrtc:` (the Nest byte
 * transport is the precedent, `nbrtc:`): its own pair rooms with each vault
 * device, apart from device sync. The server lets a vault device into these
 * rooms only, and only with a device of its own account (`vault-devices.js`).
 *
 * On every meeting the full device sends
 *   1. `key`  — the vault key, derived anew from the CURRENT account secret and
 *      sealed to the extension's public key (so a rotation reaches it by itself);
 *   2. `snap` — the whole vault minus the notes, sealed with that key.
 * After every change of the vault (own or synced in), a fresh `snap` goes to
 * every reachable vault device. The only frame a vault device may send is
 * `want` (send me both again); everything else from it is dropped — it is
 * read-only by construction: nothing it says reaches any store here.
 *
 * Since 3828e what the snapshot holds and the `want`-only gate are the core's
 * (`core/src/cards/passwords/feed.rs`, card 0.134.5); the mesh, the keys and
 * the sealing (`vault-material.ts`, WebCrypto, shared with the extension) stay
 * here.
 */

import { getEudiHash, loadIdentity } from "@/app/auth/identity";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import { DeviceSyncMesh } from "@/app/lib/device-sync-mesh";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { PASSWORDS_CHANGED_EVENT } from "./entries";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";
import { VAULT_FILTERS_CHANGED_EVENT, VAULT_FILTER_MENU_EVENT } from "./vault-filters";
import { VAULT_PASSKEYS_CHANGED_EVENT } from "./passkeys";
import { VAULT_ROOM_PREFIX, deriveVaultChannelId, deriveVaultKeyBytes, keyToText, sealSnapshot, type VaultSnapshot } from "./vault-material";
import { listVaultDevices, type VaultDeviceInfo } from "./vault-device-api";

/** Fired with `{ deviceId }` when a vault device asked for the first time — pairing is through. */
export const VAULT_DEVICE_READY_EVENT = "aregoland-vault-device-ready";
/** Fired after the list of vault devices was read anew (the device page re-reads it). */
export const VAULT_DEVICES_CHANGED_EVENT = "aregoland-vault-devices-changed";

/** New or removed extensions are read again after pairing/removal at once; this is only the safety net. */
const RESEED_MS = 5 * 60_000;
/** No account yet (fresh device): look again this often. */
const START_RETRY_MS = 60_000;
const SNAPSHOT_DEBOUNCE_MS = 800;

class VaultFeed {
  private mesh: DeviceSyncMesh | null = null;
  private devices = new Map<string, VaultDeviceInfo>();
  private reachable = new Set<string>();
  private stopped = true;
  private starting: Promise<void> | null = null;
  private reseedTimer: ReturnType<typeof setInterval> | null = null;
  private snapTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly onVaultChanged = () => {
    if (this.snapTimer) clearTimeout(this.snapTimer);
    this.snapTimer = setTimeout(() => {
      for (const peer of this.reachable) void this.sendSnapshot(peer);
    }, SNAPSHOT_DEBOUNCE_MS);
  };

  start(): Promise<void> {
    if (!this.stopped) return Promise.resolve();
    if (!this.starting) this.starting = this.doStart().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async doStart(): Promise<void> {
    const eudi = getEudiHash();
    const identity = loadIdentity();
    if (!eudi || !identity) {
      setTimeout(() => void this.start(), START_RETRY_MS);
      return;
    }
    const channelId = await deriveVaultChannelId(eudi);
    this.stopped = false;
    this.mesh = new DeviceSyncMesh({
      onFrame: (raw, fromPeer) => { void this.onFrame(raw, fromPeer); },
      onPeerReachable: (peerId) => {
        this.reachable.add(peerId);
        void this.sendKeyAndSnapshot(peerId);
      },
    }, VAULT_ROOM_PREFIX);
    this.mesh.start(channelId, identity.deviceId);
    window.addEventListener(PASSWORDS_CHANGED_EVENT, this.onVaultChanged);
    // 597aw: the extension's filter menu follows the own filters and the menu switches.
    window.addEventListener(VAULT_FILTERS_CHANGED_EVENT, this.onVaultChanged);
    window.addEventListener(VAULT_FILTER_MENU_EVENT, this.onVaultChanged);
    window.addEventListener(VAULT_PASSKEYS_CHANGED_EVENT, this.onVaultChanged);
    await this.reseed();
    this.reseedTimer = setInterval(() => void this.reseed(), RESEED_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.reseedTimer) clearInterval(this.reseedTimer);
    if (this.snapTimer) clearTimeout(this.snapTimer);
    this.reseedTimer = this.snapTimer = null;
    if (typeof window !== "undefined") {
      window.removeEventListener(PASSWORDS_CHANGED_EVENT, this.onVaultChanged);
      window.removeEventListener(VAULT_FILTERS_CHANGED_EVENT, this.onVaultChanged);
      window.removeEventListener(VAULT_FILTER_MENU_EVENT, this.onVaultChanged);
      window.removeEventListener(VAULT_PASSKEYS_CHANGED_EVENT, this.onVaultChanged);
    }
    this.mesh?.stop();
    this.mesh = null;
    this.reachable.clear();
  }

  /** Read the account's vault devices again and connect to exactly those. */
  async reseed(): Promise<void> {
    if (this.stopped || !this.mesh) return;
    const list = await listVaultDevices();
    if (!list) return; // no answer: keep what stands rather than tearing links down
    this.devices = new Map(list.map((d) => [d.deviceId, d]));
    for (const peer of [...this.reachable]) if (!this.devices.has(peer)) this.reachable.delete(peer);
    await this.mesh.setPeers([...this.devices.keys()]);
    if (typeof window !== "undefined") window.dispatchEvent(new Event(VAULT_DEVICES_CHANGED_EVENT));
  }

  private async onFrame(raw: string, fromPeer: string): Promise<void> {
    if (!this.devices.has(fromPeer)) return;
    // Read-only: `want` is the one thing a vault device may say (the core's gate).
    await whenCards();
    if (!queryCard<boolean>(CoreCard.Passwords, { feed: { q: "accept", frame: raw } })) return;
    this.reachable.add(fromPeer);
    await this.sendKeyAndSnapshot(fromPeer);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(VAULT_DEVICE_READY_EVENT, { detail: { deviceId: fromPeer } }));
    }
  }

  private async sendKeyAndSnapshot(peerId: string): Promise<void> {
    const device = this.devices.get(peerId);
    if (!device?.publicKeyJwk || !this.mesh) return;
    const key = await deriveVaultKeyBytes(ensureAccountSecret());
    const env = await encryptStringForRecipient(peerId, device.publicKeyJwk, keyToText(key));
    this.mesh.sendTo(peerId, JSON.stringify({ v: 1, t: "key", env }));
    await this.sendSnapshot(peerId, key);
  }

  private async sendSnapshot(peerId: string, keyBytes?: Uint8Array): Promise<void> {
    if (!this.mesh || !this.devices.has(peerId)) return;
    const key = keyBytes ?? (await deriveVaultKeyBytes(ensureAccountSecret()));
    // The vault lives in the core's cards module (card 0.134.5); the core
    // builds what the extension gets — the whole vault minus the notes.
    await whenCards();
    const snapshot = JSON.parse(queryCard<string>(CoreCard.Passwords, { feed: { q: "snapshot", at: Date.now() } })) as VaultSnapshot;
    const frame = await sealSnapshot(key, snapshot);
    this.mesh.sendTo(peerId, JSON.stringify(frame));
  }
}

let feed: VaultFeed | null = null;

export function getVaultFeed(): VaultFeed {
  if (!feed) feed = new VaultFeed();
  return feed;
}

/** At start (BackgroundPiece): feed the account's vault devices, if this device has an account. */
export function initVaultFeed(): void {
  if (typeof window === "undefined") return;
  void getVaultFeed().start();
}
