/**
 * Aregoland — die unterschriebene Rauswurf-Mitteilung (Card 6.99).
 *
 * PROBLEM: Wer aus einem Haus geworfen wurde, MERKTE es auf seinem Gerät gar
 * nicht. Die Entfernung reist als Grabstein im Mitglieder-Abgleich
 * (`removedMembers`), und genau der wird beim Betroffenen mit Absicht verworfen:
 * `mergeSpaceRoster` schützt die eigene Geräte-ID vor fremden Grabsteinen, „sonst
 * würfe ein Mit-Mitglied mich aus meinem eigenen Haus und mein Gerät
 * propagierte das viral weiter". Diese Schutzregel ist richtig und bleibt — ein
 * Grabstein ist unbeglaubigt.
 *
 * Was fehlte, ist also nicht „auf den Grabstein hören", sondern ein BEGLAUBIGTER
 * Rauswurf. Den stellt dieses Modul aus: dieselbe Konto-Schlüssel-Kette (834),
 * die schon Rollen-Nachweis (6.76), Rechte-Matrix (6.79) und Haus-Tod (6.87)
 * tragen.
 *
 * VON AUSSEN KOMMT KEIN LÖSCH-BEFEHL (Aras 1131q). Die Mitteilung sagt genau
 * einen Satz: „Gerät G ist ab T kein Mitglied von Haus S mehr." Sie befiehlt
 * nichts. Dass das Gerät daraufhin die Haus-Daten wegräumt, ist seine EIGENE
 * Folgerung (`space-purge.ts`) — und sie fällt nie weiter als auf dieses eine
 * Haus. Damit gibt es nichts zu missbrauchen, was nicht ohnehin schon ginge: wer
 * einen Rauswurf fälschen kann, hat den Rauswurf.
 *
 * WER UNTERSCHREIBEN DARF — genau der Kreis, der den Knopf auch drücken darf:
 *  - der GRÜNDER (Hausrecht, P11), oder
 *  - ein Mitglied mit einem vom Gründer signierten Rollen-Nachweis
 *    ({@link RoleGrant}), dessen Rollen `removeMembers` tragen (`admin` immer,
 *    sonst eine Custom-Rolle mit diesem Recht).
 * Der Nachweis reist SELBST-TRAGEND mit, damit der Betroffene ihn auch dann
 * prüfen kann, wenn er die Rollen-Änderung nie gesehen hat.
 *
 * FAIL-CLOSED an vier Stellen:
 *  - Ohne gültige Unterschrift ist eine Mitteilung kein Rauswurf.
 *  - Sie gilt nur für GENAU DIESES Haus und GENAU DIESES Gerät. Eine Mitteilung
 *    über jemand anderen räumt hier nichts.
 *  - Kennt das Gerät das Haus nicht, fehlt der lokal vertraute Gründer, gegen den
 *    zu prüfen wäre — dann fällt sie durch. Ein Fremder kann so keine Rauswürfe
 *    für Häuser pflanzen, in denen er nichts zu suchen hat.
 *  - Der Gründer kann nicht aus seinem eigenen Haus geworfen werden (auch nicht
 *    von sich selbst): dafür gibt es die Übergabe und das Schließen.
 *
 * DER RE-JOIN SCHLÄGT DEN RAUSWURF. Ein Rauswurf ist kein Tod: derselbe Mensch
 * kann später wieder aufgenommen werden. Darum trägt die Mitteilung einen
 * Zeitpunkt, und eine Mitgliedschaft, die JÜNGER ist als er, überstimmt sie
 * (`removalIsCurrent` im Kern) — dieselbe Regel, mit der `mergeSpaceRoster` einen
 * Grabsteine schon heute gegen einen Re-Join abwägt.
 *
 * NICHT ÜBER DEN SERVER (S11). Es gibt keinen Endpoint und kein Feld, mit dem
 * sich ein Mitglied hinauswerfen ließe — die Mitteilung ist allein diese
 * unterschriebene Aussage, und sie reist P2P (`space-removal-sync.ts`).
 *
 * Der TRANSPORT liegt bewusst nebenan, damit dieses Modul `spaces-api.ts` nicht
 * importieren muss (Import-Ring, wie bei `space-death.ts`).
 */

import { roleRules, type RoleGrant } from "@/app/lib/space-role-signature";
import { houseRolesAsync, houseText } from "@/app/lib/core/house-core";

// 4011c: the sentence, the right, issuing, the check, the right here and the
// re-join rule run in the core (`core/src/cards/house/removal.rs`, start
// module). The house identity, the sibling persona, the certificate, the
// signature and card 2's chain are answered here (`roleRules`).
const T = houseText;

/**
 * Vom Gründer (oder einem dazu Berechtigten) unterschriebene Mitteilung „du bist
 * kein Mitglied mehr". Selbst-tragend: der Empfänger prüft sie eigenständig gegen
 * den ihm lokal bekannten `founderId`.
 */
export interface SpaceRemoval {
  v: 1;
  space_id: string;
  /** Wessen Mitgliedschaft endet. */
  removed_device_id: string;
  /** Der Gründer des Hauses — der Autoritäts-Anker der Prüfung. */
  founder_id: string;
  /** Wer entfernt hat (Gründer oder Berechtigter). Steht im Signier-String. */
  remover_id: string;
  /** Zeitpunkt der Entfernung (ms). Unverbiegbar, weil im Signier-String. */
  removed_at: number;
  remover_identity_public_key_jwk: JsonWebKey;
  remover_account_key_jwk: JsonWebKey;
  remover_account_key_cert: string;
  account_signature: string;
  /**
   * Der vom GRÜNDER signierte Rollen-Nachweis des Unterzeichners — nur nötig,
   * wenn nicht der Gründer selbst unterschrieben hat. Reist mit, damit der
   * Betroffene die Berechtigung auch ohne eigenen Kenntnisstand prüfen kann.
   */
  remover_grant?: RoleGrant;
}

/**
 * Ausstell-Pfad. `allowTouch` ist hier angebracht: Entfernen ist eine bewusste,
 * bestätigte Bedien-Aktion, der einmalige Beglaubigungs-Touch auf einem
 * Fingerabdruck-Konto passt genau dorthin.
 *
 * Liefert null, wenn nicht unterschrieben werden kann. Der Aufrufer entfernt dann
 * trotzdem — nur bleibt es beim alten Verhalten (der Betroffene räumt nicht auf).
 * Eine Entfernung darf NIE daran scheitern, dass die Unterschrift nicht klappt;
 * anders als beim Haus-Tod, wo das Nicht-Löschen der sichere Ausgang ist, wäre
 * hier der sichere Ausgang „raus, aber ohne Aufräumen".
 */
export async function createSpaceRemoval(args: {
  spaceId: string;
  removedDeviceId: string;
  founderId: string;
  /** Mein eigener Rollen-Nachweis — nötig, wenn ich nicht der Gründer bin. */
  myGrant?: RoleGrant | null;
  allowTouch?: boolean;
  now?: number;
}): Promise<SpaceRemoval | null> {
  return houseRolesAsync<SpaceRemoval | null>("createSpaceRemoval", { args: T(args) }, roleRules);
}

