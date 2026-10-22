/**
 * Aregoland — Geld-Screen
 *
 * Freiwillige Spende zur Deckung der Serverkosten OHNE Zahlungsdienstleister.
 * Standard-Überweisung per GiroCode/EPC-QR + Copy-Paste von Empfänger, IBAN
 * und Verwendungszweck, damit jeder Euro zu 100 % ankommt.
 *
 * 3527: Zwei Aufklapp-Karten, beide beim Betreten zu, immer nur eine offen.
 * „Preise" zeigt, was Aregoland kosten wird (Card 9.9) — ALS BEISPIEL: nichts
 * wird gekauft, nichts abgebucht, kein Server-Aufruf, nichts gespeichert; der
 * „Kaufen"-Knopf öffnet das Entwicklungs-Fenster (9.7). Die Beträge stehen
 * nach P15 in Euro da (`lib/money-prices.ts`). Was P15 weiterhin verbietet,
 * ist die Zusage in die Zukunft und die pauschale Gratis-Behauptung.
 *
 * „Spenden" zeigt die Kontonummer und den freiwilligen Weg dorthin. Es gibt
 * keine Sperre und keine Lastschrift; nichts wird von hier aus abgebucht: der
 * Nutzer überweist selbst in seiner Banking-App, oder er lässt es. IBAN und
 * QR-Code sind echt.
 *
 * KEINE Personen-Kennung im Verwendungszweck. Früher stand dort die AL-ID des
 * Spenders — ein Rest aus der Zeit, als eine Einzahlung einem Konto zugeordnet
 * werden musste. Diese Zuordnung gibt es nicht mehr, also hat die Kennung dort
 * nichts mehr verloren: sie läge sonst dauerhaft bei zwei Banken neben Klarnamen und
 * Kontonummer, und der Spender bekäme sie nie wieder aus dem Bankverkehr
 * heraus. Zusätzlich soll eine Spende erkennbar nichts bewirken — sonst greift
 * Googles Ausnahme von der Bezahl-System-Pflicht nicht mehr.
 *
 * Keine Altersstufe, weder an der Kachel noch an der Spende (Card 9.6). Von
 * 1354t bis 2948g stand der Spenden-Teil auf FSK 12; Aras hat die Schranke
 * aufgehoben: „es soll keine Schranke geben, egal wer spenden will, soll es
 * dürfen." Dass ein Kind kein Bankkonto hat, ist eine andere Sache — eine
 * Sperre gehört nicht dorthin.
 *
 * EAA: Copy-Knöpfe mit aria-label + aria-live-Rückmeldung, Focus-Ringe,
 * 44 px Touch-Ziele, Kontrast WCAG-AA über die Farb-Rollen.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Euro, Copy, Check, Server, Info, Calendar } from "lucide-react";
import AppHeader from "./AppHeader";
import Button from "./Button";
import Badge from "./Badge";
import QrCodeTile from "./QrCodeTile";
import NoticeBox from "./NoticeBox";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import RadioCardGroup, { type RadioCardOption } from "./RadioCardGroup";
import DevPhaseWindow from "./DevPhaseWindow";
import DeviceConfirmBanner from "./settings/DeviceConfirmBanner";
import { moduleColor } from "@/app/lib/module-colors";
import { buildEpcPayload } from "@/app/lib/epc-code";
import { DONATION_IBAN, DONATION_RECIPIENT } from "@/app/lib/donation";
import {
  BEST_PRICE_PLAN, DEFAULT_PRICE_PLAN, PRICE_PLANS, centsPerMonth, discountPercent, formatEuro, type PricePlanId,
} from "@/app/lib/money-prices";

interface MoneyScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

// 1349g: Konto und Empfänger stehen in `lib/donation.ts` — der Scanner braucht
// dieselben Werte, um unseren eigenen Spenden-Code als solchen zu benennen.

/**
 * 1349g: Bauen UND Lesen des Überweisungs-Codes liegen jetzt zusammen in
 * `lib/epc-code.ts`. Der Grund ist der Scanner: er zeigte auf unseren EIGENEN
 * Spenden-Code „Gescannter Inhalt" plus elf Zeilen Roh-Text, weil es nirgends
 * einen Leser gab (Befund des Testers, 1349d). Wer das Wire-Format anfasst,
 * sieht dort jetzt beide Seiten zugleich. Das Format selbst ist unverändert.
 */

interface CopyFieldProps {
  label: string;
  value: string;
  /** Screenreader-Name des Copy-Knopfs (z.B. „IBAN kopieren"). */
  copyAriaLabel: string;
  onCopy: () => void;
  copied: boolean;
  /** Das Kopieren ist gescheitert — der Wert steht daneben zum Abtippen. */
  failed: boolean;
}

/** Ein beschriftetes, mono-gesetztes Feld mit Copy-Knopf rechts. */
function CopyField({ label, value, copyAriaLabel, onCopy, copied, failed }: CopyFieldProps) {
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
      {failed && <p className="text-xs text-fg-muted leading-relaxed ms-0.5">{t("money.copyFailed")}</p>}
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
    () => buildEpcPayload(DONATION_RECIPIENT, DONATION_IBAN, donationPurpose),
    [donationPurpose],
  );

  // Copy-Rückmeldung pro Feld. `liveMsg` füttert die aria-live-Region, damit
  // der Screenreader die Kopier-Bestätigung ansagt.
  type Field = "recipient" | "iban" | "purpose";
  const [copyResult, setCopyResult] = useState<{ field: Field; ok: boolean } | null>(null);
  const [liveMsg, setLiveMsg] = useState("");
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
  }, []);

  // 2948b: „Kopiert" erst, wenn die Zwischenablage es bestätigt hat.
  // `writeText` ist ein Versprechen — verweigert (Berechtigung) lehnt es ab,
  // im unsicheren Kontext fehlt `clipboard` ganz. Vorher stand in beiden
  // Fällen „Kopiert" da, und ein Spender fügte in der Bank-App eine alte
  // Zwischenablage ein. Jetzt sagt das Feld, dass es nicht ging; der Wert
  // steht daneben und lässt sich abtippen.
  const copy = async (field: Field, value: string, liveText: string) => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch {
      ok = false;
    }
    setCopyResult({ field, ok });
    setLiveMsg(ok ? liveText : t("money.copyFailed"));
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => {
      setCopyResult(null);
      setLiveMsg("");
    }, ok ? 2000 : 6000);
  };
  // 3527: Aufklapp-Karten wie überall in der App — beim Betreten beide zu,
  // eine geöffnet schließt die andere (Aras: „zugeklappt, alle wenn eine
  // angeschaut wird").
  type Card = "prices" | "donate";
  const [openCard, setOpenCard] = useState<Card | null>(null);
  const toggle = (card: Card) => setOpenCard((cur) => (cur === card ? null : card));

  // Preise: nur Anzeige. Die Wahl lebt im Schirm und geht mit ihm.
  const [plan, setPlan] = useState<PricePlanId>(DEFAULT_PRICE_PLAN);
  const [devWindowOpen, setDevWindowOpen] = useState(false);
  const period = (months: number) => t("money.pricesMonths", { count: months });
  const planOptions: RadioCardOption<PricePlanId>[] = PRICE_PLANS.map((p) => {
    const discount = discountPercent(p);
    return {
      value: p.id,
      label: period(p.months),
      amount: formatEuro(p.cents),
      description: t("money.pricesPerMonth", { price: formatEuro(centsPerMonth(p)) }),
      badgeTop: p.id === BEST_PRICE_PLAN ? <Badge tone="accent">{t("money.pricesBest")}</Badge> : undefined,
      badgeBottom: discount > 0 ? <Badge tone="green">{t("money.pricesDiscount", { percent: discount })}</Badge> : undefined,
    };
  });
  const chosen = PRICE_PLANS.find((p) => p.id === plan) ?? PRICE_PLANS[PRICE_PLANS.length - 1];
  const howLines = ["money.pricesHowOnce", "money.pricesHowNoSubscription", "money.pricesHowNoDebit"] as const;

  const copiedOk = (field: Field) => copyResult?.field === field && copyResult.ok;
  const copyFailed = (field: Field) => copyResult?.field === field && !copyResult.ok;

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
              Bestätigung. Hier wird zwar nur eine Kontonummer angezeigt, aber
              wer sie zum Überweisen abliest, soll wissen, ob er auf einem
              bestätigten Gerät sitzt. */}
          <DeviceConfirmBanner />

          <CollapsibleSection
            variant="card"
            title={t("money.pricesTitle")}
            leading={<SectionTile icon={Calendar} tone="violet" />}
            isOpen={openCard === "prices"}
            onToggle={() => toggle("prices")}
          >
            <div className="p-3 space-y-3">
              <p className="text-sm text-fg-muted leading-relaxed">{t("money.pricesIntro")}</p>
              <NoticeBox tone="info" icon={<Info size={14} />}>
                {t("money.pricesExample")}
              </NoticeBox>
              <RadioCardGroup
                layout="tiles"
                options={planOptions}
                value={plan}
                onChange={setPlan}
                ariaLabel={t("money.pricesChooseAria")}
              />
              <h3 className="text-sm font-semibold text-fg">{t("money.pricesHowTitle")}</h3>
              <ul className="space-y-2">
                {howLines.map((key) => (
                  <li key={key} className="flex items-start gap-2 text-sm text-fg">
                    <Check size={16} className="text-icon-green shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{t(key)}</span>
                  </li>
                ))}
              </ul>
              {/* Der Bezahl-Knopf, für den das Entwicklungs-Fenster gebaut ist
                  (0.1.67): hier läuft keine Bezahlung, das Fenster sagt warum. */}
              <Button block onClick={() => setDevWindowOpen(true)}>
                {t("money.pricesBuy", { price: formatEuro(chosen.cents), period: period(chosen.months) })}
              </Button>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("money.donateTitle")}
            leading={<SectionTile icon={Server} tone="green" />}
            isOpen={openCard === "donate"}
            onToggle={() => toggle("donate")}
          >
            <div className="p-3 space-y-5">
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
              </div>

              {/* Kopierbare Felder. */}
              <div className="bg-surface border border-line rounded-2xl p-4 space-y-4">
                {/* Empfänger zuerst: wer von Hand überweist, braucht ihn — und die
                    Bank vergleicht den Namen mit dem Kontoinhaber und warnt sonst. */}
                <CopyField
                  label={t("money.recipientLabel")}
                  value={DONATION_RECIPIENT}
                  copyAriaLabel={t("money.copyRecipientAria")}
                  onCopy={() => copy("recipient", DONATION_RECIPIENT, t("money.copiedRecipient"))}
                  copied={copiedOk("recipient")}
                  failed={copyFailed("recipient")}
                />
                <CopyField
                  label={t("money.ibanLabel")}
                  value={DONATION_IBAN}
                  copyAriaLabel={t("money.copyIbanAria")}
                  onCopy={() => copy("iban", DONATION_IBAN, t("money.copiedIban"))}
                  copied={copiedOk("iban")}
                  failed={copyFailed("iban")}
                />
                <CopyField
                  label={t("money.purposeLabel")}
                  value={donationPurpose}
                  copyAriaLabel={t("money.copyPurposeAria")}
                  onCopy={() => copy("purpose", donationPurpose, t("money.copiedPurpose"))}
                  copied={copiedOk("purpose")}
                  failed={copyFailed("purpose")}
                />
              </div>
            </div>
          </CollapsibleSection>

        </div>
      </div>

      <DevPhaseWindow
        open={devWindowOpen}
        onContinue={() => setDevWindowOpen(false)}
        onClose={() => setDevWindowOpen(false)}
        onOpenSupport={() => setOpenCard("donate")}
      />
    </div>
  );
}
