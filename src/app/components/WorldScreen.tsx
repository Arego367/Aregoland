import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import {
  Bookmark,
  Filter as FilterIcon,
  Globe,
  Home,
  Plus,
} from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";
import EntityCard from "./EntityCard";
import SectionTile from "./SectionTile";
import Button from "./Button";
import { CenteredDialog, DialogTitle, DialogDescription } from "./ui/AppDialog";
import WorldFilterEditor from "./WorldFilterEditor";
import ColumnFrame from "./ColumnFrame";
import { useReplaceConfirm } from "./ColumnReplaceConfirm";
import WorldListEditor from "./WorldListEditor";
import WorldContentView from "./WorldContentView";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { WORLD_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import {
  ensureWorldSeeded,
  listFilters,
  listLists,
  loadWorldSettings,
  saveSettings,
  POT_WORLD_FILTER,
  POT_WORLD_LIST,
} from "@/app/lib/world-storage";
import { broadcastSettings } from "@/app/lib/world-sync";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { isChildWorldOff } from "@/app/lib/child-lock";
import { iconFromKey } from "@/app/lib/world-ui";
import { visibleShowIds } from "@/app/lib/world-content-source";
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
  /** 4953f: the gear on the Welt start — Einstellungen › Welt. */
  onOpenWorldSettings: () => void;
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
  onOpenWorldSettings,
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
  // Die Filter-Untertitel zählen nur Sendungen bis zur Welt-Obergrenze (2946k) —
  // ändert sie sich, muss die Übersicht neu zählen, auch wenn `worldOff` bleibt.
  const [, setCapVersion] = useState(0);
  useEffect(() => {
    const refresh = () => {
      setWorldOff(isChildWorldOff());
      setCapVersion((v) => v + 1);
    };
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

  // Fehlt die geöffnete Entität, springt die Ansicht zur Übersicht. Das
  // Start-Ziel wird dabei nur bereinigt, wenn die Entität nachweislich GELÖSCHT
  // ist (Lösch-Notiz) — auf einem frisch verbundenen Gerät kommen die
  // Einstellungen oft vor den Filtern und Listen an, und ein „fehlt noch" darf
  // das abgeglichene Start-Ziel nicht für immer löschen. Die Bereinigung geht an
  // die anderen Geräte, sonst liefen sie auseinander.
  useEffect(() => {
    if (sub.kind !== "content") return;
    const exists =
      filters.some((f) => f.id === sub.entityId) ||
      lists.some((l) => l.id === sub.entityId);
    if (exists) return;
    const deleted =
      tombstonedAt(POT_WORLD_FILTER, sub.entityId) > 0 ||
      tombstonedAt(POT_WORLD_LIST, sub.entityId) > 0;
    if (deleted && loadWorldSettings().startEntityId === sub.entityId) {
      const saved = saveSettings({ startEntityId: undefined });
      if (saved) broadcastSettings(saved);
    }
    setSub({ kind: "overview" });
  }, [sub, filters, lists]);

  const forLaterList = useMemo(() => lists.find((l) => l.builtin === "forLater"), [lists]);
  const myHousesList = useMemo(() => lists.find((l) => l.builtin === "myHouses"), [lists]);
  const customLists = useMemo(() => lists.filter((l) => !l.builtin), [lists]);
  const everythingEmpty = filters.length === 0 && customLists.length === 0;

  // 4873aj (0.1.120): what replaces an open editor with unsaved input asks first.
  const replace = useReplaceConfirm();
  const editorOpenId = filterEditor?.id ?? listEditor?.id ?? null;
  const closeEditors = () => { setFilterEditor(null); setListEditor(null); };
  const openEntity = (entity: WorldEntity) => {
    const go = () => { closeEditors(); setSub({ kind: "content", entityId: entity.id }); };
    // The editor belongs to the filter or list it was opened for; opening
    // another one replaces both columns to its right.
    if (editorOpenId && editorOpenId !== entity.id) replace.guard(["edit"], go);
    else setSub({ kind: "content", entityId: entity.id });
  };
  const editEntity = (entity: WorldEntity) => {
    const go = () => {
      if (entity.kind === "filter") { setListEditor(null); setFilterEditor(entity); }
      else { setFilterEditor(null); setListEditor(entity); }
    };
    if (editorOpenId && editorOpenId !== entity.id) replace.guard(["edit"], go);
    else go();
  };

  // Die Editoren stehen außerhalb der Ansichts-Zweige: „Bearbeiten" im Kopf
  // einer geöffneten Liste oder eines Filters öffnet sie dort, wo man ist —
  // nicht erst nach dem Zurück zur Übersicht.
  const editors = (
    <>
      {filterEditor && (
        <WorldFilterEditor
          key={filterEditor.id}
          filter={filterEditor}
          onClose={() => setFilterEditor(null)}
        />
      )}
      {listEditor && (
        <WorldListEditor key={listEditor.id} list={listEditor} onClose={() => setListEditor(null)} />
      )}
    </>
  );

  if (worldOff) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader
          title={t("world.title")}
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
          <div className="max-w-lg mx-auto">
            <SettingsCard className="text-center space-y-3 py-8">
              <Globe size={40} className="mx-auto text-fg-muted" aria-hidden="true" />
              <h2 className="text-lg font-semibold">{t("world.offTitle")}</h2>
              <p className="text-sm text-fg-muted">{t("world.offText")}</p>
            </SettingsCard>
          </div>
        </div>
      </div>
    );
  }

  // 4873 (0.1.120): Welt on the column frame — level 1 the overview (filters
  // and lists), level 2 an opened filter or list, level 3 its editor („Filter
  // bearbeiten"), a window that stands as a column when there is room.
  let contentNode: ReactNode = null;
  let contentTitle = "";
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

    contentNode = (
      <WorldContentView
        entity={entity}
        onBack={() => { setFilterEditor(null); setListEditor(null); setSub({ kind: "overview" }); }}
        onEdit={() => editEntity(entity)}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
    );
    contentTitle = entity.name || t("world.title");
  }
  // The row whose content (or, from the overview, whose editor) stands open beside the list.
  const currentId = sub.kind === "content" ? sub.entityId : filterEditor?.id ?? listEditor?.id ?? null;

  const overview = (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("world.title")}
        onBack={onBack}
        moduleGear={{ module: "world", onSettings: onOpenWorldSettings }}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        actions={[
          {
            id: "create",
            label: t("world.plusLabel"),
            icon: Plus,
            onClick: () => setCreateDialogOpen(true),
          },
        ]}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-6">
          {/* Nimmt der Speicher einen gespeicherten Filter oder eine Liste nicht
              an, steht das auch hier — der Editor schließt auf die Übersicht. */}
          <StorageFailureNotice
            keys={WORLD_STORAGE_KEYS}
            title={t("world.storageFullTitle")}
            fullBody={t("world.storageFullBody")}
          />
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
                    tone={f.tone}
                  color={f.color}
                    title={f.name}
                    subtitle={filterSubtitle(f, t)}
                    onClick={() => openEntity(f)}
                  current={currentId === f.id}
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
                  tone={forLaterList.tone}
                  color={forLaterList.color}
                  title={t("world.forLater.title")}
                  subtitle={
                    forLaterList.itemIds.length > 0
                      ? t("world.itemCount", { count: forLaterList.itemIds.length })
                      : t("world.forLater.empty")
                  }
                  onClick={() => openEntity(forLaterList)}
                  current={currentId === forLaterList.id}
                  ariaLabel={t("world.openListAria", { name: t("world.forLater.title") })}
                  // Für-später ist nicht bearbeitbar
                />
              )}
              {myHousesList && (
                <EntityCard
                  key={myHousesList.id}
                  icon={<Home size={22} aria-hidden="true" />}
                  tone={myHousesList.tone}
                  color={myHousesList.color}
                  title={t("world.myHouses.title")}
                  subtitle={t("world.myHouses.subtitle")}
                  onClick={() => openEntity(myHousesList)}
                  current={currentId === myHousesList.id}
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
                  tone={l.tone}
                  color={l.color}
                  title={l.name}
                  subtitle={
                    l.itemIds.length > 0
                      ? t("world.itemCount", { count: l.itemIds.length })
                      : t("world.listEmpty")
                  }
                  onClick={() => openEntity(l)}
                  current={currentId === l.id}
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
        <DialogTitle className="text-lg font-bold text-fg">
          {t("world.createDialogTitle")}
        </DialogTitle>
        <DialogDescription className="text-sm text-fg-muted mt-2">
          {t("world.createDialogIntro")}
        </DialogDescription>
        <div className="mt-5 space-y-3">
          <button
            type="button"
            onClick={() => {
              setCreateDialogOpen(false);
              replace.guard(["edit"], () => { setListEditor(null); setFilterEditor(emptyFilter()); });
            }}
            className="w-full flex items-start gap-3 p-4 rounded-2xl bg-surface border border-line hover:border-accent hover:bg-surface-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[64px]"
          >
            <SectionTile icon={FilterIcon} tone="teal" className="shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-fg">{t("world.createFilterTitle")}</div>
              <div className="text-xs text-fg-muted mt-0.5">{t("world.createFilterDesc")}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateDialogOpen(false);
              replace.guard(["edit"], () => { setFilterEditor(null); setListEditor(emptyList()); });
            }}
            className="w-full flex items-start gap-3 p-4 rounded-2xl bg-surface border border-line hover:border-accent hover:bg-surface-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[64px]"
          >
            <SectionTile icon={Bookmark} tone="green" className="shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-fg">{t("world.createListTitle")}</div>
              <div className="text-xs text-fg-muted mt-0.5">{t("world.createListDesc")}</div>
            </div>
          </button>
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="secondary" onClick={() => setCreateDialogOpen(false)}>
            {t("common.cancel")}
          </Button>
        </div>
      </CenteredDialog>

    </div>
  );

  const editorTitle = filterEditor ? filterEditor.name || t("world.title") : listEditor ? listEditor.name || t("world.title") : "";
  return (
    <>
    <ColumnFrame
      module="world"
      unsaved={replace.unsaved}
      levels={[
        { id: "overview", title: t("world.title"), node: overview },
        ...(contentNode ? [{ id: "content", title: contentTitle, node: contentNode }] : []),
        ...(filterEditor || listEditor ? [{ id: "edit", key: editorOpenId ?? undefined, title: editorTitle, node: editors, headerless: true }] : []),
      ]}
    />
    {replace.dialog}
    </>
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
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-muted px-1">
        <span className="text-fg-muted">{icon}</span>
        {title}
      </div>
      {children}
    </div>
  );
}

function SectionEmpty({ text }: { text: string }) {
  return (
    <SettingsCard padding="md" className="text-sm text-fg-muted text-center">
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
      {/* Weiße Aufschrift auf voll-deckendem Palette-Ton — die dokumentierte
          Paarung (0.1.2). */}
      <div className="mx-auto w-14 h-14 rounded-2xl bg-icon-green-solid text-white flex items-center justify-center" aria-hidden="true">
        <Globe size={28} />
      </div>
      <h2 className="text-lg font-bold text-fg">{t("world.emptyStateTitle")}</h2>
      <p className="text-sm text-fg-muted">{t("world.emptyStateBody")}</p>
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
    tone: "green",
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
    tone: "blue",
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
  // Gezählt werden nur Sendungen bis zur Welt-Obergrenze — dieselbe Zahl wie im
  // Editor (2946k). Stehen nur verborgene darin, steht „0 Sendungen" da und
  // nicht „Alles": der Feed filtert weiter nach ihnen und bleibt leer.
  if (filter.shows.length > 0) {
    parts.push(t("world.filterSubtitleShows", { count: visibleShowIds(filter).length }));
  }
  if (parts.length === 0) return t("world.filterSubtitleAll");
  return parts.join(" · ");
}
