import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, Eye, EyeOff, ExternalLink, Fingerprint, NotebookPen, Pencil, Search, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import ColumnFrame from "./ColumnFrame";
import { useReplaceConfirm } from "./ColumnReplaceConfirm";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import StorageFailureNotice from "./StorageFailureNotice";
import { ConfirmDialog, FullScreenDialog } from "./ui/AppDialog";
import ActionRow from "./ActionRow";
import Button from "./Button";
import VaultBar from "./passwords/VaultBar";
import NoticeBox from "./NoticeBox";
import OneTimeCode from "./OneTimeCode";
import LetterTile from "./passwords/LetterTile";
import PasswordForm from "./passwords/PasswordForm";
import AddOtpFlow from "./passwords/AddOtpFlow";
import AutofillSettingsSheet from "./passwords/AutofillSettingsSheet";
import ShowView from "./passwords/ShowView";
import { CardForm, CardScanPage, TicketForm, TicketScanPage } from "./passwords/CardForms";
import Badge from "./Badge";
import CollapsibleSection from "./CollapsibleSection";
import { useAutofillStatus } from "@/app/hooks/use-autofill-status";
import { dismissAutofillHint, isAutofillHintDismissed } from "@/app/lib/passwords/autofill-prefs";
import { showAppToast } from "@/app/lib/app-toast";
import { PASSWORDS_STORAGE_KEYS } from "@/app/lib/storage-watch-keys";
import {
  PASSWORDS_CHANGED_EVENT,
  addPasswordEntry,
  getPasswordEntry,
  importOtpAccounts,
  loadPasswordEntries,
  removePasswordEntry,
  updatePasswordEntry,
  visiblePasswordEntries,
  type PasswordEntry,
  type PasswordEntryInput,
  type PasswordFilter,
} from "@/app/lib/passwords/entries";
import {
  VAULT_CARDS_CHANGED_EVENT,
  addVaultCard,
  addVaultTicket,
  loadVaultCards,
  localToday,
  removeVaultCard,
  shortDay,
  updateVaultCard,
  updateVaultTicket,
  vaultCardSections,
  type VaultCard,
  type VaultCardItem,
  type TicketSeat,
  type VaultCode,
  type VaultTicket,
  type VaultTicketInput,
} from "@/app/lib/passwords/cards";
import {
  VAULT_PASSKEYS_CHANGED_EVENT,
  loadPasskeys,
  removePasskey,
  removePasskeysOf,
  type VaultPasskey,
} from "@/app/lib/passwords/passkeys";
import {
  BUILTIN_FILTERS,
  VAULT_FILTERS_CHANGED_EVENT,
  VAULT_FILTER_MENU_EVENT,
  isBuiltinFilter,
  loadFilterMenu,
  loadVaultFilters,
  type BuiltinFilter,
  type VaultFilter,
} from "@/app/lib/passwords/vault-filters";

/**
 * Der Passwort-Tresor (Aufgabe 597, `Tresor-597.html`): Passwörter und
 * 2FA-Codes, nur verschlüsselt auf den eigenen Geräten und in der eigenen
 * Sicherung. Liste mit Suche und Filter, ein Eintrag zum Lesen und Kopieren,
 * das Formular, die Wege für 2FA-Codes.
 */

interface PasswordsScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

type Editing = { entry: PasswordEntry | null } | null;

/**
 * The list's filter: a built-in one (the entries' three, cards, tickets) or an
 * own filter as `own:<id>` (597cl, entries picked by hand).
 */
type ListFilter = PasswordFilter | "passkeys" | "cards" | "tickets" | `own:${string}`;

/** Card/ticket form: new or edit; a new ticket carries the scanned code. */
type CardEditing =
  | { kind: "card"; card: VaultCard | null; prefill?: { name: string; code: VaultCode; source: "wallet" | "scan" } }
  | { kind: "ticket"; ticket: VaultTicket | null; scanned?: VaultCode[]; wallet?: Partial<VaultTicketInput> & { seats: TicketSeat[] } }
  | null;

/** A web address as something a browser can open — `null` for an app name or anything else. */
function openableUrl(url: string): string | null {
  const v = url.trim();
  if (!v || /\s/.test(v)) return null;
  if (/^https?:\/\//i.test(v)) return v;
  return /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(v) ? `https://${v}` : null;
}

async function copyToClipboard(text: string, done: string, failed: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showAppToast({ type: "success", text: done, durationMs: 3000 });
  } catch {
    showAppToast({ type: "warning", text: failed });
  }
}

function FieldRow({ label, children, actions }: { label: string; children: React.ReactNode; actions: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 py-2">
      <div className="flex-1 min-w-0">
        <p className="text-xs text-fg-muted">{label}</p>
        <div className="text-sm text-fg break-words">{children}</div>
      </div>
      {actions}
    </div>
  );
}

/** Read an entry: fields with copy, the running code, the note. Editing behind the pen. */
/**
 * The passkey card in an entry (597cu, `Erweiterung-Passkeys-597.html`): site,
 * account, when and where made, the one sentence, „Passkey löschen" behind the
 * two-stage question. Nothing to show or copy — a passkey only signs in.
 */
function PasskeyCard({ entry, passkey }: { entry: PasswordEntry; passkey: VaultPasskey }) {
  const { t, i18n } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const made = new Date(passkey.createdAt).toLocaleDateString(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric" });
  const body = [
    t("passwords.passkeyDeleteBody"),
    t("passwords.passkeyDeleteSite", { site: passkey.rpId }),
    entry.password ? "" : t("passwords.passkeyDeleteNoPassword"),
  ].filter(Boolean).join(" ");
  return (
    <div className="rounded-2xl border border-line bg-surface px-3 pb-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-fg-muted pt-3 pb-1">
        <Fingerprint size={14} aria-hidden="true" />
        {t("passwords.passkeyTitle")}
      </p>
      <div className="divide-y divide-line">
        <FieldRow label={t("passwords.fieldUrl")} actions={null}>{passkey.rpId}</FieldRow>
        {passkey.userName && <FieldRow label={t("passwords.fieldUser")} actions={null}>{passkey.userName}</FieldRow>}
        <FieldRow label={t("passwords.passkeyMade")} actions={null}>{t("passwords.passkeyMadeOn", { date: made, device: passkey.createdOn })}</FieldRow>
      </div>
      <NoticeBox tone="info" className="mt-2">
        {t("passwords.passkeyHint", { site: passkey.rpId })}
      </NoticeBox>
      <ActionRow
        icon={<Trash2 size={18} aria-hidden="true" />}
        iconTone="danger"
        title={t("passwords.passkeyDelete")}
        subtitle={t("passwords.passkeyDeleteHint")}
        actionLabel={t("passwords.delete")}
        actionVariant="danger"
        onAction={() => setConfirm(true)}
        className="mt-2"
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("passwords.passkeyDeleteTitle", { site: passkey.rpId })}
        description={body}
        confirmLabel={t("passwords.delete")}
        variant="delete"
        onConfirm={() => {
          if (!removePasskey(passkey.id)) {
            showAppToast({ type: "danger", text: t("passwords.storeFailed") });
            return;
          }
          // An entry that was only this passkey goes with it.
          if (!entry.password && !entry.otp && !entry.username) removePasswordEntry(entry.id);
          showAppToast({ type: "success", text: t("passwords.passkeyDeleted", { site: passkey.rpId }) });
        }}
      />
    </div>
  );
}

function EntryView({ entry, passkeys, onEdit, onClose }: { entry: PasswordEntry; passkeys: VaultPasskey[]; onEdit: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const failed = t("common.copyFailedByHand");
  const link = entry.url ? openableUrl(entry.url) : null;
  const otpRef = useCallback(() => getPasswordEntry(entry.id)?.otp, [entry.id]);

  return (
    <FullScreenDialog
      open
      onClose={onClose}
      title={entry.name}
      headerAction={
        <Button variant="ghost" size="icon" onClick={onEdit} aria-label={t("common.edit")}>
          <Pencil size={18} aria-hidden="true" />
        </Button>
      }
    >
      <div className="space-y-4 max-w-2xl mx-auto">
        <div className="flex flex-col items-center gap-1.5 py-1">
          <LetterTile name={entry.name} tone={entry.tone} size={64} />
          {/* Only the name up here (597x); the address stands in the card below. */}
          <p className="text-lg font-bold text-fg">{entry.name}</p>
        </div>

        {(entry.username || entry.password || entry.url) && (
          <div className="rounded-2xl border border-line bg-surface px-3 divide-y divide-line">
            {entry.username && (
              <FieldRow
                label={t("passwords.fieldUser")}
                actions={
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("passwords.copyUser")}
                    onClick={() => void copyToClipboard(entry.username ?? "", t("passwords.copiedUser"), failed)}
                  >
                    <Copy size={18} aria-hidden="true" />
                  </Button>
                }
              >
                {entry.username}
              </FieldRow>
            )}
            {entry.password && (
              <FieldRow
                label={t("passwords.fieldPassword")}
                actions={
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-pressed={shown}
                      onClick={() => setShown((v) => !v)}
                    >
                      <span className="sr-only">{shown ? t("passwords.hidePassword") : t("passwords.showPassword")}</span>
                      {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("passwords.copyPassword")}
                      onClick={() => void copyToClipboard(entry.password ?? "", t("passwords.copiedPassword"), failed)}
                    >
                      <Copy size={18} aria-hidden="true" />
                    </Button>
                  </>
                }
              >
                <span className="font-mono break-all">
                  {shown ? entry.password : <span aria-label={t("passwords.passwordHidden")}>••••••••••••</span>}
                </span>
              </FieldRow>
            )}
            {entry.url && (
              <FieldRow
                label={t("passwords.fieldUrl")}
                actions={
                  <>
                    {link && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("passwords.openUrl", { url: entry.url })}
                        onClick={() => window.open(link, "_blank", "noopener,noreferrer")}
                      >
                        <ExternalLink size={18} aria-hidden="true" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("passwords.copyUrl")}
                      onClick={() => void copyToClipboard(entry.url ?? "", t("passwords.copiedUrl"), failed)}
                    >
                      <Copy size={18} aria-hidden="true" />
                    </Button>
                  </>
                }
              >
                {entry.url}
              </FieldRow>
            )}
          </div>
        )}

        {entry.otp && (
          <div>
            <p className="text-xs font-medium text-fg-muted mb-1.5">
              {entry.otp.account ? t("passwords.codeFor", { account: entry.otp.account }) : t("passwords.codeTitle")}
            </p>
            <OneTimeCode size="large" secretRef={otpRef} label={entry.name} />
          </div>
        )}

        {passkeys.map((pk) => <PasskeyCard key={pk.id} entry={entry} passkey={pk} />)}

        {entry.note && (
          <div className="rounded-2xl border border-line bg-surface p-3">
            <p className="flex items-center gap-1.5 text-xs font-medium text-fg-muted mb-1">
              <NotebookPen size={14} aria-hidden="true" />
              {t("passwords.fieldNote")}
            </p>
            <p className="text-sm text-fg whitespace-pre-wrap">{entry.note}</p>
          </div>
        )}
      </div>
    </FullScreenDialog>
  );
}

/**
 * A row: the name only (Aras, 597x) — the account stands under it only when
 * another entry has the same name, otherwise the two could not be told apart.
 * A running code sits in a second line under the name, so the name is never
 * cut off; a tap on the code copies it (Aras 597at, no extra button).
 */
function EntryRow({ entry, showAccount, hasPasskey, onOpen, current = false }: { entry: PasswordEntry; showAccount: boolean; hasPasskey: boolean; onOpen: () => void; current?: boolean }) {
  const { t } = useTranslation();
  const otpRef = useCallback(() => getPasswordEntry(entry.id)?.otp, [entry.id]);
  const account = showAccount ? entry.username || entry.otp?.account || "" : "";
  return (
    <li className={`rounded-2xl border ${current ? "bg-surface-2 border-accent" : "border-line bg-surface"}`}>
      <button
        type="button"
        onClick={onOpen}
        aria-current={current ? "true" : undefined}
        className="w-full min-h-[56px] flex items-center gap-3 p-2 text-start rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <LetterTile name={entry.name} tone={entry.tone} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium text-fg truncate">{entry.name}</span>
          {account && <span className="block text-xs text-fg-muted truncate">{account}</span>}
        </span>
        {hasPasskey && <Badge icon={Fingerprint}>{t("passwords.passkeyBadge")}</Badge>}
      </button>
      {entry.otp && <OneTimeCode size="row" secretRef={otpRef} label={entry.name} className="ps-[3.25rem] pe-2 pb-2 -mt-1" />}
    </li>
  );
}

/**
 * A card or ticket row: the name only; a ticket carries its day as a badge
 * (0.1.103: „Sa 14.11.", on the day itself „Heute" in accent). A tap opens the
 * show view — there is no „Zeigen" button (Aras 597at).
 */
function CardRow({ item, past, today, onOpen, current = false }: { item: VaultCardItem; past?: boolean; today: string; onOpen: () => void; current?: boolean }) {
  const { t, i18n } = useTranslation();
  const isToday = item.kind === "ticket" && item.date === today;
  return (
    <li className={`rounded-2xl border ${current ? "bg-surface-2 border-accent" : "border-line bg-surface"} ${past ? "opacity-60" : ""}`}>
      <button
        type="button"
        onClick={onOpen}
        aria-current={current ? "true" : undefined}
        className="w-full min-h-[56px] flex items-center gap-3 p-2 text-start rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <LetterTile name={item.name} tone={item.tone} />
        <span className="flex-1 min-w-0 text-sm font-medium text-fg truncate">{item.name}</span>
        {item.kind === "ticket" && (
          <Badge tone={isToday ? "accent" : "neutral"}>{isToday ? t("passwords.today") : shortDay(item.date, i18n.language)}</Badge>
        )}
      </button>
    </li>
  );
}

/** Names that stand more than once (case-insensitive) — those rows show their account. */
function duplicateNames(entries: PasswordEntry[], locale: string): Set<string> {
  const seen = new Map<string, number>();
  for (const e of entries) {
    const k = e.name.trim().toLocaleLowerCase(locale);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
}

export default function PasswordsScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: PasswordsScreenProps) {
  const { t, i18n } = useTranslation();
  const [entries, setEntries] = useState<PasswordEntry[]>(() => loadPasswordEntries());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ListFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<"autofill" | "passkeys" | "filter" | null>(null);
  const [ownFilters, setOwnFilters] = useState<VaultFilter[]>(() => loadVaultFilters());
  const [filterMenu, setFilterMenu] = useState(() => loadFilterMenu());
  const [passkeys, setPasskeys] = useState<VaultPasskey[]>(() => loadPasskeys());
  const [cards, setCards] = useState<VaultCardItem[]>(() => loadVaultCards());
  const [showingId, setShowingId] = useState<string | null>(null);
  const [cardEditing, setCardEditing] = useState<CardEditing>(null);
  const [ticketScan, setTicketScan] = useState(false);
  const [cardScan, setCardScan] = useState(false);
  const [pastOpen, setPastOpen] = useState(false);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const replace = useReplaceConfirm();
  const [editing, setEditing] = useState<Editing>(null);
  const [adding, setAdding] = useState(false);
  const setSettingsOpen = (open: boolean) => setSettingsSection(open ? (autofillAvailable ? "autofill" : "filter") : null);
  const [hintDismissed, setHintDismissed] = useState(() => isAutofillHintDismissed());
  // Android only: `null` outside the Android shell, so the gear and the hint are absent there.
  const autofill = useAutofillStatus();
  const autofillAvailable = !!autofill?.supported;

  useEffect(() => {
    const reload = () => setEntries(loadPasswordEntries());
    window.addEventListener(PASSWORDS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(PASSWORDS_CHANGED_EVENT, reload);
  }, []);
  useEffect(() => {
    const reload = () => setCards(loadVaultCards());
    window.addEventListener(VAULT_CARDS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(VAULT_CARDS_CHANGED_EVENT, reload);
  }, []);
  useEffect(() => {
    const reload = () => setPasskeys(loadPasskeys());
    window.addEventListener(VAULT_PASSKEYS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(VAULT_PASSKEYS_CHANGED_EVENT, reload);
  }, []);
  useEffect(() => {
    const reload = () => {
      setOwnFilters(loadVaultFilters());
      setFilterMenu(loadFilterMenu());
    };
    window.addEventListener(VAULT_FILTERS_CHANGED_EVENT, reload);
    window.addEventListener(VAULT_FILTER_MENU_EVENT, reload);
    return () => {
      window.removeEventListener(VAULT_FILTERS_CHANGED_EVENT, reload);
      window.removeEventListener(VAULT_FILTER_MENU_EVENT, reload);
    };
  }, []);

  const today = localToday();
  // An own filter that no longer exists (deleted on another device) falls back to „Alle";
  // a built-in one taken out of the menu does too.
  const ownFilter = filter.startsWith("own:") ? ownFilters.find((f) => `own:${f.id}` === filter) ?? null : null;
  const effective: ListFilter =
    (filter.startsWith("own:") && !ownFilter) || (isBuiltinFilter(filter) && filterMenu.hidden.includes(filter)) ? "all" : filter;
  const picked = ownFilter ? new Set(ownFilter.entryIds) : null;
  const withPasskey = useMemo(() => new Set(passkeys.map((p) => p.entryId)), [passkeys]);
  const entryFilter: PasswordFilter | null =
    picked || effective === "passkeys" ? "all" : effective === "cards" || effective === "tickets" ? null : (effective as PasswordFilter);
  const visible = useMemo(
    () =>
      entryFilter
        ? visiblePasswordEntries(entries, entryFilter, query, i18n.language)
            .filter((e) => !picked || picked.has(e.id))
            .filter((e) => effective !== "passkeys" || withPasskey.has(e.id))
        : [],
    // `picked` follows `ownFilter`, which follows `filter` and `ownFilters`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, entryFilter, query, i18n.language, ownFilter, effective, withPasskey],
  );
  const sections = useMemo(
    () => vaultCardSections(picked ? cards.filter((c) => picked.has(c.id)) : cards, query, i18n.language, today),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, query, i18n.language, today, ownFilter],
  );
  const showTickets = !!picked || effective === "all" || effective === "tickets";
  const showCards = !!picked || effective === "all" || effective === "cards";
  const builtinLabel: Record<BuiltinFilter, string> = {
    all: t("passwords.filterNameAll"),
    passwords: t("passwords.filterNamePasswords"),
    codes: t("passwords.filterNameCodes"),
    passkeys: t("passwords.filterNamePasskeys"),
    cards: t("passwords.filterNameCards"),
    tickets: t("passwords.filterNameTickets"),
  };
  const barFilters = {
    builtin: BUILTIN_FILTERS.filter((f) => f === "all" || !filterMenu.hidden.includes(f)).map((f) => ({ value: f, label: builtinLabel[f] })),
    own: [...ownFilters].sort((a, b) => a.name.localeCompare(b.name, i18n.language)).map((f) => ({ value: `own:${f.id}`, label: f.name })),
  };
  const tickets = showTickets ? sections.tickets : [];
  const cardList = showCards ? sections.cards : [];
  const past = showTickets ? sections.past : [];
  const nothingShown = visible.length + tickets.length + cardList.length + past.length === 0;
  const showing = showingId ? cards.find((c) => c.id === showingId) ?? null : null;
  const viewing = viewingId ? entries.find((e) => e.id === viewingId) ?? null : null;
  const duplicates = useMemo(() => duplicateNames(entries, i18n.language), [entries, i18n.language]);

  const refuseStore = () => showAppToast({ type: "danger", text: t("passwords.storeFailed") });

  const saveForm = (input: PasswordEntryInput): boolean => {
    const target = editing?.entry;
    const saved = target ? updatePasswordEntry(target.id, input) : addPasswordEntry(input);
    if (!saved) {
      refuseStore();
      return false;
    }
    setEditing(null);
    setViewingId(saved.id);
    return true;
  };

  const saveCard = (save: () => VaultCardItem | undefined, toast: (item: VaultCardItem) => string): boolean => {
    const saved = save();
    if (!saved) {
      refuseStore();
      return false;
    }
    setCardEditing(null);
    showAppToast({ type: "success", text: toast(saved) });
    return true;
  };

  const deleteCard = (item: VaultCardItem) => {
    if (!removeVaultCard(item.id)) {
      refuseStore();
      return;
    }
    setCardEditing(null);
    setShowingId(null);
    showAppToast({ type: "success", text: t("passwords.deleted", { name: item.name }) });
  };

  const deleteEditing = () => {
    const target = editing?.entry;
    if (!target) return;
    if (!removePasswordEntry(target.id) || !removePasskeysOf(target.id)) {
      refuseStore();
      return;
    }
    setEditing(null);
    setViewingId(null);
    showAppToast({ type: "success", text: t("passwords.deleted", { name: target.name }) });
  };

  // 4873o (0.1.120): Tresor on the column frame — level 1 the list, level 2
  // what is opened from it (an entry, its form, a card or ticket, their form),
  // one at a time: a window that stands as a column when there is room.
  const itemNode = (
    <>
      {viewing && !editing && (
        <EntryView
          // 7245: another entry is another page — a password shown in the one before stays hidden here.
          key={viewing.id}
          entry={viewing}
          passkeys={passkeys.filter((p) => p.entryId === viewing.id)}
          onClose={() => setViewingId(null)}
          onEdit={() => setEditing({ entry: viewing })}
        />
      )}
      {editing && (
        <PasswordForm
          key={editing.entry?.id ?? "new"}
          entry={editing.entry}
          entries={entries}
          onClose={() => setEditing(null)}
          onSave={saveForm}
          onDelete={editing.entry ? deleteEditing : undefined}
        />
      )}
      {showing && !cardEditing && (
        <ShowView
          key={showing.id}
          item={showing}
          onClose={() => setShowingId(null)}
          onEdit={() => setCardEditing(showing.kind === "card" ? { kind: "card", card: showing } : { kind: "ticket", ticket: showing })}
        />
      )}
      {cardEditing?.kind === "card" && (
        <CardForm
          key={cardEditing.card?.id ?? "new"}
          card={cardEditing.card}
          prefill={cardEditing.prefill}
          onClose={() => setCardEditing(null)}
          onDelete={cardEditing.card ? () => deleteCard(cardEditing.card as VaultCard) : undefined}
          onSave={(input) => {
            const target = cardEditing.card;
            return saveCard(
              () => (target ? updateVaultCard(target.id, input) : addVaultCard(input)),
              (saved) => t("passwords.cardSaved", { name: saved.name }),
            );
          }}
        />
      )}
      {cardEditing?.kind === "ticket" && (
        <TicketForm
          key={cardEditing.ticket?.id ?? "new"}
          ticket={cardEditing.ticket}
          scanned={cardEditing.scanned}
          wallet={cardEditing.wallet}
          onClose={() => setCardEditing(null)}
          onDelete={cardEditing.ticket ? () => deleteCard(cardEditing.ticket as VaultTicket) : undefined}
          onSave={(input) => {
            const target = cardEditing.ticket;
            return saveCard(
              () => (target ? updateVaultTicket(target.id, input) : addVaultTicket(input)),
              () => t("passwords.ticketSaved"),
            );
          }}
        />
      )}
    </>
  );
  const itemOpen = !!((viewing && !editing) || editing || (showing && !cardEditing) || cardEditing);
  const itemKey = editing ? `edit:${editing.entry?.id ?? "new"}` : cardEditing ? `card:${cardEditing.kind}` : viewing ? `entry:${viewing.id}` : showing ? `show:${showing.id}` : undefined;
  // Opening another row replaces what is open — asking first if it holds unsaved input (4873aj).
  const openRow = (open: () => void) => replace.guard(itemOpen ? ["item"] : [], () => {
    setEditing(null);
    setCardEditing(null);
    setViewingId(null);
    setShowingId(null);
    open();
  });
  const listNode = (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans overflow-hidden">
      <AppHeader
        title={t("passwords.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <VaultBar
        filters={barFilters}
        current={effective}
        onFilter={(v) => setFilter(v as ListFilter)}
        onEditFilters={() => setSettingsSection("filter")}
        onNew={() => setAdding(true)}
        onSettings={() => setSettingsOpen(true)}
        query={query}
        onQuery={setQuery}
        searchOpen={searchOpen}
        onSearchOpen={setSearchOpen}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-3 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-2xl mx-auto space-y-3 pb-8">
          {/* Ein Eintrag liegt nur auf den eigenen Geräten und in der eigenen
              Sicherung. Nimmt der Speicher ihn nicht an, muss das hier stehen
              (0.1.13), bevor jemand sich auf ein Passwort verlässt, das nicht liegt. */}
          <StorageFailureNotice
            keys={PASSWORDS_STORAGE_KEYS}
            title={t("passwords.storageFullTitle")}
            fullBody={t("passwords.storageFullBody")}
          />

          {/* 597j: the hint goes after „Einrichten" or „Später" and does not stand forever (0.1.12). */}
          {autofillAvailable && !autofill?.enabled && !hintDismissed && (
            <NoticeBox tone="accent">
              <span className="block">
                <strong>{t("passwords.autofillHintTitle")}</strong> {t("passwords.autofillHintBody")}
              </span>
              <span className="mt-2 flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    dismissAutofillHint();
                    setHintDismissed(true);
                  }}
                >
                  {t("passwords.autofillHintLater")}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    dismissAutofillHint();
                    setHintDismissed(true);
                    setSettingsOpen(true);
                  }}
                >
                  {t("passwords.autofillHintSetUp")}
                </Button>
              </span>
            </NoticeBox>
          )}

          {entries.length + cards.length === 0 ? (
            <NoticeBox tone="info">{t("passwords.empty")}</NoticeBox>
          ) : nothingShown ? (
            <p className="flex items-center gap-2 text-sm text-fg-muted py-2">
              <Search size={16} aria-hidden="true" />
              {query.trim() ? t("passwords.nothingFound", { query: query.trim() }) : t("passwords.filterEmpty")}
            </p>
          ) : (
            <>
              {visible.length > 0 && (
                <ul className="space-y-2" aria-label={t("passwords.title")}>
                  {visible.map((entry) => (
                    <EntryRow
                      key={entry.id}
                      entry={entry}
                      showAccount={duplicates.has(entry.name.trim().toLocaleLowerCase(i18n.language))}
                      hasPasskey={withPasskey.has(entry.id)}
                      onOpen={() => openRow(() => setViewingId(entry.id))}
                      current={viewingId === entry.id}
                    />
                  ))}
                </ul>
              )}
              {tickets.length > 0 && (
                <section className="space-y-2">
                  <h2 className="text-xs font-semibold text-fg-muted pt-2">{t("passwords.sectionTickets")}</h2>
                  <ul className="space-y-2" aria-label={t("passwords.sectionTickets")}>
                    {tickets.map((item) => <CardRow key={item.id} item={item} today={today} onOpen={() => openRow(() => setShowingId(item.id))} current={showingId === item.id} />)}
                  </ul>
                </section>
              )}
              {cardList.length > 0 && (
                <section className="space-y-2">
                  <h2 className="text-xs font-semibold text-fg-muted pt-2">{t("passwords.sectionCards")}</h2>
                  <ul className="space-y-2" aria-label={t("passwords.sectionCards")}>
                    {cardList.map((item) => <CardRow key={item.id} item={item} today={today} onOpen={() => openRow(() => setShowingId(item.id))} current={showingId === item.id} />)}
                  </ul>
                </section>
              )}
              {past.length > 0 && (
                <CollapsibleSection
                  variant="inline"
                  title={t("passwords.pastTitle")}
                  summary={t("passwords.pastSummary", { count: past.length })}
                  isOpen={pastOpen}
                  onToggle={() => setPastOpen((v) => !v)}
                >
                  <div className="space-y-2 pt-2">
                    <ul className="space-y-2" aria-label={t("passwords.pastTitle")}>
                      {past.map((item) => <CardRow key={item.id} item={item} past today={today} onOpen={() => openRow(() => setShowingId(item.id))} current={showingId === item.id} />)}
                    </ul>
                    <p className="text-xs text-fg-muted">{t("passwords.pastNothingDeleted")}</p>
                  </div>
                </CollapsibleSection>
              )}
            </>
          )}

        </div>
      </div>

      {cardScan && (
        <CardScanPage
          onClose={() => setCardScan(false)}
          onType={() => {
            setCardScan(false);
            setCardEditing({ kind: "card", card: null });
          }}
          onRead={(code) => {
            setCardScan(false);
            setCardEditing({ kind: "card", card: null, prefill: { name: "", code, source: "scan" } });
          }}
        />
      )}
      {ticketScan && (
        <TicketScanPage
          onClose={() => setTicketScan(false)}
          onCode={(code) => {
            setTicketScan(false);
            setCardEditing({ kind: "ticket", ticket: null, scanned: [code] });
          }}
        />
      )}
      {settingsSection && (
        <AutofillSettingsSheet
          entries={entries}
          cards={cards}
          autofill={autofillAvailable}
          passkeys={autofill !== null}
          section={settingsSection}
          onClose={() => setSettingsSection(null)}
        />
      )}
      {adding && (
        <AddOtpFlow
          context="list"
          entries={entries}
          onClose={() => setAdding(false)}
          onNewPassword={() => {
            setAdding(false);
            setEditing({ entry: null });
          }}
          onAccount={(account, name) => {
            const saved = addPasswordEntry({ name, otp: account });
            if (saved) showAppToast({ type: "success", text: t("passwords.codeSaved", { name }) });
            return !!saved;
          }}
          onImport={(accounts) => importOtpAccounts(accounts, t("passwords.codeFallbackName"))}
          onNewCard={() => {
            setAdding(false);
            setCardEditing({ kind: "card", card: null });
          }}
          onScanTicket={() => {
            setAdding(false);
            setTicketScan(true);
          }}
          onTicketPicture={(code) => {
            setAdding(false);
            setCardEditing({ kind: "ticket", ticket: null, scanned: [code] });
          }}
          onScanCard={() => {
            setAdding(false);
            setCardScan(true);
          }}
          onWallet={(result) => {
            setAdding(false);
            setCardEditing(
              result.kind === "card"
                ? { kind: "card", card: null, prefill: { ...result.card, source: "wallet" } }
                : { kind: "ticket", ticket: null, wallet: result.ticket },
            );
          }}
        />
      )}
    </div>
  );
  return (
    <>
      <ColumnFrame
        module="passwords"
        unsaved={replace.unsaved}
        levels={[
          { id: "list", title: t("passwords.title"), node: listNode },
          ...(itemOpen ? [{ id: "item", key: itemKey, title: t("passwords.title"), node: itemNode, headerless: true }] : []),
        ]}
      />
      {replace.dialog}
    </>
  );
}
