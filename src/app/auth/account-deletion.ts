// Aufgabe 1137a: endgültige Konto-Löschung — Server-Cleanup + Lokal-Wipe.
//
// Wird sowohl vom manuellen Reset (Settings → Gefahrenzone) als auch vom
// Auto-Reset-Pfad (Server-Antwort 410 / WS account_deleted / auth_error
// account_deleted) genutzt. Der Server-Cleanup ist Voraussetzung für den
// manuellen Reset; beim Auto-Reset hat der Server schon gelöscht, dort wird
// nur noch lokal gewipt.

import { loadIdentity, getSigningKey } from '@/app/auth/identity';
import { signData } from '@/app/auth/crypto';

export type DeleteAccountResult =
  | { ok: true; deletedCount: number }
  | { ok: false; error: string };

// Signiert mit dem privaten Schlüssel der eigenen Aregoland-ID und ruft
// POST /account/delete auf. Der Server räumt dann alle Aregoland-IDs unter
// dem gemeinsamen EUDI-Hash (oder nur die eine ID, wenn kein EUDI verknüpft).
export async function deleteAccountOnServer(): Promise<DeleteAccountResult> {
  const identity = loadIdentity();
  if (!identity) return { ok: false, error: 'no_identity' };
  const timestamp = new Date().toISOString();
  const dataToSign = identity.aregolandId + 'delete-account' + timestamp;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), dataToSign);
  } catch (err) {
    return { ok: false, error: `sign_failed:${(err as Error).message}` };
  }
  // Aufgabe 1213: Pre-Key-Bundle deterministisch vor /account/delete löschen.
  // Best-Effort — Fehler hier kippen den Account-Reset nicht; der Server-
  // /account/delete-Cascade räumt das Bundle ohnehin mit weg.
  try {
    const { deletePreKeyBundleFromServer } = await import('@/app/lib/signal/key-manager');
    const baseUrl = (import.meta as any).env?.VITE_SIGNALING_URL_HTTP ?? '';
    await deletePreKeyBundleFromServer(identity.aregolandId, getSigningKey(identity), baseUrl, identity.publicKeyJwk);
  } catch {}
  try {
    const resp = await fetch('/account/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aregoland_id: identity.aregolandId,
        signature,
        timestamp,
      }),
    });
    if (!resp.ok) {
      let error = `http_${resp.status}`;
      try { const data = await resp.json(); if (data?.error) error = data.error; } catch {}
      return { ok: false, error };
    }
    const data = await resp.json();
    return { ok: true, deletedCount: data?.deleted_count ?? 0 };
  } catch (err) {
    return { ok: false, error: `network:${(err as Error).message}` };
  }
}

// Vollständiger lokaler Wipe: alle aregoland_*-localStorage-Keys (inkl.
// Multi-Profil-Namespaces), sessionStorage, IndexedDB-Datenbanken und
// Service-Worker-Caches. Identisch mit dem heutigen onResetAccount-Handler
// in App.tsx, jetzt zentralisiert für Wiederverwendung im Auto-Reset.
export async function wipeLocalAccount(): Promise<void> {
  try { localStorage.clear(); } catch {}
  try { sessionStorage.clear(); } catch {}
  try {
    if (indexedDB.databases) {
      const dbs = await indexedDB.databases();
      for (const db of dbs) {
        if (db.name) {
          try { indexedDB.deleteDatabase(db.name); } catch {}
        }
      }
    }
  } catch {}
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      for (const name of names) {
        try { await caches.delete(name); } catch {}
      }
    }
  } catch {}
}

// Aufgabe 1137b: „Lokal löschen" — leert App-Cache und alle Konto-Daten,
// behält aber Auth-Material (Aregoland-ID + Schlüssel + EUDI-Hash) und
// UI-Settings (Sprache, Dunkelmodus). Nach `location.reload()` startet die
// App direkt ins Dashboard (Identity-Guard hat eine intakte Identity vor sich)
// und die normalen Sync-Pfade (Heartbeat, /whoami, /directory, Device-Sync,
// Contact-Sync, Calendar-Sync, Tasks-Sync, Auto-Backup-Pull) füllen die
// leere App wieder — wie nach einer längeren Offline-Phase. Bewusst kein
// Welcome-Override-Schritt (CEO 1137b Variante A): „nur Cache leeren"-User
// erwartet sein Dashboard, kein Wiederherstellungs-Dialog.
//
// Push-Subscription bleibt unverändert: Aregoland nutzt aktuell keine
// PushSubscription (kein pushManager.subscribe-Call im Code-Stand). Sobald
// eine echte Web-Push-Anbindung dazukommt, lebt deren Subscription-Endpoint
// im Service-Worker — IndexedDB-Wipe lässt den SW selbst intakt, nur dessen
// Cache-Storage wird geleert.
const LOCAL_DELETE_PRESERVED_KEYS = [
  'aregoland_identity',
  'aregoland_eudi_hash',
  'aregoland_pending_attestation',
  'aregoland_language',
  'aregoland_dark_mode',
] as const;

// Schlüssel-Präfixe, deren komplette Familie erhalten bleibt — UI-Vorlieben mit
// pro-Identität-Suffix, die es nur lokal gibt (kein Server-Sync). Die
// Wetter-Ansicht-Konfiguration (`aregoland.weather.view.v1.<id>`) zählt wie
// Sprache/Dunkelmodus zu den bewusst behaltenen UI-Einstellungen — ginge sie
// beim „Lokal löschen" verloren, käme sie mangels Sync nie zurück (Audit
// 109/3.12).
const LOCAL_DELETE_PRESERVED_PREFIXES = ['aregoland.weather.view.v1.'] as const;

export async function wipeLocalCacheKeepIdentity(): Promise<void> {
  try {
    const preserved: Record<string, string> = {};
    for (const k of LOCAL_DELETE_PRESERVED_KEYS) {
      const v = localStorage.getItem(k);
      if (v !== null) preserved[k] = v;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && LOCAL_DELETE_PRESERVED_PREFIXES.some((p) => k.startsWith(p))) {
        const v = localStorage.getItem(k);
        if (v !== null) preserved[k] = v;
      }
    }
    localStorage.clear();
    for (const [k, v] of Object.entries(preserved)) {
      localStorage.setItem(k, v);
    }
  } catch {}
  try { sessionStorage.clear(); } catch {}
  try {
    if (indexedDB.databases) {
      const dbs = await indexedDB.databases();
      for (const db of dbs) {
        if (db.name) {
          try { indexedDB.deleteDatabase(db.name); } catch {}
        }
      }
    }
  } catch {}
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      for (const name of names) {
        try { await caches.delete(name); } catch {}
      }
    }
  } catch {}
}
