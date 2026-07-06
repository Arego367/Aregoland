import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookmarkPlus, Eye, EyeOff, Plus, Check, ChevronDown } from "lucide-react";
import AppHeader from "./AppHeader";
import Button from "./Button";
import SettingsCard from "./SettingsCard";
import { CenteredDialog, DialogTitle } from "./ui/AppDialog";
import {
  addItemToList,
  findForLaterList,
  isSeen,
  listLists,
  loadWorldSettings,
  markSeen,
  removeItemFromList,
  unmarkSeen,
} from "@/app/lib/world-storage";
import {
  broadcastListUpsert,
  broadcastSeenAdd,
  broadcastSeenRemove,
} from "@/app/lib/world-sync";
import { createContentSource, accountWorldFskCap } from "@/app/lib/world-content-source";
import { ARD_ZDF_BROADCASTERS } from "@/app/lib/world-mock-data";
import type {
  WorldContentItem,
  WorldDisplayMode,
  WorldEntity,
  WorldList,
  WorldSortMode,
} from "@/app/lib/world-types";
import WorldListEditor from "./WorldListEditor";

interface WorldContentViewProps {
  entity: WorldEntity;
  onBack: () => void;
  onEdit: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function WorldContentView({
  entity,
  onBack,
  onEdit,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: WorldContentViewProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<WorldContentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pickListItem, setPickListItem] = useState<WorldContentItem | null>(null);
  const [seenVersion, setSeenVersion] = useState(0);

  // Items entweder aus dem Adapter (Filter) oder aus der Listen-Item-Liste laden.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        if (entity.kind === "filter") {
          const source = createContentSource(entity.source);
          const feed = await source.fetchFeed(entity);
          if (!cancelled) setItems(feed);
        } else {
          // Liste: für jede gespeicherte ID das Item aus dem Adapter holen.
          // Pragmatischer Mock — alle Adapter heute sind ardZdf, keine Auswahl.
          const source = createContentSource("ard-zdf");
          const fetched = await Promise.all(
            entity.itemIds.map((id) => source.fetchItem(id)),
          );
          if (!cancelled) setItems(fetched.filter((i): i is WorldContentItem => i !== null));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entity]);

  useEffect(() => {
    // seenVersion-Bump erzwingt das Neurechnen von `sortedFiltered` (das
    // `accountWorldFskCap()` liest). Neben dem Gesehen-Status auch bei einer
    // Verschärfung des Verwalter-Welt-Hebels (694) oder einer FSK-Änderung, damit
    // bereits geladene Items live nachgefiltert werden statt erst beim Neuöffnen.
    const refresh = () => setSeenVersion((v) => v + 1);
    window.addEventListener("aregoland-world-seen-changed", refresh);
    window.addEventListener("aregoland-world-mode-changed", refresh);
    window.addEventListener("aregoland-fsk-updated", refresh);
    return () => {
      window.removeEventListener("aregoland-world-seen-changed", refresh);
      window.removeEventListener("aregoland-world-mode-changed", refresh);
      window.removeEventListener("aregoland-fsk-updated", refresh);
    };
  }, []);

  const displayMode: WorldDisplayMode = useMemo(() => {
    if (entity.displayMode) return entity.displayMode;
    return loadWorldSettings().displayMode;
  }, [entity]);

  const sortedFiltered = useMemo(() => {
    let result = items.slice();
    // Harte Kinderschutz-Schranke: der Konto-FSK ist die Obergrenze für ALLE
    // Items — auch für manuell befüllte Listen (z.B. Item vor einer Herabstufung
    // hinzugefügt). Greift unabhängig von der Filter/Adapter-Logik. Inkl.
    // Verwalter-Welt-Hebel (694): "begrenzt"/"aus" klemmt die Obergrenze auf 0.
    const fskCap = accountWorldFskCap();
    result = result.filter((i) => i.fsk <= fskCap);
    if (entity.hideSeen) {
      result = result.filter((i) => !isSeen(i.id));
    }
    if (entity.kind === "list" && entity.contentTypes.length > 0) {
      result = result.filter((i) => entity.contentTypes.includes(i.contentType));
    }
    return sortItems(result, entity.sort);
    // seenVersion zwingt das Memo zum Neurechnen wenn ein Gesehen-Status umschlägt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, entity, seenVersion]);

  const handleForLater = (item: WorldContentItem) => {
    const forLater = findForLaterList();
    const next = addItemToList(forLater.id, item.id);
    if (next) broadcastListUpsert(next, "update");
  };

  const handleAddToList = (item: WorldContentItem) => {
    setPickListItem(item);
  };

  const handleMarkSeen = (item: WorldContentItem) => {
    const now = new Date().toISOString();
    if (isSeen(item.id)) {
      unmarkSeen(item.id);
      broadcastSeenRemove(item.id);
    } else {
      markSeen(item.id);
      broadcastSeenAdd({ itemId: item.id, seenAt: now, updatedAt: now });
    }
  };

  const handleRemoveFromList = (item: WorldContentItem) => {
    if (entity.kind !== "list") return;
    const next = removeItemFromList(entity.id, item.id);
    if (next) broadcastListUpsert(next, "update");
  };

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={
          entity.kind === "list" && entity.builtin === "forLater"
            ? t("world.forLater.title")
            : entity.kind === "list" && entity.builtin === "myHouses"
              ? t("world.myHouses.title")
              : entity.name
        }
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
        moduleId="world"
        actions={
          entity.kind === "filter" || (entity.kind === "list" && !entity.builtin)
            ? [
                {
                  id: "edit",
                  label: t("world.editLabel"),
                  icon: PencilIcon,
                  onClick: onEdit,
                },
              ]
            : undefined
        }
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-2xl mx-auto">
          {loading ? (
            <p className="text-sm text-gray-400 text-center py-8">{t("world.loading")}</p>
          ) : sortedFiltered.length === 0 ? (
            <EmptyView entity={entity} t={t} />
          ) : (
            <ContentList
              items={sortedFiltered}
              displayMode={displayMode}
              entity={entity}
              onForLater={handleForLater}
              onAddToList={handleAddToList}
              onMarkSeen={handleMarkSeen}
              onRemoveFromList={
                entity.kind === "list" && entity.builtin !== "myHouses"
                  ? handleRemoveFromList
                  : undefined
              }
            />
          )}
        </div>
      </div>

      {pickListItem && (
        <PickListSheet
          item={pickListItem}
          onClose={() => setPickListItem(null)}
        />
      )}
    </div>
  );
}

function PencilIcon() {
  // Inline-SVG damit die Datei nicht zusätzliche lucide-Imports anhäufen muss.
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function sortItems(items: WorldContentItem[], mode: WorldSortMode): WorldContentItem[] {
  const copy = items.slice();
  switch (mode) {
    case "newest":
      copy.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
      break;
    case "oldest":
      copy.sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
      break;
    case "shortest":
      copy.sort((a, b) => a.durationSec - b.durationSec);
      break;
    case "longest":
      copy.sort((a, b) => b.durationSec - a.durationSec);
      break;
  }
  return copy;
}

function EmptyView({
  entity,
  t,
}: {
  entity: WorldEntity;
  t: (key: string) => string;
}) {
  return (
    <SettingsCard padding="xl" className="text-center mt-4">
      <p className="text-sm text-gray-400">
        {entity.kind === "filter"
          ? t("world.contentEmptyFilter")
          : entity.kind === "list" && entity.builtin === "forLater"
            ? t("world.contentEmptyForLater")
            : entity.kind === "list" && entity.builtin === "myHouses"
              ? t("world.contentEmptyMyHouses")
              : t("world.contentEmptyList")}
      </p>
    </SettingsCard>
  );
}

interface ContentListProps {
  items: WorldContentItem[];
  displayMode: WorldDisplayMode;
  entity: WorldEntity;
  onForLater: (item: WorldContentItem) => void;
  onAddToList: (item: WorldContentItem) => void;
  onMarkSeen: (item: WorldContentItem) => void;
  onRemoveFromList?: (item: WorldContentItem) => void;
}

function ContentList({
  items,
  displayMode,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentListProps) {
  if (displayMode === "grid") {
    return (
      <div className="grid grid-cols-2 gap-3">
        {items.map((item) => (
          <ContentCardItem
            key={item.id}
            item={item}
            compact
            onForLater={onForLater}
            onAddToList={onAddToList}
            onMarkSeen={onMarkSeen}
            onRemoveFromList={onRemoveFromList}
          />
        ))}
      </div>
    );
  }
  if (displayMode === "list" || displayMode === "rows") {
    return (
      <div className="space-y-1">
        {items.map((item) => (
          <ContentRowItem
            key={item.id}
            item={item}
            slim={displayMode === "list"}
            onForLater={onForLater}
            onAddToList={onAddToList}
            onMarkSeen={onMarkSeen}
            onRemoveFromList={onRemoveFromList}
          />
        ))}
      </div>
    );
  }
  // Default "cards"
  return (
    <div className="space-y-3">
      {items.map((item) => (
        <ContentCardItem
          key={item.id}
          item={item}
          onForLater={onForLater}
          onAddToList={onAddToList}
          onMarkSeen={onMarkSeen}
          onRemoveFromList={onRemoveFromList}
        />
      ))}
    </div>
  );
}

interface ContentItemProps {
  item: WorldContentItem;
  compact?: boolean;
  slim?: boolean;
  onForLater: (item: WorldContentItem) => void;
  onAddToList: (item: WorldContentItem) => void;
  onMarkSeen: (item: WorldContentItem) => void;
  onRemoveFromList?: (item: WorldContentItem) => void;
}

function ContentCardItem({
  item,
  compact,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentItemProps) {
  const seen = isSeen(item.id);
  const { t } = useTranslation();
  return (
    <article
      className={`bg-gray-800/60 border border-gray-700/60 rounded-2xl overflow-hidden ${
        seen ? "opacity-70" : ""
      }`}
    >
      <div className={`p-4 ${compact ? "space-y-1.5" : "space-y-2"}`}>
        <div className="flex items-center gap-2 text-xs text-gray-400">
          <span className="font-medium text-emerald-300">
            {broadcasterLabel(item.broadcaster)}
          </span>
          {item.showName && <span aria-hidden="true">·</span>}
          {item.showName && <span>{item.showName}</span>}
          <span aria-hidden="true">·</span>
          <span>{formatDuration(item.durationSec)}</span>
        </div>
        <h3 className={`${compact ? "text-sm" : "text-base"} font-bold text-white leading-snug`}>
          {item.title}
        </h3>
        {!compact && item.description && (
          <p className="text-sm text-gray-300 leading-relaxed">{item.description}</p>
        )}
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-gray-500">
          <span>{formatRelativeTime(item.publishedAt, t)}</span>
          <span aria-hidden="true">·</span>
          <span>{t(`world.contentType_${item.contentType}`)}</span>
          <span aria-hidden="true">·</span>
          <span>FSK {item.fsk}</span>
        </div>
      </div>
      <ActionRow
        item={item}
        onForLater={onForLater}
        onAddToList={onAddToList}
        onMarkSeen={onMarkSeen}
        onRemoveFromList={onRemoveFromList}
      />
    </article>
  );
}

function ContentRowItem({
  item,
  slim,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentItemProps) {
  const seen = isSeen(item.id);
  const { t } = useTranslation();
  return (
    <div
      className={`bg-gray-800/60 border border-gray-700/60 rounded-xl ${
        seen ? "opacity-70" : ""
      }`}
    >
      <div className={`flex items-center gap-3 p-3 ${slim ? "min-h-[44px]" : ""}`}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-gray-400 truncate">
            <span className="text-emerald-300 font-medium">{broadcasterLabel(item.broadcaster)}</span>
            <span aria-hidden="true">·</span>
            <span>{formatDuration(item.durationSec)}</span>
            <span aria-hidden="true">·</span>
            <span>{formatRelativeTime(item.publishedAt, t)}</span>
          </div>
          <div className="text-sm font-semibold text-white truncate">{item.title}</div>
        </div>
        <RowActions
          item={item}
          onForLater={onForLater}
          onAddToList={onAddToList}
          onMarkSeen={onMarkSeen}
          onRemoveFromList={onRemoveFromList}
        />
      </div>
    </div>
  );
}

function ActionRow({
  item,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentItemProps) {
  const { t } = useTranslation();
  const seen = isSeen(item.id);
  return (
    <div className="flex items-center gap-1 px-2 py-2 border-t border-gray-700/40">
      <ActionButton
        icon={<BookmarkPlus size={16} aria-hidden="true" />}
        label={t("world.actionForLater")}
        onClick={() => onForLater(item)}
      />
      <ActionButton
        icon={<Plus size={16} aria-hidden="true" />}
        label={t("world.actionAddToList")}
        onClick={() => onAddToList(item)}
      />
      <ActionButton
        icon={seen ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        label={seen ? t("world.actionMarkUnseen") : t("world.actionMarkSeen")}
        onClick={() => onMarkSeen(item)}
      />
      {onRemoveFromList && (
        <ActionButton
          icon={<Check size={16} aria-hidden="true" />}
          label={t("world.actionRemoveFromList")}
          onClick={() => onRemoveFromList(item)}
        />
      )}
    </div>
  );
}

function RowActions({
  item,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentItemProps) {
  const { t } = useTranslation();
  const seen = isSeen(item.id);
  return (
    <div className="flex items-center gap-1 shrink-0">
      <IconButton onClick={() => onForLater(item)} label={t("world.actionForLater")}>
        <BookmarkPlus size={16} aria-hidden="true" />
      </IconButton>
      <IconButton onClick={() => onAddToList(item)} label={t("world.actionAddToList")}>
        <Plus size={16} aria-hidden="true" />
      </IconButton>
      <IconButton
        onClick={() => onMarkSeen(item)}
        label={seen ? t("world.actionMarkUnseen") : t("world.actionMarkSeen")}
      >
        {seen ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </IconButton>
      {onRemoveFromList && (
        <IconButton
          onClick={() => onRemoveFromList(item)}
          label={t("world.actionRemoveFromList")}
        >
          <Check size={16} aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}

function ActionButton({
  icon,
  label,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex-1 min-h-[44px] flex items-center justify-center gap-1.5 px-2 text-xs font-medium text-gray-300 hover:text-white hover:bg-white/5 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      {icon}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function IconButton({
  onClick,
  label,
  children,
}: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="w-11 h-11 flex items-center justify-center rounded-full text-gray-300 hover:text-white hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      {children}
    </button>
  );
}

function PickListSheet({
  item,
  onClose,
}: {
  item: WorldContentItem;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // myHouses ist eine dynamische, eingebaute Liste (Doku 7.24, Raum-Aggregation)
  // ohne Editor und ohne Entfernen-Knopf — sie darf nicht als Ziel zum
  // Einsortieren erscheinen (sonst leerer Knopf + nicht entfernbares Item).
  const selectableLists = () =>
    listLists().filter((l) => l.builtin !== "myHouses");
  const [lists, setLists] = useState<WorldList[]>(selectableLists);
  const [creating, setCreating] = useState<WorldList | null>(null);

  useEffect(() => {
    const refresh = () => setLists(selectableLists());
    window.addEventListener("aregoland-world-lists-changed", refresh);
    return () => window.removeEventListener("aregoland-world-lists-changed", refresh);
  }, []);

  const addToList = (list: WorldList) => {
    const next = addItemToList(list.id, item.id);
    if (next) broadcastListUpsert(next, "update");
    onClose();
  };

  const startNewList = () => {
    const now = new Date().toISOString();
    setCreating({
      id: `world-list-${crypto.randomUUID()}`,
      kind: "list",
      name: "",
      icon: "Bookmark",
      gradient: "from-blue-500 to-cyan-500",
      sort: "newest",
      contentTypes: [],
      hideSeen: false,
      itemIds: [item.id],
      createdAt: now,
      updatedAt: now,
    });
  };

  return (
    <>
      <CenteredDialog
        open
        onClose={onClose}
        size="md"
        ariaLabel={t("world.pickListTitle")}
      >
        <DialogTitle className="text-lg font-bold text-white">
          {t("world.pickListTitle")}
        </DialogTitle>
        <div className="mt-4 space-y-2">
          {lists.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => addToList(l)}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-800 hover:bg-gray-700 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
            >
              <span className="text-sm text-white font-medium">
                {l.builtin === "forLater" ? t("world.forLater.title") : l.name}
              </span>
              <ChevronDown
                size={16}
                className="-rotate-90 text-gray-500"
                aria-hidden="true"
              />
            </button>
          ))}
          <button
            type="button"
            onClick={startNewList}
            className="w-full flex items-center gap-3 p-3 rounded-xl border-2 border-dashed border-gray-700 hover:border-blue-500 hover:bg-gray-800/50 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 min-h-[44px]"
          >
            <Plus size={16} aria-hidden="true" className="text-gray-400" />
            <span className="text-sm text-gray-300 font-medium">
              {t("world.pickListCreate")}
            </span>
          </button>
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </div>
      </CenteredDialog>
      {creating && (
        <WorldListEditor list={creating} onClose={() => setCreating(null)} />
      )}
    </>
  );
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} Min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} Std` : `${h} Std ${m} Min`;
}

function formatRelativeTime(iso: string, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const diffMs = Date.now() - Date.parse(iso);
  if (Number.isNaN(diffMs)) return iso;
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return t("world.justNow");
  if (minutes < 60) return t("world.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("world.hoursAgo", { count: hours });
  const days = Math.round(hours / 24);
  if (days < 30) return t("world.daysAgo", { count: days });
  return new Date(iso).toLocaleDateString("de-DE");
}

function broadcasterLabel(id: string): string {
  return ARD_ZDF_BROADCASTERS.find((b) => b.id === id)?.name ?? id;
}

