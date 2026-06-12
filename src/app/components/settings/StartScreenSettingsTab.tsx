import { useEffect, useMemo, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import {
  Calendar,
  Cloud,
  Check,
  ChevronDown,
  CloudSun,
  Euro,
  GripVertical,
  Globe,
  HeartHandshake,
  LayoutGrid,
  Users,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import {
  DndContext,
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
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import AppHeader from "../AppHeader";
import Toggle from "../Toggle";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import {
  DASHBOARD_TILE_DEFAULT_ORDER,
  loadDashboardTilePrefs,
  resetDashboardTilePrefs,
  saveDashboardTilePrefs,
  type DashboardTileId,
  type DashboardTilePref,
} from "@/app/lib/dashboard-tiles";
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

interface StartScreenSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

type DropdownOption = {
  id: string;
  label: string;
  leading: React.ReactNode;
  disabled?: boolean;
  disabledHint?: string;
};

type SectionKey = "startScreen" | "tiles" | "weather" | null;

const TILE_META: Record<DashboardTileId, { icon: IconType; labelKey: string }> = {
  menschen: { icon: Users, labelKey: "dashboard.menschen" },
  calendar: { icon: Calendar, labelKey: "dashboard.calendar" },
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

export default function StartScreenSettingsTab({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onOpenSearch,
}: StartScreenSettingsTabProps) {
  const { t } = useTranslation();
  const [startScreen, setStartScreen] = useState("dashboard");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [tilePrefs, setTilePrefs] = useState<DashboardTilePref[]>(() => loadDashboardTilePrefs());
  const deviceId = useMemo(() => loadIdentity()?.deviceId ?? null, []);
  const [weatherView, setWeatherView] = useState<WeatherViewItem[]>(() => loadWeatherView(deviceId));
  const [headerHours, setHeaderHours] = useState<number>(() => loadWeatherHeaderHours(deviceId));
  const [openSection, setOpenSection] = useState<SectionKey>(null);

  const toggleSectionOpen = (key: Exclude<SectionKey, null>) =>
    setOpenSection((prev) => (prev === key ? null : key));

  useEffect(() => {
    const saved = localStorage.getItem("aregoland_start_screen");
    if (saved) setStartScreen(saved);
  }, []);

  const handleStartScreenChange = (id: string) => {
    setStartScreen(id);
    localStorage.setItem("aregoland_start_screen", id);
    setDropdownOpen(false);
  };

  const updateTilePrefs = (next: DashboardTilePref[]) => {
    setTilePrefs(next);
    saveDashboardTilePrefs(next);
  };

  const toggleTile = (id: DashboardTileId) => {
    updateTilePrefs(tilePrefs.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p)));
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
  const currentOption = startScreenOptions.find((o) => o.id === startScreen) ?? startScreenOptions[0];

  const isDefaultTilePrefs =
    tilePrefs.every((p, i) => p.visible && p.id === DASHBOARD_TILE_DEFAULT_ORDER[i]);
  const isDefaultWeatherView =
    weatherView.every((v, i) => v.visible && v.id === WEATHER_VALUE_DEFAULTS[i]);

  return (
    <div className="flex flex-col h-screen w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("startScreen.tabTitle")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        search={{ onToggle: onOpenSearch, active: false, label: t("settings.searchToggle") }}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <CollapsibleSection
            variant="card"
            title={t("settings.startScreen")}
            leading={<SectionTile icon={LayoutGrid} tone="blue" />}
            isOpen={openSection === "startScreen"}
            onToggle={() => toggleSectionOpen("startScreen")}
          >
            <div className="p-4 space-y-2">
              <p className="text-xs text-fg-muted leading-relaxed">{t("settings.startScreenDesc")}</p>
              <div className="relative">
                <button
                  onClick={() => setDropdownOpen((o) => !o)}
                  aria-haspopup="listbox"
                  aria-expanded={dropdownOpen}
                  className="w-full flex items-center justify-between p-4 bg-surface-2 rounded-2xl border border-line hover:brightness-110 transition-colors focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
                >
                  <div className="flex items-center gap-3">
                    {currentOption.leading}
                    <span className="font-medium text-fg">{currentOption.label}</span>
                  </div>
                  <ChevronDown
                    size={18}
                    className={`text-fg-muted transition-transform ${dropdownOpen ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
                <AnimatePresence>
                  {dropdownOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.15 }}
                      role="listbox"
                      className="absolute z-50 mt-2 w-full max-h-64 overflow-y-auto bg-surface-2 rounded-2xl border border-line shadow-xl outline-none"
                    >
                      {startScreenOptions.map((opt) => {
                        const selected = opt.id === startScreen;
                        return (
                          <button
                            key={opt.id}
                            onClick={() => {
                              if (opt.disabled) return;
                              handleStartScreenChange(opt.id);
                            }}
                            aria-selected={selected}
                            role="option"
                            disabled={opt.disabled}
                            className={`w-full flex items-center justify-between px-4 py-3 transition-colors border-b border-line last:border-0 min-h-[44px] ${
                              opt.disabled
                                ? "opacity-40 cursor-not-allowed"
                                : selected
                                  ? "bg-accent-soft"
                                  : "hover:brightness-110"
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
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            variant="card"
            title={t("startScreen.tilesTitle")}
            leading={<SectionTile icon={LayoutGrid} tone="teal" />}
            isOpen={openSection === "tiles"}
            onToggle={() => toggleSectionOpen("tiles")}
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
                      <TileRow key={pref.id} pref={pref} onToggle={() => toggleTile(pref.id)} />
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
            isOpen={openSection === "weather"}
            onToggle={() => toggleSectionOpen("weather")}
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
        </div>
      </div>
    </div>
  );
}

interface TileRowProps {
  pref: DashboardTilePref;
  onToggle: () => void;
}

function TileRow({ pref, onToggle }: TileRowProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: pref.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.95 : 1,
  };
  const meta = TILE_META[pref.id];
  const Icon = meta.icon;
  const label = t(meta.labelKey);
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
        <Icon size={18} aria-hidden="true" />
      </div>
      <span className="flex-1 text-sm font-medium text-fg truncate">{label}</span>
      <Toggle
        checked={pref.visible}
        onChange={onToggle}
        aria-label={t(pref.visible ? "startScreen.hideTile" : "startScreen.showTile", { name: label })}
      />
    </li>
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
