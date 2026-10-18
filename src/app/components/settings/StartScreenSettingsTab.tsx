import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useTranslation } from "@/i18n/react";
import {
  BookHeart,
  Calendar,
  Cloud,
  Check,
  CloudSun,
  Euro,
  GripVertical,
  Globe,
  HeartHandshake,
  ImagePlus,
  LayoutGrid,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Users,
  Vault,
  CookingPot,
  X,
} from "lucide-react";
import CircleOfPeople from "../icons/CircleOfPeople";
import { SortableList, useSortableItem, moveItem } from "@/app/components/ui/DragDrop";
import Toggle from "../Toggle";
import TextField from "../TextField";
import SelectField from "../SelectField";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import Button from "../Button";
import GuardianLockNotice from "../GuardianLockNotice";
import { useGuardianLock } from "@/app/hooks/use-guardian-lock";
import { CenteredDialog, DialogTitle } from "../ui/AppDialog";
import InlineError from "../InlineError";
import {
  DASHBOARD_TILE_DEFAULT_ORDER,
  loadDashboardTilePrefs,
  resetDashboardTilePrefs,
  saveDashboardTilePrefs,
  normalizeTileLabel,
  TILE_LABEL_MAX,
  pruneOrphanTileImages,
  type DashboardTileId,
  type DashboardTilePref,
} from "@/app/lib/dashboard-tiles";
import {
  TILE_TONES,
  TONE_SOLID,
  TILE_ICON_KEYS,
  TILE_ICON_SET,
  getTileImage,
  setTileImage,
  clearTileImage,
  readTileImageFile,
  MAX_TILE_IMAGE_BYTES,
  type IconTone,
  type TileIconKey,
} from "@/app/lib/tile-personalization";
import {
  loadWeatherView,
  saveWeatherView,
  resetWeatherView,
  loadWeatherHeaderHours,
  saveWeatherHeaderHours,
  WEATHER_HEADER_HOURS_MAX,
  WEATHER_VALUE_DEFAULTS,
  type WeatherValueId,
  type WeatherViewItem,
} from "@/app/lib/weather";
import { loadIdentity } from "@/app/auth/identity";
import { isTileShown, isTileReachable, useTileGateTick } from "@/app/lib/tile-gate";
import { writeLocal, readLocal } from "@/app/lib/local-store";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { START_SCREEN_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import { START_SCREEN_KEY } from "@/app/lib/start-screen";
import { forgetSpot } from "@/app/lib/ui-restore";

type IconType = ComponentType<{ size?: number | string }>;

/**
 * Startseiten-Konfiguration als Kartenliste (Struktur A) — wird in die
 * App-Einstellungsseite (`AppSettingsTab`) eingehängt, nicht mehr als eigene
 * Top-Level-Seite (Aufgabe 516c). Die Startseite ist die Einstiegs-Oberfläche
 * der App, kein Inhalts-Modul — ihre Konfiguration gehört unter App-weite
 * Einstellungen. Header + Scroll-Container stellt der Aufrufer; den
 * Akkordeon-Zustand reicht er als `openSection`/`onToggle` herein, damit
 * app-weit nur eine Karte gleichzeitig offen ist (Schlüssel app-weit eindeutig).
 */
interface StartScreenSettingsSectionsProps {
  openSection: string | null;
  onToggle: (key: string) => void;
}

type DropdownOption = {
  id: string;
  label: string;
  leading: React.ReactNode;
  disabled?: boolean;
  disabledHint?: string;
};

const TILE_META: Record<DashboardTileId, { icon: IconType; labelKey: string }> = {
  menschen: { icon: Users, labelKey: "dashboard.menschen" },
  calendar: { icon: Calendar, labelKey: "dashboard.calendar" },
  kreis: { icon: CircleOfPeople, labelKey: "dashboard.kreis" },
  diary: { icon: BookHeart, labelKey: "dashboard.diary" },
  community: { icon: LayoutGrid, labelKey: "dashboard.spacesLabel" },
  world: { icon: Globe, labelKey: "dashboard.world" },
  discover: { icon: HeartHandshake, labelKey: "dashboard.discover" },
  money: { icon: Euro, labelKey: "dashboard.pay" },
  cloud: { icon: Cloud, labelKey: "dashboard.cloud" },
  passwords: { icon: Vault, labelKey: "dashboard.passwords" },
  cooking: { icon: CookingPot, labelKey: "dashboard.cooking" },
};

function iconBadgeBlue(Icon: IconType) {
  return (
    <div className="bg-icon-blue-soft p-2 rounded-lg text-icon-blue">
      <Icon size={18} aria-hidden="true" />
    </div>
  );
}

export function StartScreenSettingsSections({ openSection, onToggle }: StartScreenSettingsSectionsProps) {
  const { t } = useTranslation();
  const [startScreen, setStartScreen] = useState("dashboard");
  const [tilePrefs, setTilePrefs] = useState<DashboardTilePref[]>(() => loadDashboardTilePrefs());
  const deviceId = useMemo(() => loadIdentity()?.deviceId ?? null, []);
  const [weatherView, setWeatherView] = useState<WeatherViewItem[]>(() => loadWeatherView(deviceId));
  const [headerHours, setHeaderHours] = useState<number>(() => loadWeatherHeaderHours(deviceId));

  const toggleSectionOpen = onToggle;
  // 989: Start-Bildschirm vom Verwalter gesetzt → Auswahl sichtbar, aber gesperrt.
  const { locked: startScreenLocked } = useGuardianLock("start_screen");

  useEffect(() => {
    const saved = readLocal(START_SCREEN_KEY); // 2943 (I MED 1): shelf-aware
    if (saved) setStartScreen(saved);
    // Der Verwalter kann den Wert im laufenden Betrieb setzen — dann steht in
    // der Liste sonst weiter die alte Auswahl, obwohl die App schon umgestellt ist.
    const sync = () => setStartScreen(readLocal(START_SCREEN_KEY) ?? "dashboard");
    window.addEventListener("aregoland-start-screen-changed", sync);
    return () => window.removeEventListener("aregoland-start-screen-changed", sync);
  }, []);

  const handleStartScreenChange = (id: string) => {
    setStartScreen(id);
    writeLocal(START_SCREEN_KEY, id);
    // A start screen just chosen is the stronger wish for the next start: drop
    // the remembered spot (ui-restore), else a reload right now would reopen
    // this settings page instead. The next screen change remembers anew.
    forgetSpot();
  };

  // 2942k: The latest prefs, also right after an `await` — a closure over
  // `tilePrefs` from before the await would write back a stale list and undo a
  // change made in between (e.g. a name typed while the image was loading).
  const tilePrefsRef = useRef(tilePrefs);
  tilePrefsRef.current = tilePrefs;
  // 2942k: Tile images whose pref entry is gone are cleaned up when the card
  // opens — before any new image can be picked here.
  useEffect(() => { void pruneOrphanTileImages(); }, []);

  const updateTilePrefs = (next: DashboardTilePref[]) => {
    tilePrefsRef.current = next;
    setTilePrefs(next);
    saveDashboardTilePrefs(next);
  };

  const toggleTile = (id: DashboardTileId) => {
    updateTilePrefs(tilePrefsRef.current.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p)));
  };

  // 725: Personalisierung pro Kachel (Name/Farbe/Symbol/Bild). Der Editor
  // liegt in einem Dialog; `personalizeId` steuert, welche Kachel offen ist.
  const [personalizeId, setPersonalizeId] = useState<DashboardTileId | null>(null);
  // Die Absage zum eigenen Kachel-Bild — sie steht im Dialog unter dem
  // Auswahl-Knopf und bleibt, bis das nächste Bild gewählt wird (0.1.56).
  // Vorher war sie ein Toast, der über dem offenen Dialog lag und verschwand,
  // während der Mensch noch nach einem kleineren Bild suchte.
  const [tileImageError, setTileImageError] = useState<string | null>(null);
  // 2943: patched against the CURRENT list, not the one captured before an
  // await (image read/store) — a toggle made meanwhile would be overwritten.
  // Saving inside the updater is idempotent (same list, same write).
  const patchTile = (id: DashboardTileId, patch: Partial<DashboardTilePref>) => {
    updateTilePrefs(tilePrefsRef.current.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };
  const handlePickTileImage = async (id: DashboardTileId, file: File) => {
    setTileImageError(null);
    try {
      const dataUrl = await readTileImageFile(file);
      await setTileImage(id, dataUrl);
      patchTile(id, { hasImage: true });
    } catch (e) {
      setTileImageError(e instanceof Error && e.message === "too-large"
        ? t("startScreen.personalizeImageTooLarge", { mb: Math.round(MAX_TILE_IMAGE_BYTES / (1024 * 1024)) })
        : t("startScreen.personalizeImageError"));
    }
  };
  const handleClearTileImage = async (id: DashboardTileId) => {
    await clearTileImage(id);
    patchTile(id, { hasImage: false });
  };
  const handleResetTile = async (id: DashboardTileId) => {
    await clearTileImage(id);
    patchTile(id, { customLabel: undefined, customTone: undefined, customIcon: undefined, hasImage: false });
  };

  const updateWeatherView = (next: WeatherViewItem[]) => {
    setWeatherView(next);
    saveWeatherView(deviceId, next);
  };

  const toggleWeatherValue = (id: WeatherValueId) => {
    updateWeatherView(weatherView.map((v) => (v.id === id ? { ...v, visible: !v.visible } : v)));
  };

  const changeHeaderHours = (hours: number) => {
    setHeaderHours(hours);
    saveWeatherHeaderHours(deviceId, hours);
  };

  // 438: 0 = aus, 1…MAX = Anzahl Vorschau-Stunden im Dashboard-Kopf.
  const headerHoursOptions = Array.from({ length: WEATHER_HEADER_HOURS_MAX + 1 }, (_, i) => i);

  // Maus/Stift greifen nach 6 px Weg, der Finger nach 200 ms Langdruck (bis
  // dahin scrollt ein Wisch ganz normal). Die Tastatur-Bedienung (EAA,
  // WCAG 2.1.1) steckt fest in `SortableList`: Griff fokussieren, Leertaste
  // greift, Pfeiltasten verschieben, Leertaste legt ab.
  const dragActivation = { distance: 6 };
  const dragTouchActivation = { delay: 200, tolerance: 5 };

  // 1057d: Kacheln, für die die Stufe nicht reicht (heute Geld und Entdecken,
  // beide 18), tauchen auch HIER nicht auf. Stünden sie in der Einstellungs-Liste,
  // wäre das genau der Hinweis, den es nicht geben soll — die Kachel wäre zwar auf
  // der Startseite weg, aber ihr Name stünde weiter da.
  // 1129b: Aus demselben Grund fehlt die Haus-Kachel hier, wenn sie auf der
  // Startseite verschwunden ist (Konto ohne Verwalter unter FSK 12, das in
  // keinem Haus ist) — sonst stünde ihr Name weiter in der Liste.
  // 694: Ebenso die Welt-Kachel, wenn der Verwalter die Welt abgeschaltet hat.
  // 2942j: All three rules come from the one tile gate; the tick re-runs the
  // filter when the level/lever/guardian changes while this card is open.
  const tileGateTick = useTileGateTick();
  const shownTilePrefs = useMemo(
    () => tilePrefs.filter((p) => isTileShown(p.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tilePrefs, tileGateTick],
  );

  const handleTileReorder = (from: number, to: number) => {
    // Die Indizes beziehen sich auf die ANGEZEIGTE Liste. Auf die gespeicherte
    // zurückrechnen, sonst verschöbe ein Zug bei ausgeblendeten Kacheln die
    // falsche Zeile — und die Ausgeblendeten behalten so ihre Position, falls
    // die Stufe später steigt.
    const fromId = shownTilePrefs[from]?.id;
    const toId = shownTilePrefs[to]?.id;
    if (!fromId || !toId) return;
    const fromIdx = tilePrefs.findIndex((p) => p.id === fromId);
    const toIdx = tilePrefs.findIndex((p) => p.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    updateTilePrefs(moveItem(tilePrefs, fromIdx, toIdx));
  };

  const handleWeatherReorder = (from: number, to: number) => {
    updateWeatherView(moveItem(weatherView, from, to));
  };

  const handleTileReset = () => {
    // 725: Auch die hochgeladenen Kachel-Bilder mit entfernen, sonst blieben
    // sie verwaist in IndexedDB liegen.
    for (const p of tilePrefs) {
      if (p.hasImage) void clearTileImage(p.id);
    }
    resetDashboardTilePrefs();
    setTilePrefs(loadDashboardTilePrefs());
  };

  const handleWeatherReset = () => {
    setWeatherView(resetWeatherView(deviceId));
  };

  // 1057d: „Entdecken" steht nur zur Wahl, wenn die Stufe reicht (18) — sonst
  // böte die Liste einen Start-Bildschirm an, den es für dieses Konto nicht gibt.
  // 1129b: „Haus" fällt aus der Wahl, wenn die Kachel für dieses Konto weg ist.
  // „Geld" stand hier noch nie zur Wahl.
  // 2942j: Filtered by the same tile gate as the app start (App.tsx), so the
  // world with the guardian's lever off is no choice either. Renders on every
  // gate change through `tileGateTick` above.
  const startScreenOptions: DropdownOption[] = [
    { id: "dashboard", label: t("settings.dashboardDefault"), leading: iconBadgeBlue(LayoutGrid) },
    { id: "menschen", label: t("dashboard.menschen"), leading: iconBadgeBlue(Users) },
    { id: "calendar", label: t("dashboard.calendar"), leading: iconBadgeBlue(Calendar) },
    { id: "spaces", label: t("dashboard.spacesLabel"), leading: iconBadgeBlue(LayoutGrid) },
    { id: "discover", label: t("dashboard.discover"), leading: iconBadgeBlue(HeartHandshake) },
    { id: "cloud", label: t("dashboard.cloud"), leading: iconBadgeBlue(Cloud) },
    { id: "world", label: t("dashboard.world"), leading: iconBadgeBlue(Globe) },
  ].filter((opt) => isTileReachable(opt.id));

  const isDefaultTilePrefs =
    tilePrefs.every(
      (p, i) =>
        p.visible &&
        p.id === DASHBOARD_TILE_DEFAULT_ORDER[i] &&
        !p.customLabel &&
        !p.customTone &&
        !p.customIcon &&
        !p.hasImage,
    );
  const isDefaultWeatherView =
    weatherView.every((v, i) => v.visible && v.id === WEATHER_VALUE_DEFAULTS[i]);

  return (
    <>
      {/* 1445s: Startseiten-Raster, Kacheln und die Wetter-Auswahl sind
          gewaehlte Einstellungen — nimmt der Speicher sie nicht an, steht das
          hier. Die Wetter-Zwischenspeicher sind NICHT gemeint: die erneuern
          sich von selbst und melden bewusst nichts (`weather.ts` cacheWrite). */}
      <StorageFailureNotice
        keys={START_SCREEN_STORAGE_KEYS}
        title={t("settings.startScreenStorageFullTitle")}
        fullBody={t("settings.startScreenStorageFullBody")}
      />

      <CollapsibleSection
        variant="card"
        title={t("settings.startScreen")}
        leading={<SectionTile icon={LayoutGrid} tone="blue" />}
        isOpen={openSection === "startScreen"}
        onToggle={() => toggleSectionOpen("startScreen")}
      >
            <div className="p-4 space-y-2">
              <p className="text-xs text-fg-muted leading-relaxed">{t("settings.startScreenDesc")}</p>
              {/* 989: Hat der Verwalter den Start-Bildschirm fürs Kind gesetzt,
                  bleibt die Liste sichtbar (die gewählte Seite behält ihre
                  Hervorhebung), ist aber gesperrt — Hinweis darunter. Gesperrt
                  wird am Element, nicht im Klick-Handler: sonst wäre der Zustand
                  für Sprachausgabe und Tastatur gar nicht da. */}
              <div
                role="radiogroup"
                aria-label={t("settings.startScreen")}
                aria-disabled={startScreenLocked || undefined}
                className="space-y-2"
              >
                {startScreenOptions.map((opt) => {
                  const selected = opt.id === startScreen;
                  const disabled = opt.disabled || startScreenLocked;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        if (disabled) return;
                        handleStartScreenChange(opt.id);
                      }}
                      disabled={disabled}
                      className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl border transition-colors min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent ${
                        disabled && !selected
                          ? "border-line opacity-40 cursor-not-allowed"
                          : selected
                            ? `bg-accent-soft border-accent${disabled ? " cursor-not-allowed" : ""}`
                            : "bg-surface-2 border-line hover:brightness-110"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        {opt.leading}
                        <span className={`text-sm font-medium ${selected ? "text-accent" : "text-fg"}`}>
                          {opt.label}
                        </span>
                        {opt.disabledHint && (
                          <span className="text-[10px] text-fg-muted ms-1">{opt.disabledHint}</span>
                        )}
                      </div>
                      {selected && (
                        <div className="bg-accent rounded-full p-0.5">
                          <Check size={12} className="text-accent-fg" aria-hidden="true" />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <GuardianLockNotice kategorie="start_screen" />
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("startScreen.tilesTitle")}
            leading={<SectionTile icon={LayoutGrid} tone="teal" />}
            isOpen={openSection === "startTiles"}
            onToggle={() => toggleSectionOpen("startTiles")}
          >
            <div className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-fg-muted leading-relaxed flex-1">{t("startScreen.tilesDesc")}</p>
                {!isDefaultTilePrefs && (
                  <button
                    type="button"
                    onClick={handleTileReset}
                    className="shrink-0 text-xs text-fg-muted hover:text-fg px-2 py-1 rounded-lg hover:bg-surface-2 transition-colors focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
                  >
                    {t("startScreen.tilesReset")}
                  </button>
                )}
              </div>
              <SortableList
                items={shownTilePrefs.map((p) => p.id)}
                onReorder={handleTileReorder}
                activation={dragActivation}
                touchActivation={dragTouchActivation}
              >
                <ul className="space-y-2">
                  {shownTilePrefs.map((pref) => (
                    <TileRow
                      key={pref.id}
                      pref={pref}
                      onToggle={() => toggleTile(pref.id)}
                      onPersonalize={() => setPersonalizeId(pref.id)}
                    />
                  ))}
                </ul>
              </SortableList>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("startScreen.weatherTitle")}
            leading={<SectionTile icon={CloudSun} tone="cyan" />}
            isOpen={openSection === "startWeather"}
            onToggle={() => toggleSectionOpen("startWeather")}
          >
            <div className="p-4 space-y-3">
              {/* 438: Anzahl der Stunden-Vorschau im Dashboard-Kopf (0 = aus). */}
              <div className="space-y-2 pb-1">
                <label
                  id="start-weather-header-hours-label"
                  htmlFor="start-weather-header-hours"
                  className="block text-sm font-medium text-fg"
                >
                  {t("startScreen.weatherHeaderHoursTitle")}
                </label>
                <p className="text-xs text-fg-muted leading-relaxed">{t("startScreen.weatherHeaderHoursDesc")}</p>
                {/* Genau EINE aus sieben → Auswahl-Feld (0.1.32). Von Hand trug die
                    gewählte Stunde die VOLLE Akzent-Fläche — die gehört der EINEN
                    Haupt-Aktion und ist kein Auswahl-Zustand (0.1.7). Die
                    Pillen-Reihe (0.1.15) scheidet aus, und das `flex-wrap` an der
                    Eigenbau-Reihe war schon ihr Erkennungszeichen: die Reihe bricht
                    nicht um, gemessen braucht sie hier 377 px (nur Ziffern) bzw.
                    650 px (mit „Stunden"), der Behälter ist auf einem 375-px-Handy
                    309 px breit. Im Feld steht zugleich das ganze Wort statt der
                    nackten Ziffer, die vorher nur im Screenreader-Namen stand. */}
                <SelectField<number>
                  id="start-weather-header-hours"
                  ariaLabelledBy="start-weather-header-hours-label"
                  value={headerHours}
                  onChange={changeHeaderHours}
                  options={headerHoursOptions.map((n) => ({
                    value: n,
                    label:
                      n === 0
                        ? t("startScreen.weatherHeaderHoursOff")
                        : t("startScreen.weatherHeaderHoursValue", { count: n }),
                  }))}
                />
              </div>
              <div className="h-px bg-line" />
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-fg-muted leading-relaxed flex-1">{t("startScreen.weatherDesc")}</p>
                {!isDefaultWeatherView && (
                  <button
                    type="button"
                    onClick={handleWeatherReset}
                    className="shrink-0 text-xs text-fg-muted hover:text-fg px-2 py-1 rounded-lg hover:bg-surface-2 transition-colors focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
                  >
                    {t("startScreen.weatherReset")}
                  </button>
                )}
              </div>
              <SortableList
                items={weatherView.map((v) => v.id)}
                onReorder={handleWeatherReorder}
                activation={dragActivation}
                touchActivation={dragTouchActivation}
              >
                <ul className="space-y-2">
                  {weatherView.map((item) => (
                    <WeatherValueRow key={item.id} item={item} onToggle={() => toggleWeatherValue(item.id)} />
                  ))}
                </ul>
              </SortableList>
            </div>
          </CollapsibleSection>

          {/* 725: Personalisierungs-Dialog der gerade gewählten Kachel. */}
          {personalizeId && (
            <TilePersonalizeDialog
              pref={tilePrefs.find((p) => p.id === personalizeId)!}
              onClose={() => { setPersonalizeId(null); setTileImageError(null); }}
              onLabel={(label) => patchTile(personalizeId, { customLabel: normalizeTileLabel(label) })}
              onTone={(tone) => patchTile(personalizeId, { customTone: tone })}
              onIcon={(icon) => patchTile(personalizeId, { customIcon: icon })}
              onPickImage={(file) => handlePickTileImage(personalizeId, file)}
              imageError={tileImageError}
              onClearImage={() => handleClearTileImage(personalizeId)}
              onReset={() => handleResetTile(personalizeId)}
            />
          )}
    </>
  );
}

interface TileRowProps {
  pref: DashboardTilePref;
  onToggle: () => void;
  onPersonalize: () => void;
}

function TileRow({ pref, onToggle, onPersonalize }: TileRowProps) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(pref.id);
  const style = {
    transform,
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.95 : 1,
  };
  const meta = TILE_META[pref.id];
  const defaultLabel = t(meta.labelKey);
  const label = pref.customLabel?.trim() || defaultLabel;
  // 725: kleine Vorschau reflektiert die Personalisierung (Bild/Ton/Symbol).
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (pref.hasImage) getTileImage(pref.id).then((img) => { if (alive) setImage(img); });
    else setImage(null);
    return () => { alive = false; };
  }, [pref.id, pref.hasImage]);
  const Icon = pref.customIcon ? TILE_ICON_SET[pref.customIcon] : meta.icon;
  const badgeTone = pref.customTone ? TONE_SOLID[pref.customTone] : null;
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-2 px-2 py-2 rounded-xl border border-line min-h-[56px] ${
        isDragging ? "bg-surface-2" : "bg-surface"
      }`}
    >
      <button
        type="button"
        {...handleProps}
        aria-label={t("startScreen.dragHandle", { name: label })}
        className="p-2 -ms-2 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      {image ? (
        <img src={image} alt="" aria-hidden="true" className="w-9 h-9 rounded-lg object-cover shrink-0" />
      ) : badgeTone ? (
        <div className={`${badgeTone} p-2 rounded-lg text-fg shrink-0`}>
          <Icon size={18} aria-hidden="true" />
        </div>
      ) : (
        <div className="bg-icon-blue-soft p-2 rounded-lg text-icon-blue shrink-0">
          <Icon size={18} aria-hidden="true" />
        </div>
      )}
      <span className="flex-1 text-sm font-medium text-fg truncate">{label}</span>
      <button
        type="button"
        onClick={onPersonalize}
        aria-label={t("startScreen.personalizeTile", { name: label })}
        className="p-2 text-fg-muted hover:text-fg rounded-lg hover:bg-surface-2 transition-colors focus-visible:ring-2 focus-visible:ring-accent min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
      >
        <SlidersHorizontal size={18} aria-hidden="true" />
      </button>
      <Toggle
        checked={pref.visible}
        onChange={onToggle}
        aria-label={t(pref.visible ? "startScreen.hideTile" : "startScreen.showTile", { name: label })}
      />
    </li>
  );
}

interface TilePersonalizeDialogProps {
  pref: DashboardTilePref;
  onClose: () => void;
  onLabel: (label: string) => void;
  onTone: (tone: IconTone) => void;
  onIcon: (icon: TileIconKey) => void;
  onPickImage: (file: File) => void;
  /** Die Absage zum gewählten Bild — steht unter dem Auswahl-Knopf (0.1.56). */
  imageError?: string | null;
  onClearImage: () => void;
  onReset: () => void;
}

/**
 * 725: Editor einer einzelnen Kachel — Name, Farbe (Palette-Ton), Symbol
 * (kuratiertes Icon-Set) oder eigenes Bild. Alle Änderungen wirken sofort (die
 * Handler schreiben die Kachel-Pref bzw. das Bild). Bausteine: `CenteredDialog`,
 * `Button`, Swatch-/Icon-Raster als echte `radiogroup`.
 */
function TilePersonalizeDialog({ pref, onClose, onLabel, onTone, onIcon, onPickImage, imageError, onClearImage, onReset }: TilePersonalizeDialogProps) {
  const { t } = useTranslation();
  const meta = TILE_META[pref.id];
  const DefaultIcon = meta.icon;
  const defaultLabel = t(meta.labelKey);
  const [name, setName] = useState(pref.customLabel ?? "");
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (pref.hasImage) getTileImage(pref.id).then((img) => { if (alive) setImage(img); });
    else setImage(null);
    return () => { alive = false; };
  }, [pref.id, pref.hasImage]);

  const CurrentIcon = pref.customIcon ? TILE_ICON_SET[pref.customIcon] : DefaultIcon;
  const previewTone = pref.customTone ? TONE_SOLID[pref.customTone] : TONE_SOLID.blue;

  const isPersonalized = !!(pref.customLabel || pref.customTone || pref.customIcon || pref.hasImage);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onPickImage(file);
    e.target.value = "";
  };

  return (
    <CenteredDialog open onClose={onClose} size="md" radius="3xl" ariaLabel={t("startScreen.personalizeTitle", { name: defaultLabel })}>
      <div className="flex items-center gap-3 mb-4">
        {/* Live-Vorschau der Kachel */}
        <div className="w-14 h-14 rounded-2xl overflow-hidden shrink-0 flex items-center justify-center text-fg shadow-lg shadow-fg/20">
          {image ? (
            <img src={image} alt="" aria-hidden="true" className="w-14 h-14 object-cover" />
          ) : (
            <div className={`w-14 h-14 flex items-center justify-center ${previewTone}`}>
              <CurrentIcon size={26} aria-hidden="true" />
            </div>
          )}
        </div>
        <DialogTitle className="flex-1 text-lg font-bold text-fg">
          {t("startScreen.personalizeTitle", { name: name.trim() || defaultLabel })}
        </DialogTitle>
        {/* Schließen sitzt im Kopf (0.1.8) — jede Änderung ist schon gespeichert. */}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          className="shrink-0 min-h-[44px] min-w-[44px] -me-2 flex items-center justify-center rounded-full text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-5 max-h-[60vh] overflow-y-auto">
        {/* Name — Eingabefeld aus dem Baustein (0.1.37); vorher ein rohes
            `input` mit selbst zusammengesetzten Klassen. */}
        <TextField
          id="tile-name"
          label={t("startScreen.personalizeName")}
          value={name}
          maxLength={TILE_LABEL_MAX}
          placeholder={defaultLabel}
          onChange={(v) => { setName(v); onLabel(v); }}
        />

        {/* Farbe */}
        <div className="space-y-2">
          <p className="text-sm font-semibold text-fg">{t("startScreen.personalizeColor")}</p>
          <div role="radiogroup" aria-label={t("startScreen.personalizeColor")} className="flex flex-wrap gap-2">
            {TILE_TONES.map((tone) => {
              const selected = (pref.customTone ?? "blue") === tone && !!pref.customTone;
              return (
                <button
                  key={tone}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={t(`startScreen.tone.${tone}`)}
                  onClick={() => onTone(tone)}
                  className={`w-11 h-11 rounded-xl ${TONE_SOLID[tone]} flex items-center justify-center transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected ? "ring-2 ring-accent ring-offset-2 ring-offset-surface" : ""}`}
                >
                  {selected && <Check size={16} className="text-fg" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Symbol */}
        <div className="space-y-2">
          <p className="text-sm font-semibold text-fg">{t("startScreen.personalizeIcon")}</p>
          <div role="radiogroup" aria-label={t("startScreen.personalizeIcon")} className="grid grid-cols-6 gap-2">
            {TILE_ICON_KEYS.map((key, i) => {
              const IconC = TILE_ICON_SET[key];
              const selected = pref.customIcon === key && !pref.hasImage;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={t("startScreen.personalizeIconOption", { n: i + 1 })}
                  onClick={() => onIcon(key)}
                  className={`aspect-square rounded-xl flex items-center justify-center border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    selected ? "bg-accent-soft border-accent text-accent" : "bg-surface-2 border-line text-fg hover:brightness-110"
                  }`}
                >
                  <IconC size={20} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Eigenes Bild */}
        <div className="space-y-2">
          <p className="text-sm font-semibold text-fg">{t("startScreen.personalizeImage")}</p>
          <p className="text-xs text-fg-muted">{t("startScreen.personalizeImageDesc")}</p>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-2.5 rounded-xl bg-surface-2 border border-line text-sm text-fg cursor-pointer hover:brightness-110 focus-within:ring-2 focus-within:ring-accent min-h-[44px]">
              <ImagePlus size={18} aria-hidden="true" />
              {t("startScreen.personalizeImagePick")}
              <input type="file" accept="image/*" onChange={handleFile} className="sr-only" />
            </label>
            {pref.hasImage && (
              <Button variant="ghost" size="md" onClick={onClearImage}>
                <Trash2 size={18} aria-hidden="true" />
                {t("startScreen.personalizeImageRemove")}
              </Button>
            )}
          </div>
          {/* Immer da, nur der Satz ist bedingt (0.1.64): sonst bliebe die Absage beim Erscheinen stumm. */}
          <InlineError>{imageError}</InlineError>
        </div>
      </div>

      <div className="flex items-center gap-3 mt-5 pt-4 border-t border-line">
        <Button variant="ghost" size="md" onClick={onReset} disabled={!isPersonalized}>
          <RotateCcw size={18} aria-hidden="true" />
          {t("startScreen.personalizeReset")}
        </Button>
      </div>
    </CenteredDialog>
  );
}

interface WeatherValueRowProps {
  item: WeatherViewItem;
  onToggle: () => void;
}

function WeatherValueRow({ item, onToggle }: WeatherValueRowProps) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(item.id);
  const style = {
    transform,
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.95 : 1,
  };
  const label = t(`weather.valueLabel.${item.id}`);
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-2 px-2 py-2 rounded-xl border border-line min-h-[56px] ${
        isDragging ? "bg-surface-2" : "bg-surface"
      }`}
    >
      <button
        type="button"
        {...handleProps}
        aria-label={t("startScreen.dragHandle", { name: label })}
        className="p-2 -ms-2 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <div className="bg-icon-blue-soft p-2 rounded-lg text-icon-blue shrink-0">
        <CloudSun size={18} aria-hidden="true" />
      </div>
      <span className="flex-1 text-sm font-medium text-fg truncate">{label}</span>
      <Toggle
        checked={item.visible}
        onChange={onToggle}
        aria-label={t(item.visible ? "startScreen.hideTile" : "startScreen.showTile", { name: label })}
      />
    </li>
  );
}
