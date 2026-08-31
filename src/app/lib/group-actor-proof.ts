/**
 * Konto-Beleg für Gruppen-Handlungen vom Zweitgerät (Aufgabe 1477).
 *
 * PROBLEM. Jede Rechte-Frage im Kreis endet bei derselben Zeile:
 *
 *     m.deviceId === senderDeviceId || isSenderAccountBound(m.deviceId, senderDeviceId)
 *
 * Der zweite Teil (1039g) ist die Lockerung, ohne die eine Gründerin am
 * Zweitgerät ihre eigene Gruppe nicht mehr verwalten könnte. Er lehnt aber auf
 * dem Personen-Index, und der wird ausschließlich aus KONTAKT-Geräte-Listen
 * gebaut (`person-identity.ts`) — die reisen nur zwischen 1:1-Kontakten
 * (`isRosterPeer`). Gruppen-Mitglieder werden nirgends automatisch Kontakte.
 *
 * Wer die Absenderin also nur aus der Gruppe kennt, bekommt ihre Geräte-Liste
 * NIE — nicht spät, sondern gar nicht. Gemessen (1477a): das ist keine
 * Anzeige-Sache. Eine Entfernung findet beim Empfänger schlicht nicht statt, er
 * sendet weiter an die Entfernte und nimmt ihre Nachrichten weiter an — die
 * Gruppe zerfällt in zwei Hälften, und in der einen liest die Entfernte weiter
 * mit. Der Absender bekommt dabei kein „geht nicht" (**P14**), und die App tut
 * so, als sei es geschehen (**P16**).
 *
 * FORM: DER BELEG REIST MIT, DIE LISTE NICHT. Statt zu warten, dass eine Liste
 * ankommt, die nie ankommt, legt das handelnde Gerät die BERECHTIGUNG bei —
 * dieselbe Bauform, die der Umzug in 1414an gebaut und der Haus-Beweis in 1221k
 * schon trägt (**A13**: übernommen, nicht neu erfunden):
 *
 *   1. Der Mitglieds-Eintrag `memberId` steht im Spiegel des EMPFÄNGERS. Seine
 *      Kennung ist der Fingerabdruck seines Geräte-Schlüssels — der Empfänger
 *      prüft das selbst (`isKeySelfCertifying`), ohne Vorwissen.
 *   2. Genau dieser Geräte-Schlüssel hat den Konto-Schlüssel beglaubigt
 *      (`accountKeyCert`). Das kann kein anderes Gerät für ihn tun.
 *   3. Der Konto-Schlüssel unterschreibt „Gerät X handelt in Gruppe G für
 *      Mitglied M". Der Konto-Schlüssel liegt auf ALLEN Geräten des Kontos
 *      (server-blinder Geräte-Abgleich) — das Zweitgerät kann den Beleg also
 *      selbst ausstellen, ohne dass das Mitglieds-Gerät online ist.
 *
 * WER GEHANDELT HAT, KOMMT NIE AUS DEM PAKET. Die kanonische Form wird beim
 * Prüfen mit der an die LEITUNG gebundenen Absender-Kennung gebildet, nie mit
 * einem Feld aus dem Beleg. Sonst nähme ein Mitglied den echten Beleg der
 * Gründerin, hängte ihn an sein eigenes Paket und handelte in ihrem Namen —
 * genau der Fehler, der beim Umzug zweimal gemacht wurde (1414ay, **S17**).
 *
 * WAS DER BELEG NICHT SAGT: nichts über Rollen. Er beantwortet ausschließlich
 * „welcher Mitglieds-Eintrag ist das?". WAS dieser Eintrag darf, liest der
 * Empfänger danach wie bisher in seinem eigenen Spiegel nach.
 *
 * RESTFLÄCHE (**P14**):
 *   - Ein Gerät, das einmal zum Konto gehörte und seine Schlüssel behalten hat,
 *     kann sich weiter als dieses Konto ausweisen. Das ist die Grenze des
 *     Konto-Schlüssel-Modells überall (steht so bei `verifyAccountKeyCertificate`),
 *     nicht eine, die hier entsteht: es kann sich jederzeit einen frischen Beleg
 *     ausstellen, ein alter bringt ihm nichts Zusätzliches.
 *   - Eine App-Fassung von vor 1477 hängt keinen Beleg an und liest keinen. Sie
 *     verhält sich exakt wie bisher — das Feld ist optional, es gibt keinen
 *     Stichtag und keinen Formatwechsel (**S15**). Für sie bleibt der Befund
 *     offen, bis sie aktualisiert ist.
 *   - Ohne Konto-Beglaubigung entsteht kein Beleg — und das trifft NICHT nur das
 *     handelnde Gerät. `buildGroupActorProof` sucht seinen Anker unter den
 *     Mitglieds-Einträgen und braucht dort Schlüssel UND Beglaubigung: fehlt sie
 *     dem MITGLIEDS-Gerät (dem Handy, das gar nicht handelt), gibt es keinen
 *     Beleg, obwohl beide Apps aktuell sind. Gemessen in 1477x.
 *
 *     Und das ist, anders als hier bis 1477z stand, KEIN Rückfall „auf das
 *     Verhalten von vorher": vorher trug an diesen Stellen die behauptete
 *     Kontakt-Liste, jetzt trägt dort nichts. Wo die Zeile vorher geräte-exakt
 *     war (`senderIsOwner`), stimmt der Satz — dort ist der Stand von vorher
 *     genau der ohne Beleg. Wo sie auf `isSenderAccountBound` stand, ist es eine
 *     WEGNAHME, und zwar die bewusste aus 1477e: ein Weg, der wirkt, weil ihn
 *     jeder fälschen kann, ist kein Weg. Er kommt zurück, sobald die
 *     Beglaubigung da ist; einen Stichtag gibt es nicht.
 *   - Eine Kennung der alten 48-Bit-Sorte (`AC-…`) ist nicht selbst-zertifizierend
 *     (`isKeySelfCertifying`, 374) und kann darum weder Anker noch Handelnder
 *     sein. Dieselbe Grenze wie beim Haus-Geräte-Beweis und beim Umzugs-Beleg;
 *     sie läuft mit den alten Kennungen aus.
 *   - Der AUSTRITT kommt heute gar nicht erst los, und das ist eine andere
 *     Sache: `removeGroupForMe` wartet nicht auf den Versand und räumt die
 *     Mitglieder-Liste sofort danach ab, während `sendGroupEventToMembers` sie
 *     erst nach seinem ersten `await` liest (gemessen: 2 Mitglieder davor, 0
 *     danach). Der `left`-Zweig ist hier repariert, über die Oberfläche aber
 *     noch nicht zu sehen — eigenes Deckblatt.
 */

import { verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { loadIdentity } from "@/app/auth/identity";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { verifyAccountKeyCertificate } from "@/app/lib/account-key-cert";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { isProvenKinship, registerProvenKinship } from "@/app/lib/person-identity";

/**
 * Domänen-Trenner. Eine Konto-Unterschrift von hier darf mit keiner anderen
 * verwechselbar sein (Cross-Protocol-Schutz, wie bei jeder anderen Unterschrift).
 */
const ACTOR_DOMAIN = "aregoland-group-actor:v1:";

/** Feldname am Draht — kurz, weil er an JEDEM Gruppen-Paket hängen kann. */
export const GROUP_ACTOR_FIELD = "_ka";

/**
 * „Das Konto hinter Mitglied `memberId` handelt in Gruppe `groupId` durch das
 * Gerät, das dieses Paket geschickt hat."
 */
export interface GroupActorProof {
  v: 1;
  /** Die Gruppe, für die der Beleg gilt — eine Gruppe, ein Beleg. */
  groupId: string;
  /** Der Mitglieds-Eintrag, für den gehandelt wird (steht im Spiegel des Empfängers). */
  memberId: string;
  /** Geräte-Schlüssel von `memberId`; seine Kennung ist dessen Fingerabdruck. */
  identityPublicKeyJwk: JsonWebKey;
  /** Der Konto-Schlüssel, den `memberId` beglaubigt hat. */
  accountKeyJwk: JsonWebKey;
  /** Die Beglaubigung von `memberId` über `accountKeyJwk`. */
  accountKeyCert: string;
  /** Konto-Unterschrift über die kanonische Form. */
  sig: string;
}

/**
 * Die unterschriebene Aussage. `actor` steht MIT drin, damit ein weitergereichter
 * Beleg in einer fremden Hand nichts wert ist.
 */
function actorCanonical(groupId: string, memberId: string, actorDeviceId: string): string {
  return ACTOR_DOMAIN + JSON.stringify({
    v: 1, t: "group_actor", group_id: groupId, member_id: memberId, actor: actorDeviceId,
  });
}

// ── Sender-Seite ─────────────────────────────────────────────────────────────

/**
 * Gebaute Belege je Gruppe. Die kanonische Form ist über die Lebensdauer eines
 * Geräts konstant (Gruppe, Mitglieds-Eintrag, eigene Kennung) — also ist es auch
 * die Unterschrift. Ohne den Merker signierte jedes einzelne Gruppen-Paket neu.
 */
const buildCache = new Map<string, GroupActorProof>();

/** Nur für Tests: den Merker leeren. */
export function resetGroupActorProofCacheForTests(): void {
  buildCache.clear();
}

/**
 * Den eigenen Beleg für eine Gruppe bauen — oder `null`, wenn keiner NÖTIG oder
 * keiner MÖGLICH ist. Beides ist der stille Normalfall:
 *
 *  - **nicht nötig**, wenn dieses Gerät selbst als Mitglied im eigenen Spiegel
 *    steht (der geräte-genaue Vergleich beim Empfänger greift dann ohnehin) —
 *    das ist der Alltag mit einem Gerät, und dort entsteht keine Unterschrift.
 *  - **nicht möglich** ohne Konto-Schlüssel, ohne Beglaubigung des
 *    Mitglieds-Geräts oder wenn dieses Konto in der Gruppe gar nicht steht.
 */
export async function buildGroupActorProof(groupId: string): Promise<GroupActorProof | null> {
  if (!groupId) return null;
  const me = loadIdentity();
  if (!me?.deviceId) return null;
  const members = loadGroupMembers(groupId);
  if (members.length === 0) return null;
  // Steht dieses Gerät selbst drin, ist nichts zu belegen.
  if (members.some((m) => m.deviceId === me.deviceId)) return null;

  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!accountKeyJwk) return null;
  // WELCHER Eintrag bin ich? Nur ein Gerät, dessen Schlüssel UND Beglaubigung
  // hier vorliegen, kann belegt werden — die Konto-Geräte-Liste trägt beides
  // (`account-devices.ts`, 1221k). Ein Gerät ohne beides ergäbe einen Beleg, den
  // jeder Empfänger verwirft.
  const byId = new Map(getAccountRoster().map((d) => [d.deviceId, d]));
  let memberId = "";
  let identityPublicKeyJwk: JsonWebKey | undefined;
  let accountKeyCert: string | undefined;
  for (const m of members) {
    const cand = byId.get(m.deviceId);
    if (cand?.publicKeyJwk && cand.accountKeyCert) {
      memberId = m.deviceId;
      identityPublicKeyJwk = cand.publicKeyJwk;
      accountKeyCert = cand.accountKeyCert;
      break;
    }
  }
  if (!memberId || !identityPublicKeyJwk || !accountKeyCert) return null;

  // Der Schlüssel deckt ALLES ab, was in die Unterschrift eingeht — samt dem
  // Konto-Schlüssel selbst. Ohne ihn überlebte ein gemerkter Beleg die
  // Konvergenz des Konto-Schlüssels (`account-key.ts`: der ältere gewinnt) und
  // ginge weiter mit dem abgelösten Schlüssel hinaus, obwohl dieses Gerät längst
  // einen anderen führt.
  const cacheKey = [
    groupId, memberId, me.deviceId, accountKeyCert, JSON.stringify(accountKeyJwk),
  ].join("\u0000");
  const cached = buildCache.get(cacheKey);
  if (cached) return cached;

  // Gegenprüfen, BEVOR es hinausgeht — sonst stellte man einen Beleg aus, den
  // jeder Empfänger ablehnt, und merkte es nie (wörtlich der Handgriff aus
  // `buildOwnMemberDevices`).
  if (!(await verifyAccountKeyCertificate({
    deviceId: memberId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert,
  }))) return null;

  const sig = await signWithAccountKey(actorCanonical(groupId, memberId, me.deviceId));
  if (!sig) return null;
  const proof: GroupActorProof = {
    v: 1, groupId, memberId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert, sig,
  };
  buildCache.set(cacheKey, proof);
  return proof;
}

/**
 * Ein Gruppen-Paket mit dem Beleg stempeln. Liefert die fertige JSON-Zeichenkette
 * für den Sende-Weg. Ohne Beleg geht das Paket unverändert hinaus.
 */
export async function groupPacketJson(msg: object, groupId: string | undefined): Promise<string> {
  const proof = groupId ? await buildGroupActorProof(groupId) : null;
  return JSON.stringify(proof ? { ...msg, [GROUP_ACTOR_FIELD]: proof } : msg);
}

// ── Empfänger-Seite ──────────────────────────────────────────────────────────

/** Formprüfung, bevor irgendetwas Teures läuft. */
function wellFormed(p: unknown): p is GroupActorProof {
  const c = p as GroupActorProof | null;
  return !!c
    && c.v === 1
    && typeof c.groupId === "string" && !!c.groupId
    && typeof c.memberId === "string" && !!c.memberId
    && typeof c.sig === "string" && !!c.sig
    && typeof c.accountKeyCert === "string" && !!c.accountKeyCert
    && !!c.identityPublicKeyJwk
    && !!c.accountKeyJwk;
}

/**
 * Den Beleg prüfen. `actorDeviceId` ist die an die LEITUNG gebundene Kennung des
 * Absenders — nie ein Feld aus dem Paket.
 *
 * Fail-closed: fehlt ein Glied oder geht eines nicht auf, ist die Antwort nein.
 * Es gibt keinen Rückfall in dieser Funktion.
 */
export async function verifyGroupActorProof(proof: unknown, actorDeviceId: string): Promise<boolean> {
  if (!actorDeviceId || !wellFormed(proof)) return false;
  // Ein Beleg über sich selbst sagt nichts — dort greift der geräte-genaue
  // Vergleich ohnehin, und so bleibt der Beleg auf seinen einen Zweck begrenzt.
  if (proof.memberId === actorDeviceId) return false;
  try {
    // Glied 1+2: die Mitglieds-Kennung hasht zu ihrem Geräte-Schlüssel, und
    // genau der hat diesen Konto-Schlüssel beglaubigt.
    if (!(await verifyAccountKeyCertificate({
      deviceId: proof.memberId,
      identityPublicKeyJwk: proof.identityPublicKeyJwk,
      accountKeyJwk: proof.accountKeyJwk,
      accountKeyCert: proof.accountKeyCert,
    }))) return false;
    // Glied 3: der Konto-Schlüssel beauftragt GENAU dieses Gerät in GENAU dieser
    // Gruppe. `actorDeviceId` kommt von der Leitung — ein weitergereichter Beleg
    // fällt hier durch, weil die kanonische Form dann eine andere ist.
    return await verifyAnyIdentitySignature(
      proof.accountKeyJwk,
      proof.sig,
      actorCanonical(proof.groupId, proof.memberId, actorDeviceId),
    );
  } catch {
    return false;
  }
}

/**
 * Einen eingehenden Beleg aufnehmen — DIE eine Stelle, an der ein Gruppen-Paket
 * das erledigt.
 *
 * Sie sitzt bewusst UNTEN am Empfangs-Weg, vor der Zustellung an die Handler
 * (**S12**): sonst müsste jeder der zwölf Gruppen-Wege selbst daran denken, und
 * der nächste, den jemand anlegt, dächte nicht daran. Und sie wird im SELBEN Zug
 * abgewartet wie die Zustellung — ein Beleg, der nebenher geprüft würde, käme
 * mal vor und mal nach dem Urteil an, und der Fehler wäre nicht reproduzierbar.
 *
 * `text` ist das entschlüsselte Paket, `actorDeviceId` der Peer der Leitung.
 */
export async function absorbGroupActorProof(text: string, actorDeviceId: string | null): Promise<void> {
  if (!text || !actorDeviceId) return;
  if (!text.includes(GROUP_ACTOR_FIELD)) return; // billiger Vorfilter
  let proof: unknown;
  try {
    proof = (JSON.parse(text) as Record<string, unknown> | null)?.[GROUP_ACTOR_FIELD];
  } catch {
    return;
  }
  if (!wellFormed(proof)) return;
  // Schon bekannt? Dann ist der Zustand bereits der, den der Beleg herstellen
  // will — nichts zu prüfen. Eingetragen wurde er nur nach bestandener Prüfung;
  // eine Wiederholung derselben Aussage kann daran nichts ändern.
  if (isProvenKinship(proof.memberId, actorDeviceId)) return;
  // Der Beleg gilt für eine Gruppe, in der dieser Eintrag WIRKLICH steht — oder
  // für eine, die ich noch gar nicht kenne. Der zweite Fall ist die EINLADUNG:
  // dort ist mein Spiegel leer, und die Gründerin kündigt gerade erst an. Ohne
  // ihn bekäme eine Neue, die vom Zweitgerät der Gründerin eingeladen wird, bei
  // einer Gruppe der alten Sorte gar nichts (gemessen in 1477a).
  //
  // Eine Schranke gegen Missbrauch ist diese Zeile ohnehin nicht — belegen kann
  // ein Absender nur Geräte SEINES Kontos, und das ist eine wahre Aussage. Sie
  // hält nur fern, was keinen Zweck hat (**P9**).
  const known = loadGroupMembers(proof.groupId);
  if (known.length > 0 && !known.some((m) => m.deviceId === proof.memberId)) return;
  if (!(await verifyGroupActorProof(proof, actorDeviceId))) return;
  registerProvenKinship(proof.memberId, actorDeviceId);
}
