/**
 * Geräte-Selbstlöschung auf signiertes Entkopplungs-/Verlust-Signal
 * (Aufgabe 574, Schalter 4).
 *
 * Türschloss-Prinzip, optional, Default AUS (Einstellung `selfDestructEnabled`
 * in `security-lock.ts`). Wird dieses Gerät von einem ANDEREN Konto-Gerät aktiv
 * entkoppelt oder als verloren gemeldet, löscht es sich beim nächsten Kontakt
 * selbst (`wipeLocalAccount`) — aber NUR auf ein eindeutiges, kryptografisch
 * signiertes Signal, NIEMALS durch Server-Schweigen.
 *
 * ── Warum das sicher ist (HARTE, nicht verhandelbare Bedingung) ──────────────
 * Der Server ist nur ein blinder Briefkasten (Hold-und-Pull): ein Konto-Gerät
 * signiert „Gerät X ist entkoppelt" mit seinem eigenen Geräte-Schlüssel, der
 * Server hinterlegt NUR das Flag + die Signatur (kein Inhalt — eiserne Regel,
 * ein signiertes Bann-Flag ist erlaubt). Das Ziel-Gerät holt das Flag und
 * verifiziert die Signatur **selbst gegen sein lokales Konto-Geräte-Roster**
 * (`account-devices.ts`) — eine Liste, die ausschließlich über den
 * server-blinden P2P-Kanal aufgebaut und selbst-zertifiziert ist (deviceId =
 * Fingerabdruck des Pubkeys). Der Server kennt diese Pubkeys nicht und kann sie
 * nicht in das Roster einschleusen.
 *
 * Folge: ein ausgefallener, leerer, gehackter oder gelöschter Server kann KEINE
 * Löschung erzwingen. Server schweigt / liefert Müll / liefert einen fremden
 * Schlüssel → die Signatur verifiziert nicht gegen das lokale Roster → KEIN
 * Wipe. Abwesenheit/Unsicherheit löscht nie; sie kann höchstens SPERREN
 * (Schalter 1/2), das ist ein anderer Mechanismus.
 *
 * Plattform-Ehrlichkeit: auf der Android-Hülle liegt der Schlüssel im Hardware-
 * Keystore (`unlockedDeviceRequired`), im Browser/Desktop als Software-JWK. Das
 * ändert nichts an der Logik hier, nur an der Stärke des Geräte-Schutzes
 * insgesamt (in der UI ehrlich gekennzeichnet).
 */

import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountRoster } from "@/app/lib/account-devices";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import { isSelfDestructEnabled } from "@/app/auth/security-lock";

/**
 * Kanonische, signierte Zeichenkette eines Widerrufs. Bindet Ziel, Aussteller
 * und Zeitpunkt fest zusammen — so kann eine Signatur nicht auf ein anderes
 * Gerät umgehängt oder mit einer anderen signierten Operation verwechselt werden.
 * Sender (signieren), Server (Spam-Prüfung) und Empfänger (Wipe-Prüfung) bilden
 * exakt dieselbe Zeichenkette.
 */
function revocationData(targetDeviceId: string, issuerDeviceId: string, issuedAt: string): string {
  return `${targetDeviceId}device-revoke${issuerDeviceId}${issuedAt}`;
}

/**
 * AUSSTELLER-Seite: meldet ein anderes Konto-Gerät als entkoppelt/verloren.
 * Signiert das Widerruf-Token mit dem eigenen Geräte-Schlüssel und hinterlegt es
 * im Server-Briefkasten. Gibt `true` zurück, wenn der Server das Flag angenommen
 * hat. Reine Best-Effort-Meldung — der Aufrufer (Geräte-Liste) entkoppelt das
 * Gerät anschließend ohnehin.
 *
 * Hinweis: bei Hardware-Schlüssel-Konten (WebAuthn/Android-Keystore) verlangt
 * `signData` einen bewussten Biometrie-Touch — passt, „als verloren melden" ist
 * eine bewusste, sicherheitskritische Aktion.
 */
export async function reportDeviceRevoked(targetDeviceId: string): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity || !identity.publicKeyJwk || !targetDeviceId) return false;
  // Ein Gerät widerruft nie sich selbst über diesen Pfad.
  if (targetDeviceId === identity.deviceId) return false;

  const issuedAt = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(
      getSigningKey(identity),
      revocationData(targetDeviceId, identity.deviceId, issuedAt),
    );
  } catch {
    return false;
  }

  try {
    const resp = await fetch("/identity/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_device_id: targetDeviceId,
        issuer_device_id: identity.deviceId,
        action: "revoke",
        issued_at: issuedAt,
        signature,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

// Drossel: höchstens alle 15 s wirklich anfragen (die Aufrufer feuern an
// mehreren natürlichen Kontakt-Stellen — onopen, presence_update, Vordergrund).
let lastCheckAt = 0;
const CHECK_THROTTLE_MS = 15_000;

interface RevocationFlag {
  target_device_id: unknown;
  issuer_device_id: unknown;
  action: unknown;
  issued_at: unknown;
  signature: unknown;
}

/**
 * ZIEL-Seite: prüft, ob für DIESES Gerät ein gültiger Widerruf hinterlegt ist,
 * und löscht sich bei positivem, verifiziertem Signal selbst.
 *
 * No-op, wenn Schalter 4 aus ist (Default). Gedrosselt. Holt das Flag vom Server
 * und verifiziert die Signatur AUSSCHLIESSLICH gegen das lokale, P2P-aufgebaute
 * Konto-Geräte-Roster — niemals gegen einen vom Server gelieferten Schlüssel.
 * Jeder Zweifel (kein Flag, unbekannter Aussteller, ungültige Signatur, Server
 * stumm/Fehler) endet ohne Löschung.
 */
export async function maybeCheckRevocation(): Promise<void> {
  if (!isSelfDestructEnabled()) return;
  const now = Date.now();
  if (now - lastCheckAt < CHECK_THROTTLE_MS) return;
  lastCheckAt = now;

  const identity = loadIdentity();
  if (!identity) return;

  let flag: RevocationFlag | null = null;
  try {
    const resp = await fetch("/identity/revocation-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_id: identity.deviceId }),
    });
    if (!resp.ok) return; // Server-Fehler → niemals löschen.
    const data = await resp.json();
    flag = data?.revocation ?? null;
  } catch {
    return; // Server unerreichbar/Timeout → niemals löschen (Schweigen ≠ Verlust).
  }
  if (!flag || typeof flag !== "object") return;

  // Harte Form-Prüfung, bevor irgendetwas vertraut wird.
  if (flag.action !== "revoke") return;
  if (flag.target_device_id !== identity.deviceId) return;
  const issuerId = flag.issuer_device_id;
  const issuedAt = flag.issued_at;
  const signature = flag.signature;
  if (typeof issuerId !== "string" || typeof issuedAt !== "string" || typeof signature !== "string") return;
  if (issuerId === identity.deviceId) return; // selbst ausgestellt → ignorieren.

  // KERN: Signatur gegen das LOKALE, selbst-zertifizierte Roster prüfen — nie
  // gegen einen Server-Schlüssel. Kennt das Gerät den Aussteller nicht, kann es
  // nicht verifizieren → KEIN Wipe (sichere Default-Richtung).
  const issuer = getAccountRoster().find((d) => d.deviceId === issuerId);
  if (!issuer || !issuer.publicKeyJwk) return;

  let valid = false;
  try {
    valid = await verifyAnyIdentitySignature(
      issuer.publicKeyJwk,
      signature,
      revocationData(identity.deviceId, issuerId, issuedAt),
    );
  } catch {
    return;
  }
  if (!valid) return; // ungültige Signatur → KEIN Wipe.

  // Positives, kryptografisch verifiziertes Verlust-Signal eines bekannten
  // Konto-Geräts → dieses Gerät löscht sich und startet leer neu.
  try {
    await wipeLocalAccount();
  } catch {
    // Best-Effort — der Reload startet ohnehin sauber neu.
  }
  try {
    window.location.reload();
  } catch {
    // kein window (SSR/Test) — egal.
  }
}
