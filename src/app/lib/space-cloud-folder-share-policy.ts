/**
 * Aregoland — Ordner-Freigabe-Merker (Aufgabe 418h, Wolke-Krypto Schritt 4/5,
 * Card 6.74 / 10.7).
 *
 * Der Server ist blind (Aras-Linie 418): er hält keine „wer-darf"-Liste. Welche
 * Rollen/Personen ein Gründer für einen Ordner freigegeben hat, ist deshalb
 * SEINE eigene Notiz — sie lebt lokal beim Gründer, nicht am Server. Das ist
 * reine Anzeige-/Bedien-Hilfe: die echte Durchsetzung steckt allein im
 * Ordner-Schlüssel (wer den Schlüssel hat, kann lesen — Schritt 1-3).
 *
 * Wozu der Merker:
 *  - Beim erneuten Öffnen des Freigabe-Dialogs die zuletzt gewählte Auswahl
 *    vorbelegen.
 *  - Eine einzelne Person/Rolle entziehen, OHNE die übrige Auswahl neu zusammen-
 *    klicken zu müssen (der Dialog kennt den bisherigen Stand).
 *  - Einen kleinen „eingeschränkt"-Marker am Ordner zeigen.
 *
 * Bewusst KEIN Schlüsselmaterial — nur die Klartext-Auswahl (Rollen-Namen,
 * Geräte-IDs) plus die zuletzt verteilte `keyId`. localStorage genügt; geht der
 * Merker verloren (anderes Gerät, Neuinstallation), bleibt die Verschlüsselung
 * intakt — nur der Dialog startet dann ohne Vorbelegung.
 *
 * 2957 — THE SIGNED POLICY. The marker alone was also the GATE of key
 * forwarding (`space-cloud-folder-key-sync.ts`): a device without it — or one
 * that lost it — treated a restricted folder as open and forwarded its key on
 * catch-up. Now the founder's device turns its marker into a founder-signed
 * {@link SignedFolderSharePolicy} (same account-key chain as the FSK and AL-ID
 * grants), which travels in the house sync (`Space.folderSharePolicies`) and is
 * merged only when signed by the resolved founder and newer than the local one.
 * Forwarding is allowed only when NEITHER the local marker NOR the signed
 * policy restricts the folder against the requester
 * ({@link folderKeyForwardAllowed}). The marker stays the initial source (the
 * setting device publishes from it) and the fallback for a device whose
 * restriction is not signed (an admin's, or before the first publication).
 */

import { signedWithRetiredKey } from "@/app/lib/founder-record-currency";
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { localKeyFamily } from "@/app/lib/local-store";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { actCard, cardsReady, whenCards, queryCard, CoreCard } from '@/app/lib/core/app-core';
import { askHouseProofs, houseProofText } from "@/app/lib/space-cloud-index-write-signature";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";

import { loadSpaces, saveSpaces } from "@/app/lib/spaces-domain";
import { founderSiblingPersona } from "@/app/lib/founder-signing";
import { isFounderDevice } from "@/app/lib/founder-acting";

export interface FolderSharePolicy {
  /** `all` = alle Mitglieder dürfen (kein Einschränken); `restricted` = nur die
   *  unten gelisteten Rollen/Personen. */
  mode: 'all' | 'restricted';
  /** Freigegebene Rollen-Namen (built-in oder Custom-Rollen-Name). */
  roles: string[];
  /** Zusätzlich freigegebene einzelne Personen (Geräte-IDs). */
  memberDeviceIds: string[];
  /** Zuletzt für diese Auswahl verteilte Schlüssel-Generation. */
  keyId: string;
  /** ISO-Datum der letzten Freigabe. */
  setAt: string;
}

const FOLDER_SHARE_PREFIX = "aregoland_space_folder_share:";
const folderShareKey = localKeyFamily(FOLDER_SHARE_PREFIX, {
  stays: "unserved",
  why: "Die Ordner-Freigabe-Auswahl des Gründers reist zu keinem seiner anderen Geräte.",
});
// 3835cp: the core keeps the marker (`core/src/cards/cloud/house_proofs.rs`,
// card 10 10.52) and names the key itself; declared here for the door list.
void folderShareKey;

/** The house's signed policies as card 6 keeps them, as the core reads them. */
function spacePolicies(spaceId: string): string | null {
  return houseProofText(loadSpaces().find((s) => s.id === spaceId)?.folderSharePolicies ?? []);
}

/** Liest den Freigabe-Merker eines Ordners (oder `null`, wenn keiner da ist). */
export function loadFolderSharePolicy(spaceId: string, folderId: string): FolderSharePolicy | null {
  // Through the shelf like the write: a marker that could only be shelved
  // (storage full) still counts on this device.
  const text = askHouseProofs<string | null>({ q: 'marker', spaceId, folderId });
  return text === null ? null : JSON.parse(text);
}

/** Speichert den Freigabe-Merker eines Ordners. `false` = only shelved in
 *  memory (storage full) — it holds for this session, the storage-full notice
 *  of the local store is up, and the next successful write persists it. */
export function saveFolderSharePolicy(
  spaceId: string,
  folderId: string,
  policy: FolderSharePolicy,
): boolean {
  const ok = actCard<boolean>(CoreCard.Cloud, { houseProofs: { op: 'saveMarker', spaceId, folderId, policy: JSON.stringify(policy) } });
  // 2957: the founder's device signs the choice for the whole house.
  void publishFolderSharePolicy(spaceId, folderId).catch(() => {});
  return ok;
}

/** Entfernt den Freigabe-Merker (z. B. wenn der Ordner gelöscht wird) — auch
 *  eine nur zurückgelegte Kopie. */
export function clearFolderSharePolicy(spaceId: string, folderId: string): void {
  actCard(CoreCard.Cloud, { houseProofs: { op: 'clearMarker', spaceId, folderId } });
  // 2957: lifting a restriction must reach the signed policy too — otherwise
  // the house kept refusing to forward the (now open) folder key.
  void publishFolderSharePolicy(spaceId, folderId).catch(() => {});
}

// ── 2957: founder-signed folder policy ───────────────────────────────────────

// 3835cp: the limits (64 roles, 1000 members, ids of up to 200 characters),
// the canonical lists, the 5-minute clock-skew limit and every check are the
// core's.

/**
 * Founder-signed restriction of ONE folder of the house cloud. `mode: 'all'`
 * is a signed LIFT of an earlier restriction (newest per folder wins).
 * `roles`/`member_device_ids` are canonical (sorted, without duplicates).
 */
export interface SignedFolderSharePolicy {
  v: 1;
  space_id: string;
  folder_id: string;
  mode: 'all' | 'restricted';
  roles: string[];
  member_device_ids: string[];
  /** Signing time (ms) — LWW anchor and part of the signature. */
  issued_at: number;
  founder_id: string;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
}

/** The signed string. JSON form, so a role name with `|` or `,` cannot shift fields. */
export function folderSharePolicyCanonical(
  p: Pick<SignedFolderSharePolicy, 'space_id' | 'folder_id' | 'founder_id' | 'issued_at' | 'mode' | 'roles' | 'member_device_ids'>,
): string {
  return askHouseProofs({ q: 'shareCanonical', policy: houseProofText(p) });
}

/**
 * Founder path: signs the policy of one folder (touch-free by default, like
 * the FSK grant). `null` when this device is not `founderId`, the lists are
 * unusable, or there is no account-key certificate — nothing is published then.
 */
export async function createSignedFolderSharePolicy(args: {
  spaceId: string;
  folderId: string;
  founderId: string;
  mode: 'all' | 'restricted';
  roles?: readonly string[];
  memberDeviceIds?: readonly string[];
  previousIssuedAt?: number;
  issuedAt?: number;
  allowTouch?: boolean;
}): Promise<SignedFolderSharePolicy | null> {
  if (!cardsReady()) await whenCards();
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId || !args.folderId) return null;
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const viaSibling = identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (identity.deviceId !== args.founderId && !viaSibling) return null;
  const draft = askHouseProofs<{ body: string; canonical: string } | null>({
    q: 'shareDraft', spaceId: args.spaceId, folderId: args.folderId, founderId: args.founderId, mode: String(args.mode),
    roles: houseProofText(args.roles ?? []), members: houseProofText(args.memberDeviceIds ?? []),
    previous: typeof args.previousIssuedAt === 'number' ? args.previousIssuedAt : null,
    now: typeof args.issuedAt === 'number' ? args.issuedAt : Date.now(),
  });
  if (!draft) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const base = JSON.parse(draft.body) as Omit<SignedFolderSharePolicy, 'v' | 'founder_identity_public_key_jwk' | 'founder_account_key_jwk' | 'founder_account_key_cert' | 'account_signature'>;
  const account_signature = await signWithAccountKey(draft.canonical, identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
  };
}

/** Receiver check against the RESOLVED founder (never the body's `founderId`). */
export async function verifySignedFolderSharePolicy(
  policy: SignedFolderSharePolicy | null | undefined,
  expected: { spaceId: string; founderId: string | undefined; now?: number },
): Promise<boolean> {
  if (!cardsReady()) await whenCards();
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  return askHouseProofs<boolean>({
    q: 'shareVerify', policy: houseProofText(policy), spaceId: expected.spaceId, founderId: expected.founderId ?? null, now,
  });
}


/**
 * Receive gate (async, before the write): the incoming policies that may
 * replace the local ones — per folder the newest incoming one, only when it is
 * strictly newer than the local entry of that folder (whoever signed it — an
 * older founder's policy stays the floor) and verifies against the resolved
 * founder. The candidate set is capped BEFORE any crypto runs.
 */
export async function verifyIncomingFolderSharePolicies(args: {
  spaceId: string;
  founderId: string | undefined;
  local: unknown;
  incoming: unknown;
  now?: number;
}): Promise<SignedFolderSharePolicy[]> {
  if (!cardsReady()) await whenCards();
  // The core picks what the incoming list may add (newer than the local
  // floor, newest per folder, capped); each is then checked here for a
  // retired key and in the core for its signature.
  const at = askHouseProofs<number[]>({
    q: 'shareCandidates', spaceId: args.spaceId, founderId: args.founderId ?? null,
    local: houseProofText(args.local), incoming: houseProofText(args.incoming),
  });
  const candidates = at.map((i) => (args.incoming as SignedFolderSharePolicy[])[i]);
  const out: SignedFolderSharePolicy[] = [];
  for (const p of candidates) {
    // 3510ce: never one signed with a retired account key (founder-record-currency.ts).
    if (await signedWithRetiredKey(p)) continue;
    if (await verifySignedFolderSharePolicy(p, { spaceId: args.spaceId, founderId: args.founderId, now: args.now })) {
      out.push(p);
    }
  }
  return out;
}

/**
 * Write step (pure, on the FRESHLY read local list): local entries plus the
 * verified ones from {@link verifyIncomingFolderSharePolicies}, newest per
 * folder, capped. Local entries were verified when they were stored.
 */
export function combineFolderSharePolicies(
  local: unknown,
  accepted: readonly SignedFolderSharePolicy[],
  spaceId: string,
): SignedFolderSharePolicy[] {
  const all = [...(Array.isArray(local) ? local : []), ...accepted] as SignedFolderSharePolicy[];
  return askHouseProofs<number[]>({
    q: 'shareCombine', local: houseProofText(local), accepted: houseProofText(accepted), spaceId,
  }).map((i) => all[i]);
}

/** The signed policy of a folder as this device holds it (newest), or null. */
export function signedFolderSharePolicyFor(spaceId: string, folderId: string): SignedFolderSharePolicy | null {
  const list = loadSpaces().find((s) => s.id === spaceId)?.folderSharePolicies ?? [];
  const at = askHouseProofs<number | null>({ q: 'shareNewest', list: houseProofText(list), spaceId, folderId });
  return at === null ? null : (list as SignedFolderSharePolicy[])[at];
}

/**
 * Is the folder restricted on this device — by the local marker OR by the
 * signed house policy? (Join redistribution forwards no restricted folder.)
 */
export function folderRestrictedForForwarding(spaceId: string, folderId: string): boolean {
  return askHouseProofs<boolean>({ q: 'shareRestricted', spaceId, folderId, list: spacePolicies(spaceId) });
}

/**
 * May this device forward the folder's key to `requesterId` (catch-up answer)?
 * Fail-closed over both sources: a restriction in the local marker OR in the
 * signed policy must admit the requester (role or person).
 */
export function folderKeyForwardAllowed(
  spaceId: string,
  folderId: string,
  requesterId: string,
  requesterRoles: readonly string[],
): boolean {
  return askHouseProofs<boolean>({
    q: 'shareForward', spaceId, folderId, list: spacePolicies(spaceId), requester: requesterId, roles: [...requesterRoles],
  });
}

const publishing = new Map<string, Promise<SignedFolderSharePolicy | null>>();

/**
 * Founder's device: brings the signed policy of a folder in line with the
 * local marker (restricted → signed restriction; no marker while a signed
 * restriction exists → signed lift). Idempotent; other devices, and a founder
 * device without certificate, do nothing (the marker stays the local gate).
 * The policy is stored on the house without a version bump and travels with
 * the next house sync — the receiver merges it past the version gate.
 */
export function publishFolderSharePolicy(spaceId: string, folderId: string): Promise<SignedFolderSharePolicy | null> {
  const key = `${spaceId}\u0000${folderId}`;
  const prev = publishing.get(key) ?? Promise.resolve(null);
  const next = prev.catch(() => null).then(() => publishOnce(spaceId, folderId));
  publishing.set(key, next);
  void next.finally(() => { if (publishing.get(key) === next) publishing.delete(key); }).catch(() => {});
  return next;
}

async function publishOnce(spaceId: string, folderId: string): Promise<SignedFolderSharePolicy | null> {
  const me = hausIdentity(spaceId)?.deviceId;
  if (!me || !spaceId || !folderId) return null;
  const space = loadSpaces().find((s) => s.id === spaceId);
  // 3510aw: any founder device publishes, signed as the founder (founder-signing.ts).
  if (!space?.founderId || !isFounderDevice(space, { deviceId: me })) return null;
  const founderId = space.founderId;
  if (!cardsReady()) await whenCards();
  // The core reads the marker and the house's newest policy and says what to
  // publish: nothing, the current one (if it says the same), or a new one.
  const list = (space.folderSharePolicies ?? []) as SignedFolderSharePolicy[];
  const plan = askHouseProofs<{
    action: 'none' | 'same' | 'sign'; current?: number | null; mode: 'all' | 'restricted'; roles: string[]; members: string[];
  }>({ q: 'publishPlan', spaceId, folderId, founderId, list: houseProofText(list) });
  if (plan.action === 'none') return null;
  const current = typeof plan.current === 'number' ? list[plan.current] : null;
  // 3510cd: …and still signed with a living account key.
  if (plan.action === 'same' && current && !(await signedWithRetiredKey(current))) return current;
  const signed = await createSignedFolderSharePolicy({
    spaceId, folderId, founderId, mode: plan.mode, roles: plan.roles, memberDeviceIds: plan.members,
    previousIssuedAt: current?.issued_at, allowTouch: false,
  });
  if (!signed) return null;
  // Fresh read: only attach while I am still the founder.
  const all = loadSpaces();
  const idx = all.findIndex((s) => s.id === spaceId);
  if (idx < 0 || !isFounderDevice(all[idx], { deviceId: me })) return null;
  all[idx] = { ...all[idx], folderSharePolicies: combineFolderSharePolicies(all[idx].folderSharePolicies, [signed], spaceId) };
  saveSpaces(all);
  return signed;
}

/**
 * Founder's device: publishes every local marker of the house that is not yet
 * signed (markers set before 2957, or a publication that found no
 * certificate). Never lifts anything — a signed restriction without a marker
 * here is exactly the case the signed policy protects (marker lost).
 */
/**
 * 3510cd — after the founder account's key turned over: every signed policy of
 * the house that still carries the retired key is signed anew with the same
 * content — also where the local marker is gone (that is the case the signed
 * policy exists for). Returns how many were re-signed.
 */
export async function resignRetiredFolderSharePolicies(spaceId: string): Promise<number> {
  const me = hausIdentity(spaceId)?.deviceId;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!me || !space?.founderId || !isFounderDevice(space, { deviceId: me })) return 0;
  const newest = combineFolderSharePolicies(space.folderSharePolicies, [], spaceId);
  const fresh: SignedFolderSharePolicy[] = [];
  for (const p of newest) {
    // 5201f: signed anew when the founder changed or its key was retired (the core's).
    const retired = await signedWithRetiredKey(p);
    if (!queryCard<boolean>(CoreCard.Cloud, { houseKeys: { q: 'resignPolicy', policyFounder: p.founder_id ?? '', founderId: space.founderId, retired } })) continue;
    const signed = await createSignedFolderSharePolicy({
      spaceId, folderId: p.folder_id, founderId: space.founderId, mode: p.mode,
      roles: p.roles, memberDeviceIds: p.member_device_ids, previousIssuedAt: p.issued_at, allowTouch: false,
    });
    if (!signed) break; // no certificate — the next round
    fresh.push(signed);
  }
  if (!fresh.length) return 0;
  const all = loadSpaces();
  const idx = all.findIndex((s) => s.id === spaceId);
  if (idx < 0 || !isFounderDevice(all[idx], { deviceId: me })) return 0;
  all[idx] = { ...all[idx], folderSharePolicies: combineFolderSharePolicies(all[idx].folderSharePolicies, fresh, spaceId) };
  saveSpaces(all);
  return fresh.length;
}

export async function publishFolderSharePoliciesForSpace(spaceId: string): Promise<void> {
  const me = hausIdentity(spaceId)?.deviceId;
  if (!me) return;
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (!space || !isFounderDevice(space, { deviceId: me })) return; // 3510aw
  if (!cardsReady()) await whenCards();
  for (const folderId of askHouseProofs<string[]>({ q: 'restrictedMarkers', spaceId })) {
    try { await publishFolderSharePolicy(spaceId, folderId); } catch { /* next round */ }
  }
}
