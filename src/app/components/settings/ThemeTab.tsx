import { useState, useEffect, useRef } from "react";
import { useTranslation } from "@/i18n/react";
import { Sun, Moon, SunMoon, Check, RotateCcw, ImageIcon, Trash2, Plus, Share2, Camera, Copy, X, AlertCircle, XCircle } from "lucide-react";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import ScannedElsewhereNotice from "@/app/components/ScannedElsewhereNotice";
import ColorPicker, { type ColorPickerOption } from "../ColorPicker";
import EventColorField from "../EventColorField";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { APPEARANCE_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import ActionRow from "../ActionRow";
import SettingsCard from "../SettingsCard";
import Button from "../Button";
import { MEDIA_SURFACE, MEDIA_SURFACE_HOVER } from "../MediaOverlay";
import ThemeSharePreview from "../ThemeSharePreview";
import QrCodeTile from "../QrCodeTile";
import {
  loadTheme,
  saveTheme,
  applyTheme,
  DEFAULT_THEME,
  accentColorOf,
  accentPatch,
  FONT_STACK,
  loadThemeProfiles,
  addThemeProfile,
  deleteThemeProfile,
  themesEqual,
  encodeThemeShare,
  decodeThemeShare,
  buildThemeShareUrl,
  type ThemeConfig,
  type SavedTheme,
  type TintChoice,
  type IconVivid,
  type FontSize,
  type FontChoice,
  type Roundness,
  type Density,
} from "@/app/lib/theme";
import { ConfirmDialog } from "../ui/AppDialog";
import {
  loadBackgroundSettings,
  saveBackgroundSettings,
  applyBackground,
  getBackgroundImage,
  setBackgroundImage,
  clearBackgroundImage,
  readImageFile,
  type BackgroundSettings,
  type BgOverlay,
} from "@/app/lib/background";
import {
  loadHeaderAppearance,
  saveHeaderAppearance,
  getHeaderImage,
  setHeaderImage,
  clearHeaderImage,
  readHeaderImageFile,
  BACK_ICONS,
  type HeaderAppearance,
  type HeaderBackIcon,
  type HeaderProfileSize,
} from "@/app/lib/header-appearance";
import {
  DASHBOARD_COLUMNS_DEFAULT,
  loadDashboardColumns,
  saveDashboardColumns,
  type DashboardColumns,
} from "@/app/lib/dashboard-tiles";
import TextField from "../TextField";
import { Group, Row, SwitchRow } from "./SettingsGroup";

// Repräsentative Fleck-Farbe (theme-unabhängig, nur zur Anzeige in der Reihe).
// Feste Helligkeit, damit der Farbton der einzige Unterschied ist — so auch
// für Aras (leicht farbenblind) über die Position + den Namen unterscheidbar.
// Die Reihe selbst ist der kanonische Baustein `ColorPicker` (0.1.42); hier
// stehen nur die Daten, weil die Wahl EIGENE Ton-Sätze sind: die fünf
// Tönungen, die kein Palette-Ton sind. Die Akzentfarbe hat seit 4319 die
// Farbwahl der ganzen App (`EventColorField`).
const TINT_SWATCH: Record<TintChoice, string> = {
  neutral: "oklch(0.6 0 0)",
  blue: "oklch(0.6 0.05 252)",
  green: "oklch(0.6 0.05 150)",
  violet: "oklch(0.6 0.05 300)",
  warm: "oklch(0.65 0.05 70)",
};

/**
 * Theme teilen (405f): das aktuelle Aussehen selbst-enthaltend weitergeben
 * (Code/QR/Link, KEIN Server) und ein geteiltes Theme mit Vorschau übernehmen.
 * Es wandern nur Stil-Parameter mit — kein Hintergrundbild, keine Personendaten.
 */
function ThemeShareSection({
  cfg,
  onApply,
}: {
  cfg: ThemeConfig;
  onApply: (next: ThemeConfig) => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"share" | "receive">("share");

  // ── Weitergeben ──────────────────────────────────────────────────────────
  const code = encodeThemeShare(cfg);
  const url = buildThemeShareUrl(cfg);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);

  const copy = async (what: "code" | "link", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    } catch { /* Zwischenablage nicht verfügbar — Nutzer kann den Code ablesen */ }
  };

  const shareLink = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: t("settings.themeShare"), url });
        return;
      } catch { /* abgebrochen oder nicht unterstützt → auf Kopieren zurückfallen */ }
    }
    copy("link", url);
  };

  // ── Übernehmen ───────────────────────────────────────────────────────────
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ThemeConfig | null>(null);
  const [applied, setApplied] = useState(false);
  const scanRegionId = "theme-share-qr-scan";

  const tryDecode = (raw: string) => {
    const cfgIn = decodeThemeShare(raw);
    if (!cfgIn) { setError(t("settings.themeShareInvalid")); return; }
    setError("");
    setPreview(cfgIn);
  };

  // 1349g: Kamera-Leben und Erkennung kommen aus dem gemeinsamen Scanner. Diese
  // Stelle erwartet ein Erscheinungsbild — alles andere wird trotzdem ERKANNT
  // und benannt, statt wie früher als „kein gültiger Erscheinungsbild-Code"
  // abgetan zu werden. Ein gescannter Haus-Code war nie ungültig; er gehörte
  // nur woanders hin.
  const {
    scanning, cameraError, other: scannedOther,
    start: startScanner, stop: stopScanner, restart: rescan,
  } = useCodeScanner({
    regionId: scanRegionId,
    expect: "theme",
    onMatch: (r) => { if (r.type === "theme") { setError(""); setPreview(r.config); } },
    noCameraText: t("settings.themeShareCameraError"),
  });

  // Beim Wechsel des Reiters den Scanner aufräumen (das Verlassen der
  // Komponente erledigt der Haken selbst).
  useEffect(() => { if (tab !== "receive") stopScanner(); }, [tab, stopScanner]);

  const applyPreview = () => {
    if (!preview) return;
    onApply(preview);
    setApplied(true);
    setPreview(null);
    setInput("");
  };

  const resetReceive = () => { setPreview(null); setApplied(false); setError(""); setInput(""); };

  return (
    <Group title={t("settings.themeShare")}>
      <div className="p-3 space-y-3">
        <ChoicePills<"share" | "receive">
          value={tab}
          onChange={(v) => { setTab(v); setError(""); }}
          ariaLabel={t("settings.themeShare")}
          options={[
            { value: "share", label: t("settings.themeShareTabShare") },
            { value: "receive", label: t("settings.themeShareTabReceive") },
          ]}
        />

        {tab === "share" ? (
          <div className="space-y-3">
            {/* QR-Bild des Teilen-Links — einheitliche Schablone (599l): QrCodeTile.
                Aregoland-eigener Code, daher gleicher Look wie alle QR; KEIN
                Typ-Stempel (Theme-Teilen hat seinen eigenen Übernehmen-Reiter,
                der universelle Scanner liest ihn nicht). */}
            <div className="flex flex-col items-center gap-2">
              <QrCodeTile value={url} ariaLabel={t("settings.themeShareQrAlt")} maxWidthClass="max-w-[200px]" />
            </div>

            {/* Code zum Ablesen/Einfügen + Kopieren */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-fg">{t("settings.themeShareCode")}</p>
              <div className="flex items-center gap-2 bg-surface-2 border border-line rounded-xl px-3 py-2">
                <span className="flex-1 font-mono text-sm text-fg tracking-wide break-all">{code}</span>
                <button
                  type="button"
                  onClick={() => copy("code", code)}
                  aria-label={t("settings.themeShareCopyCode")}
                  className="w-11 h-11 shrink-0 flex items-center justify-center rounded-lg text-fg-muted hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {copied === "code" ? <Check size={16} className="text-accent" aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                </button>
              </div>
            </div>

            <Button variant="secondary" size="sm" block onClick={shareLink}>
              <Share2 size={16} aria-hidden="true" />
              {copied === "link" ? t("settings.themeShareLinkCopied") : t("settings.themeShareLink")}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {applied ? (
              <div className="flex flex-col items-center text-center gap-3 py-4">
                <div className="w-14 h-14 rounded-full bg-accent-soft flex items-center justify-center">
                  <Check size={28} className="text-accent" aria-hidden="true" />
                </div>
                <p className="text-sm font-medium text-fg">{t("settings.themeShareApplied")}</p>
                <Button variant="secondary" size="sm" onClick={resetReceive}>{t("common.done")}</Button>
              </div>
            ) : preview ? (
              <div className="space-y-3">
                <ThemeSharePreview config={preview} />
                <div className="flex gap-2">
                  <Button className="flex-1" onClick={applyPreview}>
                    <Check size={16} aria-hidden="true" />
                    {t("settings.themeShareApply")}
                  </Button>
                  <Button variant="secondary" className="flex-1 border border-line" onClick={resetReceive}>
                    <XCircle size={16} aria-hidden="true" />
                    {t("settings.themeShareDiscard")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Code/Link einfügen */}
                <div className="flex gap-2">
                  <TextField
                    value={input}
                    onChange={(v) => { setInput(v); setError(""); }}
                    onKeyDown={(e) => { if (e.key === "Enter" && input.trim()) tryDecode(input.trim()); }}
                    placeholder={t("settings.themeShareInputPlaceholder")}
                    ariaLabel={t("settings.themeShareInputLabel")}
                    size="sm"
                    className="flex-1 min-w-0"
                  />
                  <Button size="sm" onClick={() => tryDecode(input.trim())} disabled={!input.trim()}>
                    {t("settings.themeShareRead")}
                  </Button>
                </div>

                {/* QR scannen */}
                {scanning ? (
                  /* bg-black bleibt: das ist die Flaeche, auf der das Kamerabild
                     laeuft — Inhalt, keine Theme-Flaeche (0.1.27). */
                  <div className="relative rounded-2xl overflow-hidden border border-line bg-black">
                    <div id={scanRegionId} className="w-full" />
                    {/* Der Knopf liegt AUF dem Kamerabild → Aufschrift auf Medien
                        (0.1.27). `text-fg` war im Hell-Theme dunkel auf Schwarz. */}
                    <button
                      type="button"
                      onClick={stopScanner}
                      aria-label={t("common.close")}
                      className={`absolute top-2 end-2 z-10 w-11 h-11 flex items-center justify-center rounded-lg ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <Button variant="secondary" size="sm" block onClick={startScanner}>
                    <Camera size={16} aria-hidden="true" />
                    {t("settings.themeShareOpenCamera")}
                  </Button>
                )}

                {/* 1349g: Ein erkannter Code, der hier nicht hingehört. Vorher
                    stand darauf „Das ist kein gültiger Erscheinungsbild-Code" —
                    was nicht stimmte: ein Haus-Code ist gültig, nur eben
                    woanders zuhause. Jetzt wird er benannt. */}
                <ScannedElsewhereNotice result={scannedOther ?? null} onRetry={rescan} />

                {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
                <LiveRegion tone="assertive">
                  {(error || cameraError) && (
                    <NoticeBox tone="danger" icon={<AlertCircle size={14} aria-hidden="true" />}>
                      {error || cameraError}
                    </NoticeBox>
                  )}
                </LiveRegion>
              </div>
            )}
          </div>
        )}
      </div>
    </Group>
  );
}

/**
 * The groups of Einstellungen › Erscheinungsbild (4946f, card 2.4.35). Header
 * and scroll container come from the caller (`AppearanceTab`). Since 4946f no
 * accordion: each group is a head + ONE card (`SettingsGroup`), rows divided,
 * no explanation sentences — the same principle as 4936p/4937l/4943g.
 */
export function ThemeSettingsSections() {
  const { t } = useTranslation();
  const [cfg, setCfg] = useState<ThemeConfig>(loadTheme);

  // 725: Raster-Spaltenzahl der Startseite (2 oder 3). Eigene Einstellung (pro
  // Gerät in localStorage), kein Teil des ThemeConfig — hier unter
  // Erscheinungsbild gebündelt, weil es das Aussehen der Startseite steuert.
  const [dashColumns, setDashColumns] = useState<DashboardColumns>(() => loadDashboardColumns());
  const changeDashColumns = (cols: DashboardColumns) => {
    setDashColumns(cols);
    saveDashboardColumns(cols);
  };

  // Jede Änderung sofort anwenden (Live-Vorschau) und speichern.
  const update = (patch: Partial<ThemeConfig>) => {
    setCfg((prev) => {
      const next = { ...prev, ...patch };
      applyTheme(next);
      saveTheme(next);
      return next;
    });
  };

  // Komplette Einstellung ersetzen (ein gespeichertes Theme übernehmen).
  const applyConfig = (next: ThemeConfig) => {
    setCfg(next);
    applyTheme(next);
    saveTheme(next);
  };

  // Benannte Themes (405e) — speichern, umschalten, löschen. Alles pro Gerät.
  const [profiles, setProfiles] = useState<SavedTheme[]>(loadThemeProfiles);
  // 4946f: „Jetzige Einstellung speichern" opens a name field inside the card
  // (the „Neuer Reiter" pattern, 4936p); the save dialog went.
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SavedTheme | null>(null);

  // Das gerade aktive Theme: das gespeicherte, dessen Stil-Parameter mit der
  // aktuellen Einstellung übereinstimmen. Sobald der Nutzer etwas verstellt,
  // passt keins mehr → nichts ist markiert (ungespeicherte Änderung).
  const activeId = profiles.find((p) => themesEqual(p.config, cfg))?.id ?? null;

  const handleSaveTheme = () => {
    const name = newName.trim();
    if (!name) return;
    // 1445s: Das Theme steht sofort in der Liste — abgelegt ist es damit nicht.
    // Ging das nicht, sagt es die Karte oben; `stored` ist die einzige ehrliche
    // Auskunft darueber (frueher warf diese Stelle und riss die App mit).
    setProfiles(addThemeProfile(name, cfg).list);
    setNewName("");
    setNaming(false);
  };

  const handleDeleteTheme = () => {
    if (!deleteTarget) return;
    setProfiles(deleteThemeProfile(deleteTarget.id).list);
    setDeleteTarget(null);
  };

  // Hintergrundbild (405d) — bewusst NICHT Teil von ThemeConfig: das Bild bleibt
  // lokal und wandert beim Teilen nicht mit. Bild liegt in IndexedDB (async
  // geladen), die Stärke des Lesbarkeits-Schutzes in localStorage.
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [bgImage, setBgImage] = useState<string | null>(null);
  const [bgSettings, setBgSettings] = useState<BackgroundSettings>(loadBackgroundSettings);
  const [bgError, setBgError] = useState<string | null>(null);

  useEffect(() => {
    getBackgroundImage().then(setBgImage);
  }, []);

  // Nach jeder Änderung den Hintergrund neu anwenden und App-weit verkünden.
  const applyAndAnnounce = (image: string | null, settings: BackgroundSettings) => {
    applyBackground(image, settings);
    window.dispatchEvent(new Event("aregoland-background-updated"));
  };

  const handlePickBackground = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // erlaubt erneute Auswahl derselben Datei
    if (!file) return;
    setBgError(null);
    try {
      const dataUrl = await readImageFile(file);
      await setBackgroundImage(dataUrl);
      setBgImage(dataUrl);
      applyAndAnnounce(dataUrl, bgSettings);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "";
      setBgError(reason === "too-large" ? t("settings.bgImageTooLarge") : t("settings.bgImageInvalid"));
    }
  };

  const handleRemoveBackground = async () => {
    await clearBackgroundImage();
    setBgImage(null);
    setBgError(null);
    applyAndAnnounce(null, bgSettings);
  };

  const updateBgOverlay = (overlay: BgOverlay) => {
    const next = { ...bgSettings, overlay };
    setBgSettings(next);
    saveBackgroundSettings(next);
    applyAndAnnounce(bgImage, next);
  };

  // Kopf-Personalisierung (723a) — austauschbare Symbole, Profil-Größe und ein
  // eigenes Kopf-Hintergrundbild. Wie das App-Hintergrundbild bewusst NICHT Teil
  // des teilbaren Erscheinungsbilds: alles bleibt lokal pro Gerät. saveHeader…/
  // setHeaderImage feuern selbst das Update-Ereignis, das der AppHeader hört
  // (Live-Vorschau).
  const headerFileRef = useRef<HTMLInputElement>(null);
  const [header, setHeader] = useState<HeaderAppearance>(loadHeaderAppearance);
  const [headerImage, setHeaderImg] = useState<string | null>(null);
  const [headerError, setHeaderError] = useState<string | null>(null);

  useEffect(() => {
    getHeaderImage().then(setHeaderImg);
  }, []);

  const updateHeader = (patch: Partial<HeaderAppearance>) => {
    setHeader((prev) => {
      const next = { ...prev, ...patch };
      saveHeaderAppearance(next);
      return next;
    });
  };

  const handlePickHeaderImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setHeaderError(null);
    try {
      const dataUrl = await readHeaderImageFile(file);
      await setHeaderImage(dataUrl);
      setHeaderImg(dataUrl);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "";
      setHeaderError(reason === "too-large" ? t("settings.bgImageTooLarge") : t("settings.bgImageInvalid"));
    }
  };

  const handleRemoveHeaderImage = async () => {
    await clearHeaderImage();
    setHeaderImg(null);
    setHeaderError(null);
  };

  // Symbol-Auswahl als Radio-Karten: jede Option zeigt den echten Glyph.
  const backIconOptions = (Object.keys(BACK_ICONS) as HeaderBackIcon[]).map((value) => {
    const Icon = BACK_ICONS[value];
    return { value, label: t(`settings.headerBackIcon_${value}`), icon: <Icon size={18} /> };
  });

  const tintOptions: ColorPickerOption<TintChoice>[] = [
    { value: "neutral", label: t("settings.themeColorNeutral"), color: TINT_SWATCH.neutral },
    { value: "blue", label: t("settings.themeColorBlue"), color: TINT_SWATCH.blue },
    { value: "green", label: t("settings.themeColorGreen"), color: TINT_SWATCH.green },
    { value: "violet", label: t("settings.themeColorViolet"), color: TINT_SWATCH.violet },
    { value: "warm", label: t("settings.themeColorWarm"), color: TINT_SWATCH.warm },
  ];


  // 4946f: the readability hint, the image notes and the sentences under every
  // head went from the page; the guide („Mehr zum Erscheinungsbild", the help
  // link at the bottom of `AppearanceTab`) carries them.
  return (
    <>
      {/* 1445s: Erscheinungsbild und gesicherte Themes sind gewaehlte
          Einstellungen, also Inhalt — nimmt der Speicher sie nicht an, steht das
          hier. Bis 1445s warf diese Stelle statt es zu sagen: der Fehler flog
          aus dem State-Updater von `update()`, der an JEDEM Regler dieser Seite
          haengt, bis in die `AppErrorBoundary` — Vollbild-Absturz. */}
      <StorageFailureNotice
        keys={APPEARANCE_STORAGE_KEYS}
        title={t("settings.appearanceStorageFullTitle")}
        fullBody={t("settings.appearanceStorageFullBody")}
      />

      {/* Meine Erscheinungsbilder (405e) — speichern, umschalten, löschen */}
      <Group title={t("settings.themeProfiles")}>
        {profiles.length > 0 && (
          <div className="p-3">
            <ul className="space-y-2" aria-label={t("settings.themeProfiles")}>
              {profiles.map((p) => {
                const active = p.id === activeId;
                return (
                  <li key={p.id} className="flex items-center gap-2">
                    {/* Theme übernehmen — ganze Zeile, Touch-Ziel ≥ 44 px */}
                    <button
                      type="button"
                      onClick={() => applyConfig(p.config)}
                      aria-pressed={active}
                      className={`flex-1 flex items-center gap-2 min-h-[44px] px-3 rounded-xl border text-sm text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active
                          ? "border-accent bg-accent/10 text-accent font-medium"
                          : "border-line bg-surface-2 text-fg hover:brightness-110"
                      }`}
                    >
                      {/* Name as content: Android drops an aria-label on a toggle (3636). */}
                      <span className="sr-only">{t("settings.themeApply", { name: p.name })}</span>
                      <span className="w-5 shrink-0" aria-hidden="true">
                        {active && <Check size={18} strokeWidth={3} />}
                      </span>
                      <span className="flex-1 truncate" aria-hidden="true">{p.name}</span>
                      {active && (
                        <span className="text-[11px] uppercase tracking-wide" aria-hidden="true">
                          {t("settings.themeProfileActive")}
                        </span>
                      )}
                    </button>
                    {/* Löschen */}
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(p)}
                      aria-label={t("settings.themeDeleteProfile", { name: p.name })}
                      className="w-11 h-11 shrink-0 flex items-center justify-center rounded-xl border border-line text-fg-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div className="p-3">
          {naming ? (
            <div className="flex items-center gap-2">
              <TextField
                autoFocus
                value={newName}
                onChange={setNewName}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSaveTheme(); } }}
                maxLength={40}
                placeholder={t("settings.themeNamePlaceholder")}
                ariaLabel={t("settings.themeNameLabel")}
                className="flex-1 min-w-0"
              />
              <Button
                onClick={handleSaveTheme}
                disabled={!newName.trim()}
                size="icon"
                aria-label={t("settings.themeSaveTitle")}
                className="rounded-full"
              >
                <Check size={20} aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              block
              onClick={() => { setNewName(""); setNaming(true); }}
            >
              <Plus size={16} aria-hidden="true" />
              {t("settings.themeSaveCurrent")}
            </Button>
          )}
        </div>
      </Group>

      {/* Erscheinungsbild teilen (405f) — Code/QR/Link, selbst-enthaltend, kein Server */}
      <ThemeShareSection cfg={cfg} onApply={applyConfig} />

      <Group title={t("settings.themeGroupColors")}>
        {/* Hell oder Dunkel — the choices are rows of the card */}
        <div>
          <div className="p-3 pb-1">
            <p className="text-sm font-medium text-fg">{t("settings.themeAppearance")}</p>
          </div>
          <RadioCardGroup
            embedded
            ariaLabel={t("settings.themeAppearance")}
            value={cfg.mode}
            onChange={(mode) => update({ mode })}
            options={[
              { value: "system", label: t("settings.appearanceSystem"), icon: <SunMoon size={18} /> },
              { value: "light", label: t("settings.appearanceLight"), icon: <Sun size={18} /> },
              { value: "dark", label: t("settings.appearanceDark"), icon: <Moon size={18} /> },
            ]}
          />
        </div>
        <Row label={t("settings.themeAccent")}>
          {/* 4319: the colour choice of the whole app — the field shows the
              free colour where one is set; only its hue reaches the page. */}
          <EventColorField
            ariaLabel={t("settings.themeAccent")}
            value={accentColorOf(cfg)}
            onChange={(color) => update(accentPatch(color))}
            previewTitle={t("settings.themeAccent")}
          />
        </Row>
        <Row label={t("settings.themeBackground")}>
          <ColorPicker
            ariaLabel={t("settings.themeBackground")}
            options={tintOptions}
            showLabels
            value={cfg.bgTint}
            onChange={(bgTint) => update({ bgTint })}
          />
        </Row>
        <Row label={t("settings.themeText")}>
          <ColorPicker
            ariaLabel={t("settings.themeText")}
            options={tintOptions}
            showLabels
            value={cfg.textTint}
            onChange={(textTint) => update({ textTint })}
          />
        </Row>
        <Row label={t("settings.themeIcons")}>
          <ChoicePills<IconVivid>
            ariaLabel={t("settings.themeIcons")}
            value={cfg.iconVivid}
            onChange={(iconVivid) => update({ iconVivid })}
            options={[
              { value: "soft", label: t("settings.themeVividSoft") },
              { value: "standard", label: t("settings.themeVividStandard") },
            ]}
          />
          {/* Vorschau der mehrfarbigen Palette — bleibt immer bunt (Abschnitt C). */}
          <div className="flex gap-2 pt-1" aria-hidden="true">
            {(["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"] as const).map((tone) => (
              <span key={tone} className={`w-6 h-6 rounded-lg bg-icon-${tone}-solid`} />
            ))}
          </div>
        </Row>
      </Group>

      <Group title={t("settings.themeGroupFont")}>
        <Row label={t("settings.themeFontSize")}>
          <ChoicePills<FontSize>
            ariaLabel={t("settings.themeFontSize")}
            value={cfg.fontSize}
            onChange={(fontSize) => update({ fontSize })}
            options={[
              { value: "small", label: t("settings.fontSizeSmall") },
              { value: "normal", label: t("settings.fontSizeNormal") },
              { value: "large", label: t("settings.fontSizeLarge") },
              { value: "xlarge", label: t("settings.fontSizeXLarge") },
            ]}
          />
        </Row>
        <Row label={t("settings.themeFont")}>
          <ChoicePills<FontChoice>
            ariaLabel={t("settings.themeFont")}
            value={cfg.font}
            onChange={(font) => update({ font })}
            options={[
              { value: "system", label: t("settings.fontSystem") },
              { value: "serif", label: t("settings.fontSerif") },
              { value: "legible", label: t("settings.fontLegible") },
              { value: "dyslexic", label: t("settings.fontDyslexic") },
            ]}
          />
          {/* Schrift-Probe in der gewählten Schrift — so sieht man den Typ direkt. */}
          <p
            className="text-base text-fg pt-1"
            style={{ fontFamily: FONT_STACK[cfg.font] }}
          >
            {t("settings.themeFontPreview")}
          </p>
        </Row>
      </Group>

      {/* Hintergrundbild (405d) */}
      <Group title={t("settings.themeBgImage")}>
        <div className="p-3">
          <ImageChoice
            image={bgImage}
            previewAlt={t("settings.themeBgImagePreviewAlt")}
            previewClass="h-28"
            inputRef={fileInputRef}
            onPick={handlePickBackground}
            onRemove={handleRemoveBackground}
            error={bgError}
          />
        </div>
        <Row label={t("settings.bgImageProtect")}>
          <ChoicePills<BgOverlay>
            ariaLabel={t("settings.bgImageProtect")}
            value={bgSettings.overlay}
            onChange={updateBgOverlay}
            options={[
              { value: "light", label: t("settings.bgProtectLight") },
              { value: "medium", label: t("settings.bgProtectMedium") },
              { value: "strong", label: t("settings.bgProtectStrong") },
            ]}
          />
        </Row>
      </Group>

      {/* Kopf: Zurück-Symbol, Profil-Größe, Kopf-Hintergrundbild (723a; Menü-
          Symbol entfällt mit dem zusammengelegten Profil-Menü, 0.1.1) */}
      <Group title={t("settings.headerAppearance")}>
        <div>
          <div className="p-3 pb-1">
            <p className="text-sm font-medium text-fg">{t("settings.headerBackIcon")}</p>
          </div>
          <RadioCardGroup<HeaderBackIcon>
            embedded
            ariaLabel={t("settings.headerBackIcon")}
            options={backIconOptions}
            value={header.backIcon}
            onChange={(backIcon) => updateHeader({ backIcon })}
          />
        </div>
        <Row label={t("settings.headerProfileSize")}>
          <ChoicePills<HeaderProfileSize>
            ariaLabel={t("settings.headerProfileSize")}
            value={header.profileSize}
            onChange={(profileSize) => updateHeader({ profileSize })}
            options={[
              { value: "normal", label: t("settings.headerProfileNormal") },
              { value: "large", label: t("settings.headerProfileLarge") },
              { value: "xlarge", label: t("settings.headerProfileXLarge") },
            ]}
          />
        </Row>
        <Row label={t("settings.headerBgImage")}>
          <ImageChoice
            image={headerImage}
            previewAlt={t("settings.headerBgImagePreviewAlt")}
            previewClass="h-16"
            inputRef={headerFileRef}
            onPick={handlePickHeaderImage}
            onRemove={handleRemoveHeaderImage}
            error={headerError}
          />
        </Row>
      </Group>

      <Group title={t("settings.themeGroupLayout")}>
        <Row label={t("settings.themeRoundness")}>
          <ChoicePills<Roundness>
            ariaLabel={t("settings.themeRoundness")}
            value={cfg.roundness}
            onChange={(roundness) => update({ roundness })}
            options={[
              { value: "square", label: t("settings.roundnessSquare") },
              { value: "normal", label: t("settings.roundnessNormal") },
              { value: "round", label: t("settings.roundnessRound") },
            ]}
          />
        </Row>
        <Row label={t("settings.themeDensity")}>
          <ChoicePills<Density>
            ariaLabel={t("settings.themeDensity")}
            value={cfg.density}
            onChange={(density) => update({ density })}
            options={[
              { value: "compact", label: t("settings.densityCompact") },
              { value: "normal", label: t("settings.densityNormal") },
              { value: "airy", label: t("settings.densityAiry") },
            ]}
          />
        </Row>
        {/* Startseite-Kacheln: Raster 2 oder 3 Spalten (725). Reihenfolge/
            Sichtbarkeit der Kacheln bleibt unter „App-Einstellungen". */}
        <Row label={t("settings.dashboardColumns")}>
          <ChoicePills<"2" | "3">
            ariaLabel={t("settings.dashboardColumns")}
            value={String(dashColumns) as "2" | "3"}
            onChange={(v) => changeDashColumns(v === "3" ? 3 : 2)}
            options={[
              { value: "2", label: t("settings.dashboardColumns2") },
              { value: "3", label: t("settings.dashboardColumns3") },
            ]}
          />
        </Row>
        {/* Animationen (405c) — „An" = Bewegung erlaubt. */}
        <SwitchRow
          label={t("settings.themeMotion")}
          checked={!cfg.reduceMotion}
          onChange={(on) => update({ reduceMotion: !on })}
        />
      </Group>

      {/* Zurücksetzen */}
      <SettingsCard padding="none">
        <ActionRow
          icon={<RotateCcw size={18} aria-hidden="true" />}
          title={t("settings.themeReset")}
          actionLabel={t("settings.themeResetAction")}
          onAction={() => {
            update(DEFAULT_THEME);
            // 3382aj: the tiles per row belong to the appearance as well.
            changeDashColumns(DASHBOARD_COLUMNS_DEFAULT);
          }}
        />
      </SettingsCard>

      {/* Theme löschen — Bestätigung (405e) */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title={t("settings.themeDeleteTitle")}
        description={deleteTarget ? t("settings.themeDeleteDesc", { name: deleteTarget.name }) : ""}
        confirmLabel={t("settings.themeDeleteConfirm")}
        cancelLabel={t("settings.cancel")}
        variant="delete"
        onConfirm={handleDeleteTheme}
      />
    </>
  );
}

/**
 * „Bild wählen" for the app background and the head background (405d, 723a):
 * preview when an image is set, choose/change and remove, the red line when
 * the image is too large or none. The image stays on this device.
 */
function ImageChoice({
  image,
  previewAlt,
  previewClass,
  inputRef,
  onPick,
  onRemove,
  error,
}: {
  image: string | null;
  previewAlt: string;
  previewClass: string;
  inputRef: React.RefObject<HTMLInputElement>;
  onPick: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemove: () => void;
  error: string | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      {image && (
        <img
          src={image}
          alt={previewAlt}
          className={`w-full ${previewClass} object-cover rounded-xl border border-line`}
        />
      )}

      {/* verstecktes Datei-Feld, ausgelöst über den Knopf */}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onPick}
      />

      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          block
          onClick={() => inputRef.current?.click()}
        >
          <ImageIcon size={16} aria-hidden="true" />
          {image ? t("settings.bgImageChange") : t("settings.bgImageChoose")}
        </Button>
        {image && (
          <Button
            variant="danger"
            size="sm"
            onClick={onRemove}
            aria-label={t("settings.bgImageRemove")}
          >
            <Trash2 size={16} aria-hidden="true" />
            {t("settings.bgImageRemove")}
          </Button>
        )}
      </div>

      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
        {error && <p className="text-xs text-danger">{error}</p>}
      </LiveRegion>
    </div>
  );
}
