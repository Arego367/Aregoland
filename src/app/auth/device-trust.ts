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
import { writeLocal } from "@/app/lib/local-store";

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
    writeLocal(TRUST_KEY, next);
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
 * KERN des EUDI-Siegels — DER Wallet-Tausch-Punkt (717 Welle C).
 *
 * TESTPHASE (bis ~2027): Der Nachweis ist der lokal vorliegende EUDI-Hash
 * (per E2E-Kopplungs-Umschlag mitgereist bzw. beim Onboarding gesetzt) plus die
 * Geräte-Signatur `<id>device_confirm<hash><ts>` — der Server prüft, dass das
 * Gerät unter genau diesem Hash verknüpft ist UND den privaten Schlüssel besitzt.
 *
 * LIVE-GANG: Genau HIER ersetzt die echte EUDI-Wallet-Challenge den Hash —
 * das Wallet liefert den verbürgten Nachweis, Endpunkt-Form
 * (`POST /identity/confirm-device`) und das `eudi_verified`-Tor bleiben gleich.
 * Es gibt bewusst KEINE zweite Bestätigungs-Stelle im Code.
 */
async function submitDeviceConfirmation(): Promise<ConfirmDeviceResult> {
  const identity = loadIdentity();
  const eudi = getEudiHash();
  if (!identity || !eudi) return { ok: false, error: 'no_identity' };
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

/**
 * Ein-Tipp-Siegel (717 Welle C): bestätigt DIESES Gerät mit dem lokal
 * vorliegenden EUDI-Nachweis — der Hash ist per QR-Kopplung E2E mitgereist,
 * kein Einfügen von Hand. Standard-Weg nach der Kopplung (Tür C) und im
 * `DeviceConfirmBanner`. `false`, wenn (theoretisch) kein Nachweis lokal liegt
 * — dann bleibt der Einfüge-Fallback ({@link confirmThisDevice}).
 */
export function hasLocalEudiProof(): boolean {
  return !!getEudiHash();
}

export async function confirmThisDeviceWithLocalProof(): Promise<ConfirmDeviceResult> {
  if (!hasLocalEudiProof()) return { ok: false, error: 'no_local_proof' };
  return submitDeviceConfirmation();
}

/**
 * Einfüge-Fallback: Der Nutzer koppelt seinen EUDI-Hash von Hand ein — für ein
 * Gerät, das den Hash nicht mitbekommen hat. Der eingefügte Wert muss exakt dem
 * lokal hinterlegten Konto-Anker entsprechen (sonst `hash_mismatch`).
 */
export async function confirmThisDevice(pastedHash: string): Promise<ConfirmDeviceResult> {
  const eudi = getEudiHash();
  if (!eudi) return { ok: false, error: 'no_identity' };
  if (pastedHash.trim() !== eudi) return { ok: false, error: 'hash_mismatch' };
  return submitDeviceConfirmation();
}
