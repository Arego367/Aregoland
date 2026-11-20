/**
 * Personen-Identität — alle Geräte EINER Person als EINE Person führen (Aufgabe 538).
 *
 * Problem: Ein Kontakt-Eintrag, ein Chat und ein Anruf-Log-Eintrag hängen je an
 * GENAU EINER Geräte-ID. Hat eine Person mehrere Geräte (Handy + PC + …), tauchte sie
 * bisher MEHRFACH auf — als getrennte Kontakte/Chats — und ein Anruf erreichte nur das
 * eine bekannte Gerät. Dieses Modul fasst die Geräte einer Person anhand der bereits
 * P2P geteilten Geräte-Listen ({@link contact-device-rosters}, Multi-Device Phase 2)
 * deterministisch zu EINER Person zusammen.
 *
 * Gruppierung: Union-Find über alle bekannten Kontakt-Geräte-Listen. Jede geteilte
 * Liste verbindet ihren Schlüssel (die bekannte Geräte-ID) mit allen darin gelisteten
 * Geräten zu EINER Gruppe — egal über welches Gerät die Liste empfangen wurde, und
 * transitiv über mehrere Listen hinweg. So werden auch zwei unabhängig hinzugefügte
 * Geräte derselben Person zusammengeführt, sobald nur EINES seine Liste geteilt hat
 * (robust für „6 Geräte, alle online", Aras 538o).
 *
 * Veto gegen einseitig kopierte Fremd-Geräte (691, Hebel 2): Hat ein gelistetes Gerät
 * SELBST schon eine Liste über seinen eigenen authentifizierten Kanal geteilt, gilt
 * eine fremde Liste, die es beansprucht, nur mit dessen eigener Bestätigung — sonst
 * könnte ein Kontakt das echte, selbst-zertifizierte Gerät einer fremden Person in
 * seine Liste kopieren und sich damit app-weit mit ihr zusammenführen. Geräte, die
 * noch nie selbst gesprochen haben, werden weiter über die einzelne Behauptung
 * zusammengeführt (538o bleibt).
 *
 * Konto-Schlüssel-Hebel (693, aus 691c): Zwei Kontakte, die an denselben gebundenen
 * öffentlichen KONTO-Schlüssel (635-TOFU, `StoredContact.accountKeyJwk`) gebunden sind,
 * werden direkt zusammengeführt, UNABHÄNGIG vom Geräte-Listen-Abgleich. Das schließt
 * die selbst-heilende Rest-Kante aus 691 sofort (zwei Geräte derselben Person beide
 * direkte Kontakte + per LWW veraltete geteilte Liste → Person kurz doppelt).
 *
 * ⚠️ ER WAR BEHAUPTBAR — anders, als hier bis 1477z stand („BEWEISBAR dieselbe
 * Person"). Seit 1500 liegt er darum NUR noch im vollen Index; der Beweis-Modus
 * kennt ihn nicht mehr. Beide Wege zum Anker sind inzwischen zu: die Bindung aus
 * der Geräte-Liste hängt an der Leitung (1500, `learnAccountKeyFromRoster`), und
 * seit 1559 muss auch der Anker aus dem ERST-KOPPELN seine Beglaubigung
 * mitbringen (QR/Kurzcode/Link/Anfrage/Sym-Pairing/contact_reverse —
 * `provenAccountAnchor`). Was hier gelesen wird, trägt darum seinen Beleg
 * (the core reads only such keys, `persons.rs`).
 *
 * DASS ER DAMIT WIEDER IN DEN BEWEIS-MODUS DÜRFTE, IST HIER NICHT ENTSCHIEDEN.
 * 1559 hat die Wurzel geschlossen, nicht die Schranke verschoben; wer sie
 * verschiebt, öffnet Berechtigungen und braucht dafür seine eigene Messung
 * (**A9**). Bis dahin bleibt der Hebel im vollen Index — siehe
 * {@link PersonIndexOptions}.
 *
 * Familien-Verbund-Anker (726): Für die berechtigte, server-autoritative
 * Kind↔Verwalter-Beziehung (Kinderschutz-Ausnahme, wie 635 Schicht 1) liefert der
 * Server Gruppen „diese Geräte-IDs sind EINE Person" — seit 1606 auf GENAU EINEM
 * Weg, der Anruf-Ziel-Auflösung /call/guardian-targets. Der `auth_ok`-Weg lieferte
 * dieselben Gruppen als fertige Liste und wurde geglaubt; er ist jetzt der Anlass,
 * die Auflösung zu FRAGEN, statt selbst die Antwort zu sein. Ohne diesen Anker blieb
 * ein Verwalter mit zwei nur server-seitig (EUDI-Anker) verbundenen Geräten beim
 * Kind DOPPELT sichtbar: die Verwalter-Kontakte aus dem Familien-Sync tragen keinen
 * Konto-Schlüssel, und ohne Client-Kopplung teilen die Geräte keine gemeinsame
 * Roster-Liste. Die Gruppen werden wie der Konto-Schlüssel-Hebel direkt vereinigt
 * (ohne Hebel-2-Veto) und bleiben FLÜCHTIG (nur Laufzeit, kein localStorage) —
 * dieselbe bewusste Entscheidung wie bei der Anruf-Ziel-Auflösung: abgeleitetes
 * Beziehungs-Wissen, kein persistiertes Verzeichnis. Der Topf selbst liegt seit
 * 1606 in {@link signal/guardian-targets} — dort, wo der Server gefragt wird.
 *
 * Kanonische Personen-ID: stabiler Vertreter der Gruppe — das als Hauptgerät
 * markierte Gerät, sonst die lexikografisch kleinste Geräte-ID. Rein aus lokalen
 * Daten abgeleitet, keine Migration, kein Server (EISERNE REGEL: die Geräte-Listen
 * stammen P2P vom Kontakt, nichts davon liegt auf dem Server).
 */

import { getAllContactRosters } from "@/app/lib/contact-device-rosters";
import { provenKinshipPairs } from "@/app/lib/group-actor-proof";
import { serverVerbundGroups } from "@/app/lib/signal/guardian-targets";
import { accountKeyHeadCanonSync } from "@/app/lib/account-key-lineage";
import { peopleAsk } from "@/app/lib/core/people-core";

/*
 * The contacts' certified account keys (1559: only a key that carries its
 * `accountKeyCert` counts — a bound anchor without its proof unites nothing,
 * **S17**, **S15**) are read by the core, past the shelf, straight from the raw
 * contact store, as this file did (`readContactAccountKeys`, 3882d).
 */

/**
 * DIE SCHREIB-SEITE STEHT NICHT MEHR HIER (1606).
 *
 * Bis dahin lagen zwei Töpfe in dieser Datei — die Familien-Verbünde (726) und
 * die belegten Zugehörigkeiten (1477) — und jeder hatte einen exportierten
 * Setzer, der schlicht glaubte, was ihm gereicht wurde. Über dem einen stand
 * „NUR nach bestandener Prüfung aufrufen": ein Kommentar, kein Riegel (**S12**).
 * Gemessen (1561af, in 1606 selbst nachgestellt) genügte EIN Aufruf mit
 * `[[fremd, verwalter]]`, und der Fremde stand in Belohnung, Verwalter-Liste,
 * Klingeln, Klingel-Abbruch und 1:1-Anruf — während der Roster-Speicher ihn gar
 * nicht kannte.
 *
 * Der Riegel aus 1561 konnte das nicht fassen und war deshalb nicht falsch: er
 * bewacht, WER den behauptbaren Satz lesen darf. Das ist eine andere Wand
 * desselben Raums; ein Riegel an den Lesern hält die Schreiber nicht, egal wie
 * vollständig die Leser-Liste wird.
 *
 * DIE REGEL, DIE JETZT GILT — und sie ist die eigentliche Antwort, nicht die
 * Verschiebung: **Ein Eingang in den Beweis-Index nimmt vom Aufrufer nie
 * entgegen, WER zu wem gehört.** Er nimmt einen BELEG und rechnet ihn selbst
 * nach, oder er fragt den eigenen Server und schreibt dessen ANTWORT. Wer nur
 * eine Kennung nennt, stellt damit eine Frage — keine Behauptung.
 *
 * Darum sitzt jeder Topf jetzt dort, wo seine Herkunft feststeht, und keiner hat
 * einen Setzer daneben:
 *
 *  - **726** in {@link signal/guardian-targets}: geschrieben allein aus dem
 *    Antwort-Körper von `POST /call/guardian-targets`. Für eine Beziehung, die
 *    es nicht gibt, antwortet der Server 403 und es wird nichts eingetragen.
 *  - **1477** in {@link group-actor-proof}: geschrieben allein in der Zeile
 *    hinter `verifyGroupActorProof`. Beide Kennungen des Paares sind dort
 *    GERECHNET, keine genannt — bis 1606f kam der Handelnde als Argument
 *    „von der Leitung", und wer ihn stattdessen aus einem Umschlag nahm,
 *    schrieb ihn unverändert hinein.
 *  - **die beglaubigte Geräte-Liste** in {@link contact-device-rosters}: die
 *    Beglaubigung wird beim Ablegen selbst nachgerechnet, statt als fertige
 *    Kennungs-Liste entgegengenommen zu werden.
 *
 * Diese Datei LIEST die drei nur noch. Sie hat keinen Schreibweg mehr — und das
 * ist keine Bequemlichkeit, sondern die Zusicherung: wer hier einen anlegt,
 * macht die Tür wieder auf, die 1606 zugemacht hat.
 */

export interface PersonDevice {
  deviceId: string;
  isMain: boolean;
}

export interface PersonIndex {
  /** Kanonische Personen-ID einer Geräte-ID (die ID selbst, wenn unbekannt/allein). */
  personIdOf(deviceId: string): string;
  /** Alle Geräte der Person (inkl. der gegebenen ID). Mindestens die ID selbst. */
  devicesOf(deviceId: string): PersonDevice[];
  /** Ob die Geräte-ID in IRGENDEINER geteilten Liste als Hauptgerät markiert ist. */
  isMain(deviceId: string): boolean;
}

/**
 * WELCHEN Index — und die Antwort ist seit 1561 PFLICHT.
 *
 * Bis dahin war der volle Index die Vorgabe: `buildPersonIndex()` ohne Argument
 * gab die Fassung MIT den Behauptungen heraus, und ob eine Stelle Anzeige oder
 * Empfänger-Liste war, stand im Aufruf nirgends. Der Schutz lebte davon, dass
 * der Nächste an `provenOnly` denkt — und genau das ist der Schalter, den
 * **S12** meint. Gemessen vom Tester (1561e) an SECHS Sende-Stellen, jede über
 * den vollen Index: in jeder Angriffs-Verfassung stand der Angreifer im Ziel,
 * und mit dem Beweis-Modus in keiner.
 *
 * Darum gibt es die Fassung ohne Argument nicht mehr. Wer die volle will, sagt
 * ausdrücklich, warum die Behauptung an SEINER Stelle richtig ist
 * ({@link ClaimingPersonIndexOptions.claimsOk}) — ein Satz im Quelltext, den
 * der nächste Leser gegen seinen eigenen Fall halten kann.
 *
 * WER SENDET, KOMMT HIER GAR NICHT VORBEI: die Empfänger-Auffächerung hat eine
 * eigene Tür ({@link delivery-targets}), und die kennt nur den Beweis-Modus.
 */
export type PersonIndexOptions = ProvenPersonIndexOptions | ClaimingPersonIndexOptions;

export interface ClaimingPersonIndexOptions {
  provenOnly: false;
  /**
   * Warum die Behauptung an dieser Stelle richtig ist — kurz, im Quelltext.
   *
   * Für Anzeige und Zuordnung ist der volle Index die richtige Antwort: dass
   * Ben Annas Gerät neben seines stellt, macht die Liste falsch, aber nicht
   * gefährlich. Gefährlich wird sie, wenn eine BERECHTIGUNG oder ein
   * EMPFÄNGER daran hängt. Wer hier keinen Satz zustande bringt, hat die
   * falsche Tür erwischt.
   */
  claimsOk: string;
}

export interface ProvenPersonIndexOptions {
  /**
   * Nur BEWIESENE Zugehörigkeit vereinigen (1477e) — jede Quelle, aus der eine
   * Gegenseite etwas BEHAUPTEN kann, bleibt draußen.
   *
   * SEIT 1500 HÄLT DER NAME, WAS ER VERSPRICHT. Bis dahin nicht: von den vier
   * Quellen waren gemessen ZWEI behauptbar, und nur eine davon fiel heraus.
   * Beide sind jetzt zu, aber auf entgegengesetztem Weg — die eine kam herein,
   * die andere ging hinaus:
   *
   *  - **Die Kontakt-Geräte-Liste ist DRIN, aber nur ihr beglaubigter Teil.**
   *    Sie war die billigste Behauptung: wer ein Gerät auflistet, das mir
   *    gegenüber noch nie selbst gesprochen hat, wurde geglaubt (gemessen
   *    1414bn — Ben trägt ANNAS Gerät in seine eigene Liste und unterschreibt
   *    ECHT). Seit 1500 trägt sie eine Beglaubigung je Gerät UND die Kennung
   *    dessen, der sie ausliefert, in EINER Unterschrift des Konto-Schlüssels;
   *    was diese Prüfung besteht, ist ein Beweis. Eine Liste ohne Beglaubigung
   *    bleibt eine Behauptung und kommt hier gar nicht erst an.
   *
   *  - **693 (Konto-Schlüssel-Hebel) ist RAUS.** Der Roster-Weg zu ihm ist
   *    geschlossen (1500), aber der Anker wurde auch beim ERST-KOPPELN
   *    gebunden, und dort stand er ungeprüft im Share-Payload — am Code
   *    nachgesehen (1500a): QR, Kurzcode, Link und Kontakt-Anfrage prüften den
   *    GERÄTE-Schlüssel gegen die Kennung (`isKeySelfCertifying`), den
   *    KONTO-Schlüssel nicht. Wer einen fremden Konto-Schlüssel in seinen
   *    eigenen Code schrieb, wurde hier mit dessen Eigentümerin vereinigt.
   *    Eigene Wurzel, eigenes Fach: geschlossen in 1559
   *    (`provenAccountAnchor` — der Anker muss seine Beglaubigung mitbringen),
   *    hier fiel der Hebel nur heraus.
   *
   *    ER IST DESHALB NICHT VON SELBST WIEDER DRIN. Ihn zurückzuholen hieße
   *    Berechtigungen öffnen, und das ist eine eigene Entscheidung mit eigener
   *    Messung — nicht die Nebenwirkung einer geschlossenen Wurzel.
   *
   * Die anderen zwei kann eine Gegenseite ohnehin nicht behaupten:
   *  - **726** kommt ausschließlich vom eigenen Server, nicht aus P2P-Verkehr —
   *    und seit 1606 nur noch aus dessen ANTWORT, nicht mehr aus einer Gruppe, die
   *    ein Aufrufer mitbringt.
   *  - **1477** ist eine geprüfte Unterschrift des Konto-Schlüssels, gebildet mit
   *    der an die LEITUNG gebundenen Absender-Kennung — seit 1606 auch nur noch
   *    dort eintragbar, wo diese Prüfung läuft.
   *
   * WAS DAS FÜR AUFRUFER HEISST. Eine Prüfstelle, die vorher den vollen Index
   * fragte, gewinnt hier. Eine Zeile, die heute GERÄTE-EXAKT ist, darf dieser
   * Modus NICHT lockern: dort öffnet er. Dafür gibt es
   * `isSenderProvenByActorProof` (task-invitations), das ganz ohne Index auskommt
   * — siehe die Warnung an `senderIsOwner` in `use-p2p-handlers.ts`.
   *
   * Für Anzeige und Zuordnung bleibt der volle Index richtig: dass Ben Annas
   * Gerät neben seine stellt, macht die Liste falsch, aber nicht gefährlich.
   * Gefährlich wird sie erst, wenn eine BERECHTIGUNG daran hängt — und genau
   * dort steht diese Schranke ({@link isSenderAccountProven}).
   */
  provenOnly: true;
}

/**
 * Baut den Personen-Index EINMAL aus allen geteilten Geräte-Listen. Für Heiß-Pfade
 * (Menschen-Liste) einmal bauen und mehrfach abfragen, statt pro Eintrag neu.
 *
 * Mit `provenOnly` antwortet er ausschließlich aus beweisbaren Quellen — siehe
 * {@link PersonIndexOptions}. Das Argument ist PFLICHT (1561): welche Fassung
 * eine Stelle braucht, soll im Aufruf stehen und nicht in der Vorgabe.
 */
export function buildPersonIndex(opts: PersonIndexOptions): PersonIndex {
  return foldPersons({
    provenOnly: opts.provenOnly === true,
    ...gatherPersonInputs(),
    headOf: (jwk) => accountKeyHeadCanonSync(jwk as JsonWebKey),
  });
}

/** The other cards' answers the index is folded from (this session's memory and stores). */
export function gatherPersonInputs(): PersonGathered {
  return {
    rosters: getAllContactRosters(),
    verbund: serverVerbundGroups(),
    pairs: provenKinshipPairs(),
  };
}

export type PersonGathered = Pick<PersonFoldInput, "rosters" | "verbund" | "pairs">;

/** What the index is folded from — the other cards' answers, gathered by {@link buildPersonIndex}. */
export interface PersonFoldInput {
  provenOnly: boolean;
  /** The shared contact device lists with their attested part (`contact-device-rosters`). */
  rosters: ReadonlyArray<{ knownDeviceId: string; devices: ReadonlyArray<{ deviceId: string; isMain?: boolean } | null | undefined>; attestedIds: readonly string[] }>;
  /** The server's family groups (726, `signal/guardian-targets`). */
  verbund: ReadonlyArray<readonly string[]>;
  /** The proven same-account pairs (1477, `group-actor-proof`). */
  pairs: ReadonlyArray<readonly [string, string]>;
  /** The head of a bound account key's succession (1843, `account-key-lineage`). */
  headOf: (jwk: unknown) => string;
}

/**
 * The fold itself — since 3882d in the core (card 4, `core/src/cards/people/persons.rs`);
 * this is its adapter and the vectors' seam. The rules, in the order they fold:
 *
 *  - the shared contact device lists — in the proven mode only their attested
 *    part (1500), in the full mode with the veto of a device that spoke itself
 *    against a foreign list claiming it (691);
 *  - contacts bound to the same account key, by the head of its succession
 *    (693/1843) — full mode only, and only a key that carries its certificate
 *    (1559; the contacts are read past the shelf, as `readContactAccountKeys`
 *    did);
 *  - the server's family groups (726) and the proven same-account pairs (1477);
 *  - the canonical person id: the group's main device, else its smallest id.
 *
 * The heads come from the lineage's memo, which only this side has: the core
 * names the keys it needs (`{need}`), and the second call carries their heads.
 */
export function foldPersons(input: PersonFoldInput): PersonIndex {
  const base = { proven: input.provenOnly, ...foldWire(input) };
  let r = peopleAsk<FoldAnswer>("persons", { q: "index", ...base });
  if ("need" in r) {
    const heads = r.need.heads.map((k) => [k, input.headOf(JSON.parse(k))]);
    r = peopleAsk<FoldAnswer>("persons", { q: "index", ...base, heads: JSON.stringify(heads) });
    if ("need" in r) throw new Error("person index: the core asked twice");
  }
  const canonical = new Map<string, string>();
  const membersByPerson = new Map<string, string[]>();
  for (const [personId, members] of r.persons) {
    membersByPerson.set(personId, members);
    for (const m of members) canonical.set(m, personId);
  }
  const mainIds = new Set(r.main);
  return {
    personIdOf(deviceId) {
      return canonical.get(deviceId) ?? deviceId;
    },
    devicesOf(deviceId) {
      const personId = canonical.get(deviceId);
      const members = personId ? membersByPerson.get(personId) : undefined;
      const ids = members && members.length ? members : [deviceId];
      return ids.map((id) => ({ deviceId: id, isMain: mainIds.has(id) }));
    },
    isMain(deviceId) {
      return mainIds.has(deviceId);
    },
  };
}

/** The gathered inputs as they cross to the core: JSON text each. */
export function foldWire(g: PersonGathered): { rosters: string; verbund: string; pairs: string } {
  return { rosters: JSON.stringify(g.rosters), verbund: JSON.stringify(g.verbund), pairs: JSON.stringify(g.pairs) };
}

/** What the core's fold answers: the persons with their members, the main devices — or the keys it needs. */
type FoldAnswer = { persons: [string, string[]][]; main: string[] } | { need: { heads: string[] } };

/*
 * KEINE argumentlosen Einzelabfragen mehr (1561). Bis dahin standen hier
 * `resolvePersonId(id)` und `getPersonDevices(id)` — zwei Türen zum vollen
 * Index, die ihre Fassung nicht nannten. `getPersonDevices` war genau die
 * Zeile, über die der 1:1-Anruf-Fan-out seine Ziele zog (`call-targets.ts`),
 * und sie sah an der Aufrufstelle aus wie eine harmlose Nachschlage-Frage.
 *
 * Wer eine Personen-ID oder die Geräte einer Person braucht, baut den Index
 * ausdrücklich: `buildPersonIndex({ provenOnly: false, claimsOk: "…" })` für
 * Anzeige und Zuordnung, `{ provenOnly: true }` für eine Berechtigung. Wer
 * SENDEN will, nimmt {@link delivery-targets} — die Tür kennt den vollen Index
 * gar nicht.
 */

/**
 * 2950f: How many PEOPLE a list of member devices is — the one count the group
 * profile and the circle's manage sheet show. All of `own` (my account's
 * devices) is one person, me; everyone else folds over `index`. Before, both
 * places counted device rows, and a member with two devices was two.
 */
export function countPersons(deviceIds: readonly string[], own: ReadonlySet<string>, index: PersonIndex): number {
  // 4458ae: the count is the core's (`fold`, `count`); the person of each device is the index's answer.
  return peopleAsk<number>("fold", {
    q: "count", own: deviceIds.map((id) => own.has(id)), persons: deviceIds.map((id) => (own.has(id) ? id : index.personIdOf(id))),
  });
}
