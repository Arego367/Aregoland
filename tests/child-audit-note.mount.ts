/**
 * Test-Helfer zu `child-audit-note.spec.ts` (Deckblatt 1375h).
 *
 * Fährt die ECHTE Empfangsseite des Kind-Verlaufs im Browser:
 * `acceptGuardianAuditNote` aus `@/app/lib/child-guardian-audit`, mit echten
 * Schlüsseln und echter Signaturprüfung. Kein Nachbau — nachgebaute Krypto
 * prüft am Ende nur sich selbst.
 *
 * WARUM ES DIESEN LAUF GIBT: Der Verlauf des Kindes ist die einzige Stelle, an
 * der ein Kind sieht, was Verwalter an seinem Konto getan haben. Er kommt über
 * den offenen Inbox-Relay, und der authentifiziert seinen Absender nicht — jeder
 * kann einem Kind-Gerät ein Paket schicken. Ein Verlauf, in den Fremde schreiben
 * können, ist schlimmer als keiner: er sieht vollständig aus und ist es nicht.
 * Die Anzeige-Läufe (`child-audit-entries.spec.ts`) merken davon nichts, sie
 * schieben den Verlauf fertig unter.
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen auf.
 */
import { generateIdentityKeyPair, exportKeyPairAsJWK, signData } from '@/app/auth/crypto';
import {
  acceptGuardianAuditNote,
  loadChildGuardianAudit,
} from '@/app/lib/child-guardian-audit';
import {
  childUnlinkSignedData,
  childAccountAnchorSignedData,
  contactApprovalSignedData,
} from '@/app/lib/guardian-grant-signing';

interface Partei {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}

/**
 * Die Kennung wird aus dem Schluessel GERECHNET, nicht ausgedacht. In Aregoland
 * ist eine Geraete-Kennung der Fingerabdruck ihres Schluessels (329a) — und
 * genau daran haengt der Riegel, den dieser Lauf misst: ein beigelegter
 * Schluessel gilt nur, wenn er sich selbst zertifiziert. Mit erfundenen
 * Kennungen fiele JEDE Notiz durch, auch die echte, und der Lauf waere gruen,
 * ohne etwas zu pruefen.
 */
async function machePartei(): Promise<Partei> {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const { deriveDeviceIdFromJwk } = await import('@/app/auth/crypto');
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

let kind: Partei | null = null;
let verwalter: Partei | null = null;
let fremder: Partei | null = null;

/**
 * Setzt ein Kind-Konto mit einem Verwalter auf. `guardians_seen` wird über den
 * echten Weg gefüllt (`setKindStatus`), damit der Lauf nicht an einer
 * handgeschriebenen Speicher-Form hängt, die morgen anders aussieht.
 */
export async function aufbauen(): Promise<void> {
  localStorage.removeItem('aregoland_child_guardian_audit');
  localStorage.removeItem('aregoland_identity');
  kind = await machePartei();
  verwalter = await machePartei();
  fremder = await machePartei();

  const identity = await import('@/app/auth/identity');
  localStorage.setItem(
    'aregoland_identity',
    JSON.stringify({
      deviceId: kind.deviceId,
      displayName: 'Kind',
      publicKeyJwk: kind.publicKeyJwk,
      privateKeyJwk: kind.privateKeyJwk,
      createdAt: '2026-01-01T08:00:00.000Z',
      keyType: 'jwk',
    }),
  );
  identity.setKindStatus(verwalter.deviceId);
}

/** Der Schlüssel-Auflöser, den die App der Empfangsseite mitgibt: nimmt einen
 *  beigelegten Schlüssel nur, wenn er sich selbst zertifiziert. Hier absichtlich
 *  ohne abgelegte Kontakte — so misst der Lauf genau diesen Riegel. */
async function aufloesen(guardianId: string, fallback: JsonWebKey | null): Promise<JsonWebKey | null> {
  if (!fallback) return null;
  const { isKeySelfCertifying } = await import('@/app/lib/learned-identity-keys');
  return (await isKeySelfCertifying(guardianId, fallback)) ? fallback : null;
}

export interface NotizWunsch {
  /** Wer unterschreibt. */
  signer?: 'verwalter' | 'fremder';
  /** Was im Feld `guardian_id` steht (Standard: der Unterzeichner). */
  guardianId?: string;
  kategorie?: string;
  aktion?: string;
  /** Für wen die Notiz gilt (Standard: dieses Kind). */
  childId?: string;
  /** Unterschrift kaputtmachen. */
  signaturVerbiegen?: boolean;
  /** Schlüssel weglassen. */
  ohneSchluessel?: boolean;
  /**
   * Über den String einer ANDEREN Art unterschreiben, als die Notiz behauptet.
   * Das ist der Umetikettier-Angriff: eine ECHTE Unterschrift des Verwalters
   * hernehmen und sie als eine andere Handlung ausgeben.
   */
  signAls?: string;
  timestamp?: string;
}

/** Baut eine Notiz und reicht sie der ECHTEN Empfangsseite. Liefert `{ok, anzahl}`. */
export async function notizEinreichen(w: NotizWunsch = {}): Promise<{ ok: boolean; anzahl: number }> {
  if (!kind || !verwalter || !fremder) throw new Error('aufbauen() zuerst rufen');
  const signerPartei = w.signer === 'fremder' ? fremder : verwalter;
  const guardianId = w.guardianId ?? signerPartei.deviceId;
  const childId = w.childId ?? kind.deviceId;
  const kategorie = w.kategorie ?? 'guardian_link';
  const aktion = w.aktion ?? 'removed_by_guardian';
  const timestamp = w.timestamp ?? '2026-08-20T10:00:00.000Z';

  // Der signierte String ist der der HANDLUNG — genau wie in der App.
  const signAktion = w.signAls ?? aktion;
  const daten =
    signAktion === 'removed_by_guardian'
      ? childUnlinkSignedData(childId, timestamp)
      : signAktion === 'account_anchor_read' || signAktion === 'account_anchor_created'
        ? childAccountAnchorSignedData(childId, timestamp)
        : signAktion === 'approve_contact'
          ? contactApprovalSignedData(childId, 'irgendwer', timestamp, '')
          : childUnlinkSignedData(childId, timestamp);

  let signature = await signData({ privateKeyJwk: signerPartei.privateKeyJwk }, daten);
  if (w.signaturVerbiegen) {
    // Ein Zeichen im Base64 tauschen — bleibt lesbar, prüft aber nicht mehr.
    const c = signature[5] === 'A' ? 'B' : 'A';
    signature = signature.slice(0, 5) + c + signature.slice(6);
  }

  const ok = await acceptGuardianAuditNote(
    {
      type: 'guardian_audit_note',
      child_id: childId,
      guardian_id: guardianId,
      kategorie,
      aktion,
      timestamp,
      signature,
      ...(w.ohneSchluessel ? {} : { guardian_public_key_jwk: signerPartei.publicKeyJwk }),
    },
    aufloesen,
  );
  return { ok, anzahl: loadChildGuardianAudit().length };
}

/** Wie viele Einträge stehen im Verlauf? */
export function anzahl(): number {
  return loadChildGuardianAudit().length;
}

/** Der Verwalter wird entfernt — er ist danach keiner mehr, war es aber. */
export async function verwalterEntfernen(): Promise<void> {
  const identity = await import('@/app/auth/identity');
  if (verwalter) identity.removeVerwalter(verwalter.deviceId);
}
