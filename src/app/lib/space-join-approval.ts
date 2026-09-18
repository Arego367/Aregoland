/**
 * Verwalter-Seite der Haus-Beitritts-Zustimmung (1129a).
 *
 * Aras (1104t): unter FSK 12 tritt ein Kind keinem Haus allein bei — „das muss
 * dann Verwalter/Elternteil entscheiden". Spiegelbild zu
 * `approveCalendarSubscriptionForChild` (154q) und `approveContactForChild`
 * (4.9/297): Der Verwalter signiert mit seinem Identitäts-Schlüssel und schickt
 * die Zustimmung an `/child-settings/approve-space-join`. Der Server prüft
 * Signatur, Verwalter-Beziehung, Alter und Haus-Stufe — und legt DANN erst die
 * Beitrittsanfrage an. Der Gründer entscheidet danach wie immer; die Zustimmung
 * des Verwalters ersetzt sie nicht.
 *
 * Ein eigener Dateiplatz statt `spaces-api.ts`: dieser Weg zieht die ganze
 * Verwalter-Maschinerie (Zustell-Outbox, Audit, Verwalter-Krypto) mit, und
 * `spaces-api.ts` hängt an sehr vielen Stellen.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";
import { sendGuardianDelivery, spaceJoinDeliveryKey } from "@/app/lib/guardian-delivery-outbox";
import { spaceJoinApprovalSignedData } from "@/app/lib/guardian-grant-signing";

const JSON_HEADERS = { "Content-Type": "application/json" } as const;

export async function approveSpaceJoinForChild(args: {
  identity: UserIdentity;
  childId: string;
  spaceId: string;
  spaceName: string;
  gruenderId: string;
  /**
   * Der vom KIND für den Gründer verschlossene Namens-/Kennungs-Blob. Der
   * Verwalter reicht ihn unverändert durch — lesen kann ihn nur der Gründer.
   * Er hängt mit in der Signatur (811e), ist also weder austauschbar noch
   * nachträglich vom Server befüllbar.
   */
  sealed?: string;
  /**
   * 368c: Identitäts-Public-Key des Kindes (PWCv1-Anker, über
   * `getChildPublicKey`). Damit wird der Haus-Name Ende-zu-Ende fürs Kind
   * verschlüsselt, sodass der Server ihn nicht im Klartext sieht. Fehlt er,
   * bleibt der Name weg (das Kind zeigt die Haus-ID) — niemals als Klartext.
   */
  childPublicKeyJwk?: JsonWebKey | null;
  /**
   * 1291: Das Pre-Key-Bündel des Kindes, unverändert durchgereicht. Es hängt
   * bewusst NICHT in der Signatur: es beweist sich selbst gegen die
   * Kind-Kennung, ein ausgetauschtes fällt beim Gründer durch, und ein
   * weggelassenes lässt das Kind auf dem Weg von vor 1291 stehen. Die Signatur
   * schützt, was der Server sonst unbemerkt ändern könnte — hier gibt es das
   * nicht.
   */
  childBundle?: unknown;
}): Promise<boolean> {
  const { identity, childId, spaceId, spaceName, gruenderId, childPublicKeyJwk } = args;
  const sealed = args.sealed ?? "";
  try {
    const ts = new Date().toISOString();
    // Erst verschlüsseln, DANN signieren: der Ciphertext ist Teil des signierten
    // Strings, muss also vorher feststehen.
    let spaceNameEncrypted = "";
    if (childPublicKeyJwk && spaceName) {
      try {
        spaceNameEncrypted = await encryptGuardianSettingPayload(childId, childPublicKeyJwk, spaceName);
      } catch {
        spaceNameEncrypted = "";
      }
    }
    const sig = await signData(
      getSigningKey(identity),
      spaceJoinApprovalSignedData(childId, spaceId, gruenderId, ts, sealed, spaceNameEncrypted),
    );
    const payload = {
      parent_id: identity.deviceId,
      child_id: childId,
      space_id: spaceId,
      gruender_id: gruenderId,
      sealed,
      space_name_encrypted: spaceNameEncrypted,
      // 467: Verwalter-Public-Key mitschicken (self-zertifizierend gegen
      // parent_id), falls das Kind den Verwalter nicht als Kontakt kennt — sonst
      // scheiterte die Signaturprüfung still und die Zusage käme nie an.
      parent_public_key_jwk: identity.publicKeyJwk,
      ...(args.childBundle ? { child_bundle: args.childBundle } : {}),
      signature: sig,
      timestamp: ts,
    };
    const res = await fetch(`/child-settings/approve-space-join`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
    if (!res.ok) return false;
    // 483h: Kein Server-Offline-Puffer. Die Zusage wird lokal gehalten und über
    // den Inbox-Relay (Hold-und-Pull) ans Kind geschickt, bis es quittiert — die
    // Beitrittsanfrage selbst steht davon unabhängig schon beim Gründer.
    sendGuardianDelivery(childId, spaceJoinDeliveryKey(spaceId), {
      type: "child_space_join_approved",
      ...payload,
    });
    // 1375h/i: eigener Verlauf; beim Kind entsteht der Eintrag aus dem
    // Zustimmungs-Paket, das es ohnehin bekommt und prüft. Der Haus-Name bleibt
    // allein hier (368g, Weg A).
    noteGuardianAction(identity, childId, "space_join_approval", "approve_space_join", {
      detail: spaceName || "",
      signedTimestamp: ts,
    });
    return true;
  } catch {
    return false;
  }
}
