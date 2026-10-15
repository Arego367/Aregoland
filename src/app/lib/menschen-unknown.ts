/** Privacy-Setting für eingehende Pakete von Unbekannten (Aufgabe 1146b).
 *
 * Vorgänger war das Anfragen-System (`menschen-requests.ts`, Strikt/Locker).
 * Neu: zwei Werte — `block` verwirft eingehende Pakete von Sendern ausserhalb
 * von `aregoland_contacts` im P2P-Receiver clientseitig sofort; `allow` lässt
 * sie durch und die Sender erscheinen mit „Unbekannt"-Markierung in der
 * Menschen-Liste. Default ist `block` ab 12, auch für Erwachsene (2943bv);
 * unter 12 `allow`, weil die Nachricht eines Fremden dort an den Verwalter geht.
 *
 * Unter 12 wird das Setting nicht angezeigt (4.9-Hardlock, Anfragen laufen via
 * Verwalter-Inbox); ab 12 entscheidet das Kind selbst.
 */

import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { findIdentityContact } from '@/app/lib/identities/identity-contacts';
import { clockStamp } from "@/app/lib/clock-format";
import { loadContacts, isBlocked } from "@/app/auth/contacts";
import { savePersistedChat, loadPersistedChats } from "@/app/lib/chats";
import { canSelfUnlockReachability } from "@/app/lib/child-lock";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { defaultStrangerPolicy, loadContactRequestPolicy } from "@/app/lib/contact-request-policy";
import { writeLocal, readLocal, localKey } from "@/app/lib/local-store";

/**
 * **Die Regel reist zwischen den eigenen Geräten (1685).** Sie wird im
 * P2P-Empfang JEDES Geräts angewandt — lag sie je Gerät, verwarf das Handy
 * Pakete von Unbekannten, während das Tablet sie auf der offenen Voreinstellung
 * annahm. Der Topf `setting_unknown_policy` steht in `settings-sync.ts`.
 */
const UNKNOWN_POLICY_KEY = localKey("aregoland_unknown_policy", { travels: "pot", pot: "setting_unknown_policy" });

export const UNKNOWN_POLICY_CHANGED_EVENT = "aregoland-unknown-policy-changed";

/** Änderungs-Stempel der Regel; zeigt zugleich, ob dieses Gerät schon abgeglichen hat. */
export const UNKNOWN_POLICY_SYNC_AT_KEY = localKey("aregoland_app_setting_at_unknown_policy", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});
const MIGRATION_MARKER_KEY = localKey("aregoland_unknown_policy_migrated_v1", {
  stays: "marker",
  why: "Einmal-Merker: die Umstellung auf die Unbekannt-Regel ist auf diesem Gerät gelaufen.",
});
const LEGACY_REQUEST_MODE_KEY = "aregoland_request_mode";
const LEGACY_PENDING_REQUESTS_KEY = "aregoland_pending_requests";

export type UnknownPolicy = "block" | "allow";

/** 2943bv: never set → off from 12, as for requests ({@link defaultStrangerPolicy}). */
export function loadUnknownPolicy(): UnknownPolicy {
  return readUnknownPolicySetting() ?? defaultStrangerPolicy();
}

export function setUnknownPolicy(p: UnknownPolicy): void {
  writeLocal(UNKNOWN_POLICY_KEY, p);
  try { window.dispatchEvent(new Event(UNKNOWN_POLICY_CHANGED_EVENT)); } catch { /* SSR */ }
}

/** Die Regel, wie sie hier liegt — `null`: auf diesem Gerät nie gesetzt. */
export function readUnknownPolicySetting(): UnknownPolicy | null {
  const raw = readLocal(UNKNOWN_POLICY_KEY);
  return raw === "block" ? "block" : raw === "allow" ? "allow" : null;
}

/**
 * Empfangsseite des Topfes. Beim ERSTEN Abgleich dieses Geräts (noch kein
 * Stempel) gewinnt „blockieren": stand es auf einem der beiden Geräte, bleibt
 * es stehen — die zwei Stände lagen bis hierher je Gerät, und keiner ist
 * „neuer". Danach gilt der zuletzt gesetzte Wert.
 */
export function internalApplyUnknownPolicy(value: unknown): void {
  if (value !== "allow" && value !== "block") return;
  const everSynced = !!readLocal(UNKNOWN_POLICY_SYNC_AT_KEY);
  const local = readUnknownPolicySetting();
  const next: UnknownPolicy = everSynced ? value : (local === "block" ? "block" : value);
  if (next !== local) setUnknownPolicy(next);
}

/** Sender ist „unbekannt", wenn er weder ein direkter Kontakt ist NOCH ein
 *  BELEGT weiteres Gerät eines bekannten Kontakts. Letzteres löst Aras' Symptom
 *  „sende von Windows, keiner sieht es": die Windows-Geräte-ID steht nicht direkt in
 *  den Kontakten, aber sie gehört nachweisbar zum Konto des bekannten Kontakts
 *  (= seinem Handy), darf also nicht als Unbekannter verworfen werden.
 *
 *  1650 — DIE ZWEITE HÄLFTE DIESES SATZES HING AN EINER FREMDEN BEHAUPTUNG.
 *  Bis dahin fragte diese Zeile `findContactByDevice`, also die ROHE geteilte
 *  Geräte-Liste. Wer darin eine fremde Kennung unterbrachte, machte einen
 *  Unbeteiligten zum „bekannten Absender" — und ein bekannter Absender kommt
 *  durch {@link shouldDropIncomingFrom} unabhängig vom Fremd-Schalter durch.
 *  Gemessen vom Tester (1652c, streng kontakte-only Welt): `isUnknownSender`
 *  kippte nach der Behauptung eines Dritten von `true` auf `false`, das Offer
 *  erreichte den Klingel-Zustand, und der an die native Hülle gespiegelte Satz
 *  trug ihn am GESPERRTEN Bildschirm mit — bei unverändert `allowStrangers=false`.
 *  Damit hing Aras' Regel „ohne Kontakte gibt es keinen Anruf" (550n/550q) an
 *  dem, was ein Dritter über den Anrufer behauptet hat (**S13** und **S17**).
 *
 *  Gefragt wird darum die Empfänger-Tür ({@link delivery-targets}), die nur den
 *  Beweis-Modus kennt: gehören die Kennung des Absenders und die eines meiner
 *  Kontakte BELEGBAR zum selben Konto? Der direkte Kontakt bleibt der ANKER und
 *  wird eine Zeile darüber ohne jede Bedingung anerkannt — verloren geht nie ein
 *  Kontakt, sondern höchstens ein Zusatz-Gerät ohne beglaubigte Liste (**P14**,
 *  Preis gemessen 1650h).
 *
 *  KEIN RÜCKFALL (**S12**): ist der Beweis-Topf leer (frischer Start, bevor
 *  `verifyStoredAttestations()` gelaufen ist), gilt der engere Zustand — das ist
 *  die richtige Richtung (**P16**), nicht ein Notfall, in dem die rohe Liste
 *  einspringt. */
export function isUnknownSender(deviceId: string, asOwnDeviceId?: string | null): boolean { // test seam (2943l)
  if (!deviceId) return true;
  // 3301 (H4e): seen from a FURTHER own identity (a profile's 1:1 room), the
  // sender is known only as that identity's contact — never by the page's list.
  const further = asOwnDeviceId ? furtherIdentityOfDevice(asOwnDeviceId) : null;
  if (further) return !findIdentityContact(further, deviceId);
  const contacts = loadContacts();
  if (contacts.some((c) => c.deviceId === deviceId)) return false;
  const proven = buildDeliveryIndex();
  return !contacts.some((c) => !!c.deviceId && proven.sameAccount(c.deviceId, deviceId));
}

/** True wenn ein eingehendes Paket des Senders verworfen werden soll
 *  (Policy `block` und Sender ausserhalb der Kontakte). Wird im P2P-Receiver
 *  und im Inbox-WS-Handler vor jeder Paket-Verarbeitung gecheckt.
 *
 *  1650 — WAS DIE ENGE HIER ZUSÄTZLICH KOSTET, ausdrücklich benannt (**P14**):
 *  Diese Zeile fragt dieselbe Wurzel wie das Anruf-Gate, also wirkt die
 *  Verengung aus {@link isUnknownSender} auch hier. Bei Policy `block` (NICHT
 *  die Vorgabe unter 12) fällt damit auch das Paket eines EHRLICHEN
 *  Zusatz-Geräts weg, dessen Liste noch keinen Beweis trägt. Das ist der Preis
 *  dafür, dass die Wurzel EINMAL repariert ist statt an einer Tür eng und an der
 *  anderen weit zu sein: sonst öffnete dieselbe fremde Behauptung weiter den
 *  Paket-Weg, und ein Unbeteiligter stünde als Gerät eines Kontakts in der
 *  Menschen-Liste. Der Kontakt selbst ist nie betroffen (Anker). */
export function shouldDropFromUnknown(deviceId: string, asOwnDeviceId?: string | null): boolean {
  if (loadUnknownPolicy() !== "block") return false;
  return isUnknownSender(deviceId, asOwnDeviceId);
}

/**
 * 2952jn (Aras 2952je): „Anfragen erlauben" ist DER Schalter für Kontakt-Anfragen
 * von Nicht-Kontakten — über eine Empfehlung, aus einer Haus-Mitgliederliste
 * oder sonst woher. Steht er auf aus, kommt keine solche Anfrage in die Liste;
 * sie fällt still weg wie bei einem Block (der Absender sieht nichts anderes).
 * Der Server weist sie schon beim Senden ab (`requests_disabled`); dies ist der
 * zweite Riegel, falls sie doch ankommt (Schalter noch nicht am Server, ein
 * weiteres Gerät mit älterem Stand). Ein bestehender Kontakt (auch einer, den
 * ich selbst angefragt habe) ist kein Fremder und kommt immer durch.
 */
export function shouldDropContactRequestFrom(deviceId: string): boolean {
  if (loadContactRequestPolicy() !== "block") return false;
  return isUnknownSender(deviceId);
}

/**
 * Darf ein FREMDER (Nicht-Kontakt) den Empfänger per Anruf erreichen?
 *
 * Default NEIN: Anruf ist für ALLE kontakte-only (Aras 550n/550q — „ohne Kontakte
 * gibts kein Anruf", gilt für Kind UND Erwachsene). Nur ein Konto, das die
 * Fremd-Erreichbarkeit SELBST freigeschaltet hat, lässt Fremde durch — und das
 * geht ausschließlich ab EUDI-verbürgtem FSK 16 mit dem Schalter „Anfragen
 * erlauben" ({@link loadContactRequestPolicy}). Der globale Live-Gang-Hebel
 * ({@link canSelfUnlockReachability}) steuert, ob die Selbst-Freischaltung
 * überhaupt greift: in der Testphase AN (jetzt testbar), zum offiziellen Start
 * AUS — dann ist JEDER strikt contacts-only.
 *
 * 2952jn: Die Kontakt-Anfrage selbst hängt NICHT mehr an diesem Riegel — der
 * Schalter ist ab 12 für jeden bedienbar ({@link shouldDropContactRequestFrom}).
 * Der Anruf eines Fremden bleibt bei EUDI-FSK 16 + Live-Gang-Hebel.
 */
export function strangerCallsAllowed(): boolean {
  return canSelfUnlockReachability() && loadContactRequestPolicy() === "allow";
}

/**
 * 454ar/550q: Einheitliches Anruf-Empfänger-Gate — „bekannter Kontakt? ja/nein".
 * Bei nein wird das eingehende Anruf-Signal SOFORT und STILL verworfen
 * (stiller Abwurf, Aras 550j/550q): beim Anrufer sieht alles normal aus, beim
 * Empfänger kommt nichts an, kein Hinweis aufs Blocken (kein Existenz-/Online-
 * Leak). Damit greift ein Kontakt-Entzug/-Block sofort, ohne zweites System.
 * - Blockierte: immer weg.
 * - Bekannter Kontakt (oder ein weiteres Gerät eines Kontakts, siehe
 *   {@link isUnknownSender}): immer durch.
 * - Fremder: kontakte-only für ALLE → stiller Abwurf, AUSSER das Konto hat die
 *   Fremd-Erreichbarkeit selbst freigeschaltet ({@link strangerCallsAllowed},
 *   nur EUDI-FSK 16+, zum Live-Gang global aus). Kein FSK-Sonderweg mehr für
 *   Kinder — die frühere „ab FSK 12 darf jeder klingeln"-Linie (550a/550f) ist
 *   mit Aras' Final-Entscheidung 550q ersetzt.
 */
export function shouldDropIncomingFrom(deviceId: string, asOwnDeviceId?: string | null): boolean {
  if (!deviceId) return true;
  if (isBlocked(deviceId)) return true;
  // 3301 (H4e): `asOwnDeviceId` — the own identity on this side of the room.
  if (!isUnknownSender(deviceId, asOwnDeviceId)) return false;
  return !strangerCallsAllowed();
}

/** Einmalige Migration der Alt-Anfragen-Welt (1021m → 1146b):
 *   - `aregoland_request_mode` (strict/locker) → wird gelöscht. Beide alten
 *     Werte mappen defensiv auf den neuen Default `allow`, damit niemand mit
 *     Strikt-Modus durch das Update plötzlich blockiert wird.
 *   - `aregoland_pending_requests` (gesammelte Anfragen-Einträge) → werden in
 *     normale PersistedChats umgewandelt. Sie erscheinen damit in der
 *     Menschen-Liste, dank fehlender Kontakt-Beziehung automatisch mit der
 *     „Unbekannt"-Markierung. Anschliessend wird der Alt-Key entfernt. */
export function migratePendingRequestsOnce(): void {
  try {
    if (localStorage.getItem(MIGRATION_MARKER_KEY)) return;

    let migratedCount = 0;
    // 2117: the old keys go only once every request REALLY lies in the chat
    // list. Otherwise they stay, no marker is set, and the next start tries
    // again (a chat already there is skipped).
    let allStored = true;
    try {
      const raw = localStorage.getItem(LEGACY_PENDING_REQUESTS_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          const existingIds = new Set(loadPersistedChats().map((c) => c.id));
          for (const req of arr) {
            if (!req?.id || existingIds.has(req.id)) continue;
            const ts: number = typeof req.timestamp === "number" ? req.timestamp : Date.now();
            if (!savePersistedChat({
              id: req.id,
              name: typeof req.name === "string" && req.name ? req.name : req.id,
              avatarUrl: typeof req.avatar === "string" ? req.avatar : "",
              isGroup: false,
              lastMessage: typeof req.preview === "string" ? req.preview : "",
              time: clockStamp(ts),
              sortKey: ts,
              unreadCount: req.kind === "message" ? 1 : 0,
              roomId: "",
            })) { allStored = false; continue; }
            existingIds.add(req.id);
            migratedCount++;
          }
        }
      }
    } catch { /* einzelne Migrationen sind best effort */ }
    if (!allStored) return;

    localStorage.removeItem(LEGACY_PENDING_REQUESTS_KEY);
    localStorage.removeItem(LEGACY_REQUEST_MODE_KEY);
    writeLocal(MIGRATION_MARKER_KEY, new Date().toISOString());

    if (migratedCount > 0) {
      try {
        console.log(`[unknown-policy-Migration v1] ${migratedCount} Anfragen → PersistedChat (Unbekannt-Markierung)`);
        window.dispatchEvent(new Event("aregoland-chats-changed"));
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}
