/** The switches for contact requests (card 4 4.30, 343c; two since 6660w).
 *
 *   - **From houses** (`house`): off unless the person switched it on. One
 *     house can differ from it, both ways ({@link setHouseRequestPolicy}).
 *   - **By recommendation or link** (`link`): on unless switched off; from 12
 *     to 17 off unless switched on (6937).
 *
 * The server enforces them at SENDING (the receiver may be offline) and
 * refuses openly (`requests_disabled`): the sender's app says at the tap that
 * the person switched it off. The local values are what this device last knew,
 * for the display and as the receiver's own bolt.
 *
 * Below 12 the switches are not shown: house requests are off, a request by
 * recommendation or link goes to the guardian.
 *
 * The stored side and its rules run in the core (card 4,
 * `core/src/cards/people/policy.rs`); this file is the adapter. The signed
 * requests, the network and the change event stay here; card 0's
 * „self-determined" goes in with the question.
 */

import { proofHeaders } from "@/app/lib/proof-headers";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { definePot, syncUpsert } from "@/app/lib/sync-engine";
import { isAdultLevel, isChildSelfDetermined } from "@/app/lib/child-lock";

/**
 * **Der Schalter reist zwischen den eigenen Geräten (1685).** Der Server hält ihn
 * je GERÄTE-Kennung (`user_auth.accept_unknown_requests`), und eine Anfrage geht
 * an eine Geräte-Kennung — wer auf dem Handy „blocken" wählte, war über das
 * Tablet weiter anfragbar, das auf der offenen Voreinstellung stand. Der Topf
 * `setting_contact_request_policy` (`settings-sync.ts`) trägt die Wahl zu jedem
 * eigenen Gerät, und jedes schiebt sie an SEINE Server-Zeile
 * ({@link pushContactRequestPolicyToServer}).
 */
export const CONTACT_REQUEST_POLICY_KEY = localKey("aregoland_contact_request_policy", { travels: "pot", pot: "setting_contact_request_policy" });

/** 6660w: the switch „by recommendation or link" — travels like the one above. */
export const CONTACT_LINK_POLICY_KEY = localKey("aregoland_contact_link_policy", { travels: "pot", pot: "setting_contact_link_policy" });

/** 6660w: the own choices for single houses, `[{id, v, updatedAt}]` (pot `contact_request_house`, `settings-sync.ts`). */
export const CONTACT_REQUEST_HOUSES_KEY = localKey("aregoland_contact_request_houses", { travels: "pot", pot: "contact_request_house" });

export const CONTACT_LINK_POLICY_CHANGED_EVENT = "aregoland-contact-link-policy-changed";
export const CONTACT_REQUEST_HOUSES_CHANGED_EVENT = "aregoland-contact-request-houses-changed";

export const CONTACT_REQUEST_POLICY_CHANGED_EVENT = "aregoland-contact-request-policy-changed";

/** Änderungs-Stempel des Schalters; zeigt zugleich, ob dieses Gerät schon abgeglichen hat. */
export const CONTACT_REQUEST_POLICY_SYNC_AT_KEY = localKey("aregoland_app_setting_at_contact_request_policy", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/**
 * Die Wahl liegt hier, ist aber noch nicht bei der Server-Zeile DIESES Geräts
 * angekommen. Solange der Merker steht, gilt der lokale Stand und wird erneut
 * geschickt — ohne ihn holte {@link fetchContactRequestPolicy} den alten
 * Server-Stand zurück und verteilte ihn als neue Wahl an alle Geräte.
 */
const PUSH_PENDING_KEY = localKey("aregoland_contact_request_policy_push_pending", {
  stays: "transport",
  why: "Die Wahl ist noch nicht bei der Server-Zeile dieses Geräts angekommen und wird erneut geschickt.",
});

/**
 * 6660w: what the server row of each own identity on this device last took,
 * `{ <device id>: <state text> }`. A house left or joined, or an identity new
 * on this device, shows as a difference and is sent.
 */
const STATE_SENT_KEY = localKey("aregoland_contact_request_state_sent", {
  stays: "transport",
  why: "What this device's rows at the server last took; compared before sending again.",
});

export type ContactRequestPolicy = "allow" | "block";
/** The pot of the own choices for houses, one entry per house. */
export const POT_REQUEST_HOUSES = definePot<HouseRequestChoice>("contact_request_house");
/** Which of the two switches. */
export type ContactRequestSwitch = "house" | "link";
/** The own choice for one house as it travels; `general` = like all houses. */
export interface HouseRequestChoice { id: string; v: ContactRequestPolicy | "general"; updatedAt: string }

// Declared here for the door list (card 0.78); the core names the keys itself.
void CONTACT_REQUEST_POLICY_KEY;
void PUSH_PENDING_KEY;
void CONTACT_LINK_POLICY_KEY;
void CONTACT_REQUEST_HOUSES_KEY;

/** Der Schalter, wie er hier liegt — `null`: auf diesem Gerät nie gesetzt. */
export function readContactRequestPolicySetting(which: ContactRequestSwitch = "house"): ContactRequestPolicy | null {
  return peopleAsk<ContactRequestPolicy | null>("policy", { q: "setting", which });
}

const STRANGER_DEFAULT_MIGRATED_KEY = localKey("aregoland_contact_request_default_off_v1", {
  stays: "marker",
  why: "Einmal-Merker: der alte, vom Server gespiegelte Vorgabe-Wert „allow“ ist auf diesem Gerät abgeräumt (2943bv).",
});
void STRANGER_DEFAULT_MIGRATED_KEY;

/**
 * 2943bv, once per device: before, „allow" was the server's default, and
 * {@link fetchContactRequestPolicy} mirrored it into this travelling key —
 * a stored „allow" is that mirror, not a choice (one could only choose „off"
 * then). Left standing it would reach a sibling through the pot, be pushed to
 * that device's server row and count there as the owner's choice. A pending
 * push is a real choice on its way and stays.
 */
export function dropMirroredRequestDefaultOnce(): void {
  peopleAct("policy", { op: "dropMirrored" });
}

/** The value in force: from houses off, by recommendation or link on (from 12 to 17 off), unless set. */
export function loadContactRequestPolicy(which: ContactRequestSwitch = "house"): ContactRequestPolicy {
  return peopleAsk<ContactRequestPolicy>("policy", { q: "load", which, self: isChildSelfDetermined(), adult: isAdultLevel() });
}

/** What holds for one house, and whether it is the person's own choice for it. */
export function loadHouseRequestPolicy(spaceId: string): { value: ContactRequestPolicy; own: boolean } {
  return peopleAsk("policy", { q: "house", space: spaceId, self: isChildSelfDetermined() });
}

function fire(name: string): void {
  try {
    window.dispatchEvent(new Event(name));
  } catch {
    /* SSR / privater Modus */
  }
}

function notifyChanged(which: ContactRequestSwitch): void {
  fire(which === "link" ? CONTACT_LINK_POLICY_CHANGED_EVENT : CONTACT_REQUEST_POLICY_CHANGED_EVENT);
}

/**
 * Empfangsseite der beiden Töpfe. „From houses": beim ERSTEN Abgleich dieses
 * Geräts (noch kein Stempel) gewinnt die Sperre: stand sie auf einem der beiden
 * Geräte, bleibt sie stehen — die zwei Stände lagen bis hierher je Gerät, und
 * keiner ist „neuer". Danach, und bei „by recommendation or link" immer, gilt
 * der zuletzt gesetzte Wert (the core's rule).
 */
export function internalApplyContactRequestPolicy(value: unknown, which: ContactRequestSwitch = "house"): void {
  if (value === undefined) return;
  if (peopleAct<boolean>("policy", { op: "apply", which, value: JSON.stringify(value) })) notifyChanged(which);
}

/** One own identity on this device with the houses it is a member of. */
interface RequestIdentity { identity: UserIdentity; spaces: string[] }

/**
 * The page's identity and every profile a house knows me by: a request goes to
 * the id the house lists, so each id's row carries the switches, and only its
 * own houses — never a hint that two ids are one person.
 */
function requestIdentities(page: UserIdentity): RequestIdentity[] {
  const all = new Map<string, RequestIdentity>([[page.deviceId, { identity: page, spaces: [] }]]);
  for (const space of loadSpaces()) {
    const me = hausIdentity(space.id);
    if (!me) continue;
    const at = all.get(me.deviceId) ?? { identity: me, spaces: [] };
    at.spaces.push(space.id);
    all.set(me.deviceId, at);
  }
  return [...all.values()];
}

interface RequestState { house: string; link: string; houses: string; text: string }

/** One switch as the person just set it, not stored yet. */
interface SwitchChange { which: ContactRequestSwitch; p: ContactRequestPolicy }

function stateOf({ identity, spaces }: RequestIdentity, change?: SwitchChange): RequestState {
  return peopleAsk<RequestState>("policy", { q: "state", id: identity.deviceId, self: isChildSelfDetermined(), spaces, ...change });
}

async function postState(state: RequestState, id: UserIdentity): Promise<boolean> {
  try {
    const timestamp = Date.now();
    const { canonical } = peopleAsk<{ canonical: string }>("small", { q: "policyWire", kind: "state", id: id.deviceId, policy: state.text, ts: timestamp });
    const signature = await signData(getSigningKey(id), canonical);
    const res = await fetch("/contact-request-policy/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: id.deviceId,
        house: state.house, link: state.link, houses: state.houses,
        signature,
        timestamp,
        publicKeyJwk: id.publicKeyJwk ?? null,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Nothing chosen, nothing to say: such a row is never written. */
const EMPTY_STATE = "-|-|";

function sentStates(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(readLocal(STATE_SENT_KEY) ?? "null");
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, string> : {};
  } catch {
    return {};
  }
}

/**
 * Sends what each own identity's row at the server should hold, where it
 * differs from what the row last took (`force`: the page's in any case).
 * `true` = every row stands. `change`: with this switch set as given.
 */
async function sendStates(page: UserIdentity, force: boolean, change?: SwitchChange): Promise<boolean> {
  let ok = true;
  for (const one of requestIdentities(page)) {
    const id = one.identity.deviceId;
    const state = stateOf(one, change);
    const last = sentStates()[id] ?? EMPTY_STATE;
    if (state.text === last && !(force && id === page.deviceId)) continue;
    if (!await postState(state, one.identity)) { ok = false; continue; }
    writeLocal(STATE_SENT_KEY, JSON.stringify({ ...sentStates(), [id]: state.text }));
  }
  return ok;
}

/**
 * Den Stand dieses Geräts an SEINE Server-Zeile schieben — nach einer
 * Fern-Änderung und beim Start, falls ein früherer Versuch hängen blieb. Geht
 * es nicht durch, bleibt der Merker stehen und der nächste Anlass versucht es
 * wieder (**P16**: was nicht angekommen ist, gilt nicht als geschehen).
 */
export async function pushContactRequestPolicyToServer(identity?: UserIdentity | null): Promise<boolean> {
  const id = identity ?? loadIdentity();
  if (!id) return false;
  const ok = await sendStates(id, true);
  peopleAct("policy", { op: "pushed", ok, mark: true });
  return ok;
}

/** A choice of this device that has not reached its server row yet. */
export function isContactRequestPolicyPending(): boolean {
  return peopleAsk<boolean>("policy", { q: "pending" });
}

/** Only what differs from the server's rows, or what still hangs. */
async function sendDifferences(): Promise<void> {
  const id = loadIdentity();
  if (!id) return;
  if (isContactRequestPolicyPending()) { await pushContactRequestPolicyToServer(id); return; }
  if (!await sendStates(id, false)) peopleAct("policy", { op: "pushed", ok: false, mark: true });
}

let watching = false;
let differenceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * At the start: the old one switch's choice, carried over at the server, comes
 * into the second switch here; then what differs is sent. From then on a house
 * joined or left does the same (its choice counts once I am in it, and goes
 * from the server when I left).
 */
export async function startContactRequestPolicy(): Promise<void> {
  if (!watching) {
    watching = true;
    window.addEventListener(SPACES_CHANGED_EVENT, () => {
      if (differenceTimer) clearTimeout(differenceTimer);
      differenceTimer = setTimeout(() => { differenceTimer = null; void sendDifferences(); }, 3_000);
    });
  }
  if (readContactRequestPolicySetting("link") === null) await fetchContactRequestPolicy();
  await sendDifferences();
}

/**
 * Sets one switch: the signed state goes to the server first, and only what it
 * took is stored here and travels to the own devices (4477ajq). `false` = not
 * taken: the switch stands as before, the caller says so. Before, the choice
 * stayed on this device although the line under the switch said „not saved".
 */
export async function setContactRequestPolicy(
  p: ContactRequestPolicy,
  identity?: UserIdentity | null,
  which: ContactRequestSwitch = "house",
): Promise<boolean> {
  const id = identity ?? loadIdentity();
  if (!id) return false;
  if (!await sendStates(id, true, { which, p })) {
    // A profile's row may have taken it before another failed: back to what is stored.
    void sendDifferences();
    return false;
  }
  peopleAct("policy", { op: "set", which, p });
  peopleAct("policy", { op: "pushed", ok: true, mark: false });
  notifyChanged(which);
  return true;
}

/**
 * The reset to the safest settings (`child-safe-defaults.ts`): the value holds
 * on this device at once, whatever the server says. `false` = the server has
 * not confirmed it yet; a stored „block" is sent again with the next fetch.
 */
export async function holdContactRequestPolicy(
  p: ContactRequestPolicy,
  identity?: UserIdentity | null,
  which: ContactRequestSwitch = "house",
): Promise<boolean> {
  peopleAct("policy", { op: "set", which, p });
  notifyChanged(which);
  const id = identity ?? loadIdentity();
  if (!id) return false;
  const ok = await sendStates(id, true);
  peopleAct("policy", { op: "pushed", ok, mark: false });
  return ok;
}

/** Stores the own choice for one house and hands it to the other own devices; `false` = nothing changed. */
function storeHouseChoice(spaceId: string, p: ContactRequestPolicy): boolean {
  const entry = peopleAct<HouseRequestChoice | null>("policy", {
    op: "setHouse", space: spaceId, p, self: isChildSelfDetermined(), at: new Date().toISOString(),
  });
  if (!entry) return false;
  syncUpsert(POT_REQUEST_HOUSES, entry);
  fire(CONTACT_REQUEST_HOUSES_CHANGED_EVENT);
  return true;
}

/**
 * The own choice for one house. Equal to the switch for all houses = no own
 * choice: the house follows that switch, later too. `false` = the server did
 * not take it; then the house stands as before.
 */
export async function setHouseRequestPolicy(spaceId: string, p: ContactRequestPolicy): Promise<boolean> {
  const before = loadHouseRequestPolicy(spaceId).value;
  if (!storeHouseChoice(spaceId, p)) return true;
  const id = loadIdentity();
  const ok = !!id && await sendStates(id, false);
  if (!ok) storeHouseChoice(spaceId, before);
  return ok;
}

/**
 * The choice made while joining. It lies ready on the own devices; the server
 * gets it once the house is in my list (`startContactRequestPolicy`).
 */
export function noteHouseRequestChoice(spaceId: string, p: ContactRequestPolicy): void {
  storeHouseChoice(spaceId, p);
}

/** Holt das server-seitige Setting (Quelle der Wahrheit) und spiegelt es lokal.
 *  Null bei Fehler — die UI behält dann den lokalen Wert. */
export async function fetchContactRequestPolicy(
  identity?: UserIdentity | null,
): Promise<Record<ContactRequestSwitch, ContactRequestPolicy> | null> {
  const id = identity ?? loadIdentity();
  if (!id) return null;
  try {
    const timestamp = Date.now();
    const { canonical } = peopleAsk<{ canonical: string }>("small", { q: "policyWire", kind: "fetch", id: id.deviceId, ts: timestamp });
    const signature = await signData(getSigningKey(id), canonical);
    // 2955cq: the proof in headers, not in the address.
    const res = await fetch(`/contact-request-policy/${encodeURIComponent(id.deviceId)}`, {
      headers: proofHeaders({ signature, timestamp, publicKeyJwk: id.publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    // Seit der Schalter reist (1685), ist der Server-Stand dieses Geräts nicht
    // mehr automatisch der neueste. Zwei Fälle, in denen der LOKALE Stand gilt und
    // an den Server geht, statt vom Server überschrieben zu werden: ein Versuch,
    // ihn zu schicken, hängt noch; lokal steht die Sperre, am Server nicht —
    // im Zweifel bleibt der sichere Zustand stehen (**P16**). The rule is the core's.
    const d = peopleAct<{ value: ContactRequestPolicy; link: ContactRequestPolicy; push: boolean; changed: boolean }>("policy", { op: "fetched", data: JSON.stringify(data) });
    if (d.push) await pushContactRequestPolicyToServer(id);
    if (d.changed) { notifyChanged("house"); notifyChanged("link"); }
    return { house: d.value, link: d.link };
  } catch {
    return null;
  }
}
