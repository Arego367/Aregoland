import { useMemo } from "react";
import { Check, ChevronRight, ListPlus, Users, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "./Button";
import RadioCardGroup from "./RadioCardGroup";
import NoticeBox from "./NoticeBox";
import { loadContacts, isBlocked } from "@/app/auth/contacts";
import { loadContactCategories } from "@/app/lib/contact-categories";
import { NEW_CONTACT_CATEGORIES } from "@/app/lib/privacy-visibility";
import { categoryChoices } from "@/app/lib/menschen-tabs";
import { resolveSenderDisplayName } from "@/app/lib/app-helpers";
import type { AbsenceAudience, AbsenceAudienceMode } from "@/app/lib/contact-absence";
import { audienceListLabel as listLabel, summarizeAudience } from "@/app/lib/audience-summary";

/**
 * „Wer es sieht" — building block 0.1.110 (cover sheet 1827, draft
 * `Abwesenheit-1827.html`): who among my contacts gets something I say about
 * myself. The row that opens it ({@link AudienceRow}) and the window
 * ({@link AudienceSheet}). First use: the absence in Mein Profil.
 *
 * What it never does (**P9**): tell anyone he was left out, or count who
 * received it — receiving needs both devices online, a count would say who was.
 * Blocked contacts never appear and never receive.
 */

/** The row in the form: title, summary, chevron. */
export function AudienceRow({ audience, onOpen }: { audience: AbsenceAudience; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl border border-line bg-surface overflow-hidden">
      <button
        type="button"
        onClick={onOpen}
        className="w-full flex items-center gap-3 p-4 text-start hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
      >
        <Users size={18} className="text-fg-muted shrink-0" aria-hidden="true" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-fg">{t("absence.audienceTitle")}</div>
          <div className="text-xs text-fg-muted truncate">{summarizeAudience(audience, t)}</div>
        </div>
        <ChevronRight size={18} className="text-fg-muted shrink-0 rtl:rotate-180" aria-hidden="true" />
      </button>
    </div>
  );
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
}

function CheckRow({ label, sub, checked, list, onToggle }: {
  label: string;
  sub?: string;
  checked: boolean;
  list: boolean;
  onToggle: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={onToggle}
        className="w-full min-h-[44px] px-4 py-3 flex items-center gap-3 hover:bg-surface text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
      >
        <div className={`shrink-0 w-10 h-10 rounded-full overflow-hidden flex items-center justify-center ${list ? "bg-accent-soft text-accent" : "bg-icon-blue-solid text-white"}`}>
          {list ? <ListPlus size={18} aria-hidden="true" /> : <span className="text-xs font-bold select-none">{initials(label)}</span>}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-fg truncate">{label}</p>
          {sub && <p className="text-xs text-fg-muted truncate">{sub}</p>}
        </div>
        <span className={`shrink-0 w-5 h-5 rounded-md border-2 flex items-center justify-center ${checked ? "bg-accent border-accent" : "border-line"}`} aria-hidden="true">
          {checked && <Check size={12} className="text-accent-fg" />}
        </span>
      </button>
    </li>
  );
}

/**
 * The window. `audience` is the draft of the form; every tap changes it at
 * once, „Fertig" only closes — the form's own save is what keeps it.
 * `outsideNote` is the second sentence of the info box, which belongs to the
 * thing being shared (for the absence: the 7-day expiry).
 */
export function AudienceSheet({ open, audience, onChange, onClose, outsideNote }: {
  open: boolean;
  audience: AbsenceAudience;
  onChange: (next: AbsenceAudience) => void;
  onClose: () => void;
  outsideNote: string;
}) {
  const { t } = useTranslation();
  const people = useMemo(() => {
    if (!open) return [];
    return loadContacts()
      .filter((c) => !!c.deviceId && !isBlocked(c.deviceId))
      .map((c) => ({ id: c.deviceId, name: resolveSenderDisplayName(c.deviceId) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [open]);
  // 7074: a contact without an entry of its own is a „friend", as for who receives it.
  const categories = useMemo(() => {
    const stored: Record<string, string[]> = open ? loadContactCategories() : {};
    return (id: string): readonly string[] => stored[id] ?? NEW_CONTACT_CATEGORIES;
  }, [open]);
  // 6084: the categories and own tabs, each by its label; a tab of another device is left out.
  const lists = useMemo(() => (open ? categoryChoices(audience.lists, t) : []), [open, audience.lists, t]);
  const membersOf = (list: string) => people.filter((p) => categories(p.id).includes(list));

  const modes: { value: AbsenceAudienceMode; label: string }[] = [
    { value: "all", label: t("absence.audienceAll") },
    { value: "only", label: t("absence.audienceOnly") },
    { value: "except", label: t("absence.audienceExcept") },
  ];
  const toggle = (key: "lists" | "contacts", id: string) => {
    const has = audience[key].includes(id);
    onChange({ ...audience, [key]: has ? audience[key].filter((x) => x !== id) : [...audience[key], id] });
  };

  return (
    <CenteredDialog open={open} onClose={onClose} size="sm" padding="none" ariaLabel={t("absence.audienceTitle")} className="flex flex-col">
      <header className="px-4 py-3 flex items-center justify-between border-b border-line">
        <DialogTitle className="text-base font-bold text-fg">{t("absence.audienceTitle")}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
          <X size={20} aria-hidden="true" />
        </Button>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="px-4 py-3">
          <RadioCardGroup
            options={modes}
            value={audience.mode}
            onChange={(mode) => onChange({ ...audience, mode })}
            ariaLabel={t("absence.audienceTitle")}
          />
        </div>
        {audience.mode !== "all" && (
          <>
            <div className="px-4 py-2 border-b border-line">
              <p className="text-xs font-semibold text-fg-muted uppercase tracking-wider">{t("absence.audienceLists")}</p>
            </div>
            <ul className="divide-y divide-line">
              {lists.map((l) => (
                <CheckRow
                  key={l.id}
                  list
                  label={l.label}
                  sub={membersOf(l.id).map((p) => p.name.split(" ")[0]).join(", ") || undefined}
                  checked={audience.lists.includes(l.id)}
                  onToggle={() => toggle("lists", l.id)}
                />
              ))}
            </ul>
            <div className="px-4 py-2 border-b border-t border-line">
              <p className="text-xs font-semibold text-fg-muted uppercase tracking-wider">{t("absence.audienceContacts")}</p>
            </div>
            <ul className="divide-y divide-line">
              {people.map((p) => {
                const via = categories(p.id).filter((c) => audience.lists.includes(c) && listLabel(c, t) !== null);
                return (
                  <CheckRow
                    key={p.id}
                    list={false}
                    label={p.name}
                    sub={via.length ? via.map((c) => t("absence.audienceVia", { list: listLabel(c, t) })).join(", ") : undefined}
                    checked={audience.contacts.includes(p.id) || via.length > 0}
                    onToggle={() => toggle("contacts", p.id)}
                  />
                );
              })}
            </ul>
            <div className="px-4 pt-3">
              <NoticeBox tone="info">
                <p>{t("absence.audienceOutside")} {outsideNote}</p>
              </NoticeBox>
            </div>
          </>
        )}
        <p className="px-4 pt-3 pb-1 text-xs text-fg-muted">{t("absence.audienceFoot")}</p>
      </div>
      <footer className="px-4 py-3 border-t border-line">
        <Button onClick={onClose} block>{t("absence.audienceDone")}</Button>
      </footer>
    </CenteredDialog>
  );
}
