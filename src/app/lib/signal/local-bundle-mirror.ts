/**
 * 454k — Synchroner localStorage-Spiegel des EIGENEN signierten Signal-Bundles.
 *
 * Das kanonische Bundle lebt im Signal-Key-Manager (IndexedDB, asynchron) und
 * wird beim App-Start über `manager.setSignalBundle(...)` gesetzt. Damit
 * `createSharePayload` (synchron, u.a. im QR-Render) das eigene Bundle dem
 * Pairing-Payload beilegen kann — ohne den schweren libsignal-Chunk in den
 * Haupt-Bundle zu ziehen —, spiegeln wir es hier synchron lesbar.
 *
 * Es ist rein ÖFFENTLICHES Schlüssel-Material plus die Konto-Signatur (kein
 * privater Schlüssel); localStorage ist dafür der richtige Ort. Dies ist nur der
 * Spiegel — Quelle der Wahrheit bleibt der Key-Manager. Bewusst KEIN Runtime-
 * Import aus `key-manager` (nur der Typ, der beim Build erlischt), damit dieser
 * Spiegel libsignal-frei bleibt und aus `share.ts` heraus geladen werden darf.
 */

import type { LocalSignalBundle } from "./key-manager";
import { writeLocal, localKey } from "@/app/lib/local-store";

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

/** Liest den gespiegelten eigenen Bundle-Stand (oder `null`). */
export function loadLocalSignalBundle(): LocalSignalBundle | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as LocalSignalBundle;
    return b && b.v === 1 ? b : null;
  } catch {
    return null;
  }
}
