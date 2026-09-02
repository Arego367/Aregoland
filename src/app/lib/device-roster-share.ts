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
import { saveContactRoster, getAttestedContactDevices } from "@/app/lib/contact-device-rosters";
import { getAllPeerDeviceNames, dropPeerDeviceNameIfOlder } from "@/app/lib/peer-device-names";
import { loadContacts, bindContactAccountKey } from "@/app/auth/contacts";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyCertificate, verifyAccountKeyChain } from "@/app/lib/account-key-cert";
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
 * Domänen-Trenner des Herkunfts- und Geräte-Beweises (1500). Diese Signatur darf
 * mit keiner anderen verwechselbar sein — insbesondere nicht mit der über
 * {@link canonicalRoster}, die dieselben Geräte in anderer Form deckt.
 */
const ROSTER_ATTEST_DOMAIN = "aregoland-contact-device-roster:v1:";

/**
 * 1500: WELCHE Geräte einer Liste beglaubigt werden können — genau die, die ihre
 * eigene Konto-Beglaubigung mitbringen. Die Menge wird auf beiden Seiten GLEICH
 * abgeleitet (Sender beim Signieren, Empfänger beim Prüfen), darum steht sie
 * nicht eigens in der Nachricht.
 *
 * Warum eine Teilmenge und nicht alles-oder-nichts: Ein einzelnes Geschwister
 * ohne Beglaubigung (Alt-Gerät, Fingerabdruck-Konto vor seinem Einrichtungs-
 * Moment) darf nicht den Beweis für alle anderen kosten — dieselbe Entscheidung
 * wie in `buildOwnMemberDevices` („lieber ein Gerät zu wenig"). Es bleibt in der
 * Liste, es ist nur nicht bewiesen.
 *
 * Und weil die Menge aus dem Inhalt folgt, ist sie manipulations-fest: wer eine
 * Beglaubigung wegnimmt oder eine dazuerfindet, ändert die Menge und damit die
 * kanonische Form — die Signatur geht dann nicht mehr auf. Das kostet den
 * Beweis (Behauptung statt Beweis), es erschleicht keinen.
 */
function attestableDevices(devices: AccountDevice[]): AccountDevice[] {
  if (!Array.isArray(devices)) return [];
  return devices.filter((d) => !!d?.deviceId && !!d.publicKeyJwk && !!d.accountKeyCert);
}

/**
 * 1500: Kanonische Form des Herkunfts- und Geräte-Beweises.
 *
 * `sender` ist die Kennung dessen, der die Liste AUSLIEFERT. Der Empfänger setzt
 * dort seine eigene Sicht ein — die Kennung des authentifizierten Kanal-Partners
 * —, nicht das frei gesetzte `msg.senderDeviceId`. Eine weitergereichte Liste
 * bildet darum beim Empfänger einen anderen String als beim Aussteller.
 *
 * ⚠️ DIE KANAL-KENNUNG BINDET DREIFACH. Wer eine der drei Zeilen ausbaut, weil
 * eine andere dasteht, bekommt kein einziges Rot — und beim zweiten Griff ist
 * Weg 2α offen. Gemessen gegen 65ff3fd2, jeder Mutant vorher im Baum belegt:
 *
 *  1. **Anker-Nachschlag** ({@link verifyRosterAttestation}: `find(d.deviceId
 *     === contactDeviceId)` + `if (!anchor) return []`) — der Kurzschluss.
 *     ALLEIN heraus → 0 von 4 rot.
 *  2. **`senderDeviceId: contactDeviceId` in der Kette** (Glied 1) — die Zeile,
 *     die wirklich RECHNET: der genommene Eintrag muss zur Kanal-Kennung hashen.
 *     ALLEIN heraus → 0 von 4 rot.
 *  3. **`sender` in dieser kanonischen Form** — die Nicht-Übertragbarkeit.
 *     ALLEIN heraus → 4 von 4 rot (2 Prüfungen).
 *
 * 1 und 2 sind mit Zusicherungen prinzipiell NICHT trennbar: der Nachschlag
 * garantiert `anchor.deviceId === contactDeviceId`, beide rechnen also immer
 * dasselbe. Wer nur „Anker und `sender`" als Paar schützt, lässt ausgerechnet 2
 * ungedeckt — und das ist die, die rechnet.
 *
 * ZU 3 GEHÖRT EINE ABGRENZUNG, sonst liest der Nächste hier eine Gefahr, die es
 * nicht gibt. Der Satz, der hier bis 1501r stand — `sender` sei „unter
 * Geschwister-Geräten desselben Kontos folgenlos" — war RICHTIG: was er dort
 * verhindert, ist harmlos, Handy und PC sind ohnehin dieselbe Person. Gegen den
 * FREMDEN greifen 1 und 2. Falsch war nur der Schluss, man dürfe ihn deshalb
 * ausbauen: fällt der Anker, hält `sender` allein (gemessen — Anker ganz heraus,
 * beide Läufe grün; alle drei zusammen heraus, 8 rote Prüfungen).
 *
 * Die einzige Lage, in der man 3 überhaupt arbeiten SIEHT, ist das
 * Geschwister-Weiterreichen: das ZWEITgerät liefert die Liste des ERSTgeräts aus,
 * der Anker ist dabei erfüllt, und es fällt allein an Glied 3. Genau das hält
 * `tests/guardian-bypass-roster.smoke.mjs` (Abschnitt 8) fest — als
 * RIEGEL-ISOLIERUNG, nicht als Angriff.
 *
 * ⚠️ UND DORT VERSAGEN 1 UND 2 NICHT, sie sind ERFÜLLT (Präzisierung des Testers,
 * 1501v). `sender` ist dort nicht der einzige Riegel, der greift, sondern der
 * einzige, der das ERGEBNIS ändert — die anderen beiden haben nichts zu
 * beanstanden. Der Unterschied ist keine Wortklauberei: „die anderen zwei
 * versagen hier" lädt dazu ein, einen Riegel gegen Geschwister-Geräte zu bauen,
 * und der wäre ein zweites Loch (ein Konto erreicht seine eigenen Geräte nicht
 * mehr).
 *
 * WAS DABEI AUF DEM SPIEL STEHT, ist ohnehin nur der BEWEIS, nicht die Liste:
 * der Eintrag wird so oder so abgelegt (gemessen: 2 Geräte abgelegt, 0
 * beglaubigt), `sender` entscheidet allein, ob er als Beweis zählt. Und was der
 * Beweis behaupten würde, wäre wahr — beide Einträge tragen dieselbe
 * Konto-Beglaubigung. Wer dagegen NICHT selbst beglaubigt in der ausgelieferten
 * Liste steht, gewinnt auch ohne `sender` nichts: Fremder liefert dieselbe Liste
 * aus → 2 abgelegt, 0 beglaubigt, kein Bypass. Dort greift der Anker.
 *
 * Die alte Zahl „Anker weg → 3 rote Prüfungen" reproduziert nicht mehr; das
 * `return []` ersatzlos zu streichen läuft in einen Null-Zugriff und bricht den
 * Lauf ab (0 Prüfungen), statt Zusicherungen umzuwerfen.
 *
 * Je Gerät stehen ID, Schlüssel und Beglaubigung drin — die Form aus
 * `space-member-devices.ts` (1221k), damit an der Liste nichts austauschbar ist,
 * ohne die Unterschrift zu brechen. `main` kommt mit, weil daran die kanonische
 * Personen-Kennung hängt.
 */
function canonicalRosterAttestation(
  senderDeviceId: string,
  devices: AccountDevice[],
  updatedAt: string,
): string {
  const sorted = devices
    .map((d) => ({
      id: d.deviceId,
      key: JSON.stringify({ kty: d.publicKeyJwk?.kty, crv: d.publicKeyJwk?.crv, x: d.publicKeyJwk?.x, y: d.publicKeyJwk?.y }),
      cert: d.accountKeyCert,
      main: d.isMain === true,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return ROSTER_ATTEST_DOMAIN + JSON.stringify({ sender: senderDeviceId, devices: sorted, updatedAt });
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

  return {
    _t: "device_roster",
    senderDeviceId: identity.deviceId,
    devices,
    updatedAt,
    signature,
    ...(accountKeyJwk && accountSignature ? { accountKeyJwk, accountSignature } : {}),
    ...(accountKeyJwk && accountSignature && accountKeyCert ? { accountKeyCert } : {}),
    ...(rosterAttestation ? { rosterAttestation } : {}),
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
 * 1500: DER BEWEIS. Liefert die Geräte-Kennungen, die diese Liste BELEGT — leer,
 * wenn sie nur behauptet.
 *
 * Verankert wird auf `contactDeviceId`, der Kennung des authentifizierten
 * Kanal-Partners. Was der Absender über sich selbst in die Nachricht schreibt
 * (`msg.senderDeviceId`), geht in diese Prüfung NICHT ein — es ist eine
 * Behauptung, und die gilt nicht (**S17**).
 *
 * DER ANKER IST DIE TRAGENDE ZEILE: `attestable.find(d => d.deviceId ===
 * contactDeviceId)`. Wer ausliefert, muss beglaubigt in der Liste STEHEN, die er
 * ausliefert — und in der Liste stehen kann nur, wer den privaten Geräte-
 * Schlüssel zu seiner Kanal-Kennung hält (die Kennung ist dessen Fingerabdruck,
 * und die Leitung ist daran gebunden). Damit fällt die weitergereichte Liste,
 * ohne dass irgendetwas an ihrem Inhalt geprüft sein müsste. Gemessen: Anker
 * weg → 3 rote Prüfungen; `sender` aus der signierten Form weg → alles grün.
 *
 * Vier Glieder, wie beim Haus-Beweis (`space-member-devices.ts`, 1221k):
 *  1. Die KANAL-Kennung hasht self-zertifizierend zum Geräte-Schlüssel ihres
 *     Eintrags — der Anker, siehe oben.
 *  2. Dieser Geräte-Schlüssel hat GENAU DIESEN Konto-Schlüssel beglaubigt.
 *  3. Der Konto-Schlüssel unterschreibt die kanonische Form (in der zusätzlich
 *     die Kanal-Kennung steht).
 *  4. JEDES aufgeführte Gerät belegt seine Konto-Zugehörigkeit SELBST. Das kann
 *     der Aussteller nicht für ein fremdes Gerät erfinden — dafür bräuchte er
 *     dessen privaten Geräte-Schlüssel.
 *
 * Glied 1 schließt das Weiterreichen (1477x/1501d), Glied 4 das Einkopieren
 * fremder Geräte (1414bn — Glied 4 ausgebaut: 2 rote Prüfungen). Beides in EINER
 * Signatur, weil beide Hälften dieselbe kanonische Form decken.
 */
async function verifyRosterAttestation(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<string[]> {
  if (!msg.rosterAttestation || !msg.accountKeyJwk || !contactDeviceId) return [];
  const attestable = attestableDevices(msg.devices);
  // Glied 1 braucht den Eintrag des Ausliefernden. Fehlt er, ist die Liste nicht
  // seine — dann bleibt sie eine Behauptung (und wird trotzdem gespeichert).
  const anchor = attestable.find((d) => d.deviceId === contactDeviceId);
  if (!anchor) return [];
  if (!(await verifyAccountKeyChain({
    senderDeviceId: contactDeviceId,
    identityPublicKeyJwk: anchor.publicKeyJwk,
    accountKeyJwk: msg.accountKeyJwk,
    accountKeyCert: anchor.accountKeyCert,
    payload: canonicalRosterAttestation(contactDeviceId, attestable, msg.updatedAt),
    accountSignature: msg.rosterAttestation,
  }))) return [];
  // Glied 4 je Gerät. Wer durchfällt, verliert SEINEN Beweis — nicht den der
  // anderen (1500n). Vorher stand hier ein `return []`, und damit kostete ein
  // einziger nicht aufgehender Eintrag die ganze Liste ihren Beweis.
  //
  // WARUM DAS DEN ANGRIFF NICHT ÖFFNET (gemessen, nicht abgeleitet): 1414bn ist
  // das Einkopieren eines FREMDEN Geräts. Dessen Beglaubigung läuft über ein
  // fremdes Konto und fällt hier durch — es kommt also gar nicht erst in die
  // Menge hinein. Der Angreifer gewinnt durch das Weiterlaufen nichts, was er
  // vorher nicht hatte; er behält nur den Beweis für seine EIGENEN Geräte, und
  // der war nie strittig.
  //
  // WARUM ES NÖTIG IST: Ein Geschwister mit einer STEHENGEBLIEBENEN
  // Beglaubigung über einen alten Konto-Schlüssel fällt hier ebenfalls durch —
  // und dieser Zustand entsteht im Alltag, ohne dass jemand etwas falsch macht.
  // Laufen zwei Konto-Schlüssel zusammen (`mergeAccountKey`, ältester gewinnt),
  // ist die Beglaubigung des unterlegenen Geräts alt-gebunden; sein neuer
  // Eintrag geht ohne Beglaubigung hinaus, aber `mergeDevice` lässt die alte im
  // Speicher stehen (1221k, dort mit Absicht). Ein Fingerabdruck-Konto kann ohne
  // Nutzer-Geste nicht neu beglaubigen — und Verwalter wie Kind sind beide
  // Fingerabdruck-Konten. Mit dem alten `return []` verlor dort das ganze Konto
  // seinen Beweis, bis jemand einen Finger auflegt: ein abgeschnittener
  // EHRLICHER Weg auf **R2**-Fläche (Befund des Testers, 1500n).
  //
  // Der ANKER bleibt die Ausnahme — fällt SEINE Beglaubigung durch, ist oben
  // schon `return []` passiert. Wer ausliefert, muss sich ausweisen, sonst wäre
  // der Weiterreich-Weg wieder offen.
  const proven: string[] = [contactDeviceId];
  for (const d of attestable) {
    if (d.deviceId === contactDeviceId) continue; // Anker: in Glied 1+2 schon geprüft
    if (await verifyAccountKeyCertificate({
      deviceId: d.deviceId,
      identityPublicKeyJwk: d.publicKeyJwk,
      accountKeyJwk: msg.accountKeyJwk,
      accountKeyCert: d.accountKeyCert,
    })) proven.push(d.deviceId);
  }
  return proven;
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
  if (valid && cert) bindContactAccountKey(contactDeviceId, msg.accountKeyJwk, cert);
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
    // 1500: Auch auf dieser Linie entscheidet der Beweis, WELCHE Geräte belegt
    // sind. Die Verwalter-Kette oben bindet die Liste an den Verwalter, sagt
    // aber nichts über die AUFGEFÜHRTEN Geräte — das ist Glied 4, und das steht
    // in `verifyRosterAttestation`.
    const attested = await verifyRosterAttestation(contactDeviceId, msg);
    return saveContactRoster(contactDeviceId, msg.devices, msg.updatedAt, withProfiles, attested);
  }

  // Normale Kontakt-Linie: TOFU-Konto-Schlüssel + verifyIncoming — beides
  // unverändert, damit ein Absender mit älterem Stand weiter durchkommt (S15).
  await learnAccountKeyFromRoster(contactDeviceId, msg);
  const trust = await verifyIncoming(msg);
  if (!trust.ok) return false;
  const withProfiles = await verifyProfiles(msg, trust.accountKeyTrusted);
  await applyIncomingPeerProfiles(contactDeviceId, msg, trust.accountKeyTrusted);
  forgetOutdatedOwnNames(msg, withProfiles);
  // 1500: Die Liste wird angenommen wie bisher — ZUSÄTZLICH wird festgehalten,
  // welche Geräte sie BELEGT. Leer heißt „Behauptung": nichts fällt durch, es
  // trägt nur keine Berechtigung (P14/P16, siehe `person-identity.ts`).
  const attested = await verifyRosterAttestation(contactDeviceId, msg);
  return saveContactRoster(contactDeviceId, msg.devices, msg.updatedAt, withProfiles, attested);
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
