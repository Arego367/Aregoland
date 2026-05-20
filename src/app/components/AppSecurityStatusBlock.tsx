/**
 * Sicherheits- und Versions-Statusblock fuer den Ueber-Screen (Aufgabe 1261d).
 *
 * Ersetzt die alte "App-Version"-Box im Aregoland-Official-Raum / Tab "Ueber".
 * Zeigt transparent — ohne Marketing-Sprache — den aktuellen Zustand der
 * Versions- und Sicherheits-Mechanik:
 *   * Channel (Live / Beta)
 *   * Bundle-Hash + Build-Datum
 *   * Bundle-Integritaet (geprueft / nicht erkannt) — aus bundle-integrity
 *   * letzte Version-Sync-Zeit
 *   * Bei Native zusaetzlich: Play-Integrity, Cert-Pinning, Root-Status,
 *     Hardware-Schluessel
 *
 * Kein Auto-Refresh — der Block wird gerendert sobald der Tab geoeffnet
 * wird; der Version-Sync-Hook laeuft schon im Hintergrund via App.tsx und
 * triggert ein Re-Render wenn neue Daten kommen.
 */

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, ShieldCheck, ShieldAlert, Smartphone, Globe, RefreshCw } from "lucide-react";
import { useVersionSync } from "@/app/lib/version-sync";
import { getBundleIntegrityStatus, getLocalBundleCommit } from "@/app/lib/bundle-integrity";
import { getShellInfo } from "@/app/lib/native/bridge";
import { loadIdentity } from "@/app/auth/identity";

declare const __GIT_HASH__: string;
declare const __BUILD_DATE__: string;

export function AppSecurityStatusBlock() {
  const version = useVersionSync();
  const [bundleStatus, setBundleStatus] = useState(getBundleIntegrityStatus());

  // Bundle-Status aktualisiert sich erst nachdem version-sync.applyKnownCommits
  // gerufen wurde. Wir lesen ihn beim Mount + nach jedem Version-Refresh.
  useEffect(() => {
    setBundleStatus(getBundleIntegrityStatus());
  }, [version.serverCommit, version.buildTime]);

  const shellInfo = getShellInfo();
  const identity = loadIdentity();

  const channelLabel = version.channel === "live" ? "Live" : version.channel === "test" ? "Beta" : "—";
  const localCommit = getLocalBundleCommit();
  const localCommitShort = localCommit !== "unknown" ? localCommit.slice(0, 7) : __GIT_HASH__;

  const lastSync = useMemo(() => {
    if (!version.buildTime) return null;
    try {
      const d = new Date(version.buildTime);
      return d.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
    } catch {
      return null;
    }
  }, [version.buildTime]);

  return (
    <div
      className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4 space-y-3"
      aria-label="App-Status und Sicherheits-Übersicht"
    >
      <div className="flex items-center gap-2 mb-1">
        <ShieldCheck size={14} className="text-blue-400" aria-hidden="true" />
        <h4 className="text-sm font-bold">App-Status</h4>
      </div>

      <div className="grid grid-cols-1 gap-2">
        <StatusRow
          icon={<Globe size={12} className="text-blue-300" aria-hidden="true" />}
          label="Channel"
          value={channelLabel}
        />
        <StatusRow
          icon={<RefreshCw size={12} className="text-blue-300" aria-hidden="true" />}
          label="Version"
          value={`${localCommitShort} · ${__BUILD_DATE__}`}
        />
        <StatusRow
          icon={
            bundleStatus === "verified" ? (
              <CheckCircle2 size={12} className="text-emerald-400" aria-hidden="true" />
            ) : (
              <ShieldAlert size={12} className="text-amber-400" aria-hidden="true" />
            )
          }
          label="Bundle-Integrität"
          value={
            bundleStatus === "verified"
              ? "geprüft"
              : bundleStatus === "pending"
                ? "wird geprüft …"
                : "nicht erkannt"
          }
          valueTone={bundleStatus === "verified" ? "ok" : bundleStatus === "pending" ? "neutral" : "warn"}
        />
        {lastSync && (
          <StatusRow
            icon={<RefreshCw size={12} className="text-blue-300" aria-hidden="true" />}
            label="Server zuletzt aktualisiert"
            value={lastSync}
          />
        )}

        {bundleStatus === "unknown" && (
          <div
            className="bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 mt-2 text-[11px] text-amber-200 leading-relaxed"
            role="status"
          >
            Diese Version ist nicht von Aregoland signiert. Wenn du sie aus dem Browser auf{" "}
            <strong>app.aregoland.eu</strong> oder aus dem Play Store bekommen hast, ist alles in Ordnung — sonst
            besser neu laden.
          </div>
        )}

        {shellInfo && (
          <>
            <div className="border-t border-gray-700/50 my-1" />
            <div className="flex items-center gap-2 mt-1">
              <Smartphone size={12} className="text-purple-300" aria-hidden="true" />
              <span className="text-[11px] text-gray-400 uppercase tracking-wider">Native-Schutz</span>
            </div>

            <StatusRow
              icon={
                shellInfo.rootDetected ? (
                  <ShieldAlert size={12} className="text-red-400" aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={12} className="text-emerald-400" aria-hidden="true" />
                )
              }
              label="Root-Schutz"
              value={shellInfo.rootDetected ? "Root erkannt" : "Gerät sauber"}
              valueTone={shellInfo.rootDetected ? "warn" : "ok"}
            />
            <StatusRow
              icon={
                shellInfo.certPinning ? (
                  <CheckCircle2 size={12} className="text-emerald-400" aria-hidden="true" />
                ) : (
                  <ShieldAlert size={12} className="text-amber-400" aria-hidden="true" />
                )
              }
              label="Cert-Pinning"
              value={shellInfo.certPinning ? "aktiv" : "nicht aktiv"}
              valueTone={shellInfo.certPinning ? "ok" : "warn"}
            />
            <StatusRow
              icon={
                shellInfo.playIntegrityAvailable ? (
                  <CheckCircle2 size={12} className="text-emerald-400" aria-hidden="true" />
                ) : (
                  <ShieldAlert size={12} className="text-amber-400" aria-hidden="true" />
                )
              }
              label="Play-Integrity"
              value={shellInfo.playIntegrityAvailable ? "verfügbar" : "nicht verfügbar"}
              valueTone={shellInfo.playIntegrityAvailable ? "ok" : "warn"}
            />
            <StatusRow
              icon={
                shellInfo.hardwareKeystore ? (
                  <CheckCircle2 size={12} className="text-emerald-400" aria-hidden="true" />
                ) : (
                  <ShieldAlert size={12} className="text-amber-400" aria-hidden="true" />
                )
              }
              label="Hardware-Schlüssel"
              value={
                identity?.keyMaterial === "hardware-android"
                  ? `Android-Keystore · ${(identity.hardwareSecurityLevel || "unknown").toUpperCase()}`
                  : shellInfo.hardwareKeystore
                    ? "verfügbar"
                    : "nicht verfügbar"
              }
              valueTone={shellInfo.hardwareKeystore ? "ok" : "warn"}
            />
          </>
        )}
      </div>
    </div>
  );
}

interface StatusRowProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  valueTone?: "ok" | "warn" | "neutral";
}

function StatusRow({ icon, label, value, valueTone = "neutral" }: StatusRowProps) {
  const tone =
    valueTone === "ok" ? "text-emerald-300" : valueTone === "warn" ? "text-amber-300" : "text-gray-200";
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="flex items-center gap-2 text-gray-400 shrink-0">
        {icon}
        {label}
      </span>
      <span className={`font-medium text-right break-all ${tone}`}>{value}</span>
    </div>
  );
}
