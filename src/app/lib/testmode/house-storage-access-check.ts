/**
 * 7107 (cards 6 6.74, 10 10.7) — who holds the access to a house's storage,
 * run by `house.storage-access`.
 *
 * A made-up house (made-up-house.ts) with a founder, a manager and a plain
 * member, each with a second device, and a made-up S3 storage. No key of the
 * others is known, so nothing is sent. What a founder's device would send here
 * is sealed for this device and goes through the real way in.
 */
import {
  applyIncomingSpaceFolderProviderSecret, asksForStorageAccess, forgetStorageAccess, getSpaceFolderProviderFullConfig, isEligibleBridgeRequester,
  noteGiven, storageAccessGone, storageHolderDeviceIds, type SpaceFolderProviderSecretMessage,
} from '@/app/lib/space-cloud-folder-secret-sync';
import { encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { isNativeHttpAvailable } from '@/app/lib/native/http';
import { buildSpaceDirectAdapterByProvider, decideSpaceCloudFileDeleteRequest } from '@/app/lib/space-cloud-api';
import { clearDelegationPolicy, saveDelegationPolicy } from '@/app/lib/space-cloud-delegation-policy';
import { internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords, type SpaceIndexFileDeleteRequestRecord } from '@/app/lib/space-cloud-index-sync';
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
const allow = (roles: string[], expiresAt = Date.now() + 3_600_000) =>
  saveDelegationPolicy(HOUSE, { roles, issuedDeviceIds: [MANAGER], lastIssuedAt: new Date().toISOString(), expiresAt });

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
