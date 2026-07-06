/**
 * Zwei-Türen-Onboarding (Aufgabe 441h) — gemeinsame Kern-Aktionen für die
 * Aktivierung eines Kontos. Beide Türen schreiben am Ende den Aktivierungs-Anker
 * `verified` (Tür A) bzw. den Kind-Status (Tür B). Genutzt vom OnboardingScreen
 * sowie von FskTab (EUDI) und FamilyTab (Verwalter-Anbinden), damit die
 * Netzwerk-/Krypto-Logik nur an einer Stelle lebt.
 */
import { getSigningKey, setKindStatus, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { saveFsk, type FskStatus } from "@/app/auth/fsk";

/**
 * Tür A — EUDI-Hochstufung. Signiert den Eigentümer-Nachweis
 * (`<id>eudi_upgrade<level><ts>`, Aufgabe 284), meldet die Stufe an den Server
 * und schreibt den verifizierten FSK-Status lokal. `serverOk=false` heißt: lokal
 * gesetzt, der Server war gerade nicht erreichbar und holt die Stufe nach.
 *
 * 694 (Aras-Grundsatz): DAS ist der EUDI-Platzhalter — die Alters-Quelle des
 * Kindes. Das Kind (bzw. der Erwachsene) weist sich hier SELBST aus; `method:'eudi'`
 * markiert das verbürgte Alter, `eudiHash` ist der Anker. In der Testphase kommt
 * `level` noch aus der Selbstauskunft (Onboarding/FskTab), an genau der Stelle, wo
 * später der echte EUDI-Wallet-Rückgabewert sitzt. Zum Live-Gang genügt darum eine
 * kleine Änderung: statt der selbst gewählten Stufe + Mock-Hash
 * (generateEudiHashCandidate) liefert das Wallet Alter + verbürgten Hash — die
 * Architektur (dieser Aufruf, `/fsk/eudi-upgrade`, der FskStatus) bleibt gleich.
 * Der Verwalter-Kanal setzt bewusst KEIN Alter mehr (nur 0↔6-Feinjustierung).
 */
export async function upgradeFskViaEudi(
  identity: UserIdentity,
  level: 6 | 12 | 16 | 18,
  eudiHash: string,
): Promise<{ serverOk: boolean; fsk: FskStatus }> {
  let serverOk = false;
  try {
    const ts = new Date().toISOString();
    const sig = await signData(getSigningKey(identity), identity.deviceId + 'eudi_upgrade' + level + ts);
    const resp = await fetch('/fsk/eudi-upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: identity.deviceId,
        verified_age: level,
        signature: sig,
        timestamp: ts,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    serverOk = resp.ok;
  } catch { serverOk = false; }
  const fsk: FskStatus = {
    level,
    verified: true,
    verifiedAt: new Date().toISOString(),
    method: 'eudi',
    eudiHash,
  };
  saveFsk(fsk);
  return { serverOk, fsk };
}

export interface GuardianLinkResult {
  ok: boolean;
  /** HTTP-Status der `/child-link`-Antwort (0 bei Netzwerkfehler). */
  status: number;
  /** Server-Fehlercode für childLinkErrorMessage; `'network'` bei Verbindungsfehler. */
  errorCode: string;
}

/**
 * Tür B — Kind-Gerät an einen Verwalter koppeln. Signiert die Verknüpfung
 * (`<childId>child_link<parentId><ts>`) und fragt den Server. Erst bei
 * bestätigter Verknüpfung werden Kind-Status + FSK-0-Default lokal gesetzt
 * (sonst verwaister Zustand, Aufgabe 316c). `verified` bleibt false — die Stufe
 * setzt der Verwalter (applyGuardianFsk).
 */
export async function linkToGuardian(
  identity: UserIdentity,
  parentId: string,
): Promise<GuardianLinkResult> {
  const childId = identity.deviceId;
  let resp: Response;
  try {
    const ts = new Date().toISOString();
    const sig = await signData(getSigningKey(identity), childId + 'child_link' + parentId + ts);
    resp = await fetch('/child-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        child_id: childId,
        parent_id: parentId,
        child_public_key_jwk: identity.publicKeyJwk,
        signature: sig,
        timestamp: ts,
      }),
    });
  } catch {
    return { ok: false, status: 0, errorCode: 'network' };
  }
  if (!resp.ok) {
    let errorCode = "";
    try { errorCode = (await resp.json())?.error ?? ""; } catch { /* kein JSON-Body */ }
    return { ok: false, status: resp.status, errorCode };
  }
  setKindStatus(parentId);
  saveFsk({ level: 0, verified: false, verifiedAt: null, method: null });
  return { ok: true, status: resp.status, errorCode: "" };
}
