/**
 * Konto-Anker des Kindes — Verwalter-Abruf (876).
 *
 * Ein Kind unter FSK 12 hat keine eigene EUDI-Identifikation. Sein Konto-Anker
 * (der Mock-EUDI-Hash aus `ensureChildAccountAnchor`, 2.7.10) lag bisher NUR auf
 * dem Kind-Gerät. Setzt das Kind sein Handy zurück oder geht es verloren und es
 * gibt kein zweites Kind-Gerät, ist das Konto damit unerreichbar: AL-ID,
 * FSK-Stufe und die Verwalter-Verknüpfung stehen server-seitig weiter, nur kommt
 * niemand mehr heran. Genau das schließt dieses Modul — der Verwalter, der die
 * Verknüpfung selbst hergestellt hat und bei einem Kind ohne EUDI die
 * Vertrauens-Instanz IST, holt den Anker beim Server ab.
 *
 * Grenzen (server-seitig durchgesetzt, nicht nur hier):
 *  * nur ein echter Verwalter (`isGuardianMatch`, pro Mensch — 2.5.17),
 *  * nur bis FSK 11 — ab FSK 12 weist der Server ab (`child_self_verified`);
 *    ab da läuft die Wiederherstellung über die EUDI-Identifikation des Kindes
 *    selbst, nie über den Verwalter,
 *  * NUR die Identitäts-Hülle. Das Konto-Geheimnis (`account-secret.ts`) kennt
 *    der Server gar nicht — der Verwalter kann mit dem Anker keine Kind-Inhalte
 *    entschlüsseln (2.5.1: die App ist kein Kontroll-Werkzeug für Eltern).
 *
 * Der Abruf steht im Verwalter-Protokoll des Kindes (`guardian_audit_log`) —
 * er passiert nicht unsichtbar.
 */

import { loadIdentity, getSigningKey, generateEudiHashCandidate } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { childAccountAnchorSignedData } from "@/app/lib/guardian-grant-signing";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3900af: the request's body and how the answer is read are the core's (card 2,
// part `childAccount`); signing, the call and the audit stay here.
function accountAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { childAccount: question });
}

/** Server-Antwort auf einen erfolgreichen Anker-Abruf. */
export interface ChildAccountAnchor {
  childId: string;
  /** Der Konto-Anker des Kindes — Treffpunkt fürs Anhängen eines Ersatzgeräts. */
  anchor: string;
  /** FSK-Stufe des Kindes laut Server (immer < 12, sonst hätte er abgewiesen). */
  fskLevel: number;
  /** Öffentliche AL-ID des Kind-Kontos (Anzeige; `null`, wenn noch keine vergeben). */
  alId: string | null;
  /** true = der Anker wurde bei diesem Abruf erstmals angelegt (Alt-Bestand). */
  minted: boolean;
  /**
   * Die server-seitig eingetragenen Verwalter-IDs des Kindes (`guardian_1/2`).
   *
   * **SERVER-DATEN, kein Zeugnis — darum dieser Name.** Das Ersatzgerät bildet
   * aus der mitgereisten Liste seinen Anker-Satz; käme sie roh von hier, lieferte
   * der Server beide Seiten der Schnittmenge (gemessen, Tester 1628m). Sie reist
   * darum nicht so weiter: {@link sendChildAccountAnchorToNewDevice} nimmt nur
   * `WitnessedGuardianIds`, und die entstehen allein in
   * `splitWitnessedGuardians` (`guardian-witness.ts`) — aus dieser Liste,
   * geschnitten mit dem, was dieses Gerät selbst bezeugen kann.
   */
  serverGuardianIds: string[];
}

export type ChildAccountAnchorResult =
  | { ok: true; anchor: ChildAccountAnchor }
  /**
   * Server-Fehlercode. Bekannte Werte:
   *  `no_identity` (lokal kein Konto), `network` (Server nicht erreichbar),
   *  `invalid_signature`, `device_not_verified`, `not_guardian`,
   *  `child_not_found`, `child_self_verified` (Kind ab FSK 12),
   *  `no_anchor` (kein Anker hinterlegt und keiner angelegt),
   *  `anchor_conflict` (vorgeschlagener Anker schon vergeben).
   */
  | { ok: false; errorCode: string; status: number };

/**
 * Holt den Konto-Anker eines Kindes als dessen Verwalter.
 *
 * `createIfMissing` ist die AUSDRÜCKLICHE Wiederherstellungs-Absicht und gehört
 * nur hinter eine bestätigte Verwalter-Aktion („dieses Gerät ist weg"), nie an
 * einen bloßen Anzeige-Abruf: Kinder aus der Zeit vor `ensureChildAccountAnchor`
 * (755) haben server-seitig gar keinen Anker; dann würfelt der Client einen mit
 * und der Server setzt ihn first-wins. Bei einem Kind-Gerät, das noch lebt und
 * seinen Anker nur nicht gemeldet hat, entstünde dabei ein zweiter Anker —
 * darum nicht auf Vorrat anlegen.
 */
export async function fetchChildAccountAnchor(
  childId: string,
  { createIfMissing = false }: { createIfMissing?: boolean } = {},
): Promise<ChildAccountAnchorResult> {
  const identity = loadIdentity();
  if (!identity || !childId) return { ok: false, errorCode: 'no_identity', status: 0 };
  let resp: Response;
  // 1375h: Zeitpunkt und Unterschrift stehen ausserhalb des `try` — die
  // Verlaufs-Notiz weiter unten reist mit GENAU dieser Unterschrift (kein
  // zweites `signData`, das bei einem Passkey-Konto einen zweiten
  // Fingerabdruck-Dialog auslöste).
  const timestamp = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(
      getSigningKey(identity), childAccountAnchorSignedData(childId, timestamp),
    );
    resp = await fetch('/child-settings/account-anchor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Wie bei /child-unlink (417r): der selbst-zertifizierende Public-Key reist mit.
      body: accountAsk<string>({
        q: "anchorBody", guardian: String(identity.deviceId), child: String(childId), signature, timestamp,
        jwk: JSON.stringify(identity.publicKeyJwk ?? null),
        ...(createIfMissing ? { proposed: generateEudiHashCandidate() } : {}),
      }),
    });
  } catch {
    return { ok: false, errorCode: 'network', status: 0 };
  }
  if (!resp.ok) {
    let errorCode = '';
    try { errorCode = (await resp.json())?.error ?? ''; } catch { /* kein JSON-Body */ }
    return { ok: false, errorCode, status: resp.status };
  }
  const data = await resp.text().catch(() => null);
  const read = accountAsk<{ errorCode?: string; anchor?: ChildAccountAnchor; action?: string }>({
    q: "anchorAnswer", child: String(childId), ...(data === null ? {} : { data }),
  });
  if (!read.anchor) return { ok: false, errorCode: read.errorCode ?? 'no_anchor', status: resp.status };
  // The core answers one of these two words; spelled out so the audit check run reads both (3900d).
  noteGuardianAction(identity, childId, 'konto', read.action === 'account_anchor_created' ? 'account_anchor_created' : 'account_anchor_read', { signature, signedTimestamp: timestamp });
  const a = read.anchor;
  // In the fields' old order (the core's answer comes sorted).
  return { ok: true, anchor: { childId: a.childId, anchor: a.anchor, fskLevel: a.fskLevel, alId: a.alId, minted: a.minted, serverGuardianIds: a.serverGuardianIds } };
}
