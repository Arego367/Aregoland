import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Calendar,
  Cloud,
  Check,
  ChevronDown,
  CloudSun,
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
  cloud: { icon: Cloud, labelKey: "dashboard.cloud" },
};

function iconBadgeBlue(Icon: IconType) {
  return (
    <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
      <Icon size={18} />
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
  const aregolandId = useMemo(() => loadIdentity()?.aregolandId ?? null, []);
  const [weatherView, setWeatherView] = useState<WeatherViewItem[]>(() => loadWeatherView(aregolandId));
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
    saveWeatherView(aregolandId, next);
  };

  const toggleWeatherValue = (id: WeatherValueId) => {
    updateWeatherView(weatherView.map((v) => (v.id === id ? { ...v, visible: !v.visible } : v)));
  };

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
    setWeatherView(resetWeatherView(aregolandId));
  };

  const startScreenOptions: DropdownOption[] = [
    { id: "dashboard", label: t("settings.dashboardDefault"), leading: iconBadgeBlue(LayoutGrid) },
    { id: "menschen", label: t("dashboard.menschen"), leading: iconBadgeBlue(Users) },
    { id: "calendar", label: t("dashboard.calendar"), leading: iconBadgeBlue(Calendar) },
    { id: "spaces", label: t("dashboard.spacesLabel"), leading: iconBadgeBlue(LayoutGrid) },
    { id: "discover", label: t("dashboard.discover"), leading: iconBadgeBlue(HeartHandshake) },
    { id: "cloud", label: t("dashboard.cloud"), leading: iconBadgeBlue(Cloud) },
    {
      id: "world",
      label: t("dashboard.world"),
      leading: iconBadgeBlue(Globe),
      disabled: true,
      disabledHint: t("startScreen.worldDisabledHint"),
    },
  ];
  const currentOption = startScreenOptions.find((o) => o.id === startScreen) ?? startScreenOptions[0];

  const isDefaultTilePrefs =
    tilePrefs.every((p, i) => p.visible && p.id === DASHBOARD_TILE_DEFAULT_ORDER[i]);
  const isDefaultWeatherView =
    weatherView.every((v, i) => v.visible && v.id === WEATHER_VALUE_DEFAULTS[i]);

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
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
          <AccordionSection
            title={t("settings.startScreen")}
            isOpen={openSection === "startScreen"}
            onToggle={() => toggleSectionOpen("startScreen")}
          >
            <div className="p-4 space-y-2">
              <p className="text-xs text-gray-400 leading-relaxed">{t("settings.startScreenDesc")}</p>
              <div className="relative">
                <button
                  onClick={() => setDropdownOpen((o) => !o)}
                  aria-haspopup="listbox"
                  aria-expanded={dropdownOpen}
                  className="w-full flex items-center justify-between p-4 bg-gray-900/60 rounded-2xl border border-gray-700/50 hover:bg-gray-900 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
                >
                  <div className="flex items-center gap-3">
                    {currentOption.leading}
                    <span className="font-medium text-white">{currentOption.label}</span>
                  </div>
                  <ChevronDown
                    size={18}
                    className={`text-gray-400 transition-transform ${dropdownOpen ? "rotate-180" : ""}`}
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
                      className="absolute z-50 mt-2 w-full max-h-64 overflow-y-auto bg-gray-800 rounded-2xl border border-gray-700/50 shadow-xl outline-none"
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
                            className={`w-full flex items-center justify-between px-4 py-3 transition-colors border-b border-gray-700/30 last:border-0 min-h-[44px] ${
                              opt.disabled
                                ? "opacity-40 cursor-not-allowed"
                                : selected
                                  ? "bg-blue-900/20"
                                  : "hover:bg-gray-700/50"
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              {opt.leading}
                              <span className={`text-sm font-medium ${selected ? "text-blue-400" : "text-white"}`}>
                                {opt.label}
                              </span>
                              {opt.disabledHint && (
                                <span className="text-[10px] text-gray-600 ml-1">{opt.disabledHint}</span>
                              )}
                            </div>
                            {selected && (
                              <div className="bg-blue-500 rounded-full p-0.5">
                                <Check size={12} className="text-white" aria-hidden="true" />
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
          </AccordionSection>

          <AccordionSection
            title={t("startScreen.tilesTitle")}
            isOpen={openSection === "tiles"}
            onToggle={() => toggleSectionOpen("tiles")}
          >
            <div className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-gray-400 leading-relaxed flex-1">{t("startScreen.tilesDesc")}</p>
                {!isDefaultTilePrefs && (
                  <button
                    type="button"
                    onClick={handleTileReset}
                    className="shrink-0 text-xs text-gray-300 hover:text-white px-2 py-1 rounded-lg hover:bg-white/5 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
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
          </AccordionSection>

          <AccordionSection
            title={t("startScreen.weatherTitle")}
            isOpen={openSection === "weather"}
            onToggle={() => toggleSectionOpen("weather")}
          >
            <div className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-gray-400 leading-relaxed flex-1">{t("startScreen.weatherDesc")}</p>
                {!isDefaultWeatherView && (
                  <button
                    type="button"
                    onClick={handleWeatherReset}
                    className="shrink-0 text-xs text-gray-300 hover:text-white px-2 py-1 rounded-lg hover:bg-white/5 transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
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
          </AccordionSection>
        </div>
      </div>
    </div>
  );
}

interface AccordionSectionProps {
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function AccordionSection({ title, isOpen, onToggle, children }: AccordionSectionProps) {
  return (
    <div className="bg-gray-800/50 rounded-2xl border border-gray-700/50 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-800/80 transition-colors text-left focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
      >
        <span className="text-sm font-bold text-gray-400 uppercase tracking-wider flex-1">{title}</span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className={`text-gray-400 transition-transform shrink-0 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-gray-700/50"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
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
      className={`flex items-center gap-2 px-2 py-2 rounded-xl border border-gray-700/60 min-h-[56px] ${
        isDragging ? "bg-gray-700" : "bg-gray-900/40"
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t("startScreen.dragHandle", { name: label })}
        className="p-2 -ml-2 text-gray-400 hover:text-gray-200 cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400 shrink-0">
        <Icon size={18} />
      </div>
      <span className="flex-1 text-sm font-medium text-gray-100 truncate">{label}</span>
      <Toggle
        tone="green"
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
      className={`flex items-center gap-2 px-2 py-2 rounded-xl border border-gray-700/60 min-h-[56px] ${
        isDragging ? "bg-gray-700" : "bg-gray-900/40"
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t("startScreen.dragHandle", { name: label })}
        className="p-2 -ml-2 text-gray-400 hover:text-gray-200 cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400 shrink-0">
        <CloudSun size={18} />
      </div>
      <span className="flex-1 text-sm font-medium text-gray-100 truncate">{label}</span>
      <Toggle
        tone="green"
        checked={item.visible}
        onChange={onToggle}
        aria-label={t(item.visible ? "startScreen.hideTile" : "startScreen.showTile", { name: label })}
      />
    </li>
  );
}
