import { useEffect, useMemo, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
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
} from "lucide-react";
import CircleOfPeople from "../icons/CircleOfPeople";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Toggle from "../Toggle";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import Button from "../Button";
import { CenteredDialog, DialogTitle } from "../ui/AppDialog";
import { showAppToast } from "@/app/lib/app-toast";
import {
  DASHBOARD_TILE_DEFAULT_ORDER,
  loadDashboardTilePrefs,
  resetDashboardTilePrefs,
  saveDashboardTilePrefs,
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

  useEffect(() => {
    const saved = localStorage.getItem("aregoland_start_screen");
    if (saved) setStartScreen(saved);
  }, []);

  const handleStartScreenChange = (id: string) => {
    setStartScreen(id);
    localStorage.setItem("aregoland_start_screen", id);
  };

  const updateTilePrefs = (next: DashboardTilePref[]) => {
    setTilePrefs(next);
    saveDashboardTilePrefs(next);
  };

  const toggleTile = (id: DashboardTileId) => {
    updateTilePrefs(tilePrefs.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p)));
  };

  // 725: Personalisierung pro Kachel (Name/Farbe/Symbol/Bild). Der Editor
  // liegt in einem Dialog; `personalizeId` steuert, welche Kachel offen ist.
  const [personalizeId, setPersonalizeId] = useState<DashboardTileId | null>(null);
  const patchTile = (id: DashboardTileId, patch: Partial<DashboardTilePref>) => {
    updateTilePrefs(tilePrefs.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };
  const handlePickTileImage = async (id: DashboardTileId, file: File) => {
    try {
      const dataUrl = await readTileImageFile(file);
      await setTileImage(id, dataUrl);
      patchTile(id, { hasImage: true });
    } catch (e) {
      const msg = e instanceof Error && e.message === "too-large"
        ? t("startScreen.personalizeImageTooLarge", { mb: Math.round(MAX_TILE_IMAGE_BYTES / (1024 * 1024)) })
        : t("startScreen.personalizeImageError");
      showAppToast({ text: msg, type: "danger" });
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

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    // EAA (WCAG 2.1.1): Drag&Drop auch per Tastatur — Griff fokussieren, Leertaste
    // greift, Pfeiltasten verschieben, Leertaste legt ab.
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleTileDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = tilePrefs.findIndex((p) => p.id === active.id);
    const newIdx = tilePrefs.findIndex((p) => p.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    updateTilePrefs(arrayMove(tilePrefs, oldIdx, newIdx));
  };

  const handleWeatherDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = weatherView.findIndex((v) => v.id === active.id);
    const newIdx = weatherView.findIndex((v) => v.id === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    updateWeatherView(arrayMove(weatherView, oldIdx, newIdx));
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

  const startScreenOptions: DropdownOption[] = [
    { id: "dashboard", label: t("settings.dashboardDefault"), leading: iconBadgeBlue(LayoutGrid) },
    { id: "menschen", label: t("dashboard.menschen"), leading: iconBadgeBlue(Users) },
    { id: "calendar", label: t("dashboard.calendar"), leading: iconBadgeBlue(Calendar) },
    { id: "spaces", label: t("dashboard.spacesLabel"), leading: iconBadgeBlue(LayoutGrid) },
    { id: "discover", label: t("dashboard.discover"), leading: iconBadgeBlue(HeartHandshake) },
    { id: "cloud", label: t("dashboard.cloud"), leading: iconBadgeBlue(Cloud) },
    { id: "world", label: t("dashboard.world"), leading: iconBadgeBlue(Globe) },
  ];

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
      <CollapsibleSection
        variant="card"
        title={t("settings.startScreen")}
        leading={<SectionTile icon={LayoutGrid} tone="blue" />}
        isOpen={openSection === "startScreen"}
        onToggle={() => toggleSectionOpen("startScreen")}
      >
            <div className="p-4 space-y-2">
              <p className="text-xs text-fg-muted leading-relaxed">{t("settings.startScreenDesc")}</p>
              <div role="radiogroup" aria-label={t("settings.startScreen")} className="space-y-2">
                {startScreenOptions.map((opt) => {
                  const selected = opt.id === startScreen;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        if (opt.disabled) return;
                        handleStartScreenChange(opt.id);
                      }}
                      disabled={opt.disabled}
                      className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl border transition-colors min-h-[44px] focus-visible:ring-2 focus-visible:ring-accent ${
                        opt.disabled
                          ? "border-line opacity-40 cursor-not-allowed"
                          : selected
                            ? "bg-accent-soft border-accent"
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
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleTileDragEnd}>
                <SortableContext items={tilePrefs.map((p) => p.id)} strategy={verticalListSortingStrategy}>
                  <ul className="space-y-2">
                    {tilePrefs.map((pref) => (
                      <TileRow
                        key={pref.id}
                        pref={pref}
                        onToggle={() => toggleTile(pref.id)}
                        onPersonalize={() => setPersonalizeId(pref.id)}
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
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
                <p className="text-sm font-medium text-fg">{t("startScreen.weatherHeaderHoursTitle")}</p>
                <p className="text-xs text-fg-muted leading-relaxed">{t("startScreen.weatherHeaderHoursDesc")}</p>
                <div
                  role="radiogroup"
                  aria-label={t("startScreen.weatherHeaderHoursTitle")}
                  className="flex flex-wrap gap-2"
                >
                  {headerHoursOptions.map((n) => {
                    const selected = n === headerHours;
                    const label =
                      n === 0
                        ? t("startScreen.weatherHeaderHoursOff")
                        : t("startScreen.weatherHeaderHoursValue", { count: n });
                    return (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={label}
                        onClick={() => changeHeaderHours(n)}
                        className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent ${
                          selected
                            ? "bg-accent text-accent-fg border-accent"
                            : "bg-surface-2 text-fg border-line hover:brightness-110"
                        }`}
                      >
                        {n === 0 ? t("startScreen.weatherHeaderHoursOff") : n}
                      </button>
                    );
                  })}
                </div>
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
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleWeatherDragEnd}>
                <SortableContext items={weatherView.map((v) => v.id)} strategy={verticalListSortingStrategy}>
                  <ul className="space-y-2">
                    {weatherView.map((item) => (
                      <WeatherValueRow key={item.id} item={item} onToggle={() => toggleWeatherValue(item.id)} />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
            </div>
          </CollapsibleSection>

          {/* 725: Personalisierungs-Dialog der gerade gewählten Kachel. */}
          {personalizeId && (
            <TilePersonalizeDialog
              pref={tilePrefs.find((p) => p.id === personalizeId)!}
              onClose={() => setPersonalizeId(null)}
              onLabel={(label) => patchTile(personalizeId, { customLabel: label || undefined })}
              onTone={(tone) => patchTile(personalizeId, { customTone: tone })}
              onIcon={(icon) => patchTile(personalizeId, { customIcon: icon })}
              onPickImage={(file) => handlePickTileImage(personalizeId, file)}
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
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: pref.id });
  const style = {
    transform: CSS.Transform.toString(transform),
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
        {...attributes}
        {...listeners}
        aria-label={t("startScreen.dragHandle", { name: label })}
        className="p-2 -ms-2 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      {image ? (
        <img src={image} alt="" aria-hidden="true" className="w-9 h-9 rounded-lg object-cover shrink-0" />
      ) : badgeTone ? (
        <div className={`${badgeTone} p-2 rounded-lg text-white shrink-0`}>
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
  onClearImage: () => void;
  onReset: () => void;
}

/**
 * 725: Editor einer einzelnen Kachel — Name, Farbe (Palette-Ton), Symbol
 * (kuratiertes Icon-Set) oder eigenes Bild. Alle Änderungen wirken sofort (die
 * Handler schreiben die Kachel-Pref bzw. das Bild). Bausteine: `CenteredDialog`,
 * `Button`, Swatch-/Icon-Raster als echte `radiogroup`.
 */
function TilePersonalizeDialog({ pref, onClose, onLabel, onTone, onIcon, onPickImage, onClearImage, onReset }: TilePersonalizeDialogProps) {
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
        <div className="w-14 h-14 rounded-2xl overflow-hidden shrink-0 flex items-center justify-center text-white shadow-lg shadow-black/20">
          {image ? (
            <img src={image} alt="" aria-hidden="true" className="w-14 h-14 object-cover" />
          ) : (
            <div className={`w-14 h-14 flex items-center justify-center ${previewTone}`}>
              <CurrentIcon size={26} aria-hidden="true" />
            </div>
          )}
        </div>
        <DialogTitle className="text-lg font-bold text-fg">
          {t("startScreen.personalizeTitle", { name: name.trim() || defaultLabel })}
        </DialogTitle>
      </div>

      <div className="space-y-5 max-h-[60vh] overflow-y-auto">
        {/* Name */}
        <div className="space-y-1.5">
          <label htmlFor="tile-name" className="text-sm font-semibold text-fg">{t("startScreen.personalizeName")}</label>
          <input
            id="tile-name"
            type="text"
            value={name}
            maxLength={24}
            placeholder={defaultLabel}
            onChange={(e) => { setName(e.target.value); onLabel(e.target.value); }}
            className="w-full px-3 py-2.5 rounded-xl bg-surface-2 border border-line text-fg text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
          />
        </div>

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
                  {selected && <Check size={16} className="text-white" aria-hidden="true" />}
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
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 mt-5 pt-4 border-t border-line">
        <Button variant="ghost" size="md" onClick={onReset} disabled={!isPersonalized}>
          <RotateCcw size={18} aria-hidden="true" />
          {t("startScreen.personalizeReset")}
        </Button>
        <Button variant="primary" size="md" onClick={onClose}>
          {t("common.done")}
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
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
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
        {...attributes}
        {...listeners}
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
