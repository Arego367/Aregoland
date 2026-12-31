/**
 * Eigene Geräte-Liste in die eigenen Häuser stellen (Aufgabe 1221).
 *
 * Der aktive Teil zu {@link space-member-devices}: dort steht, wie ein
 * Geräte-Beweis gebaut und geprüft wird — hier, WANN er entsteht und wie er
 * hinausgeht.
 *
 * Läuft für jedes Haus, in dem GENAU DIESES Gerät das Mitglied ist. Ändert sich
 * meine Geräte-Menge (neues Gerät verknüpft, eines abgehängt), schreibt der
 * Abgleich einen frischen Beweis in den eigenen Roster-Eintrag und schiebt den
 * Haus-Stand einmal an alle Mitglieder — samt der eigenen Geschwister, die ihn
 * jetzt zum ersten Mal erreichen. Genau das ist der Weg, auf dem ein frisch
 * verknüpftes Gerät den Bestand nachholt: nicht durch Ziehen (es kennt keine
 * Haus-IDs), sondern weil das Gerät, das die Häuser hat, sie ihm schickt.
 *
 * Ein Haus, in dem ich als GESCHWISTER hänge (Mitglied ist ein anderes meiner
 * Geräte), wird hier bewusst NICHT angefasst — den Beweis dafür kann nur jenes
 * Gerät ausstellen (die Beglaubigung hängt an dessen Geräte-Schlüssel). Es tut
 * es beim nächsten eigenen Abgleich.
 *
 * Verkehr: Der Abgleich schickt nur, wenn sich die Geräte-MENGE geändert hat —
 * nicht bei jedem Aufruf. Ohne diese Bedingung funkte sich jedes Haus bei jedem
 * App-Start selbst zu (Fan-Out-Grenzen, Card 6.23).
 */

import { IDENTITY_ACCOUNT_CHANGED_EVENT, IDENTITY_SIBLING_BUNDLE_EVENT } from "@/app/lib/identities/identity-account-key";
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { loadIdentity } from "@/app/auth/identity";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { ACCOUNT_DEVICES_UPDATED_EVENT, OWN_DEVICE_BUNDLE_LEARNED_EVENT } from "@/app/lib/account-devices";
import { getAccountKeyLineage } from "@/app/lib/account-key";
import { ACCOUNT_KEY_LINEAGE_CHANGED_EVENT } from "@/app/lib/account-key-lineage";
import { isSpaceDead } from "@/app/lib/space-death";
import { buildOwnMemberDevices, memberDevicesRules } from "@/app/lib/space-member-devices";
import { onHouseLineOpen, sendOnHouseLine } from "@/app/lib/house-line";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import { SPACES_KEY, type Space } from "@/app/lib/spaces-domain";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { readLocal } from "@/app/lib/local-store";
import { houseRoles, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4010s: the decisions run on the core (`core/src/cards/house/member_devices.rs`,
// card 6 6.141 part 3g) — whether this device is the member of a house, whether
// the old proof still holds or the device set changed, storing the fresh proof
// or the lineage on the old one, the retired-key drop, which houses go to a
// newly learned own device. What stays here: the one-at-a-time queue, building
// the proof, the pushes and the change event.

const RULES: HouseSyncRules = {
  ...memberDevicesRules,
  // This device's id in the house (3301 H1: a profile's own there).
  signer: (spaceId: string) => {
    const id = hausIdentity(spaceId)?.deviceId;
    return id ? JSON.stringify({ deviceId: id }) : null;
  },
  dead: (spaceId: string) => isSpaceDead(spaceId),
};

function readRawSpaces(): Space[] {
  try {
    // Read through the same door the core writes through (`writeLocal`).
    const parsed = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Den Haus-Stand einmal an alle Mitglieder schieben — die eigene Mitglieds-ID
 * ausdrücklich EINGESCHLOSSEN. Genau darüber laufen die eigenen Geschwister:
 * `sendSpaceSync` fächert auf die weiteren Geräte des angesprochenen Mitglieds
 * auf und lässt dabei das eigene Gerät weg.
 */
function pushSpaceToAllMemberDevices(space: Space): void {
  for (const m of space.members ?? []) {
    if (!m?.deviceId) continue;
    void sendSpaceSyncTo(m.deviceId, space);
  }
}

/**
 * 5530jo: the house's own server gets this member's signed device list straight
 * from the member. It let a new device in only once the founder's device had
 * passed the list on, and never while that one was off. The server keeps the
 * newest valid list, so it is sent again at every opening of the line.
 */
function tellNodeOwnDevices(spaceId: string): void {
  const myId = hausIdentity(spaceId)?.deviceId;
  if (!myId || isSpaceDead(spaceId)) return;
  const proof = readRawSpaces().find((s) => s?.id === spaceId)?.members?.find((m) => m?.deviceId === myId)?.memberDevices;
  if (proof) sendOnHouseLine(spaceId, { type: "member_devices", proof });
}

/**
 * Der Abgleich. Idempotent und still, wenn sich nichts geändert hat.
 *
 * `allowTouch` nur aus einer Nutzer-Geste heraus (Fingerabdruck-Konten müssen
 * ihren Konto-Schlüssel einmal beglaubigen); der Hintergrund-Lauf lässt es weg
 * und tut dann eben nichts, bis der Touch anderswo passiert ist.
 */
export function reconcileOwnMemberDevicesForSpace(
  spaceId: string,
  opts?: { allowTouch?: boolean },
): Promise<boolean> {
  return enqueueReconcile(() => reconcileForSpaceNow(spaceId, opts));
}

/**
 * One reconcile at a time. The device-list event, the house screen and the
 * cert banner can all start one; two runs in parallel built, stored and pushed
 * the same proof twice, and the later push could carry an older state. Runs
 * queue up behind each other instead.
 */
let reconcileChain: Promise<unknown> = Promise.resolve();
function enqueueReconcile<T>(job: () => Promise<T>): Promise<T> {
  const run = reconcileChain.then(job, job);
  reconcileChain = run.catch(() => {});
  return run;
}

async function reconcileForSpaceNow(
  spaceId: string,
  opts?: { allowTouch?: boolean },
): Promise<boolean> {
  const myId = hausIdentity(spaceId)?.deviceId;
  // Only a house in which THIS device is the member, and one that is alive
  // (a closed house sends nothing, 1097). As a sibling it is not mine to sign.
  if (!houseRoles<boolean>("reconcileStart", { spaceId: T(spaceId), me: T(myId), dead: T(!!spaceId && isSpaceDead(spaceId)) })) return false;
  const result = await buildOwnMemberDevices(spaceId, { allowTouch: opts?.allowTouch });
  // No reliable answer → nothing is touched (S10), except that a changed
  // account key's lineage rides on the old proof (1843). „Alone" is a proof of
  // the empty list (1253). A stored proof that no longer holds is replaced even
  // with the same device set (1221k); a fresh one that would not hold is noise.
  // 3301 (H2b): the lineage of the account the Haus knows me as.
  const out = await houseRolesAsync<{ ret: boolean; push: boolean }>("reconcileFinish",
    { spaceId: T(spaceId), me: T(myId), result: T(result), lineage: T(myId ? getAccountKeyLineage(myId) : []) }, RULES, true);
  if (!out.push) return out.ret;
  // Push what is stored NOW, not a snapshot from before the awaits above.
  pushFreshSpace(spaceId);
  notifySpacesChanged();
  return out.ret;
}

/** Push the freshly stored state of one house (see callers). */
function pushFreshSpace(spaceId: string): void {
  tellNodeOwnDevices(spaceId); // before the new device gets the house and knocks
  const fresh = readRawSpaces().find(s => s?.id === spaceId);
  if (fresh) pushSpaceToAllMemberDevices(fresh);
}

/**
 * 1843: Wird eine Ablösung bekannt, fallen gespeicherte Geräte-Beweise ANDERER
 * Mitglieder, die auf den abgelösten Schlüssel lauten, sofort heraus — nicht
 * erst beim nächsten eingehenden Haus-Abgleich. Fail-closed: das Mitglied ist
 * danach ein Ein-Geräte-Mitglied, bis ein gültiger Beweis ankommt. Der eigene
 * Beweis bleibt (das eigene Gerät stellt ihn neu aus).
 */
export async function dropRetiredMemberDevices(): Promise<number> {
  const out = await houseRolesAsync<{ ret: number; changed: boolean }>("dropRetiredMemberDevices", {}, RULES, true);
  if (out.changed) notifySpacesChanged();
  return out.ret;
}

/** Alle Häuser, in denen dieses Gerät das Mitglied ist. Siehe Modul-Kopf. */
export function reconcileOwnMemberDevices(opts?: { allowTouch?: boolean }): Promise<void> {
  return enqueueReconcile(async () => {
    if (!loadIdentity()?.deviceId) return;
    for (const id of houseRoles<string[]>("proofSpaceIds", {})) {
      await reconcileForSpaceNow(id, opts);
    }
  });
}

/**
 * 3305: an own device's Signal bundle has just been learned. Every push to it
 * before could not be sealed (`encryptSpaceSync` → no session) and was dropped
 * without a trace — the reconcile above pushes only when the device SET
 * changes, so nothing tried again and a device linked after the house never
 * got it. Push every house in which this device is the member and lists that
 * device to it now. Queued behind a running reconcile, so a proof that is
 * being built is stored before this reads it.
 */
export function pushOwnSpacesToDevice(deviceId: string): Promise<void> {
  return enqueueReconcile(async () => {
    // Addressed to the own member id: `sendSpaceSync` fans out to exactly
    // the siblings the proof lists (this device left out).
    for (const [myId, space] of houseRoles<Array<[string, Space]>>("pushTargets", { deviceId: T(deviceId) }, RULES)) {
      void sendSpaceSyncTo(myId, space);
    }
  });
}

/**
 * 7107: a profile's other device sent Signal keys the members of its Häuser do
 * not know yet. The reconcile pushes only when the device SET changes, and the
 * set is usually known before the keys are — so everything the members sealed
 * for that device failed until both had the Haus open. Every Haus that lists the
 * device goes once to all members now, with its keys in the roster.
 */
export function pushSiblingBundleToMembers(deviceId: string): Promise<void> {
  return enqueueReconcile(async () => {
    for (const [, space] of houseRoles<Array<[string, Space]>>("pushTargets", { deviceId: T(deviceId) }, RULES)) {
      pushSpaceToAllMemberDevices(space);
    }
  });
}

let wired = false;

/**
 * Einhängen beim App-Start: einmal abgleichen und danach immer, wenn sich die
 * Konto-Geräte-Liste ändert (`aregoland-account-devices-updated` — dasselbe
 * Signal, an dem die Kontakte ihre Geräte-Liste neu teilen, 506).
 */
export function initSpaceMemberDevices(): void {
  if (wired) return;
  wired = true;
  const run = (): void => {
    // 1221o: Ohne Konto-Schlüssel-Beglaubigung entsteht KEIN Geräte-Beweis, und
    // ein Haus erreicht die eigenen Geräte nie — still. Für ein Software-Konto
    // ist sie hier in einem Zug geholt (touch-frei, unsichtbar). Wer sie nur mit
    // Fingerabdruck erzeugen kann, bekommt hier NICHTS zu sehen — der Grund
    // steht sichtbar in den Haus-Einstellungen (`SpaceDeviceCertBanner`, P14).
    void ensureAccountKeyCert({ allowTouch: false })
      .catch(() => null)
      .then(() => reconcileOwnMemberDevices())
      .catch(() => {});
  };
  onHouseLineOpen(tellNodeOwnDevices);
  try { window.addEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, run); } catch { /* SSR/Tests */ }
  try {
    window.addEventListener(OWN_DEVICE_BUNDLE_LEARNED_EVENT, (e: Event) => {
      const deviceId = (e as CustomEvent<{ deviceId?: string }>).detail?.deviceId;
      if (deviceId) void pushOwnSpacesToDevice(deviceId).catch(() => {});
    });
  } catch { /* SSR/Tests */ }
  try {
    window.addEventListener(IDENTITY_SIBLING_BUNDLE_EVENT, (e: Event) => {
      const deviceId = (e as CustomEvent<{ deviceId?: string }>).detail?.deviceId;
      if (deviceId) void pushSiblingBundleToMembers(deviceId).catch(() => {});
    });
  } catch { /* SSR/Tests */ }
  // 3301 (H2b): a profile's account key or its siblings' certs changed — its
  // Häuser get a fresh proof.
  try { window.addEventListener(IDENTITY_ACCOUNT_CHANGED_EVENT, () => { void reconcileOwnMemberDevices().catch(() => {}); }); } catch { /* SSR/Tests */ }
  try { window.addEventListener(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, () => { void dropRetiredMemberDevices().catch(() => {}); }); } catch { /* SSR/Tests */ }
  run();
}
