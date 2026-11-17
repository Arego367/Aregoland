/**
 * Nachliefern nach einem Kind-Geräte-Ersatz (876p, Card 2.5.20).
 *
 * Hat der Verwalter das verlorene Handy seines Kindes durch ein neues ersetzt,
 * steht dort die Identität wieder — aber die von IHM gesetzten Einstellungen
 * (Sprache, Startseite, Benachrichtigungen, Ruhezeiten, sichtbare Kalender-Layer,
 * „Gefällt mir", Welt, Links) und das Kind-Profil fehlen. Ein bloßes erneutes
 * Flushen der Outbox hilft nicht: `guardian-delivery-outbox` hält nur NICHT
 * quittierte Pakete, und das alte (jetzt tote) Gerät hatte alles quittiert — die
 * Outbox ist leer, und der Kind-Pull beim Verbinden findet nichts.
 *
 * Darum wird der gehaltene Zustand NEU eingereiht. Der Haken dabei: Verschlüsseln
 * geht erst, wenn der Verwalter den Identitäts-Schlüssel des NEUEN Geräts kennt
 * (`getChildPublicKey`) — den lernt er erst, wenn beide gleichzeitig online waren
 * (Anwesenheits-Signal / `contact_reverse` nach `child_linked`). Ein einmaliger
 * Versuch direkt nach dem Koppeln ginge also ins Leere. Deshalb hier ein
 * dauerhafter Merker (überlebt Neustart) + Wiederholung im bestehenden
 * Backoff-Treiber (`App.tsx`), bis es geklappt hat.
 *
 * EISERNE REGEL: nichts davon berührt den Server als Speicher — der Merker liegt
 * lokal beim Verwalter, die Zustellung läuft E2E-verschlüsselt über denselben
 * Relay-/Hold-und-Pull-Weg wie jede andere Verwalter-Einstellung.
 *
 * ── Zweiter Anlass: der Verwalter ändert etwas, BEVOR er den Schlüssel hat ──
 *
 * Support #126 (Aras): frisch verknüpfte Kinder, danach Name und Altersfreigabe
 * gesetzt — beim Kind kam nichts an. Derselbe Haken wie oben, nur früher: direkt
 * nach dem Verknüpfen kennt der Verwalter den Identitäts-Schlüssel des Kind-Geräts
 * oft noch nicht. Bis dahin fiel dieses Gerät im Sende-Weg still heraus (kein
 * Klartext-Rückfall — richtig) und wurde NIRGENDS vorgemerkt (falsch): die
 * Änderung war damit für immer weg, und der Verwalter erfuhr es nicht. Jetzt
 * merkt der Sende-Weg genau diese Geräte hier vor.
 *
 * Darum kennt der Merker zwei Formen — und das ist kein Schnörkel, sondern der
 * Unterschied zwischen den beiden Anlässen:
 *   • `<gruppen-id>`      → das GANZE Kind neu beliefern (Geräte-Ersatz, 876p).
 *   • `dev:<geräte-id>`   → nur DIESES eine Gerät nachliefern (Support #126).
 * Ohne die Trennung träfe man beim Nachliefern entweder zu viel (jeder Takt weckt
 * alle Geräte erneut) oder zu wenig (ein Gerät, das nicht der Gruppen-Vertreter
 * ist, fiele ganz heraus).
 */

import { loadIdentity } from "@/app/auth/identity";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { loadChildProfiles, getChildPublicKey } from "@/app/lib/guardian-children";
import { sendGuardianSettingToChildDevices } from "@/app/lib/guardian-settings-send";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { sendChildProfileDelivery, GUARDIAN_DELIVERIES_CHANGED_EVENT } from "@/app/lib/guardian-delivery-outbox";
import { CHILD_GUARDIAN_SETTINGS_KEY, CHILD_VISIBLE_SPACES_KEY, MIRROR_SETTING_KEYS } from "@/app/lib/guardian-mirror";
import { childDeviceAliases } from "@/app/lib/child-device-aliases";
import { parseGuardianRewardSetting, guardianRewardPayload } from "@/app/lib/task-rewards";

/** Vorgemerkte Kind-Gruppen (Geräte-ID des ältesten Kind-Geräts). */
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
// 4351c: the marks travel to the guardian's own devices (pot
// `child_resend_pending`, {@link initChildResendSync}) — any of his devices
// that knows the child device's key re-delivers, not only the one that set it.
export const CHILD_RESEND_PENDING_KEY = localKey("aregoland_child_resend_pending", { travels: "pot", pot: "child_resend_pending" });
// Die zwei Spiegel-Ablagen sind seit 1707 in `guardian-mirror.ts` deklariert —
// dort, wo sie reisen. Hier nur weitergereicht, damit die Leser nicht wandern.
export { CHILD_GUARDIAN_SETTINGS_KEY, CHILD_VISIBLE_SPACES_KEY };
// (4456aq: the form of a mark that means ONE device, `dev:<device>`, is the core's — {@link deviceMarkEntry}.)

// 3900l: the marks, which devices wait, the payloads built from the mirror
// and the marks a run keeps are the core's (card 2, part `guardianDelivery`,
// start module; the linked children are card 4's, read there). The run's
// order, its latch, sealing and sending stay here.
function deliveryAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianDelivery: question });
}
function deliveryAct(action: Record<string, unknown>): boolean {
  const done = actCard<{ answer: boolean; notices: number }>(CoreCard.Account, { guardianDelivery: action });
  // 1979c: the family tab re-reads when a mark comes or goes.
  if (done.notices && typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(GUARDIAN_DELIVERIES_CHANGED_EVENT)); } catch { /* noop */ }
  }
  if (done.notices) mirrorMarks();
  return done.answer;
}

// ── 4351c: the marks on the guardian's own devices ─────────────────────────
//
// A mark says „this child (or this one device of it) still has to get what I
// hold". Until 4351c it lay on the device that set it — mostly one that did
// not know the child device's key yet (Support #126); a sister device that
// did know it could not help. Now each mark is one pot entry (its id the mark
// itself) and every device of the guardian runs the re-delivery: it builds the
// payloads from its own mirror (`guardian-mirror.ts`, which travels too),
// seals them for the child device and signs them with its OWN key — the child
// takes a setting from any proven device of its guardian (`isMyGuardianDevice`,
// 3329h). The first device that delivered removes the mark, and the removal
// travels.

/** One mark as it travels; `at` = when this device first saw it, so a mark set again after a removal passes the removal note. */
export interface ResendMarkItem { entry: string; at: string }
const POT_RESEND = definePot<ResendMarkItem>("child_resend_pending");
const mirroredMarks = new Map<string, string>();
let resendPotWired = false;
let adoptingMark = false;

function mirrorMarks(): void {
  if (!resendPotWired) return;
  const now = new Set(readList());
  for (const entry of now) {
    if (mirroredMarks.has(entry)) continue;
    const at = new Date().toISOString();
    mirroredMarks.set(entry, at);
    if (!adoptingMark) syncUpsert(POT_RESEND, { entry, at });
  }
  for (const entry of [...mirroredMarks.keys()]) {
    if (now.has(entry)) continue;
    mirroredMarks.delete(entry);
    if (!adoptingMark) syncRemove(POT_RESEND, entry);
  }
}

/** 4351c: what of a sister's mark is taken — its entry when it is new here, and its stamp (`null` = none, this device stamps it now). */
export function adoptableMark(item: ResendMarkItem): { entry: string; at: string | null } | null {
  // 4456aq: the core's (`guardianDelivery`, q `adoptable`).
  const out = deliveryAsk<{ entry: string; at: string | null } | null>({ q: "adoptable", item: item ?? null });
  return out === null ? null : { entry: out.entry, at: out.at };
}

/** 4351c: a mark a sister device holds. `true` = it is new here. */
export function adoptSiblingResendMark(item: ResendMarkItem): boolean {
  const take = adoptableMark(item);
  if (!take) return false;
  const { entry } = take;
  adoptingMark = true;
  try {
    const ok = markEntry(entry);
    if (ok) mirroredMarks.set(entry, take.at ?? new Date().toISOString());
    return ok;
  } finally {
    adoptingMark = false;
  }
}

/** 4351c: a sister device delivered what this mark stood for. */
export function forgetSiblingResendMark(entry: string): boolean {
  if (!entry || !readList().includes(entry)) return false;
  adoptingMark = true;
  try {
    deliveryAct({ op: "settle", pending: [String(entry)], remaining: [] });
    return !readList().includes(entry);
  } finally {
    adoptingMark = false;
  }
}

/** 4351c: the marks' pot at the device sync. Idempotent; called once at app start. */
export function initChildResendSync(): void {
  if (resendPotWired) return;
  resendPotWired = true;
  const at = new Date().toISOString();
  for (const entry of readList()) mirroredMarks.set(entry, at);
  registerSyncPot<ResendMarkItem>({
    pot: POT_RESEND,
    idOf: (i) => (typeof i?.entry === "string" ? i.entry : ""),
    updatedAtOf: (i) => (typeof i?.at === "string" ? i.at : ""),
    readState: () => readList().map((entry) => ({ entry, at: mirroredMarks.get(entry) ?? at })),
    applyUpsert: (i) => adoptSiblingResendMark(i),
    applyRemove: (id) => forgetSiblingResendMark(id),
  });
}

function readList(): string[] {
  return deliveryAsk<string[]>({ q: "marks" });
}

function markEntry(entry: string): boolean {
  return deliveryAct({ op: "mark", entry });
}

/** Merkt vor: für dieses Kind muss der gehaltene Zustand neu zugestellt werden. */
export function markChildForSettingsResend(childGroupId: string): boolean {
  if (!childGroupId) return false;
  return markEntry(childGroupId);
}

/**
 * 1601: Merkt EIN Gerät des Kindes vor — für den Fall, dass der Verwalter etwas
 * gesetzt hat, bevor er dessen Identitäts-Schlüssel kannte (frisch verknüpft,
 * Support #126). Getrennt vom Gruppen-Merker, damit der Nachliefer-Takt nicht
 * jedes Mal alle Geräte des Kindes weckt: erreichte Geräte sind fertig, nur das
 * eine wartet weiter. Der Merker fällt, sobald das Gerät beliefert wurde oder
 * nicht mehr verknüpft ist.
 */
export function markChildDeviceForResend(childDeviceId: string): boolean {
  if (!childDeviceId) return false;
  return markEntry(deviceMarkEntry(childDeviceId));
}

/** 1601: the mark that means exactly ONE device of the child. */
export function deviceMarkEntry(childDeviceId: string): string {
  return deliveryAsk<string>({ q: "deviceMark", id: String(childDeviceId) });
}

/**
 * 1601: what one mark stands for — the child PERSON (`group`, under whose id
 * the mirror lies) and its devices to serve: all its linked devices for a
 * child mark, the one device for a `dev:` mark while it is linked.
 */
export function resendEntryPlan(entry: string): { group: string; devices: string[] } {
  const out = deliveryAsk<{ group: string; devices: string[] }>({ q: "plan", entry: String(entry) });
  return { group: out.group, devices: out.devices };
}

/** 1601/1979d: `drop` = no linked device any more, `keep` = no key known yet, `go`; `missed` = the devices without a key. */
export function resendEntryVerdict(devices: readonly string[], keyed: readonly string[]): { verdict: "drop" | "keep" | "go"; missed: string[] } {
  const out = deliveryAsk<{ verdict: "drop" | "keep" | "go"; missed: string[] }>({ q: "verdict", devices: [...devices].map(String), keyed: [...keyed].map(String) });
  return { verdict: out.verdict, missed: out.missed };
}

/** 1979d: the marks a served entry leaves — itself while its build is incomplete, else one `dev:` mark per device that did not get everything. */
export function resendKeep(entry: string, missed: readonly string[], incomplete: boolean): string[] {
  return deliveryAsk<string[]>({ q: "keep", entry: String(entry), missed: [...missed].map(String), incomplete });
}

/**
 * 1601: under which id the held profile lies — the child person's when one
 * stands there (even an empty one), else the first device that holds one;
 * `null` = none.
 */
export function profileSource(group: string, devices: readonly string[]): string | null {
  return deliveryAsk<string | null>({ q: "profileSource", group: String(group), devices: [...devices].map(String) });
}

/** Liegt Nachliefer-Arbeit an? Treiber-Vorabprüfung (kein Aufwand ohne Arbeit). */
export function hasChildSettingsResend(): boolean {
  return readList().length > 0;
}

/**
 * 1979c: Which of these child devices still wait for a re-delivery — their own
 * `dev:` marker, or the group marker of their child. The waiting notice in the
 * family tab adds these to the devices with a held package; before, a device
 * without a key was counted nowhere, and the notice disappeared while it still
 * had nothing (1979b section 3).
 */
export function devicesAwaitingResend(childDeviceIds: readonly string[]): Set<string> {
  return new Set(deliveryAsk<string[]>({ q: "awaiting", devices: [...childDeviceIds].map(String) }));
}

/**
 * 1979c: The devices the guardian's „not arrived yet" counts for settings —
 * a held `setting:` package past its grace, or a re-delivery marker. The one
 * place that number is made; the family tab only renders it.
 */
export function settingDevicesWaiting(childDeviceIds: readonly string[], now: number = Date.now()): Set<string> {
  // 4456aq: the union is the core's.
  return new Set(deliveryAsk<string[]>({ q: "devicesWaiting", devices: [...childDeviceIds].map(String), now }));
}

/**
 * 1979e: WHICH settings are on their way — the categories, not a device count
 * (0.1.88). The one place the guardian's row mark is decided; the family tab
 * only renders it.
 *
 * Two sources, and they are one state from the guardian's side (0.1.88 §4):
 * a held `setting:<kategorie>` package past its grace („sent, not acknowledged
 * yet"), and every category the mirror holds for a device that is marked for
 * re-delivery („no key yet, nothing sent at all"). He cannot tell the two
 * apart, he does not need to, and the difference is a fact about his child's
 * device (**P18**) — so both carry the same mark and neither carries a reason.
 *
 * `childGroupId` is the child PERSON, under whose identifier the mirror lies;
 * `childDeviceIds` are its devices, which is where a held package hangs.
 */
export function settingCategoriesWaiting(
  childGroupId: string,
  childDeviceIds: readonly string[],
  now: number = Date.now(),
): Set<string> {
  // 4456aq: the union is the core's; it asks for the held categories only when a device is marked.
  const ask = (held?: string[]) => deliveryAsk<{ categories?: string[]; ask?: string }>({ q: "categoriesWaiting", devices: [...childDeviceIds].map(String), now, ...(held ? { held } : {}) });
  let out = ask();
  if (out.ask) out = ask(heldSettingCategories(childGroupId));
  return new Set(out.categories ?? []);
}

/**
 * 1979e: Ist das Kind-Profil (Name, Bild, Adressen) noch unterwegs? Dieselben
 * zwei Quellen wie {@link settingCategoriesWaiting}, und aus derselben Sicht
 * EIN Zustand: eine gehaltene `childprofile:`-Zustellung, oder ein Gerät, das
 * vorgemerkt ist, während hier ein Profil liegt — ohne Schlüssel wurde für es
 * nie eines eingereiht.
 */
export function profileWaiting(
  childGroupId: string,
  childDeviceIds: readonly string[],
  now: number = Date.now(),
): boolean {
  return deliveryAsk<boolean>({ q: "profileWaiting", group: String(childGroupId), devices: [...childDeviceIds].map(String), now });
}

/**
 * Baut aus dem verwalter-seitig gehaltenen Zustand die Liste der zuzustellenden
 * Einstellungen. Die Payload-Form muss zu `applyGuardianSetting` (Kind-Seite)
 * passen: Klartext-String bei Sprache/Startseite/Welt, `"true"`/`"false"` bei den
 * Schaltern, JSON bei Benachrichtigungen/Ruhezeiten/Kalender-Layern.
 *
 * 1979d: `incomplete` says that the held entry carries a value this builder
 * could not turn into a payload. A marker is only removed once everything it
 * stood for has gone out — so an incomplete build never clears one. Before,
 * such a value simply produced nothing, and „nothing built" read as „nothing
 * held": the „no list" of the calendar layers (`null`, 1774d) was lost that way.
 */
function buildSettingPayloads(
  childGroupId: string,
): {
  payloads: Array<{ kategorie: string; payload: string; extra?: Record<string, unknown>; at?: string }>;
  incomplete: boolean;
  /** 1979e: held categories that produced no payload — still on their way. */
  unbuilt: string[];
} {
  // 2944q: the weekly reward is read as strictly as the child reads it (card 5);
  // a held value it would refuse is not sent and stays `unbuilt` (1979d).
  const heldRewards = deliveryAsk<unknown>({ q: "heldRewards", group: childGroupId });
  const reward = heldRewards !== null && heldRewards !== undefined ? parseGuardianRewardSetting(heldRewards) : null;
  return deliveryAsk({
    q: "payloads", group: childGroupId, aliases: childDeviceAliases(childGroupId),
    mirrorKeys: [...MIRROR_SETTING_KEYS], ...(reward ? { rewards: guardianRewardPayload(reward) } : {}),
  });
}

/**
 * 1979e: The categories a marked device still has to receive — everything the
 * guardian holds for this child, built or not.
 *
 * A `dev:` marker means „this device got NOTHING yet", not „this one setting":
 * it is set where no key was known, so every held category is still on its way
 * to it. That is why the guardian's row mark is read off the held mirror and
 * not off the marker.
 */
function heldSettingCategories(childGroupId: string): string[] {
  // 4456aq: the union of built and unbuilt is the core's; the reward is read strictly here (card 5).
  const heldRewards = deliveryAsk<unknown>({ q: "heldRewards", group: childGroupId });
  const reward = heldRewards !== null && heldRewards !== undefined ? parseGuardianRewardSetting(heldRewards) : null;
  return deliveryAsk<string[]>({
    q: "heldCategories", group: childGroupId, aliases: childDeviceAliases(childGroupId),
    mirrorKeys: [...MIRROR_SETTING_KEYS], ...(reward ? { rewards: guardianRewardPayload(reward) } : {}),
  });
}

// (4456aq: a child's devices and a device's child person are read inside the core's `plan`.)

/**
 * Stellt das gehaltene Kind-Profil (Name/Bild, 368i) erneut zu — eigener Weg, weil
 * es nicht über `/child-settings/update` läuft, sondern als E2E-Paket in der
 * Hold-und-Pull-Outbox liegt. Anders als der Speichern-Knopf auf der Kind-Seite
 * geht es hier an ALLE Geräte des Kindes, nicht nur an das Repräsentanten-Gerät.
 */
/** 2943 D14: returns the devices the profile did NOT go to, so they stay marked. */
async function resendChildProfile(guardianId: string, childGroupId: string, deviceIds: string[]): Promise<string[]> {
  // 1601: Wie bei den Einstellungen liegt das Profil unter der Kennung, die auf
  // der Kind-Seite offen war — bei mehreren Geräten nicht zwingend die der Gruppe.
  const source = profileSource(childGroupId, deviceIds);
  const profile = source === null ? undefined : loadChildProfiles()[source];
  if (!profile) return [];
  const profileJson = JSON.stringify(profile);
  const missed: string[] = [];
  for (const deviceId of deviceIds) {
    const key = getChildPublicKey(deviceId);
    if (!key) { missed.push(deviceId); continue; }
    try {
      const cipher = await encryptGuardianSettingPayload(deviceId, key, profileJson);
      sendChildProfileDelivery({
        childId: deviceId,
        from: guardianId,
        encryptedProfile: cipher,
        updatedAt: typeof profile.updatedAt === "string" ? profile.updatedAt : "",
      });
    } catch { missed.push(deviceId); /* Schlüssel unbrauchbar → Merker bleibt, nächster Versuch später */ }
  }
  return missed;
}

/**
 * Arbeitet die Vormerkungen ab. Solange kein Schlüssel vorliegt, bleibt ein
 * Merker stehen und der Backoff-Treiber versucht es erneut. Ein Kind/Gerät, das
 * gar nicht mehr in der Verwalter-Liste steht (Verknüpfung gelöst), fällt heraus.
 *
 * 1601: Ein Merker mit `dev:`-Vorsatz meint genau EIN Gerät (siehe Kopf). Er
 * liefert denselben gehaltenen Zustand nach, nur eben nicht an die ganze Gruppe —
 * sonst weckte jeder Takt auch die Geräte, die längst alles haben.
 *
 * 1979d: A marker goes only once everything it stood for has gone out. Every
 * device that did not get EVERY payload (no key, a failed send) keeps its own
 * `dev:` marker; an incomplete build (a held value that cannot be represented)
 * keeps the marker as it is. Before, one delivered category was enough to clear
 * it, and an empty build — the „no list" — cleared it as „nothing held".
 */
// 2943 D12: one run at a time. Callers fire from several places (the child's
// pull, the backoff tick, presence); two runs in parallel sent everything twice
// and the later `writeList` overwrote what the other had kept. A call during a
// run asks for exactly one more run after it.
let resendRun: Promise<void> | null = null;
let resendAgain = false;

export function flushChildSettingsResend(): Promise<void> {
  if (resendRun) { resendAgain = true; return resendRun; }
  resendRun = (async () => {
    try {
      do { resendAgain = false; await runChildSettingsResend(); } while (resendAgain);
    } finally {
      resendRun = null;
    }
  })();
  return resendRun;
}

async function runChildSettingsResend(): Promise<void> {
  const pending = readList();
  if (!pending.length) return;
  const identity = loadIdentity();
  if (!identity) return;
  const remaining: string[] = [];
  const keep = (entry: string) => { if (!remaining.includes(entry)) remaining.push(entry); };
  for (const eintrag of pending) {
    const { group: childGroupId, devices: deviceIds } = resendEntryPlan(eintrag);
    const plan = resendEntryVerdict(deviceIds, deviceIds.filter((id) => !!getChildPublicKey(id)));
    if (plan.verdict === "drop") continue; // Kind/Gerät nicht mehr verknüpft → Merker fällt weg
    if (plan.verdict === "keep") {
      keep(eintrag); // Schlüssel noch nicht gelernt → später erneut
      continue;
    }
    const { payloads, incomplete } = buildSettingPayloads(childGroupId);
    // Geräte, die nicht ALLES bekommen haben. Ein Gerät ohne Schlüssel steht
    // hier über `undeliveredDevices` jeder Kategorie — und auch dann, wenn gar
    // nichts gehalten ist, damit das Profil unten es nicht still verliert.
    const missed = new Set<string>(plan.missed);
    for (const { kategorie, payload, extra, at } of payloads) {
      // `hold: false`: die Liste wird unten GESCHRIEBEN, ein Merker mittendrin
      // wäre gleich wieder überschrieben — die Buchführung steht hier.
      // `redelivery`: the old stamp would be refused by the server (4306c).
      const res = await sendGuardianSettingToChildDevices(identity, deviceIds, kategorie, "update", payload, extra, at, { hold: false, redelivery: true });
      for (const id of res.undeliveredDevices) missed.add(id);
    }
    for (const id of await resendChildProfile(identity.deviceId, childGroupId, deviceIds)) missed.add(id);
    // Nichts gehalten und kein Gerät ohne Schlüssel → erledigt. Sonst bekommt
    // jedes Gerät, das nicht alles hat, seinen eigenen Merker; ein `dev:`-Merker
    // ist damit genau dann erledigt, wenn sein Gerät alles bekommen hat.
    for (const e of resendKeep(eintrag, [...missed], incomplete)) keep(e);
  }
  // 2943 D12: markers written while this run awaited (a new setting without a
  // key, Support #126 class) are not ours to drop — keep them.
  deliveryAct({ op: "settle", pending, remaining });
}
