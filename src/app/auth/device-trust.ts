// Aufgabe 593a: Geräte-Vertrauensmodell (Client-Seite).
//
// Jedes Gerät hat einen Status „EUDI-bestätigt: ja/nein". Ein neu hinzugefügtes
// Gerät kann normal arbeiten (chatten, anrufen, posten), aber KRITISCHE Aktionen
// (Konto löschen, Geräte entfernen, Profil abspalten, Verwalter-Beziehung ändern,
// weitere Geräte hinzufügen, Geld) sind gesperrt, bis es sich einmal per EUDI
// ausweist. Server ist die Wahrheitsquelle (eudi_verified in eudi_identity_link)
// und setzt jede kritische Server-Aktion durch; dieser lokale Cache treibt nur die
// UI (sofortige Sperre/Freigabe ohne Server-Roundtrip pro Render).
//
// Reconciliation: App.tsx spiegelt bei jedem /whoami den Server-Status hierher.
// Default ist „bestätigt" (true), damit Bestands-/Single-Device-Konten nie kurz
// fälschlich gesperrt aufblitzen — der Server grandfathert sie ebenso (Backfill).
// Ein neu angehängtes Gerät setzt den Cache beim Verknüpfen sofort auf false.

import { useEffect, useState } from 'react';
import { loadIdentity, getEudiHash, signDeviceConfirm } from '@/app/auth/identity';

const TRUST_KEY = 'aregoland_device_trusted';
const EVENT = 'aregoland-device-trust-changed';

/** Darf dieses Gerät kritische Aktionen ausführen? (lokaler Cache, Default true) */
export function getDeviceTrust(): boolean {
  try {
    const v = localStorage.getItem(TRUST_KEY);
    return v === null ? true : v === 'true';
  } catch {
    return true;
  }
}

/** Spiegelt den Vertrauensstatus lokal und benachrichtigt die UI-Hooks. */
export function setDeviceTrust(trusted: boolean): void {
  try {
    const next = trusted ? 'true' : 'false';
    if (localStorage.getItem(TRUST_KEY) === next) return;
    localStorage.setItem(TRUST_KEY, next);
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* localStorage nicht verfügbar — Gate fällt auf Default true zurück */
  }
}

/** React-Hook: reagiert auf Trust-Änderungen (eigener Event + storage-Event). */
export function useDeviceTrust(): boolean {
  const [trusted, setTrusted] = useState<boolean>(() => getDeviceTrust());
  useEffect(() => {
    const update = () => setTrusted(getDeviceTrust());
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return trusted;
}

export type ConfirmDeviceResult = { ok: true } | { ok: false; error: string };

/**
 * Bestätigt DIESES Gerät per EUDI. Testphase: der Nutzer koppelt seinen eigenen
 * EUDI-Hash ein — er muss exakt dem lokal hinterlegten Konto-Anker entsprechen.
 * Zusätzlich signiert das Gerät den Nachweis mit seinem privaten Schlüssel; der
 * Server hebt eudi_verified erst nach beidem an. Bei Erfolg wird der lokale Cache
 * sofort auf „bestätigt" gesetzt.
 */
export async function confirmThisDevice(pastedHash: string): Promise<ConfirmDeviceResult> {
  const identity = loadIdentity();
  const eudi = getEudiHash();
  if (!identity || !eudi) return { ok: false, error: 'no_identity' };
  if (pastedHash.trim() !== eudi) return { ok: false, error: 'hash_mismatch' };
  let signature: string;
  let timestamp: string;
  try {
    ({ signature, timestamp } = await signDeviceConfirm(identity, eudi));
  } catch (err) {
    return { ok: false, error: `sign_failed:${(err as Error).message}` };
  }
  try {
    const resp = await fetch('/identity/confirm-device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: identity.deviceId,
        eudi_hash: eudi,
        signature,
        timestamp,
        public_key_jwk: identity.publicKeyJwk,
      }),
    });
    if (!resp.ok) {
      let error = `http_${resp.status}`;
      try { const d = await resp.json(); if (d?.error) error = d.error; } catch { /* kein JSON */ }
      return { ok: false, error };
    }
    setDeviceTrust(true);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `network:${(err as Error).message}` };
  }
}
