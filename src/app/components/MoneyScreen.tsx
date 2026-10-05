/**
 * Aregoland — Geld-Screen
 *
 * Freiwillige Spende zur Deckung der Serverkosten OHNE Zahlungsdienstleister.
 * Standard-Überweisung per GiroCode/EPC-QR + Copy-Paste von Empfänger, IBAN
 * und Verwendungszweck, damit jeder Euro zu 100 % ankommt.
 *
 * Der Bildschirm sagt NICHTS darüber, was Aregoland kostet: hier ist nichts zu
 * kaufen, es gibt also keinen Betrag zu nennen. Sobald doch, stünde er nach P15
 * in Euro dabei. Was P15 hier weiterhin verbietet, ist die Zusage in die
 * Zukunft und die pauschale Gratis-Behauptung. Der Schirm zeigt nur die
 * Kontonummer und den freiwilligen Weg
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
 * 1354t: Die KACHEL steht auf FSK 0, der SPENDEN-TEIL darin auf 12
 * (`money:donate`). Aras hat ihn eigens mit einer Stufe versehen, damit ein Kind
 * die Kachel öffnen kann und nur die Spende zubleibt. Die Schnittkante steht in
 * Card 9.6 und ist hier `donationVisible`: Freiwilligkeits-Hinweis,
 * Geräte-Banner, Leitsatz-Karte, Überweisungs-QR und die drei Kopier-Felder
 * fallen darunter GANZ weg (Katalog-Regel 1 — nicht abgeblendet, kein Hinweis,
 * keine Alters-Begründung). Stehen bleiben Titel und Stand-Hinweis.
 *
 * Der Freiwilligkeits-Hinweis gehört mit auf die Spenden-Seite, obwohl er wie
 * ein allgemeiner Satz aussieht: er BEWERTET die Spende („niemand muss hier
 * etwas tun … es hängt nichts davon ab"). Bliebe er ohne sie stehen, handelte
 * er von nichts und ließe ein Kind rätseln, was es hier nicht muss (P13).
 * Dasselbe gilt für das Geräte-Banner — sein Grund (593a) ist „wer die
 * Kontonummer zum Überweisen abliest, soll wissen, ob er auf einem bestätigten
 * Gerät sitzt". Ohne Kontonummer gibt es nichts abzulesen.
 *
 * Das ist AUSBLENDEN, kein Riegel, und wird auch nirgends als einer beschrieben
 * (S7): am Server hängt an dieser Seite nichts, sie ist IBAN, QR und Text, alles
 * im Gerät.
 *
 * EAA: Copy-Knöpfe mit aria-label + aria-live-Rückmeldung, Focus-Ringe,
 * 44 px Touch-Ziele, Kontrast WCAG-AA über die Farb-Rollen.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Euro, Copy, Check, Server, Info } from "lucide-react";
import AppHeader from "./AppHeader";
import Button from "./Button";
import QrCodeTile from "./QrCodeTile";
import NoticeBox from "./NoticeBox";
import DeviceConfirmBanner from "./settings/DeviceConfirmBanner";
import { moduleColor } from "@/app/lib/module-colors";
import { buildEpcPayload } from "@/app/lib/epc-code";
import { DONATION_IBAN, DONATION_RECIPIENT } from "@/app/lib/donation";
import { hasFskFor, FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";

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
  hint?: string;
  value: string;
  /** Screenreader-Name des Copy-Knopfs (z.B. „IBAN kopieren"). */
  copyAriaLabel: string;
  onCopy: () => void;
  copied: boolean;
  /** Das Kopieren ist gescheitert — der Wert steht daneben zum Abtippen. */
  failed: boolean;
}

/** Ein beschriftetes, mono-gesetztes Feld mit Copy-Knopf rechts. */
function CopyField({ label, hint, value, copyAriaLabel, onCopy, copied, failed }: CopyFieldProps) {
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
  // 1354t: Schnittkante zwischen Kachel (0) und Spende (12) — siehe Kopf und
  // Card 9.6. Gelesen wird der Spiegel; entschieden wäre es am Server, wenn er
  // hier je etwas vermittelte. Tut er nicht, also ist das Ausblenden.
  //
  // Der Zähler ist der Draht, den `FSK_UPDATED_EVENT` verlangt: `hasFskFor`
  // liest den localStorage-Spiegel, und das ist für React kein beobachtbarer
  // Wert. Ohne ihn bliebe der Spenden-Teil nach einer Stufen-Änderung bis zum
  // nächsten App-Start weg (oder stehen) — gleicher Draht wie in
  // `DashboardScreen` und `BedienungTab`.
  const [fskTick, setFskTick] = useState(0);
  useEffect(() => {
    const apply = () => setFskTick((n) => n + 1);
    window.addEventListener(FSK_UPDATED_EVENT, apply);
    window.addEventListener("storage", apply);
    return () => {
      window.removeEventListener(FSK_UPDATED_EVENT, apply);
      window.removeEventListener("storage", apply);
    };
  }, []);
  const donationVisible = useMemo(() => hasFskFor("money:donate"), [fskTick]);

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

          {donationVisible && (
            <>
              {/* 593a: Geld-Bereich — auf unbestätigtem Gerät Hinweis + Weg zur
                  Bestätigung. Hier wird zwar nur eine Kontonummer angezeigt, aber
                  wer sie zum Überweisen abliest, soll wissen, ob er auf einem
                  bestätigten Gerät sitzt. Ohne Kontonummer (unter 12) gibt es
                  nichts abzulesen — darum steht das Banner mit im Spenden-Teil. */}
              <DeviceConfirmBanner />

              {/* Freiwilligkeit ganz oben — niemand muss hier etwas tun.
                  Bewertet die Spende, gehört also mit ihr weg (siehe Kopf). */}
              <NoticeBox tone="accent">
                {t("money.voluntaryNotice")}
              </NoticeBox>
            </>
          )}

          {/* Direkt darunter, woran der Bereich ist: hier wird gerade nicht
              weitergebaut. Neutraler Ton — eine Einordnung, kein Hinweis, den
              man befolgen müsste. Reihenfolge wie in der Anleitung
              (`9 Geld Bedienung.md`): erst freiwillig, dann der Stand. Unter 12
              ist er zusammen mit dem Titel alles, was hier steht — wahr, kein
              leerer Schirm, und er nennt kein Alter. */}
          <NoticeBox tone="info" icon={<Info size={14} />}>
            {t("money.devPausedNotice")}
          </NoticeBox>

          {donationVisible && (
            <>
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
                  copied={copiedOk("recipient")}
                  failed={copyFailed("recipient")}
                />
                <CopyField
                  label={t("money.ibanLabel")}
                  hint={t("money.ibanHint")}
                  value={DONATION_IBAN}
                  copyAriaLabel={t("money.copyIbanAria")}
                  onCopy={() => copy("iban", DONATION_IBAN, t("money.copiedIban"))}
                  copied={copiedOk("iban")}
                  failed={copyFailed("iban")}
                />
                <CopyField
                  label={t("money.purposeLabel")}
                  hint={t("money.purposeHint")}
                  value={donationPurpose}
                  copyAriaLabel={t("money.copyPurposeAria")}
                  onCopy={() => copy("purpose", donationPurpose, t("money.copiedPurpose"))}
                  copied={copiedOk("purpose")}
                  failed={copyFailed("purpose")}
                />
              </div>
            </>
          )}

        </div>
      </div>
    </div>
  );
}
