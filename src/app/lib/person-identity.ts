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
 * ⚠️ ER IST BEHAUPTBAR — anders, als hier bis 1477z stand („BEWEISBAR dieselbe
 * Person"). Der Besitz-Nachweis ist eine Unterschrift über `canonicalRoster`, und die
 * deckt Geräte + Zeitstempel, nicht den ABSENDER der Nachricht. Wer eine ECHTE,
 * unveränderte Geräte-Liste über die EIGENE Leitung weiterreicht, bekommt darum den
 * Konto-Schlüssel ihrer Eigentümerin an sich gebunden (`learnAccountKeyFromRoster`,
 * TOFU — greift, solange für ihn noch nichts gebunden ist) und wird hier mit ihr
 * zusammengeführt. Gemessen in 1477x; die Wurzel (Geräte-Liste ohne Beglaubigung JE
 * GERÄT) liegt bei 1500. Für Anzeige und Zuordnung ist das tragbar, für eine
 * BERECHTIGUNG nicht — siehe {@link PersonIndexOptions}.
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

/** Kontakte mit gebundenem Konto-Schlüssel aus dem localStorage lesen (deviceId + Anker). */
function readContactAccountKeys(): Array<{ deviceId: string; accountKeyJwk: unknown }> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CONTACTS_STORE_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((c): c is { deviceId: string; accountKeyJwk: unknown } =>
        !!c && typeof c.deviceId === "string" && !!c.accountKeyJwk)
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

export interface PersonIndexOptions {
  /**
   * Nur BEWIESENE Zugehörigkeit vereinigen (1477e) — die Kontakt-Geräte-Listen
   * bleiben draußen.
   *
   * Draußen bleibt die Quelle, die am billigsten zu behaupten ist: wer ein Gerät
   * auflistet, das mir gegenüber noch nie selbst gesprochen hat, wird geglaubt —
   * das Hebel-2-Veto verlangt `listedBy`, und eine Liste, die mich nie erreicht,
   * kann nicht widersprechen. Gemessen (1414bn): Ben trägt ANNAS Gerät in seine
   * eigene Liste, unterschreibt sie ECHT mit seinem Schlüssel, und ist danach
   * bei Caro konto-gebunden zu Anna.
   *
   * ENGER JA — „BEWEIS" NEIN. Der Name des Schalters verspricht mehr, als er
   * hält: von den vier Quellen unten sind gemessen ZWEI behauptbar, nicht eine.
   *  - die **Kontakt-Liste** — die hier herausfällt.
   *  - **693** bindet an einen Konto-Schlüssel, der nur nach Besitz-Nachweis
   *    gebunden wird. Der Nachweis deckt aber nur den INHALT der Liste
   *    (`canonicalRoster`: Geräte + Zeitstempel), nicht ihren ABSENDER. Eine
   *    echte, unveränderte Liste, über eine FREMDE Leitung weitergereicht, bindet
   *    darum den Konto-Schlüssel ihrer Eigentümerin an die Weiterreichende
   *    (`learnAccountKeyFromRoster`, TOFU) — und 693 führt beide danach zusammen.
   *    Gemessen in 1477x. Die Wurzel (eine Geräte-Liste ohne Beglaubigung JE
   *    GERÄT) liegt bei 1500; hier wird sie nicht repariert.
   *
   * Die anderen zwei kann eine Gegenseite nicht behaupten:
   *  - **726** kommt ausschließlich vom eigenen Server, nicht aus P2P-Verkehr.
   *  - **1477** ist eine geprüfte Unterschrift des Konto-Schlüssels, gebildet mit
   *    der an die LEITUNG gebundenen Absender-Kennung.
   *
   * WAS DAS FÜR AUFRUFER HEISST. Eine Prüfstelle, die vorher den vollen Index
   * fragte, gewinnt hier — sie war über beide Wege offen. Eine Zeile, die heute
   * GERÄTE-EXAKT ist, darf dieser Modus NICHT lockern: dort öffnet er. Dafür gibt
   * es `isSenderProvenByActorProof` (task-invitations), das ganz ohne Index
   * auskommt — siehe die Warnung an `senderIsOwner` in `use-p2p-handlers.ts`.
   *
   * Für Anzeige und Zuordnung bleibt der volle Index richtig: dass Ben Annas
   * Gerät neben seine stellt, macht die Liste falsch, aber nicht gefährlich.
   * Gefährlich wird sie erst, wenn eine BERECHTIGUNG daran hängt — und genau
   * dort steht diese Schranke ({@link isSenderAccountProven}).
   */
  provenOnly?: boolean;
}

/**
 * Baut den Personen-Index EINMAL aus allen geteilten Geräte-Listen. Für Heiß-Pfade
 * (Menschen-Liste) einmal bauen und mehrfach abfragen, statt pro Eintrag neu.
 *
 * Mit `provenOnly` antwortet er ausschließlich aus beweisbaren Quellen — siehe
 * {@link PersonIndexOptions}.
 */
export function buildPersonIndex(opts?: PersonIndexOptions): PersonIndex {
  const provenOnly = opts?.provenOnly === true;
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

  // Die EINE behauptbare Quelle — im Beweis-Modus bleibt sie ganz draußen.
  // Damit fällt zugleich `mainIds` weg (es wird nur hier gefüllt): die
  // kanonische Kennung einer Person ist dann die kleinste ihrer Geräte-Kennungen
  // statt ihres Hauptgeräts. Für die einzige Frage, die dieser Modus beantwortet
  // — stehen zwei Kennungen für dasselbe Konto? — ist das gleichwertig; sie
  // vergleicht Wurzeln, sie zeigt keine an.
  const rosters = provenOnly ? [] : getAllContactRosters();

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
  const listedBy = new Map<string, Set<string>>(); // knownDeviceId → gelistete Geräte-IDs
  for (const r of rosters) {
    if (!r.knownDeviceId) continue;
    const ids = new Set<string>();
    for (const d of r.devices) if (d?.deviceId) ids.add(d.deviceId);
    listedBy.set(r.knownDeviceId, ids);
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
  // ⚠️ NICHT unbehauptbar: „gleicher Schlüssel ⇒ selbe Person" gilt nur, wenn der
  // Schlüssel bei beiden aus ihrem EIGENEN Munde kam. Die Unterschrift deckt aber
  // nur den Listen-Inhalt, nicht den Absender — eine weitergereichte echte Liste
  // bindet den fremden Schlüssel an die Weiterreichende (1477x, Wurzel bei 1500).
  // Darum bleibt dieser Hebel auch im `provenOnly`-Modus drin und darf dort keine
  // geräte-exakte Zeile lockern.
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

/** Einzelabfrage: kanonische Personen-ID zu einer Geräte-ID. */
export function resolvePersonId(deviceId: string): string {
  if (!deviceId) return deviceId;
  return buildPersonIndex().personIdOf(deviceId);
}

/** Einzelabfrage: alle Geräte der Person zu einer Geräte-ID (inkl. ihr selbst). */
export function getPersonDevices(deviceId: string): PersonDevice[] {
  if (!deviceId) return [];
  return buildPersonIndex().devicesOf(deviceId);
}
