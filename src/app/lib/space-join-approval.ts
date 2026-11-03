/**
 * Verwalter-Seite der Haus-Beitritts-Zustimmung (1129a).
 *
 * Aras (1104t): unter FSK 12 tritt ein Kind keinem Haus allein bei — „das muss
 * dann Verwalter/Elternteil entscheiden". Spiegelbild zu
 * `approveContactForChild` (4.9/297): Der Verwalter signiert mit seinem Identitäts-Schlüssel und schickt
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
import { houseRoles, houseText } from "@/app/lib/core/house-core";

const JSON_HEADERS = { "Content-Type": "application/json" } as const;

/**
 * Before signing (4012b): the sealed blob as it is signed (none = `""`) and
 * whether the house name is sealed for the child at all — only with the
 * child's key AND a name; never as plain text.
 */
export function spaceJoinApprovalPlan(sealed: string | undefined, childPublicKeyJwk: JsonWebKey | null | undefined, spaceName: string): { sealed: string; sealName: boolean } {
  return houseRoles<{ sealed: string; sealName: boolean }>("spaceJoinApprovalPlan", { sealed: houseText(sealed), childPublicKeyJwk: houseText(childPublicKeyJwk), spaceName: houseText(spaceName) });
}

/**
 * What goes to the server and, as `child_space_join_approved`, to the child
 * (4012b): the signed fields, the guardian's public key (467) and the child's
 * bundle only when there is one (1291, outside the signature).
 */
export function spaceJoinApprovalPayload(args: {
  parentId: string; childId: string; spaceId: string; gruenderId: string; sealed: string; spaceNameEncrypted: string;
  parentPublicKeyJwk: JsonWebKey; childBundle?: unknown; signature: string; timestamp: string;
}): { payload: Record<string, unknown>; delivery: Record<string, unknown> } {
  // 4012b: the payload's members and their order come from the core
  // (`core/src/cards/house/join_approve.rs`).
  return houseRoles<{ payload: Record<string, unknown>; delivery: Record<string, unknown> }>("spaceJoinApprovalPayload", { args: houseText(args) });
}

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
  const plan = spaceJoinApprovalPlan(args.sealed, childPublicKeyJwk, spaceName);
  const sealed = plan.sealed;
  try {
    const ts = new Date().toISOString();
    // Erst verschlüsseln, DANN signieren: der Ciphertext ist Teil des signierten
    // Strings, muss also vorher feststehen.
    let spaceNameEncrypted = "";
    if (plan.sealName && childPublicKeyJwk) {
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
    const { payload, delivery } = spaceJoinApprovalPayload({
      parentId: identity.deviceId, childId, spaceId, gruenderId, sealed, spaceNameEncrypted,
      parentPublicKeyJwk: identity.publicKeyJwk, childBundle: args.childBundle, signature: sig, timestamp: ts,
    });
    const res = await fetch(`/child-settings/approve-space-join`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
    if (!res.ok) return false;
    // 483h: Kein Server-Offline-Puffer. Die Zusage wird lokal gehalten und über
    // den Inbox-Relay (Hold-und-Pull) ans Kind geschickt, bis es quittiert — die
    // Beitrittsanfrage selbst steht davon unabhängig schon beim Gründer.
    sendGuardianDelivery(childId, spaceJoinDeliveryKey(spaceId), delivery);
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
