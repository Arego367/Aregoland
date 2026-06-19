import { useState, useRef, useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ShieldCheck, Users, Camera, X, ArrowLeft, Sparkles, ChevronRight } from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import {
  loadIdentity,
  getEudiHash,
  generateEudiHashCandidate,
  registerEudiHash,
  decodeChildLinkPayload,
} from "@/app/auth/identity";
import { upgradeFskViaEudi, linkToGuardian } from "@/app/lib/fsk-actions";
import { childLinkErrorMessage } from "@/app/lib/child-link-error";
import Button from "./Button";
import NoticeBox from "./NoticeBox";

/**
 * Zwei-Türen-Onboarding (Aufgabe 441h).
 *
 * Erster Eindruck der App: freundlich verpackt, keine Schranke-Optik. Zwei Wege
 * führen aus dem unbestätigten Zustand (verified=false):
 *  - Tür A „Verifiziere dich mit EUDI" → EUDI-Hochstufung (ab Alter 6; auch ein
 *    Kind darf das allein). Setzt `verified=true` und die echte FSK-Stufe.
 *  - Tür B „Dieses Gerät gehört einem Kind" → Verwalter-Anbinden (QR vom Eltern-
 *    Gerät scannen). Koppelt das Gerät an einen Verwalter; die Stufe setzt danach
 *    der Verwalter.
 *
 * Wird in App.tsx VOR der App gerendert, solange ein Konto weder verifiziert noch
 * an einen Verwalter gekoppelt ist. `onComplete()` schließt das Onboarding, sobald
 * eine Tür durch ist.
 */
interface Props {
  onComplete: () => void;
}

type Mode = "choice" | "eudi" | "guardian";

// EUDI-Stufen, die ein Mensch beim ersten Start selbst über die Wallet bestätigt.
const EUDI_LEVELS = [6, 12, 16, 18] as const;

export default function OnboardingScreen({ onComplete }: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("choice");

  // ── Tür A: EUDI ────────────────────────────────────────────────────────────
  const [eudiLevel, setEudiLevel] = useState<(typeof EUDI_LEVELS)[number]>(6);
  const [verifying, setVerifying] = useState(false);
  const [eudiNote, setEudiNote] = useState<string | null>(null);

  const verifyEudi = useCallback(async () => {
    if (verifying) return;
    const identity = loadIdentity();
    if (!identity) return;
    setVerifying(true);
    setEudiNote(null);
    try {
      // Bis zum echten Wallet-Bind würfelt die App den Hash selbst (Mock).
      let hash = getEudiHash();
      if (!hash) {
        hash = generateEudiHashCandidate();
        await registerEudiHash(hash);
      }
      const { serverOk } = await upgradeFskViaEudi(identity, eudiLevel, hash);
      if (serverOk) {
        onComplete();
      } else {
        // Lokal gesetzt, Server gerade nicht erreichbar — Stufe wird nachgeholt.
        setEudiNote(t("onboarding.doorEudiOffline", { level: eudiLevel }));
        setTimeout(() => onComplete(), 1500);
      }
    } finally {
      setVerifying(false);
    }
  }, [verifying, eudiLevel, onComplete, t]);

  // ── Tür B: Verwalter-Anbinden ───────────────────────────────────────────────
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanProcessed = useRef(false);
  const [scanActive, setScanActive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);

  const stopScanner = useCallback(() => {
    if (scannerRef.current) {
      scannerRef.current.stop().catch(() => {});
      scannerRef.current.clear();
      scannerRef.current = null;
    }
    setScanActive(false);
  }, []);

  const startScanner = useCallback(async () => {
    setScanError(null);
    setScanActive(true);
    scanProcessed.current = false;
    await new Promise((r) => setTimeout(r, 100));
    const el = document.getElementById("onboarding-scan-region");
    if (!el) { setScanError(t("settings.fskParentCameraError")); setScanActive(false); return; }
    try {
      const cameras = await Promise.race([
        Html5Qrcode.getCameras(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 5000)),
      ]);
      if (!cameras.length) { setScanError(t("settings.fskParentNoCamera")); setScanActive(false); return; }
      const scanner = new Html5Qrcode("onboarding-scan-region");
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decoded) => {
          if (scanProcessed.current) return;
          const parentId = decodeChildLinkPayload(decoded.trim());
          if (!parentId) return;
          scanProcessed.current = true;
          try { await scanner.stop(); } catch { /* schon gestoppt */ }
          try { scanner.clear(); } catch { /* schon geleert */ }
          scannerRef.current = null;
          setScanActive(false);

          const identity = loadIdentity();
          const childId = identity?.deviceId ?? "";
          if (!identity || !childId) return;
          if (parentId === childId) { setScanError(t("qrScreen.childLinkSelf")); return; }

          setLinking(true);
          const res = await linkToGuardian(identity, parentId);
          setLinking(false);
          if (res.ok) {
            onComplete();
          } else if (res.errorCode === "network") {
            setScanError(t("qrScreen.childLinkNetworkError"));
          } else {
            setScanError(childLinkErrorMessage(t, res.status, res.errorCode));
          }
        },
        () => {},
      );
    } catch (e) {
      console.error("Onboarding-Scanner-Fehler:", e);
      setScanError(t("settings.fskParentCameraError"));
      setScanActive(false);
    }
  }, [t, onComplete]);

  // Kamera sauber stoppen, wenn die Tür verlassen oder das Onboarding beendet wird.
  useEffect(() => {
    if (mode !== "guardian") stopScanner();
    return () => stopScanner();
  }, [mode, stopScanner]);

  const goBackToChoice = () => { stopScanner(); setMode("choice"); setScanError(null); setEudiNote(null); };

  return (
    <div className="fixed inset-0 z-50 bg-background text-fg overflow-y-auto safe-edges">
      <div className="min-h-full flex flex-col items-center px-5 py-8">
        <div className="w-full max-w-md mx-auto space-y-6">

          {/* Begrüßung */}
          <div className="text-center space-y-3 pt-4">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-accent-soft text-accent flex items-center justify-center">
              <Sparkles size={30} aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-bold text-fg">{t("onboarding.welcomeTitle")}</h1>
            <p className="text-fg-muted text-sm leading-relaxed">{t("onboarding.welcomeBody")}</p>
          </div>

          {/* ── Wahl der zwei Türen ── */}
          {mode === "choice" && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setMode("eudi")}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-12 h-12 rounded-xl bg-accent text-accent-fg flex items-center justify-center">
                  <ShieldCheck size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorEudiTitle")}</span>
                  <span className="block text-sm text-fg-muted mt-0.5">{t("onboarding.doorEudiDesc")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setMode("guardian")}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-12 h-12 rounded-xl bg-icon-green-solid text-white flex items-center justify-center">
                  <Users size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorGuardianTitle")}</span>
                  <span className="block text-sm text-fg-muted mt-0.5">{t("onboarding.doorGuardianDesc")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <p className="text-xs text-fg-muted text-center pt-2">{t("onboarding.doorFootnote")}</p>
            </div>
          )}

          {/* ── Tür A: EUDI ── */}
          {mode === "eudi" && (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" onClick={goBackToChoice} aria-label={t("common.back")}>
                <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                {t("onboarding.backToChoice")}
              </Button>

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-accent text-accent-fg flex items-center justify-center">
                  <ShieldCheck size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorEudiTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.eudiPickAge")}</p>
                </div>
              </div>

              <div
                role="radiogroup"
                aria-label={t("onboarding.eudiPickAge")}
                className="grid grid-cols-4 gap-2"
              >
                {EUDI_LEVELS.map((level) => {
                  const active = eudiLevel === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setEudiLevel(level)}
                      className={`min-h-[44px] py-3 rounded-xl font-medium text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active ? "bg-accent text-accent-fg ring-1 ring-accent" : "bg-surface-2 text-fg-muted hover:brightness-110"
                      }`}
                    >
                      FSK {level}
                    </button>
                  );
                })}
              </div>

              <NoticeBox tone="info">
                <p>{t("onboarding.eudiHint")}</p>
              </NoticeBox>

              {eudiNote && (
                <NoticeBox tone="warning">
                  <p role="status">{eudiNote}</p>
                </NoticeBox>
              )}

              <Button block onClick={verifyEudi} disabled={verifying}>
                <ShieldCheck size={18} aria-hidden="true" />
                {verifying ? t("common.loading") : t("onboarding.eudiConfirm")}
              </Button>
            </div>
          )}

          {/* ── Tür B: Verwalter-Anbinden ── */}
          {mode === "guardian" && (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" onClick={goBackToChoice} aria-label={t("common.back")}>
                <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                {t("onboarding.backToChoice")}
              </Button>

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-icon-green-solid text-white flex items-center justify-center">
                  <Users size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorGuardianTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.guardianScanHint")}</p>
                </div>
              </div>

              {scanError && (
                <NoticeBox tone="danger">
                  <p role="alert">{scanError}</p>
                </NoticeBox>
              )}

              {scanActive ? (
                <div className="space-y-3">
                  <div
                    id="onboarding-scan-region"
                    className="w-full aspect-square rounded-2xl overflow-hidden bg-black"
                  />
                  <Button variant="secondary" block onClick={stopScanner}>
                    <X size={18} aria-hidden="true" />
                    {t("common.cancel")}
                  </Button>
                </div>
              ) : (
                <Button block onClick={startScanner} disabled={linking}>
                  <Camera size={18} aria-hidden="true" />
                  {linking ? t("common.loading") : t("onboarding.guardianScanBtn")}
                </Button>
              )}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
