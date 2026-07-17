/**
 * DSGVO Art. 20 — Structured data export.
 * Collects all user data from localStorage and produces a downloadable JSON file.
 * Runs entirely client-side (Privacy-First).
 *
 * 535f: Zusätzlich holt der "Full"-Pfad die server-seitig zum eigenen Gerät
 * gespeicherten Konto-/Geräte-Metadaten (Art. 15 + 20) über /account/export,
 * die rein lokal nicht sichtbar sind (FSK/Verwalter, Geräte-Anker, Push-Token,
 * Reminder-Fälligkeiten). Inhalte liegen nie am Server (eiserne Regel).
 */
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";

interface ExportCategory {
  category: string;
  data: unknown;
}

const EXPORT_KEYS: { category: string; keys: string[]; prefix?: string }[] = [
  {
    category: "profil",
    keys: ["aregoland_identity", "aregoland_profile", "aregoland_child_profiles"],
  },
  {
    category: "kontakte",
    keys: [
      "aregoland_contacts",
      "aregoland_contact_status",
      "aregoland_blocked",
      "aregoland_contact_categories",
    ],
  },
  {
    category: "kalender",
    keys: ["aregoland_calendar_events"],
  },
  {
    category: "spaces",
    keys: ["aregoland_spaces", "aregoland_deleted_spaces", "aregoland_space_appearance", "aregoland_space_custom_emojis", "aregoland_space_image_refs", "aregoland_space_chats", "aregoland_space_versions", "aregoland_official_tiles"],
  },
  {
    category: "chats",
    keys: ["aregoland_chats"],
    prefix: "aregoland_msg_",
  },
  {
    category: "einstellungen",
    keys: [
      "aregoland_tabs",
      "aregoland_language",
      "aregoland_dark_mode",
      "aregoland_start_screen",
      "aregoland_notifications",
      "aregoland_privacy_visibility",
      "aregoland_discoverable",
    ],
  },
];

function collectPrefixKeys(prefix: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(prefix)) {
      try {
        result[key] = JSON.parse(localStorage.getItem(key)!);
      } catch {
        result[key] = localStorage.getItem(key);
      }
    }
  }
  return result;
}

function collectCategory(entry: typeof EXPORT_KEYS[number]): ExportCategory {
  const data: Record<string, unknown> = {};

  for (const key of entry.keys) {
    const raw = localStorage.getItem(key);
    if (raw === null) continue;
    try {
      data[key] = JSON.parse(raw);
    } catch {
      data[key] = raw;
    }
  }

  if (entry.prefix) {
    Object.assign(data, collectPrefixKeys(entry.prefix));
  }

  return { category: entry.category, data };
}

/**
 * Aufgabe 286: Allowlist der Identitäts-Felder, die in den DSGVO-Export dürfen.
 * Bewusst KEINE Blocklist einzelner Namen — ein umbenanntes oder neu
 * hinzukommendes Schlüssel-Feld (privateKeyJwk, signingPrivateKeyJwk, …) würde
 * sonst wieder durchrutschen. Nur ausdrücklich gelistete (nicht-geheime) Felder
 * werden kopiert; alles andere fällt raus. publicKeyJwk ist öffentlich und darf
 * raus, privateKeyJwk steht bewusst NICHT auf der Liste.
 */
const IDENTITY_EXPORT_ALLOWLIST = [
  "deviceId",
  "displayName",
  "publicKeyJwk",
  "credentialId",
  "keystoreAlias",
  "hardwareSecurityLevel",
  "createdAt",
  "keyMaterial",
  "keyType",
  "isMainDevice",
  "is_child",
  "accountType",
  "guardians",
] as const;

/**
 * True, wenn der Wert wie ein privater JWK aussieht (enthält Schlüssel-Geheimnis).
 * EC/RSA: privater Exponent `d`; symmetrisch (oct): `k`; RSA-CRT-Parameter `p`/`q`.
 * Öffentliche JWKs (publicKeyJwk) haben keines dieser Felder und bleiben erhalten.
 */
function isPrivateJwk(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const o = value as Record<string, unknown>;
  if (typeof o.kty !== "string") return false;
  return "d" in o || "k" in o || "p" in o || "q" in o;
}

/**
 * Entfernt rekursiv jedes private Schlüsselmaterial aus beliebigen Strukturen.
 * Defensive Absicherung über die Identitäts-Allowlist hinaus: selbst wenn an
 * anderer Stelle (oder durch ein künftig umbenanntes Feld) ein privater JWK in
 * den Export geriete, wird er hier verworfen — unabhängig vom Feld-Namen.
 */
function stripPrivateJwksDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripPrivateJwksDeep);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isPrivateJwk(val)) continue;
      out[key] = stripPrivateJwksDeep(val);
    }
    return out;
  }
  return value;
}

/** Strip private keys and crypto material from export */
function sanitizeExport(categories: ExportCategory[]): ExportCategory[] {
  return categories.map((cat) => {
    let data = cat.data;

    if (cat.category === "profil" && typeof data === "object" && data !== null) {
      const d = { ...(data as Record<string, unknown>) };
      const identity = d["aregoland_identity"];
      if (identity && typeof identity === "object" && !Array.isArray(identity)) {
        const src = identity as Record<string, unknown>;
        const safe: Record<string, unknown> = {};
        for (const field of IDENTITY_EXPORT_ALLOWLIST) {
          if (field in src) safe[field] = src[field];
        }
        d["aregoland_identity"] = safe;
      }
      data = d;
    }

    // Defensive Netz: privates Schlüsselmaterial darf nirgendwo im Export landen.
    return { ...cat, data: stripPrivateJwksDeep(data) };
  });
}

export interface GdprExportResult {
  exportDate: string;
  appVersion: string;
  categories: ExportCategory[];
}

/** Collect all user data into a structured export object */
export function collectGdprExport(): GdprExportResult {
  const raw = EXPORT_KEYS.map(collectCategory);
  const sanitized = sanitizeExport(raw);
  return {
    exportDate: new Date().toISOString(),
    appVersion: typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "unknown",
    categories: sanitized,
  };
}

/**
 * 535f: Holt die server-seitig zum eigenen Gerät gespeicherten Konto-/Geräte-
 * Daten (DSGVO Art. 15 + 20). Authentifiziert über die eigene Signatur; der
 * Server gibt nur Zeilen heraus, deren device_id == requester ist. Fehlschlag
 * (offline, kein Konto, Server-Fehler) → null, der lokale Export bleibt davon
 * unberührt. Inhalte hält der Server nie — nur Metadaten.
 */
export async function fetchServerAccountData(identity: UserIdentity): Promise<unknown | null> {
  try {
    const ts = new Date().toISOString();
    const sig = await signData(getSigningKey(identity), identity.deviceId + "account_export" + ts);
    const params = new URLSearchParams({
      requester_id: identity.deviceId,
      signature: sig,
      timestamp: ts,
      pubkey: JSON.stringify(identity.publicKeyJwk),
    });
    const resp = await fetch(`/account/export/${encodeURIComponent(identity.deviceId)}?${params}`);
    if (!resp.ok) return null;
    const data = await resp.json();
    return data?.export ?? null;
  } catch {
    return null;
  }
}

/**
 * Wie collectGdprExport, aber inkl. der server-seitigen Konto-Daten (Art. 15).
 * Ohne Identität (nicht eingeloggt) oder bei nicht erreichbarem Server entfällt
 * die Server-Kategorie — der lokale Export bleibt vollständig erhalten.
 */
export async function collectGdprExportFull(identity: UserIdentity | null): Promise<GdprExportResult> {
  const base = collectGdprExport();
  if (!identity) return base;
  const serverData = await fetchServerAccountData(identity);
  if (serverData) {
    // Defensives Netz auch über die Server-Daten (der Server hält zwar kein
    // privates Schlüsselmaterial, aber die Export-Garantie gilt überall gleich).
    base.categories.push({ category: "server_konto", data: stripPrivateJwksDeep(serverData) });
  }
  return base;
}

function triggerDownload(exportData: GdprExportResult): void {
  const json = JSON.stringify(exportData, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const date = new Date().toISOString().slice(0, 10);
  a.download = `aregoland-datenexport-${date}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Trigger download of the GDPR export as a JSON file (localStorage only) */
export function downloadGdprExport(): void {
  triggerDownload(collectGdprExport());
}

/** Trigger download of the full GDPR export incl. server-side account data. */
export async function downloadGdprExportFull(identity: UserIdentity | null): Promise<void> {
  triggerDownload(await collectGdprExportFull(identity));
}

// ── ARE-308 Phase 4: GDPR Re-Import ─────────────────────────────────────────

/** Validiert, ob eine JSON-Datei ein gültiger GDPR-Export ist. */
export function validateGdprImport(data: unknown): data is GdprExportResult {
  if (typeof data !== 'object' || data === null) return false;
  const obj = data as Record<string, unknown>;
  if (typeof obj.exportDate !== 'string') return false;
  if (!Array.isArray(obj.categories)) return false;
  return obj.categories.every(
    (c: unknown) => typeof c === 'object' && c !== null && 'category' in c && 'data' in c,
  );
}

/** Mapping GDPR-Kategorien → localStorage-Keys. */
const GDPR_KEY_MAP: Record<string, string[]> = {
  profil: ['aregoland_identity', 'aregoland_profile', 'aregoland_child_profiles'],
  kontakte: ['aregoland_contacts', 'aregoland_contact_status', 'aregoland_blocked', 'aregoland_contact_categories'],
  kalender: ['aregoland_calendar_events'],
  spaces: ['aregoland_spaces', 'aregoland_deleted_spaces', 'aregoland_space_appearance', 'aregoland_space_custom_emojis', 'aregoland_space_image_refs', 'aregoland_space_chats', 'aregoland_space_versions', 'aregoland_official_tiles'],
  chats: ['aregoland_chats'],
  einstellungen: ['aregoland_tabs', 'aregoland_language', 'aregoland_dark_mode', 'aregoland_start_screen', 'aregoland_notifications', 'aregoland_privacy_visibility', 'aregoland_discoverable'],
};

export interface GdprImportResult {
  restoredCategories: string[];
  restoredKeys: number;
  skippedCategories: string[];
}

/**
 * Importiert Daten aus einem GDPR-Export zurück in localStorage.
 * Achtung: Private Keys werden beim Export entfernt — Identität kann
 * nur teilweise wiederhergestellt werden (Aregoland-ID, DisplayName etc.).
 */
export function importGdprExport(data: GdprExportResult): GdprImportResult {
  const restoredCategories: string[] = [];
  const skippedCategories: string[] = [];
  let restoredKeys = 0;

  for (const cat of data.categories) {
    if (typeof cat.data !== 'object' || cat.data === null) {
      skippedCategories.push(cat.category);
      continue;
    }

    const catData = cat.data as Record<string, unknown>;
    const knownKeys = GDPR_KEY_MAP[cat.category];
    let restored = false;

    if (knownKeys) {
      // Bekannte Kategorie: nur erlaubte Keys wiederherstellen
      for (const key of knownKeys) {
        if (key in catData && catData[key] != null) {
          const val = catData[key];
          localStorage.setItem(key, typeof val === 'string' ? val : JSON.stringify(val));
          restoredKeys++;
          restored = true;
        }
      }
    }

    // Prefix-basierte Keys (z.B. aregoland_msg_*)
    if (cat.category === 'chats') {
      for (const [key, val] of Object.entries(catData)) {
        if (key.startsWith('aregoland_msg_') && val != null) {
          localStorage.setItem(key, typeof val === 'string' ? val : JSON.stringify(val));
          restoredKeys++;
          restored = true;
        }
      }
    }

    if (restored) {
      restoredCategories.push(cat.category);
    } else {
      skippedCategories.push(cat.category);
    }
  }

  return { restoredCategories, restoredKeys, skippedCategories };
}

/** Liest und parst eine GDPR-Export JSON-Datei. */
export function readGdprFile(jsonString: string): GdprExportResult | null {
  try {
    const data = JSON.parse(jsonString);
    if (validateGdprImport(data)) return data;
    return null;
  } catch {
    return null;
  }
}

declare const __APP_VERSION__: string;
