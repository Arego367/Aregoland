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

import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { loadIdentity, readOwnClusterDevices, setOwnDeviceName } from "@/app/auth/identity";
import { isKeySelfCertifying, learnSealCert } from "@/app/lib/learned-identity-keys";
import { ensureSealCert, getOwnSealCert, type SealCert } from "@/app/lib/device-seal-key";
import { getAccountKeyCertSig } from "@/app/lib/account-key-cert";
import {
  detectOwnDeviceFacts,
  FUTURE_STAMP_SLACK_MS,
  sameDeviceProfile,
  sanitizeDeviceProfile,
  suggestDeviceName,
  type DeviceProfile,
} from "@/app/lib/device-profile";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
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
   * to a device is sealed over a 1:1 libsignal session, and a session needs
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

type RosterMap = Record<string, AccountDevice>;

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Die Konto-Geraete-Liste lesen — **bewusst OHNE Nachhol-Brett** (1409z).
 *
 * Dieselbe Trennlinie wie beim Anker-Satz: die Liste ist eine ERLAUBNIS, keine
 * Warteschlange. An ihr haengt „ist das eines MEINER Geraete" — wer eine
 * Stilllegung ausstellen darf (`device-suspension.ts`), wessen Nachricht als
 * eigene gilt (`use-child-actions.ts`), wer beim Konto-Geheimnis mitzaehlt.
 * Ein Geraet, das der Speicher nie angenommen hat, darf davon nichts bekommen.
 *
 * Gemessen in 1409z: ueber `readLocal` gelesen lieferte `getAccountRoster()`
 * ein Geraet mit, das nachweislich nicht im Speicher stand.
 */
function loadRoster(): RosterMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(ROSTER_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as RosterMap) : {};
  } catch {
    return {};
  }
}

/** Ablegen — `false` heisst, die Geraete-Liste liegt NICHT so da (1409f). */
function saveRoster(map: RosterMap): boolean {
  return writeLocal(ROSTER_KEY, JSON.stringify(map));
}

/** Die volle Konto-Geräte-Liste (alle eigenen Geräte). */
export function getAccountRoster(): AccountDevice[] {
  return Object.values(loadRoster());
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
  const mine = getAccountRoster().map((d) => d.deviceId).filter(Boolean);
  if (!mine.length) return null;          // die eigene Liste steht noch nicht — kein Grund
  let snapshot;
  try { snapshot = await readOwnClusterDevices(); } catch { return null; }
  if (snapshot.self !== "listed") return null;
  const alle = new Set(mine);
  for (const d of snapshot.devices) {
    if (d.isStorageDevice || !d.deviceId) continue;
    alle.add(d.deviceId);
  }
  return alle.size;
}

/**
 * Versions-Zeitstempel der eigenen Liste — Grundlage für die LWW-Auflösung beim
 * Teilen an Kontakte (Phase 2) und fürs Zwischenspeichern der Signatur. Wird bei
 * jeder echten Listen-Änderung über {@link bumpShareUpdatedAt} angehoben. Fehlt er,
 * wird er einmalig auf „jetzt" gesetzt, damit der erste Versand greift.
 */
export function getShareUpdatedAt(): string {
  let ts = readLocal(SHARE_AT_KEY);
  // `writeLocal` wirft seit 1445 nicht mehr, es meldet — das alte `try` war ein
  // Fangnetz um etwas, das nicht faellt (1409h). Geht der Stempel nicht hinein,
  // gilt fuer diesen Lauf „jetzt"; der naechste Versuch holt ihn nach.
  if (!ts) { ts = nowIso(); writeLocal(SHARE_AT_KEY, ts); }
  return ts;
}

/**
 * Hebt den Teilen-Versionsstempel — und zwar STRENG, nie auf denselben Wert.
 *
 * 1531 (Befund 1531s): An diesem Stempel hängt der ganze Widerruf. Die
 * Empfänger-Seite entscheidet per LWW; kommt die geschrumpfte Liste mit GLEICHEM
 * Stempel, wird sie abgewiesen und ein entferntes Gerät bleibt beim Kind
 * Empfänger seiner Kinderschutz-Meldungen. Genau das kann passieren, wenn zwei
 * Listen-Änderungen in dieselbe Millisekunde fallen — `nowIso()` hat keine
 * feinere Auflösung, und dann steht die neue Liste mit dem Stempel der alten da.
 *
 * Darum: ist der neue Wert nicht echt größer als der stehende, wird er um eine
 * Millisekunde vorgerückt. Der Stempel ist eine Versions-Nummer, keine Uhrzeit —
 * er muss steigen, nicht die Zeit treffen. Eine Millisekunde Vorlauf kostet
 * nichts; ein verschluckter Widerruf schon.
 */
function bumpShareUpdatedAt(): void {
  const jetzt = nowIso();
  const stehend = readLocal(SHARE_AT_KEY) ?? "";
  const naechster = jetzt > stehend ? jetzt : new Date(Date.parse(stehend) + 1).toISOString();
  writeLocal(SHARE_AT_KEY, naechster);
}

/** Meldet eine Listen-Änderung (hebt den Teilen-Versionsstempel + feuert das Event). */
function notifyRosterChanged(): void {
  bumpShareUpdatedAt();
  try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Tests */ }
}

// ── Steckbrief dieses Geräts (941) ────────────────────────────────────────────

/** Der gespeicherte eigene Steckbrief (leer, solange noch keiner festgestellt wurde). */
export function getOwnDeviceProfile(): DeviceProfile {
  try {
    return sanitizeDeviceProfile(JSON.parse(readLocal(OWN_PROFILE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

/** Ablegen — `false` heisst, der Steckbrief liegt NICHT so da (1409f). */
function saveOwnDeviceProfile(profile: DeviceProfile): boolean {
  return writeLocal(OWN_PROFILE_KEY, JSON.stringify(profile));
}

/** Die Namen aller ANDEREN bekannten Konto-Geräte — Grundlage fürs Durchnummerieren. */
function takenDeviceNames(exceptDeviceId: string): string[] {
  return Object.values(loadRoster())
    .filter((d) => d.deviceId !== exceptDeviceId && typeof d.name === "string")
    .map((d) => d.name as string);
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
  const stored = getOwnDeviceProfile();
  const name = (stored.name ?? "").trim()
    || suggestDeviceName(facts.kind ?? "unknown", takenDeviceNames(id.deviceId));
  const next: DeviceProfile = { ...facts, name };

  if (sameDeviceProfile(stored, next)) return;

  // Erst ablegen, dann ankuendigen (1409f): ein Steckbrief, der nirgends liegt,
  // wird beim naechsten Start neu erhoben — angekuendigt haetten wir dann einen
  // Stand, den dieses Geraet selbst nicht hat.
  if (!saveOwnDeviceProfile({ ...next, profileAt: nowIso() })) return;
  // App-weit EIN Name: die Änderungs-Historie des Abgleichs schreibt denselben.
  setOwnDeviceName(name);
  announceSelfDevice(); // zieht ensureSelf() mit → Liste + Teilen-Version nach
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
  const at = nowIso();
  const clean = sanitizeDeviceProfile({ name, profileAt: at }).name;
  if (!clean) return false;

  const map = loadRoster();
  const existing = map[deviceId];
  if (!existing) return false;
  if (existing.name === clean) return false;

  map[deviceId] = { ...existing, name: clean, profileAt: at };
  if (!saveRoster(map)) return false; // nichts abgelegt ⇒ nicht umbenannt

  // Ist es dieses Gerät, muss der eigene Steckbrief mit — sonst schriebe
  // ensureSelf() beim nächsten Durchlauf den alten Namen zurück.
  if (deviceId === loadIdentity()?.deviceId) {
    saveOwnDeviceProfile({ ...getOwnDeviceProfile(), name: clean, profileAt: at });
    setOwnDeviceName(clean);
  }

  notifyRosterChanged();
  syncUpsert(POT_ACCOUNT_DEVICE, map[deviceId]);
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
  const clean = sanitizeDeviceProfile({ name, profileAt });
  if (!clean.name || !clean.profileAt) return false;

  const map = loadRoster();
  const existing = map[deviceId];
  if (!existing) return false; // nicht mein Gerät → geht mich nichts an
  if (stampOf(clean.profileAt) <= stampOf(existing.profileAt)) return false;
  if (existing.name === clean.name) return false;

  map[deviceId] = { ...existing, name: clean.name, profileAt: clean.profileAt };
  if (!saveRoster(map)) return false; // nichts abgelegt ⇒ nicht uebernommen

  if (deviceId === loadIdentity()?.deviceId) {
    saveOwnDeviceProfile({ ...getOwnDeviceProfile(), name: clean.name, profileAt: clean.profileAt });
    setOwnDeviceName(clean.name);
  }

  notifyRosterChanged();
  syncUpsert(POT_ACCOUNT_DEVICE, map[deviceId]);
  return true;
}

/** Baut den Selbst-Eintrag aus der lokalen Identität — inklusive Steckbrief (941). */
function buildSelfDevice(updatedAt: string): AccountDevice | null {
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
    publicKeyJwk: id.publicKeyJwk,
    isMain: id.isMainDevice === true,
    updatedAt,
    ...(cert ? { accountKeyCert: cert } : {}),
    ...(sealCert ? { sealCert } : {}),
    ...(signalBundle ? { signalBundle } : {}),
    ...getOwnDeviceProfile(),
  };
}

/**
 * Nur das fachlich Relevante vergleichen — `updatedAt`/`profileAt` sind nur die
 * LWW-Stempel. Der Steckbrief zählt mit: ändert er sich (neue App-Version,
 * Umbenennen), muss der Eintrag neu geteilt werden.
 */
function sameDeviceContent(a: AccountDevice | undefined, b: AccountDevice): boolean {
  if (!a) return false;
  return a.deviceId === b.deviceId
    && a.isMain === b.isMain
    && JSON.stringify(a.publicKeyJwk) === JSON.stringify(b.publicKeyJwk)
    && (a.accountKeyCert ?? "") === (b.accountKeyCert ?? "")
    && (a.sealCert?.sig ?? "") === (b.sealCert?.sig ?? "")
    && (a.signalBundle?.accountSig ?? "") === (b.signalBundle?.accountSig ?? "")
    && sameDeviceProfile(a, b);
}

/**
 * Stellt sicher, dass der eigene Geräte-Eintrag in der Liste steht. Ändert sich
 * der Inhalt (Public-Key, Hauptgerät-Marker) gegenüber dem gespeicherten Stand —
 * oder fehlt der Eintrag —, wird `updatedAt` auf „jetzt" gehoben; sonst bleibt der
 * stabile Stand erhalten (kein unnötiges Neu-Teilen bei jedem App-Start). Gibt den
 * aktuellen Selbst-Eintrag zurück (oder null ohne Identität).
 */
function ensureSelf(): AccountDevice | null {
  const map = loadRoster();
  const base = buildSelfDevice(nowIso());
  if (!base) return null;
  const existing = map[base.deviceId];
  if (sameDeviceContent(existing, base)) return existing;
  // Inhalt geändert oder Eintrag fehlt → mit „jetzt"-Stempel (base) übernehmen.
  map[base.deviceId] = base;
  // 2943: nur ein abgelegter Stand hebt den Teilen-Stempel.
  if (saveRoster(map)) notifyRosterChanged();
  return base;
}

/** Zeitstempel als Zahl; fehlend/kaputt zählt als Epoche. */
function stampOf(iso: string | undefined): number {
  const n = Date.parse(iso ?? "");
  return Number.isNaN(n) ? 0 : n;
}

/**
 * Übernimmt einen empfangenen Geräte-Eintrag per LWW. Selbst-zertifizierend:
 * akzeptiert nur, wenn `deviceId` der Fingerabdruck von `publicKeyJwk` ist. Gibt
 * `true` zurück, wenn die Liste sich geändert hat.
 *
 * 941: ZWEI Bahnen, jede mit eigenem Stempel. Kern (Schlüssel, Hauptgerät-Marke)
 * folgt `updatedAt`, Steckbrief (Name, Art, Version) folgt `profileAt`. Ein
 * Absender mit veraltetem Kern-Blick, der nur umbenennt, setzt so den Kern NICHT
 * zurück — und umgekehrt löscht ein Absender ohne Steckbrief (Alt-Gerät) den
 * vorhandenen Steckbrief nicht weg.
 */
/**
 * 2943: Geräte, die dieses Gerät in dieser Sitzung selbst abgelöst hat
 * ({@link forgetAccountDevice}). Der Abgleich kennt kein Entfernen
 * (`applyRemove` → false), ein Geschwistergerät mit älterem Stand würde den
 * Eintrag sonst sofort zurückspielen. Nur für die Sitzung: beim nächsten Start
 * räumt {@link pruneUnlinked} gegen die Registry.
 */
const forgottenDevices = new Set<string>();

/** Whether `device` carries a newer core or a newer profile than `existing`. */
function entryIsNewer(existing: AccountDevice | undefined, device: AccountDevice): boolean {
  if (!existing || stampOf(device.updatedAt) > stampOf(existing.updatedAt)) return true;
  const profileAt = sanitizeDeviceProfile(device).profileAt;
  return !!profileAt && stampOf(profileAt) > stampOf(existing.profileAt);
}

async function mergeDevice(device: AccountDevice): Promise<boolean> {
  if (!device || !device.deviceId || !device.publicKeyJwk || !device.updatedAt) return false;
  if (forgottenDevices.has(device.deviceId)) return false;
  // 2943: ein Kern-Stempel weit in der Zukunft fröre den Eintrag gegen jede
  // spätere Änderung ein — nicht annehmen.
  if (stampOf(device.updatedAt) > Date.now() + FUTURE_STAMP_SLACK_MS) return false;
  // 1949: through the canonical answer (`isKeySelfCertifying`). The raw
  // comparison that stood here judged the FORMAT of the id, so a stock device
  // whose id carries the same hash bytes in `AC-` groups could never enter its
  // own account roster.
  if (!(await isKeySelfCertifying(device.deviceId, device.publicKeyJwk))) return false; // forged/invalid entry

  // 3347c: a first look only, to skip learning a bundle off a stale entry. The
  // map that is WRITTEN is read again after the await below — a sibling merged
  // in the meantime would otherwise be overwritten by this stale copy.
  if (!entryIsNewer(loadRoster()[device.deviceId], device)) return false;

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

  const map = loadRoster();
  const existing = map[device.deviceId];
  const coreNewer = !existing || stampOf(device.updatedAt) > stampOf(existing.updatedAt);
  const incomingProfile = sanitizeDeviceProfile(device);
  const profileNewer = !!incomingProfile.profileAt
    && stampOf(incomingProfile.profileAt) > stampOf(existing?.profileAt);
  if (!coreNewer && !profileNewer) return false;

  const keptProfile: DeviceProfile = profileNewer
    ? incomingProfile
    : {
        name: existing?.name,
        kind: existing?.kind,
        shell: existing?.shell,
        appVersion: existing?.appVersion,
        profileAt: existing?.profileAt,
      };

  // 1221k: Die Beglaubigung folgt dem KERN (sie gehört zum Schlüssel-Material,
  // nicht zum Steckbrief). Ein eingehender Stand ohne sie löscht eine vorhandene
  // NICHT weg — ein Alt-Gerät kennt das Feld gar nicht, und die Beglaubigung ist
  // eine dauerhaft wahre Aussage, die niemand für ein anderes Gerät erfinden kann.
  const keptCert = (coreNewer ? device.accountKeyCert : existing?.accountKeyCert) ?? existing?.accountKeyCert;
  // 2952: die Siegel-Beglaubigung ebenso — und gelernt (oben), damit auch die
  // eigenen Geräte einander auf den Siegel-Schlüssel siegeln.
  const keptSealCert = (coreNewer ? device.sealCert : existing?.sealCert) ?? existing?.sealCert;
  const keptBundle = (coreNewer ? device.signalBundle : existing?.signalBundle) ?? existing?.signalBundle;
  map[device.deviceId] = {
    deviceId: device.deviceId,
    publicKeyJwk: coreNewer ? device.publicKeyJwk : existing!.publicKeyJwk,
    isMain: coreNewer ? device.isMain === true : existing!.isMain,
    updatedAt: coreNewer ? device.updatedAt : existing!.updatedAt,
    ...(keptCert ? { accountKeyCert: keptCert } : {}),
    ...(keptSealCert ? { sealCert: keptSealCert } : {}),
    ...(keptBundle ? { signalBundle: keptBundle } : {}),
    ...stripEmpty(keptProfile),
  };
  if (!saveRoster(map)) return false; // nichts abgelegt ⇒ nicht uebernommen

  // Wurde DIESES Gerät von einem Geschwister-Gerät umbenannt, den eigenen
  // Steckbrief mitziehen — sonst schriebe ensureSelf() den alten Namen sofort
  // wieder zurück (Ping-Pong zwischen den beiden Geräten).
  if (profileNewer && device.deviceId === loadIdentity()?.deviceId) {
    saveOwnDeviceProfile(incomingProfile);
    if (incomingProfile.name) setOwnDeviceName(incomingProfile.name);
  }

  notifyRosterChanged();
  return true;
}

/** Leere Steckbrief-Felder gar nicht erst schreiben (hält die Liste schlank). */
function stripEmpty(profile: DeviceProfile): DeviceProfile {
  const out: DeviceProfile = {};
  if (profile.name) out.name = profile.name;
  if (profile.kind) out.kind = profile.kind;
  if (profile.shell) out.shell = profile.shell;
  if (profile.appVersion) out.appVersion = profile.appVersion;
  if (profile.profileAt) out.profileAt = profile.profileAt;
  return out;
}

/** Verwirft Listen-Einträge, die unter dem EUDI-Hash nicht mehr verknüpft sind. */
async function pruneUnlinked(): Promise<void> {
  let snapshot;
  // Cluster-relativ (683a): nur der eigene Profil-Cluster zählt — ein
  // abgespaltenes Profil behält nicht die Haupt-Cluster-Geräte in der Liste.
  try { snapshot = await readOwnClusterDevices(); } catch { return; }
  // 1131a: Nur eine Antwort, in der das EIGENE Gerät steht, taugt als Maßstab.
  // `unanswered` = Server nicht erreichbar (nichts wegwerfen, S10); `missing` =
  // die Antwort handelt nicht von diesem Gerät — sie darf seine Geschwister
  // nicht aus dem Roster streichen.
  if (snapshot.self !== 'listed') return;
  const allowed = new Set(snapshot.devices.map((d) => d.deviceId));
  const self = loadIdentity()?.deviceId;
  if (self) allowed.add(self); // sich selbst nie verwerfen
  const map = loadRoster();
  let changed = false;
  for (const deviceId of Object.keys(map)) {
    if (!allowed.has(deviceId)) { delete map[deviceId]; changed = true; }
  }
  if (changed && saveRoster(map)) notifyRosterChanged();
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
  if (!deviceId) return false;
  if (deviceId === loadIdentity()?.deviceId) return false; // sich selbst nie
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
  const map = loadRoster();
  if (!(deviceId in map)) return false;
  delete map[deviceId];
  if (!saveRoster(map)) return false;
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
 * 3390: what this run last announced of its own entry. The start announces it
 * twice — once here at the wiring, once more when the Signal bundle mirror is
 * ready (BackgroundPiece, 3305) — and on an unchanged entry the second was a
 * second Outbox send with a new history step (#38–#45: two `sync_change` at
 * every start). Only for the run: the first announce of every start stays.
 */
let lastAnnouncedSelf: string | null = null;

/** Kündigt den eigenen Geräte-Eintrag an alle verknüpften Geräte an. */
export function announceSelfDevice(): void {
  const self = ensureSelf();
  if (!self) return;
  const ser = JSON.stringify(self);
  if (ser === lastAnnouncedSelf) return;
  lastAnnouncedSelf = ser;
  syncUpsert(POT_ACCOUNT_DEVICE, self);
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
  // 2952: Hardware-Gerät → Siegel-Beglaubigung anlegen (still, einmalig) und den
  // Eintrag mit ihr neu ankündigen; die Liste reist dann zu Kontakten und Geräten.
  void ensureSealCert().then((c) => { if (c) announceSelfDevice(); }).catch(() => {});
  void pruneUnlinked();
  // 941: Steckbrief feststellen/nachziehen. Async (die Desktop-Hülle nennt ihre
  // Version nur asynchron) und bewusst NACH dem ersten Ankündigen — Bestands-
  // Geräte holen ihren Steckbrief so beim nächsten Start von selbst nach.
  void refreshOwnDeviceProfile();
}
