/**
 * The downloads writer's stand-in for `space-attachment-transfer.ts` (5201i):
 * everything as it is, but the house storage's folder and its direct
 * upload/download/delete are handed to the writer (`__houseDownloadTransport`),
 * which records every object and can fail an upload. Only the writer
 * `house-downloads-small.ts` loads it (through a resolve hook); the app never.
 */
export * from '../../../src/app/lib/space-attachment-transfer.ts';

type T = {
  folder: (spaceId: string) => unknown;
  upload: (a: { spaceId: string; storageKey: string; encrypted: Blob; contentType: string }) => Promise<unknown>;
  download: (a: { spaceId: string; provider: string; storageKey: string }) => Promise<Blob | null>;
  delete: (a: { spaceId: string; provider: string; storageKey: string }) => Promise<boolean>;
};
const t = (): T => {
  const x = (globalThis as { __houseDownloadTransport?: T }).__houseDownloadTransport;
  if (!x) throw new Error('house-download-transport: no writer');
  return x;
};
export function getSpaceAttachmentFolder(spaceId: string) { return t().folder(spaceId) as never; }
export async function uploadAttachmentDirect(a: { spaceId: string; storageKey: string; encrypted: Blob; contentType: string }) { return t().upload(a) as never; }
export async function downloadAttachmentDirect(a: { spaceId: string; provider: string; storageKey: string }) { return t().download(a); }
export async function deleteAttachmentDirect(a: { spaceId: string; provider: string; storageKey: string }) { return t().delete(a); }
