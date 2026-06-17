/**
 * Eigenes Profil — Device-Sync (Aufgabe 483).
 *
 * Verteilt das Profil des Konto-Inhabers (Name, Avatar, Status, Spitzname,
 * Adressen, Kontaktdaten, soziale Links — `aregoland_profile` plus `displayName`
 * aus `aregoland_identity`) Ende-zu-Ende zwischen den eigenen verknüpften Geräten
 * desselben EUDI-Hash über den `device-sync.ts`-Kanal. Vorher lag das Profil NUR
 * lokal: eine Namens-/Bild-Änderung auf dem PC landete nie auf dem Handy, obwohl
 * die Geräte verknüpft sind (Bug-Befund Aras).
 *
 * Konfliktauflösung: Last-Write-Wins über einen EIGENEN Zeitstempel
 * (`aregoland_own_profile_sync_at`), bewusst getrennt vom Kontakt-Teilen-
 * Zeitstempel (`aregoland_profile_updated_at`, shared-contact-profiles.ts): das
 * Anwenden eines empfangenen Profils feuert `aregoland-profile-updated`, was den
 * Kontakt-Zeitstempel anhebt — würde derselbe Schlüssel die Device-Sync-LWW
 * tragen, ginge der empfangene Stand-Zeitpunkt verloren. Der Zeitstempel ist
 * der echte ÄNDERUNGS-Zeitpunkt (wann zuletzt wirklich geändert), nie der
 * Abgleich-/Initialisierungs-Zeitpunkt; fehlt er auf einem unveränderten
 * Bestandsgerät, gilt Epoche, damit die echte Änderung gewinnt (siehe
 * {@link readSyncAt}).
 *
 * Schreibseite: {@link broadcastOwnProfile} — aufgerufen aus
 * ProfileScreen.handleSave NACH dem lokalen Speichern. Hebt den Zeitstempel auf
 * „jetzt" und broadcastet.
 *
 * Empfangsseite: `own_profile_upsert/_snapshot` mergen via LWW, schreiben lokal
 * und feuern `aregoland-profile-updated` (UI-Refresh + Kontakt-Fan-out). KEIN
 * Re-Broadcast → keine Schleife. Auf `request_snapshot` antwortet jedes Gerät
 * mit dem aktuellen Profil-Stand.
 */

import { getDeviceSync, type DeviceSyncEvent, type OwnProfileSync } from "@/app/lib/device-sync";

const PROFILE_KEY = "aregoland_profile";
const IDENTITY_KEY = "aregoland_identity";
const SYNC_AT_KEY = "aregoland_own_profile_sync_at";

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * LWW-Zeitstempel des eigenen Profils = wann das Profil ZULETZT WIRKLICH GEÄNDERT
 * wurde (gesetzt von {@link broadcastOwnProfile} bzw. {@link applyIncoming}), NICHT
 * wann zuletzt abgeglichen/initialisiert wurde. Fehlt der Stempel — Bestandsgerät
 * vor diesem Feature, das seither nichts geändert hat —, ist der echte Änderungs-
 * Zeitpunkt UNBEKANNT und die Rückgabe ist `""` (= Epoche). So gewinnt jede
 * eingehende echte Änderung, statt fälschlich als veraltet abgewiesen zu werden.
 *
 * BEWUSST kein Fabrizieren von „jetzt" beim ersten Lesen (Aufgabe 483, Ursache B):
 * das hob den Stempel eines unveränderten Bestandsgeräts auf den Abgleich-Zeitpunkt
 * an, ließ es seinen alten Stand für neuer halten und verwarf die echte Änderung
 * vom anderen Gerät. Genau Aras' Punkt: „wann geändert, nicht wann aktualisiert".
 */
function readSyncAt(): string {
  return localStorage.getItem(SYNC_AT_KEY) ?? "";
}

function setSyncAt(ts: string): void {
  localStorage.setItem(SYNC_AT_KEY, ts);
}

/** Baut den vollständigen Profil-Payload aus dem lokalen Speicher. */
function loadOwnProfile(): OwnProfileSync | null {
  let p: Record<string, unknown> | null;
  try { p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null"); } catch { p = null; }
  if (!p || typeof p !== "object") return null;

  let displayName = "";
  try {
    const id = JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "{}");
    if (typeof id.displayName === "string") displayName = id.displayName;
  } catch { /* ignore */ }

  return {
    firstName: typeof p.firstName === "string" ? p.firstName : "",
    lastName: typeof p.lastName === "string" ? p.lastName : "",
    nickname: typeof p.nickname === "string" ? p.nickname : "",
    status: typeof p.status === "string" ? p.status : "",
    socialLinks: Array.isArray(p.socialLinks) ? (p.socialLinks as OwnProfileSync["socialLinks"]) : [],
    addresses: Array.isArray(p.addresses) ? (p.addresses as OwnProfileSync["addresses"]) : [],
    contactEntries: Array.isArray(p.contactEntries) ? (p.contactEntries as OwnProfileSync["contactEntries"]) : [],
    avatarBase64: typeof p.avatarBase64 === "string" ? p.avatarBase64 : null,
    displayName,
  };
}

/**
 * Wendet ein empfangenes Profil per LWW an. Gibt `true` zurück, wenn geschrieben
 * wurde (neuer als der lokale Stand). Kerndaten zuerst OHNE Avatar — ein zu
 * großes Avatar-Base64 darf bei Quota-Knappheit nicht Name/Status mitreißen
 * (gleiche Härtung wie saveSharedContactProfile).
 */
function applyIncoming(profile: OwnProfileSync, updatedAt: string): boolean {
  if (!updatedAt) return false;
  const cur = readSyncAt();
  if (cur && Date.parse(cur) >= Date.parse(updatedAt)) return false;

  const { avatarBase64, displayName, ...core } = profile;
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...core, avatarBase64: null }));
  } catch { return false; }
  if (avatarBase64) {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...core, avatarBase64 })); }
    catch { /* Avatar zu groß — Kerndaten bleiben erhalten */ }
  }

  // displayName in der Identität nachziehen (wirkt auf QR-Code + Kontaktkarte).
  if (displayName) {
    try {
      const id = JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "{}");
      if (id && typeof id === "object") {
        localStorage.setItem(IDENTITY_KEY, JSON.stringify({ ...id, displayName }));
      }
    } catch { /* ignore */ }
  }

  setSyncAt(updatedAt);
  window.dispatchEvent(new Event("aregoland-profile-updated"));
  return true;
}

// ── Schreibseite (lokale Profil-Änderung → broadcasten) ──────────────────────

/**
 * Broadcastet das aktuelle eigene Profil an die eigenen verknüpften Geräte.
 * Aufgerufen aus ProfileScreen.handleSave NACH dem lokalen Speichern.
 */
export function broadcastOwnProfile(): void {
  const profile = loadOwnProfile();
  if (!profile) return;
  const updatedAt = nowIso();
  setSyncAt(updatedAt);
  getDeviceSync()
    .broadcast({ type: "own_profile_upsert", profile, updatedAt, ts: updatedAt })
    .catch(() => {});
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ─────────

let ownProfileSyncWired = false;

export function initOwnProfileSync(): void {
  if (ownProfileSyncWired) return;
  ownProfileSyncWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event: DeviceSyncEvent) => {
    switch (event.type) {
      case "own_profile_upsert":
      case "own_profile_snapshot": {
        applyIncoming(event.profile, event.updatedAt);
        break;
      }
      case "request_snapshot": {
        const profile = loadOwnProfile();
        if (profile) {
          sync.broadcast({
            type: "own_profile_snapshot",
            profile,
            updatedAt: readSyncAt(),
            ts: nowIso(),
          }).catch(() => {});
        }
        break;
      }
    }
  });
}
