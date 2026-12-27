/**
 * Geräte-Sperre auf signiertes Entfernungs-Signal (Aufgabe 574 → 685 → 1029).
 *
 * Wird dieses Gerät von einem ANDEREN Konto-Gerät aus dem Konto entfernt, sperrt
 * es sich beim nächsten Kontakt selbst (`lockDevice`) — aber NUR auf ein
 * eindeutiges, kryptografisch signiertes Signal, NIEMALS durch Server-Schweigen.
 *
 * ── 1029: gesperrt, nicht gelöscht ───────────────────────────────────────────
 * Bis 1029 löschte sich das entfernte Gerät hier selbst (`wipeLocalAccount`).
 * Aras (1018n) hat das umgedreht: „Sofort wird EUDI Sperre auf dieses Gerät
 * gesendet" — und getrennt davon der Weg AUF dem Gerät selbst, wo geleert wird,
 * aber erst nach ausdrücklicher Bestätigung. Der Grund ist S9: ein
 * Fern-Löschbefehl ist eine Waffe, und wer den Server übernimmt, darf keine
 * vorfinden. Ein Signal von außen darf darum nur noch stilllegen. Was auf dem
 * Gerät liegt, entscheidet allein, wer am Gerät steht.
 *
 * ── Warum das sicher ist (HARTE, nicht verhandelbare Bedingung) ──────────────
 * Der Server ist nur ein blinder Briefkasten (Hold-und-Pull): ein Konto-Gerät
 * signiert „Gerät X ist entkoppelt" mit seinem eigenen Geräte-Schlüssel, der
 * Server hinterlegt NUR das Flag + die Signatur (kein Inhalt — eiserne Regel,
 * ein signiertes Bann-Flag ist erlaubt). Das Ziel-Gerät holt das Flag und
 * verifiziert die Signatur **selbst gegen sein lokales Konto-Geräte-Roster**
 * (`account-devices.ts`) — eine Liste, die ausschließlich über den
 * server-blinden P2P-Kanal aufgebaut und selbst-zertifiziert ist (deviceId =
 * Fingerabdruck des Pubkeys). Der Server kennt diese Pubkeys nicht und kann sie
 * nicht in das Roster einschleusen.
 *
 * Folge: ein ausgefallener, leerer, gehackter oder gelöschter Server kann KEINE
 * Sperre erzwingen. Server schweigt / liefert Müll / liefert einen fremden
 * Schlüssel → die Signatur verifiziert nicht gegen das lokale Roster → KEINE
 * Sperre. Abwesenheit/Unsicherheit sperrt nie.
 *
 * ── Das Entfernen hängt NICHT daran, dass dieses Signal ankommt ──────────────
 * Ein entferntes Gerät ist meistens offline (ein gestohlenes fast immer). Die
 * andere Seite trägt darum das Meiste: die verbleibenden Geräte lösen das
 * Konto-Geheimnis neu ab (`account-secret-rotation.ts`). Die Sperre hier greift
 * zusätzlich, sobald das Gerät das nächste Mal auftaucht.
 *
 * WIE WEIT DIE ABLÖSUNG TRÄGT — gemessen, 1531 (früher stand hier „kommt damit an
 * nichts Neues mehr heran, egal was auf ihm läuft"; das war zu breit):
 *  - SOFORT wechselt nur das Gerät, an dem jemand steht. Die übrigen bekommen das
 *    neue Geheimnis erst bei ihrem nächsten direkten Treffen mit genau diesem
 *    Gerät (1531c). Bis dahin ist bei ihnen der alte Schlüssel in Gebrauch.
 *  - Die Lese-Gnadenfrist nahm Umschläge des entfernten Geräts unbegrenzt an;
 *    seit 1531 endet sie (Pendenz leer bzw. 14 Tage, `account-secret.ts`).
 *  - Die Ablösung schließt auch nicht jeden Weg: die Paar-Raum-ID hängt allein am
 *    `eudi_hash`, den das entfernte Gerät behält (1531x). Sie macht den Inhalt
 *    unlesbar, nicht die Tür zu.
 * Kurz: die Ablösung ist der Teil, der auf DIESER Seite wirkt und nicht darauf
 * wartet, dass das entfernte Gerät je wieder auftaucht — aber sie ist kein
 * Rundum-Riegel, und dieser Kommentar hat das lange behauptet.
 *
 * Plattform-Ehrlichkeit: auf der Android-Hülle liegt der Schlüssel im Hardware-
 * Keystore (`unlockedDeviceRequired`), im Browser/Desktop als Software-JWK. Das
 * ändert nichts an der Logik hier, nur an der Stärke des Geräte-Schutzes
 * insgesamt (in der UI ehrlich gekennzeichnet).
 */

import { loadIdentity, getSigningKey, requiresTouchToSign, type UserIdentity } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountRoster } from "@/app/lib/account-devices";
import { isDeviceLocked, isRevocationLifted, lockDevice } from "@/app/auth/device-lock";
import { recordContact } from "@/app/auth/security-lock";
import { dropRefusedSessionToken, getSessionToken } from "@/app/auth/session-token";
import { localKey } from "@/app/lib/local-store";

/**
 * 685: Nach einem Wipe (der ALLES leert) wird genau dieser eine Merker gesetzt,
 * damit die frisch gestartete App dem Nutzer einmalig sagen kann, WARUM das
 * Gerät leer ist („aus dem Konto entfernt — zurückgesetzt"). App.tsx liest und
 * löscht ihn beim Boot. Seit 1029 nur noch auf dem Weg AUF dem Gerät selbst
 * (Geräte-Liste, nach EUDI-Bestätigung) — von außen wird nicht mehr gelöscht.
 */
export const POST_RESET_NOTICE_KEY = localKey("aregoland_post_reset_notice", {
  stays: "marker",
  why: "Einmal-Hinweis nach dem Leeren DIESES Geräts, der nach dem Neuladen gezeigt wird.",
});
export const POST_RESET_NOTICE_DEVICE_REMOVED = "device_removed";

/**
 * Kanonische, signierte Zeichenkette eines Widerrufs. Bindet Ziel, Aussteller
 * und Zeitpunkt fest zusammen — so kann eine Signatur nicht auf ein anderes
 * Gerät umgehängt oder mit einer anderen signierten Operation verwechselt werden.
 * Sender (signieren), Server (Spam-Prüfung) und Empfänger (Wipe-Prüfung) bilden
 * exakt dieselbe Zeichenkette.
 */
function revocationData(targetDeviceId: string, issuerDeviceId: string, issuedAt: string): string {
  return `${targetDeviceId}device-revoke${issuerDeviceId}${issuedAt}`;
}

/**
 * 6931: what became of a lock (removal or shutdown) handed to the server. The
 * two doors used to answer only yes or no, and every no was shown as a lost
 * connection.
 *  - `stored`: the server holds it;
 *  - `offline`: the server was not reached or could not answer now — trying
 *    again later helps;
 *  - `unsigned`: this device did not sign it (a cancelled fingerprint);
 *  - `foreign`: the server knows no such device of this account;
 *  - `refused`: any other no — trying again changes nothing.
 */
export type LockFiling = "stored" | "offline" | "unsigned" | "foreign" | "refused";

export async function lockFilingOf(resp: Response): Promise<LockFiling> {
  if (resp.ok) return "stored";
  if (resp.status >= 500 || resp.status === 429 || resp.status === 408) return "offline";
  const body = await resp.json().catch(() => null) as { error?: unknown } | null;
  return body?.error === "not_same_account" ? "foreign" : "refused";
}

/**
 * AUSSTELLER-Seite: meldet ein anderes Konto-Gerät als entkoppelt/verloren.
 * Signiert das Widerruf-Token mit dem eigenen Geräte-Schlüssel und hinterlegt es
 * im Server-Briefkasten und sagt, was daraus wurde (`LockFiling`). Der Server stößt das online-Ziel nach Annahme zusätzlich live an
 * (`device_revoked`-Push, reiner Weckruf).
 *
 * 1029: Das Hinterlegen ist BEMÜHEN, keine Bedingung mehr. Bis hierher brach die
 * Geräte-Liste das Entfernen ab, wenn das Flag nicht durchkam (685) — damals
 * musste es durch, weil daran der Säuberungs-Befehl hing. Jetzt trägt das Flag
 * nur noch die Sperre: Wer sein Gerät loswerden will, muss das auch können, wenn
 * der Server gerade nicht antwortet. Ablösen und neues Konto-Geheimnis laufen
 * unabhängig davon.
 *
 * DER ZWEITE GRUND DAFÜR IST WEGGEFALLEN, die Entscheidung bleibt (1531ab): Hier
 * stand, die Sperre sei „der kleinere Teil des Schutzes", weil die Ablösung schon
 * alles Nötige tue. Das trägt nicht mehr — siehe oben, wie weit sie wirklich
 * reicht. Was die Entscheidung TRÄGT, ist der erste Grund, und der ist unberührt:
 * ein Fern-Löschbefehl wäre eine Waffe in der Hand eines übernommenen Servers
 * (S9, Aras 1018n). Wer hier neu abwägt, wägt gegen S9 ab, nicht gegen eine
 * Ablösung, die alles auffängt.
 *
 * Hinweis: bei Hardware-Schlüssel-Konten (WebAuthn/Android-Keystore) verlangt
 * `signData` einen bewussten Biometrie-Touch — passt, „als verloren melden" ist
 * eine bewusste, sicherheitskritische Aktion.
 */
export async function reportDeviceRevoked(targetDeviceId: string): Promise<LockFiling> {
  const identity = loadIdentity();
  if (!identity || !identity.publicKeyJwk || !targetDeviceId) return "refused";
  // Ein Gerät widerruft nie sich selbst über diesen Pfad.
  if (targetDeviceId === identity.deviceId) return "refused";

  const issuedAt = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(
      getSigningKey(identity),
      revocationData(targetDeviceId, identity.deviceId, issuedAt),
    );
  } catch {
    return "unsigned";
  }

  try {
    const resp = await fetch("/identity/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_device_id: targetDeviceId,
        issuer_device_id: identity.deviceId,
        action: "revoke",
        issued_at: issuedAt,
        signature,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    return await lockFilingOf(resp);
  } catch {
    return "offline";
  }
}

/**
 * 2941e: Ein Briefkasten-Abruf (Widerruf, Stilllegung), ausgewiesen als DIESES
 * Gerät. Der Server gibt das Flag nur dem Ziel selbst heraus.
 *
 * Erst der Session-Token (signierter WS-Handshake — kein Touch pro Abruf).
 * Fehlt er oder gilt er nicht mehr (Server-Neustart; seit 2912v verwirft der
 * Server den Token eines Geräts auch im Moment seines Entfernens), dann eine
 * eigene Signatur über `<id><domain><ts>` — aber nur, wo sie still geht
 * (Software-Schlüssel). Ein Fingerabdruck-Konto bekäme sonst bei jedem
 * Kontakt-Moment eine Touch-Abfrage; es wartet auf den nächsten Token.
 *
 * `null` = kein Nachweis möglich oder abgewiesen. Jeder Aufrufer liest das als
 * „nicht gefragt" — nie als „kein Flag" und nie als Sperre.
 */
export async function postFlagCheck(url: string, identity: UserIdentity, domain: string): Promise<Response | null> {
  const send = (headers: Record<string, string>, extra: Record<string, unknown>) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ device_id: identity.deviceId, ...extra }),
    });
  const token = getSessionToken();
  if (token) {
    const resp = await send({ "x-session-token": token }, {});
    if (resp.status !== 401) return resp;
    // 3359: token-only, so the 401 can only mean the token.
    dropRefusedSessionToken(token);
  }
  if (!identity.publicKeyJwk || requiresTouchToSign(identity)) return null;
  const timestamp = new Date().toISOString();
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), `${identity.deviceId}${domain}${timestamp}`);
  } catch {
    return null;
  }
  const resp = await send({}, { timestamp, signature, public_key_jwk: identity.publicKeyJwk });
  return resp.status === 401 ? null : resp;
}

// Drossel: höchstens alle 15 s wirklich anfragen (die Aufrufer feuern an
// mehreren natürlichen Kontakt-Stellen — onopen, presence_update, Vordergrund).
let lastCheckAt = 0;
const CHECK_THROTTLE_MS = 15_000;
/** 2943 C12: even a forced check waits this long after the previous one. */
export const FORCED_CHECK_MIN_GAP_MS = 3_000;
/** 2943 C12a: the one pending trailing forced check (null when none). */
let trailingForcedRevocationCheck: ReturnType<typeof setTimeout> | null = null;

interface RevocationFlag {
  target_device_id: unknown;
  issuer_device_id: unknown;
  action: unknown;
  issued_at: unknown;
  signature: unknown;
}

/**
 * ZIEL-Seite: prüft, ob für DIESES Gerät ein gültiger Widerruf hinterlegt ist,
 * und sperrt sich bei positivem, verifiziertem Signal selbst (1029 — vorher:
 * löschte sich).
 *
 * Immer aktiv (kein Schalter) — Entfernen soll spürbar wirken. Gedrosselt;
 * `force` (Server-Live-Anstoß `device_revoked`) umgeht die Drossel. Holt das
 * Flag vom Server und verifiziert die Signatur AUSSCHLIESSLICH gegen das lokale,
 * P2P-aufgebaute Konto-Geräte-Roster — niemals gegen einen vom Server
 * gelieferten Schlüssel. Jeder Zweifel (kein Flag, unbekannter Aussteller,
 * ungültige Signatur, Server stumm/Fehler) endet ohne Sperre.
 */
export async function maybeCheckRevocation(opts?: { force?: boolean }): Promise<void> {
  const now = Date.now();
  if (!opts?.force && now - lastCheckAt < CHECK_THROTTLE_MS) return;
  // 2943 C12: `force` comes from a wire frame — a flood of them must not turn
  // into a flood of HTTPS requests. A short floor keeps the live nudge prompt.
  if (opts?.force && now - lastCheckAt < FORCED_CHECK_MIN_GAP_MS) {
    // 2943 C12a: one trailing run, so a genuine nudge inside the window is not
    // lost (same pattern as `onDeviceHoldChanged`, device-hold.ts).
    if (!trailingForcedRevocationCheck) {
      trailingForcedRevocationCheck = setTimeout(() => {
        trailingForcedRevocationCheck = null;
        void maybeCheckRevocation({ force: true });
      }, FORCED_CHECK_MIN_GAP_MS - (now - lastCheckAt));
    }
    return;
  }
  lastCheckAt = now;

  const identity = loadIdentity();
  if (!identity) return;
  // Schon gesperrt → nichts mehr zu tun. (Der Netz-Riegel würde die Anfrage
  // ohnehin abweisen; das hier spart den Fehlschlag.)
  if (isDeviceLocked()) return;

  // 2941e: Der Briefkasten gibt das Flag nur noch dem Gerät selbst heraus — es
  // trägt die Aussteller-ID, und wer zu einer bekannten Geräte-ID fragen konnte,
  // erfuhr daraus, welche Geräte zu einem Konto gehören (`postFlagCheck`).
  let flag: RevocationFlag | null = null;
  try {
    const resp = await postFlagCheck("/identity/revocation-check", identity, "device-revocation-check");
    // Kein Nachweis möglich → die Drossel bleibt offen; der Wächter fragt
    // erneut, sobald ein Token da ist (`SESSION_TOKEN_CHANGED_EVENT`).
    if (!resp) { lastCheckAt = 0; return; }
    if (!resp.ok) return; // Server-Fehler → niemals löschen.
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
    flag = data?.revocation ?? null;
  } catch {
    return; // Server unerreichbar/Timeout → niemals löschen (Schweigen ≠ Verlust).
  }
  if (!flag || typeof flag !== "object") return;

  // Harte Form-Prüfung, bevor irgendetwas vertraut wird.
  if (flag.action !== "revoke") return;
  if (flag.target_device_id !== identity.deviceId) return;
  const issuerId = flag.issuer_device_id;
  const issuedAt = flag.issued_at;
  const signature = flag.signature;
  if (typeof issuerId !== "string" || typeof issuedAt !== "string" || typeof signature !== "string") return;
  if (issuerId === identity.deviceId) return; // selbst ausgestellt → ignorieren.
  // 2941e: Die Ausstellungs-Zeit ist der Merker, mit dem ein aufgesperrter
  // Widerruf als erledigt gilt (`isRevocationLifted`). Ist sie unlesbar, gäbe es
  // diesen Merker nicht, und das Gerät schlösse sich nach jedem Aufsperren
  // wieder zu — dieselbe Regel wie bei der Stilllegung. Unser Server nimmt ein
  // solches Flag ohnehin nicht an (die App stempelt mit `toISOString()`).
  if (!Number.isFinite(Date.parse(issuedAt))) return;
  // 2941e: Schon aufgesperrt → das Flag ist erledigt, auch wenn es noch liegt.
  // Bis hierher fehlte genau das: der Server hält das Flag weiter, die Signatur
  // bleibt gültig — und das Gerät legte sich nach dem Aufsperren beim nächsten
  // Kontakt sofort wieder still.
  if (isRevocationLifted(issuedAt)) return;

  // KERN: Signatur gegen das LOKALE, selbst-zertifizierte Roster prüfen — nie
  // gegen einen Server-Schlüssel. Kennt das Gerät den Aussteller nicht, kann es
  // nicht verifizieren → KEIN Wipe (sichere Default-Richtung).
  const issuer = getAccountRoster().find((d) => d.deviceId === issuerId);
  if (!issuer || !issuer.publicKeyJwk) return;

  let valid = false;
  try {
    valid = await verifyAnyIdentitySignature(
      issuer.publicKeyJwk,
      signature,
      revocationData(identity.deviceId, issuerId, issuedAt),
    );
  } catch {
    return;
  }
  if (!valid) return; // ungültige Signatur → KEINE Sperre.

  // Positives, kryptografisch verifiziertes Entfernungs-Signal eines bekannten
  // Konto-Geräts → dieses Gerät legt sich still. Es wird NICHT gelöscht: was
  // hier liegt, wirft nur weg, wer am Gerät steht (S9, Aras 1018n).
  // `lockDevice` räumt die Wecker, setzt den Riegel und lädt neu — danach steht
  // der Netz-Riegel von der ersten Zeile an. Die Ausstellungs-Zeit reist mit in
  // den Riegel: beim Aufsperren wird genau sie als erledigt gemerkt (2941e).
  // 7107: the storage access of its houses belongs to the account, not to the
  // device, and once locked nobody can tell this device to drop it.
  // The lock itself waits for it 3 s at most.
  await Promise.race([
    import("@/app/lib/space-cloud-folder-secret-sync").then((m) => m.dropAllStorageAccess()).catch(() => {}),
    new Promise((done) => setTimeout(done, 3_000)),
  ]);
  await lockDevice("removed", { issuedAt });
}

/**
 * 2941e: Räumt das aufgesperrte Widerruf-Flag im Briefkasten weg — reines
 * Bemühen, nach dem Aufsperren. Das Aufsperren hängt NICHT daran: der lokale
 * Merker (`clearDeviceLock` → `isRevocationLifted`) ist der wirksame Teil; das
 * hier hält nur den Server sauber (nichts länger halten als nötig).
 *
 * Nur das Gerät SELBST räumt sein Flag weg (Session-Token oder eigene
 * Signatur). Das gibt niemandem Macht: durchgesetzt wird die Sperre ohnehin nur
 * auf diesem Gerät, und zurück ins Konto kommt es nur über eine neue Kopplung
 * mit neuer Geräte-ID.
 *
 * Signiert wird nur, wo es nichts kostet: ein Fingerabdruck-Konto bekäme sonst
 * direkt nach dem Aufsperren eine Touch-Abfrage für reine Buchhaltung. Dort
 * genügt der Token; fehlt er, bleibt das Flag eben liegen.
 */
export async function clearOwnRevocationFlag(): Promise<void> {
  const identity = loadIdentity();
  if (!identity) return;
  const token = getSessionToken();
  const issuedAt = new Date().toISOString();
  let signature: string | null = null;
  if (identity.publicKeyJwk && !requiresTouchToSign(identity)) {
    try {
      signature = await signData(getSigningKey(identity), `${identity.deviceId}device-revoke-clear${issuedAt}`);
    } catch { signature = null; }
  }
  if (!token && !signature) return;
  try {
    await fetch("/identity/revocation-clear", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "x-session-token": token } : {}) },
      body: JSON.stringify({
        device_id: identity.deviceId,
        ...(signature ? { timestamp: issuedAt, signature, public_key_jwk: identity.publicKeyJwk } : {}),
      }),
    });
  } catch {
    // Netz weg, Server stumm, abgelehnt — egal. Der Merker liegt.
  }
}
