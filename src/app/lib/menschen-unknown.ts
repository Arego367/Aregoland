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
 *
 * 3882x: the rule's store, its first-sync rule, who is unknown and the four
 * gates run in the core (card 4, `core/src/cards/people/menschen.rs`). Here:
 * the change event, the further identity's contact answer and card 2's
 * self-unlock (the core asks for them, `{need}`), and the one-time move of the
 * old request world — its keys were never declared, and the core reaches only
 * declared keys.
 */

import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { findIdentityContact } from '@/app/lib/identities/identity-contacts';
import { clockStamp } from "@/app/lib/clock-format";
import { savePersistedChat, loadPersistedChats } from "@/app/lib/chats";
import { canSelfUnlockReachability, isAdultLevel, isChildSelfDetermined } from "@/app/lib/child-lock";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { loadIdentity, getVerwalter } from "@/app/auth/identity";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { gatherPersonInputs, type PersonGathered } from "@/app/lib/person-identity";
import { foldWire } from "@/app/lib/person-identity";
import { writeLocal, localKey } from "@/app/lib/local-store";

/**
 * **Die Regel reist zwischen den eigenen Geräten (1685).** Sie wird im
 * P2P-Empfang JEDES Geräts angewandt — lag sie je Gerät, verwarf das Handy
 * Pakete von Unbekannten, während das Tablet sie auf der offenen Voreinstellung
 * annahm. Der Topf `setting_unknown_policy` steht in `settings-sync.ts`.
 */
const UNKNOWN_POLICY_KEY = localKey("aregoland_unknown_policy", { travels: "pot", pot: "setting_unknown_policy" });

export const UNKNOWN_POLICY_CHANGED_EVENT = "aregoland-unknown-policy-changed";

/**
 * 4936o: the calls from strangers have their own rule (Aras 4936g/4936i:
 * messages allowed but no calls, or the other way round). Until it is set, the
 * stored messages value counts for calls too — one rule held both before. It
 * travels like the messages rule; the core reads it (`unknownCalls`).
 */
const UNKNOWN_CALL_POLICY_KEY = localKey("aregoland_unknown_call_policy", { travels: "pot", pot: "setting_unknown_call_policy" });

/** Änderungs-Stempel der Anruf-Regel (4936o), wie der der Nachrichten-Regel. */
export const UNKNOWN_CALL_POLICY_SYNC_AT_KEY = localKey("aregoland_app_setting_at_unknown_call_policy", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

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
  return peopleAsk<UnknownPolicy>("menschen", { q: "unknown", self: isChildSelfDetermined() });
}

export function setUnknownPolicy(p: UnknownPolicy): void {
  peopleAct("menschen", { op: "setUnknown", value: p });
  notifyUnknownPolicy();
}

function notifyUnknownPolicy(): void {
  try { window.dispatchEvent(new Event(UNKNOWN_POLICY_CHANGED_EVENT)); } catch { /* SSR */ }
}

// Declared here for the door list (card 0.78); the core names the keys itself.
void UNKNOWN_POLICY_KEY;
void UNKNOWN_POLICY_SYNC_AT_KEY;
void UNKNOWN_CALL_POLICY_KEY;
void UNKNOWN_CALL_POLICY_SYNC_AT_KEY;

/**
 * 4936o — „Anrufe von Unbekannten": the rule for a stranger's call, on its
 * own beside the messages rule ({@link loadUnknownPolicy}). Never set → the
 * stored messages value, else the same default (off from 12). A stranger's
 * call still needs the self-unlock as well ({@link strangerCallsAllowed}).
 */
export function loadUnknownCallPolicy(): UnknownPolicy {
  return peopleAsk<UnknownPolicy>("menschen", { q: "unknownCalls", self: isChildSelfDetermined() });
}

export function setUnknownCallPolicy(p: UnknownPolicy): void {
  peopleAct("menschen", { op: "setUnknownCalls", value: p });
  notifyUnknownPolicy();
}

/** The calls rule as this device set it — `null`: never set here (the pot then carries nothing). */
export function readUnknownCallPolicySetting(): UnknownPolicy | null {
  return peopleAsk<UnknownPolicy | null>("menschen", { q: "unknownCallsSetting" });
}

/** Receiving side of the calls pot — the same first-sync rule as {@link internalApplyUnknownPolicy}. */
export function internalApplyUnknownCallPolicy(value: unknown): void {
  const { set } = peopleAct<{ set: boolean }>("menschen", { op: "applyUnknownCalls", value: JSON.stringify(value) ?? "null" });
  if (set) notifyUnknownPolicy();
}

/** Die Regel, wie sie hier liegt — `null`: auf diesem Gerät nie gesetzt. */
export function readUnknownPolicySetting(): UnknownPolicy | null {
  return peopleAsk<UnknownPolicy | null>("menschen", { q: "unknownSetting" });
}

/**
 * Empfangsseite des Topfes. Beim ERSTEN Abgleich dieses Geräts (noch kein
 * Stempel) gewinnt „blockieren": stand es auf einem der beiden Geräte, bleibt
 * es stehen — die zwei Stände lagen bis hierher je Gerät, und keiner ist
 * „neuer". Danach gilt der zuletzt gesetzte Wert.
 */
export function internalApplyUnknownPolicy(value: unknown): void {
  const { set } = peopleAct<{ set: boolean }>("menschen", { op: "applyUnknown", value: JSON.stringify(value) ?? "null" });
  if (set) notifyUnknownPolicy();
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
  return unknownSenderFrom(deviceId, further ? { known: !!findIdentityContact(further, deviceId) } : null, gatherPersonInputs);
}

/**
 * The rule of {@link isUnknownSender} over what other cards answer: the
 * further identity's own contact answer (`null` = seen from the page), the
 * proven person inputs — gathered only when the direct contacts do not
 * decide.
 */
export function unknownSenderFrom(deviceId: string, further: { known: boolean } | null, persons: () => PersonGathered): boolean {
  return askGate("unknown", deviceId, { further, canSelf: () => false, persons });
}

/**
 * 5335 (card 4 4.60): is the peer of a 1:1 call one of my contacts, as far as
 * calling goes? Judged from my own data only — never a question to the
 * network or the other side (no leak). The receiving gate's notion
 * ({@link isUnknownSender}: a direct contact, or a proven further device of
 * one), and a linked child or my guardian counts as a contact too. A failed
 * read says yes (the call goes as before, nothing is held back by a fault).
 */
export function isCallContact(peerId: string, asOwnDeviceId?: string | null): boolean {
  try {
    if (getVerwalter().includes(peerId)) return true;
    if (loadLinkedChildren().some((c) => c.childId === peerId)) return true;
    return !isUnknownSender(peerId, asOwnDeviceId);
  } catch {
    return true;
  }
}

/**
 * A gate asked of the core. The core answers at once where the direct
 * contacts or the switches decide, and names what it still needs otherwise —
 * the proven person inputs, card 2's self-unlock — which this side gathers.
 */
function askGate(kind: GateKind | "unknown", deviceId: string, i: GateInputs, house: string | null = null): boolean {
  const q: Record<string, unknown> = {
    q: "gate", kind, id: deviceId, me: loadIdentity()?.deviceId ?? null,
    self: isChildSelfDetermined(), adult: isAdultLevel(), further: i.further ? i.further.known : null,
    ...(house ? { house } : {}),
  };
  for (let round = 0; round < 3; round++) {
    const r = peopleAsk<boolean | { need: "persons" | "canSelf" }>("menschen", q);
    if (typeof r === "boolean") return r;
    if (r.need === "persons") Object.assign(q, foldWire(i.persons()));
    else q.canSelf = i.canSelf();
  }
  throw new Error("menschen gate: the core kept asking");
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
  return gateFrom("dropUnknown", deviceId, gateInputs(deviceId, asOwnDeviceId));
}

export type GateKind = "dropUnknown" | "dropRequest" | "strangerCalls" | "dropIncoming";

/** What the gates take from other cards: the further identity's answer, card 2's self-unlock, the proven person inputs. */
export interface GateInputs {
  further: { known: boolean } | null;
  canSelf: () => boolean;
  persons: () => PersonGathered;
}

function gateInputs(deviceId: string, asOwnDeviceId?: string | null): GateInputs {
  const further = asOwnDeviceId ? furtherIdentityOfDevice(asOwnDeviceId) : null;
  return {
    further: further ? { known: !!findIdentityContact(further, deviceId) } : null,
    canSelf: canSelfUnlockReachability,
    persons: gatherPersonInputs,
  };
}

/** The four gates over their inputs. */
export function gateFrom(kind: GateKind, deviceId: string, i: GateInputs, house: string | null = null): boolean {
  return askGate(kind, deviceId, i, house);
}

/**
 * The receiver's own bolt for a contact request from a non-contact (2952jn,
 * two switches since 6660w). `houseId` — the house the request came out of, as
 * the server's attested frame names it: then the choice for that house counts,
 * else the switch for all houses. Without one it came by recommendation or
 * link and that switch answers. The server refuses already at sending
 * (`requests_disabled`); this is the second bolt, for a value that has not
 * reached the server yet. An existing contact (also one I asked myself) is no
 * stranger and always comes through.
 */
export function shouldDropContactRequestFrom(deviceId: string, houseId: string | null = null): boolean {
  return gateFrom("dropRequest", deviceId, gateInputs(deviceId, null), houseId);
}

/**
 * Darf ein FREMDER (Nicht-Kontakt) den Empfänger per Anruf erreichen?
 *
 * Default NEIN: Anruf ist für ALLE kontakte-only (Aras 550n/550q — „ohne Kontakte
 * gibts kein Anruf", gilt für Kind UND Erwachsene). Nur ein Konto, das die
 * Fremd-Erreichbarkeit SELBST freigeschaltet hat, lässt Fremde durch — und das
 * geht ausschließlich ab EUDI-verbürgtem FSK 16 mit dem Schalter „Anrufe von
 * Unbekannten" ({@link loadUnknownCallPolicy}; bis 4936o war es „Anfragen
 * erlauben"). Der globale Live-Gang-Hebel
 * ({@link canSelfUnlockReachability}) steuert, ob die Selbst-Freischaltung
 * überhaupt greift: in der Testphase AN (jetzt testbar), zum offiziellen Start
 * AUS — dann ist JEDER strikt contacts-only.
 *
 * 2952jn: Die Kontakt-Anfrage selbst hängt NICHT mehr an diesem Riegel — der
 * Schalter ist ab 12 für jeden bedienbar ({@link shouldDropContactRequestFrom}).
 * Der Anruf eines Fremden bleibt bei EUDI-FSK 16 + Live-Gang-Hebel.
 *
 * 4936o: the second condition is the calls rule of its own, so messages and
 * calls from strangers are allowed or blocked each on its own. A stranger's
 * call frame is no longer dropped by the messages rule (p2p-manager
 * `handleFrame`) — this gate decides it, on both signal ways.
 */
export function strangerCallsAllowed(): boolean {
  return gateFrom("strangerCalls", "", gateInputs("", null));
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
  // 3301 (H4e): `asOwnDeviceId` — the own identity on this side of the room.
  return gateFrom("dropIncoming", deviceId, gateInputs(deviceId, asOwnDeviceId));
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
