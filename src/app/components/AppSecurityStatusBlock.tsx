/**
 * Security and version status block for the About screen (task 1261d).
 *
 * Replaces the old "App version" box in the Aregoland Official space, tab
 * "About". Shows plainly — without marketing language — the current state of
 * the version and security mechanics:
 *   * channel (Live / Beta)
 *   * app state (commit) + build date
 *   * build ID (known / not recognized) — from bundle-integrity. It says only
 *     that this build's commit is on the server's list of our builds, not that
 *     the delivered files are unchanged; hence no "integrity" wording (1396e, S7).
 *     Whether the content matches is checked from outside (card 2.9.4).
 *   * last version sync time
 *   * on native additionally: Play Integrity, cert pinning, root status,
 *     hardware key
 *
 * No auto-refresh — the block renders as soon as the tab opens; the version
 * sync hook already runs in the background via App.tsx and triggers a
 * re-render when new data arrives.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { serverHost } from "@/app/lib/server-base";
import { CheckCircle2, ShieldCheck, ShieldAlert, Smartphone, Globe, RefreshCw, Package } from "lucide-react";
import { useVersionSync } from "@/app/lib/version-sync";
import { formatDateTime } from "@/app/lib/clock-format";
import { getBundleIntegrityStatus, getLocalBundleCommit } from "@/app/lib/bundle-integrity";
import { getShellInfo } from "@/app/lib/native/bridge";
import { getEditionInfo, formatEdition } from "@/app/lib/edition-version";
import { loadIdentity } from "@/app/auth/identity";
import { deviceKeyProtection, isChipProtection } from "@/app/auth/device-key-protection";
import LiveRegion from "./LiveRegion";

declare const __GIT_HASH__: string;
declare const __BUILD_DATE__: string;

export function AppSecurityStatusBlock() {
  const { t } = useTranslation();
  const version = useVersionSync();
  const [bundleStatus, setBundleStatus] = useState(getBundleIntegrityStatus());

  // Bundle-Status aktualisiert sich erst nachdem version-sync.applyKnownCommits
  // gerufen wurde. Wir lesen ihn beim Mount + nach jedem Version-Refresh.
  useEffect(() => {
    setBundleStatus(getBundleIntegrityStatus());
  }, [version.serverCommit, version.buildTime]);

  // Fassung der Hülle (Deckblatt 1003). Muss gefragt werden — auf dem PC liegt
  // die Zahl in der Hülle, nicht im Bündel. Im Browser/PWA kommt null zurück
  // und die Zeile bleibt weg. `alive` gegen ein setState nach dem Unmount.
  const [edition, setEdition] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getEditionInfo()
      .then((info) => { if (alive && info) setEdition(formatEdition(info)); })
      .catch(() => { /* keine Hülle erreichbar → Zeile bleibt weg */ });
    return () => { alive = false; };
  }, []);

  const shellInfo = getShellInfo();
  const identity = loadIdentity();
  // A Keystore key counts as good only where the chip is confirmed (STRONGBOX/
  // TEE) — a reported SOFTWARE level must not show green (S6).
  const hardwareKeyOk = identity?.keyMaterial === "hardware-android"
    ? isChipProtection(deviceKeyProtection(identity, true))
    : !!shellInfo?.hardwareKeystore;

  const channelLabel = version.channel === "live" ? "Live" : version.channel === "test" ? "Beta" : "—";
  const localCommit = getLocalBundleCommit();
  const localCommitShort = localCommit !== "unknown" ? localCommit.slice(0, 7) : __GIT_HASH__;

  // Formatted on every render (cheap): the app locale is read inside
  // `formatDateTime`, so a language switch shows at once without a memo key.
  const lastSync = (() => {
    if (!version.buildTime) return null;
    try {
      return formatDateTime(version.buildTime, { dateStyle: "short", timeStyle: "short" });
    } catch {
      return null;
    }
  })();

  return (
    <div
      className="bg-surface border border-line rounded-xl p-4 space-y-3"
      // 1135: `role` dazu — ein `aria-label` an einem rollenlosen `div` wird von
      // der Sprachausgabe verworfen, der Block hatte seinen Namen also nur auf
      // dem Papier (R5).
      role="group"
      aria-label={t("spaces.officialStatusAria")}
    >
      <div className="flex items-center gap-2 mb-1">
        <ShieldCheck size={14} className="text-accent" aria-hidden="true" />
        <h4 className="text-sm font-bold">{t("spaces.officialStatusHeading")}</h4>
      </div>

      <div className="grid grid-cols-1 gap-2">
        <StatusRow
          icon={<Globe size={12} className="text-accent" aria-hidden="true" />}
          label={t("spaces.officialStatusChannel")}
          value={channelLabel}
        />
        {/* Zwei Zahlen, weil sie zwei verschiedene Dinge sind (Deckblatt 1003):
            Der STAND DER APP ist in allen Fassungen derselbe — es ist derselbe
            Code, und er aktualisiert sich selbst. Die FASSUNG kommt aus dem
            Store und zählt pro System für sich. Ohne beide wäre bei der
            Fehlersuche nicht mehr erkennbar, wer welchen Funktionsstand hat. */}
        <StatusRow
          icon={<RefreshCw size={12} className="text-accent" aria-hidden="true" />}
          label={t("spaces.officialStatusAppState")}
          value={`${localCommitShort} · ${__BUILD_DATE__}`}
        />
        {edition && (
          <StatusRow
            icon={<Package size={12} className="text-accent" aria-hidden="true" />}
            label={t("spaces.officialStatusEdition")}
            value={edition}
          />
        )}
        <StatusRow
          icon={
            bundleStatus === "verified" ? (
              <CheckCircle2 size={12} className="text-accent" aria-hidden="true" />
            ) : (
              <ShieldAlert size={12} className="text-warning" aria-hidden="true" />
            )
          }
          label={t("spaces.officialStatusBuildId")}
          value={
            bundleStatus === "verified"
              ? t("spaces.officialStatusBuildIdKnown")
              : bundleStatus === "pending"
                ? t("spaces.officialStatusBundlePending")
                : t("spaces.officialStatusBundleUnknown")
          }
          valueTone={bundleStatus === "verified" ? "ok" : bundleStatus === "pending" ? "neutral" : "warn"}
        />
        {lastSync && (
          <StatusRow
            icon={<RefreshCw size={12} className="text-accent" aria-hidden="true" />}
            label={t("spaces.officialStatusLastSync")}
            value={lastSync}
          />
        )}

        {/* Ansage-Bereich steht vorher schon da (0.1.64): der Bündel-Status springt nach
            dem Versions-Abgleich um — sonst bliebe der Hinweis beim Erscheinen stumm. */}
        <LiveRegion tone="polite">
          {bundleStatus === "unknown" && (
            <div className="bg-warning-soft border border-warning/30 rounded-lg px-3 py-2 mt-2 text-[11px] text-warning leading-relaxed">
              {/* 1420v: Der Host stand hier fest auf `app.aregoland.eu`. Seit alle
                  drei App-Adressen die App selbst ausliefern, wäre das für jeden
                  Zweiten die FALSCHE Adresse — der Satz sagt „wenn du sie von
                  dort hast, ist alles in Ordnung", und ein Sicherheits-Satz, der
                  die falsche Herkunft nennt, ist schlimmer als keiner (**S7**).
                  `serverHost()` nennt den Ort, von dem diese App wirklich kommt:
                  im Browser den eigenen Ursprung, in der eingebetteten Hülle
                  weiterhin `app.aregoland.eu`. */}
              {t("spaces.officialStatusBuildUnknownHint", { domain: serverHost() })}
            </div>
          )}
        </LiveRegion>

        {shellInfo && (
          <>
            <div className="border-t border-line my-1" />
            <div className="flex items-center gap-2 mt-1">
              <Smartphone size={12} className="text-icon-violet" aria-hidden="true" />
              <span className="text-[11px] text-fg-muted uppercase tracking-wider">{t("spaces.officialStatusNativeProtection")}</span>
            </div>

            <StatusRow
              icon={
                shellInfo.rootDetected ? (
                  <ShieldAlert size={12} className="text-danger" aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={12} className="text-accent" aria-hidden="true" />
                )
              }
              label={t("spaces.officialStatusRoot")}
              value={shellInfo.rootDetected ? t("spaces.officialStatusRootDetected") : t("spaces.officialStatusRootClean")}
              valueTone={shellInfo.rootDetected ? "warn" : "ok"}
            />
            <StatusRow
              icon={
                shellInfo.certPinning ? (
                  <CheckCircle2 size={12} className="text-accent" aria-hidden="true" />
                ) : (
                  <ShieldAlert size={12} className="text-warning" aria-hidden="true" />
                )
              }
              label={t("spaces.officialStatusCertPinning")}
              value={shellInfo.certPinning ? t("spaces.officialStatusActive") : t("spaces.officialStatusInactive")}
              valueTone={shellInfo.certPinning ? "ok" : "warn"}
            />
            <StatusRow
              icon={
                shellInfo.playIntegrityAvailable ? (
                  <CheckCircle2 size={12} className="text-accent" aria-hidden="true" />
                ) : (
                  <ShieldAlert size={12} className="text-warning" aria-hidden="true" />
                )
              }
              label={t("spaces.officialStatusPlayIntegrity")}
              value={shellInfo.playIntegrityAvailable ? t("spaces.officialStatusAvailable") : t("spaces.officialStatusUnavailable")}
              valueTone={shellInfo.playIntegrityAvailable ? "ok" : "warn"}
            />
            <StatusRow
              icon={
                hardwareKeyOk ? (
                  <CheckCircle2 size={12} className="text-accent" aria-hidden="true" />
                ) : (
                  <ShieldAlert size={12} className="text-warning" aria-hidden="true" />
                )
              }
              label={t("spaces.officialStatusHardwareKey")}
              value={
                identity?.keyMaterial === "hardware-android"
                  ? t("spaces.officialStatusAndroidKeystore", { level: (identity.hardwareSecurityLevel || "unknown").toUpperCase() })
                  : shellInfo.hardwareKeystore
                    ? t("spaces.officialStatusAvailable")
                    : t("spaces.officialStatusUnavailable")
              }
              valueTone={hardwareKeyOk ? "ok" : "warn"}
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
    valueTone === "ok" ? "text-accent" : valueTone === "warn" ? "text-warning" : "text-fg-muted";
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="flex items-center gap-2 text-fg-muted shrink-0">
        {icon}
        {label}
      </span>
      <span className={`font-medium text-end break-all ${tone}`}>{value}</span>
    </div>
  );
}
