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

import { IDENTITY_ACCOUNT_CHANGED_EVENT } from "@/app/lib/identities/identity-account-key";
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { loadIdentity } from "@/app/auth/identity";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { ACCOUNT_DEVICES_UPDATED_EVENT, OWN_DEVICE_BUNDLE_LEARNED_EVENT } from "@/app/lib/account-devices";
import { getAccountKeyLineage } from "@/app/lib/account-key";
import { ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, isAccountKeyRetired } from "@/app/lib/account-key-lineage";
import { isSpaceDead } from "@/app/lib/space-death";
import { buildOwnMemberDevices, memberDevicesDiffer, verifyMemberDevices } from "@/app/lib/space-member-devices";
import { sendSpaceSyncTo } from "@/app/lib/space-sync-send";
import { SPACES_KEY, type Space, type SpaceMember } from "@/app/lib/spaces-domain";
import { notifySpacesChanged } from "@/app/lib/spaces-events";
import { readLocal, writeLocal } from "@/app/lib/local-store";

function readRawSpaces(): Space[] {
  try {
    // Read through the same door the module writes through (`writeLocal`).
    const parsed = JSON.parse(readLocal(SPACES_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRawSpaces(spaces: Space[]): boolean {
  return writeLocal(SPACES_KEY, JSON.stringify(spaces)); // false → nächster Abgleich erneut
}

/**
 * Schreibt den eigenen Geräte-Beweis in genau einen Roster-Eintrag. `undefined`
 * entfernt ihn.
 *
 * Rührt sonst NICHTS am Haus an — kein `versionMeta`-Inkrement und kein
 * `updatedAt`-Bump. Der Beweis hat seine eigene LWW-Bahn (`issuedAt`) und wird
 * beim Empfänger unabhängig vom Versions-Gate übernommen; ein Bump würde nur
 * Roster-Churn erzeugen (dieselbe Überlegung wie beim Lebenszeichen, 903).
 */
function storeOwnProof(spaceId: string, myId: string, proof: SpaceMember["memberDevices"]): boolean {
  const spaces = readRawSpaces();
  const idx = spaces.findIndex(s => s?.id === spaceId);
  if (idx < 0) return false;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex(m => m?.deviceId === myId);
  if (mIdx < 0) return false;
  const nextMembers = members.slice();
  nextMembers[mIdx] = { ...nextMembers[mIdx], memberDevices: proof };
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  return writeRawSpaces(next);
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
  if (!myId || !spaceId) return false;
  // Ein geschlossenes Haus sendet nichts mehr (1097) — und braucht auch keinen
  // frischen Beweis.
  if (isSpaceDead(spaceId)) return false;
  const space = readRawSpaces().find(s => s?.id === spaceId);
  if (!space) return false;
  const me = (space.members ?? []).find(m => m?.deviceId === myId);
  if (!me) return false; // hier bin ich Geschwister (oder gar nicht drin) — nicht meine Aufgabe

  const result = await buildOwnMemberDevices(spaceId, { allowTouch: opts?.allowTouch });
  // Keine verlässliche Auskunft → nichts anfassen. Ein Netz-Aussetzer darf die
  // eigenen Geräte nicht aus dem Haus werfen (S10).
  //
  // 1843 — mit EINER Ausnahme: der Konto-Schlüssel hat gewechselt, aber dieses
  // Gerät kann noch keinen neuen Beweis ausstellen (ein Fingerabdruck-Konto hat
  // den neuen Schlüssel noch nicht beglaubigt). Der alte Beweis bekommt dann
  // wenigstens die Kette angeheftet — außerhalb seiner Unterschrift, er bleibt
  // also, was er war. So erfährt jedes Mitglied, dass der alte Schlüssel
  // abgelöst ist, und nimmt auch keinen Beweis mehr an, den das entfernte Gerät
  // mit ihm für dieses Mitglied ausstellt. Bis zur Beglaubigung ist dieses
  // Mitglied dort ein Ein-Geräte-Mitglied — der sichere Zustand, und sein Grund
  // steht im Haus (`SpaceDeviceCertBanner`).
  if (result.status === "unknown") return attachOwnLineage(space, myId, me);
  // 1253: Es gibt nur noch DIESEN Zweig. „Ich bin allein" ist ein Beweis über die
  // leere Liste, kein fehlender Beweis — sonst sähe das Mitglied für den Gründer
  // aus wie eines, dessen Auskunft noch aussteht, und der MLS-Bootstrap müsste
  // ewig auf etwas warten, das längst da ist.
  const proof = result.proof;

  // Taugt der veröffentlichte Beweis überhaupt noch? Er kann aus einem älteren
  // Format stammen (1221k: die reine ID-Liste ohne Mit-Unterschrift geht nicht
  // mehr auf) oder ein Gerät führen, das seine Beglaubigung verloren hat. Dann
  // muss ein frischer raus, auch wenn die GERÄTE-MENGE gleich geblieben ist —
  // sonst bliebe ein Bestands-Mitglied für immer bei einem Beweis, den jeder
  // Empfänger verwirft, und seine Geräte kämen nie wieder ins Haus.
  const staleProof = !!me.memberDevices
    && !(await verifyMemberDevices(spaceId, myId, me.memberDevices));

  // Gleiche Geräte-Menge und der alte Beweis trägt noch → kein Verkehr.
  if (!memberDevicesDiffer(me.memberDevices, proof) && !staleProof) return false;
  // Ein frischer Beweis, der selbst nicht aufginge, wäre nur Lärm: er würde bei
  // jedem Aufruf neu geschrieben und verschickt. Lieber gar nichts.
  if (proof && !(await verifyMemberDevices(spaceId, myId, proof))) return false;
  if (!storeOwnProof(spaceId, myId, proof)) return false;
  // Push what is stored NOW, not the snapshot from before the awaits above:
  // a roster/room change written in between would otherwise go out stale.
  pushFreshSpace(spaceId);
  notifySpacesChanged();
  return true;
}

/** Push the freshly stored state of one house (see callers). */
function pushFreshSpace(spaceId: string): void {
  const fresh = readRawSpaces().find(s => s?.id === spaceId);
  if (fresh) pushSpaceToAllMemberDevices(fresh);
}

/** 1843: Die eigene Nachfolge-Kette an den eigenen (alten) Beweis heften — siehe Aufrufer. */
function attachOwnLineage(space: Space, myId: string, me: SpaceMember): boolean {
  // 3301 (H2b): the lineage of the account the Haus knows me as (none for a profile).
  const lineage = getAccountKeyLineage(myId);
  const proof = me.memberDevices;
  if (!proof || !lineage.length) return false;
  const have = new Set((proof.accountKeyLineage ?? []).map(r => `${r.prevSig}\u0000${r.nextSig}`));
  if (lineage.every(r => have.has(`${r.prevSig}\u0000${r.nextSig}`))) return false;
  const next = { ...proof, accountKeyLineage: lineage };
  if (!storeOwnProof(space.id, myId, next)) return false;
  pushFreshSpace(space.id);
  notifySpacesChanged();
  return true;
}

/**
 * 1843: Wird eine Ablösung bekannt, fallen gespeicherte Geräte-Beweise ANDERER
 * Mitglieder, die auf den abgelösten Schlüssel lauten, sofort heraus — nicht
 * erst beim nächsten eingehenden Haus-Abgleich. Sonst bekäme ein entferntes
 * Gerät, dessen Beweis vorher angenommen wurde, bis dahin weiter jeden Abgleich,
 * den dieses Gerät hinausschickt. Fail-closed: das Mitglied ist danach ein
 * Ein-Geräte-Mitglied, bis ein gültiger Beweis ankommt.
 */
export async function dropRetiredMemberDevices(): Promise<number> {
  // Phase 1 (async): decide which proofs fall, from a snapshot. Remembered by
  // house + member + the exact proof object's key, so phase 2 only touches a
  // proof that is still the one that was judged.
  const retiredKeys = new Set<string>();
  const keyOf = (jwk: JsonWebKey | undefined): string => (jwk ? JSON.stringify([jwk.kty, jwk.crv, jwk.x, jwk.y]) : "");
  for (const space of readRawSpaces()) {
    // 3301 (H1): „me" in THIS Haus — its own identity there.
    const myId = hausIdentity(space?.id)?.deviceId;
    for (const m of space?.members ?? []) {
      const key = m?.memberDevices?.accountKeyJwk;
      if (m?.deviceId !== myId && key && await isAccountKeyRetired(key)) {
        retiredKeys.add(`${space.id}\u0000${m.deviceId}\u0000${keyOf(key)}`);
      }
    }
  }
  if (!retiredKeys.size) return 0;
  // Phase 2 (synchronous): one fresh read-modify-write. Writing the phase-1
  // snapshot back reverted every change another handler made during the
  // awaits (incoming sync, removal tombstone, role grant) for ALL houses.
  const fresh = readRawSpaces();
  let dropped = 0;
  const next = fresh.map(space => {
    let changed = false;
    const members = (space?.members ?? []).map(m => {
      const key = m?.memberDevices?.accountKeyJwk;
      if (key && retiredKeys.has(`${space.id}\u0000${m.deviceId}\u0000${keyOf(key)}`)) {
        changed = true;
        dropped++;
        return { ...m, memberDevices: undefined };
      }
      return m;
    });
    return changed ? { ...space, members } : space;
  });
  if (dropped && writeRawSpaces(next)) notifySpacesChanged();
  return dropped;
}

/** Alle Häuser, in denen dieses Gerät das Mitglied ist. Siehe Modul-Kopf. */
export function reconcileOwnMemberDevices(opts?: { allowTouch?: boolean }): Promise<void> {
  return enqueueReconcile(async () => {
    if (!loadIdentity()?.deviceId) return;
    for (const space of readRawSpaces()) {
      if (!space?.id) continue;
      await reconcileForSpaceNow(space.id, opts);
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
    if (!deviceId) return;
    for (const space of readRawSpaces()) {
      if (!space?.id || isSpaceDead(space.id)) continue;
      const myId = hausIdentity(space.id)?.deviceId;
      const me = (space.members ?? []).find(m => m?.deviceId === myId);
      if (!myId || !me?.memberDevices?.devices?.some(d => d?.deviceId === deviceId)) continue;
      // Addressed to the own member id: `sendSpaceSync` fans out to exactly
      // the siblings the proof lists (this device left out).
      void sendSpaceSyncTo(myId, space);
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
    // ist sie hier in einem Zug geholt (touch-frei, unsichtbar); vorher hing sie
    // daran, dass zufällig ein anderer Weg sie einmal angelegt hatte (Verwalter-
    // Bereich, FSK-Aktion, Rauswurf). Wer sie nur mit Fingerabdruck erzeugen kann,
    // bekommt hier NICHTS zu sehen — ein Hintergrund-Lauf reißt kein
    // Fingerabdruck-Fenster auf. Für den steht der Grund sichtbar in den
    // Haus-Einstellungen (`SpaceDeviceCertBanner`, P14).
    void ensureAccountKeyCert({ allowTouch: false })
      .catch(() => null)
      .then(() => reconcileOwnMemberDevices())
      .catch(() => {});
  };
  try { window.addEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, run); } catch { /* SSR/Tests */ }
  try {
    window.addEventListener(OWN_DEVICE_BUNDLE_LEARNED_EVENT, (e: Event) => {
      const deviceId = (e as CustomEvent<{ deviceId?: string }>).detail?.deviceId;
      if (deviceId) void pushOwnSpacesToDevice(deviceId).catch(() => {});
    });
  } catch { /* SSR/Tests */ }
  // 3301 (H2b): a profile's account key or its siblings' certs changed — its
  // Häuser get a fresh proof.
  try { window.addEventListener(IDENTITY_ACCOUNT_CHANGED_EVENT, () => { void reconcileOwnMemberDevices().catch(() => {}); }); } catch { /* SSR/Tests */ }
  try { window.addEventListener(ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, () => { void dropRetiredMemberDevices().catch(() => {}); }); } catch { /* SSR/Tests */ }
  run();
}
