import { useMemo, useState } from "react";
import { ListFilter, Pencil, Trash2, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, ConfirmDialog, DialogTitle } from "../ui/AppDialog";
import Button from "../Button";
import TextField from "../TextField";
import MultiSelect from "../MultiSelect";
import SettingRow from "../SettingRow";
import ActionRow from "../ActionRow";
import AddEntryButton from "../AddEntryButton";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import { showAppToast } from "@/app/lib/app-toast";
import {
  BUILTIN_FILTERS,
  addVaultFilter,
  liveEntryCount,
  removeVaultFilter,
  setBuiltinInMenu,
  updateVaultFilter,
  type BuiltinFilter,
  type VaultFilter,
  type VaultFilterInput,
  type VaultFilterMenu,
} from "@/app/lib/passwords/vault-filters";
import type { PasswordEntry } from "@/app/lib/passwords/entries";
import type { VaultCardItem } from "@/app/lib/passwords/cards";

/**
 * Tresor-Einstellungen › „Filter" (597cl, `Tresor-Leiste-597.html`, block
 * 0.1.108): the built-in filters with a switch each („Alle" always on), the own
 * filters with a pencil, „Neuer Filter". An own filter is a name plus entries
 * picked by hand (Aras Q294); an entry may sit in several; deleting a filter
 * keeps its entries.
 */

function useBuiltinLabels(): Record<BuiltinFilter, string> {
  const { t } = useTranslation();
  return {
    all: t("passwords.filterNameAll"),
    passwords: t("passwords.filterNamePasswords"),
    codes: t("passwords.filterNameCodes"),
    passkeys: t("passwords.filterNamePasskeys"),
    cards: t("passwords.filterNameCards"),
    tickets: t("passwords.filterNameTickets"),
  };
}

/** Everything that can be picked: entries and cards/tickets, by name; the account only under same-name twins. */
function pickOptions(entries: PasswordEntry[], cards: VaultCardItem[], locale: string) {
  const rows = [
    ...entries.map((e) => ({ id: e.id, name: e.name, account: e.username || e.otp?.account || "" })),
    ...cards.map((c) => ({ id: c.id, name: c.name, account: "" })),
  ];
  const seen = new Map<string, number>();
  for (const r of rows) {
    const k = r.name.trim().toLocaleLowerCase(locale);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return rows
    .sort((a, b) => a.name.localeCompare(b.name, locale))
    .map((r) => {
      const twin = (seen.get(r.name.trim().toLocaleLowerCase(locale)) ?? 0) > 1;
      return { value: r.id, label: twin && r.account ? `${r.name} · ${r.account}` : r.name };
    });
}

function FilterSheet({
  filter,
  entries,
  cards,
  onClose,
}: {
  /** `null` = new filter. */
  filter: VaultFilter | null;
  entries: PasswordEntry[];
  cards: VaultCardItem[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState(filter?.name ?? "");
  const [picked, setPicked] = useState<string[]>(() => filter?.entryIds ?? []);
  const [nameError, setNameError] = useState<string | undefined>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const options = useMemo(() => pickOptions(entries, cards, i18n.language), [entries, cards, i18n.language]);
  const existing = new Set(options.map((o) => o.value));

  const refuseStore = () => showAppToast({ type: "danger", text: t("passwords.storeFailed") });

  const save = () => {
    if (!name.trim()) {
      setNameError(t("passwords.filterNameMissing"));
      return;
    }
    // Picked entries that no longer exist are dropped on save; the rest stays as picked.
    const input: VaultFilterInput = { name, entryIds: picked.filter((id) => existing.has(id)) };
    const saved = filter ? updateVaultFilter(filter.id, input) : addVaultFilter(input);
    if (!saved) {
      refuseStore();
      return;
    }
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto" layer="stacked">
      <div className="p-6 pt-2 space-y-4">
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg font-bold">{filter ? t("passwords.filterSheetEdit") : t("passwords.filterSheetNew")}</DialogTitle>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
            <X size={20} aria-hidden="true" />
          </Button>
        </div>
        <TextField
          label={t("passwords.filterName")}
          value={name}
          onChange={(v) => {
            setName(v);
            if (nameError && v.trim()) setNameError(undefined);
          }}
          placeholder={t("passwords.filterNamePlaceholder")}
          error={nameError}
          required
        />
        <div>
          <p className="text-xs font-medium text-fg-muted mb-1.5">{t("passwords.filterEntriesLabel")}</p>
          <MultiSelect form="list" ariaLabel={t("passwords.filterEntriesLabel")} options={options} value={picked} onChange={setPicked} />
        </div>
        {filter && (
          <>
            <ActionRow
              icon={<Trash2 size={18} aria-hidden="true" />}
              iconTone="danger"
              title={t("passwords.filterDelete")}
              subtitle={t("passwords.filterDeleteHint")}
              actionLabel={t("passwords.delete")}
              actionVariant="danger"
              onAction={() => setConfirmDelete(true)}
            />
            <ConfirmDialog
              open={confirmDelete}
              onOpenChange={setConfirmDelete}
              title={t("passwords.deleteConfirmTitle", { name: filter.name })}
              description={t("passwords.filterDeleteBody")}
              confirmLabel={t("passwords.delete")}
              variant="delete"
              layer="stacked"
              onConfirm={() => {
                if (!removeVaultFilter(filter.id)) refuseStore();
                else onClose();
              }}
            />
          </>
        )}
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
          <Button className="flex-1" onClick={save}>{t("common.save")}</Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/** The accordion card „Filter" in Tresor-Einstellungen. */
export function FilterSection({
  entries,
  cards,
  filters,
  menu,
  isOpen,
  onToggle,
}: {
  entries: PasswordEntry[];
  cards: VaultCardItem[];
  filters: VaultFilter[];
  menu: VaultFilterMenu;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useBuiltinLabels();
  const [editing, setEditing] = useState<{ filter: VaultFilter | null } | null>(null);
  const existing = useMemo(() => new Set([...entries.map((e) => e.id), ...cards.map((c) => c.id)]), [entries, cards]);
  const shownBuiltin = BUILTIN_FILTERS.filter((f) => f === "all" || !menu.hidden.includes(f)).length;
  const own = [...filters].sort((a, b) => a.name.localeCompare(b.name, i18n.language));

  return (
    <>
      <CollapsibleSection
        variant="card"
        title={t("passwords.filterSectionTitle")}
        subtitle={t("passwords.filterSectionSummary", { builtin: shownBuiltin, own: filters.length })}
        leading={<SectionTile icon={ListFilter} tone="blue" />}
        isOpen={isOpen}
        onToggle={onToggle}
      >
        <div className="p-3 space-y-4">
          <p className="text-xs text-fg-muted">{t("passwords.filterIntro")}</p>
          <div className="space-y-3">
            {BUILTIN_FILTERS.map((f) => (
              <SettingRow
                key={f}
                title={t("passwords.filterInMenu", { name: labels[f] })}
                checked={f === "all" || !menu.hidden.includes(f)}
                disabled={f === "all"}
                onChange={(next) => {
                  if (!setBuiltinInMenu(f, next)) showAppToast({ type: "danger", text: t("passwords.storeFailed") });
                }}
              />
            ))}
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-fg-muted">{t("passwords.filterOwnTitle")}</p>
            {own.map((f) => (
              <div key={f.id} className="flex items-center gap-2 rounded-xl border border-line bg-surface p-2">
                <div className="flex-1 min-w-0 ps-1">
                  <p className="text-sm font-medium text-fg truncate">{f.name}</p>
                  <p className="text-xs text-fg-muted">{t("passwords.filterEntries", { count: liveEntryCount(f, existing) })}</p>
                </div>
                <Button variant="ghost" size="icon" aria-label={t("passwords.filterEditAria", { name: f.name })} onClick={() => setEditing({ filter: f })}>
                  <Pencil size={17} aria-hidden="true" />
                </Button>
              </div>
            ))}
            <AddEntryButton label={t("passwords.filterNew")} block onClick={() => setEditing({ filter: null })} />
          </div>
        </div>
      </CollapsibleSection>
      {editing && <FilterSheet filter={editing.filter} entries={entries} cards={cards} onClose={() => setEditing(null)} />}
    </>
  );
}
