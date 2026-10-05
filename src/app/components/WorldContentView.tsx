import { appLocale } from "@/app/lib/clock-format";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { BookmarkPlus, Eye, EyeOff, Plus, Check, ChevronDown } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import AddEntryButton from "./AddEntryButton";
import AppMenu, { AppMenuDotsButton } from "./AppMenu";
import SettingsCard from "./SettingsCard";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { WORLD_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import { CenteredDialog, DialogTitle } from "./ui/AppDialog";
import {
  addItemToList,
  findForLaterList,
  listLists,
  loadWorldSettings,
  markSeen,
  removeItemFromList,
  seenIdSet,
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  // Wie viele Einträge einer Liste die Quelle nicht (mehr) liefert — nicht mehr
  // im Angebot oder über der Altersstufe. Sie bleiben in der Liste stehen (ein
  // anderes Gerät, eine spätere Stufe kann sie zeigen), aber die Zahl auf der
  // Übersicht soll hier nicht unerklärt größer sein als was zu sehen ist.
  const [unavailable, setUnavailable] = useState(0);
  const [pickListItem, setPickListItem] = useState<WorldContentItem | null>(null);
  const [seenVersion, setSeenVersion] = useState(0);
  // Für welche Entität schon einmal geladen wurde. Ändert sich nur ihr Stand
  // (Eintrag entfernt, „Für später" in der Für-später-Ansicht), bleiben die
  // bisherigen Inhalte stehen, bis die neuen da sind — kein „Wird geladen …"
  // dazwischen, kein Sprung der Scroll-Position.
  const loadedFor = useRef<string | null>(null);

  // Items entweder aus dem Adapter (Filter) oder aus der Listen-Item-Liste laden.
  useEffect(() => {
    let cancelled = false;
    if (loadedFor.current !== entity.id) setLoading(true);
    setLoadFailed(false);
    (async () => {
      try {
        if (entity.kind === "filter") {
          const source = createContentSource(entity.source);
          const feed = await source.fetchFeed(entity);
          if (cancelled) return;
          setItems(feed);
          setUnavailable(0);
        } else {
          // Liste: für jede gespeicherte ID das Item aus dem Adapter holen.
          // Pragmatischer Mock — alle Adapter heute sind ardZdf, keine Auswahl.
          const source = createContentSource("ard-zdf");
          const fetched = await Promise.all(
            entity.itemIds.map((id) => source.fetchItem(id)),
          );
          if (cancelled) return;
          const found = fetched.filter((i): i is WorldContentItem => i !== null);
          setItems(found);
          setUnavailable(entity.builtin === "myHouses" ? 0 : fetched.length - found.length);
        }
        loadedFor.current = entity.id;
      } catch (err) {
        if (cancelled) return;
        console.warn("[world] load failed", err);
        setItems([]);
        setLoadFailed(true);
        loadedFor.current = null;
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entity, reloadToken]);

  useEffect(() => {
    // seenVersion-Bump erzwingt das Neurechnen von `sortedFiltered` (das
    // `accountWorldFskCap()` liest), wenn ein Gesehen-Status umschlägt.
    const refresh = () => setSeenVersion((v) => v + 1);
    // Sinkt die Obergrenze (FSK-Änderung, Verwalter-Welt-Hebel 694), dürfen die
    // höheren Items nicht bloss ausgeblendet im Zustand liegen bleiben (2946h,
    // Aras 2943s): sofort aus `items` werfen und mit der neuen Obergrenze neu
    // laden — so kommt bei einer Lockerung auch das Erlaubte dazu.
    const recap = () => {
      const fskCap = accountWorldFskCap();
      setItems((prev) => prev.filter((i) => i.fsk <= fskCap));
      setReloadToken((n) => n + 1);
    };
    window.addEventListener("aregoland-world-seen-changed", refresh);
    window.addEventListener("aregoland-world-mode-changed", recap);
    window.addEventListener("aregoland-fsk-updated", recap);
    return () => {
      window.removeEventListener("aregoland-world-seen-changed", refresh);
      window.removeEventListener("aregoland-world-mode-changed", recap);
      window.removeEventListener("aregoland-fsk-updated", recap);
    };
  }, []);

  const displayMode: WorldDisplayMode = useMemo(() => {
    if (entity.displayMode) return entity.displayMode;
    return loadWorldSettings().displayMode;
  }, [entity]);

  // Die gesehenen IDs EINMAL je Darstellung lesen, nicht je Item und Knopf.
  const seenIds = useMemo(
    () => seenIdSet(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seenVersion],
  );

  const sortedFiltered = useMemo(() => {
    let result = items.slice();
    // Harte Kinderschutz-Schranke: der Konto-FSK ist die Obergrenze für ALLE
    // Items — auch für manuell befüllte Listen (z.B. Item vor einer Herabstufung
    // hinzugefügt). Greift unabhängig von der Filter/Adapter-Logik. Inkl.
    // Verwalter-Welt-Hebel (694): "begrenzt"/"aus" klemmt die Obergrenze auf 0.
    const fskCap = accountWorldFskCap();
    result = result.filter((i) => i.fsk <= fskCap);
    if (entity.hideSeen) {
      result = result.filter((i) => !seenIds.has(i.id));
    }
    if (entity.kind === "list" && entity.contentTypes.length > 0) {
      result = result.filter((i) => entity.contentTypes.includes(i.contentType));
    }
    return sortItems(result, entity.sort);
    // seenVersion zwingt das Memo zum Neurechnen wenn ein Gesehen-Status umschlägt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, entity, seenVersion, seenIds]);

  // Was hier nicht abgelegt wurde, geht auch nicht an die anderen Geräte
  // (1409g) — die Speicher-Meldung oben sagt es dem Menschen.
  const handleForLater = (item: WorldContentItem) => {
    const forLater = findForLaterList();
    const next = addItemToList(forLater.id, item.id);
    if (next) broadcastListUpsert(next);
  };

  const handleAddToList = (item: WorldContentItem) => {
    setPickListItem(item);
  };

  const handleMarkSeen = (item: WorldContentItem) => {
    if (seenIds.has(item.id)) {
      if (unmarkSeen(item.id)) broadcastSeenRemove(item.id);
    } else {
      // Gesendet wird genau der abgelegte Vermerk — ein Stempel, nicht zwei.
      const record = markSeen(item.id);
      if (record) broadcastSeenAdd(record);
    }
  };

  const handleRemoveFromList = (item: WorldContentItem) => {
    if (entity.kind !== "list") return;
    const next = removeItemFromList(entity.id, item.id);
    if (next) broadcastListUpsert(next);
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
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

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto">
          {/* 1445q: Der Feed selbst ist fluechtig — was hier verloren geht, ist
              das, was der Mensch sich EINGERICHTET hat: Filter, Listen,
              Einstellungen. Ein „fuer spaeter" gemerkter Beitrag, den der
              Speicher nicht annahm, waere sonst beim naechsten Start weg, ohne
              dass es je jemand gesagt haette. */}
          <StorageFailureNotice
            keys={WORLD_STORAGE_KEYS}
            title={t("world.storageFullTitle")}
            fullBody={t("world.storageFullBody")}
            className="mb-3"
          />
          {unavailable > 0 && !loading && !loadFailed && (
            <p className="text-xs text-fg-muted mb-3">
              {t("world.listUnavailable", { count: unavailable })}
            </p>
          )}
          {loading ? (
            <p className="text-sm text-fg-muted text-center py-8">{t("world.loading")}</p>
          ) : loadFailed ? (
            <SettingsCard padding="xl" className="text-center mt-4 space-y-3">
              <p className="text-sm text-fg-muted">{t("world.loadFailed")}</p>
              <Button variant="secondary" onClick={() => setReloadToken((n) => n + 1)}>
                {t("common.retry")}
              </Button>
            </SettingsCard>
          ) : sortedFiltered.length === 0 ? (
            <EmptyView entity={entity} t={t} />
          ) : (
            <ContentList
              items={sortedFiltered}
              seenIds={seenIds}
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
      <p className="text-sm text-fg-muted">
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
  seenIds: Set<string>;
  displayMode: WorldDisplayMode;
  entity: WorldEntity;
  onForLater: (item: WorldContentItem) => void;
  onAddToList: (item: WorldContentItem) => void;
  onMarkSeen: (item: WorldContentItem) => void;
  onRemoveFromList?: (item: WorldContentItem) => void;
}

function ContentList({
  items,
  seenIds,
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
            seen={seenIds.has(item.id)}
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
            seen={seenIds.has(item.id)}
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
          seen={seenIds.has(item.id)}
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
  seen: boolean;
  compact?: boolean;
  slim?: boolean;
  onForLater: (item: WorldContentItem) => void;
  onAddToList: (item: WorldContentItem) => void;
  onMarkSeen: (item: WorldContentItem) => void;
  onRemoveFromList?: (item: WorldContentItem) => void;
}

function ContentCardItem({
  item,
  seen,
  compact,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentItemProps) {
  const { t } = useTranslation();
  return (
    <article
      className={`bg-surface border border-line rounded-2xl overflow-hidden ${
        seen ? "opacity-70" : ""
      }`}
    >
      <div className={`p-4 ${compact ? "space-y-1.5" : "space-y-2"}`}>
        <div className="flex items-center gap-2 text-xs text-fg-muted">
          <span className="font-medium text-accent">
            {broadcasterLabel(item.broadcaster)}
          </span>
          {item.showName && <span aria-hidden="true">·</span>}
          {item.showName && <span>{item.showName}</span>}
          <span aria-hidden="true">·</span>
          <span>{formatDuration(item.durationSec, appLocale())}</span>
        </div>
        <h3 className={`${compact ? "text-sm" : "text-base"} font-bold text-fg leading-snug`}>
          {item.title}
        </h3>
        {!compact && item.description && (
          <p className="text-sm text-fg-muted leading-relaxed">{item.description}</p>
        )}
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-fg-muted">
          <span>{formatRelativeTime(item.publishedAt, t)}</span>
          <span aria-hidden="true">·</span>
          <span>{t(`world.contentType_${item.contentType}`)}</span>
          <span aria-hidden="true">·</span>
          <span>FSK {item.fsk}</span>
        </div>
      </div>
      <ItemActions
        item={item}
        seen={seen}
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
  seen,
  slim,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentItemProps) {
  const { t } = useTranslation();
  return (
    <div
      className={`bg-surface border border-line rounded-xl ${
        seen ? "opacity-70" : ""
      }`}
    >
      <div className={`flex items-center gap-3 p-3 ${slim ? "min-h-[44px]" : ""}`}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-fg-muted truncate">
            <span className="text-accent font-medium">{broadcasterLabel(item.broadcaster)}</span>
            <span aria-hidden="true">·</span>
            <span>{formatDuration(item.durationSec, appLocale())}</span>
            <span aria-hidden="true">·</span>
            <span>{formatRelativeTime(item.publishedAt, t)}</span>
          </div>
          <div className="text-sm font-semibold text-fg truncate">{item.title}</div>
        </div>
        <ItemActions
          item={item}
          seen={seen}
          iconsOnly
          onForLater={onForLater}
          onAddToList={onAddToList}
          onMarkSeen={onMarkSeen}
          onRemoveFromList={onRemoveFromList}
        />
      </div>
    </div>
  );
}

/**
 * Die Aktionen zu einem Inhalt — „Für später", „Zu Liste", „Gesehen" und (nur
 * in einer eigenen Liste) „Entfernen".
 *
 * EINE Komponente, zwei Darstellungen — die Abgrenzung aus `0 App Module.md`
 * 0.1.33 („offene Aktionsleiste oder Punkt-Menü?") entscheidet nach dem Platz,
 * nicht nach der Zahl der Aktionen:
 *
 * * **Karte/Kachel** (Platz für Wörter): alle Aktionen offen als Leiste, jede
 *   ein Standard-Knopf (0.1.7, `ghost`) mit sichtbarer Beschriftung.
 * * **Zeile** (`iconsOnly`, dichte Liste): genau EIN offener Knopf —
 *   Gesehen/Ungesehen, die Aktion, die man beim Durchgehen am laufenden Band
 *   braucht. Der Rest liegt im Punkt-Menü (0.1.33) mit beschrifteten Einträgen,
 *   „Entfernen" dort in der Gefahr-Rolle. Mehrere unbeschriftete Symbol-Knöpfe
 *   nebeneinander gibt es in einer Zeile nicht: zu klein zu treffen, sie lassen
 *   raten was sie tun, und für die Sprachausgabe klingen sie gleich.
 *
 * Die Leiste hieß früher `ActionRow` wie der gleichnamige Baustein (0.1.14) und
 * baute ihn mit zwei eigenen Knopf-Bauten nach; der Baustein selbst trägt genau
 * EINE Aktion und passt hier nicht.
 */
function ItemActions({
  item,
  seen,
  iconsOnly,
  onForLater,
  onAddToList,
  onMarkSeen,
  onRemoveFromList,
}: ContentItemProps & { iconsOnly?: boolean }) {
  const { t } = useTranslation();

  const seenLabel = seen ? t("world.actionMarkUnseen") : t("world.actionMarkSeen");
  const SeenIcon = seen ? EyeOff : Eye;

  const actions: { key: string; icon: React.ElementType; label: string; onClick: () => void }[] = [
    {
      key: "forLater",
      icon: BookmarkPlus,
      label: t("world.actionForLater"),
      onClick: () => onForLater(item),
    },
    {
      key: "addToList",
      icon: Plus,
      label: t("world.actionAddToList"),
      onClick: () => onAddToList(item),
    },
    {
      key: "seen",
      icon: SeenIcon,
      label: seenLabel,
      onClick: () => onMarkSeen(item),
    },
  ];
  if (onRemoveFromList) {
    actions.push({
      key: "remove",
      icon: Check,
      label: t("world.actionRemoveFromList"),
      onClick: () => onRemoveFromList(item),
    });
  }

  if (iconsOnly) {
    return (
      <div className="flex items-center gap-1 shrink-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onMarkSeen(item)}
          // Der Name nennt den Inhalt, auf den die Aktion wirkt — sonst klingen
          // in einer Liste alle Knöpfe gleich (EAA).
          aria-label={`${seenLabel}: ${item.title}`}
          title={seenLabel}
        >
          <SeenIcon size={16} aria-hidden="true" />
        </Button>
        <AppMenu
          trigger={
            <AppMenuDotsButton
              size={16}
              aria-label={t("world.itemMenuAria", { title: item.title })}
            />
          }
          actions={actions
            .filter((action) => action.key !== "seen")
            .map((action) => ({
              id: action.key,
              label: action.label,
              icon: action.icon,
              onClick: action.onClick,
              danger: action.key === "remove",
            }))}
        />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 px-2 py-2 border-t border-line">
      {actions.map((action) => (
        <Button
          key={action.key}
          variant="ghost"
          size="sm"
          onClick={action.onClick}
          aria-label={`${action.label}: ${item.title}`}
          title={action.label}
          // `shrink` hebt das `shrink-0` des Bausteins auf, damit sich die
          // Knöpfe die Leiste gleichmäßig teilen.
          className="flex-1 shrink px-2 text-xs"
        >
          <action.icon size={16} aria-hidden="true" />
          <span className="hidden sm:inline">{action.label}</span>
        </Button>
      ))}
    </div>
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
    if (next) broadcastListUpsert(next);
    onClose();
  };

  const startNewList = () => {
    const now = new Date().toISOString();
    setCreating({
      id: `world-list-${crypto.randomUUID()}`,
      kind: "list",
      name: "",
      icon: "Bookmark",
      tone: "blue",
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
        <DialogTitle className="text-lg font-bold text-fg">
          {t("world.pickListTitle")}
        </DialogTitle>
        <div className="mt-4 space-y-2">
          {lists.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => addToList(l)}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-xl bg-surface hover:bg-surface-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
            >
              <span className="text-sm text-fg font-medium">
                {l.builtin === "forLater" ? t("world.forLater.title") : l.name}
              </span>
              <ChevronDown
                size={16}
                className="-rotate-90 text-fg-muted"
                aria-hidden="true"
              />
            </button>
          ))}
          <AddEntryButton label={t("world.pickListCreate")} onClick={startNewList} />
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </div>
      </CenteredDialog>
      {creating && (
        <WorldListEditor
          list={creating}
          onClose={(saved) => {
            setCreating(null);
            // Gespeichert heisst: der Inhalt liegt schon in der neuen Liste —
            // die Auswahl dahinter hat nichts mehr zu tun.
            if (saved) onClose();
          }}
        />
      )}
    </>
  );
}

/**
 * Dauer in der Sprache der App — die Einheiten kommen aus `Intl` (Kurzform,
 * z.B. „15 Min." / „15 min" / „1 Std., 30 Min."), nicht als deutsche Wörter
 * aus dem Code.
 */
function formatDuration(seconds: number, locale: string): string {
  const unit = (value: number, u: "second" | "minute" | "hour") =>
    new Intl.NumberFormat(locale, { style: "unit", unit: u, unitDisplay: "short" }).format(value);
  if (seconds < 60) return unit(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return unit(minutes, "minute");
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return unit(h, "hour");
  return new Intl.ListFormat(locale, { style: "narrow", type: "unit" }).format([unit(h, "hour"), unit(m, "minute")]);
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
  return new Date(iso).toLocaleDateString(appLocale());
}

function broadcasterLabel(id: string): string {
  return ARD_ZDF_BROADCASTERS.find((b) => b.id === id)?.name ?? id;
}

