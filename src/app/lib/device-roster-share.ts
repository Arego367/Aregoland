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
 *
 * 1500 — WAS DIESE SIGNATUREN NICHT SAGEN, und was der Beweis daneben sagt.
 * `canonicalRoster` deckt Geräte + Zeitstempel. Nicht gedeckt sind die zwei
 * Fragen, an denen eine BERECHTIGUNG hängt:
 *   • Wer sind die aufgeführten Geräte? Über alle außer dem Absender war die
 *     Liste reiner Absender-Text — Ben trägt Annas Gerät in seine eigene Liste
 *     und unterschreibt ECHT (gemessen 1414bn).
 *   • Wessen Liste ist das? Der Absender steht AUSSERHALB der Unterschrift, also
 *     bleibt eine echte Liste echt, wenn ein Dritter sie über die eigene Leitung
 *     weiterreicht (gemessen 1477x/1501d).
 * Beides beantwortet ein EIGENER, zusätzlicher Beweis: `rosterAttestation`,
 * gebaut in {@link buildMyDeviceRosterMessage}, geprüft in
 * {@link verifyRosterAttestation}. Die alten Signaturen bleiben Byte für Byte,
 * wie sie waren — ein Gerät mit älterem Stand überliest das neue Feld und
 * verhält sich exakt wie vorher (**S15**).
 *
 * VERWORFEN WIRD DESWEGEN NICHTS. Eine Liste ohne Beweis wird angenommen und
 * gespeichert wie bisher; sie zählt als Behauptung und trägt keine Berechtigung
 * ({@link person-identity} `provenOnly`). Das ist Absicht und nicht Bequemlichkeit:
 * eine FEHLENDE Liste ist gemessen die Lage, in der die Behauptung durchkommt
 * (1501d, Weg 1) — Verwerfen wäre hier nicht die sichere Seite (**P14**, **P16**).
 */

import { loadIdentity, getSigningKey, requiresTouchToSign, getVerwalter } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountRoster, getShareUpdatedAt, applyPeerDeviceName, type AccountDevice } from "@/app/lib/account-devices";
import { saveContactRoster, getAttestedContactDevices, getAllContactRosters, dropContactProfiles, type ContactDevicesProvenDetail } from "@/app/lib/contact-device-rosters";
import { attestableDevices, canonicalRosterAttestation } from "@/app/lib/roster-attestation";
import { getAllPeerDeviceNames, dropPeerDeviceNameIfOlder } from "@/app/lib/peer-device-names";
import { loadContacts, bindContactAccountKey, isBlocked } from "@/app/auth/contacts";
import { deriveRoomId } from "@/app/auth/share";
import { getAccountKeyLineage, getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { absorbAccountKeySuccessions, accountKeyFingerprint, isAccountKeyContested, judgeAccountKeyAgainstPin } from "@/app/lib/account-key-lineage";
import { ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyChain } from "@/app/lib/account-key-cert";
import { markDeviceSeen } from "@/app/lib/device-last-seen";
import type { DeviceRosterMessage } from "@/app/lib/p2p-manager";
import { localKey } from "@/app/lib/local-store";
import { nestCardFor, absorbContactNestCard } from "@/app/lib/nest/nest-card";
import { isMyChild, loadLinkedChildren } from "@/app/lib/guardian-children";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// The cache key's door declaration (its reads and writes are the core's).
localKey("aregoland_account_devices_share_sig", {
  stays: "cache",
  why: "Zwischengespeicherte Signatur der Geräte-Liste je Versions-Stempel, jederzeit neu erzeugbar.",
});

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

/**
 * 5146: the anchor a roster peer is known under — the contact's own id (also
 * for one of its further, attested devices), a child's or a guardian's id —
 * or null. My Nest keeps one line key per anchor.
 */
export function rosterAnchorOf(peerId: string): string | null {
  if (!peerId) return null;
  const contacts = loadContacts();
  if (contacts.some((c) => c.deviceId === peerId) || isMyChild(peerId) || getVerwalter().includes(peerId)) return peerId;
  const owner = contacts.find((c) => c.deviceId && getAttestedContactDevices(c.deviceId).some((d) => d.deviceId === peerId));
  return owner?.deviceId ?? null;
}

/**
 * 5146: everyone who gets my device list (and with it my Nest card), by
 * anchor, with the device ids I know of each — what my device registers at
 * my Nest (`keepContactLines` in `nest-card.ts`). 5146f: a blocked contact is
 * not in it — its key at my Nest is dropped like a removed contact's (CEO 5146c Q2 A).
 */
export function nestLineContacts(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of loadContacts()) {
    if (!c.deviceId || isBlocked(c.deviceId)) continue;
    out[c.deviceId] = getAttestedContactDevices(c.deviceId).map((d) => d.deviceId);
  }
  for (const child of loadLinkedChildren()) if (child.childId && !out[child.childId]) out[child.childId] = [];
  for (const v of getVerwalter()) if (v && !out[v]) out[v] = [];
  return out;
}

/**
 * 3977: Wer die STECKBRIEFE meiner Geräte bekommt (Name, Art, Hülle,
 * App-Version) — nur die Familien-Linie: ein Verwalter zeigt die Geräte seines
 * Kindes mit Namen (Einstellungen → Familie) und benennt sie um, ein Kind
 * bekommt diese Namen zurück. Ein gewöhnlicher Kontakt zeigt die Geräte eines
 * anderen nirgends an; er braucht für Anruf und Chat nur Kennung, Schlüssel und
 * Hauptgerät-Marke, und mehr geht an ihn nicht hinaus (DSGVO Art. 5 Abs. 1 lit. c).
 */
export function isFamilyRosterPeer(peerId: string): boolean {
  if (!peerId) return false;
  return isMyChild(peerId) || getVerwalter().includes(peerId);
}

/** 3977: Ein Geräte-Eintrag ohne seinen Steckbrief. */
function withoutProfile(device: AccountDevice): AccountDevice {
  const { name: _name, kind: _kind, shell: _shell, appVersion: _appVersion, profileAt: _profileAt, ...rest } = device;
  return rest;
}

/**
 * 3977: Steckbriefe, die gewöhnliche Kontakte vor 3977 mitbekamen, beim Start
 * aus deren gespeicherten Listen streichen. Nur Kontakte aus der Kontaktliste,
 * die nicht zur Familie gehören — ein verknüpftes Kind steht dort nicht, und
 * seine Namen gehen auch dann nicht verloren, wenn die Familien-Daten noch
 * nicht gelesen wären.
 */
export function dropStrangerRosterProfiles(): boolean {
  const contacts = new Set(loadContacts().map((c) => c.deviceId));
  const strangers = getAllContactRosters()
    .map((r) => r.knownDeviceId)
    .filter((id) => contacts.has(id) && !isFamilyRosterPeer(id));
  return dropContactProfiles(strangers);
}

/**
 * 2952: The pair rooms this device should join because devices of a contact
 * just became PROVEN ({@link CONTACT_DEVICES_PROVEN_EVENT}).
 *
 * Why it is needed: a pair room only carries traffic when BOTH sides joined it,
 * and nothing joined the room to a contact's ADDITIONAL device — not the start
 * (it connects the chats, keyed on the anchor), not the device list arriving.
 * Only a wakeup did, and a tab without a push subscription never gets one. So a
 * contact's freshly linked device wrote into a room nobody listened in, and its
 * message (and its history-restore ask) waited until a reload.
 *
 * Narrow on purpose: only devices that are proven NOW (re-read here, not taken
 * from the event), only for a roster peer that is not blocked, never a blocked
 * device and never this device itself. A claimed device never gets a room.
 */
export function pairRoomsForProvenDevices(myDeviceId: string, detail: ContactDevicesProvenDetail | null | undefined): string[] {
  if (!myDeviceId || !detail?.contactDeviceId || !Array.isArray(detail.added)) return [];
  const contact = detail.contactDeviceId;
  if (isBlocked(contact) || !isRosterPeer(contact)) return [];
  const proven = new Set(getAttestedContactDevices(contact).map((d) => d.deviceId));
  return detail.added
    .filter((id) => typeof id === "string" && id && id !== myDeviceId && id !== contact)
    .filter((id) => proven.has(id) && !isBlocked(id))
    .map((id) => deriveRoomId(myDeviceId, id));
}

/** Deterministische Serialisierung der Liste fürs Signieren/Prüfen. */
export function canonicalRoster(devices: AccountDevice[], updatedAt: string): string {
  return rostersAsk<string>({ q: "canonRoster", devices: JSON.stringify(devices), updatedAt: JSON.stringify(updatedAt) });
}

/**
 * 941: Deterministische Serialisierung NUR der Steckbrief-Felder (Name, Art,
 * App-Version je Gerät). BEWUSST getrennt von {@link canonicalRoster} und mit
 * eigener Signatur — die alte kanonische Form bleibt damit Byte für Byte, wie
 * sie war. Ein Gerät mit älterem Stand prüft weiter nur `signature`, überliest
 * die Steckbrief-Felder und nimmt die Liste unverändert an; es gibt keinen
 * Stichtag, an dem alle Geräte gleichzeitig umsteigen müssten.
 */
export function canonicalProfiles(devices: AccountDevice[]): string {
  return rostersAsk<string>({ q: "canonProfiles", devices: JSON.stringify(devices) });
}

/**
 * 941 (Schritt C): Kanonische Form der Namen, die ICH für Geräte des Empfängers
 * vergeben habe. Wieder ein eigener Abschnitt mit eigener Signatur, damit die
 * beiden schon bestehenden kanonischen Formen unangetastet bleiben.
 */
export function canonicalPeerProfiles(rows: PeerProfileRow[]): string {
  return rostersAsk<string>({ q: "canonPeer", rows: JSON.stringify(rows) });
}

interface SigCache { updatedAt: string; signature: string; }

/**
 * 3906p: the signed forms, the signature cache and the stores behind them run
 * in the core's account card (part `rosters`, start module,
 * `core/src/cards/account/rosters.rs`); values cross as JSON text.
 */
function rostersAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { rosters: question });
}


/** The cached signature of this list version, or `null`. */
export function cachedRosterSignature(updatedAt: string): string | null {
  return rostersAsk<string | null>({ q: "cachedSig", updatedAt });
}

export function writeSigCache(cache: SigCache): void {
  actCard(CoreCard.Account, { rosters: { op: "writeSig", updatedAt: cache.updatedAt, signature: cache.signature } });
}

/** Eine Zeile des `peerProfiles`-Abschnitts (941, Schritt C). */
interface PeerProfileRow { deviceId: string; name: string; profileAt: string; }

/**
 * 941 (Schritt C): Welche selbst vergebenen Namen gehören zu DIESEM Empfänger?
 * Nur Namen für seine eigenen Geräte — also für sein bekanntes Gerät selbst oder
 * für eines aus seiner geteilten Liste. Damit erfährt kein Kontakt, welche Namen
 * ich für die Geräte eines anderen vergeben habe.
 *
 * DIESE ZUSAGE HIELT NICHT, und sie stand hier schon, bevor sie hielt (gemessen
 * 1561t). „Seine geteilte Liste" war die ROHE, also die BEHAUPTETE: ein Kontakt
 * schreibt die Kennung eines Dritten in seine eigene Liste — ohne jedes
 * Zertifikat, der beglaubigte Teil blieb dabei leer — und bekam den Namen
 * mitgeschickt, den ich privat für das Gerät dieses Dritten vergeben habe. Das
 * ist dieselbe Bauform wie der Rest von 1561 und dieselbe Regel: **S13**, hinaus
 * geht nichts über einen Nutzer, egal wer fragt. Aufgefächert wird seither nur
 * der BELEGTE Teil ({@link getAttestedContactDevices}).
 *
 * Der Anker bleibt drin (**P16**): `peerId` ist das Gerät, an das ich gerade
 * sende — keine Behauptung, sondern die Adresse selbst. Enger wird allein der
 * Kreis der Geschwister-Geräte, die niemand belegt hat.
 *
 * Was das kostet, und warum es klein ist: Teilt die Gegenseite eine Liste ohne
 * Beglaubigung, bekommt sie meinen Namen nur noch für ihr bekanntes Gerät, nicht
 * für die übrigen. Wirkung hat der Abschnitt beim Empfänger ohnehin nur in der
 * VERWALTER-Beziehung ({@link applyIncomingPeerProfiles}, Riegel 1) — es fällt
 * also nichts aus, was ein normaler Kontakt je gesehen hätte, und es heilt,
 * sobald eine beglaubigte Liste ankommt.
 */
function peerProfilesFor(peerId: string): PeerProfileRow[] {
  if (!peerId) return [];
  const theirs = new Set<string>([peerId, ...getAttestedContactDevices(peerId).map((d) => d.deviceId)]);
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
  const roster = getAccountRoster();
  if (!roster.length) return null;
  // 3977: Steckbriefe nur an die Familien-Linie ({@link isFamilyRosterPeer}).
  // Die signierten Formen (Liste, Beweis) decken sie nicht — beide bleiben gleich.
  const devices = peerId && isFamilyRosterPeer(peerId) ? roster : roster.map(withoutProfile);
  const updatedAt = getShareUpdatedAt();

  const canonical = canonicalRoster(devices, updatedAt);

  let signature = "";
  const cached = cachedRosterSignature(updatedAt);
  if (cached !== null) {
    signature = cached;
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

  // 1500: der Herkunfts- und Geräte-Beweis. Eigene kanonische Form, eigene
  // Signatur — mit dem KONTO-Schlüssel (Software, kein Touch), denn nur der
  // trägt die Kette bis zur Beglaubigung je Gerät. Er entsteht nur, wenn dieses
  // Gerät selbst beglaubigt in der Liste steht: der Empfänger verankert die
  // Prüfung auf der Kanal-Kennung, und ohne den eigenen Eintrag könnte er sie
  // gar nicht führen. Fehlt etwas davon, geht die Liste wie bisher ohne Beweis
  // raus — sie zählt dann als Behauptung, sie fällt nicht durch.
  let rosterAttestation: string | null = null;
  const attestable = attestableDevices(devices);
  if (accountKeyJwk && attestable.some((d) => d.deviceId === identity.deviceId)) {
    rosterAttestation = await signWithAccountKey(
      canonicalRosterAttestation(identity.deviceId, attestable, updatedAt),
    );
  }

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

  // 5146: with only THIS recipient's own key to my Nest's line.
  const nestCard = accountKeyJwk ? nestCardFor(peerId ? rosterAnchorOf(peerId) : null) : null;

  return {
    _t: "device_roster",
    senderDeviceId: identity.deviceId,
    devices,
    updatedAt,
    signature,
    ...(accountKeyJwk && accountSignature ? { accountKeyJwk, accountSignature } : {}),
    ...(accountKeyJwk && accountSignature && accountKeyCert ? { accountKeyCert } : {}),
    ...(rosterAttestation ? { rosterAttestation } : {}),
    // 1843: die eigene Nachfolge-Kette — damit jeder Empfänger die Vorgänger
    // dieses Konto-Schlüssels als abgelöst kennt.
    ...(accountKeyJwk && getAccountKeyLineage().length ? { accountKeyLineage: getAccountKeyLineage() } : {}),
    ...(profileSignature ? { profileSignature } : {}),
    ...(peerProfileSignature ? { peerProfiles, peerProfileSignature } : {}),
    // 4220az: which device takes deliveries while none of mine is online.
    ...(nestCard ? { nest: nestCard } : {}),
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
 *
 * 1500 — DIE BINDUNG HÄNGT SEITDEM AN DER LEITUNG, nicht mehr am Listen-Inhalt.
 * Bis hierher genügte eine gültige Signatur über `canonicalRoster`, und die deckt
 * Geräte + Zeitstempel, NICHT den Absender: wer eine ECHTE, unveränderte Liste
 * über die eigene Leitung weiterreichte, bekam den Konto-Schlüssel ihrer
 * Eigentümerin an sich gebunden — und der Konto-Schlüssel-Hebel (693) im
 * Personen-Index führte danach beide zusammen (gemessen 1477x, Hälfte β in
 * 1501d).
 *
 * DIE TRAGENDE ZEILE IST DER ANKER — `msg.devices.find(d => d.deviceId ===
 * contactDeviceId)`: wer ausliefert, muss in der Liste stehen, die er
 * ausliefert. Eine weitergereichte Liste kennt den Ausliefernden nicht und fällt
 * dort durch. Gemessen (1500a): Anker + Kette weg (Stand vor 1500) → 1 rote
 * Prüfung; nur die Kette gegen die alte Signatur getauscht, Anker stehen
 * gelassen → alles grün. Die Kette ist der zweite Riegel (sie belegt zusätzlich,
 * dass der Anker GENAU DIESEN Konto-Schlüssel beglaubigt hat); sie ersetzt den
 * Anker nicht, und wer den Anker wegnimmt, macht den Weg wieder auf.
 *
 * RESTFLÄCHE (**P14**): Ein Absender ohne Konto-Beglaubigung — App-Fassung von
 * vor 834, oder ein Fingerabdruck-Konto vor seinem Einrichtungs-Moment — bindet
 * hier nicht mehr. Verloren geht damit nur, was 693 an ANZEIGE beitrug: die
 * selbst-heilende Rest-Kante aus 691 (eine Person kurz doppelt, bis der
 * Roster-Abgleich nachzieht). Die Liste selbst wird unverändert angenommen und
 * gespeichert, Anruf und Chat erreichen weiter alle Geräte. Sobald die
 * Beglaubigung da ist, bindet der nächste Empfang (`ensureAccountKeyCert` stößt
 * das Neu-Teilen selbst an).
 */
async function learnAccountKeyFromRoster(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<void> {
  if (!msg.accountKeyJwk || !msg.accountSignature) return;
  const stored = loadContacts().find((c) => c.deviceId === contactDeviceId)?.accountKeyJwk;
  if (stored) return; // schon gebunden → TOFU behält den ersten
  // Der Eintrag des AUSLIEFERNDEN in seiner eigenen Liste trägt die Verankerung.
  // Seine Beglaubigung steht dort (1221k); ältere Absender legen nur die
  // Nachricht-weite bei — die zählt genauso, `verifyAccountKeyCertificate`
  // bindet sie ohnehin an den Schlüssel der Kanal-Kennung.
  const anchor = msg.devices?.find((d) => d?.deviceId === contactDeviceId);
  if (!anchor?.publicKeyJwk) return;
  // 1559: Der Beleg, unter dem die Kette aufgeht, wird MIT gebunden — der
  // Personen-Index (synchron) erkennt einen bewiesenen Anker daran, dass sein
  // Beleg danebenliegt, und wer will, kann ihn nachrechnen. Ohne Beleg bindet
  // `bindContactAccountKey` seit 1559 nichts mehr; hier ist er immer da, weil
  // die Kette sonst gar nicht erst aufginge.
  const cert = anchor.accountKeyCert ?? msg.accountKeyCert;
  const valid = await verifyAccountKeyChain({
    senderDeviceId: contactDeviceId,
    identityPublicKeyJwk: anchor.publicKeyJwk,
    accountKeyJwk: msg.accountKeyJwk,
    accountKeyCert: cert,
    payload: canonicalRoster(msg.devices, msg.updatedAt),
    accountSignature: msg.accountSignature,
  });
  // 1843: Einen Schlüssel, um den gestritten wird (ein Vorgänger hat mehr als
  // ein Ende), bindet niemand neu — das wäre genau der Gegen-Wechsel eines
  // entfernten Geräts, zum Anker gemacht. Abgelöste fallen schon in der Kette.
  if (valid && cert && !(await isAccountKeyContested(msg.accountKeyJwk, msg.accountKeyLineage))) {
    bindContactAccountKey(contactDeviceId, msg.accountKeyJwk, cert);
  }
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

  // 1843: Die Nachfolge-Kette zuerst — jede Prüfung unten soll schon wissen,
  // welche Konto-Schlüssel abgelöst sind. (Der Empfangs-Weg nimmt sie ohnehin
  // auf; hier wird darauf GEWARTET.)
  await absorbAccountKeySuccessions(msg.accountKeyLineage, contactDeviceId);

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
    // 1500: Auch auf dieser Linie entscheidet der Beweis, WELCHE Geräte belegt
    // sind. Die Verwalter-Kette oben bindet die Liste an den Verwalter, sagt
    // aber nichts über die AUFGEFÜHRTEN Geräte — das ist Glied 4, und das steht
    // in `verifyRosterAttestation`. 1606: gerufen wird die Prüfung jetzt vom
    // Speicher selbst, nicht mehr hier — hier wandert nur noch die NACHRICHT
    // hinüber, nicht ein fertiges Urteil über sie.
    // 4220az: the chain bound the account key to the guardian — it may name the Nest.
    if (msg.nest) await absorbContactNestCard(contactDeviceId, msg.nest, msg.accountKeyJwk);
    const savedGuardian = await saveContactRoster(contactDeviceId, msg, withProfiles);
    forgetOutdatedOwnNames(contactDeviceId, msg, withProfiles);
    return savedGuardian;
  }

  // Normale Kontakt-Linie: TOFU-Konto-Schlüssel + verifyIncoming — beides
  // unverändert, damit ein Absender mit älterem Stand weiter durchkommt (S15).
  await learnAccountKeyFromRoster(contactDeviceId, msg);
  const trust = await verifyIncoming(msg);
  if (!trust.ok) return false;
  // 2943: „Die Konto-Signatur geht auf" ist zirkulär — geprüft wird gegen den
  // MITGELIEFERTEN Schlüssel, den jeder selbst erzeugen kann. Steckbriefe trägt
  // der Konto-Schlüssel darum nur, wenn er der an diesen Kontakt GEBUNDENE ist
  // (oder dessen belegter Nachfolger); sonst bleibt der Geräte-Schlüssel.
  const keyTrusted = trust.accountKeyTrusted
    && await accountKeyPinnedFor(contactDeviceId, msg.accountKeyJwk, msg.accountKeyLineage);
  // 3977: Steckbriefe nimmt nur die Familien-Linie an; ein gewöhnlicher
  // Kontakt mit älterem Stand schickt sie noch mit, sie werden nicht abgelegt.
  const withProfiles = isFamilyRosterPeer(contactDeviceId) && await verifyProfiles(msg, keyTrusted);
  await applyIncomingPeerProfiles(contactDeviceId, msg, keyTrusted);
  // 1500: Die Liste wird angenommen wie bisher — ZUSÄTZLICH wird festgehalten,
  // welche Geräte sie BELEGT. Leer heißt „Behauptung": nichts fällt durch, es
  // trägt nur keine Berechtigung (P14/P16, siehe `person-identity.ts`). 1606: den
  // Beweis rechnet der Speicher selbst, siehe oben.
  // 4220az: a Nest card counts only under the account key pinned to this contact.
  if (msg.nest && keyTrusted) await absorbContactNestCard(contactDeviceId, msg.nest, msg.accountKeyJwk);
  const saved = await saveContactRoster(contactDeviceId, msg, withProfiles);
  forgetOutdatedOwnNames(contactDeviceId, msg, withProfiles);
  return saved;
}

/** 2943: Ist dieser Konto-Schlüssel der an den Kontakt gebundene (oder sein belegter Nachfolger)? */
async function accountKeyPinnedFor(
  contactDeviceId: string,
  key: JsonWebKey | undefined,
  lineage: readonly unknown[] | undefined,
): Promise<boolean> {
  if (!key) return false;
  const pinned = loadContacts().find((c) => c.deviceId === contactDeviceId)?.accountKeyJwk;
  if (!pinned) return false;
  const pinFp = await accountKeyFingerprint(pinned);
  const verdict = await judgeAccountKeyAgainstPin(pinFp, key, lineage ?? null);
  return verdict === "same" || verdict === "successor";
}

/**
 * 941 (Schritt C): Hat der Besitzer eines seiner Geräte NEUER benannt als ich,
 * lasse ich meinen selbst vergebenen Namen fallen. Sonst überschriebe mein alter
 * Name seinen neuen bei jedem Verbinden wieder — die beiden Seiten würden sich
 * gegenseitig endlos umbenennen. Greift nur, wenn seine Steckbriefe überhaupt
 * gültig signiert waren.
 */
function forgetOutdatedOwnNames(contactDeviceId: string, msg: DeviceRosterMessage, profilesTrusted: boolean): void {
  if (!profilesTrusted) return;
  // 2943: nur für Geräte, die diese Liste BELEGT (oder der Absender selbst) —
  // sonst könnte ein Dritter das Gerät meines Kindes mit einem neueren Stempel
  // aufführen und meinen Namen dafür fallen lassen.
  const own = new Set<string>([contactDeviceId, ...getAttestedContactDevices(contactDeviceId).map((d) => d.deviceId)]);
  for (const d of msg.devices) {
    if (d?.deviceId && own.has(d.deviceId)) dropPeerDeviceNameIfOlder(d.deviceId, d.profileAt);
  }
}
