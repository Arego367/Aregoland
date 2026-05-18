/**
 * Aregoland — Haus-Wolke-API-Client (Aufgabe 1222d, Card 6.74 / 10.7 Phase 1)
 *
 * Wrapper um die /space-cloud-folder- und /space-cloud-file-Endpoints.
 * Parallel zu `cloud-api.ts` für die Nutzer-Wolke, aber `space_id` ist der
 * Owner. Alle Setz-Operationen tragen `x-aregoland-id`-Header + ECDSA-
 * Signatur des Aufrufers. GET-Endpunkte brauchen nur den Header.
 *
 * Rollen-/Mitglieder-Filter läuft client-seitig (`SpacesScreen.tsx`); der
 * Server speichert keine Space-Membership.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface SpaceCloudFolder {
  id: string;
  owner_space_id: string;
  parent_folder_id: string | null;
  name: string;
  created_by_aregoland_id: string;
  created_at: string;
  updated_at: string;
}

export interface SpaceCloudFile {
  id: string;
  owner_space_id: string;
  folder_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  storage_provider: string;
  storage_key: string;
  created_by_aregoland_id: string;
  created_at: string;
  /** 1224a: MLS-Epoch der Verschlüsselung. `null` = Klartext (Pre-MLS oder
   *  Sub-MLS-Schwelle-Raum); Zahl = mit MLS-Exporter-Schlüssel dieser Epoche
   *  verschlüsselt — siehe `space-cloud-crypto.decryptSpaceFileDownload`. */
  mls_epoch: number | null;
}

async function jsonOrThrow(res: Response, op: string): Promise<unknown> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`${op}: non-json response (status ${res.status}, content-type "${ct}")`);
  }
  const data = await res.json();
  if (!res.ok) throw new Error(`${op}: ${(data as { error?: string })?.error ?? res.status}`);
  return data;
}

export async function listSpaceFolders(actor: string, spaceId: string, parentFolderId: string | null): Promise<SpaceCloudFolder[]> {
  const params = new URLSearchParams({ space_id: spaceId });
  if (parentFolderId) params.set('parent', parentFolderId);
  const res = await fetch(`${BASE}/space-cloud-folder?${params.toString()}`, {
    headers: { 'x-aregoland-id': actor },
  });
  const data = await jsonOrThrow(res, 'listSpaceFolders') as { folders?: SpaceCloudFolder[] };
  return Array.isArray(data.folders) ? data.folders : [];
}

export async function listSpaceFiles(actor: string, spaceId: string, folderId: string): Promise<SpaceCloudFile[]> {
  const params = new URLSearchParams({ space_id: spaceId, folder_id: folderId });
  const res = await fetch(`${BASE}/space-cloud-file?${params.toString()}`, {
    headers: { 'x-aregoland-id': actor },
  });
  const data = await jsonOrThrow(res, 'listSpaceFiles') as { files?: SpaceCloudFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function createSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  name: string,
  parentFolderId: string | null,
): Promise<SpaceCloudFolder> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-create|${spaceId}|${actor}|${name}|${parentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      created_by: actor,
      name,
      parent_folder_id: parentFolderId ?? undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createSpaceFolder') as { folder: SpaceCloudFolder };
  return data.folder;
}

export async function renameSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  newName: string,
): Promise<SpaceCloudFolder> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-update|${spaceId}|${folderId}|${actor}|${newName}||${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      updated_by: actor,
      name: newName,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'renameSpaceFolder') as { folder: SpaceCloudFolder };
  return data.folder;
}

export async function moveSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  newParentFolderId: string | null,
): Promise<SpaceCloudFolder> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-update|${spaceId}|${folderId}|${actor}||${newParentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      updated_by: actor,
      parent_folder_id: newParentFolderId ?? null,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'moveSpaceFolder') as { folder: SpaceCloudFolder };
  return data.folder;
}

export async function deleteSpaceFolder(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `space-cloud-folder-delete|${spaceId}|${folderId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      deleted_by: actor,
      signature, timestamp,
    }),
  });
  await jsonOrThrow(res, 'deleteSpaceFolder');
}

export interface SpaceUploadCandidate {
  position: number;
  provider: string;
  storage_key: string;
  upload_url: string;
}

export interface SpaceUploadUrlResponse {
  file_id: string;
  storage_key: string;
  storage_provider: string;
  upload_url: string;
  /** 1224b: alle Chain-Positionen in Reihenfolge. */
  candidates: SpaceUploadCandidate[];
}

export async function getSpaceUploadUrl(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
): Promise<SpaceUploadUrlResponse> {
  const timestamp = Date.now();
  const canonical = `space-cloud-file-upload-url|${spaceId}|${folderId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/upload-url`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      folder_id: folderId,
      requested_by: actor,
      mime_type: 'application/octet-stream',
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'getSpaceUploadUrl') as SpaceUploadUrlResponse;
  return data;
}

export async function commitSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  args: {
    file_id: string;
    folder_id: string;
    name: string;
    mime_type: string;
    size_bytes: number;
    storage_key: string;
    /** 1224a: MLS-Epoch der Verschlüsselung — `null`/`undefined` = Klartext-Upload. */
    mls_epoch?: number | null;
    /** 1224b: tatsächlich verwendeter Provider aus der Chain (leer = Server-Fallback). */
    storage_provider?: string;
  },
): Promise<SpaceCloudFile> {
  const timestamp = Date.now();
  const epochCanon = args.mls_epoch == null ? '' : String(args.mls_epoch);
  const providerCanon = args.storage_provider ?? '';
  const canonical = `space-cloud-file-commit|${spaceId}|${actor}|${args.file_id}|${args.folder_id}|${args.storage_key}|${epochCanon}|${providerCanon}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/commit`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      committed_by: actor,
      ...args,
      mls_epoch: args.mls_epoch ?? null,
      storage_provider: providerCanon,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'commitSpaceFile') as { file: SpaceCloudFile };
  return data.file;
}

// ── 1224b: Provider-Chain pro Haus-Top-Ordner ──────────────────────────────

export interface SpaceFolderProviderEntry {
  position: number;
  provider: string;
  config: Record<string, unknown>;
}

export interface SpaceFolderProviderChainResponse {
  folder_id: string;
  space_id: string;
  providers: SpaceFolderProviderEntry[];
  accepted_providers: string[];
  known_providers: string[];
  default_provider: string;
}

export async function getSpaceFolderProviderChain(
  actor: string,
  spaceId: string,
  folderId: string,
): Promise<SpaceFolderProviderChainResponse> {
  const params = new URLSearchParams({ space_id: spaceId });
  const res = await fetch(
    `${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}/providers?${params.toString()}`,
    { headers: { 'x-aregoland-id': actor } },
  );
  return await jsonOrThrow(res, 'getSpaceFolderProviderChain') as SpaceFolderProviderChainResponse;
}

export async function setSpaceFolderProviderChain(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  folderId: string,
  providers: Array<{ provider: string; config?: Record<string, unknown> }>,
): Promise<SpaceFolderProviderChainResponse> {
  const timestamp = Date.now();
  const providerCsv = providers.map((p) => p.provider).join(',');
  const canonical = `space-cloud-folder-providers|${spaceId}|${folderId}|${actor}|${providerCsv}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(
    `${BASE}/space-cloud-folder/${encodeURIComponent(folderId)}/providers`,
    {
      method: 'PUT',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
      body: JSON.stringify({
        space_id: spaceId,
        updated_by: actor,
        providers,
        signature, timestamp,
      }),
    },
  );
  return await jsonOrThrow(res, 'setSpaceFolderProviderChain') as SpaceFolderProviderChainResponse;
}

// ── 1224b: Upload mit Chain-Fallback (Haus-Wolke) ──────────────────────────

function isProviderFullStatusSpace(status: number): boolean {
  return status === 507 || status === 413;
}

export async function uploadBlobToSpaceChain(
  candidates: SpaceUploadCandidate[],
  blob: Blob,
  contentType: string,
): Promise<{ provider: string; storage_key: string }> {
  if (!candidates.length) throw new Error('space upload chain leer');
  let lastErr: unknown = null;
  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate.upload_url, {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: blob,
      });
      if (res.ok) {
        return { provider: candidate.provider, storage_key: candidate.storage_key };
      }
      if (isProviderFullStatusSpace(res.status)) {
        console.warn(`[SpaceCloud-1224b] Provider ${candidate.provider} voll (HTTP ${res.status}) — nächster Kandidat`);
        lastErr = new Error(`provider_full:${candidate.provider}:${res.status}`);
        continue;
      }
      const text = await res.text().catch(() => '');
      throw new Error(`space upload PUT failed (${candidate.provider}): status ${res.status} ${text.slice(0, 200)}`);
    } catch (err) {
      lastErr = err;
      console.warn(`[SpaceCloud-1224b] Provider ${candidate.provider} Fehler:`, err);
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('space upload failed across all chain candidates');
}

export async function getSpaceDownloadUrl(actor: string, spaceId: string, fileId: string): Promise<string> {
  const params = new URLSearchParams({ space_id: spaceId, file_id: fileId });
  const res = await fetch(`${BASE}/space-cloud-file/download-url?${params.toString()}`, {
    headers: { 'x-aregoland-id': actor },
  });
  const data = await jsonOrThrow(res, 'getSpaceDownloadUrl') as { download_url: string };
  return data.download_url;
}

export async function deleteSpaceFile(
  signingKey: SigningKey,
  actor: string,
  spaceId: string,
  fileId: string,
): Promise<void> {
  const timestamp = Date.now();
  const canonical = `space-cloud-file-delete|${spaceId}|${fileId}|${actor}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/space-cloud-file/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': actor },
    body: JSON.stringify({
      space_id: spaceId,
      deleted_by: actor,
      signature, timestamp,
    }),
  });
  await jsonOrThrow(res, 'deleteSpaceFile');
}
