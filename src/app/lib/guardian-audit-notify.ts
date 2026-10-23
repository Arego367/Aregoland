/**
 * DIE eine Stelle, an der eine Verwalter-Handlung im Verlauf landet (1375h/i).
 *
 * Sie tut beides in einem Zug:
 *  1. **Eigener Verlauf** — Art, Kategorie, Zeit, Kind und (wo es einen gibt)
 *     der Klartext-Name in `guardian-audit-local.ts`.
 *  2. **Verlauf des Kindes** — für die drei Handlungen, die bis 1375h gar kein
 *     Paket ans Kind schickten, eine Notiz über die Hold-und-Pull-Outbox
 *     (`guardian-delivery-outbox.ts`).
 *
 * WARUM EINE STELLE UND NICHT ZWEI AUFRUFE JE HANDLUNG: Zwei Verläufe, die von
 * zwei Aufrufen leben, laufen auseinander, sobald jemand einen davon vergisst —
 * und das fiele niemandem auf, weil beide für sich plausibel aussehen. Wer eine
 * neue Verwalter-Handlung baut, ruft hier einmal auf und ist fertig
 * (**S12**: unmöglich machen statt verlangen).
 *
 * ── Hier wird NICHT unterschrieben ──────────────────────────────────────────
 *
 * Die Notiz reist mit der Unterschrift, die die HANDLUNG ohnehin trägt — der
 * Aufrufer reicht sie herein (`signature` + `timestamp`, genau die Werte, die er
 * an den Server geschickt hat). Zwei Gründe:
 *
 *  - Bei einem schlüssel-gebundenen Konto (Passkey / Android-Keystore) ist jedes
 *    `signData` ein Fingerabdruck-Dialog. Eine eigene Notiz-Unterschrift hieße
 *    ein zweiter Dialog je Verwalter-Handlung.
 *  - Sie wäre schwächer. Eine Notiz-Unterschrift belegte nur, dass jemand eine
 *    Notiz geschrieben hat; die Handlungs-Unterschrift belegt, dass er die
 *    Handlung autorisiert hat — dieselbe, die der Server annehmen musste.
 *
 * Deshalb steht der `timestamp` NICHT frei: Er muss der sein, über den
 * unterschrieben wurde, sonst prüft die Notiz beim Kind nicht. Wer hier einen
 * frischen Zeitpunkt einsetzt, baut eine Notiz, die immer verworfen wird.
 *
 * ── Wo KEINE Notiz nötig ist ────────────────────────────────────────────────
 *
 * Die drei Freigaben (Kontakt, Kalender-Abo, Haus-Beitritt) und die
 * Einstellungen haben längst ein eigenes, unterschriebenes Paket ans Kind. Dort
 * schreibt die EMPFANGSSEITE ihren Verlaufs-Eintrag, direkt nach der
 * bestandenen Prüfung (`recordVerifiedGuardianAction`) — ein zweites Paket
 * daneben wäre doppelte Zustellung für dieselbe Sache. Diese Aufrufe lassen
 * `signature` weg und schreiben nur den eigenen Verlauf.
 *
 * ── Fehler werden nicht verschluckt, aber sie halten nichts auf ─────────────
 *
 * Die Handlung selbst ist schon geschehen, wenn hier aufgerufen wird. Ein
 * misslungener Verlaufs-Eintrag darf sie nicht nachträglich scheitern lassen —
 * gemeldet wird er trotzdem, still Verlorenes ist das Gegenteil eines Verlaufs.
 */

import { signData, type SigningKey } from "@/app/auth/crypto";
import { requiresTouchToSign } from "@/app/auth/identity";
import { isDeviceLockedSignError, retryAfterUnlock } from "@/app/auth/sign-unlock";
import { recordGuardianAudit } from "@/app/lib/guardian-audit-local";
import {
  sendGuardianDelivery,
  loadGuardianDeliveries,
  clearGuardianDeliveriesForChild,
  removeGuardianDelivery,
} from "@/app/lib/guardian-delivery-outbox";
import { loadLinkedChildPersons } from "@/app/lib/guardian-children";
import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import {
  guardianAuditRebindSignedData,
  guardianAuditRebindListe,
} from "@/app/lib/guardian-grant-signing";

/**
 * Dedupe-Schlüssel der Zustellung in der Outbox.
 *
 * Anders als bei Einstellungen (`setting:<kategorie>`, wo ein neuer Stand den
 * alten ERSETZT) trägt er Art und Zeitpunkt: Jede Verwalter-Handlung ist ein
 * eigenes Ereignis, keine neue Fassung des vorigen. Zwei Anker-Abrufe
 * hintereinander dürfen sich nicht gegenseitig aus der Outbox werfen. Es ist
 * derselbe Schlüssel, den das Kind für seinen Verlaufs-Eintrag rechnet — eine
 * Wiederholung derselben Handlung bleibt damit auf beiden Seiten EIN Vorgang.
 */
export function auditNoteDeliveryKey(aktion: string, timestamp: string): string {
  return `audit:${aktion}:${timestamp}`;
}

/**
 * Wer gehandelt hat. Absichtlich nur die zwei Felder, die hier gebraucht werden,
 * statt der ganzen `UserIdentity`: Nicht jeder Aufrufer hat sie zur Hand (die
 * Freigabe-Pfade arbeiten mit `signingKey` + `guardianId`), und der eigene
 * Verlaufs-Eintrag braucht ohnehin nur die Kennung. Der Schlüssel reist nur bei
 * den Arten mit eigener Notiz mit.
 */
export interface GuardianActor {
  deviceId: string;
  publicKeyJwk?: JsonWebKey;
}

export interface GuardianActionNoteOptions {
  /** Klartext-Name zur Handlung („Lena", „Fußball-AG"). Bleibt beim Verwalter. */
  detail?: string;
  /**
   * Die Unterschrift der Handlung und der Zeitpunkt, über den sie geht — genau
   * die Werte aus dem Server-Aufruf. Fehlen sie, wird nur der eigene Verlauf
   * geschrieben und nichts zugestellt (die Wege mit eigenem Paket).
   */
  signature?: string;
  signedTimestamp?: string;
  /**
   * Geräte des Kindes, die die Notiz bekommen sollen. **Ohne Angabe werden sie
   * aufgelöst** — alle Geräte desselben Kind-Menschen. Angeben muss man sie nur,
   * wenn es aus gutem Grund WENIGER sein sollen.
   */
  childDeviceIds?: string[];
}

/**
 * Alle Geräte des Kind-MENSCHEN, zu dem `childAccountId` gehört — dieselbe
 * Auflösung, die auch eine Einstellung nimmt (`loadLinkedChildPersons`, ein
 * Eintrag je Kind statt je Gerät).
 *
 * WARUM DAS HIER PASSIERT UND NICHT AN JEDER AUFRUF-STELLE (1375o): Bis dahin
 * ging die Notiz an genau EINE Kennung — die, mit der die Handlung aufgerufen
 * wurde. Meistens fiel das nicht auf, weil das angesprochene Gerät den Eintrag
 * schreibt und der Topf-Abgleich ihn zu den Geschwistern trägt. Einmal fällt es
 * sehr wohl auf, und ausgerechnet beim wichtigsten Eintrag: Der Konto-Anker wird
 * über „Gerät meines Kindes ersetzen" mit der Kennung des VERLORENEN Handys
 * geholt (`ReplaceChildDeviceCard`). Die Notiz ging damit an ein Gerät, das nie
 * wieder online geht — und die Outbox filtert hart auf die Ziel-Kennung, ein
 * Ersatzgerät holt daraus nichts nach.
 *
 * Die Auflösung steht darum an der EINEN Stelle, durch die alles muss, statt als
 * Pflicht an jeder Aufruf-Stelle. Drei von drei Aufrufern hatten sie vergessen;
 * eine Regel, die dreimal von drei Malen gerissen wird, ist keine (**S12**).
 *
 * Findet sich das Kind nicht in der Liste (kein Verwalter-Gerät, frischer
 * Speicher), bleibt die übergebene Kennung — lieber ein Ziel als keines.
 */
function kindGeraete(childAccountId: string): string[] {
  try {
    const person = loadLinkedChildPersons().find((k) => k.deviceIds.includes(childAccountId));
    if (person?.deviceIds.length) return person.deviceIds;
  } catch {
    /* Speicher nicht lesbar — Rückfall unten */
  }
  return [childAccountId];
}

/**
 * Hält eine Verwalter-Handlung in beiden Verläufen fest.
 *
 * `childAccountId` ist das Kind, um das es geht (für den eigenen Verlauf);
 * `childDeviceIds` sind die Geräte, an die die Notiz geht.
 */
export function noteGuardianAction(
  identity: GuardianActor,
  childAccountId: string,
  kategorie: string,
  aktion: string,
  opts: GuardianActionNoteOptions = {},
): void {
  if (!identity || !childAccountId || !kategorie || !aktion) return;
  // Der Zeitpunkt der Handlung ist der, über den unterschrieben wurde — sonst
  // stünden im eigenen Verlauf und im Verlauf des Kindes zwei verschiedene
  // Uhrzeiten für denselben Vorgang.
  const zeitstempel = opts.signedTimestamp ?? new Date().toISOString();

  // 1. Eigener Verlauf — zuerst, weil er ohne Netz auskommt. Klappt die
  //    Zustellung nicht, steht wenigstens beim Verwalter, was er getan hat.
  try {
    recordGuardianAudit({
      id: `${identity.deviceId}|${childAccountId}|${kategorie}|${aktion}|${zeitstempel}`,
      childId: childAccountId,
      guardianId: identity.deviceId,
      kategorie,
      aktion,
      detail: opts.detail ?? "",
      zeitstempel,
    });
  } catch (err) {
    console.error("[1375i] Eigener Verlaufs-Eintrag fehlgeschlagen:", err);
  }

  // 2. Verlauf des Kindes — nur für die Arten ohne eigenes Paket.
  if (!opts.signature || !opts.signedTimestamp) return;
  const ziele = (opts.childDeviceIds ?? kindGeraete(childAccountId)).filter(Boolean);
  for (const childId of ziele) {
    try {
      sendGuardianDelivery(childId, auditNoteDeliveryKey(aktion, zeitstempel), {
        type: "guardian_audit_note",
        child_id: childId,
        guardian_id: identity.deviceId,
        kategorie,
        aktion,
        timestamp: zeitstempel,
        signature: opts.signature,
        // Damit ein Kind die Notiz auch dann prüfen kann, wenn der Verwalter bei
        // ihm kein Kontakt ist. Ungeprüft geglaubt wird der Schlüssel nie — die
        // Empfangsseite nimmt ihn nur, wenn er sich selbst zertifiziert.
        guardian_public_key_jwk: identity.publicKeyJwk,
      });
    } catch (err) {
      console.error("[1375h] Verlaufs-Notiz ans Kind fehlgeschlagen:", err);
    }
  }
}

// ── 1375r: Notizen an ein Ersatzgerät neu binden ─────────────────────────────
//
// Eine Notiz erreicht nur das Gerät, für das sie unterschrieben wurde. Hat ein
// Kind nur EIN Gerät und geht genau das verloren, käme sie nirgends an — und
// beim Konto-Anker ist das der Regelfall, weil „Gerät meines Kindes ersetzen"
// ihn mit der Kennung des verlorenen Handys holt (gemessen 1375o, entschieden
// 1375r).
//
// Der Auslöser ist das KOPPELN eines neuen Geräts, nicht die Ersatz-Karte. Sonst
// bekäme dieser Weg genau die Bauform, die 1375o gerade abgeräumt hat: eine
// Regel, die an einer Aufrufstelle klebt und beim nächsten neuen Weg wieder
// vergessen wird.

/** Vorgemerkte Umhäng-Aufträge: Kennung des neu gekoppelten Kind-Geräts. */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const REBIND_PENDING_KEY = localKey("aregoland_audit_rebind_pending", {
  stays: "transport",
  why: "Vorgemerkte Umhäng-Aufträge je neu gekoppeltem Kind-Gerät.",
});

/**
 * Geräte, für die das Umhängen erledigt ist.
 *
 * Ohne dieses Gedächtnis würde der Zustands-Abgleich unten bei JEDEM `auth_ok`
 * erneut vormerken: Die Notizen des toten Geräts bleiben ja liegen (sie werden
 * nie quittiert), die Bedingung wäre also für immer wahr — und bei einem
 * schlüssel-gebundenen Konto hieße das ein Fingerabdruck-Dialog nach jedem
 * Verbindungsaufbau.
 *
 * Einmal je Gerät genügt, weil der Rückstand endlich ist: Sobald das neue Gerät
 * in der Geräte-Liste des Kindes steht, bekommt es jede WEITERE Handlung von
 * `noteGuardianAction` ohnehin direkt (1375o). Umzuhängen ist nur, was vor
 * seinem Beitritt entstand.
 */
const REBIND_DONE_KEY = localKey("aregoland_audit_rebind_done", {
  stays: "transport",
  why: "Kind-Geräte, auf die offene Verlaufs-Notizen schon umgehängt wurden.",
});

/**
 * Verwaiste Verlaufs-Notizen eines ENTFERNTEN Kind-Geräts.
 *
 * **Warum es diesen Zwischenspeicher braucht** (1375aa): Die App rät dem
 * Verwalter selbst, nach dem Koppeln das alte Gerät zu entfernen
 * (`childDeviceReplaceOldHint`), und der Knopf liegt im selben Bild. Das
 * Entfernen räumt die gehaltene Outbox dieses Geräts
 * (`clearGuardianDeliveriesForChild`, 483h) — richtig für Einstellungen und
 * Freigaben, die auf eine Kennung zeigen, die zum Kind nicht mehr gehört. Für
 * eine Verlaufs-Notiz ist es falsch: die gehört dem **Kind**, nicht dem Gerät.
 *
 * ── Warum NICHT nach Gruppen-Kennung (der Fehler aus 1375aa) ─────────────────
 *
 * Der erste Anlauf legte die Waisen unter die `group_id` des entfernten Geräts.
 * Das trug nicht: **die `group_id` liegt nirgends**, der Server rechnet sie bei
 * jedem `auth_ok` neu als das ÄLTESTE noch vorhandene Gerät des Ankers
 * (`repByHash`). Beim Geräte-Ersatz ist das alte Gerät das ältere, also der
 * Repräsentant — nach dem Entfernen wandert die Gruppen-Kennung auf das
 * Ersatzgerät, und die Waisen lagen unter einer Kennung, die es nicht mehr gibt.
 * Gemessen (1375ad): liegt zwischen Entfernen und Umhängen ein `auth_ok`, kommt
 * nichts an.
 *
 * ── Was das Entfernen wirklich überlebt: die AL-ID ───────────────────────────
 *
 * Die AL-ID hängt am Konto-Anker, nicht am Gerät: `resolveAccountAlId(eudiHash)`
 * liest sie aus `al_id_account_anchor` (Schlüssel `eudi_hash`) und schreibt sie
 * dort fest. Alle Geräte eines Kind-Kontos lösen damit dieselbe AL-ID auf, und
 * ein Ersatzgerät bekommt genau sie (siehe 2.5.20). Sie ist also der Schlüssel,
 * der einen Geräte-Wechsel übersteht.
 *
 * Zwei Rückfälle stehen daneben, weil die AL-ID fehlen kann und weil der Cache
 * beim Entfernen oft noch nicht aufgeholt hat. Keiner kann ein FALSCHES Kind
 * treffen — Geräte-Kennungen sind eindeutig:
 *  - das Ziel stand beim Entfernen als Geschwister im Cache, oder
 *  - der Cache führt das entfernte Gerät noch in derselben Person (der Zustand
 *    vor dem nächsten `auth_ok`).
 *
 * Dass überhaupt ein Gerät übrig bleibt, sichert der Server: das **letzte**
 * weist er ab (`last_device`, 409).
 */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const REBIND_ORPHANS_KEY = localKey("aregoland_audit_rebind_orphans", {
  stays: "transport",
  why: "Zwischenlager nicht zugestellter Verlaufs-Notizen eines entfernten Kind-Geräts.",
});

type Notiz = { kategorie: string; aktion: string; timestamp: string };

/**
 * Ein Waisen-Satz: was beim Entfernen eines Geräts an Verlaufs-Notizen offen war,
 * plus alles, woran sich später erkennen lässt, zu welchem Kind es gehört.
 */
interface Waisen {
  /** Das entfernte Gerät. Es kommt NIE als Ziel in Frage (1375ad, Fall L4). */
  removed: string;
  /** Konto-stabile Kennung des Kindes; `null`, wenn keine bekannt war. */
  alId: string | null;
  /** Geschwister-Geräte, die beim Entfernen schon im Cache standen. */
  siblings: string[];
  entries: Notiz[];
}

function readOrphans(): Waisen[] {
  return readLocalList<Waisen>(REBIND_ORPHANS_KEY).filter(
    (w): w is Waisen =>
      !!w && typeof w.removed === "string" && Array.isArray(w.entries) && Array.isArray(w.siblings),
  );
}

/**
 * 1445: `false` = die geretteten Notizen liegen NICHT dauerhaft da. Sie bleiben
 * trotzdem in Reichweite (Nachhol-Brett in `local-store.ts`), also findet sie
 * der Umhäng-Lauf diese Sitzung über weiter — und `hasAuditRebindPending()`
 * meldet nicht fälschlich „nichts offen".
 */
function writeOrphans(list: Waisen[]): boolean {
  return writeLocalList(REBIND_ORPHANS_KEY, list);
}

/** Alle Kennungen, die als entfernt vermerkt sind — nie Ziel einer Umhängung. */
function entfernteGeraete(): Set<string> {
  return new Set(readOrphans().map((w) => w.removed));
}

/**
 * Gehört dieser Waisen-Satz zu dem Kind, zu dem `person` gehört? Drei
 * Erkennungswege, siehe Kopf von {@link REBIND_ORPHANS_KEY}.
 *
 * **Dieselbe Frage entscheidet Zustellen UND Wegwerfen** (1375ao). Das ist kein
 * Zufall, sondern der Grund, warum {@link dropUnreachableAuditOrphans} nichts
 * wegnehmen kann, was der Zustellweg noch gefunden hätte: Wo hier niemand mehr
 * passt, findet auch `offeneNotizenFuerGeschwister` kein Ziel. Wer einen vierten
 * Erkennungsweg ergänzt, macht damit automatisch beide Seiten großzügiger — nie
 * nur eine.
 */
function waisenPassenZu(w: Waisen, person: { alId?: string | null; deviceIds: string[] }): boolean {
  if (w.alId && person.alId && w.alId === person.alId) return true;
  if (person.deviceIds.some((id) => w.siblings.includes(id))) return true;
  if (person.deviceIds.includes(w.removed)) return true;
  return false;
}

/**
 * 1375ao — Waisen-Sätze wegwerfen, zu denen es kein verknüpftes Kind mehr gibt.
 *
 * **Der Fall.** Ein Waisen-Satz wurde bis hierher nur beim Abschied verworfen
 * (`farewellAuditAndClear`), und der hängt am `child_unlinked`-Push. Der ist
 * live-only und wird nicht gepuffert — geht er verloren, läuft der Abschied nie,
 * und der Satz bleibt bis zur Konto-Löschung des Verwalters liegen. Erreichbar
 * ist er dann nicht mehr: Jeder Weg, der Waisen anfasst, braucht eine Person aus
 * `loadLinkedChildPersons()`, und das Kind steht dort nicht mehr. Ein Rest ohne
 * Abholer — genau das, was **R6** nicht will und was der CEO in 1375al
 * ausgeschlossen hat („nicht in eine Ecke gelegt, in der ein späterer Prüfer sie
 * wiederfindet und für einen Fehler hält").
 *
 * **Dieselbe Kur wie 1375w**: nicht dem Ereignis nachlaufen, sondern den Zustand
 * lesen. Wer keinen Abholer mehr hat, hat auch keinen mehr, wenn niemand es
 * ausgesprochen hat.
 *
 * ── WANN DAS LAUFEN DARF, UND WARUM NUR DORT ────────────────────────────────
 *
 * **Nur unmittelbar nach `saveLinkedChildrenFromServer`** im `auth_ok`-Zweig.
 * Das ist die einzige Stelle, an der die Kinder-Liste gerade frisch und
 * server-autoritativ ist. Drei Riegel liegen davor, und alle drei sind nötig:
 *
 *  - **Fehlt das Feld `linked_children` ganz, läuft hier nichts.** Der Server
 *    liefert es NUR an den nachgewiesenen Eigentümer (`authOwner`, Aufgabe 287);
 *    ohne Nachweis fehlt es, und der Aufrufer lässt den ganzen Zweig aus. Eine
 *    unbewiesene Sitzung darf keine Waisen abräumen.
 *  - **Eine leere Liste ist eine Aussage, kein Fehlen.** Sie kommt aus derselben
 *    geprüften Quelle wie eine gefüllte und heißt: dieses Konto hat kein
 *    verknüpftes Kind mehr. Das ist der echte Löse-Fall.
 *  - **Der Hintergrund-Takt ruft hier NICHT.** Er sieht denselben Cache, aber
 *    ohne die Gewähr, dass er gerade nachgezogen wurde — vor dem ersten
 *    `auth_ok` einer Sitzung ist er nur das, was die letzte hinterlassen hat.
 *
 * ── UND WAS ES NICHT KANN, AUSGESPROCHEN ──────────────────────────────────
 *
 * Verworfen wird über {@link waisenPassenZu} — dieselbe Frage, die auch das
 * ZUSTELLEN entscheidet. Daraus folgt beides:
 *
 *  - Ein bloß ENTFERNTES Gerät kostet nichts. Das Kind wird über seine AL-ID
 *    (bzw. ein beim Retten bekanntes Geschwister) weiter erkannt, der Satz
 *    überlebt den Geräte-Ersatz und kommt danach gewöhnlich an.
 *  - Es GIBT eine Verfassung, in der hier verworfen wird, obwohl das Kind noch
 *    verknüpft ist: beim Retten war weder eine AL-ID noch ein Geschwister
 *    bekannt. Dann fehlt lokal jede Klammer zwischen altem und neuem Gerät — der
 *    Server liefert keine, die den Wechsel überstünde (die Gruppen-Kennung
 *    wandert, 1375ad). Dabei geht aber nichts VERLOREN: In genau dieser
 *    Verfassung findet der Zustellweg das Kind schon vorher nicht mehr, der Satz
 *    war also bereits unzustellbar. Der Prüflauf misst das in dieser Reihenfolge
 *    (erst zustellen versuchen, dann verwerfen), damit die Behauptung nicht
 *    geglaubt werden muss.
 *
 * In der Praxis ist die AL-ID da: sie hängt am Konto-Anker, reist im `auth_ok`
 * mit und bleibt einmal bekannt im Cache stehen.
 *
 * ── FAIL-SAFE: EIN LEERER CACHE IST NICHT DASSELBE WIE KEINE KINDER ─────────
 *
 * `loadLinkedChildren()` gibt bei jedem Lesefehler `[]` zurück — ein gesperrter
 * oder voller Speicher sieht damit aus wie „kein Kind mehr verknüpft", und das
 * ist ausgerechnet für einen WEGWERF-Weg die gefährliche Richtung. Der Fall ist
 * nicht ausgedacht: Bei vollem Speicher landet der frische Stand auf dem
 * Nachhol-Brett (`local-store.ts`), während `loadLinkedChildren` den
 * `localStorage` direkt liest und darum leer ausgeht.
 *
 * Deshalb bekommt die Funktion die Zahl, die der SERVER gerade gemeldet hat.
 * Widersprechen sich beide — der Server nennt Kinder, der Cache liest keine —,
 * wird nichts verworfen. Nur wenn der Server selbst keine mehr nennt, ist die
 * leere Liste eine Aussage und kein Lesefehler.
 *
 * Und ist der Cache gar nicht lesbar (Ausnahme), wird ebenfalls nichts verworfen.
 */
export function dropUnreachableAuditOrphans(serverChildCount: number): void {
  const liste = readOrphans();
  if (!liste.length) return;
  let personen;
  try {
    personen = loadLinkedChildPersons();
  } catch {
    return;
  }
  if (serverChildCount > 0 && !personen.length) return;
  const rest = liste.filter((w) => personen.some((p) => waisenPassenZu(w, p)));
  // Scheitert das Schreiben (voller Speicher, 1445), bleibt die ALTE Liste stehen —
  // die Waisen liegen dann eine Runde laenger. Das ist die harmlose Richtung: Dieser
  // Weg raeumt nur auf, er stellt nichts zu. Ein Rueckgabewert braechte dem Aufrufer
  // nichts, was er tun koennte; der naechste `auth_ok` versucht es ohnehin erneut.
  if (rest.length !== liste.length) writeOrphans(rest);
}

function readRebindDone(): string[] {
  return readLocalList<string>(REBIND_DONE_KEY).filter((x): x is string => typeof x === "string" && !!x);
}

function markRebindDone(childDeviceId: string): void {
  const list = readRebindDone();
  if (list.includes(childDeviceId)) return;
  list.push(childDeviceId);
  // Nach oben begrenzt: das Gedächtnis darf nicht unbegrenzt wachsen. 500
  // Kind-Geräte je Verwalter sind weit jenseits des Denkbaren, und fällt das
  // älteste heraus, entsteht daraus höchstens EIN zusätzlicher Umhäng-Versuch.
  //
  // 1445: Scheitert das Merken, ist die Folge dieselbe wie beim Herausfallen —
  // ein zusätzlicher Umhäng-Versuch. Das ist die harmlose Richtung; ein
  // Rückgabewert brächte dem Aufrufer nichts, was er tun könnte.
  writeLocalList(REBIND_DONE_KEY, list.slice(-500));
}

function readRebindPending(): string[] {
  return readLocalList<string>(REBIND_PENDING_KEY).filter((x): x is string => typeof x === "string" && !!x);
}

/** 1445: `false` = nicht dauerhaft vorgemerkt (siehe {@link writeOrphans}). */
function writeRebindPending(list: string[]): boolean {
  return writeLocalList(REBIND_PENDING_KEY, list);
}

export function hasAuditRebindPending(): boolean {
  return readRebindPending().length > 0;
}

/**
 * Ein neu gekoppeltes Kind-Gerät vormerken. Aufgerufen aus dem
 * `child_linked`-Zweig des Verwalters.
 *
 * Nur VORMERKEN, nicht sofort erledigen: Das Umhängen braucht eine Unterschrift,
 * und die kann gerade scheitern (Fingerabdruck abgelehnt, Schlüssel nicht
 * greifbar). Ein Merker, der einen Neustart überlebt, ist der Unterschied
 * zwischen „kommt später an" und „ist weg" (**P16**).
 */
export function markDeviceForAuditRebind(newChildDeviceId: string): void {
  if (!newChildDeviceId) return;
  if (readRebindDone().includes(newChildDeviceId)) return;
  const list = readRebindPending();
  if (list.includes(newChildDeviceId)) return;
  list.push(newChildDeviceId);
  writeRebindPending(list);
}

/**
 * Umhäng-Aufträge aus dem ZUSTAND ableiten, statt auf ein Ereignis zu warten
 * (1375w).
 *
 * **Warum das nötig ist.** Der Merker hing an genau einem Ereignis: dem
 * `child_linked`-Push. Der ist live-only — kommt er nicht an, sendet der Server
 * nur einen inhaltslosen Weck-Ruf (gedrosselt, ohne Push-Token gar nichts) und
 * puffert nichts. Verpasste ihn das Verwalter-Gerät, entstand nie ein Merker,
 * und einen nächsten Anlass gab es nicht: Der Verwalter wusste alles, was er
 * zum Umhängen braucht — Cache kennt beide Geräte, Notiz liegt vor ihm —, und
 * tat trotzdem nichts.
 *
 * Verschärft dadurch, dass die Outbox rein GERÄTE-lokal ist, der Push aber an
 * ALLE Geräte des Verwalter-Menschen geht: Hat er den Anker am Handy geholt und
 * ist nur das Tablet online, merkt das Tablet vor, findet in seiner eigenen
 * Outbox nichts — und das Handy, das die Notiz hält, erfährt nie davon.
 *
 * Dieselbe Kur wie 448ax eine Person weiter: nicht dem Ereignis nachlaufen,
 * sondern den Zustand lesen. Wird nach `auth_ok` (Cache frisch) und beim
 * Kind-Pull gerufen — letzterer stößt das KIND an, kommt also ganz ohne Push aus.
 *
 * Die Bedingung ist genau „Y kam nach dem Vorgang dazu": ein Geschwister hält
 * eine offene Notiz, die Y NICHT auch hat. Bei zwei lebenden Geräten hat Y seine
 * eigene Notiz aus dem Fan-out — dann entsteht hier nichts, und niemand
 * unterschreibt umsonst.
 */
export function syncAuditRebindFromState(): void {
  let personen;
  try {
    personen = loadLinkedChildPersons();
  } catch {
    return;
  }
  for (const person of personen) {
    for (const geraet of person.deviceIds) {
      const offen = offeneNotizenFuerGeschwister(geraet);
      if (offen && offen.length) markDeviceForAuditRebind(geraet);
    }
  }
}

/**
 * Liegt überhaupt irgendeine Verlaufs-Notiz offen — für irgendein Gerät?
 *
 * 1375ao: Die Waisen-Hälfte war blind. Sie stand noch in der Form aus 1375aa, als
 * der Speicher eine Map (Gruppe → Einträge) war: `Object.values(...).some((l) =>
 * Array.isArray(l) && ...)`. Seit 1375ag ist es eine **Liste von Sätzen**, und
 * `Array.isArray` auf einen Satz ist immer `false` — die Bedingung konnte gar
 * nicht mehr wahr werden. Der Merker fiel damit, obwohl ein Waisen-Satz wartete.
 *
 * Folgenlos war das nur, weil `syncAuditRebindFromState` ihn beim nächsten
 * `auth_ok` neu ableitet; genau deshalb bekam ihn auch kein Prüflauf rot. Ein
 * Riegel, der still nichts mehr prüft, bleibt trotzdem keiner.
 */
function irgendeineNotizOffen(): boolean {
  if (readOrphans().some((w) => w.entries.length > 0)) return true;
  return loadGuardianDeliveries().some(
    (i) => (i.message as { type?: unknown }).type === "guardian_audit_note",
  );
}

/** Die Verlaufs-Notiz-Beschreibungen, die für ein Gerät gehalten werden. */
function notizenFuerGeraet(childDeviceId: string): Notiz[] {
  const out: Notiz[] = [];
  for (const item of loadGuardianDeliveries()) {
    if (item.childId !== childDeviceId) continue;
    const m = item.message as Record<string, unknown>;
    if (m.type !== "guardian_audit_note") continue;
    const kategorie = typeof m.kategorie === "string" ? m.kategorie : "";
    const aktion = typeof m.aktion === "string" ? m.aktion : "";
    const timestamp = typeof m.timestamp === "string" ? m.timestamp : "";
    if (kategorie && aktion && timestamp) out.push({ kategorie, aktion, timestamp });
  }
  return out;
}

/**
 * 1375aa — Vor dem Entfernen eines Kind-Geräts seine Verlaufs-Notizen retten.
 *
 * **Muss VOR `clearGuardianDeliveriesForChild` laufen**, sonst ist nichts mehr
 * da: Das Räumen wirft alles für diese Kennung weg, und ein Verlaufs-Eintrag
 * gehört dem Kind, nicht dem Gerät. Der Rest — Einstellungen, Freigaben — wird
 * zu Recht geräumt und bleibt unangetastet.
 *
 * Gerettet wird nur die **Beschreibung** (Art, Kategorie, Zeitpunkt); die
 * Unterschrift des alten Geräts ist für ein anderes Gerät ohnehin wertlos, das
 * Umhängen unterschreibt neu (`guardian_audit_rebind`).
 */
export function rescueAuditNotesBeforeDeviceRemoval(childDeviceId: string): void {
  if (!childDeviceId) return;
  const notizen = notizenFuerGeraet(childDeviceId);
  if (!notizen.length) return;

  // Alles festhalten, woran das Kind später wiederzuerkennen ist. Die AL-ID ist
  // der Schlüssel, der den Geräte-Wechsel übersteht; die Geschwister sind der
  // Rückfall, falls keine AL-ID bekannt ist.
  let alId: string | null = null;
  let siblings: string[] = [];
  try {
    const person = loadLinkedChildPersons().find((k) => k.deviceIds.includes(childDeviceId));
    alId = person?.alId ?? null;
    siblings = (person?.deviceIds ?? []).filter((id) => id !== childDeviceId);
  } catch {
    /* Cache nicht lesbar — die Erkennung läuft dann über das entfernte Gerät */
  }

  const liste = readOrphans();
  const vorhanden = liste.find((w) => w.removed === childDeviceId);
  const ziel = vorhanden ?? { removed: childDeviceId, alId, siblings, entries: [] };
  if (vorhanden) {
    // Zweiter Anlauf für dasselbe Gerät: neu Gelerntes ergänzen, nichts verlieren.
    ziel.alId = ziel.alId ?? alId;
    ziel.siblings = [...new Set([...ziel.siblings, ...siblings])];
  }
  const gesehen = new Set(ziel.entries.map((e) => `${e.kategorie}.${e.aktion}@${e.timestamp}`));
  for (const n of notizen) {
    const key = `${n.kategorie}.${n.aktion}@${n.timestamp}`;
    if (gesehen.has(key)) continue;
    gesehen.add(key);
    ziel.entries.push(n);
  }
  if (!vorhanden) liste.push(ziel);
  writeOrphans(liste);

  // Die schon bekannten Geschwister gleich vormerken; taucht das Ersatzgerät
  // erst später im Cache auf, holt `syncAuditRebindFromState` es nach.
  for (const id of siblings) markDeviceForAuditRebind(id);
}

/**
 * Die offenen Verlaufs-Notizen für die ANDEREN Geräte desselben Kindes.
 *
 * **`null` heißt „weiß ich noch nicht", nicht „nichts da".** Der Verwalter-Cache
 * `aregoland_linked_children` füllt sich im laufenden Betrieb aus `auth_ok`
 * (`saveLinkedChildrenFromServer`) und aus der /whoami-Antwort, solange die
 * Familien-Ansicht offen ist — es gibt keinen Einzel-Schreiber, der beim
 * `child_linked`-Push eine Zeile nachträgt. Unmittelbar nach dem
 * Koppeln steht das frische Gerät also noch NICHT im Cache, und der Verwalter
 * hängt bereits an einer offenen Verbindung, bekommt vor dem nächsten Reconnect
 * somit auch kein neues `auth_ok`.
 *
 * Würden wir das mit „nichts umzuhängen" verwechseln, räumte der Hintergrund-Takt
 * den Merker binnen 30 s ab und die Notizen wären für immer verwaist — und zwar
 * ausgerechnet im Ein-Geräte-Fall, für den dieser ganze Weg gebaut ist
 * (gemessen: 0 Pakete, Merker weg, Notiz liegt weiter für das tote Gerät).
 * Darum die Unterscheidung: unbekanntes Gerät → warten, der Cache holt auf.
 *
 * NACHTRAG zu „im laufenden Betrieb" im ersten Absatz — die Einschränkung ist
 * keine Weichmacherei: auf den Schlüssel schreiben mehrere Stellen, und eine
 * davon (`seedDemoAccount`) legt sehr wohl Zeilen AN. Sie kann hier nur nicht
 * ankommen, weil der Demo-Modus vor dem ersten App-Modul einen eigenen Speicher
 * unterschiebt — der Satz oben trägt also wegen der Isolation, nicht weil es nur
 * einen Anleger gäbe. Wer beim nächsten Umbau von „nur `save` legt an" ausgeht,
 * zählt in einem anderen Zusammenhang falsch; die vollständige Schreiber-Liste
 * steht in Card 2.4.13. (Dieser Absatz steht bewusst am ENDE und nennt seinen
 * Bezug: eingeschoben trug der Schluss „also noch NICHT im Cache" plötzlich
 * seine letzte Zeile statt seiner Prämisse.)
 */
function offeneNotizenFuerGeschwister(newChildDeviceId: string): {
  kategorie: string;
  aktion: string;
  timestamp: string;
}[] | null {
  let person;
  try {
    person = loadLinkedChildPersons().find((k) => k.deviceIds.includes(newChildDeviceId));
  } catch {
    return null; // Speicher nicht lesbar — nicht als „nichts da" auslegen.
  }
  if (!person) return null;
  const geschwister = new Set(person.deviceIds.filter((id) => id !== newChildDeviceId));
  // 1375aa: Die Notizen eines ENTFERNTEN Geschwister-Geräts liegen nicht mehr in
  // der Outbox (das Entfernen räumt sie), sondern im Waisen-Speicher der Gruppe.
  // Ohne sie wäre der Ersatz-Ablauf, für den dieser ganze Weg gebaut ist, genau
  // der Fall, der leer ausgeht.
  // 1375ad: Das ENTFERNTE Gerät kommt nie als Ziel in Frage. Ohne diesen Riegel
  // unterschreibt der Verwalter — solange der Cache das Gerät noch führt — ein
  // Paket an genau das Gerät, das nicht mehr zum Konto gehört, und räumt danach
  // seinen Rückhalt ab (gemessen: Fall L4).
  if (entfernteGeraete().has(newChildDeviceId)) return [];
  const waisen = readOrphans()
    .filter((w) => waisenPassenZu(w, person))
    .flatMap((w) => w.entries);
  if (!geschwister.size && !waisen.length) return [];
  // Vorgänge, für die DIESES Gerät schon eine eigene offene Notiz hat, sind
  // nichts zum Umhängen — sie werden ganz normal zugestellt. Ohne diesen Filter
  // hielte der Zustands-Abgleich oben auch zwei lebende Geräte für umhäng-
  // bedürftig (beide haben aus dem Fan-out je eine Notiz zum selben Vorgang) und
  // ließe bei jedem Verbindungsaufbau umsonst unterschreiben.
  const eigene = new Set<string>();
  for (const item of loadGuardianDeliveries()) {
    if (item.childId !== newChildDeviceId) continue;
    const m = item.message as Record<string, unknown>;
    if (m.type !== "guardian_audit_note") continue;
    eigene.add(`${String(m.kategorie ?? "")}.${String(m.aktion ?? "")}@${String(m.timestamp ?? "")}`);
  }
  const gesehen = new Set<string>();
  const out: { kategorie: string; aktion: string; timestamp: string }[] = [];
  for (const item of loadGuardianDeliveries()) {
    if (!geschwister.has(item.childId)) continue;
    const m = item.message as Record<string, unknown>;
    if (m.type !== "guardian_audit_note") continue;
    const kategorie = typeof m.kategorie === "string" ? m.kategorie : "";
    const aktion = typeof m.aktion === "string" ? m.aktion : "";
    const timestamp = typeof m.timestamp === "string" ? m.timestamp : "";
    if (!kategorie || !aktion || !timestamp) continue;
    // Derselbe Vorgang kann für mehrere tote Geräte offen liegen — er wird
    // einmal umgehängt, nicht je Gerät.
    const key = `${kategorie}.${aktion}@${timestamp}`;
    if (gesehen.has(key) || eigene.has(key)) continue;
    gesehen.add(key);
    out.push({ kategorie, aktion, timestamp });
  }
  for (const w of waisen) {
    const key = `${w.kategorie}.${w.aktion}@${w.timestamp}`;
    if (gesehen.has(key) || eigene.has(key)) continue;
    gesehen.add(key);
    out.push({ kategorie: w.kategorie, aktion: w.aktion, timestamp: w.timestamp });
  }
  return out;
}

/**
 * Einen Waisen-Satz erst wegwerfen, wenn JEDES heute bekannte Gerät des Kindes
 * bedient ist (1375ad).
 *
 * Der erste Anlauf warf ihn nach dem ersten Erfolg weg. Damit bekam bei zwei
 * verbliebenen Geräten nur das erste ein Paket; das zweite hing danach am
 * Topf-Abgleich zwischen den Kind-Geräten — genau die stillschweigende Annahme,
 * die 1375o schon einmal gerissen hat. Der Abgleich trägt den Eintrag zwar
 * wirklich weiter, aber darauf soll sich hier nichts VERLASSEN müssen.
 */
function waisenAufraeumenWennAlleBedient(childDeviceId: string): void {
  let person;
  try {
    person = loadLinkedChildPersons().find((k) => k.deviceIds.includes(childDeviceId));
  } catch {
    return;
  }
  if (!person) return;
  const entfernt = entfernteGeraete();
  const offen = person.deviceIds.filter((id) => !entfernt.has(id));
  const done = new Set(readRebindDone());
  if (!offen.length || !offen.every((id) => done.has(id))) return;
  const rest = readOrphans().filter((w) => !waisenPassenZu(w, person));
  writeOrphans(rest);
}

/**
 * 1375af — Beim LÖSEN der Verknüpfung: erst zustellen, dann räumen.
 *
 * **Warum das nötig ist.** Beim Lösen wirft `clearGuardianDeliveriesForChild`
 * die gehaltene Outbox weg. Für Einstellungen und Freigaben ist das richtig —
 * die Beziehung ist vorbei. Eine noch nicht zugestellte Verlaufs-Notiz ist aber
 * kein Rest der Beziehung, sondern das, was das Kind über sie erfahren sollte;
 * und der Augenblick des Lösens ist genau der, in dem die letzten Handlungen
 * zählen (der Anker-Abruf ist der Eintrag, den 1375h den wichtigsten nennt).
 * Danach erreicht sie niemand mehr: Der Weg zum Umhängen geht allein über
 * `loadLinkedChildPersons()`, und ist das Kind dort weg, sucht nie wieder jemand
 * (gemessen 1375ae). Es wäre also nicht „unzugestellt, wird weiter versucht",
 * sondern unzustellbar — darauf passt **P16** nicht mehr, und **R6** trifft voll.
 *
 * **Die Reihenfolge ist der ganze Punkt** (die Lehre aus 1375aa, und dieselbe,
 * die der `removed_by_guardian`-Eintrag schon befolgt): Erst einsammeln, DANN
 * räumen, DANN einreihen. Vorher eingereiht wäre das Paket im selben Atemzug
 * wieder draußen.
 *
 * **Alles vor dem ersten `await` läuft synchron** — Einsammeln, Räumen und das
 * Verwerfen der Waisen. Das ist Absicht: Die Aufrufer bauen unmittelbar danach
 * ihren Cache ab (`removeLinkedChildFromCache`), und ohne ihn ließen sich weder
 * die Geräte des Kindes noch seine AL-ID noch auflösen.
 *
 * Gilt ausdrücklich auch, wenn das KIND den Verwalter entfernt hat — dort zählt
 * es am meisten. Ein Kanal für etwas anderes entsteht daraus nicht: Der Inhalt
 * ist fest (Art, Kategorie, Zeitpunkt einer bereits geschehenen eigenen
 * Handlung), und neue Handlungen kann ein Ex-Verwalter nicht erzeugen.
 *
 * Was danach übrig bleibt, ist wieder der gewöhnliche Fall: zugestellt, sobald
 * das Kind zieht; kommt es nie, liegt es weiter — dafür gilt 1375v unverändert.
 */
export async function farewellAuditAndClear(
  identity: GuardianActor & { publicKeyJwk?: JsonWebKey; keyType?: string },
  signer: SigningKey,
  childDeviceId: string,
): Promise<void> {
  if (!childDeviceId) return;

  // ── synchroner Teil: einsammeln, solange der Cache noch steht ──────────────
  let person;
  try {
    person = loadLinkedChildPersons().find((k) => k.deviceIds.includes(childDeviceId));
  } catch {
    person = undefined;
  }
  const entfernt = entfernteGeraete();
  const alleGeraete = person?.deviceIds ?? [childDeviceId];
  const ziele = alleGeraete.filter((id) => !entfernt.has(id));

  // 1375ao: Wen dieser Abschied betrifft — auch OHNE Cache-Zeile. Fehlt die
  // Person (der Aufrufer hat sie schon abgebaut, oder der Cache ist leer), tat
  // das Einsammeln und das Verwerfen der Waisen bisher gar nichts: beides hing
  // an `if (person)`. Gemessen (1375ao): Waisen vorher 1, nachher 1 — die Bremse
  // kehrte zurück, ohne etwas anzufassen. Die Alias-Kette des gelösten Geräts
  // trägt hier genauso wie im Zustands-Abgleich und bleibt beim selben Kind.
  const betroffen: { alId?: string | null; deviceIds: string[] } =
    person ?? { alId: null, deviceIds: alleGeraete };

  const gesehen = new Set<string>();
  const eintraege: Notiz[] = [];
  const merke = (n: Notiz): void => {
    const key = `${n.kategorie}.${n.aktion}@${n.timestamp}`;
    if (gesehen.has(key)) return;
    gesehen.add(key);
    eintraege.push(n);
  };
  for (const id of alleGeraete) for (const n of notizenFuerGeraet(id)) merke(n);
  for (const w of readOrphans()) if (waisenPassenZu(w, betroffen)) w.entries.forEach(merke);

  const waisenVerwerfen = (): void => {
    writeOrphans(readOrphans().filter((w) => !waisenPassenZu(w, betroffen)));
  };
  // Nichts zuzustellen: dann bleibt nur der alte 483h-Auftrag — räumen.
  const raeumen = (): void => {
    clearGuardianDeliveriesForChild(childDeviceId);
    waisenVerwerfen();
  };

  // ── 1375al: KEIN Fingerabdruck-Dialog auf einen eingehenden Push ──────────
  //
  // Bei `webauthn` ist jedes `signData` ein Hardware-Touch (`requiresTouchToSign`;
  // der Android-Keystore signiert seit 3712 still wie ein Software-Schlüssel).
  // Im `child_unlinked`-Zweig löst den **ein anderer Mensch** aus — ausgerechnet
  // das Kind, das den Verwalter gerade entfernt hat. Ein Prompt aus dem Nichts
  // ist schon schlecht; einer, den ein Dritter aus der Ferne auslösen kann, ist
  // eine Bauform, die wir gar nicht erst anfangen. Dieselbe Bremse wie im
  // Hintergrund-Takt (`App.tsx`).
  //
  // Was das kostet, ist eng: **nicht** die gehaltenen Notizen. Die tragen die
  // Unterschrift ihrer Handlung und reisen ganz gewöhnlich weiter — das Kind
  // nimmt sie über `wasEverVerwalter` auch nach dem Lösen an. Sie bleiben darum
  // liegen; sie sind „unzugestellt, aber zustellbar", und dafür gilt die
  // Entscheidung aus 1375v unverändert.
  //
  // Die **Waisen** dagegen fallen: ohne Unterschrift entsteht kein Paket, und
  // nach dem Lösen sucht niemand mehr nach ihnen (gemessen 1375ae). Ein Rest
  // ohne Abholer wird nicht in eine Ecke gelegt, in der ein späterer Prüfer ihn
  // für einen Fehler hält — dieselbe Entscheidung wie 1375af.
  //
  // Alles ANDERE für dieses Gerät (Einstellungen, Freigaben) wird geräumt wie
  // eh und je (483h) — es zeigt auf eine Kennung, die zum Kind nicht mehr gehört.
  if (requiresTouchToSign(identity)) {
    for (const item of loadGuardianDeliveries()) {
      if (item.childId !== childDeviceId) continue;
      if ((item.message as { type?: unknown }).type === "guardian_audit_note") continue;
      removeGuardianDelivery(childDeviceId, item.key);
    }
    waisenVerwerfen();
    return;
  }
  if (!eintraege.length || !ziele.length) {
    raeumen();
    return;
  }

  // ── UNTERSCHREIBEN, BEVOR GERÄUMT WIRD (1375aj) ───────────────────────────
  //
  // Das ist der ganze Kniff, und er war anfangs falsch herum. Vorher lag das
  // Räumen VOR dem `await`: Zwischen „geräumt" und „gesendet" existierten die
  // Einträge nur noch in einer lokalen Variablen. Ein Absturz, ein Schließen der
  // App oder ein Neuladen in diesem Fenster nahm beides mit — und es gibt keinen
  // Merker, aus dem ein nächster Anlauf sie holen könnte. Schlimmer noch ohne
  // Absturz: Scheiterte die Unterschrift, war schon alles weg und der `catch`
  // schrieb nur eine Zeile in die Konsole (**P16** gerissen, und der Rückhalt aus
  // 1375aa gleich mit).
  //
  // Die Unterschrift hängt an nichts, was das Räumen ändert — sie geht über die
  // bereits eingesammelte Liste. Also erst unterschreiben: Scheitert es, ist
  // NICHTS angefasst, alles liegt wie vorher. Die gehaltenen Notizen bleiben
  // dabei ganz gewöhnlich zustellbar (das Kind nimmt sie über `wasEverVerwalter`
  // auch nach dem Lösen noch an).
  const abschied = async (): Promise<void> => {
    let signature: string;
    try {
      signature = await signData(
        signer,
        guardianAuditRebindSignedData(childDeviceId, identity.deviceId, guardianAuditRebindListe(eintraege)),
      );
    } catch (err) {
      // 3712: a Keystore key on a locked phone (the push of the unlink woke it).
      // Collected is collected — after the unlink nobody would look for it
      // again, so the same farewell is signed once the phone is unlocked.
      if (isDeviceLockedSignError(err)) {
        retryAfterUnlock(`audit-farewell:${childDeviceId}`, abschied);
        return;
      }
      // Die Verknüpfung ist so oder so gelöst — ein misslungener Abschied darf das
      // nicht aufhalten. Aber er darf auch nichts wegnehmen.
      console.error("[1375aj] Abschied nicht unterschrieben — nichts geräumt:", err);
      return;
    }

    // Ab hier ohne `await`: Räumen und Senden liegen direkt nebeneinander, das
    // Fenster zwischen beidem gibt es nicht mehr.
    raeumen();
    for (const ziel of ziele) {
      sendGuardianDelivery(ziel, `audit-rebind:${ziel}`, {
        type: "guardian_audit_rebind",
        child_id: ziel,
        guardian_id: identity.deviceId,
        entries: eintraege,
        signature,
        guardian_public_key_jwk: identity.publicKeyJwk,
      });
    }
  };
  await abschied();
}

/**
 * Die vorgemerkten Umhäng-Aufträge abarbeiten.
 *
 * **Eine Unterschrift für die ganze Liste** — bei einem schlüssel-gebundenen
 * Konto ist jedes `signData` ein Fingerabdruck-Dialog, und ein Dialog je offener
 * Notiz wäre unzumutbar.
 *
 * Die alten Einträge bleiben stehen. Sie gehören dem Gerät, für das sie
 * unterschrieben sind; lebt es doch noch (war nur lange offline), soll es sie
 * bekommen. Umgehängt wird eine KOPIE — und weil beide dieselbe Vorgangs-Kennung
 * ergeben, steht der Eintrag beim Kind trotzdem nur einmal.
 *
 * Schlägt das Unterschreiben fehl, bleibt der Merker liegen und der nächste
 * Anlauf versucht es erneut (**P16**). Nichts wird still verworfen.
 */
// 2943 D14: one run at a time (same lost-update class as the
// child-settings-resend fix, D12): a second caller during a run asks for one
// more run after it instead of signing and sending everything twice.
let rebindRun: Promise<void> | null = null;
let rebindAgain = false;

export function flushAuditRebind(identity: GuardianActor & { publicKeyJwk?: JsonWebKey }, signer: SigningKey): Promise<void> {
  if (rebindRun) { rebindAgain = true; return rebindRun; }
  rebindRun = (async () => {
    try {
      do { rebindAgain = false; await runAuditRebind(identity, signer); } while (rebindAgain);
    } finally {
      rebindRun = null;
    }
  })();
  return rebindRun;
}

async function runAuditRebind(identity: GuardianActor & { publicKeyJwk?: JsonWebKey }, signer: SigningKey): Promise<void> {
  const offen = readRebindPending();
  if (!offen.length) return;
  const erledigt: string[] = [];
  for (const childId of offen) {
    const eintraege = offeneNotizenFuerGeschwister(childId);
    if (eintraege === null) {
      // Der Cache kennt das frisch gekoppelte Gerät noch nicht (er füllt sich
      // erst beim nächsten `auth_ok`). Der Merker BLEIBT — sonst verwechselten
      // wir „weiß ich noch nicht" mit „nichts da" und verlören die Notizen still
      // (**P16**). Unterschrieben wird dabei nichts, es kostet also keinen
      // Fingerabdruck-Dialog.
      //
      // Damit er nicht unsterblich wird, wenn das Gerät NIE auftaucht (Kind
      // zwischenzeitlich gelöst): Liegt überhaupt keine Verlaufs-Notiz mehr
      // offen, ist beweisbar nichts mehr umzuhängen — dann darf er weg.
      if (!irgendeineNotizOffen()) erledigt.push(childId);
      continue;
    }
    if (!eintraege.length) {
      // Gerät bekannt, nichts offen — der Merker hat seinen Zweck erfüllt. Das
      // ist der Normalfall: die meisten Kopplungen folgen keinem Geräte-Verlust.
      // Ins Gedächtnis, damit der Zustands-Abgleich es nicht gleich wieder
      // vormerkt (1375w).
      markRebindDone(childId);
      erledigt.push(childId);
      continue;
    }
    try {
      const signature = await signData(
        signer,
        guardianAuditRebindSignedData(childId, identity.deviceId, guardianAuditRebindListe(eintraege)),
      );
      sendGuardianDelivery(childId, `audit-rebind:${childId}`, {
        type: "guardian_audit_rebind",
        child_id: childId,
        guardian_id: identity.deviceId,
        entries: eintraege,
        signature,
        guardian_public_key_jwk: identity.publicKeyJwk,
      });
      // Erst NACH dem erfolgreichen Einreihen ins Gedächtnis — ein Fehlschlag
      // darf das Gerät nicht als erledigt zurücklassen (**P16**).
      markRebindDone(childId);
      // 1375ad: Die Waisen bleiben, bis JEDES bekannte Gerät des Kindes bedient
      // ist. Der frühere Sofort-Abwurf nach dem ersten Erfolg engte auf ein Gerät
      // ein (gemessen: von X und Y bekam nur X ein Paket) und machte zugleich den
      // Zustell-Schlüssel `audit-rebind:<kind>` gefährlich — ein zweites,
      // kürzeres Paket ersetzt das erste, und was nur im ersten stand, wäre weg.
      // Solange die Liste vollständig bleibt, ist dieses Ersetzen harmlos.
      waisenAufraeumenWennAlleBedient(childId);
      erledigt.push(childId);
    } catch (err) {
      // Unterschrift abgelehnt oder Schlüssel gerade nicht greifbar: liegen
      // lassen, nicht wegwerfen.
      console.error("[1375r] Umhängen der Verlaufs-Notizen fehlgeschlagen:", err);
    }
  }
  // 2943 D14: written against the list AS IT STANDS NOW, not the snapshot from
  // before the awaits — a marker set meanwhile (another device coupled while
  // this run signed) stays.
  if (erledigt.length) writeRebindPending(readRebindPending().filter((id) => !erledigt.includes(id)));
}
