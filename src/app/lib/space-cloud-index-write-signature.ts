/**
 * Aregoland — Schreib-Nachweis für den Haus-Wolke-Index (Aufgabe 1051b, Card
 * „Wolke-Index lokal").
 *
 * PROBLEM: 944b hat das LÖSCHEN im Wolke-Index an einen unterschriebenen Nachweis
 * gebunden — das SCHREIBEN blieb ungeprüft. Ein `add`/`update` (und jede Zeile in
 * einem Schnappschuss) wurde per Last-Write-Wins übernommen, ohne zu fragen, wer
 * den Datensatz eigentlich gemacht hat. Jedes Mitglied konnte damit in der
 * Haus-Wolke Einträge anlegen oder bestehende überschreiben — Name und
 * Speicher-Ort einer fremden Datei umbiegen genügte ein neuerer Zeitstempel.
 *
 * VERFAHREN: KEIN zweites Verfahren, sondern dasselbe wie beim Lösch-Nachweis
 * (944b) und bei Rollen- (863) und Raum-Rechte-Nachweis (898) — die
 * Konto-Schlüssel-Kette aus 834 (`verifyAccountKeyChain`). Der Schreibende
 * unterschreibt WAS er schreibt; jeder Empfänger prüft die Unterschrift
 * eigenständig und entscheidet danach mit seinem EIGENEN Wissen, ob dieser
 * Unterzeichner dort hochladen durfte (`mayDeviceWriteIndexRecord` in
 * `space-room-cloud.ts` — dieselbe Staffel wie beim Löschen, nur mit dem Häkchen
 * „hochladen").
 *
 * DER NACHWEIS HÄNGT AM DATENSATZ, NICHT AN DER NACHRICHT. Ein Schnappschuss
 * trägt FREMDE Datensätze weiter (genau das ist sein Zweck: der Catch-up eines
 * Beitretenden). Der Nachweis reist darum als Feld `writeProof` IM Datensatz mit
 * und wird gegen seinen Urheber geprüft — nicht gegen den Überbringer. Er liegt
 * beim Empfänger im selben Topf wie der Datensatz und reist von dort weiter.
 *
 * WAS UNTERSCHRIEBEN WIRD, IST DER GANZE DATENSATZ (kanonisch serialisiert, ohne
 * das Nachweis-Feld selbst). Nur so ist er an seinen INHALT gebunden: eine
 * Unterschrift über bloss Haus+Id liesse sich von einem echten Datensatz
 * abschreiben und mit verbogenem Namen/Speicher-Ort weiterreichen — also genau
 * der Angriff, um den es hier geht.
 *
 * KEIN `room_id` IM NACHWEIS (Unterschied zu 944b). Beim Löschen ist der Eintrag
 * weg, darum darf der Nachweis den Bereich behaupten. Hier liegt der Eintrag vor:
 * sein Eltern-Zeiger (`folderId`/`parentFolderId`/`fileId`) ist selbst
 * unterschrieben, der Empfänger löst den Bereich also aus dem Datensatz auf. Eine
 * zusätzliche Behauptung wäre nur ein Weg am Raum-Gate vorbei.
 */

import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { loadIdentity } from "@/app/auth/identity";
import type { SpaceIndexKind, SpaceIndexRecord } from "@/app/lib/space-cloud-index-sync";

/**
 * Toleranz gegen Uhren-Versatz für ein `updatedAt` aus der ZUKUNFT — wie beim
 * Lösch-Nachweis. Ein vorausdatierter Datensatz gewinnt sonst dauerhaft jeden
 * LWW-Vergleich (niemand kann ihn mehr überschreiben) und hebelt jede spätere
 * berechtigte Löschung aus (die Lösch-Notiz wäre älter als der Eintrag). Kappen
 * geht nicht — das bräche die Unterschrift —, also wird er verworfen.
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Feldname des Nachweises IM Datensatz — aus der kanonischen Form ausgenommen. */
export const WRITE_PROOF_FIELD = "writeProof";

/**
 * Selbst-tragender Nachweis über GENAU einen Datensatz des Wolke-Index. Reist als
 * Feld `writeProof` im Datensatz mit (Push wie Schnappschuss) und bleibt dort
 * liegen, damit der Empfänger den Datensatz später selbst weiterreichen kann.
 */
export interface SpaceIndexWriteProof {
  v: 1;
  space_id: string;
  record_kind: SpaceIndexKind;
  record_id: string;
  /** Geräte-Id des Urhebers (hasht self-zertifizierend auf seinen Schlüssel). */
  signer_id: string;
  signer_identity_public_key_jwk: JsonWebKey;
  signer_account_key_jwk: JsonWebKey;
  signer_account_key_cert: string;
  account_signature: string;
}

/**
 * Kanonische Serialisierung eines Werts: Objekt-Schlüssel SORTIERT, `undefined`
 * weggelassen, das Nachweis-Feld ausgenommen. Sortiert statt Einfüge-Reihenfolge,
 * weil derselbe Datensatz auf dem Weg über Speicher, Draht und `{...rec, ...patch}`
 * seine Schlüssel-Reihenfolge ändern kann — die Unterschrift darf daran nicht
 * hängen (Lehre aus 925: die kanonische Form muss die Normalisierung überstehen).
 * Unbekannte Felder wandern MIT in die Form: ein später hinzukommendes Feld ist
 * damit automatisch mit unterschrieben.
 */
export function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalValue).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const parts = Object.keys(obj)
    .filter((k) => k !== WRITE_PROOF_FIELD && obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalValue(obj[k])}`);
  return `{${parts.join(",")}}`;
}

/**
 * Kanonischer Signier-String (an EINER Stelle definiert). Bindet Haus, Record-Art,
 * Record-Id, den Unterzeichner und den GANZEN Datensatz. Eigenes Präfix —
 * verschieden von Lösch-, Rollen- und Raum-Rechte-Nachweis, damit sich keine
 * Unterschrift aus dem einen Verfahren ins andere umdeuten lässt
 * (Cross-Protocol-Schutz).
 */
export function spaceIndexWriteCanonical(
  p: Pick<SpaceIndexWriteProof, "space_id" | "record_kind" | "record_id" | "signer_id">,
  record: SpaceIndexRecord,
): string {
  return `space-cloud-index-write|${p.space_id}|${p.record_kind}|${p.record_id}|${p.signer_id}|${canonicalValue(record)}`;
}

/**
 * Stellt einen Schreib-Nachweis über den eigenen Konto-Schlüssel aus. Liefert
 * `null`, wenn nicht unterschrieben werden kann (kein Konto-Schlüssel, keine
 * Beglaubigung) — der Datensatz wird dann trotzdem LOKAL gespeichert, aber kein
 * aktuelles Mitglied nimmt ihn an: er bleibt lokal, bis dieses Gerät wieder
 * unterschreibt (`backfillOwnWriteProofs`). Der Index meldet das
 * (`SPACE_INDEX_UNSIGNED_EVENT`), statt es zu verschweigen.
 *
 * `allowTouch` bleibt aus — wie beim Lösch-Nachweis: eine Datei anlegen oder
 * umbenennen ist eine gewöhnliche Bedien-Aktion und soll kein
 * Fingerabdruck-Fenster aufziehen. Auf einem Fingerabdruck-Konto ohne bereits
 * vorhandene Beglaubigung entsteht darum kein Nachweis (die Beglaubigung holt
 * sich das Gerät bei der nächsten bewussten Konto-Aktion; danach unterschreibt
 * der Konto-Schlüssel touch-frei).
 */
export async function createSpaceIndexWriteProof(args: {
  kind: SpaceIndexKind;
  record: SpaceIndexRecord;
  allowTouch?: boolean;
}): Promise<SpaceIndexWriteProof | null> {
  const identity = loadIdentity();
  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!identity?.deviceId || !identity.publicKeyJwk || !accountKeyJwk) return null;
  const rec = args.record;
  if (!rec?.spaceId || !rec.id || !args.kind) return null;
  if (!rec.updatedAt || !Number.isFinite(Date.parse(rec.updatedAt))) return null;
  const cert = await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false });
  if (!cert) return null;
  const base = {
    space_id: rec.spaceId,
    record_kind: args.kind,
    record_id: rec.id,
    signer_id: identity.deviceId,
  };
  const account_signature = await signWithAccountKey(spaceIndexWriteCanonical(base, rec));
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    signer_identity_public_key_jwk: identity.publicKeyJwk,
    signer_account_key_jwk: accountKeyJwk,
    signer_account_key_cert: cert,
    account_signature,
  };
}

/**
 * Empfänger-Prüfung: Form, Bindung an Haus/Art/Id des Datensatzes, die
 * Zukunfts-Grenze am `updatedAt` und die volle Konto-Schlüssel-Kette über den
 * GANZEN Datensatz. Sagt NUR, dass `signer_id` genau diesen Datensatz so
 * ausgestellt hat — ob dieses Gerät dort schreiben DARF, entscheidet der Aufrufer
 * mit seiner eigenen Rechte-Lage (`mayDeviceWriteIndexRecord`).
 */
export async function verifySpaceIndexWriteProof(
  record: SpaceIndexRecord | null | undefined,
  expected: {
    spaceId: string;
    kind: SpaceIndexKind;
    /** „Jetzt" für die Zukunfts-Grenze; Default `Date.now()`. */
    now?: number;
  },
): Promise<SpaceIndexWriteProof | null> {
  const rec = record as (SpaceIndexRecord & { writeProof?: SpaceIndexWriteProof }) | null | undefined;
  if (!rec || typeof rec !== "object") return null;
  const p = rec.writeProof;
  if (!p || typeof p !== "object" || p.v !== 1) return null;
  if (p.space_id !== expected.spaceId || rec.spaceId !== expected.spaceId) return null;
  if (p.record_kind !== expected.kind) return null;
  if (typeof p.record_id !== "string" || p.record_id !== rec.id) return null;
  if (typeof p.signer_id !== "string" || !p.signer_id) return null;
  if (typeof rec.updatedAt !== "string") return null;
  const at = Date.parse(rec.updatedAt);
  if (!Number.isFinite(at)) return null;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (at > now + FUTURE_TOLERANCE_MS) return null;
  const okChain = await verifyStoredAccountKeyChain({
    senderDeviceId: p.signer_id,
    identityPublicKeyJwk: p.signer_identity_public_key_jwk,
    accountKeyJwk: p.signer_account_key_jwk,
    accountKeyCert: p.signer_account_key_cert,
    payload: spaceIndexWriteCanonical(p, rec),
    accountSignature: p.account_signature,
  });
  return okChain ? p : null;
}
