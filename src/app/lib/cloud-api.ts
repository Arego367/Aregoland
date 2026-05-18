/**
 * Aregoland — Wolke-API-Client (Aufgabe 1222c, Card 10.x Phase 1)
 *
 * Wrapper um die /user-cloud-folder- und /user-cloud-file-Endpoints (Sub b).
 * Alle Setz-Operationen tragen `x-aregoland-id`-Header + ECDSA-Signatur des
 * Owners — Pattern wie space-nodes.ts. GET-Endpunkte brauchen nur den
 * Header.
 */
import { signData, type SigningKey } from '@/app/auth/crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export interface CloudFolder {
  id: string;
  owner_aregoland_id: string;
  parent_folder_id: string | null;
  name: string;
  storage_provider: string;
  storage_config: Record<string, unknown> | null;
  created_at: number;
  updated_at: number;
}

export interface CloudFile {
  id: string;
  owner_aregoland_id: string;
  folder_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  storage_provider: string;
  storage_key: string;
  created_at: number;
}

async function jsonOrThrow(res: Response, op: string): Promise<unknown> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error(`${op}: non-json response (status ${res.status}, content-type "${ct}")`);
  }
  const data = await res.json();
  if (!res.ok) throw new Error(`${op}: ${data?.error ?? res.status}`);
  return data;
}

export async function listFolders(owner: string, parentFolderId: string | null): Promise<CloudFolder[]> {
  const url = parentFolderId
    ? `${BASE}/user-cloud-folder?parent=${encodeURIComponent(parentFolderId)}`
    : `${BASE}/user-cloud-folder`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': owner } });
  const data = await jsonOrThrow(res, 'listFolders') as { folders?: CloudFolder[] };
  return Array.isArray(data.folders) ? data.folders : [];
}

export async function listFiles(owner: string, folderId: string): Promise<CloudFile[]> {
  const url = `${BASE}/user-cloud-file?folder_id=${encodeURIComponent(folderId)}`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': owner } });
  const data = await jsonOrThrow(res, 'listFiles') as { files?: CloudFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function getFolder(owner: string, folderId: string): Promise<CloudFolder | null> {
  // Kein dedizierter Single-Folder-Endpoint — wir laden über die Eltern-Ebene.
  // Für Breadcrumb-Navigation arbeiten wir mit einer lokalen Path-Liste, deshalb
  // wird das hier kaum gebraucht. Belassen wir auf null, wenn der direkte
  // Treffer fehlt.
  const all = await listFolders(owner, null);
  const top = all.find((f) => f.id === folderId);
  if (top) return top;
  return null;
}

export async function createFolder(
  signingKey: SigningKey,
  owner: string,
  name: string,
  parentFolderId: string | null,
): Promise<CloudFolder> {
  const timestamp = Date.now();
  const canonical = `cloud-folder-create|${owner}|${name}|${parentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner, name,
      parent_folder_id: parentFolderId ?? undefined,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'createFolder') as { folder: CloudFolder };
  return data.folder;
}

export async function renameFolder(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  newName: string,
): Promise<CloudFolder> {
  const timestamp = Date.now();
  const canonical = `cloud-folder-update|${folderId}|${owner}|${newName}||${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, name: newName, signature, timestamp }),
  });
  const data = await jsonOrThrow(res, 'renameFolder') as { folder: CloudFolder };
  return data.folder;
}

export async function moveFolder(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
  newParentFolderId: string | null,
): Promise<CloudFolder> {
  const timestamp = Date.now();
  const canonical = `cloud-folder-update|${folderId}|${owner}||${newParentFolderId ?? ''}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'PATCH',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner,
      parent_folder_id: newParentFolderId ?? null,
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'moveFolder') as { folder: CloudFolder };
  return data.folder;
}

export async function deleteFolder(signingKey: SigningKey, owner: string, folderId: string): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-folder-delete|${folderId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-folder/${encodeURIComponent(folderId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'deleteFolder');
}

export interface UploadUrlResponse {
  file_id: string;
  storage_key: string;
  storage_provider: string;
  upload_url: string;
}

export async function getUploadUrl(
  signingKey: SigningKey,
  owner: string,
  folderId: string,
): Promise<UploadUrlResponse> {
  const timestamp = Date.now();
  const canonical = `cloud-file-upload-url|${owner}|${folderId}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/upload-url`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({
      owner, folder_id: folderId,
      mime_type: 'application/octet-stream',
      signature, timestamp,
    }),
  });
  const data = await jsonOrThrow(res, 'getUploadUrl') as UploadUrlResponse;
  return data;
}

export async function commitFile(
  signingKey: SigningKey,
  owner: string,
  args: {
    file_id: string;
    folder_id: string;
    name: string;
    mime_type: string;
    size_bytes: number;
    storage_key: string;
  },
): Promise<CloudFile> {
  const timestamp = Date.now();
  const canonical = `cloud-file-commit|${owner}|${args.file_id}|${args.folder_id}|${args.storage_key}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/commit`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, ...args, signature, timestamp }),
  });
  const data = await jsonOrThrow(res, 'commitFile') as { file: CloudFile };
  return data.file;
}

export async function getDownloadUrl(owner: string, fileId: string): Promise<string> {
  const url = `${BASE}/user-cloud-file/download-url?file_id=${encodeURIComponent(fileId)}`;
  const res = await fetch(url, { headers: { 'x-aregoland-id': owner } });
  const data = await jsonOrThrow(res, 'getDownloadUrl') as { download_url: string };
  return data.download_url;
}

export async function deleteFile(signingKey: SigningKey, owner: string, fileId: string): Promise<void> {
  const timestamp = Date.now();
  const canonical = `cloud-file-delete|${fileId}|${owner}|${timestamp}`;
  const signature = await signData(signingKey, canonical);
  const res = await fetch(`${BASE}/user-cloud-file/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, 'x-aregoland-id': owner },
    body: JSON.stringify({ owner, signature, timestamp }),
  });
  await jsonOrThrow(res, 'deleteFile');
}
