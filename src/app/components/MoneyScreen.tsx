/**
 * Aregoland — Geld-Screen
 *
 * Freiwillige Spende zur Deckung der Serverkosten OHNE Zahlungsdienstleister.
 * Standard-Überweisung per GiroCode/EPC-QR + Copy-Paste von Empfänger, IBAN
 * und Verwendungszweck, damit jeder Euro zu 100 % ankommt.
 *
 * Der Bildschirm sagt NICHTS darüber, was Aregoland kostet oder kosten wird
 * (Grundsatz P8) — er zeigt nur die Konto-Nummer und den freiwilligen Weg
 * dorthin. Es gibt keine Sperre und keine Lastschrift; nichts wird von hier
 * aus abgebucht: der Nutzer überweist selbst in seiner Banking-App, oder er
 * lässt es. IBAN und QR-Code sind echt.
 *
 * KEINE Personen-Kennung im Verwendungszweck. Früher stand dort die AL-ID des
 * Spenders — ein Rest aus der Zeit, als eine Einzahlung einem Konto zugeordnet
 * werden musste. Diese Zuordnung gibt es nicht mehr, also hat die Kennung dort
 * nichts mehr verloren: sie läge sonst dauerhaft bei zwei Banken neben Klarnamen und
 * Kontonummer, und der Spender bekäme sie nie wieder aus dem Bankverkehr
 * heraus. Zusätzlich soll eine Spende erkennbar nichts bewirken — sonst greift
 * Googles Ausnahme von der Bezahl-System-Pflicht nicht mehr.
 *
 * EAA: Copy-Knöpfe mit aria-label + aria-live-Rückmeldung, Focus-Ringe,
 * 44 px Touch-Ziele, Kontrast WCAG-AA über die Farb-Rollen.
 */
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Euro, Copy, Check, Server, Info } from "lucide-react";
import AppHeader from "./AppHeader";
import Button from "./Button";
import QrCodeTile from "./QrCodeTile";
import NoticeBox from "./NoticeBox";
import DeviceConfirmBanner from "./settings/DeviceConfirmBanner";
import { moduleColor } from "@/app/lib/module-colors";

interface MoneyScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

// Spenden-Konto. Echte IBAN — eine Überweisung dorthin kommt an.
const DONATION_IBAN = "DE78 2004 1177 0757 9634 00";

// Empfänger-Name im Überweisungs-QR (EPC-Pflichtfeld). Muss der KONTOINHABER
// sein, nicht der Projektname: Banken vergleichen den Namen seit Oktober 2025
// mit dem echten Kontoinhaber und warnen den Spender bei Abweichung
// („Name stimmt nicht überein"). Für die Zustellung zählt allein die IBAN.
const DONATION_RECIPIENT = "Aras Wilkat";

/**
 * Baut einen EPC-QR-/GiroCode-Text (Version 002, SCT) — den Standard, den
 * Banking-Apps als Überweisungs-Code lesen. Betrag bleibt leer: der Spender
 * setzt selbst, was er geben möchte. Der Verwendungszweck ist ein fester,
 * neutraler Text ohne Personenbezug (siehe Kopf dieser Datei).
 */
function buildEpcPayload(iban: string, purpose: string): string {
  return [
    "BCD",            // Service-Tag
    "002",            // Version
    "1",              // Zeichensatz UTF-8
    "SCT",            // SEPA Credit Transfer
    "",               // BIC (optional, leer)
    DONATION_RECIPIENT, // Empfänger-Name
    iban.replace(/\s+/g, ""), // IBAN ohne Leerzeichen
    "",               // Betrag (freiwillig → leer)
    "",               // Zweck-Code
    "",               // Referenz
    purpose,          // Verwendungszweck (neutral, kein Personenbezug)
  ].join("\n");
}

interface CopyFieldProps {
  label: string;
  hint?: string;
  value: string;
  /** Screenreader-Name des Copy-Knopfs (z.B. „IBAN kopieren"). */
  copyAriaLabel: string;
  onCopy: () => void;
  copied: boolean;
}

/** Ein beschriftetes, mono-gesetztes Feld mit Copy-Knopf rechts. */
function CopyField({ label, hint, value, copyAriaLabel, onCopy, copied }: CopyFieldProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-semibold text-fg ms-0.5">{label}</p>
      <div className="flex items-stretch gap-2">
        <div className="flex-1 min-w-0 bg-surface-2 border border-line rounded-xl px-3 py-2.5 flex items-center">
          <span className="font-mono text-sm tracking-wide text-fg break-all">{value}</span>
        </div>
        {/* Kopier-Knopf: Standard-Knopf, grau (0.1.7). Den Erfolg melden Symbol
             und Text („Kopiert"), nicht die Farbe — eine grüne Fläche aus der
             Icon-Palette wäre eine Knopf-Farbe, die die Akzent-Wahl des Nutzers
             nicht mitnimmt, und Farbe allein trägt ohnehin nie die Bedeutung. */}
        <Button
          variant="secondary"
          onClick={onCopy}
          aria-label={copyAriaLabel}
          className="min-w-[44px]"
        >
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          <span>{copied ? t("money.copied") : t("money.copy")}</span>
        </Button>
      </div>
      {hint && <p className="text-xs text-fg-muted leading-relaxed ms-0.5">{hint}</p>}
    </div>
  );
}

export default function MoneyScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: MoneyScreenProps) {
  const { t } = useTranslation();
  const green = moduleColor("money");

  // Verwendungszweck: fester, neutraler Text — bewusst KEINE AL-ID (siehe Kopf).
  // Kommt aus der Sprachdatei, damit in der Bank des Spenders etwas steht, das
  // er selbst lesen kann.
  const donationPurpose = t("money.purposeValue");
  const epcPayload = useMemo(
    () => buildEpcPayload(DONATION_IBAN, donationPurpose),
    [donationPurpose],
  );

  // Copy-Rückmeldung pro Feld. `liveMsg` füttert die aria-live-Region, damit
  // der Screenreader die Kopier-Bestätigung ansagt.
  const [copiedField, setCopiedField] = useState<"recipient" | "iban" | "purpose" | null>(null);
  const [liveMsg, setLiveMsg] = useState("");
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const copy = (field: "recipient" | "iban" | "purpose", value: string, liveText: string) => {
    try {
      navigator.clipboard?.writeText(value);
    } catch {
      // Clipboard verweigert (z.B. unsicherer Kontext) — der Wert steht
      // sichtbar daneben und lässt sich abtippen.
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
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("money.title")}
        titleIcon={
          <span className={`inline-flex items-center justify-center w-7 h-7 rounded-lg ${green.bg} text-fg`}>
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
        {/* Standard-Spalte (0.1.50) — vorher `max-w-md`, also 64 px schmaler als
            die Nachbarseiten bei gleichem Rand. */}
        <div className="max-w-lg mx-auto space-y-5">

          {/* 593a: Geld-Bereich — auf unbestätigtem Gerät Hinweis + Weg zur
              Bestätigung. Hier wird zwar nur eine Konto-Nummer angezeigt, aber
              wer sie zum Überweisen abliest, soll wissen, ob er auf einem
              bestätigten Gerät sitzt. */}
          <DeviceConfirmBanner />

          {/* Freiwilligkeit ganz oben — niemand muss hier etwas tun. */}
          <NoticeBox tone="accent">
            {t("money.voluntaryNotice")}
          </NoticeBox>

          {/* Direkt darunter, woran der Bereich ist: hier wird gerade nicht
              weitergebaut. Neutraler Ton — eine Einordnung, kein Hinweis, den
              man befolgen müsste. Reihenfolge wie in der Anleitung
              (`9 Geld Bedienung.md`): erst freiwillig, dann der Stand. */}
          <NoticeBox tone="info" icon={<Info size={14} />}>
            {t("money.devPausedNotice")}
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

          {/* Überweisungs-QR im GiroCode-Format (eigener Generator). */}
          <div className="flex flex-col items-center gap-3">
            <QrCodeTile value={epcPayload} ariaLabel={t("money.qrAria")} maxWidthClass="max-w-[240px]" />
            <p className="text-xs text-fg-muted text-center max-w-[260px] leading-relaxed">
              {t("money.qrCaption")}
            </p>
          </div>

          {/* Kopierbare Felder. */}
          <div className="bg-surface border border-line rounded-2xl p-4 space-y-4">
            {/* Empfänger zuerst: wer von Hand überweist, braucht ihn — und die
                Bank vergleicht den Namen mit dem Kontoinhaber und warnt sonst. */}
            <CopyField
              label={t("money.recipientLabel")}
              hint={t("money.recipientHint")}
              value={DONATION_RECIPIENT}
              copyAriaLabel={t("money.copyRecipientAria")}
              onCopy={() => copy("recipient", DONATION_RECIPIENT, t("money.copiedRecipient"))}
              copied={copiedField === "recipient"}
            />
            <CopyField
              label={t("money.ibanLabel")}
              hint={t("money.ibanHint")}
              value={DONATION_IBAN}
              copyAriaLabel={t("money.copyIbanAria")}
              onCopy={() => copy("iban", DONATION_IBAN, t("money.copiedIban"))}
              copied={copiedField === "iban"}
            />
            <CopyField
              label={t("money.purposeLabel")}
              hint={t("money.purposeHint")}
              value={donationPurpose}
              copyAriaLabel={t("money.copyPurposeAria")}
              onCopy={() => copy("purpose", donationPurpose, t("money.copiedPurpose"))}
              copied={copiedField === "purpose"}
            />
          </div>

        </div>
      </div>
    </div>
  );
}
