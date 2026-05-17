/**
 * Aregoland — Speicher-Anbieter-Helper (Aufgabe 1217e, Card 6.73 Sub e)
 *
 * Pro Haus (room_id leer) und optional pro Raum konfigurierbar. Sub e
 * schaltet nur den Default-Anbieter (Aregoland-Hetzner) frei — Folge-Wellen
 * mit der Dokumente-Kachel ergänzen OneDrive, Google Drive, NextCloud,
 * eigener S3 als weitere Werte.
 *
 * Aras-Linie: „wir bauen keinen Storage-Stack, wir verbinden Storage-Stacks."
 */
const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

export type StorageProviderId =
  | 'aregoland-hetzner'
  | 'custom-s3'
  | 'onedrive'
  | 'google-drive'
  | 'nextcloud';

export interface SpaceStorageProviderBinding {
  provider: StorageProviderId;
  config: Record<string, unknown>;
  updated_at: string | null;
  updated_by: string | null;
  /** 'explicit' = exakt gewünschter Scope; 'space' = Haus-Fallback bei Raum-Anfrage; 'default' = Server-Default. */
  source: 'explicit' | 'space' | 'default';
}

export interface SpaceStorageProviderResponse {
  space_id: string;
  room_id: string;
  binding: SpaceStorageProviderBinding | null;
  effective: SpaceStorageProviderBinding;
  known_providers: StorageProviderId[];
  accepted_providers: StorageProviderId[];
  default_provider: StorageProviderId;
}

export async function getSpaceStorageProvider(
  spaceId: string,
  roomId: string = '',
): Promise<SpaceStorageProviderResponse | null> {
  try {
    const url = new URL(`${BASE}/space-storage-provider`, window.location.origin);
    url.searchParams.set('space_id', spaceId);
    if (roomId) url.searchParams.set('room_id', roomId);
    const res = await fetch(url.toString());
    if (!res.ok) return null;
    return (await res.json()) as SpaceStorageProviderResponse;
  } catch {
    return null;
  }
}

export interface SetSpaceStorageProviderInput {
  space_id: string;
  room_id?: string;
  provider: StorageProviderId;
  config?: Record<string, unknown>;
  updated_by: string;
}

export async function setSpaceStorageProvider(input: SetSpaceStorageProviderInput): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(input),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearSpaceStorageProvider(
  spaceId: string,
  roomId: string = '',
  updatedBy: string,
): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/space-storage-provider`, {
      method: 'DELETE',
      headers: JSON_HEADERS,
      body: JSON.stringify({ space_id: spaceId, room_id: roomId, updated_by: updatedBy }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
