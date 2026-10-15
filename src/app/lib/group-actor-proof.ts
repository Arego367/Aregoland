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
 * EIN ENTFERNTES GERÄT (1843). Hier stand, ein Gerät, das seine Schlüssel
 * behalten hat, könne sich weiter als dieses Konto ausweisen, „das ist die
 * Grenze des Konto-Schlüssel-Modells überall". Das beschrieb, es beschloss
 * nichts — und es stimmt nicht mehr: beim Entfernen wechselt der
 * Konto-Schlüssel, und ein abgelöster weist in keinem Glied dieser Kette mehr
 * aus (`verifyAccountKeyCertificate`, Card `4 People Module.md` 4.118). Der
 * Beleg trägt die Nachfolge-Kette mit, damit jeder Empfänger die Ablösung kennt.
 *
 * RESTFLÄCHE (**P14**):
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

import { deriveDeviceIdFromJwk, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { kreisIdentity, kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { identitySiblingCerts } from "@/app/lib/identities/identity-account-key";
import { getAccountKeyLineage, getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import {
  ACCOUNT_KEY_LINEAGE_CHANGED_EVENT,
  absorbAccountKeySuccessions,
  type AccountKeySuccession,
} from "@/app/lib/account-key-lineage";
import {
  ensureAccountKeyCert,
  getAccountKeyCertSig,
  getActorAccountKeyCertSig,
  verifyAccountKeyCertificate,
  verifyActorAccountKeyCertificate,
} from "@/app/lib/account-key-cert";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { founderAnchorOf, founderKeyFitsAnchor, isOwnAnchor } from "@/app/lib/group-founder-binding";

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
  /**
   * 1606f: Der Geräte-Schlüssel des HANDELNDEN. Seine Kennung ist dessen
   * Fingerabdruck — der Handelnde wird daraus abgeleitet und nirgends genannt.
   */
  actorIdentityPublicKeyJwk: JsonWebKey;
  /**
   * 1606f: Die Beglaubigung des HANDELNDEN über denselben `accountKeyJwk` —
   * „dieses Gerät steht für dieses Konto". Zusammen mit {@link sig} (der
   * Konto-Schlüssel steht für dieses Gerät) sind beide Richtungen gebunden;
   * eine allein ist zu wenig, und in beide Fallen ist schon jemand getreten
   * (dieselbe Kette wie in {@link account-key-cert} 1559, **A13**).
   */
  actorAccountKeyCert: string;
  /** Konto-Unterschrift über die kanonische Form. */
  sig: string;
  /** 1843: Nachfolge-Kette des Konto-Schlüssels, außerhalb der Unterschrift. */
  lineage?: AccountKeySuccession[];
}

/**
 * Die unterschriebene Aussage. `actor` steht MIT drin — das ist die eine
 * Richtung der Bindung: der KONTO-Schlüssel steht für dieses Gerät, und weil die
 * Kennung in der Unterschrift liegt, gilt sie für das Gerät, das darin steht,
 * nicht für das, welches sie vorzeigt.
 *
 * Die ANDERE Richtung ist `actorAccountKeyCert` (1606f): das Gerät steht für den
 * Konto-Schlüssel. Erst beide zusammen binden Gerät und Konto aneinander —
 * wortgleich die Begründung aus {@link account-key-cert}
 * (`getAccountDeviceBindingSig`): eine Beglaubigung ist eine Unterschrift über
 * einen ÖFFENTLICHEN Wert, die kann jeder über einen fremden Konto-Schlüssel
 * leisten; und eine Aussage über eine öffentliche Kennung kann jeder über ein
 * fremdes Gerät machen. Wer eine der beiden für doppelt hält und ausbaut, macht
 * den Angriff wieder auf.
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
  // 3301 (H5c): the group's own identity — a profile's group is proven with the
  // profile's account key and its devices, never the page's.
  const me = kreisIdentity(groupId);
  if (!me?.deviceId) return null;
  const as = me.deviceId;
  const further = kreisIdentityId(groupId);
  const members = loadGroupMembers(groupId);
  if (members.length === 0) return null;
  // Steht dieses Gerät selbst drin, ist nichts zu belegen.
  if (members.some((m) => m.deviceId === me.deviceId)) return null;

  const accountKeyJwk = getAccountPublicKeyJwk(as);
  if (!accountKeyJwk) return null;
  // WELCHER Eintrag bin ich? Nur ein Gerät, dessen Schlüssel UND Beglaubigung
  // hier vorliegen, kann belegt werden — die Konto-Geräte-Liste trägt beides
  // (`account-devices.ts`, 1221k). Ein Gerät ohne beides ergäbe einen Beleg, den
  // jeder Empfänger verwirft. 3301: für ein Profil die Geschwister seiner
  // Identität mit ihren Beglaubigungen (`identitySiblingCerts`).
  const roster = further
    ? identitySiblingCerts(further).map((c) => ({ deviceId: c.deviceId, publicKeyJwk: c.publicKeyJwk, accountKeyCert: c.cert }))
    : getAccountRoster();
  const byId = new Map(roster.map((d) => [d.deviceId, d]));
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
  // 1606f: Der Handelnde — also DIESES Gerät — legt seine eigene Beglaubigung
  // bei. Sie liegt ohnehin schon vor (dieselbe, die auch in der geteilten
  // Geräte-Liste steht) und kostet keinen Touch: erzeugt wurde sie einmal am
  // Einrichtungs-Moment. Fehlt sie, ist kein Beleg MÖGLICH — derselbe stille
  // Normalfall wie ein fehlender Konto-Schlüssel eine Zeile weiter oben.
  // `ensureAccountKeyCert` statt bloßem Lesen: liegt sie schon vor, wird sie
  // zurückgegeben (kein Touch, kein Schreiben). Fehlt sie — etwa nach einer
  // Konto-Schlüssel-Konvergenz, wo die abgelegte auf den ALTEN Schlüssel
  // lautet —, legt ein Software-Konto sie still nach. Ein Fingerabdruck-Konto
  // bekommt ohne Touch-Erlaubnis `null` und baut dann keinen Beleg.
  //
  // ⚠️ DAS IST EIN PREIS, KEINE BEKANNTE RESTFLÄCHE — hier stand bis 1606j das
  // Gegenteil („derselbe stille Normalfall wie beim Mitglieds-Eintrag darüber
  // und dieselbe Restfläche, die 1477al schon benannt hat"), und beides ist
  // falsch (Befund des Testers, 1606j):
  //  * Der Mitglieds-Eintrag darüber LIEST nur (`getAccountRoster`); diese Zeile
  //    kann SCHREIBEN wollen. Das ist ein zusätzlicher Fall, nicht derselbe.
  //  * Eine Restfläche ist etwas, das nie ging. Das hier GING: auf `bb6f26a6`
  //    wurde in genau dieser Lage ein Beleg gebaut und beim Empfänger
  //    eingetragen. Es ist ein gemessener Rückschritt an Reichweite, den Glied 3
  //    kostet — und Glied 3 hält nachweislich etwas (ohne es landet der Angriff
  //    aus 1606d in allen fünf Sende-Mengen).
  //
  // Die Lage entsteht im Alltag, ohne dass jemand etwas falsch macht: laufen
  // zwei Konto-Schlüssel zusammen (`mergeAccountKey`, ältester gewinnt), ist die
  // abgelegte Beglaubigung alt-gebunden, und ein Fingerabdruck-Konto kann ohne
  // Nutzer-Geste nicht neu beglaubigen — steht wörtlich so in
  // {@link roster-attestation} zu 1500n.
  //
  // WAS SIE NICHT MEHR IST: lautlos. Genau diese Verfassung lässt seit 1606j den
  // app-weiten Hinweis stehen ({@link device-cert-hint}, Fall `"groups"`), mit
  // einer Geste zum Auflösen — vorher fiel ein Konto mit Gruppe, aber ohne
  // Kinder und ohne Kontakte, auf `"none"` durch (**P14**).
  //
  // 1622: …und seit dem Konvergenz-Beleg ist die Lage nach einem ZUSAMMENLAUFEN
  // keine mehr: die alt-gebundene Beglaubigung reist mit, und die eigene Kette
  // trägt die `merge`-Aussage, in der der siegreiche Schlüssel den unterlegenen
  // als seinen ausweist ({@link verifyActorAccountKeyCertificate}). Glied 3
  // bleibt dabei, was es ist — die Beglaubigung ist die dieses Geräts, nur der
  // Schlüssel, über den sie lautet, ist der Vorgänger. Nach einem WECHSEL beim
  // Entfernen (`rotate`) bleibt es beim Preis oben.
  const lineage = getAccountKeyLineage(as);
  const actorAccountKeyCert = await ensureAccountKeyCert({ allowTouch: false }, as)
    ?? (further ? null : await getActorAccountKeyCertSig(lineage));
  if (!actorAccountKeyCert) return null;

  const cacheKey = [
    groupId, memberId, me.deviceId, accountKeyCert, actorAccountKeyCert,
    JSON.stringify(accountKeyJwk),
  ].join("\u0000");
  const cached = buildCache.get(cacheKey);
  if (cached) return cached;

  // Gegenprüfen, BEVOR es hinausgeht — sonst stellte man einen Beleg aus, den
  // jeder Empfänger ablehnt, und merkte es nie (wörtlich der Handgriff aus
  // `buildOwnMemberDevices`).
  if (!(await verifyAccountKeyCertificate({
    deviceId: memberId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert,
  }))) return null;
  // Dasselbe für die eigene Beglaubigung — über die Kette, die mitreist.
  if (!(await verifyActorAccountKeyCertificate({
    deviceId: me.deviceId, identityPublicKeyJwk: me.publicKeyJwk, accountKeyJwk,
    accountKeyCert: actorAccountKeyCert, lineage,
  }))) return null;

  const sig = await signWithAccountKey(actorCanonical(groupId, memberId, me.deviceId), as);
  if (!sig) return null;
  const proof: GroupActorProof = {
    v: 1, groupId, memberId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert,
    actorIdentityPublicKeyJwk: me.publicKeyJwk, actorAccountKeyCert, sig,
    ...(lineage.length ? { lineage } : {}),
  };
  buildCache.set(cacheKey, proof);
  return proof;
}

/**
 * Ein Gruppen-Paket mit dem Beleg stempeln. Liefert die fertige JSON-Zeichenkette
 * für den Sende-Weg. Ohne Beleg geht das Paket unverändert hinaus.
 *
 * `asFounder` hängt zusätzlich den Gründer-Beleg an ({@link buildFounderActorProof},
 * 1673) — nur dort, wo ein Empfänger ihn liest: am Moderations-Paket. Jedes
 * andere Gruppen-Paket bliebe damit bloß schwerer (**P10**).
 */
export async function groupPacketJson(
  msg: object,
  groupId: string | undefined,
  opts?: { asFounder?: boolean },
): Promise<string> {
  const proof = groupId ? await buildGroupActorProof(groupId) : null;
  const founder = groupId && opts?.asFounder ? await buildFounderActorProof(groupId) : null;
  return JSON.stringify({
    ...msg,
    ...(proof ? { [GROUP_ACTOR_FIELD]: proof } : {}),
    ...(founder ? { [FOUNDER_ACTOR_FIELD]: founder } : {}),
  });
}

// ── Gründer-Beleg: das Gerät handelt für den ANKER, nicht für einen Eintrag ──
//
// 1673. Der Beleg darüber beantwortet „welcher Mitglieds-Eintrag ist das?" und
// braucht dafür die Beglaubigung des MITGLIEDS-Geräts. Genau die fehlt dem
// Ersatzgerät, sobald das alte Gerät abgemeldet ist: die Konto-Geräte-Liste
// streicht es (`pruneUnlinked`), und ein nie getroffenes Gerät stand dort nie
// (11.41). Gemessen: das Ersatzgerät baut dann keinen Beleg, und jedes andere
// Mitglied verwirft sein Moderations-Paket — der Gründer-Eintrag im Spiegel
// benennt weiter das abgemeldete Gerät.
//
// Eine GEBUNDENE Gruppe braucht diesen Umweg nicht. Ihre Kennung trägt den
// Fingerabdruck des Gründer-Konto-Schlüssels (11.35), und den kann jeder
// Empfänger ohne Vorwissen nachrechnen. Die Frage „ist das die Gründerin?" ist
// dort also ohne Mitglieds-Eintrag beantwortbar — das Gerät belegt, dass es für
// den Konto-Schlüssel steht, dessen Fingerabdruck in der Kennung liegt.
//
// WAS ER NICHT IST: ein Beleg für einen Mitglieds-Eintrag. Er wird darum NICHT
// in {@link provenKinship} geschrieben. Dort stünde er als „Gerät X und Eintrag
// M sind dasselbe Konto" im Beweis-Index und damit in allen Sende-Mengen — und
// den Eintrag M benennt die Gründerin im Gründer-Nachweis SELBST, ohne dass
// jemand prüft, ob M ihr Gerät ist. Eine Gründerin, die Bens Gerät als ihren
// Eintrag angibt, wäre danach bei jedem Dritten „dieselbe Person" wie Ben. Der
// Gründer-Beleg gilt darum nur für das, wofür er gebaut ist: die EINE Gruppe,
// deren Anker er trifft, und nur für die Frage nach der Gründerin.

/** Feldname am Draht. */
export const FOUNDER_ACTOR_FIELD = "_kg";

/** Domänen-Trenner — verschieden von {@link ACTOR_DOMAIN} und jedem anderen Konto-Satz. */
const FOUNDER_ACTOR_DOMAIN = "aregoland-group-founder-actor:v1:";

/** „Das Gerät darin handelt als Gründerin der gebundenen Gruppe `groupId`." */
export interface FounderActorProof {
  v: 1;
  groupId: string;
  /** Der Konto-Schlüssel, dessen Fingerabdruck in der Kennung steht. */
  accountKeyJwk: JsonWebKey;
  /** Geräte-Schlüssel des Handelnden; seine Kennung wird daraus gerechnet. */
  actorIdentityPublicKeyJwk: JsonWebKey;
  /** Die Beglaubigung des Handelnden über `accountKeyJwk`. */
  actorAccountKeyCert: string;
  /** Konto-Unterschrift über die kanonische Form. */
  sig: string;
  /** 1843: Nachfolge-Kette des Konto-Schlüssels, außerhalb der Unterschrift. */
  lineage?: AccountKeySuccession[];
}

function founderActorCanonical(groupId: string, actorDeviceId: string): string {
  return FOUNDER_ACTOR_DOMAIN + JSON.stringify({
    v: 1, t: "group_founder_actor", group_id: groupId, actor: actorDeviceId,
  });
}

const founderBuildCache = new Map<string, FounderActorProof>();

/**
 * Den eigenen Gründer-Beleg für eine gebundene Gruppe bauen — oder `null`, wenn
 * die Kennung keinen Anker trägt, der Anker nicht zu MEINEM Konto-Schlüssel
 * passt oder dieses Gerät den Konto-Schlüssel nicht beglaubigt hat.
 *
 * Die Beglaubigung wird wie beim Beleg darüber touch-frei geholt: ein
 * Fingerabdruck-Konto ohne abgelegte Beglaubigung bekommt `null`. Das bleibt
 * nicht stumm — {@link primeOwnFounderActor} meldet genau diesen Fall, und die
 * Vollansicht des Moments bietet dort die eine Geste an.
 */
export async function buildFounderActorProof(groupId: string): Promise<FounderActorProof | null> {
  const anchor = groupId ? founderAnchorOf(groupId) : null;
  if (!anchor) return null;
  // 3301 (H5c): the group's own identity, as in the proof above.
  const me = kreisIdentity(groupId);
  if (!me?.deviceId || !me.publicKeyJwk) return null;
  const as = me.deviceId;
  const accountKeyJwk = getAccountPublicKeyJwk(as);
  if (!accountKeyJwk) return null;
  if (!(await isOwnAnchor(anchor, as))) return null;
  // 1622: nach einem Zusammenlaufen die alt-gebundene, wie beim Beleg darüber.
  const lineage = getAccountKeyLineage(as);
  const actorAccountKeyCert = await ensureAccountKeyCert({ allowTouch: false }, as)
    ?? (kreisIdentityId(groupId) ? null : await getActorAccountKeyCertSig(lineage));
  if (!actorAccountKeyCert) return null;

  const cacheKey = [groupId, me.deviceId, actorAccountKeyCert, JSON.stringify(accountKeyJwk)].join("\u0000");
  const cached = founderBuildCache.get(cacheKey);
  if (cached) return cached;

  const sig = await signWithAccountKey(founderActorCanonical(groupId, me.deviceId), as);
  if (!sig) return null;
  const proof: FounderActorProof = {
    v: 1, groupId, accountKeyJwk, actorIdentityPublicKeyJwk: me.publicKeyJwk, actorAccountKeyCert, sig,
    ...(lineage.length ? { lineage } : {}),
  };
  // Gegenprüfen, bevor es hinausgeht — dieselbe Prüfung wie beim Empfänger.
  if (!(await verifyFounderActorProof(proof))) return null;
  founderBuildCache.set(cacheKey, proof);
  return proof;
}

function founderWellFormed(p: unknown): p is FounderActorProof {
  const c = p as FounderActorProof | null;
  return !!c
    && c.v === 1
    && typeof c.groupId === "string" && !!c.groupId
    && typeof c.sig === "string" && !!c.sig
    && typeof c.actorAccountKeyCert === "string" && !!c.actorAccountKeyCert
    && !!c.actorIdentityPublicKeyJwk && typeof c.actorIdentityPublicKeyJwk === "object"
    && !!c.accountKeyJwk && typeof c.accountKeyJwk === "object";
}

/**
 * Den Gründer-Beleg prüfen und sagen, WER als Gründerin handelt — oder `null`.
 * Fail-closed, kein Rückfall. Vier Glieder, dieselbe Kette wie
 * {@link verifyGroupActorProof}, nur dass Glied 1 der Anker in der Kennung ist
 * statt eines Mitglieds-Eintrags:
 *  1. der Konto-Schlüssel hasht auf den Anker in `groupId`,
 *  2. die Kennung des Handelnden wird aus seinem Geräte-Schlüssel gerechnet,
 *  3. dieser Geräte-Schlüssel hat DENSELBEN Konto-Schlüssel beglaubigt,
 *  4. der Konto-Schlüssel unterschreibt „dieses Gerät, diese Gruppe".
 * 3 und 4 sind die zwei Richtungen; eine allein ist wertlos (siehe dort).
 */
export async function verifyFounderActorProof(proof: unknown): Promise<string | null> {
  if (!founderWellFormed(proof)) return null;
  try {
    const anchor = founderAnchorOf(proof.groupId);
    if (!anchor) return null;
    // 1843: derselbe Schlüssel wie im Anker (nicht abgelöst) oder sein einziger
    // Nachfolger — mit der mitgereisten Kette als Beleg, abgelegt wird sie erst
    // nach bestandener Prüfung ({@link absorbFounderActorProof}).
    if (!(await founderKeyFitsAnchor(anchor, proof.accountKeyJwk, proof.lineage))) return null;
    const actorDeviceId = await deriveDeviceIdFromJwk(proof.actorIdentityPublicKeyJwk);
    if (!actorDeviceId) return null;
    if (!(await verifyActorAccountKeyCertificate({
      deviceId: actorDeviceId,
      identityPublicKeyJwk: proof.actorIdentityPublicKeyJwk,
      accountKeyJwk: proof.accountKeyJwk,
      accountKeyCert: proof.actorAccountKeyCert,
      lineage: proof.lineage,
    }))) return null;
    const ok = await verifyAnyIdentitySignature(
      proof.accountKeyJwk,
      proof.sig,
      founderActorCanonical(proof.groupId, actorDeviceId),
    );
    return ok ? actorDeviceId : null;
  } catch {
    return null;
  }
}

/**
 * Geprüfte Gründer-Geräte je gebundener Gruppe, Schlüssel „Gruppe\0Gerät".
 * Flüchtig wie {@link provenKinship} und aus demselben Grund ohne Lücke: der
 * Beleg hängt an genau dem Paket, für das er gebraucht wird.
 */
const provenFounderActors = new Set<string>();
const PROVEN_FOUNDER_MAX = 2000;

/**
 * Handelt `deviceId` nachweislich als Gründerin der gebundenen Gruppe `groupId`?
 * Gelesen von der Moderations-Regel (`mayModerateGroup` in `moments.ts`) — für
 * die Anzeige am eigenen Gerät wie für die Annahme beim Empfänger.
 */
export function isProvenFounderActor(groupId: string, deviceId: string): boolean {
  if (!groupId || !deviceId) return false;
  return provenFounderActors.has(`${groupId}\u0000${deviceId}`);
}

/**
 * Geprüfte Gründer-Geräte vergessen — für Tests. Ein Account-Reset braucht das
 * nicht: `wipeLocalAccount` lädt die Seite neu, und dieser Topf lebt nur im RAM.
 */
export function clearProvenFounderActors(): void {
  provenFounderActors.clear();
  founderBuildCache.clear();
}

/**
 * DIE EINZIGE SCHREIB-STELLE für {@link provenFounderActors} — unmittelbar hinter
 * {@link verifyFounderActorProof}. Nur für eine Gruppe, die ich kenne: bei einer
 * fremden gibt es keinen Moment, über den zu entscheiden wäre (**P9**).
 */
async function absorbFounderActorProof(proof: unknown): Promise<void> {
  if (!founderWellFormed(proof)) return;
  if (loadGroupMembers(proof.groupId).length === 0) return;
  const actorDeviceId = await verifyFounderActorProof(proof);
  if (!actorDeviceId) return;
  // 1843s: unter dem Handelnden, dessen Unterschrift eben aufging.
  await absorbAccountKeySuccessions(proof.lineage, actorDeviceId);
  if (provenFounderActors.size >= PROVEN_FOUNDER_MAX) provenFounderActors.clear();
  provenFounderActors.add(`${proof.groupId}\u0000${actorDeviceId}`);
}

/**
 * Am EIGENEN Gerät: kann ich in dieser gebundenen Gruppe als Gründerin handeln?
 * Baut den Beleg und legt ihn über dieselbe Prüfung ab wie ein Empfänger — die
 * Anzeige des Knopfes liest danach dieselbe Menge wie die Annahme, und der Knopf
 * steht nur, wenn das Paket den Beleg wirklich tragen wird (**P16**).
 *
 *  - `"ok"`         — der Beleg entsteht, der Knopf darf stehen.
 *  - `"needs-cert"` — die Gruppe ist meine, aber dieses Gerät hat den
 *                     Konto-Schlüssel nicht beglaubigt. Das kann der Mensch mit
 *                     einer Geste auflösen (**P14**).
 *  - `"old-device-id"` — die Gruppe ist meine, aber die Kennung DIESES Geräts
 *                     stammt aus einer älteren App-Fassung (48 Bit, `AC-…` oder
 *                     12 Hex) und ist nicht der Fingerabdruck seines Schlüssels.
 *                     Ein solches Gerät kann nie Handelnde sein, auch nicht nach
 *                     der Beglaubigungs-Geste — die hülfe nicht und darf darum
 *                     nicht angeboten werden (**P16**). Auflösen kann es der
 *                     Mensch an einem anderen Gerät seines Kontos.
 *  - `"group-unknown"` — die Gruppe ist meine, aber ihr Mitglieder-Spiegel ist
 *                     hier leer. Ohne ihn gibt es keinen Gründer-Eintrag, gegen
 *                     den die Liste des Autors gelesen werden könnte; der Beleg
 *                     würde auch nicht abgelegt. Das heilt, sobald der Spiegel
 *                     ankommt — der Aufrufer fragt dann neu.
 *  - `"unprovable"` — alles oben liegt vor, und der Beleg entsteht trotzdem
 *                     nicht (die Unterschrift scheitert). Kein benannter Grund
 *                     außer diesem; auflösen kann ihn nur, wer den Fehler sieht.
 *  - `"not-mine"`   — keine gebundene Gruppe meines Kontos; nichts zu sagen.
 *
 * Bis 1673f fielen die drei vorletzten in EIN `"unprovable"`, und die Anzeige
 * sagte dazu nichts — ein wortlos fehlender Knopf (Befund des Prüfers).
 */
export type FounderActorReadiness =
  | "ok" | "needs-cert" | "old-device-id" | "group-unknown" | "unprovable" | "not-mine";

export async function primeOwnFounderActor(groupId: string): Promise<FounderActorReadiness> {
  const anchor = groupId ? founderAnchorOf(groupId) : null;
  if (!anchor) return "not-mine";
  // 3301 (H5c): asked as the group's own identity.
  const me = kreisIdentity(groupId);
  if (!me?.deviceId) return "unprovable";
  if (!(await isOwnAnchor(anchor, me.deviceId))) return "not-mine";
  if (loadGroupMembers(groupId).length === 0) return "group-unknown";
  // Vor der Beglaubigungs-Frage: einem alten Gerät hülfe die Geste nicht.
  // 1949: the canonical answer. The raw comparison that stood here called a
  // stock device „old" merely because its id carries the same 96 bits in `AC-`
  // groups — that is a format, not an old 48-bit id.
  const selfCertifying = !!me.publicKeyJwk && await isKeySelfCertifying(me.deviceId, me.publicKeyJwk);
  if (!selfCertifying) return "old-device-id";
  const proof = await buildFounderActorProof(groupId);
  if (proof) await absorbFounderActorProof(proof);
  if (isProvenFounderActor(groupId, me.deviceId)) return "ok";
  return getAccountKeyCertSig(me.deviceId) ? "unprovable" : "needs-cert";
}

// ── Der Speicher: belegte Konto-Zugehörigkeit ────────────────────────────────

/**
 * Belegte Konto-Zugehörigkeit (1477): Paar-Schlüssel „a|b" (sortiert) der
 * Geräte, die ein GEPRÜFTER Beleg als dasselbe Konto ausgewiesen hat. Gelesen
 * wird sie vom Beweis-Index ({@link person-identity}, `provenKinshipPairs`).
 *
 * ER STEHT SEIT 1606 HIER UND NICHT MEHR IM INDEX-MODUL, und das ist der ganze
 * Punkt: dort gab es einen exportierten Setzer (`registerProvenKinship`), über
 * dem „NUR nach bestandener Prüfung aufrufen" stand. Das ist ein Kommentar, kein
 * Riegel (**S12**) — gemessen (1561af, selbst nachgestellt in 1606) stand ein
 * Fremder nach EINEM Aufruf in allen fünf Sende-Mengen, und `sameAccount` sagte
 * ja. Hier gibt es keinen Setzer: geschrieben wird ausschließlich in
 * {@link absorbGroupActorProof}, unmittelbar nachdem
 * {@link verifyGroupActorProof} die vier Glieder durchgerechnet hat. Wer von
 * außen etwas eintragen will, muss die Unterschriften mitbringen — und seit
 * 1606f auch die des HANDELNDEN: eine Kennung, die nur genannt wird, gibt es
 * nicht mehr.
 *
 * FLÜCHTIG (nur Laufzeit, kein localStorage) — dieselbe bewusste Entscheidung
 * wie beim Familien-Verbund, und hier ohne jede Lücke: gebraucht wird die
 * Zugehörigkeit genau dann, wenn ein Gruppen-Paket beurteilt wird, und der Beleg
 * hängt an eben diesem Paket. Nach einem Neustart steht er also wieder da, sobald
 * er gebraucht wird.
 *
 * Vereinigt wird ohne Hebel-2-Veto, wie der Konto-Schlüssel-Hebel (693): eine
 * geprüfte Unterschrift ist der stärkere Beweis, sie braucht die Bestätigung
 * einer Roster-Behauptung nicht.
 */
const provenKinship = new Set<string>();

/** Deckel der belegten Zugehörigkeiten — großzügig über jedem echten Bestand. */
const PROVEN_KINSHIP_MAX = 2000;

function kinshipKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/** Ist dieses Paar schon belegt? Spart dem Empfangs-Weg die Wiederholungs-Krypto. */
export function isProvenKinship(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return provenKinship.has(kinshipKey(a, b));
}

/**
 * Die belegten Paare für den Beweis-Index — je Eintrag `[a, b]`. Nur lesend;
 * es gibt keinen Gegenpart, der von außen etwas hineinlegt.
 */
export function provenKinshipPairs(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const key of provenKinship) {
    const [a, b] = key.split("\u0000");
    if (a && b) out.push([a, b]);
  }
  return out;
}

/**
 * Belegte Zugehörigkeiten vergessen — für Tests. Ein Account-Reset braucht das
 * nicht: `wipeLocalAccount` lädt die Seite neu, und dieser Topf lebt nur im RAM.
 */
export function clearProvenKinship(): void {
  provenKinship.clear();
}

/**
 * 1843: Wird eine Ablösung bekannt, gilt keine gemerkte Zugehörigkeit mehr — ein
 * Beleg, den ein entferntes Gerät vorher mit dem alten Schlüssel eingeliefert
 * hat, darf nicht bis zum nächsten Start weiter tragen. Beide Töpfe sind
 * flüchtig und füllen sich mit dem nächsten Paket wieder, das den Beleg trägt.
 */
try {
  window.addEventListener(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, () => {
    provenKinship.clear();
    provenFounderActors.clear();
    founderBuildCache.clear();
    buildCache.clear();
  });
} catch { /* SSR/Tests ohne window */ }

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
    && typeof c.actorAccountKeyCert === "string" && !!c.actorAccountKeyCert
    && !!c.identityPublicKeyJwk
    && !!c.actorIdentityPublicKeyJwk
    && !!c.accountKeyJwk;
}

/**
 * Den Beleg prüfen und dabei sagen, WER gehandelt hat — oder `null`.
 *
 * ⚠️ DIE KENNUNG DES HANDELNDEN IST KEIN ARGUMENT MEHR (1606f). Bis dahin
 * bekam diese Funktion sie als zweiten Parameter, „von der Leitung" — so stand
 * es im Kommentar, und der Kommentar war die ganze Sicherung. Gemessen vom
 * Tester: ein neues Modul, das die Kennung aus dem UMSCHLAG nahm statt von der
 * Leitung, stellte einen Fremden in alle fünf Sende-Mengen; die Kennung wurde
 * unverändert hingeschrieben. Wer nur eine Kennung nennt, soll damit eine Frage
 * stellen — hier hat er behauptet.
 *
 * Jetzt wird sie ABGELEITET: aus dem Geräte-Schlüssel des Handelnden, dessen
 * Fingerabdruck die Kennung IST. Ein Aufrufer kann sie also gar nicht mehr
 * wählen; wer eine andere Kennung will, braucht deren privaten Schlüssel.
 *
 * Fail-closed: fehlt ein Glied oder geht eines nicht auf, ist die Antwort `null`.
 * Es gibt keinen Rückfall in dieser Funktion.
 *
 * VIER GLIEDER, und jedes trägt (dieselbe Kette wie beim Haus-Beweis und beim
 * Konto-Anker, **A13**):
 *  1. Die Kennung des Mitglieds hasht zu seinem Geräte-Schlüssel, und genau der
 *     hat diesen Konto-Schlüssel beglaubigt.
 *  2. Die Kennung des HANDELNDEN hasht zu seinem Geräte-Schlüssel — daraus wird
 *     sie überhaupt erst gebildet.
 *  3. Der Geräte-Schlüssel des Handelnden hat DENSELBEN Konto-Schlüssel
 *     beglaubigt: „ich stehe für dieses Konto".
 *  4. Der Konto-Schlüssel unterschreibt die kanonische Form, in der die Kennung
 *     des Handelnden steht: „ich stehe für dieses Gerät, in dieser Gruppe".
 *
 * 3 UND 4 SIND DIE ZWEI RICHTUNGEN und beide nötig. Eine Beglaubigung ist eine
 * Unterschrift über einen öffentlichen Wert — jeder kann einen FREMDEN
 * Konto-Schlüssel beglaubigen (3 allein: wertlos). Eine Konto-Unterschrift über
 * eine Kennung ist eine Aussage über einen öffentlichen Wert — jeder kann für
 * ein FREMDES Gerät einstehen (4 allein: wertlos). Zusammen kann nur bestehen,
 * wer beide privaten Schlüssel hält.
 */
export async function verifyGroupActorProof(proof: unknown): Promise<string | null> {
  if (!wellFormed(proof)) return null;
  try {
    // Glied 2: die Kennung des Handelnden entsteht hier — sie kommt von
    // niemandem, sie wird gerechnet.
    const actorDeviceId = await deriveDeviceIdFromJwk(proof.actorIdentityPublicKeyJwk);
    if (!actorDeviceId) return null;
    // A proof about itself says nothing — there the device-exact comparison
    // bites anyway, and so the proof stays bounded to its one purpose. 1949:
    // asked through the canonical answer, so a `memberId` in the `AC-` format
    // cannot slip past this bar by its spelling alone.
    if (await isKeySelfCertifying(proof.memberId, proof.actorIdentityPublicKeyJwk)) return null;
    // Glied 1: die Mitglieds-Kennung hasht zu ihrem Geräte-Schlüssel, und genau
    // der hat diesen Konto-Schlüssel beglaubigt.
    if (!(await verifyAccountKeyCertificate({
      deviceId: proof.memberId,
      identityPublicKeyJwk: proof.identityPublicKeyJwk,
      accountKeyJwk: proof.accountKeyJwk,
      accountKeyCert: proof.accountKeyCert,
    }))) return null;
    // Glied 3: dasselbe für den Handelnden — er steht selbst für dieses Konto.
    // Das ist die Zeile, die aus „memberId BEHAUPTET, das Gerät sei seins" ein
    // „das Gerät sagt es selbst" macht.
    //
    // 1622: Die Beglaubigung darf auf einen Vorgänger lauten, in den der
    // Konto-Schlüssel nur ZUSAMMENGELAUFEN ist — belegt mit der mitreisenden
    // `merge`-Aussage, die der Schlüssel dieses Belegs selbst unterschrieben
    // hat. Sie bleibt die des HANDELNDEN, von seinem Geräte-Schlüssel; ein
    // Fremder bräuchte dafür den privaten siegreichen Schlüssel des Kontos.
    if (!(await verifyActorAccountKeyCertificate({
      deviceId: actorDeviceId,
      identityPublicKeyJwk: proof.actorIdentityPublicKeyJwk,
      accountKeyJwk: proof.accountKeyJwk,
      accountKeyCert: proof.actorAccountKeyCert,
      lineage: proof.lineage,
    }))) return null;
    // Glied 4: der Konto-Schlüssel beauftragt GENAU dieses Gerät in GENAU dieser
    // Gruppe. Ein weitergereichter Beleg ist damit nicht wertlos, sondern
    // weiterhin WAHR — er sagt etwas über zwei Geräte desselben Kontos, und das
    // bleibt es, wer immer ihn trägt. Genau darum darf die Leitung fehlen.
    const ok = await verifyAnyIdentitySignature(
      proof.accountKeyJwk,
      proof.sig,
      actorCanonical(proof.groupId, proof.memberId, actorDeviceId),
    );
    return ok ? actorDeviceId : null;
  } catch {
    return null;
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
 * ⚠️ SIE NIMMT NUR NOCH DAS PAKET (1606f). Bis dahin bekam sie daneben die
 * Kennung der Leitung, und die wurde ungeprüft als eine Hälfte des Paares
 * eingetragen — ein Aufrufer, der sie aus dem Umschlag statt von der Leitung
 * nahm, stellte damit einen Fremden in alle fünf Sende-Mengen (gemessen vom
 * Tester). Wer handelt, steht jetzt IM Beleg und wird daraus abgeleitet; ein
 * Argument, mit dem man sich vertun könnte, gibt es nicht mehr.
 *
 * `text` ist das entschlüsselte Paket.
 */
export async function absorbGroupActorProof(text: string): Promise<void> {
  if (!text) return;
  const hasMember = text.includes(GROUP_ACTOR_FIELD);
  const hasFounder = text.includes(FOUNDER_ACTOR_FIELD);
  if (!hasMember && !hasFounder) return; // billiger Vorfilter
  let parsed: Record<string, unknown> | null;
  try {
    parsed = JSON.parse(text) as Record<string, unknown> | null;
  } catch {
    return;
  }
  // 1673: der Gründer-Beleg an derselben Stelle — aus demselben Grund (**S12**).
  if (hasFounder) await absorbFounderActorProof(parsed?.[FOUNDER_ACTOR_FIELD]);
  if (!hasMember) return;
  const proof = parsed?.[GROUP_ACTOR_FIELD];
  if (!wellFormed(proof)) return;
  // Der Beleg gilt für eine Gruppe, in der dieser Eintrag WIRKLICH steht — oder
  // für eine, die ich noch gar nicht kenne. Der zweite Fall ist die EINLADUNG:
  // dort ist mein Spiegel leer, und die Gründerin kündigt gerade erst an. Ohne
  // ihn bekäme eine Neue, die vom Zweitgerät der Gründerin eingeladen wird, bei
  // einer Gruppe der alten Sorte gar nichts (gemessen in 1477a).
  //
  // Eine Schranke gegen Missbrauch ist diese Zeile ohnehin nicht — belegen kann
  // ein Absender nur Geräte SEINES Kontos, und seit 1606f ist das wirklich so:
  // das genannte Gerät steht mit seiner eigenen Beglaubigung dafür ein. Sie
  // hält nur fern, was keinen Zweck hat (**P9**).
  const known = loadGroupMembers(proof.groupId);
  if (known.length > 0 && !known.some((m) => m.deviceId === proof.memberId)) return;
  const actorDeviceId = await verifyGroupActorProof(proof);
  if (!actorDeviceId) return;
  // 1843s: Die Kette erst NACH bestandener Prüfung ablegen, und unter dem
  // Handelnden, dessen Kennung eben aus seinem eigenen Schlüssel gerechnet wurde.
  await absorbAccountKeySuccessions(proof.lineage, actorDeviceId);
  // Schon bekannt? Dann ist der Zustand bereits der, den der Beleg herstellen
  // will — nichts einzutragen. Die Abkürzung steht seit 1606f HINTER der
  // Prüfung: sie hing vorher an der Kennung des Aufrufers, und die gibt es
  // nicht mehr, bevor gerechnet wurde.
  if (isProvenKinship(proof.memberId, actorDeviceId)) return;
  // DIE EINZIGE SCHREIB-ZEILE. Beide Kennungen sind hier gerechnet, keine
  // genannt: `memberId` hängt an seiner Beglaubigung, der Handelnde ist der
  // Fingerabdruck seines eigenen Schlüssels. Es gibt keinen Setzer daneben, und
  // es gibt kein Argument, über das jemand eine dritte Kennung hereinreichen
  // könnte (1606, 1606f).
  //
  // Deckel gegen Flutung: eine Gegenseite kann sich beliebig viele eigene Konten
  // bauen und für jedes einen gültigen Beleg schicken. Bei Überlauf wird
  // komplett geleert statt einzeln verdrängt — billig, selten, und wie beim
  // Ergebnis-Merker des Haus-Beweises (`space-member-devices.ts`). Verdrängen
  // hieße, dass ein Fluter die Tabelle dauerhaft besetzt und ehrliche
  // Zugehörigkeiten gar nicht mehr hineinkommen; Leeren heilt sich selbst, weil
  // jeder Beleg an dem Paket hängt, für das er gebraucht wird.
  if (provenKinship.size >= PROVEN_KINSHIP_MAX) provenKinship.clear();
  provenKinship.add(kinshipKey(proof.memberId, actorDeviceId));
}
