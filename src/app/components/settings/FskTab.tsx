import { useState, useMemo } from "react";
import { Shield, ShieldCheck, Check, KeyRound } from "lucide-react";
import { loadIdentity, getSigningKey } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { loadFsk, saveFsk, type FskStatus } from "@/app/auth/fsk";
import { registerEudiHash, getEudiHash, generateEudiHashCandidate } from "@/app/auth/identity";
import AppHeader from "../AppHeader";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";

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
  const [fskOverviewOpen, setFskOverviewOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [currentEudiHash, setCurrentEudiHash] = useState<string | null>(() => getEudiHash());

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
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.fskSection')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />
      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          {/* Aktueller Status — kanonische Status-Karte (Akzent = verifiziert,
              Warnung = noch nicht). */}
          <StatusCard
            tone={fsk?.verified ? "accent" : "warning"}
            icon={fsk?.verified ? <ShieldCheck size={20} aria-hidden="true" /> : <Shield size={20} aria-hidden="true" />}
            title={`FSK ${fsk?.level ?? 0} — ${fsk?.verified ? t('settings.fskVerified') : t('settings.fskNotVerified')}`}
            description={t('settings.fskCurrentStatus')}
          />

          {/* Stufen-Übersicht — als aufklappbare Karte (Struktur A). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskOverviewTitle', { defaultValue: 'FSK-Stufen' })}
            leading={<SectionTile icon={Shield} tone="indigo" />}
            isOpen={fskOverviewOpen}
            onToggle={() => setFskOverviewOpen((v) => !v)}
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

          {/* Erklaerung — kanonische Hinweis-Box (Warnung). */}
          <NoticeBox tone="warning" icon={<Shield size={20} aria-hidden="true" />}>
            <p className="font-semibold">{t('settings.fskWhyTitle')}</p>
            <p className="mt-1">{t('settings.fskWhyText')}</p>
          </NoticeBox>

          {/* EUDI Verifizierung */}
          <SettingsCard className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="bg-accent-soft p-2 rounded-lg text-accent">
                <ShieldCheck size={18} aria-hidden="true" />
              </div>
              <div>
                <p className="font-medium text-fg">{t('settings.fskEudiVerifyTitle')}</p>
                <p className="text-xs text-fg-muted">{t('settings.fskEudiVerifyDesc')}</p>
              </div>
            </div>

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
                  <div role="radiogroup" aria-label={t('settings.fskEudiSelectLevel')} className="grid grid-cols-4 gap-2">
                    {([6, 12, 16, 18] as const).map((stufe) => {
                      const selected = fskSelectedLevel ?? fsk?.level ?? 6;
                      const isActive = selected === stufe;
                      return (
                        <button
                          key={stufe}
                          type="button"
                          role="radio"
                          onClick={() => setFskSelectedLevel(stufe)}
                          aria-checked={isActive}
                          className={`min-h-[44px] py-3 rounded-xl font-medium text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                            isActive
                              ? 'bg-accent text-accent-fg ring-1 ring-accent'
                              : 'bg-surface-2 text-fg-muted hover:brightness-110'
                          }`}
                        >
                          FSK {stufe}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Button
                  onClick={async () => {
                    if (verifying) return;
                    const hash = currentEudiHash;
                    if (!hash) return;
                    const level = (fskSelectedLevel ?? fsk?.level ?? 6) as 6 | 12 | 16 | 18;
                    setVerifying(true);
                    let serverOk = false;
                    // Server-Hochstufung: /fsk/eudi-upgrade akzeptiert verified_age,
                    // berechnet daraus die FSK-Stufe (>=18→18, >=16→16, >=12→12, sonst 6).
                    // Wir senden die gewählte Stufe direkt als verified_age — passt 1:1.
                    // Der Server verlangt einen kryptografischen Nachweis, dass der
                    // Kontoinhaber selbst hochstuft (Aufgabe 284): wir signieren
                    // `<id>eudi_upgrade<level><ts>` mit dem eigenen Schlüssel. Public-
                    // Key wird mitgeschickt, da Kind-IDs nicht im Verzeichnis stehen.
                    if (identity) {
                      try {
                        const ts = new Date().toISOString();
                        const sig = await signData(getSigningKey(identity), identity.deviceId + 'eudi_upgrade' + level + ts);
                        const resp = await fetch('/fsk/eudi-upgrade', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            device_id: identity.deviceId,
                            verified_age: level,
                            signature: sig,
                            timestamp: ts,
                            public_key_jwk: identity.publicKeyJwk,
                          }),
                        });
                        serverOk = resp.ok;
                      } catch { serverOk = false; }
                    }
                    const updated: FskStatus = {
                      level,
                      verified: true,
                      verifiedAt: new Date().toISOString(),
                      method: 'eudi',
                      eudiHash: hash,
                    };
                    saveFsk(updated);
                    onFskUpdated?.();
                    const el = document.createElement('div');
                    el.className = 'fixed top-4 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 z-50 px-5 py-2.5 rounded-xl shadow-2xl text-sm font-medium ' + (serverOk ? 'bg-accent text-accent-fg' : 'bg-warning text-warning-fg');
                    el.textContent = serverOk
                      ? t('settings.fskEudiVerifySuccess', { level })
                      : t('settings.fskEudiVerifyOfflineNote', { level });
                    document.body.appendChild(el);
                    setTimeout(() => el.remove(), 3000);
                    setVerifying(false);
                  }}
                  disabled={verifying}
                  block
                >
                  <ShieldCheck size={18} aria-hidden="true" />
                  {verifying ? t('common.loading') : t('settings.fskEudiVerifyBtn')}
                </Button>
              </div>
            )}

            <p className="text-xs text-fg-muted text-center">
              {t('settings.fskEudiVerifyHint')}
            </p>
          </SettingsCard>

        </div>
      </div>
    </div>
  );
}
