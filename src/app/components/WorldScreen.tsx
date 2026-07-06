import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Bookmark,
  Filter as FilterIcon,
  Globe,
  Home,
  Plus,
} from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";
import EntityCard from "./EntityCard";
import Button from "./Button";
import { CenteredDialog, DialogTitle, DialogDescription } from "./ui/AppDialog";
import WorldFilterEditor from "./WorldFilterEditor";
import WorldListEditor from "./WorldListEditor";
import WorldContentView from "./WorldContentView";
import {
  ensureWorldSeeded,
  listFilters,
  listLists,
  loadWorldSettings,
  saveSettings,
} from "@/app/lib/world-storage";
import { MODULE_COLORS } from "@/app/lib/module-colors";
import { isChildWorldOff } from "@/app/lib/child-lock";
import { iconFromKey, WORLD_GRADIENTS } from "@/app/lib/world-ui";
import type {
  WorldEntity,
  WorldFilter,
  WorldList,
} from "@/app/lib/world-types";

interface WorldScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

type SubScreen =
  | { kind: "overview" }
  | { kind: "content"; entityId: string };

export default function WorldScreen({
  onBack,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: WorldScreenProps) {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<WorldFilter[]>(() => {
    ensureWorldSeeded();
    return listFilters();
  });
  const [lists, setLists] = useState<WorldList[]>(() => {
    ensureWorldSeeded();
    return listLists();
  });
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [filterEditor, setFilterEditor] = useState<WorldFilter | null>(null);
  const [listEditor, setListEditor] = useState<WorldList | null>(null);
  const [sub, setSub] = useState<SubScreen>(() => {
    const settings = loadWorldSettings();
    if (settings.startEntityId) return { kind: "content", entityId: settings.startEntityId };
    return { kind: "overview" };
  });

  // 694: Verwalter-Welt-Hebel. Hat der Verwalter die Welt fürs FSK-0/6-Kind ganz
  // abgeschaltet, wird der Feed hier hart geblockt (deckt jeden Einstieg ab:
  // Dashboard-Kachel, Start-Bildschirm, Deep-Link). Live über das Welt-Modus- und
  // das FSK-Event (ab FSK 12 verschwindet der Hebel → Welt wieder frei).
  const [worldOff, setWorldOff] = useState(() => isChildWorldOff());
  useEffect(() => {
    const refresh = () => setWorldOff(isChildWorldOff());
    window.addEventListener("aregoland-world-mode-changed", refresh);
    window.addEventListener("aregoland-fsk-updated", refresh);
    return () => {
      window.removeEventListener("aregoland-world-mode-changed", refresh);
      window.removeEventListener("aregoland-fsk-updated", refresh);
    };
  }, []);

  // Bei Storage-Änderungen Listen aktualisieren.
  useEffect(() => {
    const refresh = () => {
      setFilters(listFilters());
      setLists(listLists());
    };
    window.addEventListener("aregoland-world-filters-changed", refresh);
    window.addEventListener("aregoland-world-lists-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("aregoland-world-filters-changed", refresh);
      window.removeEventListener("aregoland-world-lists-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // Zeigt das Start-Ziel auf eine gelöschte Entität, springt die Übersicht hier
  // einmalig zurück und bereinigt `startEntityId` dauerhaft — sonst läuft Welt
  // bei jedem Öffnen erneut auf den toten Eintrag und fällt zurück.
  useEffect(() => {
    if (sub.kind !== "content") return;
    const exists =
      filters.some((f) => f.id === sub.entityId) ||
      lists.some((l) => l.id === sub.entityId);
    if (exists) return;
    if (loadWorldSettings().startEntityId === sub.entityId) {
      saveSettings({ startEntityId: undefined });
    }
    setSub({ kind: "overview" });
  }, [sub, filters, lists]);

  const forLaterList = useMemo(() => lists.find((l) => l.builtin === "forLater"), [lists]);
  const myHousesList = useMemo(() => lists.find((l) => l.builtin === "myHouses"), [lists]);
  const customLists = useMemo(() => lists.filter((l) => !l.builtin), [lists]);
  const everythingEmpty = filters.length === 0 && customLists.length === 0;

  const openEntity = (entity: WorldEntity) => setSub({ kind: "content", entityId: entity.id });
  const editEntity = (entity: WorldEntity) => {
    if (entity.kind === "filter") setFilterEditor(entity);
    else setListEditor(entity);
  };

  if (worldOff) {
    return (
      <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
        <AppHeader
          title={t("world.title")}
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          moduleId="world"
        />
        <div className="flex-1 overflow-y-auto p-4">
          <div className="max-w-lg mx-auto">
            <SettingsCard className="text-center space-y-3 py-8">
              <Globe size={40} className="mx-auto text-gray-500" aria-hidden="true" />
              <h2 className="text-lg font-semibold">{t("world.offTitle")}</h2>
              <p className="text-sm text-gray-400">{t("world.offText")}</p>
            </SettingsCard>
          </div>
        </div>
      </div>
    );
  }

  if (sub.kind === "content") {
    const entity =
      filters.find((f) => f.id === sub.entityId) ??
      lists.find((l) => l.id === sub.entityId) ??
      null;

    if (!entity) {
      // Entität gelöscht — der Effect oben setzt `sub` zurück und bereinigt das
      // Start-Ziel. Bis dahin nichts rendern (kein WorldContentView mit null).
      return null;
    }

    return (
      <WorldContentView
        entity={entity}
        onBack={() => setSub({ kind: "overview" })}
        onEdit={() => editEntity(entity)}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("world.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        moduleId="world"
        actions={[
          {
            id: "create",
            label: t("world.plusLabel"),
            icon: Plus,
            onClick: () => setCreateDialogOpen(true),
          },
        ]}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-6">
          {/* Hinweis-Karte, wenn weder Filter noch eigene Listen existieren.
              Die eingebauten Listen (Für später, Meine Häuser) bleiben darunter
              immer erreichbar — die Sektionen werden nicht ersetzt. */}
          {everythingEmpty && (
            <EmptyState onCreate={() => setCreateDialogOpen(true)} t={t} />
          )}
          <Section
            icon={<FilterIcon size={16} aria-hidden="true" />}
            title={t("world.sectionFilters")}
          >
            {filters.length === 0 ? (
              <SectionEmpty text={t("world.sectionFiltersEmpty")} />
            ) : (
              <div className="space-y-2">
                {filters.map((f) => (
                  <EntityCard
                    key={f.id}
                    icon={(() => {
                      const Icon = iconFromKey(f.icon);
                      return <Icon size={22} aria-hidden="true" />;
                    })()}
                    gradient={f.gradient}
                    title={f.name}
                    subtitle={filterSubtitle(f, t)}
                    onClick={() => openEntity(f)}
                    ariaLabel={t("world.openFilterAria", { name: f.name })}
                    onEdit={() => editEntity(f)}
                    editAriaLabel={t("world.editFilterAria", { name: f.name })}
                  />
                ))}
              </div>
            )}
          </Section>

          <Section
            icon={<Bookmark size={16} aria-hidden="true" />}
            title={t("world.sectionLists")}
          >
            <div className="space-y-2">
              {forLaterList && (
                <EntityCard
                  key={forLaterList.id}
                  icon={<Bookmark size={22} aria-hidden="true" />}
                  gradient={forLaterList.gradient}
                  title={t("world.forLater.title")}
                  subtitle={
                    forLaterList.itemIds.length > 0
                      ? t("world.itemCount", { count: forLaterList.itemIds.length })
                      : t("world.forLater.empty")
                  }
                  onClick={() => openEntity(forLaterList)}
                  ariaLabel={t("world.openListAria", { name: t("world.forLater.title") })}
                  // Für-später ist nicht bearbeitbar
                />
              )}
              {myHousesList && (
                <EntityCard
                  key={myHousesList.id}
                  icon={<Home size={22} aria-hidden="true" />}
                  gradient={myHousesList.gradient}
                  title={t("world.myHouses.title")}
                  subtitle={t("world.myHouses.subtitle")}
                  onClick={() => openEntity(myHousesList)}
                  ariaLabel={t("world.openListAria", { name: t("world.myHouses.title") })}
                  // Meine Häuser ist nicht bearbeitbar
                />
              )}
              {customLists.length === 0 && !forLaterList && !myHousesList && (
                <SectionEmpty text={t("world.sectionListsEmpty")} />
              )}
              {customLists.map((l) => (
                <EntityCard
                  key={l.id}
                  icon={(() => {
                    const Icon = iconFromKey(l.icon);
                    return <Icon size={22} aria-hidden="true" />;
                  })()}
                  gradient={l.gradient}
                  title={l.name}
                  subtitle={
                    l.itemIds.length > 0
                      ? t("world.itemCount", { count: l.itemIds.length })
                      : t("world.listEmpty")
                  }
                  onClick={() => openEntity(l)}
                  ariaLabel={t("world.openListAria", { name: l.name })}
                  onEdit={() => editEntity(l)}
                  editAriaLabel={t("world.editListAria", { name: l.name })}
                />
              ))}
            </div>
          </Section>
        </div>
      </div>

      {/* Auswahl-Dialog: Filter oder Liste anlegen */}
      <CenteredDialog
        open={createDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
        size="md"
        ariaLabel={t("world.createDialogTitle")}
      >
        <DialogTitle className="text-lg font-bold text-white">
          {t("world.createDialogTitle")}
        </DialogTitle>
        <DialogDescription className="text-sm text-gray-300 mt-2">
          {t("world.createDialogIntro")}
        </DialogDescription>
        <div className="mt-5 space-y-3">
          <button
            type="button"
            onClick={() => {
              setCreateDialogOpen(false);
              setFilterEditor(emptyFilter());
            }}
            className="w-full flex items-start gap-3 p-4 rounded-2xl bg-gray-800 border border-gray-700 hover:border-blue-500 hover:bg-gray-700 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[64px]"
          >
            <div className={`shrink-0 w-10 h-10 rounded-xl ${MODULE_COLORS.world.bg} flex items-center justify-center text-white`} aria-hidden="true">
              <FilterIcon size={20} />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-white">{t("world.createFilterTitle")}</div>
              <div className="text-xs text-gray-400 mt-0.5">{t("world.createFilterDesc")}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateDialogOpen(false);
              setListEditor(emptyList());
            }}
            className="w-full flex items-start gap-3 p-4 rounded-2xl bg-gray-800 border border-gray-700 hover:border-blue-500 hover:bg-gray-700 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[64px]"
          >
            <div className="shrink-0 w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center text-white" aria-hidden="true">
              <Bookmark size={20} />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-white">{t("world.createListTitle")}</div>
              <div className="text-xs text-gray-400 mt-0.5">{t("world.createListDesc")}</div>
            </div>
          </button>
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="secondary" onClick={() => setCreateDialogOpen(false)}>
            {t("common.cancel")}
          </Button>
        </div>
      </CenteredDialog>

      {filterEditor && (
        <WorldFilterEditor
          filter={filterEditor}
          onClose={() => setFilterEditor(null)}
        />
      )}
      {listEditor && (
        <WorldListEditor list={listEditor} onClose={() => setListEditor(null)} />
      )}
    </div>
  );
}

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gray-400 px-1">
        <span className="text-gray-400">{icon}</span>
        {title}
      </div>
      {children}
    </div>
  );
}

function SectionEmpty({ text }: { text: string }) {
  return (
    <SettingsCard padding="md" className="text-sm text-gray-400 text-center">
      {text}
    </SettingsCard>
  );
}

function EmptyState({
  onCreate,
  t,
}: {
  onCreate: () => void;
  t: (key: string) => string;
}) {
  return (
    <SettingsCard padding="xl" className="text-center space-y-3">
      <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-500 flex items-center justify-center text-white" aria-hidden="true">
        <Globe size={28} />
      </div>
      <h2 className="text-lg font-bold text-white">{t("world.emptyStateTitle")}</h2>
      <p className="text-sm text-gray-300">{t("world.emptyStateBody")}</p>
      <div className="pt-2">
        <Button onClick={onCreate}>{t("world.emptyStateButton")}</Button>
      </div>
    </SettingsCard>
  );
}

function emptyFilter(): WorldFilter {
  const now = new Date().toISOString();
  return {
    id: `world-filter-${crypto.randomUUID()}`,
    kind: "filter",
    name: "",
    icon: "Newspaper",
    gradient: WORLD_GRADIENTS[0],
    source: "ard-zdf",
    broadcasters: [],
    categories: [],
    shows: [],
    hideKeywords: [],
    hideSeen: true,
    sort: "newest",
    contentTypes: [],
    createdAt: now,
    updatedAt: now,
  };
}

function emptyList(): WorldList {
  const now = new Date().toISOString();
  return {
    id: `world-list-${crypto.randomUUID()}`,
    kind: "list",
    name: "",
    icon: "Bookmark",
    gradient: WORLD_GRADIENTS[1],
    sort: "newest",
    contentTypes: [],
    hideSeen: false,
    itemIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

function filterSubtitle(filter: WorldFilter, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const parts: string[] = [];
  if (filter.broadcasters.length > 0) {
    parts.push(t("world.filterSubtitleBroadcasters", { count: filter.broadcasters.length }));
  }
  if (filter.categories.length > 0) {
    parts.push(t("world.filterSubtitleCategories", { count: filter.categories.length }));
  }
  if (filter.shows.length > 0) {
    parts.push(t("world.filterSubtitleShows", { count: filter.shows.length }));
  }
  if (parts.length === 0) return t("world.filterSubtitleAll");
  return parts.join(" · ");
}
