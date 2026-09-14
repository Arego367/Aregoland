/**
 * Siegel-Schlüssel eines Geräts (876y) — der Weg, wie ein Gerät mit
 * HARDWARE-Identität einen verschlossenen Umschlag überhaupt öffnen kann.
 *
 * **Das Problem.** Die Geräte-Kopplung (Tür C, `device-pairing.ts`) schickt den
 * Konto-Anker E2E-verschlüsselt an das neue Gerät: Der Sender macht ECDH gegen
 * dessen öffentlichen Schlüssel, der Empfänger entschlüsselt mit seinem privaten.
 * Auf der Android-Hülle liegt der Identitäts-Schlüssel aber im **Android
 * Keystore** (`keyType: 'android-keystore'`, jede frische Installation — die
 * Hülle meldet `hardwareKeystore: true`). Ein Keystore-Schlüssel verlässt die
 * Hardware nie: es gibt kein `privateKeyJwk`, und die WebView-WebCrypto kann mit
 * ihm kein ECDH rechnen (ein nativer Schlüssel-Einigungs-Weg existiert nicht).
 * `decodeReceivedAccountAnchor` brach darum mit `device_pairing_no_software_key`
 * ab — das neue Gerät koppelte sich nie und schickte auch keine Quittung, und
 * das scannende Gerät zeigte nach 20 s „beide Geräte müssen online sein"
 * (Aras' Befund, Deckblatt 876). Betroffen war JEDE Kopplung auf ein
 * Android-Hüllen-Gerät, nicht nur der Verwalter-Weg.
 *
 * **Die Lösung.** Ein Gerät ohne verwendbaren Software-Schlüssel legt sich
 * zusätzlich ein reines **Siegel-Schlüsselpaar** an (ECDH P-256, Software). Es
 * dient AUSSCHLIESSLICH zum Öffnen zugestellter Umschläge:
 *
 * * **Es unterschreibt nichts.** Identität, Eigentümer-Nachweis und jede Signatur
 *   bleiben beim Hardware-Schlüssel — der Sicherheits-Kern wird NICHT aufgeweicht.
 *   Die Geräte-ID bleibt der Fingerabdruck des Identitäts-Schlüssels, die
 *   Selbst-Zertifizierung im QR prüft weiter genau den.
 * * **Es verlässt das Gerät nie** — kein Geräte-Abgleich, keine Cloud, kein
 *   Server. Nur der ÖFFENTLICHE Teil reist mit, im Koppel-Code des Geräts.
 * * **Nur wo nötig.** Ein Gerät mit Software-Identität legt gar keinen an und
 *   sendet den unveränderten zweiteiligen Koppel-Code — dort ändert sich nichts,
 *   also kann dort auch nichts kaputtgehen.
 *
 * Was ein Angreifer damit gewinnen könnte: Wer den privaten Siegel-Schlüssel
 * eines Geräts stiehlt, kann an dieses Gerät gerichtete Umschläge öffnen. Er
 * müsste dafür den lokalen Speicher des Geräts haben — dann läge auf einem
 * Software-Konto ohnehin der ganze Identitäts-Schlüssel offen. Für das
 * Hardware-Konto bleibt der Unterschied echt: Unterschreiben (und damit die
 * Identität übernehmen) kann er weiterhin NICHT.
 *
 * EISERNE REGEL: Eigenbau über die Plattform-WebCrypto, dieselben Primitive wie
 * die Geräte-Identität — keine Fremd-Abhängigkeit. Nichts davon liegt am Server.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const SEAL_KEY_STORAGE = localKey("aregoland_device_seal_key", {
  stays: "secret",
  why: "Privater Siegel-Schlüssel dieses Geräts; nur der öffentliche Teil reist im Koppel-Code.",
});

interface DeviceSealKeyRecord {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

function loadSealKey(): DeviceSealKeyRecord | null {
  try {
    const raw = localStorage.getItem(SEAL_KEY_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.publicKeyJwk || !parsed?.privateKeyJwk) return null;
    return parsed as DeviceSealKeyRecord;
  } catch {
    return null;
  }
}

/**
 * Legt den Siegel-Schlüssel an, falls noch keiner da ist, und gibt ihn zurück.
 * Idempotent — ein einmal angelegter Schlüssel wird NIE ersetzt: sonst könnte das
 * Gerät einen bereits unterwegs befindlichen Umschlag nicht mehr öffnen.
 */
export async function ensureDeviceSealKey(): Promise<DeviceSealKeyRecord> {
  const existing = loadSealKey();
  if (existing) return existing;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"],
  );
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const record: DeviceSealKeyRecord = {
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
  };
  writeLocal(SEAL_KEY_STORAGE, JSON.stringify(record));
  return record;
}

/** Privater Siegel-Schlüssel dieses Geräts, oder null wenn keiner angelegt ist. */
export function getDeviceSealPrivateKey(): JsonWebKey | null {
  return loadSealKey()?.privateKeyJwk ?? null;
}

/** Öffentlicher Siegel-Schlüssel dieses Geräts, oder null wenn keiner angelegt ist. */
export function getDeviceSealPublicKey(): JsonWebKey | null {
  return loadSealKey()?.publicKeyJwk ?? null;
}
