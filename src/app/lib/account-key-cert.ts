/**
 * Konto-Schlüssel-Beglaubigung (Aufgabe 834, Weg (a), von Aras freigegeben) — das
 * gemeinsame Fundament für die Verwalter-Identitäts-Bindung (Geräte-Liste + Bridge).
 *
 * Problem: Der Konto-Schlüssel (`account-key.ts`, 635) signiert touch-frei (Software),
 * gehört aber NICHT zur Geräte-ID — sein Fingerabdruck ergibt die ID nicht. Er wird
 * bisher nur mitgeliefert und per Trust-on-first-use gelernt. Ein bösartiger Server
 * kann darum einen eigenen Konto-Schlüssel unter fremder Geräte-ID unterschieben.
 * Der Geräte-Schlüssel (Identität) hasht zwar self-zertifizierend zur Geräte-ID
 * (`isKeySelfCertifying`), verlangt auf Android/Passkey aber pro Signatur einen
 * Fingerabdruck-Touch — untauglich für den Alltag und für automatische Sendungen.
 *
 * Lösung (a): Das Gerät beglaubigt EINMAL — mit genau einem Touch an einem
 * Einrichtungs-Moment — seinen touch-freien Konto-Schlüssel mit dem echten
 * Geräte-Schlüssel. Ergebnis: ein kleines Zertifikat „Geräte-Schlüssel X beglaubigt
 * Konto-Schlüssel Y" (`ensureAccountKeyCert`), lokal gehalten und mit ausgehenden
 * Nachrichten mitgeschickt. Danach signiert der Konto-Schlüssel den Alltag touch-frei,
 * und der Empfänger prüft die KETTE ({@link verifyAccountKeyChain}):
 *   1. Absender-Geräte-ID hasht zum mitgeschickten Geräte-Schlüssel (self-zertifizierend,
 *      verankert über den Verwalter-Anker 834b bzw. das eigene Geräte-Verzeichnis),
 *   2. Geräte-Schlüssel beglaubigt den Konto-Schlüssel (dieses Zertifikat),
 *   3. Konto-Schlüssel signiert die Nutzlast.
 * Geht die Kette auf, ist die Nachricht echt vom beanspruchten Gerät — der Server
 * kann sie nicht fälschen (er hält weder den Geräte- noch den Konto-Privatschlüssel).
 *
 * KEIN dritter Schlüssel: beglaubigt wird GENAU der bestehende Konto-Schlüssel
 * ({@link account-key}). Gilt für Verwalter UND Kind (beide sind Fingerabdruck-Konten).
 */

import { loadIdentity, getSigningKey, requiresTouchToSign, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { ACCOUNT_DEVICES_UPDATED_EVENT, announceSelfDevice } from "@/app/lib/account-devices";
import { localKey } from "@/app/lib/local-store";
import { oneRun } from "@/app/lib/one-run";
import { ensureSealCert } from "@/app/lib/device-seal-key";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { ensureIdentityAccountKeyCert, identityAccountKeyCertSig, identityDeviceBindingSig } from "@/app/lib/identities/identity-account-key";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3995a: the stored records, the payloads, the chain checks and the anchor's
// verdict live in the core's account card (part `cert`, start module,
// `core/src/cards/account/cert.rs`); here stay making both signatures (the
// device key may be WebAuthn or the key store), the further identities'
// own certificates, the seal cert and the self entry after a new
// certificate, and the two warnings a pairing logs.

/** localStorage-Schlüssel des lokal gehaltenen Zertifikats `{pub, sig}`. */
localKey("aregoland_account_key_cert", {
  stays: "device",
  why: "Beglaubigung des Konto-Schlüssels durch den Geräte-Schlüssel DIESES Geräts.",
});

function ask<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { cert: question });
}

function act<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { cert: action });
}

/** A value as JSON text across the border; `undefined` stays absent. */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/** Die zu signierende/prüfende Zertifikats-Nutzlast für einen Konto-Schlüssel. */
function certPayload(accountKeyJwk: JsonWebKey): string {
  return ask<string>({ q: "payload", jwk: wire(accountKeyJwk) });
}

/**
 * 3301 (H2b): the same payload for a further identity's own account key
 * (`identities/identity-account-key.ts`) — one form for every cert, so the
 * receiver's chain check reads both alike.
 */
export function accountKeyCertPayload(accountKeyJwk: JsonWebKey): string {
  return certPayload(accountKeyJwk);
}

/**
 * Die Beglaubigung des AKTUELLEN Konto-Schlüssels (synchron), oder null, wenn keine
 * gültige vorliegt. „Gültig" heißt: das gespeicherte Zertifikat beglaubigt genau den
 * jetzt aktiven Konto-Schlüssel — nach einer Konto-Schlüssel-Konvergenz (ältester
 * gewinnt, {@link account-key}) ist ein alt-gebundenes Zertifikat wertlos und zählt
 * als fehlend, bis es am nächsten Einrichtungs-Moment neu erstellt wird.
 */
export function getAccountKeyCertSig(as?: string | null): string | null {
  // 3301 (H2b): `as` a further identity — its own device key's cert of its own account key.
  const further = furtherIdentityOfDevice(as);
  if (further) return identityAccountKeyCertSig(further);
  return ask<string | null>({ q: "sig" });
}

/**
 * Stellt sicher, dass der aktuelle Konto-Schlüssel beglaubigt ist. Liegt schon eine
 * gültige Beglaubigung vor, wird sie zurückgegeben (kein Touch). Sonst wird EINMAL
 * mit dem echten Geräte-Schlüssel signiert:
 *  - Software-Konto (`jwk`): touch-frei, jederzeit — auch aus dem Hintergrund.
 *    3712: the Android Keystore too — it signs without a prompt.
 *  - Fingerabdruck-Konto (Passkey): nur wenn `allowTouch` gesetzt ist (ein
 *    interaktiver Einrichtungs-Moment). Aus dem Hintergrund (`allowTouch` falsch)
 *    passiert NICHTS — die Nachricht geht dann ohne Beglaubigung, der Empfänger fällt
 *    auf den nicht-beglaubigten Weg zurück, bis der Touch nachgeholt ist.
 * Calls at the same moment share one signature (7365, `one-run.ts`).
 * Liefert die Signatur oder null (kein Schlüssel / kein Touch erlaubt / Signieren
 * fehlgeschlagen — z.B. Nutzer bricht den Fingerabdruck ab).
 */
export async function ensureAccountKeyCert(opts?: { allowTouch?: boolean }, as?: string | null): Promise<string | null> {
  // 3301 (H2b): a further identity's key is a software key — no touch needed.
  const further = furtherIdentityOfDevice(as);
  if (further) return ensureIdentityAccountKeyCert(further);
  const existing = getAccountKeyCertSig();
  if (existing) return existing;
  const identity = loadIdentity();
  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!identity || !accountKeyJwk) return null;
  // Fingerabdruck-Konto ohne Touch-Erlaubnis (Hintergrund) → nicht signieren.
  if (requiresTouchToSign(identity) && !opts?.allowTouch) return null;
  return oneRun(`cert:${identity.deviceId}:${certPayload(accountKeyJwk)}`, () => issueAccountKeyCert(identity, accountKeyJwk));
}

async function issueAccountKeyCert(identity: UserIdentity, accountKeyJwk: JsonWebKey): Promise<string | null> {
  try {
    const sig = await signData(getSigningKey(identity), certPayload(accountKeyJwk));
    act({ op: "save", jwk: wire(accountKeyJwk), sig: wire(sig) });
    // Passkey: the seal cert is signed by the now certified account key — no
    // second prompt. Awaited BEFORE the self entry is rebuilt below, so the
    // announced entry already carries it.
    if (identity.keyType === "webauthn") {
      // A second call if the first joined a run that started before the cert was saved.
      try { if (!(await ensureSealCert())) await ensureSealCert(); } catch { /* next start retries (initAccountDevices) */ }
    }
    // ZUERST den eigenen Listen-Eintrag nachziehen, DANN neu teilen. Die
    // Reihenfolge ist der ganze Punkt: die Beglaubigung wird zwar hier abgelegt,
    // aber die ausgehende Liste liest sie nicht von hier, sondern aus dem
    // GESPEICHERTEN Konto-Geräte-Eintrag (`buildSelfDevice`, 1221k) — und der
    // wird sonst erst beim nächsten App-Start neu gebaut (`initAccountDevices`
    // → `ensureSelf`).
    //
    // Ohne diesen Aufruf war der Re-Share unten wirkungslos, und zwar lautlos:
    // `attestableDevices` verlangt eine Beglaubigung JE GERÄT, der eigene
    // Eintrag hatte noch keine, also stand der Absender nicht in der
    // beglaubigten Menge — und `buildMyDeviceRosterMessage` baut den
    // `rosterAttestation` nur, wenn er selbst darin steht. Gemessen (1562d, am
    // echten Sende- und Empfangsweg bis `gateIncomingShare`): Tipp erfolgreich,
    // Beglaubigung abgelegt, Hinweis verschwindet — und die Liste ging weiter
    // OHNE Beweis raus, beim gesperrten Kind (FSK 6) weiter `dropped`. Der
    // Mensch hätte ein „erledigt" gesehen, das keines war (**P16**).
    //
    // `announceSelfDevice` tut beides: es baut den eigenen Eintrag frisch (jetzt
    // mit Beglaubigung) und kündigt ihn den anderen EIGENEN Geräten an — die
    // brauchen ihn, weil auch sie ihn in ihrer Liste mitführen müssen, damit
    // dieses Gerät bei ihren Empfängern als bewiesen gilt. Es schreibt
    // ausschließlich den Eintrag DIESES Geräts (`loadIdentity`), nie einen
    // fremden.
    try { announceSelfDevice(); } catch { /* Liste nicht schreibbar → Re-Share unten greift beim nächsten Start */ }
    // Und dann die geteilten Geräte-Listen neu teilen — dieselbe Auslösung wie
    // beim Konto-Schlüssel-Wechsel ({@link account-key} `mergeAccountKey`).
    // Wichtig für Fingerabdruck-Konten: ihre Liste ging bis zu diesem Touch OHNE
    // Beglaubigung raus und wurde auf der Verwalter-Linie verworfen (834o) — der
    // Re-Share bringt sie jetzt MIT Beglaubigung durch, ohne auf den nächsten
    // Reconnect zu warten (deckt auch einen abgebrochenen Erst-Touch, der später
    // nachgeholt wird). Er steht hier zusätzlich, obwohl `announceSelfDevice`
    // dasselbe Ereignis über `notifyRosterChanged` feuert: das tut es nur, wenn
    // sich der Eintrag inhaltlich geändert hat. Doppelt gesendet wird dieselbe
    // Liste — folgenlos; gar nicht gesendet wäre der Ausfall von oben zurück.
    try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Test */ }
    return sig;
  } catch {
    return null; // Touch abgebrochen / Signieren fehlgeschlagen
  }
}

/**
 * DIE zentrale Empfänger-Prüfung, die 834o (Geräte-Liste) und 834p (Bridge) nutzen.
 * Validiert die dreigliedrige Kette Geräte-ID → Geräte-Schlüssel → Konto-Schlüssel →
 * Nutzlast. Der Aufrufer stellt sicher, dass `senderDeviceId` die VERTRAUTE
 * (verankerte) ID ist (Verwalter-Anker bzw. eigenes Geräte-Verzeichnis) — diese
 * Funktion prüft nur die Krypto, nicht WER vertraut werden darf.
 *
 *  - `identityPublicKeyJwk`: der mitgeschickte Geräte-/Identitäts-Schlüssel des Absenders.
 *  - `accountKeyJwk` / `accountKeyCert`: sein Konto-Schlüssel + dessen Beglaubigung.
 *  - `payload` / `accountSignature`: die vom Konto-Schlüssel signierten Nutzdaten.
 *
 * Liefert true nur, wenn ALLE drei Glieder aufgehen. Fehlt ein Feld oder ist eines
 * ungültig → false (kein Vertrauen, kein Rückfall in dieser Funktion).
 */
export async function verifyAccountKeyChain(params: {
  senderDeviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
  payload: string;
  accountSignature: string | null | undefined;
}): Promise<boolean> {
  return chainHolds(params, false);
}

/**
 * 1843: Dieselbe Kette OHNE die Frage, ob der Konto-Schlüssel inzwischen
 * abgelöst ist — für Aussagen, die ein Haus AUFBEWAHRT und bei jedem Abgleich
 * erneut prüft: Rollen-Nachweise und Vollmachten, Gründer-Übergabe,
 * FSK-Freigaben, Raum-Rechte, AL-ID-Freigaben, Wolken-Index, Downloads,
 * Entfernen und Auflösen, Rollen-Matrix.
 *
 * Solche Aussagen sind oft VOR einem Schlüssel-Wechsel entstanden und gelten
 * weiter. Unterscheiden, ob eine davor oder danach entstand, lässt sich nicht:
 * ihr Datum setzt, wer unterschreibt, und das entfernte Gerät hält den alten
 * Schlüssel. Hier wird darum NICHT nach der Ablösung gefragt. Das ist eine
 * benannte Restfläche (**P14**), keine Lücke aus Versehen: ein entferntes Gerät
 * kann mit dem alten Schlüssel eine solche Aussage rückdatieren. Selbst
 * einliefern kann es sie nicht mehr — die Haus-Geräte-Liste führt es nicht, und
 * die hält der Wechsel fest ({@link space-member-devices}).
 *
 * Alles, was eine LEBENDE Zugehörigkeit belegt — Geräte-Liste, Haus-Geräte-Beweis,
 * Gruppen-Beleg, Koppel-Anker —, nimmt {@link verifyAccountKeyChain}.
 */
export async function verifyStoredAccountKeyChain(params: {
  senderDeviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
  payload: string;
  accountSignature: string | null | undefined;
}): Promise<boolean> {
  return chainHolds(params, true);
}

/** Both chains in the core; `payload` crosses as the text the encoder reads. */
function chainHolds(params: {
  senderDeviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
  payload: string;
  accountSignature: string | null | undefined;
}, stored: boolean): boolean {
  return ask<boolean>({
    q: "chain", stored,
    sender: wire(params.senderDeviceId), identity: wire(params.identityPublicKeyJwk), account: wire(params.accountKeyJwk),
    cert: wire(params.accountKeyCert), payload: wire(params.payload === undefined ? "" : String(params.payload)), sig: wire(params.accountSignature),
  });
}

/** The certificate alone (`actor: false`) or the acting device's (`actor: true`). */
function certificateAsked(params: {
  deviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
  lineage?: readonly unknown[] | null;
}, actor: boolean): boolean {
  return ask<boolean>({
    q: "certificate", actor,
    deviceId: wire(params.deviceId), identity: wire(params.identityPublicKeyJwk), account: wire(params.accountKeyJwk),
    cert: wire(params.accountKeyCert), lineage: actor ? wire(params.lineage) : undefined,
  });
}

/**
 * Die ersten ZWEI Glieder der Kette allein: Geräte-ID → Geräte-Schlüssel →
 * Konto-Schlüssel. Also die Frage „gehört dieses Gerät zum Konto mit DIESEM
 * Konto-Schlüssel?" — ohne dass es gerade etwas unterschrieben haben muss.
 *
 * Herausgezogen für 1221k: dort führt ein Mitglied die weiteren Geräte seines
 * Kontos auf, und jedes aufgeführte Gerät muss seine Zugehörigkeit selbst
 * belegen. Es kann nichts Frisches unterschreiben (es ist nicht dabei, wenn die
 * Liste entsteht) — aber es hat schon einmal mit seinem EIGENEN Geräte-Schlüssel
 * genau diesen Konto-Schlüssel beglaubigt, und das kann kein anderer für es tun.
 * Genau darum trägt der Beweis diese Beglaubigung je Gerät mit.
 *
 * Das Zertifikat ist bewusst NICHT an Zeit, Haus oder Zweck gebunden: es ist
 * eine dauerhaft wahre Aussage („mein Geräte-Schlüssel steht für diesen
 * Konto-Schlüssel"), und ein Wiedervorlegen ändert daran nichts. Dass ein
 * abgehängtes Gerät nicht mehr mitgeführt wird, entscheidet die Liste, die es
 * aufführt — nicht dieses Zertifikat.
 *
 * 1843: …und seit dem Schlüssel-Wechsel beim Entfernen auch die Frage, ob der
 * Konto-Schlüssel noch gilt. Ein ABGELÖSTER Konto-Schlüssel
 * ({@link account-key-lineage}) weist niemanden mehr aus — unabhängig davon, wie
 * frisch die Aussage datiert ist. Genau das hielt vorher nicht: das entfernte
 * Gerät behält den alten Schlüssel und kann jede Beglaubigung, die darauf
 * lautet, neu verwenden.
 */
export async function verifyAccountKeyCertificate(params: {
  deviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
}): Promise<boolean> {
  return certificateAsked(params, false);
}

/**
 * 1622: Die Beglaubigung eines HANDELNDEN Geräts — wie
 * {@link verifyAccountKeyCertificate}, und zusätzlich über einen Vorgänger, in
 * den der Konto-Schlüssel zusammengelaufen ist.
 *
 * Warum: Nach dem Zusammenlaufen lautet die abgelegte Beglaubigung eines
 * Fingerabdruck-Kontos auf den unterlegenen Schlüssel, und neu beglaubigen geht
 * nicht ohne Geste. Das Gerät hat nichts falsch gemacht; sein alter Satz ist
 * weiter wahr, und der siegreiche Schlüssel hat in der `merge`-Aussage selbst
 * unterschrieben, dass der unterlegene seiner war.
 *
 * Was hier NICHT gelockert ist: die Beglaubigung muss vom Geräte-Schlüssel
 * DIESES Geräts sein (Kennung = Fingerabdruck), und der vorgelegte Schlüssel
 * darf nicht abgelöst sein. Gelesen wird nur die Kette, die der Beleg mitbringt,
 * zusammen mit dem, was dieses Gerät schon kennt — hinschreiben kann man sich
 * damit keine Kennung und keinen Schlüssel.
 *
 * Nur für den Handelnden. Die Beglaubigung des MITGLIEDS-Eintrags bleibt streng
 * ({@link verifyAccountKeyCertificate}) — an ihr hängt, welches Konto überhaupt
 * gemeint ist.
 */
export async function verifyActorAccountKeyCertificate(params: {
  deviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
  lineage?: readonly unknown[] | null;
}): Promise<boolean> {
  return certificateAsked(params, true);
}

/**
 * 1622: Die eigene Beglaubigung für einen Handlungs-Beleg — die aktuelle, oder
 * die alt-gebundene, wenn der Konto-Schlüssel seitdem nur ZUSAMMENGELAUFEN ist
 * und die eigene Kette das belegt. Touch-frei, schreibt nichts. Null sonst.
 *
 * Ob sie beim Empfänger aufgeht, entscheidet {@link verifyActorAccountKeyCertificate};
 * der Beleg-Bau prüft sie damit gegen, bevor etwas hinausgeht.
 */
export async function getActorAccountKeyCertSig(lineage: readonly unknown[]): Promise<string | null> {
  return ask<string | null>({ q: "actorSig", lineage: wire(lineage) });
}

/* ─────────────────────────────────────────────────────────────────────────────
 * 1559 — Der Konto-Anker im Koppel-Payload
 * ────────────────────────────────────────────────────────────────────────── */

/** localStorage-Schlüssel der Geräte-Bindung des eigenen Konto-Schlüssels `{pub, deviceId, sig}`. */
localKey("aregoland_account_device_binding", {
  stays: "device",
  why: "Konto-Schlüssel-Signatur über DIESE Geräte-Kennung; jedes Gerät erzeugt sie selbst.",
});

/** Die Aussage, die der KONTO-Schlüssel über ein Gerät unterschreibt. */
function deviceBindingPayload(deviceId: string): string {
  return ask<string>({ q: "bindingPayload", deviceId: wire(String(deviceId)) });
}

/** 3301 (H4d): the same payload for a further identity's binding (`identity-account-key.ts`). */
export function accountDeviceBindingPayload(deviceId: string): string {
  return deviceBindingPayload(deviceId);
}

/**
 * Die GEGENRICHTUNG zur Beglaubigung — und ohne sie hält die Beglaubigung nichts.
 *
 * `ensureAccountKeyCert` lässt den GERÄTE-Schlüssel über den Konto-Schlüssel
 * unterschreiben: „dieses Gerät steht für diesen Konto-Schlüssel". Das ist eine
 * Aussage über einen ÖFFENTLICHEN Wert, und öffentliche Werte kann jeder
 * unterschreiben — Mallory kann mit ihrem eigenen, echten Geräte-Schlüssel
 * Annas Konto-Schlüssel beglaubigen. Die Beglaubigung allein sagt also nur
 * „dieses Gerät BEHAUPTET diesen Konto-Schlüssel" (**S17**).
 *
 * Hier unterschreibt darum der KONTO-Schlüssel selbst — über die Geräte-Kennung:
 * „ich stehe für Gerät X". Das kann nur, wer den privaten Konto-Schlüssel hält.
 * Und weil die Kennung DRIN steht, nützt auch das Weiterreichen einer echten
 * Unterschrift nichts: sie gilt für das Gerät, das darin steht, nicht für das
 * Gerät, das sie vorzeigt.
 *
 * Erst BEIDE Richtungen zusammen binden Gerät und Konto aneinander — genau die
 * Kette, die {@link verifyAccountKeyChain} prüft, und dieselbe, die die geteilte
 * Geräte-Liste seit 1500 trägt (dort unterschreibt der Konto-Schlüssel die
 * Liste, in der die Kanal-Kennung steht). Eine Richtung allein ist beide Male zu
 * wenig, und in beide Fallen ist schon jemand getreten.
 *
 * Touch-FREI: der Konto-Schlüssel liegt als Software-Schlüssel (`jwk`) vor, auch
 * auf einem Fingerabdruck-Konto — genau dafür gibt es ihn (834). Diese Hälfte
 * steht also immer; die Beglaubigung ist die, die auf einen Einrichtungs-Moment
 * warten muss.
 *
 * Wie die Beglaubigung ist die Aussage DAUERHAFT wahr und darum an nichts
 * gebunden, was verfällt — sie wird einmal gebildet und liegt danach synchron
 * bereit, damit `createSharePayload` (synchron) sie jedem Koppel-Payload
 * beilegen kann. Ungültig wird sie nur, wenn sich der Konto-Schlüssel
 * (Konvergenz „ältester gewinnt") oder die Kennung ändert; dann zählt sie als
 * fehlend und wird neu gebildet.
 */
export function getAccountDeviceBindingSig(as?: string | null): string | null {
  // 3301 (H2b/H4d): a further identity's own account key over its own device id.
  const further = furtherIdentityOfDevice(as);
  if (further) return identityDeviceBindingSig(further);
  if (!ask<boolean>({ q: "bindingHeld" })) return null;
  const identity = loadIdentity();
  if (!identity) return null;
  return ask<string | null>({ q: "bindingSig", deviceId: wire(identity.deviceId) });
}

/** Stellt die Geräte-Bindung des eigenen Konto-Schlüssels sicher (touch-frei). */
export async function ensureAccountDeviceBinding(): Promise<string | null> {
  const existing = getAccountDeviceBindingSig();
  if (existing) return existing;
  const identity = loadIdentity();
  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!identity || !accountKeyJwk) return null;
  return oneRun(`binding:${identity.deviceId}:${certPayload(accountKeyJwk)}`, async () => {
    const sig = await signWithAccountKey(deviceBindingPayload(identity.deviceId));
    if (!sig) return null;
    act({ op: "saveBinding", jwk: wire(accountKeyJwk), deviceId: wire(identity.deviceId), sig: wire(sig) });
    return sig;
  });
}

/**
 * Der Konto-Anker aus einem Koppel-Payload — BEWIESEN oder gar nicht (1559).
 *
 * Das Erst-Koppeln (QR, Kurzcode, Teilen-Link, Kontakt-Anfrage, Sym-Pairing,
 * contact_reverse) übergibt dem Empfänger die Felder der Gegenseite: Kennung,
 * Geräte-Schlüssel, Konto-Schlüssel und — seit 1559 — die zwei Unterschriften,
 * die den Konto-Schlüssel an die Kennung binden. Kennung und Geräte-Schlüssel
 * hingen schon immer zusammen: die Kennung IST der Fingerabdruck des Schlüssels
 * (`isKeySelfCertifying`, 454r). Der Konto-Schlüssel hing an nichts. Er wurde
 * ungeprüft übernommen und gebunden — ein Feld, das die Gegenseite frei setzt
 * (**S17**).
 *
 * Was daran hing: der Konto-Schlüssel-Hebel im Personen-Index (693) führt zwei
 * Kontakte mit demselben gebundenen Anker als EINE Person. Wer einen fremden
 * Konto-Schlüssel in seinen eigenen Code schrieb, wurde damit beim Opfer mit
 * dessen Eigentümerin vereinigt (gemessen 1500o: keine Berechtigung, aber die
 * App führte zwei Menschen als einen).
 *
 * GEPRÜFT WIRD DIE GANZE KETTE, nicht die halbe — {@link verifyAccountKeyChain}:
 *   1. Kennung → Geräte-Schlüssel (self-zertifizierend),
 *   2. Geräte-Schlüssel → Konto-Schlüssel (die Beglaubigung, 834),
 *   3. Konto-Schlüssel → Kennung (die Geräte-Bindung,
 *      {@link getAccountDeviceBindingSig}).
 * Glied 2 allein genügt NICHT, und das ist die Falle an dieser Stelle: eine
 * Beglaubigung ist eine Unterschrift über einen ÖFFENTLICHEN Wert, die jeder
 * leisten kann. Mallory beglaubigt mit ihrem eigenen echten Geräte-Schlüssel
 * Annas Konto-Schlüssel, und Glied 1 und 2 gehen auf. Erst Glied 3 verlangt den
 * privaten KONTO-Schlüssel — und weil die Kennung in der unterschriebenen
 * Aussage steht, hilft auch das Weiterreichen von Annas echter Unterschrift
 * nicht: sie gilt für Annas Gerät.
 *
 * Das Weiterreichen der ECHTEN Felder einer fremden Person ist übrigens kein
 * Angriff, sondern das Teilen ihrer Karte: gebunden wird dann SIE, unter IHRER
 * Kennung.
 *
 * Liefert die Felder zum Hineinspreizen in den Kontakt — oder ein leeres Objekt.
 * Bewusst NICHT-ablehnend, wie `learnAccountKeyFromRoster`: das Koppeln selbst
 * gelingt weiter, es kommt nur kein Anker mit. Ein Riegel, der den ehrlichen Weg
 * mitnimmt, wäre kein Ergebnis.
 *
 * RESTFLÄCHE (**P14**, dieselbe wie bei der Geräte-Liste seit 1500): Eine
 * Gegenseite ohne Beglaubigung — App-Fassung von vor 834, oder ein
 * Fingerabdruck-Konto vor seinem Einrichtungs-Moment — bindet hier keinen Anker
 * mehr. Verloren geht damit nur, was 693 an ANZEIGE beitrug (eine Person kurz
 * doppelt, bis der Geräte-Listen-Abgleich nachzieht); Kontakt, Chat und Anruf
 * stehen unverändert. Sobald die Beglaubigung da ist, bindet der nächste
 * Geräte-Listen-Empfang sie nach (`learnAccountKeyFromRoster`).
 */
export interface ProvenAccountAnchor {
  accountKeyJwk?: JsonWebKey;
  accountKeyCert?: string;
}

/**
 * Die Anker-Felder eines Koppel-Payloads UNGEPRÜFT weiterreichen — für die eine
 * Stelle, die den Anker nur ZWISCHENLAGERT, statt ihn zu binden: die abgelegte
 * Kontakt-Anfrage. Geprüft wird beim Annehmen ({@link provenAccountAnchor}), und
 * dafür müssen alle drei Felder heil dort ankommen.
 *
 * Es gibt diese Funktion, weil das Zwischenlagern die einzige Stelle ist, an der
 * ein Nachweis unterwegs verlorengehen kann, ohne dass jemand es merkt: der
 * Kontakt entstünde ganz normal, nur ohne Anker. Genau das ist beim Bau von 1559
 * passiert — die Ablage nahm die Beglaubigung mit und die Geräte-Bindung nicht,
 * und beides von Hand aufgezählt sieht vollständig aus. Hier zählt es EINE
 * Stelle auf, und die lässt sich fahren.
 */
export function carriedAccountAnchor(share: {
  accountKeyJwk?: JsonWebKey;
  accountKeyCert?: string;
  accountKeySignature?: string;
}): { accountKeyJwk?: JsonWebKey; accountKeyCert?: string; accountKeySignature?: string } {
  return JSON.parse(ask<string>({ q: "carried", share: wire(share) }));
}

export async function provenAccountAnchor(share: {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  accountKeyJwk?: JsonWebKey;
  accountKeyCert?: string;
  accountKeySignature?: string;
}): Promise<ProvenAccountAnchor> {
  // The chain over `deviceBindingPayload(share.deviceId)`, then the contested
  // question (1843: retired keys fail in the chain; one whose predecessor has
  // more than one end is not bound either — the pairing itself goes on).
  const { v, anchor } = JSON.parse(ask<string>({ q: "proven", share: wire(share) })) as { v: string; anchor: ProvenAccountAnchor };
  // Kein Angriff, sondern die benannte Restfläche — laut genug zum Nachsehen,
  // leise genug, um kein „geht nicht" auf den Schirm zu bringen: es geht ja.
  if (v === "unproven") console.warn("[1559] Koppel-Payload ohne Konto-Nachweis — Anker nicht gebunden");
  else if (v === "refused") console.warn("[1559] Konto-Schlüssel im Koppel-Payload nicht belegt — Anker verworfen");
  else if (v === "contested") console.warn("[1843] Konto-Schlüssel im Koppel-Payload steht in einer mehrdeutigen Nachfolge — Anker nicht gebunden");
  return anchor;
}

/**
 * 7091: the account key a share PROVES (the whole chain, 1559; not a contested
 * one), or null. Synchronous: two requests of one person arrive within
 * milliseconds, and the second must meet the first one's row.
 */
export function provenAccountKey(share: Parameters<typeof provenAccountAnchor>[0]): JsonWebKey | null {
  const { anchor } = JSON.parse(ask<string>({ q: "proven", share: wire(share) })) as { anchor: ProvenAccountAnchor };
  return anchor.accountKeyJwk ?? null;
}
