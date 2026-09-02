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
 * ({@link readContactAccountKeys}).
 *
 * DASS ER DAMIT WIEDER IN DEN BEWEIS-MODUS DÜRFTE, IST HIER NICHT ENTSCHIEDEN.
 * 1559 hat die Wurzel geschlossen, nicht die Schranke verschoben; wer sie
 * verschiebt, öffnet Berechtigungen und braucht dafür seine eigene Messung
 * (**A9**). Bis dahin bleibt der Hebel im vollen Index — siehe
 * {@link PersonIndexOptions}.
 *
 * Familien-Verbund-Anker (726): Für die berechtigte, server-autoritative
 * Kind↔Verwalter-Beziehung (Kinderschutz-Ausnahme, wie 635 Schicht 1) liefert der
 * Server Gruppen „diese Geräte-IDs sind EINE Person" (auth_ok `family_verbuende`
 * bzw. die Anruf-Ziel-Auflösung /call/guardian-targets). Ohne diesen Anker blieb
 * ein Verwalter mit zwei nur server-seitig (EUDI-Anker) verbundenen Geräten beim
 * Kind DOPPELT sichtbar: die Verwalter-Kontakte aus dem Familien-Sync tragen keinen
 * Konto-Schlüssel, und ohne Client-Kopplung teilen die Geräte keine gemeinsame
 * Roster-Liste. Die Gruppen werden wie der Konto-Schlüssel-Hebel direkt vereinigt
 * (ohne Hebel-2-Veto) und bleiben FLÜCHTIG (nur Laufzeit, kein localStorage) —
 * dieselbe bewusste Entscheidung wie bei der Anruf-Ziel-Auflösung: abgeleitetes
 * Beziehungs-Wissen, kein persistiertes Verzeichnis.
 *
 * Kanonische Personen-ID: stabiler Vertreter der Gruppe — das als Hauptgerät
 * markierte Gerät, sonst die lexikografisch kleinste Geräte-ID. Rein aus lokalen
 * Daten abgeleitet, keine Migration, kein Server (EISERNE REGEL: die Geräte-Listen
 * stammen P2P vom Kontakt, nichts davon liegt auf dem Server).
 */

import { getAllContactRosters } from "@/app/lib/contact-device-rosters";

/**
 * Kontakt-Store-Schlüssel (Spiegel von `CONTACTS_KEY` in {@link contacts}). Direkt
 * gelesen — so bleibt der Personen-Index ein reiner localStorage-Ableiter ohne den
 * schweren device-sync-Abhängigkeitsbaum von `contacts.ts` (leichtgewichtig testbar).
 */
const CONTACTS_STORE_KEY = "aregoland_contacts";

/**
 * Kanonischer Vergleichs-String eines öffentlichen Konto-Schlüssels (nur die
 * fachlichen ECDSA-P-256-Felder, feste Reihenfolge) — spiegelt `canonicalPublicJwk`
 * in {@link account-key} (dieselbe TOFU-Bindungs-Form). Leer, wenn kein Schlüssel.
 */
function accountKeyGroupKey(jwk: unknown): string {
  const k = jwk as { kty?: string; crv?: string; x?: string; y?: string } | null;
  if (!k || !k.x || !k.y) return "";
  return JSON.stringify({ kty: k.kty, crv: k.crv, x: k.x, y: k.y });
}

/**
 * Kontakte mit BEWIESEN gebundenem Konto-Schlüssel aus dem localStorage lesen
 * (deviceId + Anker).
 *
 * 1559 — DIE TRAGENDE BEDINGUNG IST `accountKeyCert`. Ein Anker ohne seinen
 * Beleg wird hier nicht gelesen, und damit vereinigt er nichts. Bis 1559 zählte
 * jeder gebundene Anker, und gebunden wurde beim Erst-Koppeln ungeprüft aus dem
 * Share-Payload — ein Feld, das die Gegenseite frei setzt (**S17**): wer einen
 * fremden Konto-Schlüssel in seinen eigenen QR/Kurzcode/Link schrieb, wurde
 * unten mit dessen Eigentümerin zu EINER Person vereinigt (gemessen 1500o).
 *
 * Warum die reine ANWESENHEIT des Belegs genügt und nicht nachgerechnet wird:
 * Der Index ist synchron und läuft auf Heiß-Pfaden (Menschen-Liste); Krypto
 * kann er nicht. Er muss auch nicht — der Beleg kommt nur zusammen mit seiner
 * bestandenen Prüfung in den Speicher (`provenAccountAnchor` beim Koppeln,
 * `learnAccountKeyFromRoster` beim Geräte-Listen-Empfang), und
 * `withProvenAnchor` in {@link contacts} räumt jedes Paar ohne Beleg beim Lesen
 * wie beim Schreiben weg. Hier steht dieselbe Bedingung ein zweites Mal, weil
 * dieses Modul den Rohspeicher bewusst DIREKT liest und darum nicht darauf baut,
 * dass dort schon jemand aufgeräumt hat.
 *
 * **S15**: Bestandskontakte von vor 1559 tragen keinen Beleg — ihr Anker zählt
 * ab jetzt nicht mehr. Verloren ist damit nur, was 693 an ANZEIGE beitrug (eine
 * Person kurz doppelt); der nächste beglaubigte Geräte-Listen-Empfang bzw. ein
 * neues Koppeln bindet ihn belegt nach.
 */
function readContactAccountKeys(): Array<{ deviceId: string; accountKeyJwk: unknown }> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CONTACTS_STORE_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((c): c is { deviceId: string; accountKeyJwk: unknown; accountKeyCert: string } =>
        !!c && typeof c.deviceId === "string" && !!c.accountKeyJwk
        && typeof c.accountKeyCert === "string" && c.accountKeyCert.length > 0)
      .map((c) => ({ deviceId: c.deviceId, accountKeyJwk: c.accountKeyJwk }));
  } catch {
    return [];
  }
}

/**
 * Familien-Verbund-Gruppen (726): kanonischer Gruppen-Schlüssel → Geräte-IDs.
 * Flüchtig (nur Laufzeit), gefüllt aus auth_ok `family_verbuende` und der
 * Anruf-Ziel-Auflösung ({@link signal/guardian-targets}).
 */
const familyVerbuende = new Map<string, string[]>();

/**
 * Server-autoritative Familien-Verbund-Gruppen registrieren („diese Geräte-IDs
 * sind EINE Person"). Nur Gruppen mit mindestens zwei IDs tragen etwas bei.
 * Liefert true, wenn mindestens eine NEUE Gruppe dazukam — dann sollten
 * Personen-Listen neu gebaut werden (Event `aregoland-contacts-changed`).
 */
export function registerFamilyVerbund(groups: ReadonlyArray<ReadonlyArray<string>>): boolean {
  let changed = false;
  if (!Array.isArray(groups)) return false;
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    const ids = [...new Set(group.filter((id): id is string => typeof id === "string" && id.length > 0))];
    if (ids.length < 2) continue;
    const key = [...ids].sort().join("\n");
    if (familyVerbuende.has(key)) continue;
    familyVerbuende.set(key, ids);
    changed = true;
  }
  return changed;
}

/** Familien-Verbund-Gruppen vergessen (vollständiger Account-Reset / Abmelden). */
export function clearFamilyVerbuende(): void {
  familyVerbuende.clear();
}

/**
 * Belegte Konto-Zugehörigkeit (1477): Paar-Schlüssel „a|b" (sortiert) der
 * Geräte, die ein GEPRÜFTER Beleg als dasselbe Konto ausgewiesen hat.
 *
 * Warum es diese vierte Quelle braucht: Die drei darüber lehnen alle auf
 * Kontakt-Wissen (geteilte Geräte-Listen, gebundener Konto-Schlüssel eines
 * Kontakts) oder auf dem Familien-Verbund. Wer eine Person NUR aus einer Gruppe
 * kennt, hat nichts davon — und bekommt es auch nie, denn geteilt werden die
 * Listen ausschließlich zwischen 1:1-Kontakten (`isRosterPeer`). Gefüllt wird
 * hier darum aus dem Beleg, den das handelnde Gerät seinem Gruppen-Paket selbst
 * beilegt (`group-actor-proof.ts`).
 *
 * FLÜCHTIG (nur Laufzeit, kein localStorage) — dieselbe bewusste Entscheidung
 * wie beim Familien-Verbund, und hier ohne jede Lücke: gebraucht wird die
 * Zugehörigkeit genau dann, wenn ein Gruppen-Paket beurteilt wird, und der Beleg
 * hängt an eben diesem Paket. Nach einem Neustart steht er also wieder da, sobald
 * er gebraucht wird.
 *
 * Ohne Hebel-2-Veto vereinigt, wie der Konto-Schlüssel-Hebel (693): eine geprüfte
 * Unterschrift ist der stärkere Beweis, sie braucht die Bestätigung einer
 * Roster-Behauptung nicht.
 */
const provenKinship = new Set<string>();

/** Deckel der belegten Zugehörigkeiten — großzügig über jedem echten Bestand. */
const PROVEN_KINSHIP_MAX = 2000;

function kinshipKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/**
 * Eine belegte Zugehörigkeit eintragen. NUR nach bestandener Prüfung aufrufen —
 * diese Funktion glaubt, was ihr gesagt wird; geprüft wird in
 * {@link group-actor-proof}, wo der Beleg und die Leitung beide vorliegen.
 */
export function registerProvenKinship(a: string, b: string): void {
  if (!a || !b || a === b) return;
  // Deckel gegen Flutung: eine Gegenseite kann sich beliebig viele eigene Konten
  // bauen und für jedes einen gültigen Beleg schicken. Bei Überlauf wird
  // komplett geleert statt einzeln verdrängt — billig, selten, und wie beim
  // Ergebnis-Merker des Haus-Beweises (`space-member-devices.ts`). Verdrängen
  // hieße, dass ein Fluter die Tabelle dauerhaft besetzt und ehrliche
  // Zugehörigkeiten gar nicht mehr hineinkommen; Leeren heilt sich selbst, weil
  // jeder Beleg an dem Paket hängt, für das er gebraucht wird.
  if (provenKinship.size >= PROVEN_KINSHIP_MAX) provenKinship.clear();
  provenKinship.add(kinshipKey(a, b));
}

/** Ist dieses Paar schon belegt? Spart dem Empfangs-Weg die Wiederholungs-Krypto. */
export function isProvenKinship(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return provenKinship.has(kinshipKey(a, b));
}

/** Belegte Zugehörigkeiten vergessen (vollständiger Account-Reset / Tests). */
export function clearProvenKinship(): void {
  provenKinship.clear();
}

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
   *  - **726** kommt ausschließlich vom eigenen Server, nicht aus P2P-Verkehr.
   *  - **1477** ist eine geprüfte Unterschrift des Konto-Schlüssels, gebildet mit
   *    der an die LEITUNG gebundenen Absender-Kennung.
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
  const provenOnly = opts.provenOnly === true;
  const parent = new Map<string, string>();
  const mainIds = new Set<string>();

  const ensure = (x: string): void => {
    if (parent.get(x) === undefined) parent.set(x, x);
  };
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    // Pfad-Verkürzung für spätere Abfragen.
    let cur = x;
    while (parent.get(cur) !== undefined && parent.get(cur) !== cur) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string): void => {
    ensure(a); ensure(b);
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    // Kleinere ID als Wurzel → deterministischer, stabiler Vertreter.
    if (ra < rb) parent.set(rb, ra); else parent.set(ra, rb);
  };

  // Die geteilten Kontakt-Geräte-Listen. Im Beweis-Modus bleibt von jeder Liste
  // NUR ihr beglaubigter Teil übrig (1500): die Geräte, für die
  // `verifyRosterAttestation` die vier Glieder durchgerechnet hat — die
  // Kanal-Kennung steht selbst beglaubigt in der Liste, der Konto-Schlüssel
  // unterschreibt eine kanonische Form, in der die Kanal-Kennung DRIN steht, und
  // jedes aufgeführte Gerät hat denselben Konto-Schlüssel selbst beglaubigt.
  //
  // Bis 1500 blieb hier ALLES draußen (`provenOnly ? []`), weil eine Liste
  // nichts belegen konnte. Das schnitt mit der Behauptung auch den ehrlichen
  // Weg des Zweitgeräts ab — und der hing an nichts anderem: ein Zweitgerät,
  // das nicht selbst Kontakt ist, kann seine eigene Liste beim Empfänger gar
  // nicht zustellen (`isRosterPeer`, gemessen 1501d). Jetzt kommt es über den
  // Beweis der Erstgeräte-Liste zurück, ohne dass irgendetwas Behauptetes
  // mitkommt.
  const stored = getAllContactRosters();
  const rosters = provenOnly
    ? stored
        .filter((r) => r.attestedIds.length > 0)
        .map((r) => ({ ...r, devices: r.devices.filter((d) => r.attestedIds.includes(d.deviceId)) }))
    : stored;

  // 691 (Hebel 2): Ein Gerät, das SELBST schon eine Liste über seinen eigenen
  // authentifizierten Kanal geteilt hat ("attested" — es steht als knownDeviceId im
  // Store), ist die maßgebliche Quelle dafür, welche Geschwister-Geräte zu ihm
  // gehören. Eine FREMDE Liste darf ein solches Gerät nur dann mit sich
  // zusammenführen, wenn dessen EIGENE Liste die Verbindung bestätigt. So kann ein
  // Kontakt nicht das (echte, selbst-zertifizierte) Gerät einer fremden Person in
  // seine Liste kopieren und sich damit app-weit mit ihr zusammenführen — dessen
  // eigene Liste listet den Kontakt nicht, also greift das Veto. Geräte, die selbst
  // noch NIE eine Liste geteilt haben (Zweitgeräte, die ich nicht direkt kenne),
  // werden weiterhin über die einzelne Behauptung des einen Kontakts zusammengeführt
  // (538o: "sobald nur EINES seine Liste geteilt hat").
  //
  // 1500: Im Beweis-Modus greift das Veto NICHT — dieselbe Begründung wie beim
  // Konto-Schlüssel-Hebel und beim Gruppen-Beleg: eine geprüfte Unterschrift ist
  // der stärkere Beweis, sie braucht die Bestätigung einer Behauptung nicht.
  // Und sie braucht sie nicht nur nicht, das Veto SCHADETE dort: es verlangt
  // `listedBy`, und ein Gerät, dessen eigene Liste gerade veraltet ist oder den
  // Empfänger nie erreicht, fiele durch — also genau der ehrliche Zweitgerät-
  // Fall, für den dieser Modus jetzt offen ist. Der Angriff, gegen den das Veto
  // steht (ein fremdes Gerät in die eigene Liste kopieren), scheitert hier
  // schon an Glied 4 der Beglaubigung.
  const listedBy = new Map<string, Set<string>>(); // knownDeviceId → gelistete Geräte-IDs
  if (!provenOnly) {
    for (const r of rosters) {
      if (!r.knownDeviceId) continue;
      const ids = new Set<string>();
      for (const d of r.devices) if (d?.deviceId) ids.add(d.deviceId);
      listedBy.set(r.knownDeviceId, ids);
    }
  }
  const confirms = (device: string, sibling: string): boolean =>
    listedBy.get(device)?.has(sibling) === true;

  for (const roster of rosters) {
    const known = roster.knownDeviceId;
    if (!known) continue;
    ensure(known);
    for (const d of roster.devices) {
      const dev = d?.deviceId;
      if (!dev) continue;
      if (dev === known) { if (d.isMain === true) mainIds.add(dev); continue; }
      // Fremde Behauptung über ein bereits selbst-sprechendes Gerät nur mit dessen
      // eigener Bestätigung; sonst (Gerät hat nie gesprochen) einzeln vertrauen.
      if (listedBy.has(dev) && !confirms(dev, known)) continue;
      if (d.isMain === true) mainIds.add(dev);
      union(known, dev);
    }
  }

  // 693 (Konto-Schlüssel-Hebel, aus 691c): Kontakte, die an denselben gebundenen
  // öffentlichen Konto-Schlüssel (635-TOFU) gebunden sind, zusammenführen —
  // unabhängig vom Geräte-Listen-Abgleich und ohne das Hebel-2-Veto. Schließt die
  // selbst-heilende Rest-Kante aus 691 sofort (Geräte kurz doppelt, bis der
  // Roster-Abgleich nachzieht).
  //
  // ⚠️ BEHAUPTBAR — darum ab 1500 NUR noch im vollen Index, nicht mehr im
  // Beweis-Modus. „Gleicher Anker ⇒ selbe Person" gilt nur, wenn der Anker bei
  // beiden aus ihrem EIGENEN Munde kam, und der Anker wird an ZWEI Stellen
  // gebunden:
  //  - aus einer geteilten Geräte-Liste (`learnAccountKeyFromRoster`). Dieser
  //    Weg ist seit 1500 an die Leitung gebunden — eine weitergereichte Liste
  //    bindet nichts mehr (Hälfte β aus 1501d).
  //  - beim ERST-KOPPELN, aus dem Share-Payload (QR, Kurzcode, Link,
  //    Kontakt-Anfrage, Sym-Pairing, contact_reverse). Bis 1559 wurde dort der
  //    GERÄTE-Schlüssel gegen die Kennung geprüft (`isKeySelfCertifying`), der
  //    KONTO-Schlüssel dagegen ungeprüft übernommen — ein Feld, das der
  //    Gegenüber frei setzt. Wer einen fremden Konto-Schlüssel in seinen eigenen
  //    Code schrieb, wurde hier mit dessen Eigentümerin vereinigt (1500o).
  //    Seit 1559 muss der Anker seine Beglaubigung mitbringen
  //    (`provenAccountAnchor`), und `readContactAccountKeys` liest nur, was sie
  //    trägt.
  //
  // WARUM DER HEBEL TROTZDEM HIER UNTEN STEHT UND NICHT IM BEWEIS-MODUS: Die
  // Wurzel ist zu, die Schranke ist damit nicht verschoben. Sie zu verschieben
  // öffnet Berechtigungen quer durch Aufgaben, Familie, Anrufe und Freigaben —
  // das ist eine eigene Entscheidung mit eigener Messung (**A9**), keine
  // Nebenwirkung. Für Anzeige und Zuordnung greift der Hebel unverändert.
  if (!provenOnly) {
    const byAccountKey = new Map<string, string[]>();
    for (const c of readContactAccountKeys()) {
      const key = accountKeyGroupKey(c.accountKeyJwk);
      if (!key) continue;
      const arr = byAccountKey.get(key);
      if (arr) arr.push(c.deviceId); else byAccountKey.set(key, [c.deviceId]);
    }
    for (const ids of byAccountKey.values()) {
      for (let i = 1; i < ids.length; i++) union(ids[0], ids[i]);
    }
  }

  // 726 (Familien-Verbund-Anker): server-autoritative Gruppen der Kind↔Verwalter-
  // Beziehung direkt vereinigen — wie der Konto-Schlüssel-Hebel ohne Hebel-2-Veto.
  // Die Gruppen stammen ausschließlich vom eigenen Server (auth_ok nur an den
  // nachgewiesenen Eigentümer, /call/guardian-targets nur für die berechtigte
  // Beziehung), nicht aus fremdem P2P-Verkehr.
  for (const ids of familyVerbuende.values()) {
    for (let i = 1; i < ids.length; i++) union(ids[0], ids[i]);
  }

  // 1477 (belegte Zugehörigkeit): Paare, die ein GEPRÜFTER Konto-Beleg als
  // dasselbe Konto ausgewiesen hat — der Weg für Menschen, die man nur aus einer
  // Gruppe kennt und deren Geräte-Liste einen darum nie erreicht. Wie der
  // Konto-Schlüssel-Hebel ohne Hebel-2-Veto: die Unterschrift ist der stärkere
  // Beweis. Was hier eingetragen ist, hat die dreigliedrige Kette bestanden.
  for (const key of provenKinship) {
    const [a, b] = key.split("\u0000");
    if (a && b) union(a, b);
  }

  // Gruppen materialisieren: Wurzel → alle Mitglieder.
  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const root = find(id);
    const arr = groups.get(root);
    if (arr) arr.push(id); else groups.set(root, [id]);
  }

  // Kanonische Personen-ID je Gruppe: Hauptgerät zuerst, sonst kleinste ID.
  const canonical = new Map<string, string>();      // Mitglied-ID → Personen-ID
  const membersByPerson = new Map<string, string[]>();
  for (const members of groups.values()) {
    const sorted = [...members].sort();
    const personId = sorted.find((m) => mainIds.has(m)) ?? sorted[0];
    membersByPerson.set(personId, sorted);
    for (const m of members) canonical.set(m, personId);
  }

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
