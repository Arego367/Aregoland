/**
 * Aregoland — Geld-Screen (Aufgabe 457a, Card 11.x Mock)
 *
 * Reiner Mock zum Anschauen des Bezahl-Konzepts: freiwilliger Beitrag zur
 * Deckung der Serverkosten OHNE Zahlungsdienstleister. Standard-Überweisung
 * per GiroCode/EPC-QR + Copy-Paste von IBAN und eigener AL-ID als
 * Verwendungszweck, damit jeder Euro zu 100 % ankommt.
 *
 * WICHTIG: Hier passiert KEINE echte Zahlung. Es gibt noch kein
 * Unternehmenskonto — IBAN und QR sind klar als Platzhalter markiert. Echte
 * Beträge/Monate/Zugangs-Logik kommen später, wenn ein Konto existiert.
 *
 * Platzierung vorläufig: eigener Screen, vom Dashboard aus erreichbar. Der
 * endgültige Ort wird nach Aras' Blick entschieden — der Screen ist
 * eigenständig und leicht zu verschieben.
 *
 * EAA: Copy-Knöpfe mit aria-label + aria-live-Rückmeldung, Focus-Ringe,
 * 44 px Touch-Ziele, Kontrast WCAG-AA über die Farb-Rollen.
 */
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import QRCode from "react-qr-code";
import { Euro, Copy, Check, Server } from "lucide-react";
import AppHeader from "./AppHeader";
import NoticeBox from "./NoticeBox";
import DeviceConfirmBanner from "./settings/DeviceConfirmBanner";
import { moduleColor } from "@/app/lib/module-colors";
import { loadAlId } from "@/app/auth/identity";

interface MoneyScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

// Platzhalter-IBAN — bewusst eine reine Null-IBAN, die kein echtes Konto
// trifft. Erst wenn ein Unternehmenskonto existiert, wird sie ersetzt.
const PLACEHOLDER_IBAN = "DE00 0000 0000 0000 0000 00";

/**
 * Baut einen EPC-QR-/GiroCode-Text (Version 002, SCT). Optik wie eine echte
 * Banking-App-Überweisung — kodiert aber nur die Platzhalter-IBAN, also nichts
 * Abbuchbares. Die AL-ID steht als Verwendungszweck drin, damit der Code schon
 * jetzt zeigt, wie die Zuordnung später aussieht.
 */
function buildEpcPayload(iban: string, purpose: string): string {
  return [
    "BCD",            // Service-Tag
    "002",            // Version
    "1",              // Zeichensatz UTF-8
    "SCT",            // SEPA Credit Transfer
    "",               // BIC (optional, leer)
    "Aregoland",      // Empfänger-Name
    iban.replace(/\s+/g, ""), // IBAN ohne Leerzeichen
    "",               // Betrag (freiwillig → leer)
    "",               // Zweck-Code
    "",               // Referenz
    purpose,          // Verwendungszweck (AL-ID)
  ].join("\n");
}

interface CopyFieldProps {
  label: string;
  hint?: string;
  value: string;
  /** Screenreader-Name des Copy-Knopfs (z.B. „IBAN kopieren"). */
  copyAriaLabel: string;
  /** true → echter, kopierbarer Wert; false → Platzhalter-/Wartetext, kein Copy. */
  copyable: boolean;
  onCopy: () => void;
  copied: boolean;
}

/** Ein beschriftetes, mono-gesetztes Feld mit Copy-Knopf rechts. */
function CopyField({ label, hint, value, copyAriaLabel, copyable, onCopy, copied }: CopyFieldProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-semibold text-fg ms-0.5">{label}</p>
      <div className="flex items-stretch gap-2">
        <div className="flex-1 min-w-0 bg-surface-2 border border-line rounded-xl px-3 py-2.5 flex items-center">
          <span className="font-mono text-sm tracking-wide text-fg break-all">{value}</span>
        </div>
        {copyable && (
          <button
            type="button"
            onClick={onCopy}
            aria-label={copyAriaLabel}
            className={`shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center gap-1.5 px-3 rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              copied
                ? "bg-icon-green-soft border-icon-green/30 text-icon-green"
                : "bg-surface border-line text-fg hover:bg-surface-2"
            }`}
          >
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            <span className="text-sm font-medium">{copied ? t("money.copied") : t("money.copy")}</span>
          </button>
        )}
      </div>
      {hint && <p className="text-xs text-fg-muted leading-relaxed ms-0.5">{hint}</p>}
    </div>
  );
}

export default function MoneyScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: MoneyScreenProps) {
  const { t } = useTranslation();
  const green = moduleColor("money");

  const alId = useMemo(() => loadAlId(), []);
  const ibanForQr = PLACEHOLDER_IBAN;
  const purposeForQr = alId ?? "";
  const epcPayload = useMemo(() => buildEpcPayload(ibanForQr, purposeForQr), [ibanForQr, purposeForQr]);

  // Copy-Rückmeldung pro Feld. `liveMsg` füttert die aria-live-Region, damit
  // der Screenreader die Kopier-Bestätigung ansagt.
  const [copiedField, setCopiedField] = useState<"iban" | "purpose" | null>(null);
  const [liveMsg, setLiveMsg] = useState("");
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const copy = (field: "iban" | "purpose", value: string, liveText: string) => {
    try {
      navigator.clipboard?.writeText(value);
    } catch {
      // Clipboard verweigert (z.B. unsicherer Kontext) — Mock, kein Drama.
    }
    setCopiedField(field);
    setLiveMsg(liveText);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => {
      setCopiedField(null);
      setLiveMsg("");
    }, 2000);
  };

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("money.title")}
        titleIcon={
          <span className={`inline-flex items-center justify-center w-7 h-7 rounded-lg ${green.bg} text-white`}>
            <Euro size={16} aria-hidden="true" />
          </span>
        }
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      {/* aria-live-Region für die Copy-Bestätigung (Screenreader). */}
      <p className="sr-only" role="status" aria-live="polite">{liveMsg}</p>

      <div className="flex-1 overflow-y-auto p-4 pb-24">
        <div className="max-w-md mx-auto space-y-5">

          {/* 593a: Geld-Funktionen sind kritische Aktionen — auf unbestätigtem
              Gerät Hinweis + Weg zur Bestätigung (echte Zahlungs-Endpunkte folgen
              später hinter demselben Vertrauens-Tor). */}
          <DeviceConfirmBanner />

          {/* Mock-Hinweis ganz oben — unmissverständlich. */}
          <NoticeBox tone="warning">
            {t("money.mockNotice")}
          </NoticeBox>

          {/* Leitsatz in einfachem Deutsch. */}
          <div className="bg-surface border border-line rounded-2xl p-4 space-y-2">
            <div className="flex items-center gap-2">
              <span className={`inline-flex items-center justify-center w-9 h-9 rounded-xl ${green.bgSoft} ${green.text}`}>
                <Server size={20} aria-hidden="true" />
              </span>
              <h2 className="text-base font-bold text-fg">{t("money.introTitle")}</h2>
            </div>
            <p className="text-sm text-fg-muted leading-relaxed">{t("money.intro")}</p>
          </div>

          {/* Platzhalter-QR in GiroCode-Optik. */}
          <div className="flex flex-col items-center gap-3">
            <div className="relative">
              <div className="bg-white p-5 rounded-3xl shadow-xl w-full max-w-[240px] aspect-square flex items-center justify-center">
                <QRCode
                  value={epcPayload}
                  size={256}
                  style={{ height: "100%", width: "100%" }}
                  viewBox="0 0 256 256"
                  aria-hidden="true"
                />
              </div>
              <span className="absolute top-2 end-2 px-2 py-0.5 bg-warning-soft text-warning border border-warning/30 text-[11px] font-bold uppercase tracking-wider rounded-full">
                {t("money.placeholderBadge")}
              </span>
            </div>
            <p className="text-xs text-fg-muted text-center max-w-[260px] leading-relaxed">
              {t("money.qrCaption")}
            </p>
          </div>

          {/* Kopierbare Felder. */}
          <div className="bg-surface border border-line rounded-2xl p-4 space-y-4">
            <CopyField
              label={t("money.ibanLabel")}
              hint={t("money.ibanHint")}
              value={PLACEHOLDER_IBAN}
              copyAriaLabel={t("money.copyIbanAria")}
              copyable
              onCopy={() => copy("iban", PLACEHOLDER_IBAN, t("money.copiedIban"))}
              copied={copiedField === "iban"}
            />
            <CopyField
              label={t("money.purposeLabel")}
              hint={t("money.purposeHint")}
              value={alId ?? t("money.alIdPending")}
              copyAriaLabel={t("money.copyPurposeAria")}
              copyable={!!alId}
              onCopy={() => alId && copy("purpose", alId, t("money.copiedPurpose"))}
              copied={copiedField === "purpose"}
            />
          </div>

        </div>
      </div>
    </div>
  );
}
