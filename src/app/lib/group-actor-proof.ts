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

import { kreisIdentity, kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { identitySiblingCerts } from "@/app/lib/identities/identity-account-key";
import { getAccountKeyLineage, getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import {
  ACCOUNT_KEY_LINEAGE_CHANGED_EVENT,
  absorbAccountKeySuccessions,
  judgeAccountKeyAgainstPin,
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
import { houseRoles, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4010w: the proofs run on the core (`core/src/cards/house/group_actor.rs`,
// card 6 6.141 part 3l for card 11): the canonical forms, building and
// checking both proofs (the actor's id from its own key, card 2's two
// certificates, the signature on the core's own verifier, the anchor), the
// packet, and the proven pairs and founder actors, kept by the core. Asked of
// this side: the group's own identity and its further identity, the member
// list, the account key, roster and lineage, the actor's certificate, card 2's
// checks and judgement, the build caches, the signature and storing a lineage.
const RULES: HouseSyncRules = {
  me: (groupId: string) => {
    const me = kreisIdentity(groupId);
    return me?.deviceId ? JSON.stringify({ deviceId: me.deviceId, ...(me.publicKeyJwk ? { publicKeyJwk: me.publicKeyJwk } : {}) }) : null;
  },
  further: (groupId: string) => kreisIdentityId(groupId),
  members: (groupId: string) => JSON.stringify(loadGroupMembers(groupId)),
  // The key and the lists cross as JSON text: their members keep their order.
  accountKey: (as: string) => {
    const jwk = getAccountPublicKeyJwk(as);
    return jwk ? JSON.stringify(jwk) : null;
  },
  // 3301: for a profile the siblings of its identity with their certificates (`identitySiblingCerts`).
  roster: (further: string | null) => JSON.stringify(further
    ? identitySiblingCerts(further).map((c) => ({ deviceId: c.deviceId, publicKeyJwk: c.publicKeyJwk, accountKeyCert: c.cert }))
    : getAccountRoster()),
  lineage: (as: string) => JSON.stringify(getAccountKeyLineage(as)),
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
  actorCertSig: async (as: string, further: boolean, lineage: AccountKeySuccession[]) =>
    (await ensureAccountKeyCert({ allowTouch: false }, as)) ?? (further ? null : await getActorAccountKeyCertSig(lineage)),
  certSig: (deviceId: string) => getAccountKeyCertSig(deviceId),
  cached: (key: string) => {
    const p = buildCache.get(key);
    return p ? JSON.stringify(p) : null;
  },
  founderCached: (key: string) => {
    const p = founderBuildCache.get(key);
    return p ? JSON.stringify(p) : null;
  },
  remember: (key: string, proof: FounderActorProof) => {
    founderBuildCache.set(key, proof);
    return null;
  },
  deviceCert: (deviceId: string, identityPublicKeyJwk: JsonWebKey, accountKeyJwk: JsonWebKey, accountKeyCert: string) =>
    verifyAccountKeyCertificate({ deviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert }),
  actorCert: (deviceId: string, identityPublicKeyJwk: JsonWebKey, accountKeyJwk: JsonWebKey, accountKeyCert: string, lineage?: AccountKeySuccession[]) =>
    verifyActorAccountKeyCertificate({ deviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert, lineage }),
  judgePin: (anchor: string, jwk: JsonWebKey, lineage?: readonly unknown[] | null) => judgeAccountKeyAgainstPin(anchor, jwk, lineage),
  sign: (canonical: string, as: string) => signWithAccountKey(canonical, as),
  // 1843s: stored only after the signature, under the actor whose id was just computed.
  absorb: (chain: unknown, origin: string) => absorbAccountKeySuccessions(chain, origin),
};

// The domain `aregoland-group-actor:v1:` (cross-protocol separation) is the core's.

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
// The canonical form is the core's (`actorCanonical`).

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
  // Remembered per key on this side (the core names the key, `cached` asks it).
  const out = await houseRolesAsync<{ proof: GroupActorProof; key?: string } | null>("buildGroupActorProof", { groupId: T(groupId) }, RULES);
  if (!out) return null;
  if (out.key) {
    const known = buildCache.get(out.key);
    if (known) return known;
    buildCache.set(out.key, out.proof);
  }
  return out.proof;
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
  return houseRoles<string>("groupPacket", { msg: T(msg), proof: T(proof), founder: T(founder) });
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
// The founder proof's domain `aregoland-group-founder-actor:v1:` is the core's.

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

// The canonical form is the core's (`founderActorCanonical`).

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
  const out = await houseRolesAsync<{ proof: FounderActorProof; key?: string } | null>("buildFounderActorProof", { groupId: T(groupId) }, RULES);
  if (!out) return null;
  if (out.key) {
    const known = founderBuildCache.get(out.key);
    if (known) return known;
    founderBuildCache.set(out.key, out.proof);
  }
  return out.proof;
}

// The shape checks are the core's.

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
  return houseRolesAsync<string | null>("verifyFounderActorProof", { proof: T(proof) }, RULES);
}

/**
 * Geprüfte Gründer-Geräte je gebundener Gruppe, Schlüssel „Gruppe\0Gerät".
 * Flüchtig wie {@link provenKinship} und aus demselben Grund ohne Lücke: der
 * Beleg hängt an genau dem Paket, für das er gebraucht wird.
 */
// The proven founder actors are kept by the core (2000, emptied whole on overflow).

/**
 * Handelt `deviceId` nachweislich als Gründerin der gebundenen Gruppe `groupId`?
 * Gelesen von der Moderations-Regel (`mayModerateGroup` in `moments.ts`) — für
 * die Anzeige am eigenen Gerät wie für die Annahme beim Empfänger.
 */
export function isProvenFounderActor(groupId: string, deviceId: string): boolean {
  return houseRoles<boolean>("isProvenFounderActor", { groupId: T(groupId), deviceId: T(deviceId) });
}

/**
 * Geprüfte Gründer-Geräte vergessen — für Tests. Ein Account-Reset braucht das
 * nicht: `wipeLocalAccount` lädt die Seite neu, und dieser Topf lebt nur im RAM.
 */
export function clearProvenFounderActors(): void {
  houseRoles("clearProvenFounderActors", {});
  founderBuildCache.clear();
}

/**
 * DIE EINZIGE SCHREIB-STELLE für {@link provenFounderActors} — unmittelbar hinter
 * {@link verifyFounderActorProof}. Nur für eine Gruppe, die ich kenne: bei einer
 * fremden gibt es keinen Moment, über den zu entscheiden wäre (**P9**).
 */
// Learning a founder proof is the core's (inside `absorbGroupActorProof` and `primeOwnFounderActor`).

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
  return houseRolesAsync<FounderActorReadiness>("primeOwnFounderActor", { groupId: T(groupId) }, RULES, true);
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
// The proven pairs are kept by the core.

/** Deckel der belegten Zugehörigkeiten — großzügig über jedem echten Bestand. */


/** Ist dieses Paar schon belegt? Spart dem Empfangs-Weg die Wiederholungs-Krypto. */
export function isProvenKinship(a: string, b: string): boolean {
  return houseRoles<boolean>("isProvenKinship", { a: T(a), b: T(b) });
}

/**
 * Die belegten Paare für den Beweis-Index — je Eintrag `[a, b]`. Nur lesend;
 * es gibt keinen Gegenpart, der von außen etwas hineinlegt.
 */
export function provenKinshipPairs(): Array<[string, string]> {
  return houseRoles<Array<[string, string]>>("provenKinshipPairs", {});
}

/**
 * Belegte Zugehörigkeiten vergessen — für Tests. Ein Account-Reset braucht das
 * nicht: `wipeLocalAccount` lädt die Seite neu, und dieser Topf lebt nur im RAM.
 */
export function clearProvenKinship(): void {
  houseRoles("clearProvenKinship", {});
}

/**
 * 1843: Wird eine Ablösung bekannt, gilt keine gemerkte Zugehörigkeit mehr — ein
 * Beleg, den ein entferntes Gerät vorher mit dem alten Schlüssel eingeliefert
 * hat, darf nicht bis zum nächsten Start weiter tragen. Beide Töpfe sind
 * flüchtig und füllen sich mit dem nächsten Paket wieder, das den Beleg trägt.
 */
try {
  window.addEventListener(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, () => {
    clearProvenKinship();
    clearProvenFounderActors();
    buildCache.clear();
  });
} catch { /* SSR/Tests ohne window */ }

// ── Empfänger-Seite ──────────────────────────────────────────────────────────

/** Formprüfung, bevor irgendetwas Teures läuft. */
// The shape checks are the core's.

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
  return houseRolesAsync<string | null>("verifyGroupActorProof", { proof: T(proof) }, RULES);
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
  // The cheap filter stays here: most packets carry neither field.
  if (!text.includes(GROUP_ACTOR_FIELD) && !text.includes(FOUNDER_ACTOR_FIELD)) return;
  await houseRolesAsync("absorbGroupActorProof", { text: T(text) }, RULES, true);
}
