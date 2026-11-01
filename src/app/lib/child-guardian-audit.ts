/**
 * Der Verwalter-Verlauf AUF DEM KIND-GERÄT (1375h).
 *
 * Aras, 1375g: „Wir sollten keine Listen auf dem Server halten. Es ist egal was
 * da auf dem Server verloren geht." Der Verlauf dessen, was Verwalter am Konto
 * eines Kindes getan haben, lag bis dahin 90 Tage in `guardian_audit_log` auf
 * dem Server — die einzige zeitgestempelte Ereignis-Liste über ein Paar im
 * ganzen Bestand (**S2**). Er zieht hierher.
 *
 * Was das Kind dadurch GEWINNT — der Server war für diesen Zweck schlecht:
 *  - **Ab Stufe 6 statt ab 12.** Der Server-Endpunkt gab den Verlauf dem Kind
 *    erst ab FSK 12 (`isSelf = requesterId === kindId && fsk >= 12`). Genau die
 *    Jahre, in denen ein Verwalter überhaupt etwas einstellen darf, sah das Kind
 *    also nichts.
 *  - **Dauerhaft statt 90 Tage.** Kein Ablauf, keine stille Deckelung.
 *  - **Unwegnehmbar.** Auf dem Server konnte ein Verwalter den ganzen Verlauf
 *    seines Kindes löschen (`DELETE /child-settings/data/:child_id`, gemessen in
 *    1375: 200, danach null Zeilen). Hier kommt er nicht heran.
 *
 * ── Wie ein Eintrag entsteht ────────────────────────────────────────────────
 *
 * Zwei Wege, und beide brauchen keinen Server-Speicher:
 *
 *  1. **Verwalter handelt** → der Eintrag entsteht aus dem Paket, das die
 *     Handlung ohnehin ans Kind bringt, sobald dessen Prüfung bestanden ist.
 *     Für die drei Handlungen, die bis 1375h gar kein Paket ans Kind schickten
 *     (Anker holen, Verknüpfung lösen, Daten herunterladen), gibt es ein eigenes
 *     (`guardian_audit_note`). Beide Wege laufen über die Hold-und-Pull-Outbox
 *     (483h), kommen also auch bei einem offline-Kind an — Minuten oder Jahre
 *     später.
 *  2. **Das Kind handelt selbst** (Verwalter entfernen ab Stufe 12) → sein
 *     eigenes Gerät schreibt den Eintrag direkt ({@link recordOwnAuditEntry}).
 *     Nichts reist, nichts ist zu prüfen.
 *
 * ── Woran die Echtheit hängt ───────────────────────────────────────────────
 *
 * Der offene Inbox-Relay authentifiziert seinen Absender nicht — jeder kann
 * einem Kind-Gerät ein Paket schicken. Ein Verlauf, in den Fremde schreiben
 * können, ist schlimmer als keiner. Geprüft wird darum die Unterschrift, die
 * die HANDLUNG ohnehin trägt (`guardian-grant-signing.ts`): dieselbe, die der
 * Server annehmen musste, damit sie überhaupt geschah.
 *
 * Kein eigener „Notiz"-Schlüssel und keine zweite Unterschrift: Bei einem
 * schlüssel-gebundenen Konto (Passkey / Android-Keystore) ist jedes `signData`
 * ein Fingerabdruck-Dialog. Eine zweite Unterschrift je Handlung hieße ein
 * zweiter Dialog je Handlung — und sie belegte nur, dass jemand eine Notiz
 * geschrieben hat, nicht dass er die Handlung autorisiert hat.
 *
 * Die drei Freigaben (Kontakt, Kalender-Abo, Haus-Beitritt) und die
 * Einstellungen kommen ohnehin schon beim Kind an und werden dort geprüft; sie
 * schreiben ihren Eintrag über {@link recordVerifiedGuardianAction} direkt nach
 * der bestandenen Prüfung. Nur die drei Handlungen ohne eigene Zustellung —
 * Anker holen, Verknüpfung lösen, Daten herunterladen — reisen als eigenes
 * Paket und werden hier in {@link acceptGuardianAuditNote} geprüft.
 *
 * VERSCHLOSSEN ist die Notiz NICHT, und das ist kein Versehen: Art, Kategorie
 * und Zeitpunkt hat der Server im selben Augenblick ohnehin in der Hand, weil er
 * die Handlung vermittelt — ein Umschlag verbürge nichts. Er brächte nur einen
 * Weg zum VERLIEREN: fehlt der Schlüssel eines Kind-Geräts, wird dieses Gerät
 * bei den verschlossenen Zustellungen übersprungen (`guardian-settings-send.ts`).
 * Bei einer Einstellung heilt das der nächste Anlauf, bei einem Verlaufs-Eintrag
 * wäre er für immer weg.
 *
 * Der KLARTEXT-NAME zu einer Freigabe („Kontakt Lena freigegeben") reist
 * unverändert NICHT hierher — er liegt allein auf den Verwalter-Geräten
 * (`guardian-audit-local.ts`, Weg A aus 368g). Das Kind sieht Art und Datum.
 *
 * ── Speicher ────────────────────────────────────────────────────────────────
 *
 * Eigener Topf am gemeinsamen Daten-Verteiler, gespiegelt über die Geräte des
 * Kindes, Insert-only (dedupe nach `id`). **Keine Frist und keine stille
 * Deckelung** — was das Kind einmal gesehen hat, bleibt (Auftrag 1375h). Braucht
 * der Speicher je eine Grenze, gehört sie ausgesprochen und nicht heimlich
 * eingezogen (**P14**).
 */

import { verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { loadIdentity, wasEverVerwalter } from "@/app/auth/identity";
import { isMyGuardianDevice } from "@/app/lib/share-consent";
import {
  childUnlinkSignedData,
  childAccountAnchorSignedData,
  childExportSignedData,
  guardianAuditRebindSignedData,
  guardianAuditRebindListe,
} from "@/app/lib/guardian-grant-signing";
import { registerJsonArrayPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const STORAGE_KEY = localKey("aregoland_child_guardian_audit", { travels: "pot", pot: "child_guardian_audit" });
/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_CHILD_AUDIT = definePot<ChildGuardianAuditEntry>("child_guardian_audit");
/** Update-Ereignis für die Anzeige (FamilyTab lädt den Verlauf neu). */
export const CHILD_AUDIT_UPDATED_EVENT = "aregoland-child-guardian-audit-updated";

/**
 * Ein Eintrag im Verlauf des Kindes: WAS ist geschehen, WANN, und WER hat
 * gehandelt. Mehr steht hier nicht — der Name zu einer Freigabe liegt auf den
 * Verwalter-Geräten.
 */
export interface ChildGuardianAuditEntry {
  /**
   * Kennung des Vorgangs, aus ihm selbst gerechnet ({@link childAuditEntryId})
   * und damit Dedupe-Schlüssel: dieselbe Handlung kommt über Live-Relay,
   * Outbox-Nachlauf und Geräte-Sync mehrfach an und steht trotzdem einmal da.
   */
  id: string;
  /** Wer gehandelt hat. Bei einer eigenen Handlung des Kindes: es selbst. */
  guardianId: string;
  /** Worum es ging (`contact_approval`, `konto`, `guardian_link`, …). */
  kategorie: string;
  /** Was geschah (`approve_contact`, `account_anchor_read`, …). */
  aktion: string;
  /** Zeitpunkt der Handlung (ISO), zugleich `updatedAt` des Topfs. */
  zeitstempel: string;
}

// ── Speicher ────────────────────────────────────────────────────────────────

export function loadChildGuardianAudit(): ChildGuardianAuditEntry[] {
  try {
    const raw = readLocal(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as ChildGuardianAuditEntry[]) : [];
  } catch {
    return [];
  }
}

function save(list: ChildGuardianAuditEntry[]): void {
  writeLocal(STORAGE_KEY, JSON.stringify(list));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CHILD_AUDIT_UPDATED_EVENT));
  }
}

/** Der Verlauf, jüngster Eintrag zuerst — so zeigt ihn die Oberfläche. */
export function loadChildGuardianAuditNewestFirst(): ChildGuardianAuditEntry[] {
  return loadChildGuardianAudit()
    .slice()
    .sort((a, b) => new Date(b.zeitstempel).getTime() - new Date(a.zeitstempel).getTime());
}

function isValidEntry(e: unknown): e is ChildGuardianAuditEntry {
  if (!e || typeof e !== "object") return false;
  const x = e as Record<string, unknown>;
  return (
    typeof x.id === "string" && !!x.id &&
    typeof x.guardianId === "string" &&
    typeof x.kategorie === "string" && !!x.kategorie &&
    typeof x.aktion === "string" && !!x.aktion &&
    typeof x.zeitstempel === "string" && Number.isFinite(new Date(x.zeitstempel).getTime())
  );
}

/**
 * Legt einen Eintrag ab (dedupe nach `id`). Gibt `true` zurück, wenn wirklich
 * etwas Neues dazukam.
 *
 * KEIN Überschreiben eines vorhandenen Eintrags: Was das Kind einmal gesehen
 * hat, darf ihm niemand umschreiben — auch nicht mit einer gültig
 * unterschriebenen Notiz, die dieselbe Kennung trägt.
 */
function insertLocal(entry: ChildGuardianAuditEntry): boolean {
  if (!isValidEntry(entry)) return false;
  const list = loadChildGuardianAudit();
  if (list.some((e) => e.id === entry.id)) return false;
  list.push({
    id: entry.id,
    guardianId: entry.guardianId,
    kategorie: entry.kategorie,
    aktion: entry.aktion,
    zeitstempel: entry.zeitstempel,
  });
  save(list);
  return true;
}

// ── Kennung eines Eintrags ──────────────────────────────────────────────────

/**
 * Die Kennung eines Vorgangs im Verlauf des Kindes — aus dem Vorgang selbst
 * gerechnet, nicht mitgeschickt.
 *
 * Warum das besser ist als eine übertragene Kennung: Sie ist damit
 * automatisch von der Unterschrift der Handlung gedeckt (jeder Teil steckt in
 * ihr) und muss nicht extra abgesichert werden. Dieselbe echte Notiz kommt über
 * Live-Relay, Outbox-Nachlauf und Geräte-Sync mehrfach an und ergibt jedes Mal
 * dieselbe Kennung — sie steht also einmal da. Und ein zurückgespieltes altes
 * Paket kann den Verlauf nicht zuwachsen lassen: gleicher Vorgang, gleiche
 * Kennung, kein neuer Eintrag.
 *
 * Der Verwalter-Verlauf vergibt seine Kennungen unabhängig davon. Die beiden
 * Verläufe werden nicht abgeglichen (siehe `guardian-audit-local.ts`), sie
 * brauchen also auch keine gemeinsamen Kennungen.
 */
export function childAuditEntryId(
  guardianId: string,
  kategorie: string,
  aktion: string,
  timestamp: string,
): string {
  return `${guardianId}|${kategorie}|${aktion}|${timestamp}`;
}

// ── Schreibseite ────────────────────────────────────────────────────────────

/**
 * Das Kind hat selbst gehandelt (heute: seinen Verwalter entfernt, ab Stufe 12).
 * Kein Zustellweg, keine Prüfung — die Handlung geschah auf diesem Gerät.
 */
export function recordOwnAuditEntry(kategorie: string, aktion: string): void {
  const me = loadIdentity()?.deviceId;
  if (!me) return;
  const zeitstempel = new Date().toISOString();
  insertAndSync({
    id: childAuditEntryId(me, kategorie, aktion, zeitstempel),
    guardianId: me,
    kategorie,
    aktion,
    zeitstempel,
  });
}

/**
 * Eine Verwalter-Handlung, deren Echtheit der Aufrufer BEREITS geprüft hat.
 *
 * Genau dafür gedacht sind die Wege, die das Kind ohnehin schon kennt: die drei
 * Freigaben und die Einstellungen kommen als eigenes, unterschriebenes Paket an
 * und werden dort gegen den Verwalter-Schlüssel geprüft, bevor sie WIRKEN. Ist
 * diese Prüfung bestanden, ist der Verlaufs-Eintrag ohne jede weitere Prüfung
 * verdient — er beschreibt dieselbe Nachricht.
 *
 * Aufrufen also NUR hinter einer bestandenen Signaturprüfung. Wer das an einer
 * ungeprüften Stelle tut, macht den Verlauf beschreibbar (**S13**).
 */
export function recordVerifiedGuardianAction(
  guardianId: string,
  kategorie: string,
  aktion: string,
  timestamp: string,
): void {
  if (!guardianId || !kategorie || !aktion) return;
  const zeitstempel = Number.isFinite(new Date(timestamp).getTime())
    ? timestamp
    : new Date().toISOString();
  insertAndSync({
    id: childAuditEntryId(guardianId, kategorie, aktion, zeitstempel),
    guardianId,
    kategorie,
    aktion,
    zeitstempel,
  });
}

function insertAndSync(entry: ChildGuardianAuditEntry): void {
  if (insertLocal(entry)) syncUpsert(POT_CHILD_AUDIT, entry);
}

/**
 * Der signierte String, der zu einer Art gehört — oder `null`, wenn diese Art
 * gar nicht als eigenes Paket reisen darf.
 *
 * `null` ist der wichtigste Rückgabewert hier: Alles, was nicht in dieser Liste
 * steht, hat einen ANDEREN Zustellweg mit eigener Prüfung
 * ({@link recordVerifiedGuardianAction}). Käme so etwas trotzdem als Notiz
 * herein, wäre das ein Versuch, an der eigentlichen Prüfung vorbeizuschreiben —
 * und es fällt heraus (**S10**: keine Antwort ist ein Nein).
 */
export function noteSignedData(childId: string, aktion: string, timestamp: string): string | null {
  switch (aktion) {
    case "removed_by_guardian":
      return childUnlinkSignedData(childId, timestamp);
    case "account_anchor_read":
    case "account_anchor_created":
      return childAccountAnchorSignedData(childId, timestamp);
    case "art20_export":
      return childExportSignedData(childId, timestamp);
    default:
      return null;
  }
}

/** 3536g: why a guardian's audit note was refused (see {@link acceptGuardianAuditNote}). */
export type AuditNoteRefusal =
  | "other-child" | "incomplete" | "bad-time" | "unknown-action"
  | "not-a-guardian" | "no-key" | "bad-signature";

/**
 * Eine hereingekommene Verlaufs-Notiz prüfen und ablegen. Liefert `true`, wenn
 * sie angenommen wurde — der Aufrufer quittiert dann dem Verwalter, damit dessen
 * Outbox sie loslässt.
 *
 * Vier Riegel, alle fail-closed (**S10**):
 *  1. Die Notiz gilt DIESEM Konto (`child_id` = eigene Kennung).
 *  2. Der Absender hatte je Verwalterschaft über dieses Konto. Nicht „ist es
 *     gerade": die Notiz über das Lösen kommt in dem Augenblick, in dem er
 *     keiner mehr ist ({@link wasEverVerwalter}).
 *  3. Der Schlüssel kommt aus `resolveKey` — derselben Auflösung, die auch die
 *     Kontakt-Freigabe nutzt (abgelegter Kontakt, gelernter Identitäts-
 *     Schlüssel, ersatzweise der mitgeschickte, wenn er sich selbst
 *     zertifiziert). Der beigelegte Schlüssel wird also NIE ungeprüft geglaubt
 *     (**S17**). Die Prüfung wird hereingereicht statt hier nachgebaut — zwei
 *     Fassungen derselben Frage laufen auseinander, und dann gilt keine.
 *  4. Die Unterschrift ist die der HANDLUNG selbst, nicht die einer Notiz. Sie
 *     belegt damit nicht bloß, dass jemand etwas behauptet, sondern dass er die
 *     Handlung autorisiert hat.
 */
export async function acceptGuardianAuditNote(
  payload: Record<string, unknown>,
  resolveKey: (guardianId: string, fallback: JsonWebKey | null) => Promise<JsonWebKey | null>,
  /**
   * 3536g: told why a note was refused — a closed set of words, no identifier.
   * Before, every refusal was a console line only: a guardian resent the same
   * notes every minute for hours (#100, #107) and no report said why the child
   * never acknowledged them.
   */
  onRefused?: (reason: AuditNoteRefusal) => void,
): Promise<boolean> {
  const refuse = (reason: AuditNoteRefusal): false => {
    try { onRefused?.(reason); } catch { /* the refusal stands either way */ }
    return false;
  };
  const str = (k: string): string => (typeof payload[k] === "string" ? (payload[k] as string) : "");
  const me = loadIdentity()?.deviceId;
  if (!me) return false;

  const childId = str("child_id");
  const guardianId = str("guardian_id");
  const kategorie = str("kategorie");
  const aktion = str("aktion");
  const timestamp = str("timestamp");
  const signature = str("signature");

  if (childId !== me) {
    console.warn("[1375h] Verlaufs-Notiz für ein anderes Konto verworfen");
    return refuse("other-child");
  }
  if (!guardianId || !kategorie || !aktion || !timestamp || !signature) {
    console.warn("[1375h] Verlaufs-Notiz unvollständig verworfen");
    return refuse("incomplete");
  }
  if (!Number.isFinite(new Date(timestamp).getTime())) {
    console.warn("[1375h] Verlaufs-Notiz mit unlesbarem Zeitpunkt verworfen");
    return refuse("bad-time");
  }
  const data = noteSignedData(me, aktion, timestamp);
  if (data === null) {
    console.warn("[1375h] Verlaufs-Notiz mit einer Art ohne eigenen Zustellweg verworfen:", aktion);
    return refuse("unknown-action");
  }
  // Riegel 2 — „ist oder war Verwalter". Beim Lösen durch den Verwalter ist er
  // in dem Moment, in dem die Notiz eintrifft, oft schon aus `getVerwalter()`
  // heraus (der `child_unlinked`-Push und die Notiz laufen unabhängig).
  // 4222c: `isMyGuardianDevice`, not `getVerwalter().includes` — the anchored
  // guardian device OR one proven to be of the same account (3329). A note
  // signed on the guardian's second device (Aras' PC or phone) was refused as
  // `not-a-guardian` on every start (#159/#162, x12) and, never acknowledged,
  // re-sent by the guardian's outbox forever. 3329h moved every other guardian
  // package to this door; this one was missed.
  if (!isMyGuardianDevice(guardianId) && !wasEverVerwalter(guardianId)) {
    console.warn("[1375h] Verlaufs-Notiz von einem Fremden verworfen");
    return refuse("not-a-guardian");
  }
  // Riegel 3 — der Schlüssel, gegen den geprüft wird, kommt aus der geteilten
  // Auflösung, nicht aus dem Paket.
  const fallback =
    payload.guardian_public_key_jwk && typeof payload.guardian_public_key_jwk === "object"
      ? (payload.guardian_public_key_jwk as JsonWebKey)
      : null;
  let jwk: JsonWebKey | null = null;
  try {
    jwk = await resolveKey(guardianId, fallback);
  } catch {
    jwk = null;
  }
  if (!jwk) {
    console.warn("[1375h] Verlaufs-Notiz: Verwalter-Schlüssel nicht auflösbar — verworfen");
    return refuse("no-key");
  }
  // Riegel 4 — die Unterschrift der Handlung.
  try {
    if (!(await verifyAnyIdentitySignature(jwk, signature, data))) {
      console.warn("[1375h] Verlaufs-Notiz mit ungültiger Unterschrift verworfen");
      return refuse("bad-signature");
    }
  } catch {
    console.warn("[1375h] Verlaufs-Notiz: Unterschrift nicht prüfbar — verworfen");
    return refuse("bad-signature");
  }

  // Auch eine schon bekannte Notiz gilt als angenommen: der Verwalter soll seine
  // Outbox loslassen können, sonst weckt er das Kind endlos für etwas, das
  // längst dasteht (836).
  insertAndSync({
    id: childAuditEntryId(guardianId, kategorie, aktion, timestamp),
    guardianId,
    kategorie,
    aktion,
    zeitstempel: timestamp,
  });
  return true;
}

/**
 * 1375r — Neu gebundene Notizen annehmen: Handlungen, die an ein VERLORENES
 * Gerät dieses Kindes gingen, weitergereicht an dieses (Ersatz-)Gerät.
 *
 * Warum es diesen zweiten Weg gibt: Eine Notiz erreicht nur das Gerät, für das
 * sie unterschrieben wurde. Hat ein Kind nur ein Gerät und geht genau das
 * verloren, käme sie nirgends an — beim Konto-Anker ist das der Regelfall
 * (1375o/1375q). Der Verwalter bindet sie darum beim Koppeln des Ersatzgeräts
 * neu, mit EINER Unterschrift über die ganze Liste.
 *
 * Dieselben vier Riegel wie bei einer frischen Notiz, mit einem Unterschied:
 * Unterschrieben ist die eigene Domäne `guardian_audit_rebind`, nicht die
 * Handlung. Der Nachweis ist damit schwächer — er belegt, dass der Verwalter es
 * SAGT, nicht dass der Server es angenommen hat. Die Begründung steht bei
 * {@link guardianAuditRebindSignedData}; kurz: eine Notiz beschreibt immer die
 * Handlung des Unterzeichners selbst, einem anderen Verwalter lässt sich nichts
 * anhängen, und „das Kind erfährt gar nichts" ist der schlechtere Fehler.
 *
 * ALLES ODER NICHTS: Die Unterschrift deckt die ganze Liste. Stimmt sie nicht,
 * kommt kein einziger Eintrag herein — sonst könnte ein Relay einzelne Einträge
 * dazuschmuggeln und der Rest bürgte für sie.
 */
export async function acceptGuardianAuditRebind(
  payload: Record<string, unknown>,
  resolveKey: (guardianId: string, fallback: JsonWebKey | null) => Promise<JsonWebKey | null>,
): Promise<boolean> {
  const str = (k: string): string => (typeof payload[k] === "string" ? (payload[k] as string) : "");
  const me = loadIdentity()?.deviceId;
  if (!me) return false;

  const childId = str("child_id");
  const guardianId = str("guardian_id");
  const signature = str("signature");
  const roh = Array.isArray(payload.entries) ? (payload.entries as unknown[]) : [];

  if (childId !== me) {
    console.warn("[1375r] Neu gebundene Notizen für ein anderes Konto verworfen");
    return false;
  }
  if (!guardianId || !signature || roh.length === 0) {
    console.warn("[1375r] Neu gebundene Notizen unvollständig verworfen");
    return false;
  }
  // Erst die Form, dann die Unterschrift: Ein Eintrag ohne lesbaren Zeitpunkt
  // würde sonst in die kanonische Liste einfließen und den Vergleich verbiegen.
  const eintraege: { kategorie: string; aktion: string; timestamp: string }[] = [];
  for (const e of roh) {
    if (!e || typeof e !== "object") return false;
    const x = e as Record<string, unknown>;
    const kategorie = typeof x.kategorie === "string" ? x.kategorie : "";
    const aktion = typeof x.aktion === "string" ? x.aktion : "";
    const timestamp = typeof x.timestamp === "string" ? x.timestamp : "";
    if (!kategorie || !aktion || !Number.isFinite(new Date(timestamp).getTime())) {
      console.warn("[1375r] Neu gebundene Notizen: unlesbarer Eintrag — ganze Liste verworfen");
      return false;
    }
    // Auch hier nur Arten, die überhaupt als eigene Notiz reisen dürfen — sonst
    // wäre dies ein zweiter Weg an der Prüfung des eigentlichen Pakets vorbei.
    if (noteSignedData(me, aktion, timestamp) === null) {
      console.warn("[1375r] Neu gebundene Notizen: Art ohne eigenen Zustellweg — verworfen:", aktion);
      return false;
    }
    eintraege.push({ kategorie, aktion, timestamp });
  }
  // 4222c: the same door as the single note — the guardian's proven second device counts.
  if (!isMyGuardianDevice(guardianId) && !wasEverVerwalter(guardianId)) {
    console.warn("[1375r] Neu gebundene Notizen von einem Fremden verworfen");
    return false;
  }
  const fallback =
    payload.guardian_public_key_jwk && typeof payload.guardian_public_key_jwk === "object"
      ? (payload.guardian_public_key_jwk as JsonWebKey)
      : null;
  let jwk: JsonWebKey | null = null;
  try {
    jwk = await resolveKey(guardianId, fallback);
  } catch {
    jwk = null;
  }
  if (!jwk) {
    console.warn("[1375r] Neu gebundene Notizen: Verwalter-Schlüssel nicht auflösbar — verworfen");
    return false;
  }
  try {
    const daten = guardianAuditRebindSignedData(me, guardianId, guardianAuditRebindListe(eintraege));
    if (!(await verifyAnyIdentitySignature(jwk, signature, daten))) {
      console.warn("[1375r] Neu gebundene Notizen mit ungültiger Unterschrift verworfen");
      return false;
    }
  } catch {
    console.warn("[1375r] Neu gebundene Notizen: Unterschrift nicht prüfbar — verworfen");
    return false;
  }

  // Der Zeitpunkt bleibt der des ECHTEN Vorgangs — daraus rechnet sich die
  // Kennung, also steht eine neu gebundene Notiz neben einer frisch
  // zugestellten nicht doppelt.
  for (const e of eintraege) {
    insertAndSync({
      id: childAuditEntryId(guardianId, e.kategorie, e.aktion, e.timestamp),
      guardianId,
      kategorie: e.kategorie,
      aktion: e.aktion,
      zeitstempel: e.timestamp,
    });
  }
  return true;
}

// ── Registrierung am Verteiler ──────────────────────────────────────────────

let wired = false;

/**
 * Insert-only-Topf: Einträge werden nie geändert und nie gelöscht. `accept`
 * lässt nur wohlgeformte Einträge herein — ein eigenes Gerät ist zwar
 * vertrauenswürdig, aber ein kaputter Eintrag würde die ganze Liste
 * unbrauchbar machen (`new Date(undefined)` beim Sortieren).
 */
export function initChildGuardianAuditSync(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<ChildGuardianAuditEntry>({
    pot: POT_CHILD_AUDIT,
    storageKey: STORAGE_KEY,
    idOf: (e) => String(e.id ?? ""),
    updatedAtOf: (e) => e.zeitstempel ?? "",
    changeEvents: [CHILD_AUDIT_UPDATED_EVENT],
    accept: (e) => isValidEntry(e),
  });
}
