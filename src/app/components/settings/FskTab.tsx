import { useState, useMemo } from "react";
import { Shield, ShieldCheck, Check, KeyRound, Info } from "lucide-react";
import { loadIdentity } from "@/app/auth/identity";
import { loadFsk } from "@/app/auth/fsk";
import { registerEudiHash, getEudiHash, generateEudiHashCandidate } from "@/app/auth/identity";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import { upgradeFskViaEudi } from "@/app/lib/fsk-actions";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import GuardianLockNotice from "../GuardianLockNotice";
import HelpLink from "../HelpLink";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import ChoicePills from "../ChoicePills";

interface FskTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onFskUpdated?: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function FskTab({ onBack, t, onFskUpdated, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: FskTabProps) {
  const [fskSelectedLevel, setFskSelectedLevel] = useState<0 | 6 | 12 | 16 | 18 | null>(null);
  // Struktur A: Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<"overview" | "eudi" | null>(null);
  const toggleSection = (key: "overview" | "eudi") =>
    setOpenSection((cur) => (cur === key ? null : key));
  const [verifying, setVerifying] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [currentEudiHash, setCurrentEudiHash] = useState<string | null>(() => getEudiHash());
  // Ergebnis der EUDI-Verifizierung als kanonische Hinweis-Box (Struktur A,
  // Aufgabe 510c) — ersetzt den früheren per document.createElement gebauten
  // Toast. accent = Server bestätigt, warning = lokal gesetzt (Server holt nach).
  const [verifyResult, setVerifyResult] = useState<{ tone: "accent" | "warning"; text: string } | null>(null);

  const identity = useMemo(() => loadIdentity(), []);

  const fsk = loadFsk();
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

          {/* 989: Steht die Stufe vom Verwalter (FSK 0/6, method „parent"), sagt
              das der Hinweis samt Namen. Bewusst OHNE Sperre: der eigene Weg
              nach oben (EUDI) bleibt offen — der Verwalter justiert nur 0↔6,
              ab FSK 12 hat er ohnehin nichts mehr zu sagen (694/987). */}
          <GuardianLockNotice kategorie="fsk" />

          {/* Testphase-Hinweis (555a/555d): die freie FSK-Wahl ist jetzt gewollt
              und normal — kein Mangel. Der echte EUDI-Bind kommt erst zum Live-
              Gang. Prominent oben, kanonische Hinweis-Box (info). */}
          <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />}>
            <p className="font-semibold">{t('settings.fskTestphaseTitle')}</p>
            <p className="mt-1">{t('settings.fskTestphaseText')}</p>
          </NoticeBox>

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
              in der Anleitung, der Hilfe-Verweis unten zeigt darauf (0.1.12).
              Der Testphasen-Hinweis oben bleibt: der gilt gerade. */}

          {/* EUDI-Verifizierung — aufklappbare Karte (Struktur A, Aufgabe 510c). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskEudiVerifyTitle')}
            leading={<SectionTile icon={ShieldCheck} tone="blue" />}
            isOpen={openSection === 'eudi'}
            onToggle={() => toggleSection('eudi')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.fskEudiVerifyDesc')}</p>

              {currentEudiHash ? (
                <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                  <p className="font-medium">{t('settings.fskEudiHashActive')}</p>
                  <p className="text-fg-muted font-mono mt-0.5 break-all">{currentEudiHash}</p>
                </NoticeBox>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-fg-muted">{t('settings.fskEudiHashGenerateIntro')}</p>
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

              {currentEudiHash && (
                <div className="space-y-3">
                  <div>
                    <p className="text-xs text-fg-muted mb-2">{t('settings.fskEudiSelectLevel')}</p>
                    <ChoicePills
                      ariaLabel={t('settings.fskEudiSelectLevel')}
                      options={[
                        { value: '6', label: 'FSK 6' },
                        { value: '12', label: 'FSK 12' },
                        { value: '16', label: 'FSK 16' },
                        { value: '18', label: 'FSK 18' },
                      ]}
                      value={String(fskSelectedLevel ?? fsk?.level ?? 6)}
                      onChange={(v) => setFskSelectedLevel(Number(v) as 6 | 12 | 16 | 18)}
                    />
                  </div>

                  <Button
                    onClick={async () => {
                      if (verifying) return;
                      const hash = currentEudiHash;
                      if (!hash) return;
                      const level = (fskSelectedLevel ?? fsk?.level ?? 6) as 6 | 12 | 16 | 18;
                      setVerifying(true);
                      setVerifyResult(null);
                      // 611j: Liegt der EUDI-Hash lokal, aber kam die Server-
                      // Registrierung (Konto-Anker) nie an, heilt das spätere
                      // FSK-Upgrade den Anker NICHT — "Bestätigen" zeigt grün,
                      // ohne dass ein Anker existiert (stille Falle). Darum den
                      // Hash hier vor dem Upgrade einmal anbieten. Idempotent:
                      // ist der Anker schon da, ändert sich nichts.
                      await registerEudiHash(hash);
                      // Gemeinsame Kern-Aktion (441h): signiert den Eigentümer-
                      // Nachweis (`<id>eudi_upgrade<level><ts>`, Aufgabe 284), meldet
                      // die Stufe an /fsk/eudi-upgrade und schreibt den verifizierten
                      // FSK-Status. serverOk=false → lokal gesetzt, Server holt nach.
                      let serverOk = false;
                      if (identity) {
                        ({ serverOk } = await upgradeFskViaEudi(identity, level, hash));
                      }
                      onFskUpdated?.();
                      setVerifyResult({
                        tone: serverOk ? 'accent' : 'warning',
                        text: serverOk
                          ? t('settings.fskEudiVerifySuccess', { level })
                          : t('settings.fskEudiVerifyOfflineNote', { level }),
                      });
                      setVerifying(false);
                    }}
                    disabled={verifying}
                    block
                  >
                    <ShieldCheck size={18} aria-hidden="true" />
                    {verifying ? t('common.loading') : t('settings.fskEudiVerifyBtn')}
                  </Button>

                  {verifyResult && (
                    <NoticeBox
                      tone={verifyResult.tone}
                      icon={verifyResult.tone === 'accent'
                        ? <Check size={16} aria-hidden="true" />
                        : <Shield size={16} aria-hidden="true" />}
                    >
                      {verifyResult.text}
                    </NoticeBox>
                  )}
                </div>
              )}

              <p className="text-xs text-fg-muted text-center">
                {t('settings.fskEudiVerifyHint')}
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
