import { useState, useEffect, useCallback, useRef } from "react";
import { useTranslation } from "@/i18n/react";
import { RefreshCw, Download, Info, Globe, PanelBottom, WifiOff } from "lucide-react";
import { LANGUAGES } from "@/app/lib/languages";
import i18n, { setLanguage, localeSize, rememberPendingLanguage, LANGUAGE_KEY } from "@/i18n/i18n";
import { reloadWithTransition } from "@/app/lib/boot-splash";
import { readLocal } from "@/app/lib/local-store";
import { formatBytes } from "@/app/lib/storage-limit";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import GuardianLockNotice from "../GuardianLockNotice";
import RadioCardGroup from "../RadioCardGroup";
import ProgressBar from "../ProgressBar";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import { StartScreenSettingsSections } from "./StartScreenSettingsTab";
import { StorageLimitSettingsSections } from "./StorageLimitTab";
import { AutoFetchLimitSettingsSections } from "./AutoFetchLimitTab";
import { TransferSpeedSection, TransferPrioritySection } from "./TransferSettingsTab";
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
import {
  loadDesktopBehavior,
  saveDesktopBehavior,
  DESKTOP_BEHAVIOR_DEFAULTS,
  type DesktopBehavior,
} from "@/app/lib/desktop-background";

// Struktur A (0 App Module.md 0.1.5, Aufgabe 510e): EINE Liste aus
// `CollapsibleSection variant="card"` — Sprache (teal), Startseite,
// Speicher-Limit und, nur in der Desktop-Hülle, Update (blau). Referenz ist die
// Menschen-Einstellungsseite.
//
// Erscheinungsbild (643a): NICHT mehr hier. Alles zum Aussehen liegt jetzt auf
// einer eigenen Top-Level-Seite (`AppearanceTab`), erreichbar über den Eintrag
// „Erscheinungsbild" in der Gruppe „App" (SettingsScreen).
//
// App-Sperre (1011b): NICHT mehr hier. Biometrie, PIN und die Sperre bei
// Untätigkeit liegen im Sicherheits-Bereich (Konto → Sicherheit), zusammen mit
// den Verbindungs-Sperren und der Selbst-Sperre — ein Thema, ein Ort.
//
// Diese Seite trägt nur die App-weiten Einstellungen: Sprache, Startseite,
// Speicher-Limit, Desktop-Update/Hintergrundbetrieb. Der Akkordeon-Zustand ist
// seitenweit geteilt (`openSection`); Schlüssel sind app-weit eindeutige Strings.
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
  // `offline` trennt die beiden Ursachen, die vorher beide als „Prüfe deine
  // Internetverbindung" herauskamen: wirklich kein Netz — oder die Abfrage
  // selbst ging schief, obwohl das Gerät online ist. Der zweite Fall schickte
  // den Nutzer auf die falsche Fährte (Aras suchte am Handy nach einem
  // Verbindungsproblem, das es nicht gab).
  | { kind: "error"; offline: boolean };

/** Ist das Gerät nachweislich ohne Netz? Nur dann darf die Meldung darauf zeigen. */
function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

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
      setState({ kind: "error", offline: isOffline() });
    }
  }, []);

  const handleInstall = useCallback(async (update: ShellUpdate) => {
    setState({ kind: "installing" });
    try {
      await installShellUpdate(update); // installiert + startet neu
    } catch {
      setState({ kind: "error", offline: isOffline() });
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
            <p className="text-sm text-warning">
              {t(state.offline
                ? "settings.desktopUpdate.checkErrorOffline"
                : "settings.desktopUpdate.checkError")}
            </p>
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

/**
 * Aufgabe 907f — Hintergrund-Betrieb der PC-App. Rendert NUR in der
 * Desktop-Hülle (wie die Update-Karte darüber).
 *
 * Die zwei Schalter gehören dem Nutzer (Aras, 907e): ob Aregoland mit dem PC
 * startet, und was das X macht. Läuft die App im Hintergrund weiter, kommen
 * ihre Erinnerungen auch ohne Netz — beendet der Nutzer sie wirklich, kommt
 * nichts, und das ist so gewollt.
 */
export function DesktopBackgroundSection({ isOpen, onToggle }: { isOpen: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const [behavior, setBehavior] = useState<DesktopBehavior>(DESKTOP_BEHAVIOR_DEFAULTS);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadDesktopBehavior().then(value => { if (!cancelled) setBehavior(value); });
    return () => { cancelled = true; };
  }, []);

  // Erst umschalten, wenn die Hülle es wirklich übernommen hat: Sonst stünde
  // hier „startet mit dem PC", während beim Betriebssystem nichts eingetragen
  // ist — die Einstellung wäre eine Behauptung.
  const apply = useCallback(async (next: DesktopBehavior) => {
    const vorher = behavior;
    setBehavior(next);
    const ok = await saveDesktopBehavior(next);
    setFailed(!ok);
    if (!ok) setBehavior(vorher);
  }, [behavior]);

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.desktopBackground.title")}
      leading={<SectionTile icon={PanelBottom} tone="blue" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("settings.desktopBackground.intro")}</p>

        <SettingRow
          title={t("settings.desktopBackground.startWithSystem")}
          description={t("settings.desktopBackground.startWithSystemDesc")}
          checked={behavior.startWithSystem}
          onChange={next => { void apply({ ...behavior, startWithSystem: next }); }}
        />

        <SettingRow
          title={t("settings.desktopBackground.closeToTray")}
          description={t("settings.desktopBackground.closeToTrayDesc")}
          checked={behavior.closeToTray}
          onChange={next => { void apply({ ...behavior, closeToTray: next }); }}
        />

        <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
          {t("settings.desktopBackground.hint")}
        </NoticeBox>

        <div role="status" aria-live="polite">
          {failed && (
            <p className="text-sm text-warning">{t("settings.desktopBackground.failed")}</p>
          )}
        </div>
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
  const { t } = useTranslation();
  // Struktur A: Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<SectionKey>(null);
  const toggleSection = (key: Exclude<SectionKey, null>) =>
    setOpenSection(prev => (prev === key ? null : key));

  // 2079: read through the storage door, not off the raw store — otherwise this
  // screen shows „Deutsch" while a choice that the full key store put on the
  // catch-up shelf (1445t) is not seen at all. This very display stood there
  // correctly in Support #129 and #135 while the app ran in another language.
  const [selectedLang, setSelectedLang] = useState(
    () => LANGUAGES.find(l => l.code === readLocal(LANGUAGE_KEY))?.code
      ?? LANGUAGES.find(l => l.code === 'de')!.code
  );

  // Card 0.30/0.31: Die Sprache liegt nicht mehr im Bündel — `setLanguage` lädt
  // sie (einmal, dann bleibt sie auf dem Gerät), merkt sie sich und räumt die
  // vorherige weg. Der Wechsel läuft damit genau wie die Wahl beim ersten Start:
  // Größe vorher sichtbar, Ladezustand sichtbar, und schlägt es fehl (nie
  // geladen + gerade kein Netz), sagt es das — statt still auf der alten Sprache
  // zu bleiben oder heimlich eine andere zu nehmen.
  const [langBusy, setLangBusy] = useState(false);
  const [langFailed, setLangFailed] = useState<string | null>(null);

  // Die Liste bleibt beim Laden wählbar: wer sich auf langsamer Leitung
  // umentscheidet, tippt gleich die nächste Sprache — die spätere Wahl gilt
  // (`setLanguage`, Card 0.31). Nur die jüngste Wahl stellt Ladebalken,
  // Fehler und Auswahl; eine überholte meldet nichts mehr (3205d).
  const langWahl = useRef(0);
  const applyLanguage = (code: string) => {
    const lang = LANGUAGES.find(l => l.code === code);
    if (!lang) return;
    const wahl = ++langWahl.current;
    setSelectedLang(lang.code);
    setLangBusy(true);
    setLangFailed(null);
    void setLanguage(lang.code)
      .catch(() => {
        if (wahl !== langWahl.current) return;
        // `setLanguage` ist schon auf die Sprache davor zurück — die zeigt die
        // Liste wieder (nicht ein Wert von vor einer überholten Wahl).
        setSelectedLang(i18n.language);
        setLangFailed(lang.code);
      })
      .finally(() => { if (wahl === langWahl.current) setLangBusy(false); });
  };

  const languageOptions = LANGUAGES.map(l => {
    const size = localeSize(l.code);
    return {
      value: l.code,
      label: l.name,
      // Die aktive Sprache liegt schon da — dort wäre eine Download-Größe eine
      // Falschaussage. Alle anderen müssen geholt werden (es bleibt immer nur
      // eine auf dem Gerät), darum steht die echte Größe daran.
      description: l.code === selectedLang
        ? t('settings.languageOnDevice')
        : size ? t('settings.languageSize', { size: formatBytes(size.gzipBytes) }) : undefined,
      icon: <span className="text-xl" aria-hidden="true">{l.flag}</span>,
    };
  });

  // 989: Sprache vom Verwalter gesetzt → Auswahl sichtbar, aber gesperrt.
  const { locked: languageLocked } = useGuardianLock("language");

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.appSettings')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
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
                {/* 989: Hat der Verwalter die Sprache fürs Kind gesetzt, bleibt
                    die Liste sichtbar (die gewählte Sprache behält ihre
                    Hervorhebung), ist aber gesperrt — Hinweis darunter. */}
                <RadioCardGroup
                  ariaLabel={t('settings.language')}
                  value={selectedLang}
                  onChange={applyLanguage}
                  options={languageOptions}
                  disabled={languageLocked}
                />
              </div>
              {langBusy && <ProgressBar form="indeterminate" label={t('settings.languageLoading')} />}
              {/* Ansage-Bereich steht vorher schon da (0.1.64): die Sprache ließ sich nicht
                  laden — kommt nach dem Tippen, sonst bliebe es beim Erscheinen stumm. */}
              <LiveRegion tone="assertive">
                {langFailed && (
                  <NoticeBox tone="warning" icon={<WifiOff size={14} aria-hidden="true" />}>
                    <div className="space-y-2">
                      <p>{t('settings.languageOffline')}</p>
                      {/* Der zweite Anlauf braucht einen frischen Start: der Browser
                          merkt sich den gescheiterten Ladeversuch und liefert in
                          dieser Sitzung immer denselben Fehler — auch mit Netz
                          (Card 0.31). Der Wunsch reist mit und wird beim Start
                          eingelöst. */}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => { rememberPendingLanguage(langFailed); reloadWithTransition(); }}
                      >
                        {t('settings.languageRetry')}
                      </Button>
                    </div>
                  </NoticeBox>
                )}
              </LiveRegion>
              <GuardianLockNotice kategorie="language" />
            </div>
          </CollapsibleSection>

          {/* Startseite (516c) — Startseiten-Wahl, Dashboard-Kacheln, Wetter-
              Anzeige. War eine eigene Top-Level-Seite (StartScreenSettingsTab)
              und ist nun hier einsortiert: die Startseite ist die Einstiegs-
              Oberfläche der App, kein Inhalts-Modul; teilt sich den Akkordeon-
              Zustand der Seite. */}
          <StartScreenSettingsSections openSection={openSection} onToggle={toggleSection} />

          {/* App-Sperre (Biometrie/PIN/Untätigkeit) stand hier bis 1011b und
              liegt jetzt im Sicherheits-Bereich (Konto → Sicherheit) — alle
              Schlösser an einem Ort. Kein Verweis-Stub hier: wer eine Sperre
              sucht, findet sie dort komplett. */}

          {/* Speicher-Limit (851) — geräte-lokale Obergrenze für den belegten
              Platz + Warnung/Nicht-doppeln; teilt sich den Akkordeon-Zustand. */}
          <StorageLimitSettingsSections openSection={openSection} onToggle={toggleSection} />

          {/* 870i: Große Dateien laden — ab wann fragt dieses Gerät nach, bevor
              es Bytes von selbst holt („nie fragen" eingeschlossen, Aras 870h).
              Steht direkt neben dem Speicher-Limit: beide beantworten dieselbe
              Frage, wie viel sich DIESES Gerät zieht. */}
          <AutoFetchLimitSettingsSections openSection={openSection} onToggle={toggleSection} />

          {/* 894 (0.36) — Tempo für ALLE Übertragungen: „nie schneller als X",
              einmal gesetzt statt bei jeder Datei neu. Steht neben „Große
              Dateien laden" und dem Speicher-Limit: alle drei beantworten, wie
              viel dieses Gerät sich zumutet. */}
          <TransferSpeedSection openSection={openSection} onToggle={toggleSection} />

          {/* Der Vorrang steht bei der Sache selbst (Menschen, Haus, Wolke in
              ihrer Modul-Einstellung; Sicherung und Nest bei den Geräten). Nur
              der Kreis hat keine eigene Einstellungs-Seite — sein Vorrang steht
              darum hier beim Tempo-Regler, damit er überhaupt einen Ort hat. */}
          <TransferPrioritySection
            kinds={["kreis"]}
            openSection={openSection}
            onToggle={toggleSection}
            hint={t("settings.transfer.priorityElsewhere")}
          />

          {/* Aufgabe 493: Selbst-Updater nur in der Desktop-Hülle (Tauri). */}
          {isDesktopShell() && (
            <DesktopUpdateSection
              isOpen={openSection === 'desktop'}
              onToggle={() => toggleSection('desktop')}
            />
          )}

          {/* Aufgabe 907f: Hintergrund-Betrieb — ebenfalls nur in der
              Desktop-Hülle. Startet Aregoland mit dem PC, und was macht das X? */}
          {isDesktopShell() && (
            <DesktopBackgroundSection
              isOpen={openSection === 'desktopBackground'}
              onToggle={() => toggleSection('desktopBackground')}
            />
          )}

        </div>
      </div>
    </div>
  );
}
