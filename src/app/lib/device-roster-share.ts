/**
 * Geräte-Liste teilen — Bau & Prüfung (Multi-Device Phase 2, Aufgabe 506).
 *
 * Verbindet die eigene Konto-Geräte-Liste ({@link account-devices}) mit dem
 * P2P-`device_roster`-Kanal ({@link p2p-manager}): baut die signierte Sende-
 * Nachricht und prüft eingehende Listen, bevor sie pro Kontakt gespeichert werden
 * ({@link contact-device-rosters}).
 *
 * Signatur: über die KANONISCHE Liste (nach deviceId sortiert, nur die fachlichen
 * Felder) + den Versions-Zeitstempel. So errechnen Sender und Empfänger denselben
 * String, unabhängig von Reihenfolge und Pro-Gerät-Zeitstempeln. Die Signatur wird
 * pro Versions-Zeitstempel zwischengespeichert — ein erneutes Teilen beim Verbinden
 * signiert NICHT neu (wichtig für Hardware-Schlüssel, die sonst pro Signatur einen
 * Fingerabdruck-Touch verlangten). Konten, die nur mit Touch signieren könnten,
 * senden ohne Geräte-Signatur — sie tragen dann über die Konto-Signatur (635,
 * Software-Schlüssel, kein Touch). Seit 691 (Hebel 1) wird eine Liste NUR noch
 * akzeptiert, wenn mindestens eine dieser beiden Signaturen aufgeht; der frühere
 * unsignierte Fallback ("Kanal-Vertrauen") ist entfallen.
 */

import { loadIdentity, getSigningKey, requiresTouchToSign, getVerwalter } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountRoster, getShareUpdatedAt, applyPeerDeviceName, type AccountDevice } from "@/app/lib/account-devices";
import { saveContactRoster, getContactDevices } from "@/app/lib/contact-device-rosters";
import { getAllPeerDeviceNames, dropPeerDeviceNameIfOlder } from "@/app/lib/peer-device-names";
import { loadContacts, bindContactAccountKey } from "@/app/auth/contacts";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyChain } from "@/app/lib/account-key-cert";
import { isMyChild } from "@/app/lib/guardian-children";
import { markDeviceSeen } from "@/app/lib/device-last-seen";
import type { DeviceRosterMessage } from "@/app/lib/p2p-manager";
import { writeLocal } from "@/app/lib/local-store";

const SIG_CACHE_KEY = "aregoland_account_devices_share_sig";

/**
 * 506: An wen die eigene Konto-Geräte-Liste geteilt werden darf. Nicht nur
 * normale Kontakte (`aregoland_contacts`), sondern AUCH die Verwalter↔Kind-Linie:
 * ein Verwalter teilt seine Geräte-Liste mit seinem verknüpften Kind (das Kind
 * steht in `linked_children`, NICHT in den Kontakten) und ein Kind mit seinen
 * Verwaltern. Ohne das lernt das Kind die Zweitgeräte des Verwalters (z.B. PC)
 * nie kennen und verwirft ihre Nachrichten als „Unbekannt" (4.9-Hardlock) —
 * genau Aras' Symptom „schreibe vom PC ans Kind, kommt nicht an". Die Geräte des
 * Verwalters sind für das Kind ohnehin vertrauenswürdig.
 */
export function isRosterPeer(peerId: string): boolean {
  if (!peerId) return false;
  if (loadContacts().some((c) => c.deviceId === peerId)) return true;
  if (isMyChild(peerId)) return true;               // Verwalter → Kind
  if (getVerwalter().includes(peerId)) return true; // Kind → Verwalter
  return false;
}

/** Deterministische Serialisierung der Liste fürs Signieren/Prüfen. */
function canonicalRoster(devices: AccountDevice[], updatedAt: string): string {
  const sorted = [...devices]
    .map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d.isMain === true }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ devices: sorted, updatedAt });
}

/**
 * 941: Deterministische Serialisierung NUR der Steckbrief-Felder (Name, Art,
 * App-Version je Gerät). BEWUSST getrennt von {@link canonicalRoster} und mit
 * eigener Signatur — die alte kanonische Form bleibt damit Byte für Byte, wie
 * sie war. Ein Gerät mit älterem Stand prüft weiter nur `signature`, überliest
 * die Steckbrief-Felder und nimmt die Liste unverändert an; es gibt keinen
 * Stichtag, an dem alle Geräte gleichzeitig umsteigen müssten.
 */
function canonicalProfiles(devices: AccountDevice[]): string {
  const rows = devices
    .filter((d) => typeof d.profileAt === "string" && d.profileAt)
    .map((d) => ({
      deviceId: d.deviceId,
      name: d.name ?? "",
      kind: d.kind ?? "",
      shell: d.shell ?? "",
      appVersion: d.appVersion ?? "",
      profileAt: d.profileAt,
    }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ profiles: rows });
}

/**
 * 941 (Schritt C): Kanonische Form der Namen, die ICH für Geräte des Empfängers
 * vergeben habe. Wieder ein eigener Abschnitt mit eigener Signatur, damit die
 * beiden schon bestehenden kanonischen Formen unangetastet bleiben.
 */
function canonicalPeerProfiles(rows: PeerProfileRow[]): string {
  const sorted = [...rows]
    .map((r) => ({ deviceId: r.deviceId, name: r.name, profileAt: r.profileAt }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ peerProfiles: sorted });
}

interface SigCache { updatedAt: string; signature: string; }

function readSigCache(): SigCache | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(SIG_CACHE_KEY) ?? "null");
    if (parsed && typeof parsed.updatedAt === "string" && typeof parsed.signature === "string") return parsed;
  } catch { /* ignore */ }
  return null;
}

function writeSigCache(cache: SigCache): void {
  writeLocal(SIG_CACHE_KEY, JSON.stringify(cache));
}

/** Eine Zeile des `peerProfiles`-Abschnitts (941, Schritt C). */
interface PeerProfileRow { deviceId: string; name: string; profileAt: string; }

/**
 * 941 (Schritt C): Welche selbst vergebenen Namen gehören zu DIESEM Empfänger?
 * Nur Namen für seine eigenen Geräte — also für sein bekanntes Gerät selbst oder
 * für eines aus seiner geteilten Liste. Damit erfährt kein Kontakt, welche Namen
 * ich für die Geräte eines anderen vergeben habe.
 */
function peerProfilesFor(peerId: string): PeerProfileRow[] {
  if (!peerId) return [];
  const theirs = new Set<string>([peerId, ...getContactDevices(peerId).map((d) => d.deviceId)]);
  return getAllPeerDeviceNames()
    .filter((e) => theirs.has(e.deviceId))
    .map((e) => ({ deviceId: e.deviceId, name: e.name, profileAt: e.profileAt }));
}

/**
 * Baut die eigene `device_roster`-Nachricht für den Versand an einen Kontakt.
 * Liefert null ohne Identität/Geräte. Die Signatur kommt aus dem Cache, solange
 * sich der Versions-Zeitstempel nicht geändert hat; sonst wird einmalig neu
 * signiert (Touch-Konten senden ohne Signatur).
 *
 * `peerId` (941, Schritt C) ist der EMPFÄNGER: nur für ihn werden die von mir
 * vergebenen Geräte-Namen angehängt. Ohne `peerId` geht die Nachricht wie bisher
 * ganz ohne diesen Abschnitt raus.
 */
export async function buildMyDeviceRosterMessage(peerId?: string): Promise<DeviceRosterMessage | null> {
  const identity = loadIdentity();
  if (!identity) return null;
  const devices = getAccountRoster();
  if (!devices.length) return null;
  const updatedAt = getShareUpdatedAt();

  const canonical = canonicalRoster(devices, updatedAt);

  let signature = "";
  const cached = readSigCache();
  if (cached && cached.updatedAt === updatedAt) {
    signature = cached.signature;
  } else if (!requiresTouchToSign(identity)) {
    try {
      signature = await signData(getSigningKey(identity), canonical);
      writeSigCache({ updatedAt, signature });
    } catch {
      signature = ""; // Signieren fehlgeschlagen → Konto-Signatur trägt (falls vorhanden)
    }
  }

  // 635 (Schicht 2): die Liste ZUSÄTZLICH mit dem Konto-Schlüssel signieren und den
  // öffentlichen Konto-Schlüssel beilegen. Der Empfänger prüft ihn gegen den beim
  // Kontakt gebundenen Anker (TOFU) — so bleibt die Geräte-Liste vertrauenswürdig,
  // auch wenn das ursprünglich bekannte Gerät tot ist. Software-Schlüssel → kein
  // Touch, frisch je Versand (kein Cache nötig). Wichtig seit 691 (Hebel 1): Für
  // Touch-Konten (keine Geräte-Signatur) ist die Konto-Signatur der EINZIGE
  // Echtheits-Nachweis — fehlt der Konto-Schlüssel noch (frisch verknüpft, Erst-Sync),
  // ist die Liste komplett unsigniert und der Empfänger verwirft sie jetzt.
  const accountKeyJwk = getAccountPublicKeyJwk();
  let accountSignature: string | null = null;
  if (accountKeyJwk) accountSignature = await signWithAccountKey(canonical);

  // 834 (Weg a): Beglaubigung des Konto-Schlüssels beilegen. Software-Konten erzeugen
  // sie hier touch-frei; Fingerabdruck-Konten haben sie aus dem Einrichtungs-Moment
  // (Verknüpfen/QR) — ohne Touch passiert hier nichts, dann geht die Liste ohne
  // Beglaubigung und der Empfänger fällt auf den bisherigen Weg zurück.
  await ensureAccountKeyCert({ allowTouch: false });
  const accountKeyCert = getAccountKeyCertSig();

  // 941: die Steckbrief-Felder eigens signieren — mit demselben Schlüssel, der
  // schon die Liste trägt (Konto-Schlüssel bevorzugt: Software, kein Touch).
  // Ohne diese Signatur nimmt der Empfänger die Steckbriefe nicht an; die Liste
  // selbst bleibt davon unberührt.
  const profileCanonical = canonicalProfiles(devices);
  let profileSignature: string | null = null;
  if (profileCanonical !== EMPTY_PROFILES) {
    if (accountKeyJwk) {
      profileSignature = await signWithAccountKey(profileCanonical);
    } else if (!requiresTouchToSign(identity)) {
      try { profileSignature = await signData(getSigningKey(identity), profileCanonical); } catch { profileSignature = null; }
    }
  }

  // 941 (Schritt C): von mir vergebene Namen für die Geräte GENAU DIESES
  // Empfängers, eigens signiert. Ohne gültige Signatur nimmt er sie nicht an.
  const peerProfiles = peerId ? peerProfilesFor(peerId) : [];
  let peerProfileSignature: string | null = null;
  if (peerProfiles.length) {
    const peerCanonical = canonicalPeerProfiles(peerProfiles);
    if (accountKeyJwk) {
      peerProfileSignature = await signWithAccountKey(peerCanonical);
    } else if (!requiresTouchToSign(identity)) {
      try { peerProfileSignature = await signData(getSigningKey(identity), peerCanonical); } catch { peerProfileSignature = null; }
    }
  }

  return {
    _t: "device_roster",
    senderDeviceId: identity.deviceId,
    devices,
    updatedAt,
    signature,
    ...(accountKeyJwk && accountSignature ? { accountKeyJwk, accountSignature } : {}),
    ...(accountKeyJwk && accountSignature && accountKeyCert ? { accountKeyCert } : {}),
    ...(profileSignature ? { profileSignature } : {}),
    ...(peerProfileSignature ? { peerProfiles, peerProfileSignature } : {}),
  };
}

/** Kanonische Form einer Liste ganz OHNE Steckbriefe — dann ist nichts zu signieren. */
const EMPTY_PROFILES = JSON.stringify({ profiles: [] });

/**
 * 941: Trägt die Steckbrief-Signatur? Geprüft wird gegen GENAU die Schlüssel, die
 * auch die Liste selbst getragen haben — nicht gegen irgendeinen mitgelieferten.
 *
 * `accountKeyTrusted` sagt, ob der Konto-Schlüssel dieser Nachricht schon als
 * echt belegt ist: auf der Verwalter-Linie über die Beglaubigungs-Kette (834n/o),
 * auf normalen Linien dadurch, dass seine Signatur über die Liste aufging. Nur
 * dann zählt er hier. Sonst bleibt der selbst-zertifizierte Geräte-Schlüssel des
 * Absenders — derselbe, an dem auch `signature` hängt. Ohne diese Unterscheidung
 * könnte ein Absender einen frei erfundenen Konto-Schlüssel beilegen, damit die
 * Steckbriefe signieren und so Namen unterschieben, obwohl die Liste selbst über
 * den Geräte-Schlüssel getragen wurde.
 *
 * Geht die Prüfung nicht auf, fallen NUR die Steckbriefe weg — die Geräte-Liste
 * bleibt gültig, damit Anruf/Chat weiter alle Geräte des Kontakts erreichen.
 */
async function verifyProfiles(msg: DeviceRosterMessage, accountKeyTrusted: boolean): Promise<boolean> {
  const canonical = canonicalProfiles(msg.devices);
  if (canonical === EMPTY_PROFILES) return false;
  if (!msg.profileSignature) return false;

  if (accountKeyTrusted && msg.accountKeyJwk) {
    try {
      if (await verifyAnyIdentitySignature(msg.accountKeyJwk, msg.profileSignature, canonical)) return true;
    } catch { /* unten der Geräte-Schlüssel */ }
  }
  const senderEntry = msg.devices.find((d) => d.deviceId === msg.senderDeviceId);
  if (!senderEntry?.publicKeyJwk) return false;
  try {
    return await verifyAnyIdentitySignature(senderEntry.publicKeyJwk, msg.profileSignature, canonical);
  } catch {
    return false;
  }
}

/**
 * Prüft eine eingehende `device_roster`-Nachricht für NORMALE Kontakt-Linien. Sie gilt,
 * wenn MINDESTENS EINE Signatur aufgeht — die Geräte-Signatur (Identitäts-Schlüssel des
 * sendenden Geräts, selbst-zertifiziert in der Liste) ODER die Konto-Signatur (635,
 * Schicht 2). Der frühere unsignierte Fallback ("Kanal-Vertrauen") ist entfallen (691,
 * Hebel 1): eine Liste ohne jede Signatur wird nicht mehr angenommen. Hinweis: geprüft
 * wird gegen den MITGELIEFERTEN Schlüssel (Selbst-Signatur) — das belegt nur, dass der
 * Absender den beanspruchten Schlüssel hält, nicht die Echtheit der Gruppierung. Den
 * eigentlichen Schutz gegen einseitig kopierte Fremd-Geräte trägt Hebel 2 im Personen-
 * Index ({@link person-identity}). Touch-Konten, die ohne Geräte-Signatur senden, tragen
 * über die Konto-Signatur (Software-Schlüssel, kein Touch — {@link buildMyDeviceRosterMessage}).
 *
 * 834o: Für die VERWALTER-LINIE (Kind ← Verwalter) gilt dieser Weg NICHT mehr — dort
 * bindet {@link handleIncomingDeviceRoster} die Liste über die Beglaubigungs-Kette an die
 * verankerte Verwalter-Identität ({@link account-key-cert}), nicht zirkulär gegen den
 * mitgelieferten Schlüssel. Diese Funktion trägt nur noch die normalen Kontakt-Linien.
 */
async function verifyIncoming(msg: DeviceRosterMessage): Promise<RosterTrust> {
  const canonical = canonicalRoster(msg.devices, msg.updatedAt);

  // Geräte-Signatur gegen den selbst-zertifizierten Public-Key des Absenders.
  let deviceOk = false;
  if (msg.signature) {
    const senderEntry = msg.devices.find((d) => d.deviceId === msg.senderDeviceId);
    if (senderEntry?.publicKeyJwk) {
      try {
        deviceOk = await verifyAnyIdentitySignature(senderEntry.publicKeyJwk, msg.signature, canonical);
      } catch { /* fällt auf die Konto-Signatur zurück */ }
    }
  }

  // Konto-Signatur (635, Schicht 2) als gleichwertiger Echtheits-Nachweis. Sie
  // wird auch dann geprüft, wenn die Geräte-Signatur schon trägt — 941 braucht
  // die Antwort „ist DIESER Konto-Schlüssel belegt?" für die Steckbrief-Prüfung
  // ({@link verifyProfiles}). Am Annahme-Ergebnis ändert das nichts.
  let accountOk = false;
  if (msg.accountKeyJwk && msg.accountSignature) {
    try {
      accountOk = await verifyAnyIdentitySignature(msg.accountKeyJwk, msg.accountSignature, canonical);
    } catch { /* ungültig → zählt nicht */ }
  }

  return { ok: deviceOk || accountOk, accountKeyTrusted: accountOk };
}

/** Ergebnis der Listen-Prüfung: angenommen? und trägt der Konto-Schlüssel (941)? */
interface RosterTrust {
  ok: boolean;
  accountKeyTrusted: boolean;
}

/**
 * 941 (Schritt C): Namen übernehmen, die der Absender für MEINE Geräte vergeben
 * hat. Drei Riegel, alle nötig:
 *
 *  1. **Nur Verwalter.** `contactDeviceId` muss in {@link getVerwalter} stehen.
 *     Ein normaler Kontakt darf meine Geräte nicht benennen — er sähe die neuen
 *     Namen sonst nicht nur, er könnte sie mir auch unterschieben.
 *  2. **Nur mit gültiger Signatur** über den Abschnitt, geprüft gegen dieselben
 *     Schlüssel wie die Liste selbst (Konto-Schlüssel nur, wenn er belegt ist).
 *  3. **Nur meine eigenen Geräte** und nur mit neuerem Stempel — beides prüft
 *     {@link applyPeerDeviceName}; ein Eintrag für ein fremdes Gerät fällt dort
 *     durch, weil er nicht in meiner Konto-Liste steht.
 */
async function applyIncomingPeerProfiles(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
  accountKeyTrusted: boolean,
): Promise<void> {
  const rows = Array.isArray(msg.peerProfiles) ? msg.peerProfiles : [];
  if (!rows.length || !msg.peerProfileSignature) return;
  if (!getVerwalter().includes(contactDeviceId)) return; // Riegel 1

  const canonical = canonicalPeerProfiles(rows);
  let ok = false;
  if (accountKeyTrusted && msg.accountKeyJwk) {
    try { ok = await verifyAnyIdentitySignature(msg.accountKeyJwk, msg.peerProfileSignature, canonical); } catch { ok = false; }
  }
  if (!ok) {
    const senderEntry = msg.devices.find((d) => d.deviceId === msg.senderDeviceId);
    if (!senderEntry?.publicKeyJwk) return;
    try { ok = await verifyAnyIdentitySignature(senderEntry.publicKeyJwk, msg.peerProfileSignature, canonical); } catch { ok = false; }
  }
  if (!ok) return; // Riegel 2

  for (const row of rows) {
    if (!row || typeof row.deviceId !== "string") continue;
    applyPeerDeviceName(row.deviceId, row.name, row.profileAt); // Riegel 3
  }
}

/**
 * 635 (Schicht 2): Lernt den Konto-Schlüssel eines Kontakts per Trust-on-first-use
 * aus einer eingehenden, mit dem Konto-Schlüssel signierten Geräte-Liste.
 *
 * Bewusst NICHT-ablehnend: die Echtheit der GERÄTE-LISTE selbst trägt schon der
 * bereits Ende-zu-Ende authentifizierte 1:1-Kanal (die Pair-Room ist kryptografisch
 * an das bekannte Gerät des Kontakts gebunden) plus die Selbst-Zertifizierung jedes
 * Eintrags ({@link saveContactRoster}). Der Konto-Schlüssel ist der zusätzliche,
 * dauerhafte Identitäts-Anker — er wird nur GELERNT, nie erzwungen:
 *  - Keine Konto-Bindung angeboten (Alt-Client) → nichts lernen.
 *  - Signatur ungültig → nichts lernen (kein Müll binden).
 *  - Kontakt schon gebunden → behalten (TOFU; ein abweichender Schlüssel überschreibt
 *    NIE den ersten — Schutz vor Unterschieben).
 *  - Sonst → den ersten gültig signierten Schlüssel binden (no-op ohne Kontakt-Eintrag,
 *    z.B. Verwalter↔Kind-Linien).
 * Die Geräte-Liste wird in JEDEM Fall normal weiterverarbeitet — ein
 * Konto-Schlüssel-Wechsel (legitime Rotation / Konvergenz) friert einen Kontakt also
 * nie ein.
 */
async function learnAccountKeyFromRoster(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<void> {
  if (!msg.accountKeyJwk || !msg.accountSignature) return;
  const stored = loadContacts().find((c) => c.deviceId === contactDeviceId)?.accountKeyJwk;
  if (stored) return; // schon gebunden → TOFU behält den ersten
  let valid = false;
  try {
    valid = await verifyAnyIdentitySignature(
      msg.accountKeyJwk,
      msg.accountSignature,
      canonicalRoster(msg.devices, msg.updatedAt),
    );
  } catch {
    valid = false;
  }
  if (valid) bindContactAccountKey(contactDeviceId, msg.accountKeyJwk);
}

/**
 * Verarbeitet eine eingehende geteilte Geräte-Liste: lernt (TOFU) den Konto-Schlüssel
 * des Kontakts (635), prüft die Signatur ({@link verifyIncoming} — Geräte- ODER
 * Konto-Signatur muss aufgehen, 691) und speichert die Liste unter der bekannten
 * Geräte-ID des Kontakts. Gibt `true` zurück, wenn gespeichert wurde.
 */
export async function handleIncomingDeviceRoster(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<boolean> {
  if (!contactDeviceId) return false;

  // 941: Das Gegenüber haben wir gerade nachweislich live gesehen — rein lokal
  // vermerken (kein Server-Verlauf, siehe {@link device-last-seen}). Auch dann,
  // wenn die Liste gleich abgelehnt wird: gesehen ist gesehen. Bewusst die
  // `contactDeviceId` des authentifizierten Kanals, NICHT das frei gesetzte
  // `senderDeviceId` aus der Nachricht — sonst könnte ein Absender die
  // Beobachtung einem beliebigen fremden Gerät zuschreiben.
  markDeviceSeen(contactDeviceId);

  // 834o: Verwalter-Linie (Kind ← Verwalter) — die Geräte-Liste an die VERANKERTE
  // Verwalter-Identität binden (nicht mehr zirkulär gegen den mitgelieferten Schlüssel,
  // {@link verifyIncoming}). Nur akzeptieren, wenn die Beglaubigungs-Kette aufgeht (834n):
  // der Absender-/Geräte-Schlüssel hasht self-zertifizierend zur verankerten Verwalter-ID
  // (834b) → beglaubigt den Konto-Schlüssel → der signiert die Liste. Ein Angreifer auf
  // der Leitung hält keinen dieser Schlüssel und kommt nicht durch; der echte Verwalter
  // (mit Beglaubigung aus dem Einrichtungs-Moment) schon. KEIN Rückfall auf TOFU — sonst
  // ließe der Angreifer einfach die Beglaubigung weg. Ein schon gespeicherter Roster
  // bleibt bei Ablehnung erhalten (kein saveContactRoster) — bestehende Links brechen
  // nicht, nur ein Update ohne gültige Kette wird verworfen. Scope ist NUR diese Linie;
  // normale Kontakt-Linien (TOFU) und die Verwalter→Kind-Richtung bleiben unberührt.
  if (getVerwalter().includes(contactDeviceId)) {
    if (msg.senderDeviceId !== contactDeviceId) {
      console.warn('[834o] Verwalter-Roster von abweichendem Absender verworfen');
      return false;
    }
    const senderEntry = msg.devices.find((d) => d.deviceId === msg.senderDeviceId);
    const chainOk = await verifyAccountKeyChain({
      senderDeviceId: contactDeviceId,
      identityPublicKeyJwk: senderEntry?.publicKeyJwk,
      accountKeyJwk: msg.accountKeyJwk,
      accountKeyCert: msg.accountKeyCert,
      payload: canonicalRoster(msg.devices, msg.updatedAt),
      accountSignature: msg.accountSignature,
    });
    if (!chainOk) {
      console.warn('[834o] Verwalter-Roster ohne gültige Beglaubigungs-Kette verworfen');
      return false;
    }
    // Die Kette hat den Konto-Schlüssel an die verankerte Verwalter-Identität
    // gebunden — er darf darum auch die Steckbriefe tragen.
    const withProfiles = await verifyProfiles(msg, true);
    await applyIncomingPeerProfiles(contactDeviceId, msg, true);
    forgetOutdatedOwnNames(msg, withProfiles);
    return saveContactRoster(contactDeviceId, msg.devices, msg.updatedAt, withProfiles);
  }

  // Normale Kontakt-Linie (unverändert): TOFU-Konto-Schlüssel + verifyIncoming.
  await learnAccountKeyFromRoster(contactDeviceId, msg);
  const trust = await verifyIncoming(msg);
  if (!trust.ok) return false;
  const withProfiles = await verifyProfiles(msg, trust.accountKeyTrusted);
  await applyIncomingPeerProfiles(contactDeviceId, msg, trust.accountKeyTrusted);
  forgetOutdatedOwnNames(msg, withProfiles);
  return saveContactRoster(contactDeviceId, msg.devices, msg.updatedAt, withProfiles);
}

/**
 * 941 (Schritt C): Hat der Besitzer eines seiner Geräte NEUER benannt als ich,
 * lasse ich meinen selbst vergebenen Namen fallen. Sonst überschriebe mein alter
 * Name seinen neuen bei jedem Verbinden wieder — die beiden Seiten würden sich
 * gegenseitig endlos umbenennen. Greift nur, wenn seine Steckbriefe überhaupt
 * gültig signiert waren.
 */
function forgetOutdatedOwnNames(msg: DeviceRosterMessage, profilesTrusted: boolean): void {
  if (!profilesTrusted) return;
  for (const d of msg.devices) {
    if (d?.deviceId) dropPeerDeviceNameIfOlder(d.deviceId, d.profileAt);
  }
}
