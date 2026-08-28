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
import { recordGuardianAudit } from "@/app/lib/guardian-audit-local";
import { sendGuardianDelivery, loadGuardianDeliveries } from "@/app/lib/guardian-delivery-outbox";
import { loadLinkedChildPersons } from "@/app/lib/guardian-children";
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
const REBIND_PENDING_KEY = "aregoland_audit_rebind_pending";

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
const REBIND_DONE_KEY = "aregoland_audit_rebind_done";

/**
 * Verwaiste Verlaufs-Notizen eines ENTFERNTEN Kind-Geräts, nach Kind-Gruppe.
 *
 * **Warum es diesen Zwischenspeicher braucht** (1375aa): Die App rät dem
 * Verwalter selbst, nach dem Koppeln das alte Gerät zu entfernen
 * (`childDeviceReplaceOldHint`), und der Knopf liegt im selben Bild. Das
 * Entfernen räumt die gehaltene Outbox dieses Geräts
 * (`clearGuardianDeliveriesForChild`, 483h) — richtig für Einstellungen und
 * Freigaben, die auf eine Kennung zeigen, die zum Kind nicht mehr gehört. Für
 * eine Verlaufs-Notiz ist es falsch: die gehört dem **Kind**, nicht dem Gerät.
 * Gemessen ohne diesen Speicher: Anker geholt → Ersatz gekoppelt → altes Gerät
 * entfernt → Notiz weg, Merker weg, und das Kind erfährt nie, dass jemand
 * seinen Konto-Anker gelesen hat.
 *
 * **Warum nach GRUPPE und nicht nach Geschwister-Gerät:** Beim Entfernen kennt
 * der Cache das frisch gekoppelte Ersatzgerät oft noch gar nicht (er füllt sich
 * nur aus `auth_ok`, und das Entfernen passiert wenige Griffe später in
 * derselben Sitzung). Ein Ziel-Gerät ließe sich also gar nicht sicher benennen.
 * Die Gruppe steht dagegen fest — sie kommt vom Gerät, das gerade entfernt wird.
 * Taucht das Ersatzgerät später mit derselben Gruppe auf, findet es die Notizen.
 *
 * Dass dabei überhaupt ein Gerät übrig bleibt, ist gesichert: Das **letzte**
 * Gerät weist der Server ab (`last_device`) — eine erfolgreiche Entfernung heißt
 * also, dass das Kind noch mindestens ein Gerät hat.
 */
const REBIND_ORPHANS_KEY = "aregoland_audit_rebind_orphans";

type Notiz = { kategorie: string; aktion: string; timestamp: string };

function readOrphans(): Record<string, Notiz[]> {
  try {
    const raw = localStorage.getItem(REBIND_ORPHANS_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" && !Array.isArray(obj) ? (obj as Record<string, Notiz[]>) : {};
  } catch {
    return {};
  }
}

function writeOrphans(map: Record<string, Notiz[]>): void {
  try {
    if (Object.keys(map).length) localStorage.setItem(REBIND_ORPHANS_KEY, JSON.stringify(map));
    else localStorage.removeItem(REBIND_ORPHANS_KEY);
  } catch {
    /* Quota — Best-Effort */
  }
}

/** Die Kind-Gruppe zu einer Geräte-Kennung; ersatzweise das Gerät selbst. */
function kindGruppe(childDeviceId: string): string {
  try {
    const person = loadLinkedChildPersons().find((k) => k.deviceIds.includes(childDeviceId));
    if (person?.groupId) return person.groupId;
  } catch {
    /* Speicher nicht lesbar */
  }
  return childDeviceId;
}

function readRebindDone(): string[] {
  try {
    const raw = localStorage.getItem(REBIND_DONE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && !!x) : [];
  } catch {
    return [];
  }
}

function markRebindDone(childDeviceId: string): void {
  try {
    const list = readRebindDone();
    if (list.includes(childDeviceId)) return;
    list.push(childDeviceId);
    // Nach oben begrenzt: das Gedächtnis darf nicht unbegrenzt wachsen. 500
    // Kind-Geräte je Verwalter sind weit jenseits des Denkbaren, und fällt das
    // älteste heraus, entsteht daraus höchstens EIN zusätzlicher Umhäng-Versuch.
    localStorage.setItem(REBIND_DONE_KEY, JSON.stringify(list.slice(-500)));
  } catch {
    /* Quota — Best-Effort */
  }
}

function readRebindPending(): string[] {
  try {
    const raw = localStorage.getItem(REBIND_PENDING_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && !!x) : [];
  } catch {
    return [];
  }
}

function writeRebindPending(list: string[]): void {
  try {
    if (list.length) localStorage.setItem(REBIND_PENDING_KEY, JSON.stringify(list));
    else localStorage.removeItem(REBIND_PENDING_KEY);
  } catch {
    /* Quota — Best-Effort */
  }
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

/** Liegt überhaupt irgendeine Verlaufs-Notiz offen — für irgendein Gerät? */
function irgendeineNotizOffen(): boolean {
  if (Object.values(readOrphans()).some((l) => Array.isArray(l) && l.length)) return true;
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
  const gruppe = kindGruppe(childDeviceId);
  const map = readOrphans();
  const vorhanden = Array.isArray(map[gruppe]) ? map[gruppe] : [];
  const gesehen = new Set(vorhanden.map((e) => `${e.kategorie}.${e.aktion}@${e.timestamp}`));
  for (const n of notizen) {
    const key = `${n.kategorie}.${n.aktion}@${n.timestamp}`;
    if (gesehen.has(key)) continue;
    gesehen.add(key);
    vorhanden.push(n);
  }
  map[gruppe] = vorhanden;
  writeOrphans(map);
  // Die bereits bekannten Geschwister gleich vormerken; taucht das Ersatzgerät
  // erst später im Cache auf, holt `syncAuditRebindFromState` es nach.
  try {
    const person = loadLinkedChildPersons().find((k) => (k.groupId ?? k.childId) === gruppe);
    for (const id of person?.deviceIds ?? []) {
      if (id !== childDeviceId) markDeviceForAuditRebind(id);
    }
  } catch {
    /* Cache nicht lesbar — der Zustands-Abgleich holt es nach */
  }
}

/**
 * Die offenen Verlaufs-Notizen für die ANDEREN Geräte desselben Kindes.
 *
 * **`null` heißt „weiß ich noch nicht", nicht „nichts da".** Der Verwalter-Cache
 * `aregoland_linked_children` füllt sich ausschließlich aus `auth_ok`
 * (`saveLinkedChildrenFromServer`) — es gibt keinen Einzel-Schreiber, der beim
 * `child_linked`-Push eine Zeile nachträgt. Unmittelbar nach dem Koppeln steht
 * das frische Gerät also noch NICHT im Cache, und der Verwalter hängt bereits an
 * einer offenen Verbindung, bekommt vor dem nächsten Reconnect somit auch kein
 * neues `auth_ok`.
 *
 * Würden wir das mit „nichts umzuhängen" verwechseln, räumte der Hintergrund-Takt
 * den Merker binnen 30 s ab und die Notizen wären für immer verwaist — und zwar
 * ausgerechnet im Ein-Geräte-Fall, für den dieser ganze Weg gebaut ist
 * (gemessen: 0 Pakete, Merker weg, Notiz liegt weiter für das tote Gerät).
 * Darum die Unterscheidung: unbekanntes Gerät → warten, der Cache holt auf.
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
  const waisen = readOrphans()[person.groupId ?? person.childId] ?? [];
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
export async function flushAuditRebind(identity: GuardianActor & { publicKeyJwk?: JsonWebKey }, signer: SigningKey): Promise<void> {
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
      // Die geretteten Notizen sind übergeben — der Waisen-Speicher der Gruppe
      // darf weg. Vorher nicht: bis hierher ist nichts zugestellt.
      const gruppe = kindGruppe(childId);
      const map = readOrphans();
      if (map[gruppe]) { delete map[gruppe]; writeOrphans(map); }
      erledigt.push(childId);
    } catch (err) {
      // Unterschrift abgelehnt oder Schlüssel gerade nicht greifbar: liegen
      // lassen, nicht wegwerfen.
      console.error("[1375r] Umhängen der Verlaufs-Notizen fehlgeschlagen:", err);
    }
  }
  if (erledigt.length) writeRebindPending(offen.filter((id) => !erledigt.includes(id)));
}
