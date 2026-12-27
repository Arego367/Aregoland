/**
 * Fern-Stilllegung — ein eigenes Gerät aus der Ferne aus dem Verkehr ziehen
 * (Aufgabe 1159).
 *
 * Aras (1108c): „Ich würde auch gerne von meinem einem Gerät mein anderes
 * versperren können, was ist wenn ich das da offen irgendwo gelassen habe und
 * jetzt fummelt da jemand einfach dran?"
 *
 * ── Was das ist, und was es NICHT ist ────────────────────────────────────────
 * Das Gerät wird **stillgelegt, nicht entfernt**: es bleibt im Konto, behält
 * seine Daten, seine Kopplung und sein Konto-Geheimnis. Es tut nur nichts mehr,
 * bis jemand DAVOR steht und es wieder in Betrieb nimmt. Der Widerruf
 * (`device-revocation.ts`) ist die andere Sache: er wirft das Gerät aus dem
 * Konto, die verbleibenden Geräte lösen das Konto-Geheimnis ab, und zurück
 * kommt es nur über eine neue Kopplung. Wer sein Gerät nur kurz zumachen will,
 * hatte bis hierher nichts als diesen großen Hammer.
 *
 * ── Aufgesperrt wird NUR vor Ort, und NUR mit dem EUDI-Nachweis ──────────────
 * Aras (1108h): „Solche Entsperrung solle dann nur mit EUDI gehen, das wars
 * dann." Genau eine Tür — das Entsperr-Geheimnis (`unlock-secret.ts`) öffnet
 * diese Sperre nicht, auch nicht als Rückfallweg. Ein Aufheben aus der Ferne
 * gibt es nicht: es müsste ein Loch in den Netz-Riegel bohren, und das ist die
 * heikelste Stelle des ganzen Riegels.
 *
 * ── WELCHER Wert der EUDI-Nachweis ist (entschieden in 1159, Grundlage 1056a) ─
 * Es kamen zwei in Frage, und die Bestandsaufnahme aus 1056a hat sie
 * auseinandersortiert:
 *  • der `eudi_hash` — der ÖFFENTLICHE Konto-Anker. Er geht im Klartext an
 *    `/eudi/register` und liegt dauerhaft in `user_auth.eudi_hash` und
 *    `eudi_identity_link.eudi_hash`. Der Server kennt ihn also. Ein Wert, den
 *    der Server kennt, darf keine Sperre aufmachen — genau dieser Fehler war
 *    1061 schon einmal fällig.
 *  • der Nachweis aus `eudi-recovery.ts` (`aregoland_eudi_recovery_proof`) —
 *    das Geheimnis des MENSCHEN, aus dem sich die Konto-Rettung ableitet. Er
 *    erreicht den Server nie; hinaus geht nur die PBKDF2/HKDF-Ableitung.
 * 1056a nennt ihn wörtlich „die Bauform, die auch der Sperrbildschirm bräuchte".
 * Also dieser. Ab ~2027 liefert ihn die Wallet statt der Selbstauskunft — hier
 * ändert sich dann nichts, es wechselt nur die Quelle des Werts.
 *
 * ── Since 5356cr: the recovery key, no longer the EUDI proof ──────────────────
 * A suspension is issued only by an account with a recovery key (record v:2,
 * 5356aw): the flag carries the key's fingerprint, marked `v2` in the signed
 * string, and the target opens with the 7 words or the key's QR code
 * (`AccountLockedModal`). The EUDI part below is how flags issued before this
 * still open — the target keeps comparing those as before.
 *
 * ── Warum der Fingerabdruck IM Flag reist (und nicht auf dem Ziel liegt) ─────
 * Das Ziel-Gerät hat den Nachweis meistens gar nicht: er entsteht beim
 * Einrichten der Konto-Rettung auf EINEM Gerät und reist bewusst NICHT zu den
 * anderen (er öffnet den Tresor, in dem das Konto-Geheimnis liegt — er darf
 * darum nirgends hin, wo dieser Tresor auch liegt, erst recht nicht aufs Nest).
 * Verglichen das Ziel gegen einen lokal fehlenden Wert, wäre jede Stilllegung
 * ein endgültiger Ziegelstein.
 *
 * Darum trägt das signierte Flag den **Fingerabdruck** des Nachweises mit
 * (`eudiProofFingerprint`, reines SHA-256 über 120 Bit Zufall — daraus rechnet
 * niemand den Nachweis zurück, und er taugt bewusst nicht als Nest-Marke, die
 * geht durch PBKDF2). Das Ziel legt ihn beim Sperren neben den Riegel und
 * vergleicht später **rein lokal**. Folge: der Weg zurück braucht kein Netz,
 * kein Roster und keinen Server — nur den Menschen mit seinem Nachweis. Und es
 * ist immer GENAU der Wert, den der Aussteller im Dialog angezeigt hat.
 *
 * ── Warum ein EIGENER Briefkasten (nicht `device_revocation` mitbenutzen) ────
 * Die Flag-Ablage im Server ist ein Ein-Weg-Schalter pro Ziel
 * (`ON CONFLICT(target_device_id) DO UPDATE`). Lägen Stilllegung und Widerruf
 * in derselben Zeile, überschriebe die eine die andere: eine nach dem Widerruf
 * abgesetzte Stilllegung machte aus „aus dem Konto geworfen" ein „kurz
 * zugemacht", das der Halter selbst wieder aufsperrt. Zwei Tabellen können sich
 * nicht gegenseitig auslöschen. Welches der beiden Flags schwerer wiegt,
 * entscheidet allein das Ziel-Gerät: der Widerruf wird zuerst geprüft und
 * gewinnt (siehe `maybeCheckSuspension`).
 *
 * ── Sicherheit: identisch zum Widerruf ───────────────────────────────────────
 * Der Server ist blinder Briefkasten. Er hält Flag + Signatur, sonst nichts,
 * und kann nichts erzwingen: das Ziel verifiziert die Signatur AUSSCHLIESSLICH
 * gegen sein lokales, P2P-aufgebautes Konto-Geräte-Roster (`account-devices.ts`)
 * — nie gegen einen vom Server gelieferten Schlüssel. Server schweigt / liefert
 * Müll / liefert einen fremden Schlüssel → keine Sperre. Unsicherheit sperrt nie
 * (S10).
 *
 * Speicher (localStorage):
 *   aregoland_device_suspension_seen = ISO-Zeit der zuletzt aufgesperrten
 *   Stilllegung. Ohne diesen Merker liefe das Gerät nach dem Aufsperren beim
 *   nächsten Kontakt in dasselbe, noch liegende Flag und schlösse sich wieder.
 */

import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountRoster } from "@/app/lib/account-devices";
import { isDeviceLocked, lockDevice } from "@/app/auth/device-lock";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { recordContact } from "@/app/auth/security-lock";
import { lockFilingOf, postFlagCheck, type LockFiling } from "@/app/auth/device-revocation";
import { getAccountProofRecord, suspensionFingerprintVerdict } from "@/app/auth/account-proof-fp";

/** Merker: bis zu welchem Stand eine Stilllegung hier schon aufgesperrt wurde. */
export const SUSPENSION_SEEN_KEY = localKey("aregoland_device_suspension_seen", {
  stays: "device",
  why: "Merkt, dass DIESES Gerät die Stilllegung schon aufgesperrt hat.",
});

/**
 * Kanonische, signierte Zeichenkette einer Stilllegung. Bindet Ziel, Aussteller,
 * Zeitpunkt UND den Nachweis-Fingerabdruck fest zusammen: so kann die Signatur
 * weder auf ein anderes Gerät umgehängt noch mit einer anderen signierten
 * Operation verwechselt werden — und der Fingerabdruck ist mitgedeckt, ein
 * Server kann ihn also nicht gegen einen eigenen tauschen und damit die Tür
 * übernehmen. Eigene Domäne `device-suspend`, damit eine Widerruf-Signatur hier
 * nie durchgeht (und umgekehrt).
 */
function suspensionData(
  targetDeviceId: string,
  issuerDeviceId: string,
  issuedAt: string,
  proofFingerprint: string,
  proofV: 1 | 2 = 1,
): string {
  // 5356aw: a fingerprint v:2 (the recovery key's) is marked `v2` at the end,
  // so the server cannot pass one off as the other.
  return `${targetDeviceId}device-suspend${issuerDeviceId}${issuedAt}${proofFingerprint}${proofV === 2 ? "v2" : ""}`;
}

/**
 * AUSSTELLER-Seite: legt ein anderes eigenes Gerät still.
 *
 * 5356cr: only with the account's recovery key (record v:2). The flag carries
 * the key's fingerprint, which every device holds in its record; the target
 * opens with that key, typed or scanned. Nothing to show or write down here.
 * An account without a key gets `refused` — the caller does not offer the row.
 *
 * Sagt, was aus dem Flag wurde (`LockFiling`, 6931). Anders als beim
 * Widerruf ist das hier KEIN „Bemühen": die Stilllegung besteht ausschließlich
 * aus diesem Flag (es rotiert kein Geheimnis, es wird nichts abgelöst). Kommt es
 * nicht durch, ist nichts passiert — und der Aufrufer muss das sagen, statt eine
 * Wirkung zu behaupten, die es nicht gibt (S6/S7).
 *
 * Hinweis: bei Hardware-Schlüssel-Konten verlangt `signData` einen bewussten
 * Biometrie-Touch — passt, „mein Gerät stilllegen" ist eine bewusste Aktion.
 */
export async function reportDeviceSuspended(targetDeviceId: string): Promise<LockFiling> {
  const identity = loadIdentity();
  if (!identity || !identity.publicKeyJwk || !targetDeviceId) return "refused";
  // Ein Gerät legt sich nie über diesen Pfad selbst still — dafür gibt es den
  // Notknopf vor Ort (2.7.6), der ohne Netz und ohne Server auskommt.
  if (targetDeviceId === identity.deviceId) return "refused";
  const rec = getAccountProofRecord();
  if (!rec || rec.v !== 2) return "refused";

  const issuedAt = new Date().toISOString();
  const fingerprint = rec.fp;
  const proofV = 2 as const;
  let signature: string;
  try {
    signature = await signData(
      getSigningKey(identity),
      suspensionData(targetDeviceId, identity.deviceId, issuedAt, fingerprint, proofV),
    );
  } catch {
    return "unsigned";
  }

  try {
    const resp = await fetch("/identity/suspend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_device_id: targetDeviceId,
        issuer_device_id: identity.deviceId,
        action: "suspend",
        issued_at: issuedAt,
        proof_fingerprint: fingerprint,
        proof_v: proofV,
        signature,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    return await lockFilingOf(resp);
  } catch {
    return "offline";
  }
}

// Drossel wie beim Widerruf: die Aufrufer feuern an mehreren natürlichen
// Kontakt-Stellen (onopen, presence_update, Vordergrund).
let lastCheckAt = 0;
const CHECK_THROTTLE_MS = 15_000;
/** 2943 C12: even a forced check waits this long after the previous one. */
const FORCED_CHECK_MIN_GAP_MS = 3_000;
/** 2943 C12a: the one pending trailing forced check (null when none). */
let trailingForcedSuspensionCheck: ReturnType<typeof setTimeout> | null = null;

interface SuspensionFlag {
  target_device_id: unknown;
  issuer_device_id: unknown;
  action: unknown;
  issued_at: unknown;
  proof_fingerprint: unknown;
  signature: unknown;
  /** 5356aw: 2 = the recovery key's fingerprint v:2; missing or 1 = the proof's. */
  proof_v?: unknown;
}

/** Zeitstempel als Zahl — unlesbare Werte gelten als „unendlich alt". */
function stampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Wurde diese Stilllegung hier schon aufgesperrt? Verglichen wird über die
 * Ausstellungs-Zeit: alles bis einschließlich des gemerkten Stands ist erledigt,
 * eine SPÄTERE Stilllegung greift wieder.
 */
function alreadyLifted(issuedAt: string): boolean {
  try {
    const seen = localStorage.getItem(SUSPENSION_SEEN_KEY);
    if (!seen) return false;
    return stampMs(issuedAt) <= stampMs(seen);
  } catch {
    return false;
  }
}

/**
 * Merkt, dass die aktuell liegende Stilllegung aufgesperrt wurde. Ohne das
 * schlösse sich das Gerät beim nächsten Kontakt sofort wieder — das Flag liegt
 * ja noch im Briefkasten, und aufheben kann es aus der Ferne niemand.
 *
 * MUSS lokal wirken (kein Netz): genau das ist der Weg zurück auf einem Gerät,
 * dessen Netz-Riegel bis zu diesem Moment alles zuhält.
 */
export function markSuspensionLifted(issuedAt: string): void {
  // Ein leerer oder unlesbarer Stempel taugt nicht als Merker: `alreadyLifted`
  // liest ihn später als „nichts gemerkt" (leer) bzw. als Zeitpunkt Null, und
  // das Gerät liefe beim nächsten Kontakt in dasselbe Flag zurück. Lieber gar
  // nichts schreiben — hereinkommen kann so ein Flag ohnehin nicht mehr
  // (`maybeCheckSuspension` weist es ab).
  if (!stampMs(issuedAt)) return;
  try {
    const prev = readLocal(SUSPENSION_SEEN_KEY) ?? "";
    // Nie zurückdrehen: ein älterer Stempel würde ein schon erledigtes Flag
    // wieder scharf machen.
    if (stampMs(issuedAt) >= stampMs(prev)) {
      writeLocal(SUSPENSION_SEEN_KEY, issuedAt);
    }
  } catch {
    // Quota o.ä. — dann greift wenigstens diese Sitzung; beim nächsten Kontakt
    // legt sich das Gerät erneut still. Unangenehm, aber nicht unsicher.
  }
}

/**
 * Räumt das aufgesperrte Flag im Briefkasten weg — reines Bemühen, nach dem
 * Aufsperren, mit offenem Netz-Riegel. Das Aufsperren hängt NICHT daran: der
 * lokale Merker oben ist der wirksame Teil, dieser Aufruf hält nur den Server
 * sauber (er soll nichts länger halten als nötig).
 *
 * Nur das Gerät SELBST kann sein Flag wegräumen (der Server verlangt dessen
 * Signatur). Das gibt niemandem Macht: ein Gerät, das seine Sperre ignorieren
 * wollte, müsste sie gar nicht erst anwenden — durchgesetzt wird sie ohnehin nur
 * auf ihm selbst.
 */
export async function clearOwnSuspensionFlag(): Promise<void> {
  const identity = loadIdentity();
  if (!identity || !identity.publicKeyJwk) return;
  const issuedAt = new Date().toISOString();
  try {
    const signature = await signData(
      getSigningKey(identity),
      `${identity.deviceId}device-suspend-clear${issuedAt}`,
    );
    await fetch("/identity/suspension-clear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: identity.deviceId,
        issued_at: issuedAt,
        signature,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
  } catch {
    // Netz weg, Server stumm, Signatur abgelehnt — alles egal. Der Merker liegt.
  }
}

/**
 * ZIEL-Seite: prüft, ob für DIESES Gerät eine gültige Stilllegung hinterlegt
 * ist, und legt sich bei positivem, verifiziertem Signal selbst still.
 *
 * Gedrosselt; `force` (Server-Live-Anstoß `device_suspended`) umgeht die
 * Drossel. Jeder Zweifel — kein Flag, unbekannter Aussteller, ungültige
 * Signatur, fehlender Fingerabdruck, Server stumm — endet OHNE Sperre.
 *
 * REIHENFOLGE gegenüber dem Widerruf: Der Aufrufer prüft den Widerruf ZUERST
 * (`use-device-revocation-watch`, `use-inbox-listener`). Sperrt der schon, steht
 * hier `isDeviceLocked()` und wir tun nichts mehr — „aus dem Konto geworfen"
 * darf nie zu „kurz zugemacht" verwässert werden. Umgekehrt gilt dasselbe von
 * selbst: solange die Stilllegung steht, hält der Netz-Riegel alles zu; sperrt
 * der Mensch auf, wird beim nächsten Kontakt der Widerruf geholt und greift.
 */
export async function maybeCheckSuspension(opts?: { force?: boolean }): Promise<void> {
  const now = Date.now();
  if (!opts?.force && now - lastCheckAt < CHECK_THROTTLE_MS) return;
  // 2943 C12: a forced check (wire nudge) still keeps a short floor.
  if (opts?.force && now - lastCheckAt < FORCED_CHECK_MIN_GAP_MS) {
    // 2943 C12a: one trailing run, so a genuine nudge inside the window is not
    // lost (same pattern as `onDeviceHoldChanged`, device-hold.ts).
    if (!trailingForcedSuspensionCheck) {
      trailingForcedSuspensionCheck = setTimeout(() => {
        trailingForcedSuspensionCheck = null;
        void maybeCheckSuspension({ force: true });
      }, FORCED_CHECK_MIN_GAP_MS - (now - lastCheckAt));
    }
    return;
  }
  lastCheckAt = now;

  const identity = loadIdentity();
  if (!identity) return;
  // Schon gesperrt (egal aus welchem Grund) → nichts zu tun. Der Netz-Riegel
  // wiese die Anfrage ohnehin ab.
  if (isDeviceLocked()) return;

  // 2941e: Das Flag bekommt nur das Gerät selbst — es trägt Aussteller-ID und
  // Nachweis-Fingerabdruck. Derselbe Ausweis wie beim Widerruf (`postFlagCheck`);
  // ohne Nachweis bleibt die Drossel offen und der Wächter fragt erneut.
  let flag: SuspensionFlag | null = null;
  try {
    const resp = await postFlagCheck("/identity/suspension-check", identity, "device-suspension-check");
    if (!resp) { lastCheckAt = 0; return; }
    if (!resp.ok) return; // Server-Fehler → nie sperren.
    // 1301d: DER KONTAKT-STEMPEL DER VERLUST-SPERRE (574f, Schalter 2) — hier,
    // weil der Server GEANTWORTET hat. Das ist der Unterschied zu vorher: bis
    // 1301d stempelte der `presence_update`-Zweig, und dieser Rahmen kommt über
    // den offenen Inbox-Relay — ein Fremder, der die Geraete-Kennung kennt,
    // stempelte damit ohne jeden Server-Kontakt. Hier liegt eine echte
    // HTTPS-Antwort auf UNSERE Anfrage vor; ein Fremder kann die Pruefung zwar
    // ausloesen, aber dann ist der Kontakt auch wirklich passiert und der
    // Stempel sagt die Wahrheit (**P16**).
    //
    // An dieser Stelle und nicht weiter unten: geantwortet hat der Server schon,
    // ob ein Flag vorliegt oder nicht. Der Normalfall ist „kein Flag", und der
    // faellt wenige Zeilen tiefer heraus — dort gestempelt, gaebe es den Stempel
    // fast nie.
    recordContact();
    const data = await resp.json();
    flag = data?.suspension ?? null;
  } catch {
    return; // Server unerreichbar → nie sperren (Schweigen ≠ Stilllegung).
  }
  if (!flag || typeof flag !== "object") return;

  // Harte Form-Prüfung, bevor irgendetwas vertraut wird.
  if (flag.action !== "suspend") return;
  if (flag.target_device_id !== identity.deviceId) return;
  const issuerId = flag.issuer_device_id;
  const issuedAt = flag.issued_at;
  const fingerprint = flag.proof_fingerprint;
  const signature = flag.signature;
  if (typeof issuerId !== "string" || typeof issuedAt !== "string") return;
  if (typeof fingerprint !== "string" || typeof signature !== "string") return;
  // Der Zeitstempel ist der Merker, mit dem eine aufgesperrte Stilllegung als
  // erledigt gilt. Ist er leer oder unlesbar, gäbe es diesen Merker nicht — das
  // Gerät schlösse sich nach jedem Aufsperren beim nächsten Kontakt wieder zu,
  // und aus „kurz zugemacht" würde eine Dauersperre. Also gar nicht erst
  // annehmen; unser Server nimmt ein solches Flag ohnehin nicht entgegen.
  if (!stampMs(issuedAt)) return;
  // Ohne Fingerabdruck gäbe es keinen Weg zurück — ein Flag ohne ihn wird
  // verworfen, statt das Gerät zuzumauern.
  if (!fingerprint.trim()) return;
  if (issuerId === identity.deviceId) return; // selbst ausgestellt → ignorieren.
  // Schon aufgesperrt → das Flag ist erledigt, auch wenn es noch liegt.
  if (alreadyLifted(issuedAt)) return;

  // KERN: Signatur gegen das LOKALE, selbst-zertifizierte Roster prüfen — nie
  // gegen einen Server-Schlüssel.
  const issuer = getAccountRoster().find((d) => d.deviceId === issuerId);
  if (!issuer || !issuer.publicKeyJwk) return;

  let valid = false;
  try {
    valid = await verifyAnyIdentitySignature(
      issuer.publicKeyJwk,
      signature,
      suspensionData(identity.deviceId, issuerId, issuedAt, fingerprint, flag.proof_v === 2 ? 2 : 1),
    );
  } catch {
    return;
  }
  if (!valid) return;

  // 2941cq (decision B): the account's fingerprint is kept on every device, and
  // a suspension that carries a different one is refused — a confirmed device in
  // the wrong hands could otherwise lock this one for good with a made-up value.
  // Silent: the issuer only ever sees its flag accepted by the mailbox. A device
  // that holds no fingerprint (`missing`) accepts as before.
  if (suspensionFingerprintVerdict(fingerprint) === "differs") return;

  // Verifiziertes Signal eines bekannten Konto-Geräts → stilllegen. Der
  // Fingerabdruck reist mit in den Riegel: er ist der einzige Weg zurück, und er
  // muss dort liegen, BEVOR der Netz-Riegel zufällt.
  // 5356o: with a recovery key the record the key is derived under rides
  // into the lock too — unlocking derives from what is typed under it.
  const rec = getAccountProofRecord();
  const kdf = rec && rec.v === 2 && rec.fp === fingerprint ? rec.kdf : undefined;
  await lockDevice("suspended", { proofFingerprint: fingerprint, issuedAt, ...(kdf ? { kdf } : {}) });
}
