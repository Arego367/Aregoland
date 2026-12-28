/**
 * Konto-Geräte-Liste — Multi-Device Phase 1 (Aufgabe 506).
 *
 * Jedes Gerät eines Kontos kündigt sich selbst (deviceId + Public-Key +
 * Hauptgerät-Marker) Ende-zu-Ende über den `device-sync.ts`-Kanal an. Dadurch
 * kennt JEDES verknüpfte Gerät die volle Liste ALLER Konto-Geräte — ohne dass der
 * Server eine solche Liste führt (EISERNE REGEL: Server speichert nichts; der
 * Abgleich läuft über denselben EUDI-Hash-abgeleiteten, server-blinden Kanal wie
 * das eigene Profil).
 *
 * Warum nicht die Server-Geräte-Liste (`listLinkedDevices`)? Die liefert nicht den
 * Public-Key JEDES Geräts — den brauchen aber die späteren Phasen: die Liste wird
 * signiert an die Kontakte geteilt (Phase 2, {@link contact-device-rosters}), damit
 * ein Anruf/Chat ALLE Geräte des Kontakts erreicht und pro Gerät E2E verschlüsselt
 * werden kann (Phase 3/4, ECDH mit dem jeweiligen Geräte-Public-Key).
 *
 * Konfliktauflösung: Last-Write-Wins über `device.updatedAt` (echter Änderungs-
 * Zeitpunkt des jeweiligen Geräts, nicht Abgleich-Zeitpunkt). Selbst-Zertifizierung:
 * ein empfangener Eintrag wird nur übernommen, wenn `deviceId` der Fingerabdruck von
 * `publicKeyJwk` ist — so kann kein Gerät einen fremden Eintrag fälschen.
 *
 * Auslöser für „Liste hat sich geändert": Event `aregoland-account-devices-updated`
 * — daran hängt Phase 2 das Neu-Teilen an die Kontakte.
 */

import { registerSyncPot, syncUpsert, definePot, shouldAnnounceOwn } from "@/app/lib/sync-engine";
import { loadIdentity, readOwnClusterDevices, setOwnDeviceName } from "@/app/auth/identity";
import { isKeySelfCertifying, learnSealCert } from "@/app/lib/learned-identity-keys";
import { ensureSealCert, getOwnSealCert, type SealCert } from "@/app/lib/device-seal-key";
import { getAccountKeyCertSig } from "@/app/lib/account-key-cert";
import { deviceKindLabel, detectOwnDeviceFacts, type DeviceProfile } from "@/app/lib/device-profile";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { loadLocalSignalBundle } from "@/app/lib/signal/local-bundle-mirror";
import { learnPeerBundleOffer } from "@/app/lib/space-bundle-exchange";
import type { LocalSignalBundle } from "@/app/lib/signal/key-manager";

/**
 * Ein Gerät eines Kontos (Aufgabe 506, Multi-Device). Selbst-zertifizierend:
 * `deviceId` ist der Fingerabdruck von `publicKeyJwk` (siehe
 * `deriveDeviceIdFromJwk`), darum kann jeder Empfänger die Echtheit eines
 * Eintrags allein prüfen. `isMain` markiert das Hauptgerät. `updatedAt` (ISO,
 * echter Änderungs-Zeitpunkt) trägt die Last-Write-Wins-Auflösung.
 *
 * 941: Dazu der STECKBRIEF ({@link DeviceProfile} — Name, Art, App-Version) mit
 * EIGENEM Stempel `profileAt`. Zwei getrennte Bahnen mit Absicht: der Kern
 * (Schlüssel, Hauptgerät-Marke) folgt `updatedAt`, der Steckbrief `profileAt`.
 * Sonst würde ein Verwalter, der nur den Namen des Kind-Geräts ändert, mit
 * seinem womöglich veralteten Blick auf Schlüssel/Hauptgerät den Kern
 * überschreiben.
 */
export interface AccountDevice extends DeviceProfile {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  isMain: boolean;
  updatedAt: string;
  /**
   * 1221k: Die Konto-Schlüssel-Beglaubigung DIESES Geräts ({@link account-key-cert}) —
   * seine Unterschrift unter den gemeinsamen Konto-Schlüssel.
   *
   * Warum sie hier mitreist: Führt ein Haus-Mitglied seine weiteren Geräte auf
   * (`space-member-devices.ts`), muss jedes aufgeführte Gerät seine
   * Konto-Zugehörigkeit SELBST belegen — sonst könnte ein Mitglied ein
   * wildfremdes Gerät als seines ausgeben. Belegen kann das nur eine Signatur
   * des Geräte-Schlüssels jenes Geräts, und die gibt es genau einmal: als diese
   * Beglaubigung. Das ausstellende Mitglied braucht sie also VORLIEGEN, und der
   * kürzeste Weg dorthin ist der Topf, über den die Geräte sich ohnehin kennen.
   *
   * Opak durchgereicht — geprüft wird sie dort, wo sie etwas entscheidet
   * (`verifyAccountKeyCertificate` beim Bauen und beim Empfangen des
   * Haus-Beweises). Eine kaputte Beglaubigung schadet nur dem Gerät selbst: es
   * wird dann in keinem Haus mitgeführt.
   */
  accountKeyCert?: string;
  /**
   * 2952: Die Siegel-Beglaubigung eines Hardware-Geräts ({@link device-seal-key}) —
   * damit Absender an seinen Siegel-Schlüssel siegeln statt an den
   * Identitäts-Schlüssel, mit dem es kein ECDH rechnen kann. Opak durchgereicht,
   * geprüft beim Lernen (`learnSealCert`); eine kaputte schadet nur dem Gerät selbst.
   */
  sealCert?: SealCert;
  /**
   * 3305: this device's signed Signal pre-key bundle. Everything a house sends
   * to a device is sealed over a 1:1 Olm session, and a session needs
   * the other side's bundle. Own devices learned each other's nowhere: the
   * device sync runs its own line, and the house ways (meta line, join, roster)
   * all need the house already. So the founder's phone could never seal a
   * house to a device linked after it — the PC stayed on „Noch kein Haus".
   * The bundle rides here, beside the seal cert, and every own device learns
   * it through the one gate (`learnPeerBundleOffer`, checked against this
   * entry's `deviceId` and key). Public material only; a broken one is not
   * learned and harms only this device.
   */
  signalBundle?: LocalSignalBundle;
}

export const ROSTER_KEY = localKey("aregoland_account_devices", { travels: "pot", pot: "account_device" });
/** Topf-Name am gemeinsamen Daten-Verteiler. */
const POT_ACCOUNT_DEVICE = definePot<AccountDevice>("account_device");
/** Versions-Zeitstempel der eigenen Liste fürs Teilen an Kontakte (Phase 2, LWW). */
export const SHARE_AT_KEY = localKey("aregoland_account_devices_share_at", {
  stays: "transport",
  why: "Versions-Stempel fürs Teilen der Geräte-Liste an Kontakte.",
});
/** 941: Steckbrief DIESES Geräts (Name, Art, App-Version + eigener Stempel). */
export const OWN_PROFILE_KEY = localKey("aregoland_own_device_profile", {
  stays: "device",
  why: "Steckbrief DIESES Geräts; er reist nur als Teil des eigenen Eintrags in der Geräte-Liste.",
});

/** Event, das bei jeder Listen-Änderung feuert (Phase 2 hört darauf zum Neu-Teilen). */
export const ACCOUNT_DEVICES_UPDATED_EVENT = "aregoland-account-devices-updated";

/**
 * 3906c: the list, the own profile and the share stamp — and every rule on
 * them — run in the core's account card (part `roster`, start module:
 * `core/src/cards/account/roster.rs`); these are the only ways in. The
 * reasons live with the rules there. Values cross as JSON text.
 */
function rosterAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { roster: action });
}
function rosterAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { roster: question });
}
const asText = (v: unknown): string => JSON.stringify(v);

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Die volle Konto-Geräte-Liste (alle eigenen Geräte) — **bewusst OHNE
 * Nachhol-Brett** gelesen (1409z): die Liste ist eine ERLAUBNIS, keine
 * Warteschlange. Ein Gerät, das der Speicher nie angenommen hat, zählt nicht.
 */
export function getAccountRoster(): AccountDevice[] {
  return JSON.parse(rosterAsk<string>({ q: "list" })) as AccountDevice[];
}

/**
 * 1989f — HOW MANY DEVICES THIS ACCOUNT HAS, or `null` for „I have no reason to
 * know".
 *
 * WHY THE LIST ABOVE IS NOT THE ANSWER. It is filled over the device-sync mesh
 * between the account's own devices — a freshly linked device announces itself
 * there, and until it has met this one, this one does not know it exists.
 * Measured (1989d): right after a second device is linked, the first one
 * truthfully says „1", and a child that believes it drops a child-protection
 * report the second device never had. A list that cannot know is not a lie, but
 * it is not an answer either (**A17**).
 *
 * THE SECOND SOURCE IS THE ONE PLACE WITH A REASON: the server's answer about
 * THIS CALLER'S OWN cluster ({@link readOwnClusterDevices} → `/identity/list`,
 * proven, and cut to the own profile cluster by the server). That is not a claim
 * about a third party — it is the account asking about itself, the same question
 * `pruneUnlinked` already asks a few lines below. `unanswered` and `missing` are
 * NOT „no devices": they mean the answer is not about us, and then we say `null`
 * instead of a number (1131a, **S10**).
 *
 * THE NUMBER IS THE UNION of both, and the union is what the recipient will see:
 * a contact counts the devices out of the SHARED list, and the shared list is
 * the list above — so a device the server names and the mesh has not delivered
 * yet is counted here and reaches the contact later. Storage devices (Nest) out
 * of the server answer are left out: they are not interactive, no fan-out
 * reaches them (`getLinkedDeviceIds` in `server.js` excludes them), and one of
 * them in the number would be a device nobody could ever wait for.
 *
 * WHAT IT COSTS, named rather than noticed later: one round trip to the server
 * per call. The path is not a hot one — a receipt exists only where a child
 * really filed a report — and it is the same call the app already makes at
 * start, so its side effect (the main-device election in `listLinkedDevices`)
 * is that call's and not a new one: a pure recomputation over the same list.
 *
 * WHAT IT IS FOR, and its only caller today: the signed receipt of the
 * child→guardian bridge ({@link guardian-relay-outbox} `buildGuardianRelayAck`,
 * Card 4.38). It is an OCCASION — „somebody is still missing here" — never a
 * permission: no recipient, no key and no envelope comes out of it (**S17**).
 */
export async function ownAccountDeviceCount(): Promise<number | null> {
  // 5461: the union, the storage devices left out and „no answer about us, no
  // number" are the core's (`roster.rs`, `count`); here the registry is asked.
  if (rosterAsk<boolean | null>({ q: "count" }) === null) return null; // die eigene Liste steht noch nicht — kein Grund
  let snapshot;
  try { snapshot = await readOwnClusterDevices(); } catch { return null; }
  return rosterAsk<number | null>({ q: "count", cluster: asText(snapshot) });
}

/**
 * Versions-Zeitstempel der eigenen Liste — Grundlage für die LWW-Auflösung beim
 * Teilen an Kontakte (Phase 2) und fürs Zwischenspeichern der Signatur. Wird bei
 * jeder echten Listen-Änderung über {@link bumpShareUpdatedAt} angehoben. Fehlt er,
 * wird er einmalig auf „jetzt" gesetzt, damit der erste Versand greift.
 */
export function getShareUpdatedAt(): string {
  // Geht der Stempel nicht hinein, gilt fuer diesen Lauf „jetzt"; der naechste
  // Versuch holt ihn nach (1409h).
  return rosterAct<string>({ op: "shareAt" });
}

/**
 * Meldet eine Listen-Änderung. Den Teilen-Versionsstempel hat der Core dabei
 * schon STRENG gehoben (1531s: nie auf denselben Wert, sonst verschluckt die
 * LWW der Empfänger einen Widerruf).
 */
function notifyRosterChanged(): void {
  try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Tests */ }
}

// ── Steckbrief dieses Geräts (941) ────────────────────────────────────────────

/** Der gespeicherte eigene Steckbrief (leer, solange noch keiner festgestellt wurde). */
export function getOwnDeviceProfile(): DeviceProfile {
  return JSON.parse(rosterAsk<string>({ q: "ownProfile" })) as DeviceProfile;
}

/**
 * 941: Steckbrief DIESES Geräts feststellen und ablegen — Art, App-Version und,
 * falls noch keiner vergeben ist, ein durchnummerierter Vorschlags-Name.
 *
 * Läuft bei jedem Start. `profileAt` wird NUR angehoben, wenn sich fachlich
 * etwas geändert hat (z.B. neue App-Version) — sonst gäbe es bei jedem Start
 * eine neue Version der Geräte-Liste und damit unnötiges Neu-Signieren und
 * Neu-Teilen. Genau das zieht auch BESTANDS-Geräte nach: sie haben noch keinen
 * Steckbrief, stellen ihn hier beim nächsten Start fest und teilen ihn über den
 * normalen Weg — es braucht kein erneutes Koppeln.
 */
export async function refreshOwnDeviceProfile(): Promise<void> {
  const id = loadIdentity();
  if (!id?.deviceId) return;

  const facts = await detectOwnDeviceFacts();
  // Erst ablegen, dann ankuendigen (1409f) — der Core legt ab und nennt den
  // Namen app-weit EINEN (die Änderungs-Historie des Abgleichs schreibt denselben).
  const changed = rosterAct<boolean>({
    op: "refresh", selfId: id.deviceId, facts: asText(facts), label: deviceKindLabel(facts.kind ?? "unknown"),
  });
  if (changed) announceSelfDevice(); // zieht ensureSelf() mit → Liste + Teilen-Version nach
}

/**
 * 941 (Schritt C): Ein Gerät des EIGENEN Kontos umbenennen — auch ein anderes
 * als dieses hier („Mein Konto" zeigt alle). Hebt nur die Steckbrief-Bahn an
 * (`profileAt`), nie den Kern: sonst würde der Blick DIESES Geräts auf
 * Schlüssel und Hauptgerät-Marke den womöglich frischeren Stand des anderen
 * Geräts überschreiben.
 *
 * Der neue Name geht über den normalen Konto-Geräte-Topf zum betroffenen Gerät;
 * dort zieht {@link mergeDevice} ihn in dessen eigenen Steckbrief nach, sodass
 * es ihn selbst weiterteilt. Gibt `false` zurück, wenn der Name unbrauchbar ist
 * oder das Gerät nicht in der Liste steht.
 */
export function renameAccountDevice(deviceId: string, name: string): boolean {
  if (!deviceId) return false;
  const entry = rosterAct<string | null>({ op: "rename", deviceId, name, selfId: loadIdentity()?.deviceId ?? "" });
  if (!entry) return false;
  notifyRosterChanged();
  syncUpsert(POT_ACCOUNT_DEVICE, JSON.parse(entry) as AccountDevice);
  return true;
}

/**
 * 941 (Schritt C): Einen Namen übernehmen, den ein BERECHTIGTER Fremder für eines
 * meiner Geräte vergeben hat — praktisch: mein Verwalter hat mein Gerät benannt.
 *
 * Wer das darf, entscheidet der Aufrufer ({@link device-roster-share} lässt nur
 * die Verwalter-Linie durch); hier zählt nur noch die Konfliktauflösung: der
 * neuere Stempel gewinnt, und der Kern (Schlüssel, Hauptgerät-Marke) bleibt in
 * jedem Fall unberührt. Gibt `true` zurück, wenn der Name übernommen wurde.
 */
export function applyPeerDeviceName(deviceId: string, name: string, profileAt: string): boolean {
  const entry = rosterAct<string | null>({ op: "peerName", deviceId, name, profileAt, selfId: loadIdentity()?.deviceId ?? "" });
  if (!entry) return false;
  notifyRosterChanged();
  syncUpsert(POT_ACCOUNT_DEVICE, JSON.parse(entry) as AccountDevice);
  return true;
}

/**
 * Was die Identität zum Selbst-Eintrag beiträgt — der Core baut ihn (mit dem
 * Steckbrief, 941) und entscheidet, ob er sich geändert hat.
 */
function selfParts(): Record<string, unknown> | null {
  const id = loadIdentity();
  if (!id || !id.deviceId || !id.publicKeyJwk) return null;
  // 1221k: die eigene Beglaubigung mitgeben, sobald es sie gibt. Sie entsteht
  // einmalig (ein Fingerabdruck-Touch bei Touch-Konten) und ändert sich danach
  // nur mit dem Konto-Schlüssel — `ensureAccountKeyCert` feuert bei beidem das
  // Listen-Ereignis, das diesen Bau erneut anstößt.
  const cert = getAccountKeyCertSig();
  const sealCert = getOwnSealCert();
  const signalBundle = loadLocalSignalBundle(id.deviceId);
  return {
    deviceId: id.deviceId,
    publicKeyJwk: asText(id.publicKeyJwk),
    isMain: id.isMainDevice === true,
    ...(cert ? { accountKeyCert: asText(cert) } : {}),
    ...(sealCert ? { sealCert: asText(sealCert) } : {}),
    ...(signalBundle ? { signalBundle: asText(signalBundle) } : {}),
  };
}

/**
 * Stellt sicher, dass der eigene Geräte-Eintrag in der Liste steht. Ändert sich
 * der Inhalt gegenüber dem gespeicherten Stand — oder fehlt der Eintrag —, wird
 * `updatedAt` auf „jetzt" gehoben; sonst bleibt der stabile Stand erhalten (kein
 * unnötiges Neu-Teilen bei jedem App-Start). Gibt den aktuellen Selbst-Eintrag
 * zurück (oder null ohne Identität).
 */
export function ensureSelf(): AccountDevice | null {
  const parts = selfParts();
  if (!parts) return null;
  const { entry, changed } = rosterAct<{ entry: string; changed: boolean }>({ op: "ensure", ...parts });
  // 2943: nur ein abgelegter Stand hebt den Teilen-Stempel und meldet.
  if (changed) notifyRosterChanged();
  return JSON.parse(entry) as AccountDevice;
}

/**
 * 2943: Geräte, die dieses Gerät in dieser Sitzung selbst abgelöst hat
 * ({@link forgetAccountDevice}). Der Abgleich kennt kein Entfernen
 * (`applyRemove` → false), ein Geschwistergerät mit älterem Stand würde den
 * Eintrag sonst sofort zurückspielen. Nur für die Sitzung: beim nächsten Start
 * räumt {@link pruneUnlinked} gegen die Registry.
 */
const forgottenDevices = new Set<string>();

/**
 * Übernimmt einen empfangenen Geräte-Eintrag per LWW. Selbst-zertifizierend:
 * akzeptiert nur, wenn `deviceId` der Fingerabdruck von `publicKeyJwk` ist. Gibt
 * `true` zurück, wenn die Liste sich geändert hat. 941: ZWEI Bahnen, jede mit
 * eigenem Stempel — Kern (Schlüssel, Hauptgerät-Marke) nach `updatedAt`,
 * Steckbrief nach `profileAt` (die Regeln im Core, `roster.rs`).
 */
export async function mergeDevice(device: AccountDevice): Promise<boolean> {
  if (!device) return false;
  // The first look (members, the session's forgotten set, a core stamp far in
  // the future — 2943 —, something newer than the list holds) is the core's;
  // 3347c: a stale entry is skipped before any bundle is learned off it.
  const forgotten = typeof device === "object" && forgottenDevices.has(device.deviceId);
  if (!rosterAsk<boolean>({ q: "admit", device: asText(device), forgotten, selfId: loadIdentity()?.deviceId ?? "" })) return false;
  // 1949: through the canonical answer (`isKeySelfCertifying`). The raw
  // comparison that stood here judged the FORMAT of the id, so a stock device
  // whose id carries the same hash bytes in `AC-` groups could never enter its
  // own account roster.
  if (!(await isKeySelfCertifying(device.deviceId, device.publicKeyJwk))) return false; // forged/invalid entry

  if (device.sealCert) void learnSealCert(device.deviceId, device.publicKeyJwk, device.sealCert);
  // 3305: the bundle follows the core, and is learned BEFORE the list event
  // below — the house reconcile that event starts must find it learned.
  let bundleLearned = false;
  if (device.signalBundle && device.deviceId !== loadIdentity()?.deviceId) {
    const res = await learnPeerBundleOffer(device.deviceId, { publicKeyJwk: device.publicKeyJwk, bundle: device.signalBundle });
    bundleLearned = res.learned;
  }
  // 3347c: the bundle sits in the peer bundle store now, whatever the list
  // below does. A second copy finds it known (`learned: false`), so this is the
  // only moment the house push can be started — announce it before the list
  // can still refuse.
  if (bundleLearned) {
    try {
      window.dispatchEvent(new CustomEvent(OWN_DEVICE_BUNDLE_LEARNED_EVENT, { detail: { deviceId: device.deviceId } }));
    } catch { /* SSR/Tests */ }
  }

  // 3347c: the list is read again in the core, after the awaits above — a
  // sibling merged in the meantime is not overwritten by a stale copy. The
  // two lanes (941), the kept certificates and bundle (1221k, 2952, 3305) and
  // this device's own profile and name (renamed by a sibling) are its rules.
  const selfId = loadIdentity()?.deviceId ?? "";
  const changed = rosterAct<boolean>({ op: "merge", device: asText(device), selfId });
  if (changed) notifyRosterChanged();
  // 7180: a sibling held only its pairing note about THIS device (or renamed
  // it): it gets this device's own entry, with its certificates and bundle.
  if (changed && device.deviceId === selfId) announceSelfDevice();
  return changed;
}

/** Verwirft Listen-Einträge, die unter dem EUDI-Hash nicht mehr verknüpft sind. */
export async function pruneUnlinked(): Promise<void> {
  let snapshot;
  // Cluster-relativ (683a): nur der eigene Profil-Cluster zählt — ein
  // abgespaltenes Profil behält nicht die Haupt-Cluster-Geräte in der Liste.
  try { snapshot = await readOwnClusterDevices(); } catch { return; }
  // 1131a: Nur eine Antwort, in der das EIGENE Gerät steht, taugt als Maßstab —
  // the rule and „never throw this device away" are the core's (5461).
  if (rosterAct<boolean>({ op: "prune", cluster: asText(snapshot), selfId: loadIdentity()?.deviceId ?? "" })) notifyRosterChanged();
}

/**
 * 1531 (Befund 1531s): EIN Gerät sofort aus der geteilten Liste nehmen, weil wir
 * es gerade selbst abgelöst haben.
 *
 * WARUM ES DAS BRAUCHT: `pruneUnlinked` läuft nur EINMAL PRO APP-START (hinter
 * dem Riegel in `initAccountDevices`). Bis zum nächsten Start stand ein soeben
 * entferntes Gerät weiter in `getAccountRoster()` — und diese Liste ist beim Kind
 * die Quelle für `guardianRecipients`: es versiegelte seine Kinderschutz-Meldungen
 * weiter FÜR DIESES GERÄT, und das Gerät öffnete sie. Das hängt nicht am
 * Abgleich-Schlüssel, die Rotation schließt diesen Weg also nicht mit. Der Mensch
 * hat den Widerruf ausgelöst und die App hat ihn bestätigt; bis dahin blieb der
 * freiere Zustand stehen (**P16**).
 *
 * WARUM NICHT EINFACH `pruneUnlinked` HIER RUFEN: das fragte die Registry ein
 * zweites Mal und täte bei einer unerreichbaren Registry gar nichts — der
 * Widerruf hinge dann wieder am Netz. Hier ist nichts zu erschließen: das Ablösen
 * ist bereits geglückt (der Aufrufer hat sein Ergebnis in der Hand), also handelt
 * dieses Gerät auf eigene, abgeschlossene Kenntnis statt auf eine unsignierte
 * Server-Antwort.
 *
 * DIE 1131a-REGEL BLEIBT UNBERÜHRT: sie schützt davor, dass eine untaugliche
 * Registry-ANTWORT echte Geschwister aus der Liste wirft. Hier wirft keine
 * Antwort etwas weg, sondern eine ausgeführte Handlung — und immer nur genau das
 * eine genannte Gerät, nie eine ganze Liste.
 *
 * `notifyRosterChanged()` hebt dabei den Teilen-Stempel. Das ist der Teil, an dem
 * der Widerruf hängt: käme die geschrumpfte Liste mit GLEICHEM Stempel, wiese die
 * LWW sie ab und das entfernte Gerät bliebe beim Kind Empfänger (gemessen, 1531s).
 * Wer das hier umbaut, nimmt den Stempel mit.
 */
export function forgetAccountDevice(deviceId: string): boolean {
  // Nothing and this device itself are never forgotten — the core's look (5461).
  if (!rosterAsk<boolean>({ q: "forgettable", deviceId: typeof deviceId === "string" ? deviceId : "", selfId: loadIdentity()?.deviceId ?? "" })) return false;
  // 2943: auch merken, dass es weg ist — der Abgleich (applyUpsert → mergeDevice)
  // brächte den Eintrag sonst vom Geschwistergerät oder vom entfernten Gerät
  // selbst zurück, und bis zum nächsten Start stünde es wieder unter den
  // Empfängern der Kinderschutz-Meldungen.
  forgottenDevices.add(deviceId);
  // 3534f: the removed device's 1:1 sessions go with it (Olm, `dropOlmPeer`),
  // and its bundle: it is no device of this account any more, so not even a
  // first message of it may open a new session on its old signed keys.
  void import("@/app/lib/olm/sessions").then((m) => m.dropOlmPeer(deviceId)).catch(() => {});
  void import("@/app/lib/signal/peer-bundle-store").then((m) => m.forgetLearnedBundle(deviceId)).catch(() => {});
  if (!rosterAct<boolean>({ op: "forget", deviceId })) return false;
  notifyRosterChanged();
  return true;
}

/**
 * 1989m — A DEVICE THIS ONE PAIRED ITSELF, WRITTEN DOWN AT THE MOMENT IT DID.
 *
 * WHY IT HAS TO BE HERE AND NOT WAIT FOR THE MESH. The list above is filled
 * between the account's own devices over the device-sync mesh, and right after a
 * pairing the two have not met on it yet. In that window the only thing that
 * knows about the new device is the SERVER — and a server answer is exactly what
 * must not decide whether a child's report may be deleted (cover sheet 1989,
 * measured from the wire: a relay that leaves the fresh device out of
 * `/identity/list`, or flags it as storage, subtracts it from
 * {@link ownAccountDeviceCount} and the report is gone). Recording it here takes
 * the server out of that answer: the device is in the own list from the first
 * moment, and the union can only ever add to it.
 *
 * WHAT MAKES IT BELIEVABLE, and it is not the relay. The pairing device SCANNED
 * this identity off the new device's screen and checked it by fingerprint
 * (`deviceIdSelfCertifies` in `device-pairing.ts`); {@link mergeDevice} checks
 * the same thing again here, so nothing enters that does not hold the key it
 * claims. And it is written only against the PROVEN acknowledgement of the new
 * device (`pairing-ack-proof.ts`) — the pairing really happened, it did not just
 * go out.
 *
 * IT ALSO SHORTENS THE WAY TO THE OTHER SIDE: the entry bumps the share stamp,
 * so the pairing device offers its contacts the new list at the next contact.
 * For a guardian that is exactly what lets his child learn the second device at
 * all (Card 4.38).
 */
export async function recordPairedAccountDevice(deviceId: string, publicKeyJwk: JsonWebKey): Promise<boolean> {
  if (!deviceId || !publicKeyJwk) return false;
  forgottenDevices.delete(deviceId); // frisch und nachweislich gekoppelt
  return mergeDevice({ deviceId, publicKeyJwk, isMain: false, updatedAt: nowIso() });
}

/**
 * 3305: an own device's Signal bundle was learned for the first time (or
 * changed). Detail: `{ deviceId }`. The house side pushes its houses to that
 * device then (`space-member-devices-sync.ts`): a push made before could not be
 * sealed and was dropped.
 */
export const OWN_DEVICE_BUNDLE_LEARNED_EVENT = "aregoland-own-device-bundle-learned";

/**
 * 3390: the start announces the own entry twice — once here at the wiring,
 * once more when the Signal bundle mirror is ready (BackgroundPiece, 3305) —
 * and on an unchanged entry the second was a second Outbox send with a new
 * history step (#38–#45: two `sync_change` at every start). 5289e: the mark of
 * the last announce is kept across starts (`shouldAnnounceOwn`, `sync-engine.ts`), so an unchanged
 * entry is announced neither twice in a run nor again at the next start.
 *
 * Kündigt den eigenen Geräte-Eintrag an alle verknüpften Geräte an.
 */
export function announceSelfDevice(): void {
  const self = ensureSelf();
  if (!self) return;
  // 5289e: unchanged since the last announce of this device (in this run or an
  // earlier start) — no outbox entry, no wake-up of the siblings.
  if (!shouldAnnounceOwn(POT_ACCOUNT_DEVICE, JSON.stringify(self))) return;
  syncUpsert(POT_ACCOUNT_DEVICE, self);
}

/**
 * 7180: a device of which this one holds only the note of its pairing — key
 * and id, no certificate, no bundle — stands in no house and gets none. It was
 * refused for good when this device's clock ran ahead at the pairing. Its note
 * goes out once per state; the device it names answers with its own entry
 * (`mergeDevice`), and that one counts now whatever its stamp.
 */
function askBareSiblings(): void {
  const notes = JSON.parse(rosterAsk<string>({ q: "bare", selfId: loadIdentity()?.deviceId ?? "" })) as AccountDevice[];
  for (const note of notes) {
    if (shouldAnnounceOwn(`${POT_ACCOUNT_DEVICE}:${note.deviceId}`, JSON.stringify(note))) syncUpsert(POT_ACCOUNT_DEVICE, note);
  }
}

// ── Registrierung am Verteiler (idempotent) ───────────────────────────────────

let accountDevicesWired = false;

export function initAccountDevices(): void {
  if (accountDevicesWired) return;
  accountDevicesWired = true;

  registerSyncPot<AccountDevice>({
    pot: POT_ACCOUNT_DEVICE,
    idOf: (d) => d.deviceId,
    updatedAtOf: (d) => d.updatedAt ?? "",
    // Selbst-Zertifizierung + LWW liegen in mergeDevice (async Fingerprint-Prüfung).
    applyUpsert: (d) => mergeDevice(d),
    applyRemove: () => false, // Entfernen läuft über pruneUnlinked gegen die Registry
    readState: () => {
      // Eigene Sicht inkl. frischem Selbst-Eintrag ausliefern.
      ensureSelf();
      return getAccountRoster();
    },
  });

  // Eigenen Eintrag sicherstellen + ankündigen, danach veraltete Geräte prüfen.
  announceSelfDevice();
  askBareSiblings();
  // 2952: Hardware-Gerät → Siegel-Beglaubigung anlegen (still, einmalig) und den
  // Eintrag mit ihr neu ankündigen; die Liste reist dann zu Kontakten und Geräten.
  void ensureSealCert().then((c) => { if (c) announceSelfDevice(); }).catch(() => {});
  void pruneUnlinked();
  // 941: Steckbrief feststellen/nachziehen. Async (die Desktop-Hülle nennt ihre
  // Version nur asynchron) und bewusst NACH dem ersten Ankündigen — Bestands-
  // Geräte holen ihren Steckbrief so beim nächsten Start von selbst nach.
  void refreshOwnDeviceProfile();
}
