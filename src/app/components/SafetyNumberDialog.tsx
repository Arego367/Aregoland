import { CenteredDialog, DialogTitle, DialogDescription } from "@/app/components/ui/AppDialog";
import { ShieldCheck, ShieldAlert, ShieldQuestion, Camera, Check, X, RotateCcw, Loader2 } from "lucide-react";
import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import QRCode from "react-qr-code";
import { Html5Qrcode } from "html5-qrcode";
import Button from "@/app/components/Button";
import { loadIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import {
  computeSafetyNumber,
  formatSafetyNumber,
  encodeSafetyNumberQr,
  parseSafetyNumberQr,
} from "@/app/lib/safety-number";
import {
  getContactVerification,
  setContactVerified,
  clearContactVerification,
} from "@/app/lib/contact-verification";

type Status = "loading" | "unverified" | "verified" | "changed";

interface SafetyNumberDialogProps {
  open: boolean;
  onClose: () => void;
  contactName: string;
  contactDeviceId: string;
  /** Wird gerufen, wenn sich der Verifikations-Status geändert hat (Badge auffrischen). */
  onStatusChange?: () => void;
}

const SCAN_REGION_ID = "safety-number-scan-region";

/**
 * Sicherheitsnummern-Dialog (Aufgabe 382). Zeigt die aus beiden Identitäts-
 * Schlüsseln abgeleitete gemeinsame Zahlenkette + QR-Code, lässt sie persönlich
 * scannen oder am Telefon vorlesen/abgleichen und markiert den Kontakt bei
 * Übereinstimmung als geprüft. Ändert sich der Schlüssel der Gegenseite, weicht
 * die neu berechnete Nummer ab und der Status wird sichtbar zurückgesetzt.
 */
export function SafetyNumberDialog({
  open,
  onClose,
  contactName,
  contactDeviceId,
  onStatusChange,
}: SafetyNumberDialogProps) {
  const { t } = useTranslation();
  const [sn, setSn] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [mode, setMode] = useState<"view" | "scan">("view");
  const [scanError, setScanError] = useState("");
  const [scanMismatch, setScanMismatch] = useState(false);
  const [justVerified, setJustVerified] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);

  // Sicherheitsnummer berechnen + gespeicherten Status auswerten, sobald der
  // Dialog geöffnet wird. Schlüssel-Änderung der Gegenseite → Status "changed".
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setStatus("loading");
    setSn(null);
    setScanError("");
    setScanMismatch(false);
    setJustVerified(false);
    setMode("view");
    const identity = loadIdentity();
    // Schlüssel der Gegenseite anhand der stabilen Geräte-ID frisch laden — so
    // hängt der Effekt nur an String-Werten und wird nicht durch wechselnde
    // Objekt-Identität eines Props bei jedem Eltern-Render neu ausgelöst.
    const peerKey = loadContacts().find((c) => c.deviceId === contactDeviceId)?.publicKeyJwk;
    if (!identity?.publicKeyJwk || !peerKey) {
      setStatus("unverified");
      return;
    }
    computeSafetyNumber(identity.publicKeyJwk, peerKey)
      .then((computed) => {
        if (cancelled) return;
        setSn(computed);
        const record = getContactVerification(contactDeviceId);
        if (!record) setStatus("unverified");
        else if (record.sn === computed) setStatus("verified");
        else setStatus("changed");
      })
      .catch(() => {
        if (!cancelled) setStatus("unverified");
      });
    return () => {
      cancelled = true;
    };
  }, [open, contactDeviceId]);

  const stopScanner = useCallback(() => {
    scannerRef.current?.stop().catch(() => {});
    scannerRef.current = null;
  }, []);

  const handleScanned = useCallback(
    (decoded: string) => {
      const scanned = parseSafetyNumberQr(decoded);
      setMode("view");
      if (!scanned) {
        setScanError(t("safetyNumber.scanNotRecognized"));
        return;
      }
      if (sn && scanned === sn) {
        setContactVerified(contactDeviceId, sn);
        setStatus("verified");
        setJustVerified(true);
        setScanMismatch(false);
        onStatusChange?.();
      } else {
        setScanMismatch(true);
      }
    },
    [sn, contactDeviceId, onStatusChange, t],
  );

  // Kamera-Scanner starten, solange der Scan-Modus aktiv ist.
  useEffect(() => {
    if (!open || mode !== "scan") return;
    let active = true;
    setScanError("");
    (async () => {
      try {
        const cameras = await Promise.race([
          Html5Qrcode.getCameras(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
        ]);
        if (!active) return;
        if (!cameras || cameras.length === 0) {
          setScanError(t("qrScreen.noCamera"));
          setMode("view");
          return;
        }
        const scanner = new Html5Qrcode(SCAN_REGION_ID);
        scannerRef.current = scanner;
        await Promise.race([
          scanner.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: { width: 220, height: 220 } },
            (decoded) => {
              scanner.stop().catch(() => {});
              scannerRef.current = null;
              if (active) handleScanned(decoded);
            },
            () => {},
          ),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
        ]);
      } catch {
        stopScanner();
        if (active) {
          setScanError(t("qrScreen.noCamera"));
          setMode("view");
        }
      }
    })();
    return () => {
      active = false;
      stopScanner();
    };
  }, [open, mode, handleScanned, stopScanner, t]);

  const handleManualConfirm = () => {
    if (!sn) return;
    setContactVerified(contactDeviceId, sn);
    setStatus("verified");
    setJustVerified(true);
    setScanMismatch(false);
    onStatusChange?.();
  };

  const handleUnverify = () => {
    clearContactVerification(contactDeviceId);
    setStatus("unverified");
    setJustVerified(false);
    onStatusChange?.();
  };

  const handleClose = () => {
    stopScanner();
    onClose();
  };

  return (
    <CenteredDialog
      open={open}
      onClose={handleClose}
      size="sm"
      radius="3xl"
      layer="stacked"
      ariaLabel={t("safetyNumber.title")}
    >
      <DialogTitle className="text-lg font-bold text-white flex items-center gap-2">
        <ShieldCheck size={20} className="text-blue-400" aria-hidden="true" />
        {t("safetyNumber.title")}
      </DialogTitle>
      <DialogDescription className="text-sm text-gray-300 mt-1">
        {t("safetyNumber.intro", { name: contactName })}
      </DialogDescription>

      {mode === "scan" ? (
        <div className="mt-4 flex flex-col gap-3">
          <div
            id={SCAN_REGION_ID}
            className="w-full aspect-square max-w-[280px] mx-auto overflow-hidden rounded-2xl bg-black"
          />
          <p className="text-center text-sm text-gray-300">{t("safetyNumber.scanHint")}</p>
          <Button
            variant="ghost"
            block
            onClick={() => setMode("view")}
            className="border border-gray-700 text-gray-300"
          >
            <X size={18} aria-hidden="true" />
            <span>{t("common.cancel")}</span>
          </Button>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          {/* Status-Anzeige */}
          <div role="status" aria-live="polite">
            {status === "loading" && (
              <div className="flex items-center justify-center gap-2 text-gray-400 text-sm py-2">
                <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />
                {t("safetyNumber.computing")}
              </div>
            )}
            {status === "verified" && (
              <div className="flex items-center gap-2 rounded-xl bg-green-500/10 border border-green-500/30 px-3 py-2.5 text-green-300">
                <ShieldCheck size={18} className="shrink-0" aria-hidden="true" />
                <span className="text-sm font-semibold">
                  {justVerified ? t("safetyNumber.justVerified") : t("safetyNumber.verified")}
                </span>
              </div>
            )}
            {status === "changed" && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/40 px-3 py-2.5 text-amber-200">
                <ShieldAlert size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span className="text-sm">{t("safetyNumber.changed", { name: contactName })}</span>
              </div>
            )}
            {status === "unverified" && (
              <div className="flex items-center gap-2 rounded-xl bg-gray-700/40 border border-gray-600/50 px-3 py-2.5 text-gray-300">
                <ShieldQuestion size={18} className="shrink-0" aria-hidden="true" />
                <span className="text-sm font-semibold">{t("safetyNumber.unverified")}</span>
              </div>
            )}
          </div>

          {/* Zahlenkette + QR */}
          {sn && (
            <>
              <div className="bg-white rounded-2xl p-3 w-fit mx-auto">
                <QRCode
                  value={encodeSafetyNumberQr(sn)}
                  size={176}
                  style={{ height: "auto", maxWidth: "100%", width: "176px" }}
                  viewBox="0 0 176 176"
                />
              </div>
              <div
                className="rounded-xl bg-gray-800/50 border border-gray-700 px-3 py-3 font-mono text-center text-base sm:text-lg tracking-wider text-white leading-relaxed break-words"
                aria-label={t("safetyNumber.numberLabel")}
              >
                {formatSafetyNumber(sn)}
              </div>

              {scanMismatch && (
                <div
                  className="flex items-start gap-2 rounded-xl bg-red-500/10 border border-red-500/40 px-3 py-2.5 text-red-300"
                  role="alert"
                >
                  <ShieldAlert size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="text-sm">{t("safetyNumber.mismatch")}</span>
                </div>
              )}
              {scanError && (
                <p className="text-sm text-red-400" role="alert">
                  {scanError}
                </p>
              )}

              {/* Erklärung in einfacher Sprache */}
              <p className="text-xs text-gray-400 leading-relaxed">{t("safetyNumber.explain")}</p>

              {/* Aktionen */}
              <div className="flex flex-col gap-2">
                <Button
                  variant="primary"
                  block
                  onClick={() => {
                    setScanError("");
                    setScanMismatch(false);
                    setMode("scan");
                  }}
                >
                  <Camera size={18} aria-hidden="true" />
                  <span>{t("safetyNumber.scanOther")}</span>
                </Button>

                {status === "verified" ? (
                  <Button
                    variant="ghost"
                    block
                    onClick={handleUnverify}
                    className="border border-gray-700 text-gray-300 focus-visible:ring-amber-400"
                  >
                    <RotateCcw size={18} aria-hidden="true" />
                    <span>{t("safetyNumber.unverify")}</span>
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    block
                    onClick={handleManualConfirm}
                    className="text-green-300 bg-green-500/10 hover:bg-green-500/20 border border-green-500/25 focus-visible:ring-green-400"
                  >
                    <Check size={18} aria-hidden="true" />
                    <span>{t("safetyNumber.confirmMatch")}</span>
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </CenteredDialog>
  );
}

export default SafetyNumberDialog;
