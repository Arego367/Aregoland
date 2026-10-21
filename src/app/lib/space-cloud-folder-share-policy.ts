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
import { writeLocal, readLocal, dropLocal, localKeyFamily, listLocalKeys, type LocalKey } from "@/app/lib/local-store";
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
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

function storageKey(spaceId: string, folderId: string): LocalKey {
  return folderShareKey(`${spaceId}:${folderId}`);
}

/** Liest den Freigabe-Merker eines Ordners (oder `null`, wenn keiner da ist). */
export function loadFolderSharePolicy(spaceId: string, folderId: string): FolderSharePolicy | null {
  try {
    // Through the shelf like the write: a marker that could only be shelved
    // (storage full) still counts on this device.
    const raw = readLocal(storageKey(spaceId, folderId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FolderSharePolicy>;
    if (parsed.mode !== 'all' && parsed.mode !== 'restricted') return null;
    return {
      mode: parsed.mode,
      roles: Array.isArray(parsed.roles) ? parsed.roles.filter((r) => typeof r === 'string') : [],
      memberDeviceIds: Array.isArray(parsed.memberDeviceIds)
        ? parsed.memberDeviceIds.filter((m) => typeof m === 'string')
        : [],
      keyId: typeof parsed.keyId === 'string' ? parsed.keyId : '',
      setAt: typeof parsed.setAt === 'string' ? parsed.setAt : '',
    };
  } catch {
    return null;
  }
}

/** Speichert den Freigabe-Merker eines Ordners. `false` = only shelved in
 *  memory (storage full) — it holds for this session, the storage-full notice
 *  of the local store is up, and the next successful write persists it. */
export function saveFolderSharePolicy(
  spaceId: string,
  folderId: string,
  policy: FolderSharePolicy,
): boolean {
  const ok = writeLocal(storageKey(spaceId, folderId), JSON.stringify(policy));
  // 2957: the founder's device signs the choice for the whole house.
  void publishFolderSharePolicy(spaceId, folderId).catch(() => {});
  return ok;
}

/** Entfernt den Freigabe-Merker (z. B. wenn der Ordner gelöscht wird) — auch
 *  eine nur zurückgelegte Kopie. */
export function clearFolderSharePolicy(spaceId: string, folderId: string): void {
  dropLocal(storageKey(spaceId, folderId));
  // 2957: lifting a restriction must reach the signed policy too — otherwise
  // the house kept refusing to forward the (now open) folder key.
  void publishFolderSharePolicy(spaceId, folderId).catch(() => {});
}

// ── 2957: founder-signed folder policy ───────────────────────────────────────

/** Most signed policies kept per house (restrictions are kept first). */
export const MAX_SIGNED_FOLDER_POLICIES = 500;
const MAX_POLICY_ROLES = 64;
const MAX_POLICY_MEMBERS = 1000;
const MAX_POLICY_ID_CHARS = 200;
/** Same clock-skew tolerance as the other founder-signed house data. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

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

/** Sorted, duplicate-free list of short non-empty strings; `null` = unusable. */
function canonicalIdList(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out = new Set<string>();
  for (const v of value) {
    if (typeof v !== 'string' || !v || v.length > MAX_POLICY_ID_CHARS) return null;
    out.add(v);
  }
  return [...out].sort();
}

/** The signed string. JSON form, so a role name with `|` or `,` cannot shift fields. */
export function folderSharePolicyCanonical(
  p: Pick<SignedFolderSharePolicy, 'space_id' | 'folder_id' | 'founder_id' | 'issued_at' | 'mode' | 'roles' | 'member_device_ids'>,
): string {
  return `space-folder-share|${JSON.stringify([
    p.space_id, p.folder_id, p.founder_id, p.issued_at, p.mode, p.roles, p.member_device_ids,
  ])}`;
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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId || !args.folderId || args.folderId.length > MAX_POLICY_ID_CHARS) return null;
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const viaSibling = identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (identity.deviceId !== args.founderId && !viaSibling) return null;
  if (args.mode !== 'all' && args.mode !== 'restricted') return null;
  const roles = args.mode === 'restricted' ? canonicalIdList(args.roles ?? [], MAX_POLICY_ROLES) : [];
  const members = args.mode === 'restricted' ? canonicalIdList(args.memberDeviceIds ?? [], MAX_POLICY_MEMBERS) : [];
  if (!roles || !members) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const now = typeof args.issuedAt === 'number' ? args.issuedAt : Date.now();
  const prev = typeof args.previousIssuedAt === 'number' && Number.isFinite(args.previousIssuedAt)
    ? args.previousIssuedAt
    : 0;
  const base = {
    space_id: args.spaceId,
    folder_id: args.folderId,
    founder_id: args.founderId,
    issued_at: Math.max(now, prev + 1),
    mode: args.mode,
    roles,
    member_device_ids: members,
  };
  const account_signature = await signWithAccountKey(folderSharePolicyCanonical(base), identity.deviceId);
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
  const p = policy;
  if (!p || typeof p !== 'object' || p.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId) return false;
  if (p.space_id !== expected.spaceId || p.founder_id !== expected.founderId) return false;
  if (typeof p.folder_id !== 'string' || !p.folder_id || p.folder_id.length > MAX_POLICY_ID_CHARS) return false;
  if (p.mode !== 'all' && p.mode !== 'restricted') return false;
  const roles = canonicalIdList(p.roles, MAX_POLICY_ROLES);
  const members = canonicalIdList(p.member_device_ids, MAX_POLICY_MEMBERS);
  if (!roles || !members) return false;
  // Only the canonical form verifies (no second spelling of the same statement).
  if (roles.join('\u0000') !== p.roles.join('\u0000')) return false;
  if (members.join('\u0000') !== p.member_device_ids.join('\u0000')) return false;
  if (p.mode === 'all' && (roles.length || members.length)) return false;
  if (typeof p.issued_at !== 'number' || !Number.isFinite(p.issued_at)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (p.issued_at > now + FUTURE_TOLERANCE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: p.founder_id,
    identityPublicKeyJwk: p.founder_identity_public_key_jwk,
    accountKeyJwk: p.founder_account_key_jwk,
    accountKeyCert: p.founder_account_key_cert,
    payload: folderSharePolicyCanonical(p),
    accountSignature: p.account_signature,
  });
}

function policyShapeOk(p: unknown, spaceId: string): p is SignedFolderSharePolicy {
  const x = p as SignedFolderSharePolicy | null;
  return !!x && typeof x === 'object' && x.v === 1 && x.space_id === spaceId
    && typeof x.folder_id === 'string' && !!x.folder_id
    && typeof x.issued_at === 'number' && Number.isFinite(x.issued_at)
    && (x.mode === 'all' || x.mode === 'restricted')
    && Array.isArray(x.roles) && Array.isArray(x.member_device_ids);
}

/** Restrictions first (losing one to the cap would open a folder), then newest. */
function capPolicies(list: SignedFolderSharePolicy[]): SignedFolderSharePolicy[] {
  return list
    .sort((a, b) => {
      const ar = a.mode === 'restricted' ? 0 : 1;
      const br = b.mode === 'restricted' ? 0 : 1;
      if (ar !== br) return ar - br;
      return b.issued_at - a.issued_at;
    })
    .slice(0, MAX_SIGNED_FOLDER_POLICIES);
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
  if (!args.founderId || !Array.isArray(args.incoming)) return [];
  const floor = new Map<string, number>();
  if (Array.isArray(args.local)) {
    for (const p of args.local) {
      if (!policyShapeOk(p, args.spaceId)) continue;
      floor.set(p.folder_id, Math.max(floor.get(p.folder_id) ?? -Infinity, p.issued_at));
    }
  }
  const candidates = new Map<string, SignedFolderSharePolicy>();
  for (const p of args.incoming.slice(0, MAX_SIGNED_FOLDER_POLICIES * 2)) {
    if (!policyShapeOk(p, args.spaceId)) continue;
    const f = floor.get(p.folder_id);
    if (f !== undefined && p.issued_at <= f) continue;
    const prev = candidates.get(p.folder_id);
    if (!prev || p.issued_at > prev.issued_at) candidates.set(p.folder_id, p);
  }
  const out: SignedFolderSharePolicy[] = [];
  for (const p of capPolicies([...candidates.values()])) {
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
  const best = new Map<string, SignedFolderSharePolicy>();
  const take = (p: unknown) => {
    if (!policyShapeOk(p, spaceId)) return;
    const prev = best.get(p.folder_id);
    if (!prev || p.issued_at > prev.issued_at) best.set(p.folder_id, p);
  };
  if (Array.isArray(local)) for (const p of local) take(p);
  for (const p of accepted) take(p);
  return capPolicies([...best.values()]);
}

/** The signed policy of a folder as this device holds it (newest), or null. */
export function signedFolderSharePolicyFor(spaceId: string, folderId: string): SignedFolderSharePolicy | null {
  const space = loadSpaces().find((s) => s.id === spaceId);
  let best: SignedFolderSharePolicy | null = null;
  for (const p of space?.folderSharePolicies ?? []) {
    if (!policyShapeOk(p, spaceId) || p.folder_id !== folderId) continue;
    if (!best || p.issued_at > best.issued_at) best = p;
  }
  return best;
}

function restrictionAllows(
  roles: readonly string[],
  memberDeviceIds: readonly string[],
  requesterId: string,
  requesterRoles: readonly string[],
): boolean {
  return memberDeviceIds.includes(requesterId) || roles.some((r) => requesterRoles.includes(r));
}

/**
 * Is the folder restricted on this device — by the local marker OR by the
 * signed house policy? (Join redistribution forwards no restricted folder.)
 */
export function folderRestrictedForForwarding(spaceId: string, folderId: string): boolean {
  if (loadFolderSharePolicy(spaceId, folderId)?.mode === 'restricted') return true;
  return signedFolderSharePolicyFor(spaceId, folderId)?.mode === 'restricted';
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
  const marker = loadFolderSharePolicy(spaceId, folderId);
  if (marker?.mode === 'restricted'
    && !restrictionAllows(marker.roles, marker.memberDeviceIds, requesterId, requesterRoles)) {
    return false;
  }
  const signed = signedFolderSharePolicyFor(spaceId, folderId);
  if (signed?.mode === 'restricted'
    && !restrictionAllows(signed.roles, signed.member_device_ids, requesterId, requesterRoles)) {
    return false;
  }
  return true;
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
  const marker = loadFolderSharePolicy(spaceId, folderId);
  const mode: 'all' | 'restricted' = marker?.mode === 'restricted' ? 'restricted' : 'all';
  const roles = mode === 'restricted' ? canonicalIdList(marker!.roles, MAX_POLICY_ROLES) : [];
  const members = mode === 'restricted' ? canonicalIdList(marker!.memberDeviceIds, MAX_POLICY_MEMBERS) : [];
  if (!roles || !members) return null;
  const current = signedFolderSharePolicyFor(spaceId, folderId);
  if (!current && mode === 'all') return null; // nothing restricted, nothing to lift
  if (current && current.founder_id === founderId && current.mode === mode
    && current.roles.join('\u0000') === roles.join('\u0000')
    && current.member_device_ids.join('\u0000') === members.join('\u0000')
    // 3510cd: …and still signed with a living account key.
    && !(await signedWithRetiredKey(current))) {
    return current;
  }
  const signed = await createSignedFolderSharePolicy({
    spaceId, folderId, founderId, mode, roles, memberDeviceIds: members,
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
    if (p.founder_id === space.founderId && !(await signedWithRetiredKey(p))) continue;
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
  const prefix = `${FOLDER_SHARE_PREFIX}${spaceId}:`;
  for (const key of listLocalKeys(prefix)) {
    const folderId = key.slice(prefix.length);
    if (!folderId || loadFolderSharePolicy(spaceId, folderId)?.mode !== 'restricted') continue;
    try { await publishFolderSharePolicy(spaceId, folderId); } catch { /* next round */ }
  }
}
