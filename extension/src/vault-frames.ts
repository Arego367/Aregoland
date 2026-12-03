/**
 * What the vault device (the browser extension, 597r; card 13 13.8) reads
 * from the frames its owner's full devices send — the extension's side of
 * `lib/passwords/vault-material.ts`'s wire:
 *
 *   `key`   the vault key, sealed for this device's key (opened by the
 *           engine with `decryptStringFromSender`, then read by `keyFromText`)
 *   `snap`  the snapshot, AES-GCM with the vault key (`openSnapshot`)
 *
 * The app's own side runs on the core since 3828e (card 13 part `feed`: the
 * snapshot it seals and the gate that lets only `want` in; `formats::vault::
 * VaultFrame`); the extension carries no core (cover 3724), so this reading
 * lives here, in the extension (4460ab — it left `src/app/lib`, where no app
 * code called it any more). It is held to the core by the vectors:
 * `vault-feed.json`'s frames are read through `parseVaultFrame` and replayed by
 * `core/tests/vectors_vault_feed.rs`; `vault.json` opens a sealed snapshot
 * and a key frame with these functions.
 */
import { VAULT_FRAME_VERSION, type VaultFrame, type VaultSnapshot } from "@/app/lib/passwords/vault-material";

function unb64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function parseVaultFrame(raw: string): VaultFrame | null {
  try {
    const f = JSON.parse(raw) as Record<string, unknown>;
    if (f?.v !== VAULT_FRAME_VERSION) return null;
    if (f.t === "want") return { v: 1, t: "want" };
    if (f.t === "key" && typeof f.env === "string") return { v: 1, t: "key", env: f.env };
    if (f.t === "snap" && typeof f.iv === "string" && typeof f.ct === "string") return { v: 1, t: "snap", iv: f.iv, ct: f.ct };
    return null;
  } catch {
    return null;
  }
}

/** `null` for a frame sealed with another key (rotated secret, foreign account). */
export async function openSnapshot(keyBytes: Uint8Array, frame: { iv: string; ct: string }): Promise<VaultSnapshot | null> {
  try {
    const key = await crypto.subtle.importKey("raw", keyBytes as BufferSource, { name: "AES-GCM" }, false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(frame.iv) as BufferSource }, key, unb64(frame.ct) as BufferSource);
    const snap = JSON.parse(new TextDecoder().decode(plain)) as VaultSnapshot;
    return snap?.v === 1 && Array.isArray(snap.items) ? snap : null;
  } catch {
    return null;
  }
}

/** The vault key from the opened `key` frame: 32 bytes, or nothing. */
export function keyFromText(text: string): Uint8Array | null {
  try {
    const k = unb64(text);
    return k.length === 32 ? k : null;
  } catch {
    return null;
  }
}
