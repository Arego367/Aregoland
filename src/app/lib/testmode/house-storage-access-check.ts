/**
 * 7107 (cards 6 6.74, 10 10.7) — who holds the access to a house's storage,
 * run by `house.storage-access`.
 *
 * A made-up house (made-up-house.ts) with a founder, a manager and a plain
 * member, each with a second device, and a made-up S3 storage. No key of the
 * others is known, so nothing is sent. What a founder's device would send here
 * is sealed for this device and goes through the real way in. Only `claimedDevices`
 * has people with real keys: it is about what their signatures are worth.
 */
import {
  applyIncomingSpaceFolderProviderSecret, asksForStorageAccess, forgetStorageAccess, getSpaceFolderProviderFullConfig, isEligibleBridgeRequester,
  noteGiven, storageAccessGone, storageHolderDeviceIds, type SpaceFolderProviderSecretMessage,
} from '@/app/lib/space-cloud-folder-secret-sync';
import { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } from '@/app/auth/crypto';
import { accountKeyCertPayload, getAccountKeyCertSig } from '@/app/lib/account-key-cert';
import { houseRolesAsync, houseText as T } from '@/app/lib/core/house-core';
import { encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { isNativeHttpAvailable } from '@/app/lib/native/http';
import { buildSpaceDirectAdapterByProvider, decideSpaceCloudFileDeleteRequest } from '@/app/lib/space-cloud-api';
import { clearDelegationPolicy, saveDelegationPolicy } from '@/app/lib/space-cloud-delegation-policy';
import { internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords, type SpaceIndexFileDeleteRequestRecord } from '@/app/lib/space-cloud-index-sync';
import { applyMemberDevices, computeBestMemberDevices, memberDevicesRules, type OwnMemberDevicesResult } from '@/app/lib/space-member-devices';
import { applyRosterRoles } from '@/app/lib/space-role-signature';
import { loadSpaces, mergeSpaceRoster, saveSpaces, type SpaceMember, type SpaceMemberDevices } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse, type MadeUpHouse } from '@/app/lib/testmode/made-up-house';

const HOUSE = 'testlauf-speicherzugang-haus';
const [FOUNDER, MANAGER, MEMBER] = ['gruender', 'verwalter', 'mitglied'].map((n) => `testlauf-${n}`);
const second = (d: string) => `${d}-zwei`;
/** `.invalid` never resolves: should a request get past the stand-in, it reaches nobody. */
const ENDPOINT = 'https://speicher.testlauf.invalid';

export interface StorageWho { deviceId: string; publicKey: JsonWebKey; openingKey: JsonWebKey }
export interface StorageProbe { who: StorageWho; folder: string; done(): void }

function tidy(): void {
  for (const kind of ['fileDeleteRequest', 'file', 'folder'] as const) {
    for (const r of readSpaceRecords(kind, HOUSE)) internalRemoveSpaceRecord(kind, HOUSE, r.id);
  }
  clearDelegationPolicy(HOUSE);
  forgetStorageAccess(HOUSE);
  dropMadeUpHouse(HOUSE);
}

export function storageOpen(who: StorageWho): StorageProbe {
  tidy();
  return { who, folder: `testlauf-ordner-${crypto.randomUUID()}`, done: tidy };
}

const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
const must = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };
const allow = (roles: string[], expiresAt = Date.now() + 3_600_000, manager = MANAGER) =>
  saveDelegationPolicy(HOUSE, { roles, issuedDeviceIds: [manager], lastIssuedAt: new Date().toISOString(), expiresAt });

/** This device founded the house; the manager's role is the only one with the right. */
function asFounder(p: StorageProbe, how: { managerDevices?: string[]; managerRole?: string } = {}): void {
  const me = p.who.deviceId;
  layMadeUpHouse({
    id: HOUSE, me, role: 'founder', founder: me,
    others: [
      { deviceId: me, devices: [second(FOUNDER)] },
      { deviceId: MANAGER, devices: how.managerDevices ?? [second(MANAGER)], role: how.managerRole ?? 'admin' },
      { deviceId: MEMBER, devices: [second(MEMBER)] },
    ],
  });
}

/** All devices of the founder and the manager get the access and are answered; no member, no stranger; a grant that ran out hands on nothing. */
export function holdersArePersons(p: StorageProbe): void {
  const me = p.who.deviceId;
  asFounder(p);
  allow(['admin']);
  const own = [me, second(FOUNDER)];
  const all = [...own, MANAGER, second(MANAGER)];
  const now = storageHolderDeviceIds(HOUSE);
  must(same(now, all), `den Zugang bekämen ${now.join(', ')} statt ${all.join(', ')}`);
  for (const d of all.slice(1)) must(isEligibleBridgeRequester(HOUSE, d, me), `${d} fragt nach dem Zugang und bekommt ihn nicht`);
  for (const d of [MEMBER, second(MEMBER), 'testlauf-fremd']) must(!isEligibleBridgeRequester(HOUSE, d, me), `${d} bekäme den Zugang auf Anfrage`);
  allow(['admin'], Date.now() - 1_000);
  must(same(storageHolderDeviceIds(HOUSE), own), 'nach dem Ablauf bekäme der Verwalter den Zugang noch');
}

/** Taken back from the device that left its account, then from every device of a former manager, again on each call; not from who may again. */
export async function takenBack(p: StorageProbe): Promise<void> {
  const me = p.who.deviceId;
  const gone = () => storageAccessGone(HOUSE, me);
  const [m1, m2] = [MANAGER, second(MANAGER)];
  asFounder(p);
  allow(['admin']);
  for (const d of [second(FOUNDER), m1, m2]) noteGiven(HOUSE, d);
  must(gone().length === 0, 'der Zugang würde entzogen, obwohl alle das Recht haben');
  asFounder(p, { managerDevices: [] });
  must(same(gone(), [m2]), 'das aus dem Konto entfernte Gerät behielte den Zugang');
  asFounder(p);
  must(gone().length === 0, 'das wieder verbundene Gerät verlöre den Zugang');
  asFounder(p, { managerRole: 'member' });
  must(same(gone(), [m1, m2]), 'ohne die Rolle behielte ein Gerät des Verwalters den Zugang');
  asFounder(p);
  clearDelegationPolicy(HOUSE);
  must(same(gone(), [m1, m2]), 'ohne das Recht behielte ein Gerät des Verwalters den Zugang');
  must(same(gone(), [m1, m2]), 'der Entzug wird nicht wiederholt');
}

/** This device as the second one of the founder or of a manager, or a plain member. */
function asSecond(p: StorageProbe, of: 'founder' | 'manager' | 'member'): void {
  const me = p.who.deviceId;
  const base: MadeUpHouse = { id: HOUSE, me, role: 'member', founder: FOUNDER, others: [MEMBER] };
  layMadeUpHouse(of === 'founder' ? { ...base, owner: FOUNDER, role: 'founder' } : of === 'manager' ? { ...base, owner: MANAGER, role: 'admin', authorised: true } : base);
}

const config = (p: StorageProbe) => getSpaceFolderProviderFullConfig(HOUSE, p.folder, 0);
const route = (p: StorageProbe) => ({ kind: 'space-folder-secret' as const, space_id: HOUSE, folder_id: p.folder, position: 0, recipient_device_id: p.who.deviceId, set_by: FOUNDER, set_at: new Date().toISOString() });
const arrives = (p: StorageProbe, message: SpaceFolderProviderSecretMessage, from: string) =>
  applyIncomingSpaceFolderProviderSecret(message, p.who.deviceId, p.who.openingKey, { spaceId: HOUSE, senderDeviceId: from });

/** The access as a founder's device sends it, always with the same time. */
const SET_AT = new Date(Date.now() - 60_000).toISOString();
async function give(p: StorageProbe, from: string): Promise<boolean> {
  const record = {
    provider: 'custom-s3', secrets: { secretKey: 'testlauf-geheim' }, updatedAt: SET_AT,
    config: { endpoint: ENDPOINT, region: 'eu', bucket: 'testlauf', accessKey: 'testlauf' },
  };
  const blob = await encryptForRecipient(p.who.deviceId, p.who.publicKey, new TextEncoder().encode(JSON.stringify(record)).buffer as ArrayBuffer);
  let text = '';
  for (const b of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(b);
  return arrives(p, { ...route(p), op: 'upsert', wrapped_blob: btoa(text) }, from);
}

/** What the storage is asked, answered by a stand-in; an app shell asks past `fetch`, there the way to the storage must only stand. */
async function atStorage<T>(run: () => Promise<T>): Promise<string[]> {
  const real = globalThis.fetch;
  const asked: string[] = [];
  const standIn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(ENDPOINT)) return real(input, init);
    asked.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
    return new Response(null, { status: 204 });
  };
  globalThis.fetch = standIn;
  try { await run(); } finally { if (globalThis.fetch === standIn) globalThis.fetch = real; }
  return asked;
}

export async function acceptsAsSecond(p: StorageProbe, of: 'founder' | 'manager'): Promise<void> {
  forgetStorageAccess(HOUSE);
  asSecond(p, of);
  must(await asksForStorageAccess(HOUSE, p.who.deviceId), 'das zweite Gerät fragt nicht nach dem Speicherzugang');
  const at = new Date().toISOString();
  const file = `testlauf-datei-${crypto.randomUUID()}`;
  const request: SpaceIndexFileDeleteRequestRecord = {
    id: `${file}-anfrage`, spaceId: HOUSE, updatedAt: at, spaceFileId: file, requestedByDeviceId: MEMBER, reason: 'Testlauf', status: 'pending',
    decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: at,
  };
  must(internalSaveSpaceRecord('file', {
    id: file, spaceId: HOUSE, updatedAt: at, folderId: p.folder, name: 'Testlauf.txt', mimeType: 'text/plain', sizeBytes: 8, storageProvider: 'custom-s3', storageKey: `testlauf/${file}`,
    createdByDeviceId: MEMBER, createdAt: at, mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null,
    recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null,
  }) && internalSaveSpaceRecord('fileDeleteRequest', request), 'die Prüf-Einträge ließen sich nicht ablegen');
  const accept = () => decideSpaceCloudFileDeleteRequest(p.who.deviceId, HOUSE, request.id, 'accept', '');
  const before = await accept().then(() => 'angenommen', (e: Error) => e.message);
  must(before === 'purge_secret_missing', `ohne Speicherzugang: „${before}“`);
  must(await give(p, FOUNDER), 'das zweite Gerät nimmt den Speicherzugang vom Gründer nicht an');
  must(buildSpaceDirectAdapterByProvider(HOUSE, p.folder, 'custom-s3'), 'mit dem Zugang führt kein Weg zum Speicher');
  if (isNativeHttpAvailable()) return;
  const asked = await atStorage(accept);
  must(asked.length === 1 && asked[0].startsWith('DELETE ') && asked[0].endsWith(file), `am Speicher kam an: ${asked.join(', ') || 'nichts'}`);
  must(!readSpaceRecord('file', file), 'die Datei steht nach dem Annehmen noch in der Haus-Wolke');
}

/** The founder's word takes the access from this device; the same record comes back with the right. A manager cannot withdraw it. */
export async function withdrawnHere(p: StorageProbe): Promise<void> {
  const withdrawn = { ...route(p), op: 'remove' as const, withdrawn: true as const };
  for (const of of ['founder', 'manager'] as const) {
    forgetStorageAccess(HOUSE);
    asSecond(p, of);
    must(await give(p, FOUNDER) && config(p), 'der Speicherzugang kam nicht an');
    await arrives(p, withdrawn, MEMBER);
    must(config(p), 'ein einfaches Mitglied konnte den Zugang entziehen');
    await arrives(p, withdrawn, FOUNDER);
    must(!config(p), 'nach dem Entzug liegt der Speicherzugang noch hier');
    must(await give(p, FOUNDER) && config(p), 'mit neuem Recht kommt der Speicherzugang nicht wieder');
  }
}

/** A plain member asks for nothing, and what it sends as a storage is not taken. */
export async function memberNever(p: StorageProbe): Promise<void> {
  forgetStorageAccess(HOUSE);
  asSecond(p, 'member');
  must(!(await asksForStorageAccess(HOUSE, p.who.deviceId)), 'ein einfaches Mitglied fragt nach dem Speicherzugang');
  asSecond(p, 'founder');
  must(!(await give(p, MEMBER)) && !config(p), 'ein einfaches Mitglied konnte einen Speicher unterschieben');
}

// ── a member that names other people's devices as its own ───────────────────

interface Listed { deviceId: string; publicKeyJwk: JsonWebKey; accountKeyCert: string }
interface Keys { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }
/** A person with a real device key and a real account key. */
interface Person extends Listed { device: Keys; account: Keys }

const newKeys = async (): Promise<Keys> => exportKeyPairAsJWK(await generateIdentityKeyPair());
const signedBy = (k: Keys, text: string) => signData({ keyType: 'jwk', privateKeyJwk: k.privateKeyJwk }, text);

/** A new device; `of` = a further device of that person's account. */
async function person(of?: Person): Promise<Person> {
  const device = await newKeys();
  const account = of?.account ?? await newKeys();
  return {
    device, account, deviceId: await deriveDeviceIdFromJwk(device.publicKeyJwk), publicKeyJwk: device.publicKeyJwk,
    accountKeyCert: await signedBy(device, accountKeyCertPayload(account.publicKeyJwk)),
  };
}

/** The device list `who` signs for this house, built by the app's own code; `lying` skips the look at the certificates a changed app would skip. */
async function deviceList(who: Person, devices: Listed[], lying = false): Promise<SpaceMemberDevices> {
  const made = await houseRolesAsync<OwnMemberDevicesResult>('ownMemberDevices', {
    spaceId: T(HOUSE), memberId: T(who.deviceId), identityPublicKeyJwk: T(who.publicKeyJwk), accountKeyJwk: T(who.account.publicKeyJwk),
    accountKeyCert: T(who.accountKeyCert), clusterIds: T(devices.map((d) => d.deviceId)), entries: T(devices.map((d) => [d.deviceId, d])),
  }, {
    ...memberDevicesRules,
    sign: (canonical: string) => signedBy(who.account, canonical),
    ...(lying ? { deviceCert: () => true } : {}),
  });
  if (made.status !== 'proof' || made.proof.devices.length !== devices.length) throw new Error('die Geräte-Liste für die Prüfung kam nicht zustande');
  return made.proof;
}

/** What `from` sends as the house's members, taken in the way the inbox does (use-inbox-listener.ts); `known` = the members this device has already. */
async function merged(p: StorageProbe, from: string, founder: string, known: SpaceMember[] | undefined, sent: SpaceMember[]): Promise<SpaceMember[]> {
  const best = await computeBestMemberDevices(HOUSE, known, sent, Date.now(), from);
  const roster = mergeSpaceRoster({ members: known, removedMembers: [] }, { members: sent, removedMembers: [] }, founder, p.who.deviceId, {
    wakeSenderDeviceId: from, removalSenderDeviceId: from, removalSenderMay: false, addSenderDeviceId: from, addSenderMay: false, grantedAt: {},
  });
  const roles = applyRosterRoles(roster.members, { founderId: founder, bestGrants: new Map(), localById: new Map((known ?? []).map((m) => [m.deviceId, m])) });
  return applyMemberDevices(roles, best, new Set(roster.removedMembers.map((t) => t.deviceId)));
}

/** The made-up house with `first` in front of everybody, after `first` sent its members with these lists. */
async function afterSync(p: StorageProbe, house: MadeUpHouse, first: string, lists: Record<string, SpaceMemberDevices>): Promise<string[]> {
  layMadeUpHouse(house);
  const laid = loadSpaces().find((s) => s.id === HOUSE)?.members ?? [];
  const known = [...laid.filter((m) => m.deviceId === first), ...laid.filter((m) => m.deviceId !== first)];
  const sent = known.map((m) => (lists[m.deviceId] ? { ...m, memberDevices: lists[m.deviceId] } : m));
  const members = await merged(p, first, house.founder ?? '', known, sent);
  must(members.length === known.length && members[0]?.deviceId === first, 'nach dem Abgleich steht das Mitglied nicht mehr vorn');
  must(saveSpaces(loadSpaces().map((s) => (s.id === HOUSE ? { ...s, members } : s))), 'das Prüf-Haus ließ sich nicht ablegen');
  const firstTime = await merged(p, first, house.founder ?? '', undefined, sent);
  const named = (list: SpaceMember[]) => (list.find((m) => m.deviceId === first)?.memberDevices?.devices ?? []).map((d) => d.deviceId);
  must(same(named(members), named(firstTime)), 'beim ersten Abgleich eines Hauses gilt eine andere Geräte-Liste als später');
  return named(members);
}

/**
 * A plain member names the founder's and the manager's devices as its own, in
 * a list it really signed. A device counts only with a certificate its own key
 * made for that account, so the list is dropped whole: the member holds
 * nothing, hands on nothing and withdraws nothing. An honest list of the same
 * member, and the manager's, come through the same way in.
 */
export async function claimedDevices(p: StorageProbe): Promise<void> {
  const me: Listed = { deviceId: p.who.deviceId, publicKeyJwk: p.who.publicKey, accountKeyCert: '' };
  const [liar, manager, founder] = await Promise.all([person(), person(), person()]);
  const [liarTwo, managerTwo] = await Promise.all([person(liar), person(manager)]);
  const managers = await deviceList(manager, [managerTwo]);
  const mine: MadeUpHouse = {
    id: HOUSE, me: me.deviceId, role: 'founder', founder: me.deviceId,
    others: [{ deviceId: manager.deviceId, role: 'admin' }, { deviceId: liar.deviceId }],
  };
  const theirs: MadeUpHouse = { id: HOUSE, me: me.deviceId, role: 'admin', authorised: true, founder: founder.deviceId, others: [{ deviceId: liar.deviceId }] };

  const honest = await afterSync(p, mine, liar.deviceId, { [liar.deviceId]: await deviceList(liar, [liarTwo]) });
  must(same(honest, [liarTwo.deviceId]), 'die ehrliche Geräte-Liste eines Mitglieds kommt nicht an');

  /** The certificates a member can come by: made with its own key, with its own key under the other's name, copied from the other. */
  const ways: Record<string, (d: Listed) => Listed> = {
    'selbst unterschrieben': (d) => ({ ...d, accountKeyCert: liar.accountKeyCert }),
    'mit eigenem Schlüssel': (d) => ({ deviceId: d.deviceId, publicKeyJwk: liar.publicKeyJwk, accountKeyCert: liar.accountKeyCert }),
    'abgeschrieben': (d) => ({ ...d, accountKeyCert: d.accountKeyCert || getAccountKeyCertSig() || liar.accountKeyCert }),
  };
  for (const [how, claim] of Object.entries(ways)) {
    const claims = (devices: Listed[]) => deviceList(liar, devices.map(claim), true);
    // Here this device is the founder's: whom would it hand the access to?
    let named = await afterSync(p, mine, liar.deviceId, { [liar.deviceId]: await claims([me, manager]), [manager.deviceId]: managers });
    must(named.length === 0, `${how}: das Mitglied führt fremde Geräte als eigene`);
    allow(['admin'], undefined, manager.deviceId);
    const now = storageHolderDeviceIds(HOUSE);
    must(same(now, [me.deviceId, manager.deviceId, managerTwo.deviceId]), `${how}: den Zugang bekämen ${now.length} Geräte, nicht die drei von Gründer und Verwalter`);
    must(!isEligibleBridgeRequester(HOUSE, liar.deviceId, me.deviceId), `${how}: das Mitglied bekäme den Zugang auf Anfrage`);
    clearDelegationPolicy(HOUSE);
    // Here it is a manager's: whose word on the access does it take?
    forgetStorageAccess(HOUSE);
    named = await afterSync(p, theirs, liar.deviceId, { [liar.deviceId]: await claims([founder, me]) });
    must(named.length === 0, `${how}: das Mitglied führt das Gerät des Gründers als eigenes`);
    must(!(await give(p, liar.deviceId)) && !config(p), `${how}: das Mitglied konnte einen Speicher unterschieben`);
    must(await give(p, founder.deviceId) && config(p), 'der Speicherzugang vom Gründer kam nicht an');
    const withdrawn = { ...route(p), op: 'remove' as const, withdrawn: true as const };
    await arrives(p, withdrawn, liar.deviceId);
    must(config(p), `${how}: das Mitglied konnte den Zugang entziehen`);
    await arrives(p, withdrawn, founder.deviceId);
    must(!config(p), 'der Gründer konnte den Zugang nicht entziehen');
  }
}
