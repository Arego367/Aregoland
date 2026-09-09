import { useState } from "react";
import { Shield, ShieldCheck, Check, KeyRound, Info, SlidersHorizontal } from "lucide-react";
import { loadFsk, isGuardianFskLocked } from "@/app/auth/fsk";
import { registerEudiHash, getEudiHash, generateEudiHashCandidate, getVerwalter } from "@/app/auth/identity";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import GuardianLockNotice from "../GuardianLockNotice";
import HelpLink from "../HelpLink";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import FskLevelChoice from "../FskLevelChoice";

interface FskTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function FskTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: FskTabProps) {
  // Struktur A: Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<"choice" | "overview" | "eudi" | null>(null);
  const toggleSection = (key: "choice" | "overview" | "eudi") =>
    setOpenSection((cur) => (cur === key ? null : key));
  const [generating, setGenerating] = useState(false);
  const [currentEudiHash, setCurrentEudiHash] = useState<string | null>(() => getEudiHash());

  const fsk = loadFsk();
  // Die Verwalter-Ausnahme aus P1: wer einen Verwalter hat, wählt nicht — bis
  // Stufe 12. Genau die Linie, die `isGuardianFskLocked` schon zieht.
  const guardianSetsLevel = getVerwalter().length > 0 && !isGuardianFskLocked(fsk);
  // 434d: FSK-Stufen-Punkte sind eine inhaltliche Ampel (Alters-Schwere) und
  // ziehen ihre Farbe aus den Funktions-/Palette-Rollen, nicht aus Sonder-Hex.
  const fskLevels = [
    { level: 0 as const, dot: "bg-fg-muted", key: "fskOverview0", descKey: "fskOverview0Desc" },
    { level: 6 as const, dot: "bg-icon-green-solid", key: "fskOverview6", descKey: "fskOverview6Desc" },
    { level: 12 as const, dot: "bg-icon-amber-solid", key: "fskOverview12", descKey: "fskOverview12Desc" },
    { level: 16 as const, dot: "bg-warning", key: "fskOverview16", descKey: "fskOverview16Desc" },
    { level: 18 as const, dot: "bg-danger", key: "fskOverview18", descKey: "fskOverview18Desc" },
  ];

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.fskSection')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">

          {/* Aktueller Status — kanonische Status-Karte (Akzent = verifiziert,
              Warnung = noch nicht). */}
          <StatusCard
            tone={fsk?.verified ? "accent" : "warning"}
            icon={fsk?.verified ? <ShieldCheck size={20} aria-hidden="true" /> : <Shield size={20} aria-hidden="true" />}
            title={`FSK ${fsk?.level ?? 0} — ${fsk?.verified ? t('settings.fskVerified') : t('settings.fskNotVerified')}`}
            description={t('settings.fskCurrentStatus')}
          />

          {/* 989: Steht die Stufe vom Verwalter (method „parent"), sagt das der
              Hinweis samt Namen.

              1714er: Hier stand bis dahin „der Verwalter justiert nur 0↔6" und
              „einen eigenen Weg nach oben gibt es hier nicht mehr" (1056b).
              BEIDE Hälften sind überholt — die Menge ist seit 1714w {0, 6, 12}
              (`GUARDIAN_FSK_LEVELS`), und den Weg nach oben gibt es seit 1714v
              wieder, elf Zeilen tiefer im selben Block beschrieben. Ein
              Kommentar, der das Gegenteil dessen sagt, was zwei Bildschirme
              weiter unten steht, ist teurer als gar keiner: er ist das, was der
              Nächste liest, BEVOR er die Zeile anfasst (Befund des Prüfers).

              Was unverändert gilt: ab FSK 12 hat der Verwalter nichts mehr zu
              sagen (694/987, `isChildSelfDetermined`). Die 12 ist der Ausgang,
              den er ein letztes Mal setzt — kein Einstellwert unter seiner
              Aufsicht. */}
          <GuardianLockNotice kategorie="fsk" />

          <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />}>
            <p className="font-semibold">{t('settings.fskWhoSetsTitle')}</p>
            <p className="mt-1">{t('settings.fskWhoSetsText')}</p>
          </NoticeBox>

          {/* 1714: Die eigene Stufe — frei wählbar, solange Entwicklungsphase
              ist. Hier stand seit 1056b nur noch der Satz darüber („die
              Selbstwahl ist weg"); mit 1715 ist sie zurück, hoch wie runter.

              1714w: Für ein betreutes Kind unter 12 verschwindet die Karte
              NICHT mehr — dort wird aus „wählen" ein „bitten". Bis dahin war sie
              ausgeblendet, und das war die falsche Antwort: das Kind sah gar
              keinen Weg zu einer höheren Stufe, obwohl es einen gibt. Was der
              Verwalter erlaubt hat, ist normal wählbar; was darüber liegt, trägt
              ein Schildchen und führt zur Bitte statt ins Leere.

              Der Zweig ist eine Anzeige-Sache, kein Riegel (**S12**):
              entschieden wird am Server, der die Verwalter-Ausnahme selbst prüft
              und mit `guardian_sets_fsk` antwortet. Wer ihn umgeht, bekommt
              dieselbe Absage — nur ohne den Weg zur Bitte daneben. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskOwnLevelRow')}
            leading={<SectionTile icon={SlidersHorizontal} tone="teal" />}
            isOpen={openSection === 'choice'}
            onToggle={() => toggleSection('choice')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                {guardianSetsLevel ? t('settings.fskOwnLevelRowHintGuardian') : t('settings.fskOwnLevelRowHint')}
              </p>
              <FskLevelChoice
                t={t}
                withHeading={false}
                guardianAsks={guardianSetsLevel}
                continueLabel={t('common.save')}
              />
            </div>
          </CollapsibleSection>

          {/* Stufen-Übersicht — als aufklappbare Karte (Struktur A). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskOverviewTitle', { defaultValue: 'FSK-Stufen' })}
            leading={<SectionTile icon={Shield} tone="indigo" />}
            isOpen={openSection === 'overview'}
            onToggle={() => toggleSection('overview')}
          >
            <div className="p-3 space-y-1">
              {fskLevels.map(({ level, dot, key, descKey }) => (
                <div
                  key={level}
                  className={`flex items-start gap-3 p-3 rounded-xl transition-colors ${
                    fsk?.level === level ? 'bg-accent/10 ring-1 ring-accent/30' : ''
                  }`}
                >
                  <span className={`mt-0.5 shrink-0 inline-block w-2.5 h-2.5 rounded-full ${dot}`} aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium text-fg">{t(`settings.${key}`)}</p>
                    <p className="text-xs text-fg-muted">{t(`settings.${descKey}`)}</p>
                  </div>
                </div>
              ))}
            </div>
          </CollapsibleSection>

          {/* Hier stand „Warum ist eine Verifizierung noetig?" als dauerhafte
              Box. Das ist Erklaerung, kein geltender Zustand — sie steht jetzt
              in der Anleitung, der Hilfe-Verweis unten zeigt darauf (0.1.12). */}

          {/* Konto-Anker — aufklappbare Karte (Struktur A, Aufgabe 510c). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskAnchorTitle')}
            leading={<SectionTile icon={ShieldCheck} tone="blue" />}
            isOpen={openSection === 'eudi'}
            onToggle={() => toggleSection('eudi')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.fskAnchorDesc')}</p>

              {currentEudiHash ? (
                <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                  <p className="font-medium">{t('settings.fskEudiHashActive')}</p>
                  <p className="text-fg-muted font-mono mt-0.5 break-all">{currentEudiHash}</p>
                </NoticeBox>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-fg-muted">{t('settings.fskAnchorGenerateIntro')}</p>
                  <Button
                    variant="secondary"
                    block
                    disabled={generating}
                    aria-label={t('settings.fskEudiHashGenerateBtn')}
                    onClick={async () => {
                      if (generating) return;
                      setGenerating(true);
                      try {
                        const candidate = generateEudiHashCandidate();
                        // 662: Konto-Anker neu erzeugt → dieses Gerät ist das erste
                        // des Kontos, also auch das Konto-Geheimnis sicherstellen
                        // (client-only Seed für Sync-/Cloud-Schlüssel).
                        ensureAccountSecret();
                        await registerEudiHash(candidate);
                        setCurrentEudiHash(candidate);
                      } finally {
                        setGenerating(false);
                      }
                    }}
                  >
                    <KeyRound size={18} aria-hidden="true" />
                    {generating ? t('common.loading') : t('settings.fskEudiHashGenerateBtn')}
                  </Button>
                  <p className="text-xs text-fg-muted">{t('settings.fskEudiHashOneTimeHint')}</p>
                </div>
              )}

              {/* 1056b: Hier standen die Stufen-Pillen (FSK 6/12/16/18) und der
                  Knopf „Bestätigen", der die gewählte Stufe an
                  `/fsk/eudi-upgrade` meldete. Beides ist weg — ein Konto stuft
                  sich nicht mehr selbst ein (P1), und der Endpunkt existiert
                  nicht mehr. Der Anker darüber bleibt: er ist der Konto-
                  Treffpunkt für Gerätekopplung, Wiederherstellung und
                  Sperrbildschirm, kein Alters-Nachweis. */}

              <p className="text-xs text-fg-muted text-center">
                {t('settings.fskAnchorHint')}
              </p>
            </div>
          </CollapsibleSection>

          <HelpLink
            file="2 Mein Konto Bedienung.md"
            section="Alter bestätigen (Alters-Verifizierung / FSK)"
            label={t('settings.fskHelpLink')}
            onOpenHelp={onOpenHelp}
          />

        </div>
      </div>
    </div>
  );
}
