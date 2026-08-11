/**
 * Zwei-Türen-Onboarding (Aufgabe 441h) — gemeinsame Kern-Aktionen für die
 * Aktivierung eines Kontos. Beide Türen schreiben am Ende den Aktivierungs-Anker
 * `verified` (Tür A) bzw. den Kind-Status (Tür B). Genutzt vom OnboardingScreen
 * sowie von FskTab (EUDI) und FamilyTab (Verwalter-Anbinden), damit die
 * Netzwerk-/Krypto-Logik nur an einer Stelle lebt.
 */
import { getSigningKey, setKindStatus, isChildAccount, getEudiHash, generateEudiHashCandidate, registerEudiHash, ensureEudiHashRegistered, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { saveFsk, loadFsk } from "@/app/auth/fsk";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import { addGuardianAnchor } from "@/app/lib/guardian-anchors";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";

/**
 * 1056b — `upgradeFskViaEudi` ist WEG.
 *
 * Die Funktion nahm eine in der App gewählte Stufe (6/12/16/18) entgegen, meldete
 * sie an `POST /fsk/eudi-upgrade` und schrieb sie lokal als „verifiziert". Die
 * Signatur bewies dabei nur, WER fragt — nicht, dass die Zahl stimmt. Das war
 * Selbstauskunft, und die fällt mit P1 weg (Aras, Deckblatt 1041): die Stufe setzt
 * nur noch ein Sorgeberechtigter fürs Kind oder wir von Hand nach geprüftem
 * Nachweis. Der Server-Endpunkt ist im selben Zug entfernt.
 *
 * Was Tür A stattdessen tut, steht in {@link createOwnAccount}: Konto anlegen,
 * mehr nicht. Die Stufe kommt danach vom Server (`/whoami`, `auth_ok`,
 * `account_fsk_synced`) — die App spiegelt sie nur noch.
 */

/**
 * Tür A — eigenes Konto anlegen. Legt den Konto-Anker (EUDI-Hash) und das
 * Konto-Geheimnis an und meldet den Anker beim Server. Das Konto entsteht dabei
 * im sichersten Zustand: FSK 0, nicht bestätigt (P1).
 *
 * Der Anker ist NUR der Konto-Treffpunkt (Mehrgeräte-Kopplung, Wiederherstellung,
 * Sperrbildschirm) — er verbürgt KEIN Alter. Er entsteht hier trotzdem, denn ohne
 * ihn könnte das Konto später kein zweites Gerät koppeln und sich nicht
 * zurückholen. Zum Live-Gang (~2027) liefert die EUDI-Wallet die Quelle dieses
 * Werts; an dieser Funktion ändert das nichts.
 *
 * Gibt den Anker zurück. Idempotent: ein schon vorhandener Anker wird
 * wiederverwendet und nur beim Server nachgemeldet.
 */
export async function createOwnAccount(): Promise<string> {
  const hash = getEudiHash() ?? generateEudiHashCandidate();
  // 662: Erstes Gerät des Kontos → Konto-Geheimnis erzeugen (client-only Seed für
  // Sync-/Cloud-Schlüssel; geht nie zum Server, weitere Geräte bekommen es über
  // die Geräte-Kopplung).
  ensureAccountSecret();
  // 611j: Server-Anker immer anbieten, auch wenn der Hash lokal schon liegt —
  // sonst bleibt ein Gerät, dessen Anker-Registrierung mal abbrach, ohne
  // Konto-Anker. Idempotent: ist der Anker da, passiert nichts.
  await registerEudiHash(hash);
  return hash;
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
  // 834: Den gescannten/getippten Verwalter OUT-OF-BAND verankern, BEVOR der
  // Kind-Status gesetzt wird. Der Anker ist die Wahrheitsquelle dafür, wer
  // Verwalter sein darf — nur eine hier bezeugte ID darf das server-autoritative
  // auth_ok/child_linked später lokal nachziehen.
  addGuardianAnchor(parentId);
  setKindStatus(parentId);
  saveFsk({ level: 0, verified: false, verifiedAt: null, method: null });
  // 755 (Support #84): dem frisch verknüpften Kind sofort den Konto-Anker geben,
  // damit es später ein zweites Gerät koppeln kann (der Verwalter richtet es auf
  // dem Kind-Handy ein). Fire-and-forget — der lokale Hash + das Konto-Geheimnis
  // sind synchron gesetzt, die Server-Registrierung läuft best-effort im
  // Hintergrund. Die Verknüpfung selbst gilt bereits (Server hat bestätigt).
  void ensureChildAccountAnchor();
  // 834 (Weg a): Das Verknüpfen ist ein interaktiver Einrichtungs-Moment — hier den
  // einmaligen Beglaubigungs-Tipp setzen, der den (touch-freien) Konto-Schlüssel des
  // Kindes an sein Gerät bindet. Nötig für die signierte Kind→Verwalter-Bridge (834p);
  // bei Software-Konten läuft es touch-frei. Fire-and-forget: die Verknüpfung selbst
  // gilt schon (Server hat bestätigt), die Beglaubigung ist Zusatz.
  void ensureAccountKeyCert({ allowTouch: true });
  return { ok: true, status: resp.status, errorCode: "" };
}

/**
 * 755 (Aras W/Y, Support #84) — Konto-Anker fürs verknüpfte Kind.
 *
 * Ein per Verwalter-Verknüpfung (Tür B) eingerichtetes Kind (FSK 0/6, kein EUDI)
 * hat sonst KEINEN `eudi_hash` — den Treffpunkt, über den seine eigenen Geräte
 * sich finden und koppeln. Ohne ihn bricht das Gerät-Koppeln beim Anker-Senden
 * ab (`device_pairing_no_eudi_hash`, `device-pairing.ts`). Der AUSDRÜCKLICHE
 * Verwalter-Link-Akt ist die Vertrauens-Bestätigung, die bei einem Kind ohne
 * EUDI sonst der Ausweis wäre (nur FSK 0/6; ab FSK 12 bleibt EUDI Pflicht).
 *
 * Der Anker ist NUR Multi-Gerät-Treffpunkt, KEINE Alters-Verbürgung:
 * `registerEudiHash` setzt bloß `fsk.eudiHash` und schreibt server-seitig nur die
 * `eudi_hash`-Spalte (`UPDATE user_auth SET eudi_hash` — guardian_1/fsk_stufe
 * bleiben, die Verwalter-Beziehung bricht nicht). FSK bleibt 0 / `method:null`,
 * `isEudiVerifiedAge()` bleibt false → das Kind wird dadurch NICHT auffindbar.
 * Idempotent + selbst-gesichert: kein Kind oder Anker schon da (z.B. Kind kam
 * über Tür A) → passiert nichts.
 */
export async function ensureChildAccountAnchor(): Promise<void> {
  if (!isChildAccount()) return;
  // Nur FSK 0/6 (kein EUDI). Ab FSK 12 ist EUDI Pflicht — so ein Kind holt sich
  // den Anker über die echte EUDI-Hochstufung (Tür A/FskTab), NIE als Mock hier.
  if ((loadFsk()?.level ?? 0) >= 12) return;
  if (getEudiHash()) {
    // Anker lokal da, aber evtl. nur lokal (Support #88): registerEudiHash
    // meldet den Hash nur EINMALIG best-effort — schlug der Server-Teil damals
    // fehl, kannte /eudi/recover das Konto nie und das Koppeln eines zweiten
    // Kind-Geräts lief ins Leere. Server-Kenntnis prüfen und nachmelden.
    await ensureEudiHashRegistered();
    return;
  }
  ensureAccountSecret();
  const hash = generateEudiHashCandidate();
  await registerEudiHash(hash);
}
