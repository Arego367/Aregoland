import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Sun, Moon, Palette, Square, Type, Sparkles, Check, RotateCcw, ALargeSmall, CaseSensitive, Frame, Rows3, Zap, ImageIcon, Trash2, Bookmark, Plus, Share2, Camera, Copy, X, AlertCircle, XCircle, PanelTop, UserCircle, LayoutGrid } from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import NoticeBox from "../NoticeBox";
import RadioCardGroup from "../RadioCardGroup";
import ChoicePills from "../ChoicePills";
import ActionRow from "../ActionRow";
import SettingRow from "../SettingRow";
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
  ACCENT_HUE,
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
  type AccentChoice,
  type TintChoice,
  type IconVivid,
  type FontSize,
  type FontChoice,
  type Roundness,
  type Density,
} from "@/app/lib/theme";
import { CenteredDialog, DialogTitle, ConfirmDialog } from "../ui/AppDialog";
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
  loadDashboardColumns,
  saveDashboardColumns,
  type DashboardColumns,
} from "@/app/lib/dashboard-tiles";

interface ThemeSettingsSectionsProps {
  // Geteilter Akkordeon-Zustand der App-Einstellungsseite — app-weit ist immer
  // nur eine Karte gleichzeitig offen (Struktur A). Schlüssel kommen aus dieser
  // Sektion ("profiles", "appearance", …) und sind innerhalb der Seite eindeutig.
  openSection: string | null;
  onToggle: (key: string) => void;
}

// Repräsentative Swatch-Farbe (theme-unabhängig, nur zur Anzeige im Picker).
// Feste Helligkeit, damit der Farbton der einzige Unterschied ist — so auch
// für Aras (leicht farbenblind) über die Position + den Namen unterscheidbar.
function accentSwatch(choice: AccentChoice): string {
  return `oklch(0.55 0.15 ${ACCENT_HUE[choice]})`;
}
const TINT_SWATCH: Record<TintChoice, string> = {
  neutral: "oklch(0.6 0 0)",
  blue: "oklch(0.6 0.05 252)",
  green: "oklch(0.6 0.05 150)",
  violet: "oklch(0.6 0.05 300)",
  warm: "oklch(0.65 0.05 70)",
};

interface SwatchOption<V extends string> {
  value: V;
  label: string;
  color: string;
}

/**
 * Farb-Auswahl als runde Farbflecken (radiogroup). Jeder Fleck zeigt die Farbe
 * + darunter den Namen — Farbe ist nie das einzige Merkmal (Name + Position),
 * wichtig für farbenblinde Nutzer. Ausgewählter Fleck trägt den Akzent-Ring.
 * Touch-Ziel ≥ 44 px, Tastatur-Fokus sichtbar.
 */
function SwatchPicker<V extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: SwatchOption<V>[];
  value: V;
  onChange: (v: V) => void;
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex flex-wrap gap-3">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className="flex flex-col items-center gap-1 min-w-[44px] focus-visible:outline-none group"
          >
            <span
              className={`w-11 h-11 rounded-full flex items-center justify-center transition-all ring-2 ring-offset-2 ring-offset-surface group-focus-visible:ring-accent ${
                active ? "ring-accent" : "ring-transparent"
              }`}
              style={{ backgroundColor: opt.color }}
              aria-hidden="true"
            >
              {/* Der Fleck traegt einen festen Mittelton (oklch ~0.55, dieselbe
                  Helligkeit wie die `-solid`-Palette) — die dokumentierte
                  Aufschrift darauf ist weiss (0.1.2). `text-fg` kippte mit dem
                  Theme und stand im Hell-Modus dunkel auf dunkler Farbe. */}
              {active && <Check size={18} className="text-white drop-shadow" strokeWidth={3} />}
            </span>
            <span className={`text-[11px] font-medium ${active ? "text-accent" : "text-fg-muted"}`}>
              {opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Theme teilen (405f): das aktuelle Aussehen selbst-enthaltend weitergeben
 * (Code/QR/Link, KEIN Server) und ein geteiltes Theme mit Vorschau übernehmen.
 * Es wandern nur Stil-Parameter mit — kein Hintergrundbild, keine Personendaten.
 */
function ThemeShareSection({
  cfg,
  onApply,
  isOpen,
  onToggle,
}: {
  cfg: ThemeConfig;
  onApply: (next: ThemeConfig) => void;
  isOpen: boolean;
  onToggle: () => void;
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
  const [scanning, setScanning] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanRegionId = "theme-share-qr-scan";

  const stopScanner = useCallback(async () => {
    if (scannerRef.current) {
      try { await scannerRef.current.stop(); } catch { /* ignore */ }
      try { scannerRef.current.clear(); } catch { /* ignore */ }
      scannerRef.current = null;
    }
    setScanning(false);
  }, []);

  const tryDecode = (raw: string) => {
    const cfgIn = decodeThemeShare(raw);
    if (!cfgIn) { setError(t("settings.themeShareInvalid")); return; }
    setError("");
    setPreview(cfgIn);
  };

  const startScanner = useCallback(async () => {
    setError("");
    setScanning(true);
    await new Promise((r) => setTimeout(r, 200));
    try {
      const scanner = new Html5Qrcode(scanRegionId);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          const cfgIn = decodeThemeShare(decodedText.trim());
          stopScanner();
          if (!cfgIn) { setError(t("settings.themeShareInvalid")); return; }
          setError("");
          setPreview(cfgIn);
        },
        () => { /* Scan-Fehlschläge ignorieren */ },
      );
    } catch {
      setError(t("settings.themeShareCameraError"));
      setScanning(false);
    }
  }, [stopScanner, t]);

  // Beim Wechsel des Reiters / Schließen den Scanner aufräumen.
  useEffect(() => { if (tab !== "receive") stopScanner(); }, [tab, stopScanner]);
  useEffect(() => () => { stopScanner(); }, [stopScanner]);

  const applyPreview = () => {
    if (!preview) return;
    onApply(preview);
    setApplied(true);
    setPreview(null);
    setInput("");
  };

  const resetReceive = () => { setPreview(null); setApplied(false); setError(""); setInput(""); };

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.themeShare")}
      leading={<SectionTile icon={Share2} tone="cyan" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("settings.themeShareDesc")}</p>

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
              <p className="text-xs text-fg-muted text-center">{t("settings.themeShareQrHint")}</p>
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
              <p className="text-xs text-fg-muted">{t("settings.themeShareCodeHint")}</p>
            </div>

            <Button variant="secondary" size="sm" block onClick={shareLink}>
              <Share2 size={16} aria-hidden="true" />
              {copied === "link" ? t("settings.themeShareLinkCopied") : t("settings.themeShareLink")}
            </Button>

            <NoticeBox tone="info" icon={<Sparkles size={14} aria-hidden="true" />}>
              {t("settings.themeSharePrivacy")}
            </NoticeBox>
          </div>
        ) : (
          <div className="space-y-3">
            {applied ? (
              <div className="flex flex-col items-center text-center gap-3 py-4">
                <div className="w-14 h-14 rounded-full bg-accent-soft flex items-center justify-center">
                  <Check size={28} className="text-accent" aria-hidden="true" />
                </div>
                <p className="text-sm font-medium text-fg">{t("settings.themeShareApplied")}</p>
                <p className="text-xs text-fg-muted">{t("settings.themeShareAppliedDesc")}</p>
                <Button variant="secondary" size="sm" onClick={resetReceive}>{t("common.done")}</Button>
              </div>
            ) : preview ? (
              <div className="space-y-3">
                <p className="text-xs text-fg-muted">{t("settings.themeSharePreviewDesc")}</p>
                <ThemeSharePreview config={preview} />
                <div className="flex gap-2">
                  <Button block className="flex-1" onClick={applyPreview}>
                    <Check size={16} aria-hidden="true" />
                    {t("settings.themeShareApply")}
                  </Button>
                  <Button variant="secondary" block className="flex-1 border border-line" onClick={resetReceive}>
                    <XCircle size={16} aria-hidden="true" />
                    {t("settings.themeShareDiscard")}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-fg-muted">{t("settings.themeShareScanHint")}</p>

                {/* Code/Link einfügen */}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => { setInput(e.target.value); setError(""); }}
                    onKeyDown={(e) => { if (e.key === "Enter" && input.trim()) tryDecode(input.trim()); }}
                    placeholder={t("settings.themeShareInputPlaceholder")}
                    aria-label={t("settings.themeShareInputLabel")}
                    className="flex-1 min-w-0 px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm text-fg placeholder-fg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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

                {error && (
                  <div role="alert">
                    <NoticeBox tone="danger" icon={<AlertCircle size={14} aria-hidden="true" />}>
                      {error}
                    </NoticeBox>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
}

/**
 * Farben & Darstellung als Kartenliste (Struktur A) — wird in die
 * App-Einstellungsseite (`AppSettingsTab`) eingehängt, nicht mehr als eigene
 * Top-Level-Seite (Aufgabe 513b). Header + Scroll-Container stellt der Aufrufer;
 * den Akkordeon-Zustand reicht er als `openSection`/`onToggle` herein, damit
 * app-weit nur eine Karte gleichzeitig offen ist.
 */
export function ThemeSettingsSections({ openSection, onToggle }: ThemeSettingsSectionsProps) {
  const { t } = useTranslation();
  const [cfg, setCfg] = useState<ThemeConfig>(loadTheme);
  const toggleSection = onToggle;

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
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SavedTheme | null>(null);

  // Das gerade aktive Theme: das gespeicherte, dessen Stil-Parameter mit der
  // aktuellen Einstellung übereinstimmen. Sobald der Nutzer etwas verstellt,
  // passt keins mehr → nichts ist markiert (ungespeicherte Änderung).
  const activeId = profiles.find((p) => themesEqual(p.config, cfg))?.id ?? null;

  const handleSaveTheme = () => {
    const name = newName.trim();
    if (!name) return;
    setProfiles(addThemeProfile(name, cfg));
    setNewName("");
    setSaveDialogOpen(false);
  };

  const handleDeleteTheme = () => {
    if (!deleteTarget) return;
    setProfiles(deleteThemeProfile(deleteTarget.id));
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

  const accentOptions: SwatchOption<AccentChoice>[] = [
    { value: "blue", label: t("settings.themeColorBlue"), color: accentSwatch("blue") },
    { value: "indigo", label: t("settings.themeColorIndigo"), color: accentSwatch("indigo") },
    { value: "violet", label: t("settings.themeColorViolet"), color: accentSwatch("violet") },
    { value: "teal", label: t("settings.themeColorTeal"), color: accentSwatch("teal") },
    { value: "cyan", label: t("settings.themeColorCyan"), color: accentSwatch("cyan") },
    { value: "green", label: t("settings.themeColorGreen"), color: accentSwatch("green") },
    { value: "amber", label: t("settings.themeColorAmber"), color: accentSwatch("amber") },
    { value: "pink", label: t("settings.themeColorPink"), color: accentSwatch("pink") },
  ];

  const tintOptions: SwatchOption<TintChoice>[] = [
    { value: "neutral", label: t("settings.themeColorNeutral"), color: TINT_SWATCH.neutral },
    { value: "blue", label: t("settings.themeColorBlue"), color: TINT_SWATCH.blue },
    { value: "green", label: t("settings.themeColorGreen"), color: TINT_SWATCH.green },
    { value: "violet", label: t("settings.themeColorViolet"), color: TINT_SWATCH.violet },
    { value: "warm", label: t("settings.themeColorWarm"), color: TINT_SWATCH.warm },
  ];

  // Der Lesbarkeits-Hinweis („du kannst nichts unleserlich machen") stand hier
  // als dauerhafte Box. Das ist Erklaerung, kein geltender Zustand — sie steht
  // jetzt in der Anleitung; der Hilfe-Verweis (0.1.34) sitzt unten auf der Seite
  // selbst (`AppearanceTab`), nicht in diesem Abschnitts-Buendel.
  return (
    <>
      {/* Meine Themes (405e) — speichern, umschalten, löschen */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeProfiles")}
        leading={<SectionTile icon={Bookmark} tone="violet" />}
        isOpen={openSection === "profiles"}
        onToggle={() => toggleSection("profiles")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeProfilesDesc")}</p>

          {profiles.length === 0 ? (
            <p className="text-xs text-fg-muted italic">{t("settings.themeProfilesEmpty")}</p>
          ) : (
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
                      aria-label={t("settings.themeApply", { name: p.name })}
                      className={`flex-1 flex items-center gap-2 min-h-[44px] px-3 rounded-xl border text-sm text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active
                          ? "border-accent bg-accent/10 text-accent font-medium"
                          : "border-line bg-surface-2 text-fg hover:brightness-110"
                      }`}
                    >
                      <span className="w-5 shrink-0" aria-hidden="true">
                        {active && <Check size={18} strokeWidth={3} />}
                      </span>
                      <span className="flex-1 truncate">{p.name}</span>
                      {active && (
                        <span className="text-[11px] uppercase tracking-wide">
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
          )}

          <Button
            variant="secondary"
            size="sm"
            block
            onClick={() => { setNewName(""); setSaveDialogOpen(true); }}
          >
            <Plus size={16} aria-hidden="true" />
            {t("settings.themeSaveCurrent")}
          </Button>
        </div>
      </CollapsibleSection>

      {/* Theme teilen (405f) — Code/QR/Link, selbst-enthaltend, kein Server */}
      <ThemeShareSection
        cfg={cfg}
        onApply={applyConfig}
        isOpen={openSection === "share"}
        onToggle={() => toggleSection("share")}
      />

      {/* Hell / Dunkel */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeAppearance")}
        leading={<SectionTile icon={cfg.dark ? Moon : Sun} tone="indigo" />}
        isOpen={openSection === "appearance"}
        onToggle={() => toggleSection("appearance")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeAppearanceDesc")}</p>
          <RadioCardGroup
            ariaLabel={t("settings.themeAppearance")}
            value={cfg.dark ? "dark" : "light"}
            onChange={(v) => update({ dark: v === "dark" })}
            options={[
              { value: "light", label: t("settings.appearanceLight"), description: t("settings.themeLightDesc"), icon: <Sun size={18} /> },
              { value: "dark", label: t("settings.appearanceDark"), description: t("settings.themeDarkDesc"), icon: <Moon size={18} /> },
            ]}
          />
        </div>
      </CollapsibleSection>

      {/* Schriftgröße */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeFontSize")}
        leading={<SectionTile icon={ALargeSmall} tone="cyan" />}
        isOpen={openSection === "fontsize"}
        onToggle={() => toggleSection("fontsize")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeFontSizeDesc")}</p>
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
        </div>
      </CollapsibleSection>

      {/* Schriftart */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeFont")}
        leading={<SectionTile icon={CaseSensitive} tone="amber" />}
        isOpen={openSection === "font"}
        onToggle={() => toggleSection("font")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeFontDesc")}</p>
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
        </div>
      </CollapsibleSection>

      {/* Akzentfarbe */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeAccent")}
        leading={<SectionTile icon={Palette} tone="blue" />}
        isOpen={openSection === "accent"}
        onToggle={() => toggleSection("accent")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeAccentDesc")}</p>
          <SwatchPicker
            ariaLabel={t("settings.themeAccent")}
            options={accentOptions}
            value={cfg.accent}
            onChange={(accent) => update({ accent })}
          />
        </div>
      </CollapsibleSection>

      {/* Hintergrund-Färbung */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeBackground")}
        leading={<SectionTile icon={Square} tone="teal" />}
        isOpen={openSection === "background"}
        onToggle={() => toggleSection("background")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeBackgroundDesc")}</p>
          <SwatchPicker
            ariaLabel={t("settings.themeBackground")}
            options={tintOptions}
            value={cfg.bgTint}
            onChange={(bgTint) => update({ bgTint })}
          />
        </div>
      </CollapsibleSection>

      {/* Hintergrundbild (405d) */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeBgImage")}
        leading={<SectionTile icon={ImageIcon} tone="indigo" />}
        isOpen={openSection === "bgimage"}
        onToggle={() => toggleSection("bgimage")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeBgImageDesc")}</p>

          {/* Vorschau, wenn ein Bild gesetzt ist. */}
          {bgImage && (
            <img
              src={bgImage}
              alt={t("settings.themeBgImagePreviewAlt")}
              className="w-full h-28 object-cover rounded-xl border border-line"
            />
          )}

          {/* verstecktes Datei-Feld, ausgelöst über den Knopf */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePickBackground}
          />

          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              block
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageIcon size={16} aria-hidden="true" />
              {bgImage ? t("settings.bgImageChange") : t("settings.bgImageChoose")}
            </Button>
            {bgImage && (
              <Button
                variant="danger"
                size="sm"
                onClick={handleRemoveBackground}
                aria-label={t("settings.bgImageRemove")}
              >
                <Trash2 size={16} aria-hidden="true" />
                {t("settings.bgImageRemove")}
              </Button>
            )}
          </div>

          {bgError && (
            <p role="alert" className="text-xs text-danger">{bgError}</p>
          )}

          {/* Lesbarkeits-Schutz: Stärke der Tönung über dem Bild. */}
          <div className="space-y-2 pt-1">
            <p className="text-xs font-medium text-fg">{t("settings.bgImageProtect")}</p>
            <p className="text-xs text-fg-muted">{t("settings.bgImageProtectDesc")}</p>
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
          </div>

          <NoticeBox tone="info" icon={<ImageIcon size={14} aria-hidden="true" />}>
            {t("settings.bgImageLocalNote")}
          </NoticeBox>
        </div>
      </CollapsibleSection>

      {/* Kopf: Zurück-Symbol & Profil-Größe (723a; Menü-Symbol entfällt mit dem
          zusammengelegten Profil-Menü, 0.1.1) */}
      <CollapsibleSection
        variant="card"
        title={t("settings.headerAppearance")}
        leading={<SectionTile icon={PanelTop} tone="blue" />}
        isOpen={openSection === "header"}
        onToggle={() => toggleSection("header")}
      >
        <div className="p-3 space-y-4">
          <p className="text-xs text-fg-muted">{t("settings.headerAppearanceDesc")}</p>

          {/* Zurück-Pfeil-Symbol */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg">{t("settings.headerBackIcon")}</p>
            <RadioCardGroup<HeaderBackIcon>
              ariaLabel={t("settings.headerBackIcon")}
              options={backIconOptions}
              value={header.backIcon}
              onChange={(backIcon) => updateHeader({ backIcon })}
            />
          </div>

          {/* Profil-Größe */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg">{t("settings.headerProfileSize")}</p>
            <p className="text-xs text-fg-muted">{t("settings.headerProfileSizeDesc")}</p>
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
          </div>
        </div>
      </CollapsibleSection>

      {/* Kopf-Hintergrundbild (723a) */}
      <CollapsibleSection
        variant="card"
        title={t("settings.headerBgImage")}
        leading={<SectionTile icon={UserCircle} tone="teal" />}
        isOpen={openSection === "headerbg"}
        onToggle={() => toggleSection("headerbg")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.headerBgImageDesc")}</p>

          {headerImage && (
            <img
              src={headerImage}
              alt={t("settings.headerBgImagePreviewAlt")}
              className="w-full h-16 object-cover rounded-xl border border-line"
            />
          )}

          <input
            ref={headerFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePickHeaderImage}
          />

          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              block
              onClick={() => headerFileRef.current?.click()}
            >
              <ImageIcon size={16} aria-hidden="true" />
              {headerImage ? t("settings.bgImageChange") : t("settings.bgImageChoose")}
            </Button>
            {headerImage && (
              <Button
                variant="danger"
                size="sm"
                onClick={handleRemoveHeaderImage}
                aria-label={t("settings.bgImageRemove")}
              >
                <Trash2 size={16} aria-hidden="true" />
                {t("settings.bgImageRemove")}
              </Button>
            )}
          </div>

          {headerError && (
            <p role="alert" className="text-xs text-danger">{headerError}</p>
          )}

          <NoticeBox tone="info" icon={<ImageIcon size={14} aria-hidden="true" />}>
            {t("settings.bgImageLocalNote")}
          </NoticeBox>
        </div>
      </CollapsibleSection>

      {/* Textfarbe */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeText")}
        leading={<SectionTile icon={Type} tone="green" />}
        isOpen={openSection === "text"}
        onToggle={() => toggleSection("text")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeTextDesc")}</p>
          <SwatchPicker
            ariaLabel={t("settings.themeText")}
            options={tintOptions}
            value={cfg.textTint}
            onChange={(textTint) => update({ textTint })}
          />
        </div>
      </CollapsibleSection>

      {/* Icon-Farben (Lebendigkeit) */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeIcons")}
        leading={<SectionTile icon={Sparkles} tone="violet" />}
        isOpen={openSection === "icons"}
        onToggle={() => toggleSection("icons")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeIconsDesc")}</p>
          <ChoicePills<IconVivid>
            ariaLabel={t("settings.themeIcons")}
            value={cfg.iconVivid}
            onChange={(iconVivid) => update({ iconVivid })}
            options={[
              { value: "soft", label: t("settings.themeVividSoft") },
              { value: "standard", label: t("settings.themeVividStandard") },
              { value: "vivid", label: t("settings.themeVividVivid") },
            ]}
          />
          {/* Vorschau der mehrfarbigen Palette — bleibt immer bunt (Abschnitt C). */}
          <div className="flex gap-2 pt-1" aria-hidden="true">
            {(["amber", "green", "teal", "cyan", "blue", "indigo", "violet", "pink"] as const).map((tone) => (
              <span key={tone} className={`w-6 h-6 rounded-lg bg-icon-${tone}-solid`} />
            ))}
          </div>
        </div>
      </CollapsibleSection>

      {/* Eck-Rundung (405c) */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeRoundness")}
        leading={<SectionTile icon={Frame} tone="pink" />}
        isOpen={openSection === "roundness"}
        onToggle={() => toggleSection("roundness")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeRoundnessDesc")}</p>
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
        </div>
      </CollapsibleSection>

      {/* Dichte (405c) */}
      <CollapsibleSection
        variant="card"
        title={t("settings.themeDensity")}
        leading={<SectionTile icon={Rows3} tone="cyan" />}
        isOpen={openSection === "density"}
        onToggle={() => toggleSection("density")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.themeDensityDesc")}</p>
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
        </div>
      </CollapsibleSection>

      {/* Startseite-Kacheln: Raster 2 oder 3 Spalten (725). Steuert das Aussehen
          der Startseite, daher unter Erscheinungsbild. Reihenfolge/Sichtbarkeit
          der Kacheln bleibt unter „App-Einstellungen → Startbildschirm". */}
      <CollapsibleSection
        variant="card"
        title={t("settings.dashboardColumns")}
        leading={<SectionTile icon={LayoutGrid} tone="blue" />}
        isOpen={openSection === "dashboardColumns"}
        onToggle={() => toggleSection("dashboardColumns")}
      >
        <div className="p-3 space-y-3">
          <p className="text-xs text-fg-muted">{t("settings.dashboardColumnsDesc")}</p>
          <ChoicePills<"2" | "3">
            ariaLabel={t("settings.dashboardColumns")}
            value={String(dashColumns) as "2" | "3"}
            onChange={(v) => changeDashColumns(v === "3" ? 3 : 2)}
            options={[
              { value: "2", label: t("settings.dashboardColumns2") },
              { value: "3", label: t("settings.dashboardColumns3") },
            ]}
          />
        </div>
      </CollapsibleSection>

      {/* Animationen-Schalter (405c) — einfacher An/Aus, daher als Schalter-
          Zeile statt aufklappbarer Karte. „An" = Bewegung erlaubt. */}
      <SettingsCard padding="none">
        <div className="flex items-center gap-3 p-3">
          <SectionTile icon={Zap} tone="amber" />
          <SettingRow
            className="flex-1"
            title={t("settings.themeMotion")}
            description={t("settings.themeMotionDesc")}
            checked={!cfg.reduceMotion}
            onChange={(on) => update({ reduceMotion: !on })}
          />
        </div>
      </SettingsCard>

      {/* Zurücksetzen */}
      <SettingsCard padding="none">
        <ActionRow
          icon={<RotateCcw size={18} aria-hidden="true" />}
          title={t("settings.themeReset")}
          actionLabel={t("settings.themeResetAction")}
          onAction={() => update(DEFAULT_THEME)}
        />
      </SettingsCard>

      {/* Theme speichern — Name eingeben (405e) */}
      <CenteredDialog
        open={saveDialogOpen}
        onClose={() => setSaveDialogOpen(false)}
        size="sm"
      >
        <div className="flex items-center gap-3 mb-3">
          <div className="bg-icon-violet-soft p-2 rounded-lg text-icon-violet">
            <Bookmark size={22} aria-hidden="true" />
          </div>
          <DialogTitle className="text-lg font-bold text-fg">{t("settings.themeSaveTitle")}</DialogTitle>
        </div>
        <p className="text-sm text-fg-muted mb-4 leading-relaxed">{t("settings.themeSaveDesc")}</p>
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && newName.trim()) handleSaveTheme(); }}
          placeholder={t("settings.themeNamePlaceholder")}
          aria-label={t("settings.themeNameLabel")}
          maxLength={40}
          autoFocus
          className="w-full px-3 py-2 bg-surface-2 border border-line rounded-lg text-sm text-fg placeholder-fg-muted focus:outline-none focus:ring-1 focus:ring-accent mb-4"
        />
        <div className="flex gap-2">
          <Button onClick={handleSaveTheme} disabled={!newName.trim()} block className="flex-1">
            <Check size={14} aria-hidden="true" /> {t("settings.themeSaveConfirm")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => setSaveDialogOpen(false)}
            block
            className="flex-1 border border-line"
          >
            {t("settings.cancel")}
          </Button>
        </div>
      </CenteredDialog>

      {/* Theme löschen — Bestätigung (405e) */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title={t("settings.themeDeleteTitle")}
        description={deleteTarget ? t("settings.themeDeleteDesc", { name: deleteTarget.name }) : ""}
        confirmLabel={t("settings.themeDeleteConfirm")}
        cancelLabel={t("settings.cancel")}
        variant="destructive"
        onConfirm={handleDeleteTheme}
      />
    </>
  );
}
