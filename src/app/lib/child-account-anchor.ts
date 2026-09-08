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
   * Reisen mit ans Ersatzgerät, weil es den Anker-Satz mangels Geschwister-Gerät
   * nicht per Geräte-Abgleich lernen kann.
   *
   * **Sie sind SERVER-DATEN, kein Zeugnis.** Der Satz „es übernimmt eine
   * server-gemeldete Verwalter-ID nur, wenn es sie out-of-band bezeugt hat"
   * stand hier und ist an dieser Stelle zirkulär: das Ersatzgerät bildet seinen
   * Anker-Satz GENAU AUS DIESER LISTE (`OnboardingScreen`, Weg „device"), die
   * Schnittmenge hat also beide Seiten vom Server. Das Verwalter-Gerät prüft
   * nichts nach und zeigt die Kennungen auch nirgends an. Gemessen vom Tester
   * (1628m); Wortlaut berichtigt (**S7**), Verhalten unverändert — die Tür läuft
   * als Deckblatt **1752** („Anker über das Ersatzgerät"). Wer sie dort schließt,
   * nimmt diesen Absatz im selben Zug mit.
   *
   * **Was das Verwalter-Gerät dafür an Material hat, ist gemessen und wenig:**
   * `aregoland_linked_children` und `aregoland_guardian_approved` füllen sich
   * beide aus `auth_ok` (Kopfzeilen von `guardian-audit-notify.ts` bzw.
   * `child-lock.ts`), kommen also wieder vom Server. Sicher weiß dieses Gerät
   * nur SEINE EIGENE Kennung — für den zweiten Verwalter-Platz, den ein
   * Angreifer besetzt, gibt es heute keine gerätelokale Quelle. Steht hier,
   * weil die naheliegende Vermutung („das Gerät kann die Angabe doch prüfen")
   * einen Auftrag sonst hinter eine Quelle schickt, die es nicht gibt (CEO,
   * gegen 1628m nachgesehen).
   */
  guardianIds: string[];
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
      body: JSON.stringify({
        guardian_id: identity.deviceId,
        child_id: childId,
        signature,
        timestamp,
        // Wie bei /child-unlink (417r): den selbst-zertifizierenden Public-Key
        // mitschicken, damit der Abruf auch ohne offene WS-Verbindung gilt.
        guardian_public_key_jwk: identity.publicKeyJwk,
        ...(createIfMissing ? { proposed_anchor: generateEudiHashCandidate() } : {}),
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
  const data = await resp.json().catch(() => null);
  if (!data?.account_anchor) return { ok: false, errorCode: 'no_anchor', status: resp.status };
  // 1375h: Der Abruf steht ab hier auch im Verlauf des KINDES — bis dahin erfuhr
  // es davon nie (Card 2.5.19: kein Push ans Kind-Gerät, und der Server-Verlauf
  // war ihm unter Stufe 12 verschlossen). Ausgerechnet dieser Vorgang gehört
  // dorthin: der Anker sperrt Konto und Nest-Tresor auf.
  noteGuardianAction(
    identity,
    childId,
    'konto',
    data.minted ? 'account_anchor_created' : 'account_anchor_read',
    { signature, signedTimestamp: timestamp },
  );
  return {
    ok: true,
    anchor: {
      childId: data.child_id ?? childId,
      anchor: data.account_anchor,
      fskLevel: Number(data.fsk_level) || 0,
      alId: data.al_id ?? null,
      minted: !!data.minted,
      guardianIds: [data.guardian_1, data.guardian_2].filter(
        (g: unknown): g is string => typeof g === 'string' && g.length > 0,
      ),
    },
  };
}
