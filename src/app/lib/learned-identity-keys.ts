/**
 * Aregoland — gelernte Identitäts-Public-Keys (Aufgabe 374, Punkt A).
 *
 * Beim Live-P2P-Verbinden tauschen zwei Geräte im id-Handshake ihre
 * öffentlichen Identitäts-Schlüssel (P-256-ECDSA, `publicKeyJwk`) aus. Bisher
 * wurde der Schlüssel der Gegenseite nur behalten, wenn sie schon ein Kontakt
 * war — sonst sofort verworfen. Für die Cross-Owner-Cloud (1226b) braucht der
 * Haus-Verwalter aber den P-256-Schlüssel eines Haus-MITGLIEDS (kein Kontakt),
 * um eine Datei verschlüsselt für genau dieses Mitglied abzulegen.
 *
 * Statt diesen Schlüssel wie früher aus dem Server-Verzeichnis
 * (`/directory/public-key`) zu ziehen, lernt und speichert die App ihn hier
 * lokal aus dem id-Handshake — rein P2P, nichts auf dem Server. Prinzip
 * „irgendwann beide online → dann gelernt": ist der Schlüssel eines Mitglieds
 * noch nicht gelernt, wartet die Cross-Owner-Freigabe, bis das Mitglied einmal
 * gleichzeitig online war.
 *
 * Der gespeicherte Schlüssel ist self-zertifizierend an die Geräte-ID gebunden
 * (sein Fingerabdruck ergibt die ID, siehe `deriveDeviceIdFromJwk`); die
 * Schreibseite prüft das, bevor sie speichert. Damit kann kein fremder
 * Schlüssel untergeschoben werden.
 */

const STORAGE_KEY = 'aregoland_learned_identity_keys';

interface LearnedEntry {
  /** Öffentlicher P-256-ECDSA-Schlüssel der Gegenseite (id-Handshake). */
  jwk: JsonWebKey;
  /** Zuletzt gesehener Anzeigename — nur als Komfort-Cache, nicht autoritativ. */
  name?: string;
  /** Zeitpunkt des letzten Lernens (ms). */
  ts: number;
}

type LearnedMap = Record<string, LearnedEntry>;

function loadMap(): LearnedMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as LearnedMap) : {};
  } catch {
    return {};
  }
}

function saveMap(map: LearnedMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* kein localStorage — Lernen ist best-effort */
  }
}

/**
 * Speichert den gelernten Identitäts-Schlüssel einer Gegenseite. Überschreibt
 * einen vorhandenen Eintrag (frischer Anzeigename/Zeitstempel); der Schlüssel
 * selbst bleibt für eine Geräte-ID stabil (self-zertifizierend). Der Aufrufer
 * MUSS vorher geprüft haben, dass `deviceId` die erwartete Pair-Room-Gegenseite
 * ist — `publicKeyJwk` self-zertifiziert ohnehin an die ID.
 */
export function storeLearnedIdentityKey(
  deviceId: string,
  jwk: JsonWebKey,
  name?: string,
): void {
  if (!deviceId || !jwk) return;
  const map = loadMap();
  map[deviceId] = { jwk, ...(name ? { name } : {}), ts: Date.now() };
  saveMap(map);
}

/** Gelernter Identitäts-Schlüssel einer Geräte-ID, oder null. */
export function getLearnedIdentityKey(deviceId: string): JsonWebKey | null {
  if (!deviceId) return null;
  const entry = loadMap()[deviceId];
  return entry?.jwk ?? null;
}

/** Zuletzt gesehener Anzeigename einer Geräte-ID (Komfort-Cache), oder null. */
export function getLearnedIdentityName(deviceId: string): string | null {
  if (!deviceId) return null;
  return loadMap()[deviceId]?.name ?? null;
}
