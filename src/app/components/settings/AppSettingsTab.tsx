import { useState, useEffect, useCallback } from "react";
import { useTranslation } from 'react-i18next';
import { RefreshCw, Download, Info, Globe, Palette } from "lucide-react";
import { LANGUAGES } from "@/app/lib/languages";
import AppHeader from "../AppHeader";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingsCard from "../SettingsCard";
import ListRow from "../ListRow";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import RadioCardGroup from "../RadioCardGroup";
import { ThemeSettingsSections } from "./ThemeTab";
import { AppLockSettingsSections } from "./AppLockTab";
import { StartScreenSettingsSections } from "./StartScreenSettingsTab";
import {
  isDesktopShell,
  getShellVersion,
  checkForShellUpdate,
  installShellUpdate,
  isAutoCheckEnabled,
  setAutoCheckEnabled,
  isAutoInstallEnabled,
  setAutoInstallEnabled,
  type ShellUpdate,
} from "@/app/lib/desktop-updater";

// Struktur A (0 App Modul.md 0.1.5, Aufgabe 510e): EINE Liste aus
// `CollapsibleSection variant="card"` — Sprache (teal), Startseite, App-Sperre
// und, nur in der Desktop-Hülle, Update (blau). Referenz ist die Menschen-
// Einstellungsseite.
//
// Aufgabe 606g („Erscheinungsbild buendeln"): Alles zum Aussehen (Hell/Dunkel,
// Farben, Schrift, Hintergrund, gespeicherte Erscheinungsbilder, Erscheinungsbild
// teilen — `ThemeSettingsSections`) liegt nun unter EINEM Dach „Erscheinungsbild"
// auf einer eigenen Unter-Seite (interner `view`-Zustand). In der Liste steht dafür
// ein Navigations-Eintrag (Palette-Symbol). Getrennt geblieben (eigene Einträge,
// KEIN Aussehen): Sprache, Startseite, App-Sperre, Desktop-Update.
// UI-Wort: „Theme" heißt überall „Erscheinungsbild" (en „Appearance").
// Der Akkordeon-Zustand ist seitenweit geteilt (`openSection`); Schlüssel sind
// app-weit eindeutige Strings.
type SectionKey = string | null;

/**
 * Aufgabe 493 — Selbst-Updater der Desktop-Hülle. Rendert NUR in der
 * Aregoland-Desktop-App (Tauri); im Browser/Android gibt der Aufrufer null
 * zurück, bevor diese Komponente überhaupt eingehängt wird.
 */
type CheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate" }
  | { kind: "available"; update: ShellUpdate }
  | { kind: "installing" }
  | { kind: "error" };

function DesktopUpdateSection({ isOpen, onToggle }: { isOpen: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const [version, setVersion] = useState<string | null>(null);
  const [state, setState] = useState<CheckState>({ kind: "idle" });
  const [autoCheck, setAutoCheck] = useState(isAutoCheckEnabled);
  const [autoInstall, setAutoInstall] = useState(isAutoInstallEnabled);

  useEffect(() => {
    let cancelled = false;
    getShellVersion()
      .then(v => { if (!cancelled) setVersion(v); })
      .catch(() => { /* Version optional — Anzeige fällt auf "unbekannt" zurück. */ });
    return () => { cancelled = true; };
  }, []);

  const handleCheck = useCallback(async () => {
    setState({ kind: "checking" });
    try {
      const update = await checkForShellUpdate();
      setState(update ? { kind: "available", update } : { kind: "upToDate" });
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  const handleInstall = useCallback(async (update: ShellUpdate) => {
    setState({ kind: "installing" });
    try {
      await installShellUpdate(update); // installiert + startet neu
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  const busy = state.kind === "checking" || state.kind === "installing";

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.desktopUpdate.title")}
      leading={<SectionTile icon={Download} tone="blue" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("settings.desktopUpdate.intro")}</p>

        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-fg-muted">{t("settings.desktopUpdate.versionLabel")}</span>
          <span className="text-sm font-semibold text-fg">
            {version ?? t("settings.desktopUpdate.versionUnknown")}
          </span>
        </div>

        {state.kind === "available" ? (
          <Button
            variant="primary"
            block
            onClick={() => handleInstall(state.update)}
            disabled={busy}
            aria-label={t("settings.desktopUpdate.install")}
          >
            <Download size={16} aria-hidden="true" />
            {t("settings.desktopUpdate.install")}
          </Button>
        ) : (
          <Button
            variant="secondary"
            block
            onClick={handleCheck}
            disabled={busy}
            aria-label={t("settings.desktopUpdate.check")}
          >
            <RefreshCw size={16} aria-hidden="true" className={state.kind === "checking" ? "animate-spin" : undefined} />
            {state.kind === "checking" ? t("settings.desktopUpdate.checking") : t("settings.desktopUpdate.check")}
          </Button>
        )}

        <div role="status" aria-live="polite" className="min-h-[1.25rem]">
          {state.kind === "installing" && (
            <p className="text-sm text-fg-muted">{t("settings.desktopUpdate.installing")}</p>
          )}
          {state.kind === "available" && (
            <p className="text-sm font-medium text-accent">
              {t("settings.desktopUpdate.available", { version: state.update.version })}
            </p>
          )}
          {state.kind === "upToDate" && (
            <p className="text-sm text-fg-muted">{t("settings.desktopUpdate.upToDate")}</p>
          )}
          {state.kind === "error" && (
            <p className="text-sm text-warning">{t("settings.desktopUpdate.checkError")}</p>
          )}
        </div>

        <SettingRow
          title={t("settings.desktopUpdate.autoCheck")}
          description={t("settings.desktopUpdate.autoCheckDesc")}
          checked={autoCheck}
          onChange={next => { setAutoCheck(next); setAutoCheckEnabled(next); }}
        />

        <SettingRow
          title={t("settings.desktopUpdate.autoInstall")}
          description={t("settings.desktopUpdate.autoInstallDesc")}
          checked={autoInstall}
          onChange={next => { setAutoInstall(next); setAutoInstallEnabled(next); }}
        />

        <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
          {t("settings.desktopUpdate.uacHint")}
        </NoticeBox>
      </div>
    </CollapsibleSection>
  );
}

interface AppSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function AppSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: AppSettingsTabProps) {
  const { t, i18n } = useTranslation();
  // Struktur A: Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  // 606g: Erscheinungsbild liegt auf einer eigenen Unter-Seite. `view` schaltet
  // zwischen der App-Einstellungs-Liste und der Erscheinungsbild-Seite; der
  // Akkordeon-Zustand wird beim Wechsel zurückgesetzt, damit jede Seite frisch
  // (alles zu) startet.
  const [view, setView] = useState<"list" | "appearance">("list");
  const openAppearance = () => { setOpenSection(null); setView("appearance"); };
  const closeAppearance = () => { setOpenSection(null); setView("list"); };

  const [selectedLang, setSelectedLang] = useState(
    () => LANGUAGES.find(l => l.code === localStorage.getItem('aregoland_language'))?.code
      ?? LANGUAGES.find(l => l.code === 'de')!.code
  );

  const applyLanguage = (code: string) => {
    const lang = LANGUAGES.find(l => l.code === code);
    if (!lang) return;
    setSelectedLang(lang.code);
    i18n.changeLanguage(lang.code);
    localStorage.setItem('aregoland_language', lang.code);
  };

  const languageOptions = LANGUAGES.map(l => ({
    value: l.code,
    label: l.name,
    icon: <span className="text-xl" aria-hidden="true">{l.flag}</span>,
  }));

  // Erscheinungsbild-Unter-Seite (606g): hostet die gesammelten Aussehen-Karten
  // (`ThemeSettingsSections`). Eigener Header mit Zurück zur App-Einstellungs-Liste.
  if (view === "appearance") {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={t('settings.appearanceSection')}
          onBack={closeAppearance}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
        />
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-4 max-w-lg mx-auto">
            <ThemeSettingsSections openSection={openSection} onToggle={toggleSection} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.appSettings')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t('settings.searchToggle') }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">

          {/* Sprache — kanonische Auswahl-Karten (RadioCardGroup) mit Flagge je
              Eintrag. Bei 27 Sprachen scrollt die Liste innerhalb der Karte. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.language')}
            leading={<SectionTile icon={Globe} tone="teal" />}
            isOpen={openSection === 'lang'}
            onToggle={() => toggleSection('lang')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.languageDesc')}</p>
              <div className="max-h-80 overflow-y-auto">
                <RadioCardGroup
                  ariaLabel={t('settings.language')}
                  value={selectedLang}
                  onChange={applyLanguage}
                  options={languageOptions}
                />
              </div>
            </div>
          </CollapsibleSection>

          {/* Startseite (516c) — Startseiten-Wahl, Dashboard-Kacheln, Wetter-
              Anzeige. War eine eigene Top-Level-Seite (StartScreenSettingsTab)
              und ist nun hier einsortiert: die Startseite ist die Einstiegs-
              Oberfläche der App, kein Inhalts-Modul; teilt sich den Akkordeon-
              Zustand der Seite. */}
          <StartScreenSettingsSections openSection={openSection} onToggle={toggleSection} />

          {/* Erscheinungsbild (606g) — alles zum Aussehen (Hell/Dunkel, Farben,
              Schrift, Hintergrund, gespeicherte Erscheinungsbilder, Teilen) liegt
              gebündelt auf einer eigenen Unter-Seite. Hier nur der Navigations-
              Eintrag dorthin (kanonische `ListRow` wie im Settings-Hauptmenü). */}
          <SettingsCard padding="none">
            <ListRow
              onClick={openAppearance}
              divider={false}
              ariaLabel={t('settings.appearanceSectionOpen')}
              icon={<div className="bg-icon-violet-soft p-2 rounded-lg text-icon-violet"><Palette size={20} aria-hidden="true" /></div>}
              label={t('settings.appearanceSection')}
              sublabel={t('settings.appearanceSectionDesc')}
            />
          </SettingsCard>

          {/* App-Sperre (514a) — geräte-lokale Sperre mit Biometrie/PIN, beide
              freiwillig. War eine eigene Top-Level-Seite, jetzt hier einsortiert
              (App-weite Sache); teilt sich den Akkordeon-Zustand der Seite. */}
          <AppLockSettingsSections openSection={openSection} onToggle={toggleSection} />

          {/* Aufgabe 493: Selbst-Updater nur in der Desktop-Hülle (Tauri). */}
          {isDesktopShell() && (
            <DesktopUpdateSection
              isOpen={openSection === 'desktop'}
              onToggle={() => toggleSection('desktop')}
            />
          )}

        </div>
      </div>
    </div>
  );
}
