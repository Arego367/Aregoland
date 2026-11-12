/**
 * 454k — Synchroner localStorage-Spiegel des EIGENEN signierten Bundles.
 *
 * Das kanonische Bundle lebt im Signal-Key-Manager (IndexedDB, asynchron) und
 * wird beim App-Start über `manager.setSignalBundle(...)` gesetzt. Damit
 * `createSharePayload` (synchron, u.a. im QR-Render) das eigene Bundle dem
 * Pairing-Payload beilegen kann — ohne den Schlüssel-Code in den
 * Haupt-Bundle zu ziehen —, spiegeln wir es hier synchron lesbar.
 *
 * Es ist rein ÖFFENTLICHES Schlüssel-Material plus die Konto-Signatur (kein
 * privater Schlüssel); localStorage ist dafür der richtige Ort. Dies ist nur der
 * Spiegel — Quelle der Wahrheit bleibt der Key-Manager. Bewusst KEIN Runtime-
 * Import aus `key-manager` (nur der Typ, der beim Build erlischt), damit dieser
 * Spiegel leicht bleibt und aus `share.ts` heraus geladen werden darf.
 */

import type { LocalSignalBundle } from "./key-manager";
import { writeLocal, localKey, localKeyFamily, readLocal, dropLocal } from "@/app/lib/local-store";
import { IDENTITY_SIGNAL_BUNDLE_PREFIX, furtherIdentityOfDevice } from "@/app/lib/identities/keys";

const KEY = localKey("aregoland_local_signal_bundle", {
  stays: "cache",
  why: "Synchron lesbarer Spiegel des eigenen Signal-Bündels; die Quelle bleibt die IndexedDB.",
});

/** Spiegelt das aktuelle eigene Bundle (oder löscht den Spiegel bei `null`). */
export function saveLocalSignalBundle(bundle: LocalSignalBundle | null): void {
  try {
    if (bundle) writeLocal(KEY, JSON.stringify(bundle));
    else localStorage.removeItem(KEY);
  } catch {
    /* kein localStorage — Spiegel optional, P2P-id-Handshake bleibt der Fallback */
  }
}

// 3301 (H2): a further identity of this device (a profile in a Haus) has its
// own Signal store and so its own bundle, signed with its own key. It is offered
// wherever that identity stands (its Haus roster entry, the Haus bundle line) —
// never the page's bundle under the identity's name, and never the other way.
const identityBundleKey = localKeyFamily(IDENTITY_SIGNAL_BUNDLE_PREFIX, {
  stays: "cache",
  why: "Synchron lesbarer Spiegel des Signal-Bündels einer weiteren eigenen Identität; die Quelle bleibt deren IndexedDB.",
});

/** Spiegelt das Bundle einer weiteren eigenen Identität (oder löscht es bei `null`). */
export function saveIdentitySignalBundle(identityId: string, bundle: LocalSignalBundle | null): void {
  if (!identityId) return;
  if (bundle) writeLocal(identityBundleKey(identityId), JSON.stringify(bundle));
  else dropLocal(IDENTITY_SIGNAL_BUNDLE_PREFIX + identityId);
}

/**
 * Liest den gespiegelten eigenen Bundle-Stand (oder `null`). 3301 (H2): with
 * `deviceId`, the bundle of the own identity standing under that id — the
 * page's, or a further identity's; `null` for an id that is not mine.
 */
export function loadLocalSignalBundle(deviceId?: string | null): LocalSignalBundle | null {
  const further = deviceId ? furtherIdentityOfDevice(deviceId) : null;
  try {
    const raw = further ? readLocal(IDENTITY_SIGNAL_BUNDLE_PREFIX + further) : localStorage.getItem(KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as LocalSignalBundle;
    // 3534g: a mirrored v1 bundle (the Signal port's) is no bundle any more;
    // the key manager writes the v2 one at the next start.
    if (!b || b.v !== 2) return null;
    return deviceId && b.deviceId !== deviceId ? null : b;
  } catch {
    return null;
  }
}
