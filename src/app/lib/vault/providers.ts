/**
 * Providers: where the lock on the vault's data key lives (`0 App Module.md`
 * 0.88). The vault does not know how a platform keeps a key; it asks the
 * providers of this platform, in order, and uses the first slot that opens.
 *
 * A platform key is added here as one more provider in front of `none`. The
 * data never has to be re-encrypted for it — a slot locks 32 bytes.
 */

import type { VaultSlot } from './header';
import { base64ToBytes, bytesToBase64 } from './header';

export interface VaultProbe {
  /** A slot can be created and opened on this device right now. */
  usable: boolean;
  /**
   * The lock key lives in a store that does not hand it out: a copy of the
   * app's data folder, on another device, opens nothing.
   */
  hardware: boolean;
  /** Why not usable or not hardware-backed — for the text the app shows. */
  reason?: string;
}

export interface VaultProvider {
  readonly kind: string;
  probe(): Promise<VaultProbe>;
  createSlot(dek: Uint8Array): Promise<VaultSlot>;
  /** The data key, or `null` when this slot does not open here. */
  openSlot(slot: VaultSlot): Promise<Uint8Array | null>;
}

/**
 * No lock at all: the data key stands in the header. The data is already in
 * its final encrypted form, but a copy of the folder opens it — this is the
 * state that has to be named, never presented as protection (S7).
 */
export const noneProvider: VaultProvider = {
  kind: 'none',
  async probe() {
    return { usable: true, hardware: false, reason: 'no_hardware_provider' };
  },
  async createSlot(dek) {
    return { kind: 'none', dek: bytesToBase64(dek) };
  },
  async openSlot(slot) {
    if (slot.kind !== 'none' || typeof slot.dek !== 'string') return null;
    const dek = base64ToBytes(slot.dek);
    return dek && dek.length === 32 ? dek : null;
  },
};

/** The providers of this platform, best first. `none` is always last. */
export function vaultProviders(): VaultProvider[] {
  return [noneProvider];
}
