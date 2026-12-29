/**
 * „Für wen" (card 0.1.119, Aras 4894; card 0.1.121, 4699) — the one people
 * part of „Neue Aufgabe" and „Neuer Termin": one row that opens, me first as
 * „<Name> (du)", „Name suchen" from nine rows. Both windows draw this one.
 */

import { useId, useState } from "react";
import { useTranslation } from "@/i18n/react";
import MultiSelect from "./MultiSelect";
import TextField from "./TextField";

/** The value of my own row in „Für wen" (4894) — never a device id. */
export const SELF_ROW = "\u0001self";

export interface PersonRow {
  value: string;
  label: string;
  /** How the person stands in the closed row („Du" for me). */
  short: string;
}

/** From this many people on, the opened list carries „Name suchen" (Q771). */
export const PEOPLE_SEARCH_FROM = 9;

/** Does the shown name match what was typed into „Name suchen"? Nothing typed matches everybody. */
export function nameMatches(name: string, query: string): boolean {
  return name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

/**
 * One row that opens: closed it says who gets the task („Alle aus …", „Nur
 * du", or the names) and under it the first four with the count; opened the
 * multi-select list (0.1.38) with „Alle auswählen", from more than 8 people
 * with „Name suchen" above it (0.1.37). One tick always stays (`requireOne`).
 */
export default function PeoplePart({ rows, picked, onChange, placeName, readOnly, listAriaLabel, initiallyOpen }: {
  rows: PersonRow[];
  picked: string[];
  onChange: (next: string[]) => void;
  /** The group's or house's name — „Alle aus <Name>" when everybody is ticked. */
  placeName?: string;
  readOnly: boolean;
  /** The opened list's name for screen readers; „Für wen" when not given (5017: „Wer darf ändern"). */
  listAriaLabel?: string;
  /** Open from the start (5017: „Ausgewählte" just chosen, nobody ticked yet). */
  initiallyOpen?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(initiallyOpen ?? false);
  const [query, setQuery] = useState("");
  const chosen = rows.filter((r) => picked.includes(r.value));
  const names = chosen.map((r) => r.short);
  const more = (n: number) => (names.length > n ? [t("day.peopleMore", { count: names.length - n })] : []);
  const onlyMe = chosen.length === 1 && chosen[0].value === SELF_ROW;
  const everybody = rows.length > 1 && chosen.length === rows.length;
  const title = everybody && placeName
    ? t("day.peopleAll", { name: placeName })
    : onlyMe
      ? t("day.peopleOnlyYou")
      : [...names.slice(0, 3), ...more(3)].join(", ");
  const line = `${[...names.slice(0, 4), ...more(4)].join(", ")} · ${t("calendar.form.countOf", { count: chosen.length, total: rows.length })}`;
  const shown = rows.filter((r) => nameMatches(r.label, query));
  const headId = useId();
  return (
    <div className="rounded-xl bg-surface border border-line overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 min-h-[56px]">
        <div className="flex-1 min-w-0" id={headId}>
          <p className="text-sm font-semibold text-fg truncate">{title}</p>
          <p className="text-xs text-fg-muted truncate">{line}</p>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => { setOpen((v) => !v); setQuery(""); }}
            aria-expanded={open}
            aria-describedby={headId}
            className="shrink-0 min-h-[44px] px-2 text-xs font-semibold text-accent rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {open ? t("common.done") : t("common.change")}
          </button>
        )}
      </div>
      {open && !readOnly && (
        <div className="border-t border-line p-3 space-y-2">
          {rows.length >= PEOPLE_SEARCH_FROM && (
            <TextField form="search" ariaLabel={t("day.peopleSearch")} placeholder={t("day.peopleSearch")} value={query} onChange={setQuery} />
          )}
          {shown.length === 0 ? (
            <p className="text-sm text-fg-muted">{t("day.peopleSearchNone", { query: query.trim() })}</p>
          ) : (
            <MultiSelect<string>
              form="list"
              selectAll
              requireOne
              ariaLabel={listAriaLabel ?? t("day.taskGroupFor")}
              options={shown.map((r) => ({ value: r.value, label: r.label }))}
              value={picked}
              onChange={onChange}
              summary={t("calendar.form.countOf", { count: chosen.length, total: rows.length })}
            />
          )}
        </div>
      )}
    </div>
  );
}
