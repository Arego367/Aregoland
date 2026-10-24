/**
 * Die Geräte-ID (Arego-ID eines Geräts) aus dem öffentlichen Schlüssel — aus
 * `crypto.ts` herausgelöst (3724), damit die Browser-Erweiterung sie ohne die
 * Hüllen-Brücke (`native/bridge.ts`) und damit ohne die halbe App bündelt.
 * Nur WebCrypto, kein Import.
 */

const DEVICE_KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" } as const;

/**
 * Aufgabe 329a: Breite der Geräte-ID in Bytes des SHA-256-Fingerabdrucks.
 * 12 Bytes = 96 Bit (24 Hex-Zeichen) — die Geburtstags-Schwelle liegt damit bei
 * ~2,8·10¹⁴ IDs, eine zufällige Kollision ist praktisch ausgeschlossen. Bisher
 * 6 Bytes (48 Bit). Bestehende kurze 6-Byte-IDs bleiben gültig: ihre Hex-Zeichen
 * sind das Präfix derselben Hash-Bytes, der selbst-zertifizierende Server-Pfad
 * akzeptiert beide Breiten (siehe server.js `deviceIdSelfCertifies`). Neue Geräte
 * bekommen die volle 12-Byte-ID.
 */
const DEVICE_ID_BYTES = 12;

/**
 * Aufgabe 376: Formatiert die ersten `DEVICE_ID_BYTES` eines SHA-256-Hashes als
 * Geräte-ID — reines Kleinbuchstaben-Hex ohne Präfix und ohne Trenner
 * (z.B. `1a2b3c4d5e6f7a8b9c0d1e2f` bei 12 Bytes). Die Geräte-ID ist eine rein
 * interne Routing-/Verschlüsselungs-Adresse und wird dem Nutzer nicht mehr als
 * „seine ID" gezeigt (das ist die AL-ID); das frühere `AC-`-Präfix entfällt.
 * Bestands-IDs im alten `AC-…`-Format bleiben gültig (siehe `isDeviceId` und die
 * normalisierende Selbst-Zertifizierung auf dem Server).
 */
function formatDeviceId(hash: Uint8Array): string {
  return Array.from(hash.slice(0, DEVICE_ID_BYTES))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Aufgabe 376: Erkennt einen Geräte-ID-Fingerabdruck — sowohl das neue reine
 * Hex-Format (12 oder 24 Hex-Zeichen, 48-/96-Bit) als auch das frühere
 * `AC-`-Gruppen-Format. Genutzt überall, wo bisher `startsWith('AC-')` einen
 * „echten" kryptografischen Kontakt von anderem Text (Gruppen, Platzhalter)
 * unterschied.
 */
export function isDeviceId(value: string): boolean {
  const v = (value ?? "").trim();
  if (/^[0-9a-fA-F]{12}$/.test(v) || /^[0-9a-fA-F]{24}$/.test(v)) return true;
  return /^AC-[0-9A-Fa-f]{2,4}(-[0-9A-Fa-f]{2,4})+$/.test(v);
}

/** Leitet die Geräte-ID aus dem öffentlichen Schlüssel ab (96-Bit-SHA-256-Fingerabdruck) */
export async function deriveDeviceId(publicKey: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  return formatDeviceId(hash);
}

/** Leitet die Arego-ID direkt aus einem ECDSA-P-256 JWK ab (Convenience-Wrapper). */
export async function deriveDeviceIdFromJwk(publicKeyJwk: JsonWebKey): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", publicKeyJwk, DEVICE_KEY_ALGO, true, ["verify"]);
  return deriveDeviceId(key);
}
