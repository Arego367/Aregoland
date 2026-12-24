/**
 * „Sichtbarkeit" of a task or list made in a Kreis group (4115t) — the
 * appointment's part (4115r, `EventFormModal`) for the task and the list
 * editor: of the group's members who are NOT invited, the ones ticked here
 * see the whole item, view only; the rest get nothing. The part stands only
 * with a group and while somebody of it is not invited.
 */

import { useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { resolvePeerLabel } from "@/app/lib/app-helpers";
import { loadIdentity } from "@/app/auth/identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { currentGroupId } from "@/app/lib/group-move";
import { onePerPerson } from "@/app/lib/person-picker";
import MultiSelect from "./MultiSelect";

/**
 * The group's members who could be viewers: one row per person, without my
 * own devices and without anybody invited (compared per person).
 */
export function useViewerCandidates(
  groupId: string | undefined,
  invitedIds: readonly string[],
  samePerson: (a: string, b: string) => boolean,
): { ids: string[]; nameOf: (id: string) => string } {
  const members = useMemo(() => (groupId ? loadGroupMembers(currentGroupId(groupId)) : []), [groupId]);
  const ids = useMemo(() => {
    if (!groupId) return [];
    const me = loadIdentity()?.deviceId;
    const own = new Set(getAccountRoster().map((d) => d.deviceId));
    if (me) own.add(me);
    const others = members.map((m) => m.deviceId).filter((id) => !!id && !own.has(id));
    return onePerPerson(others, samePerson)
      .filter((id) => !invitedIds.some((inv) => samePerson(inv, id)));
  }, [groupId, members, invitedIds, samePerson]);
  const nameOf = (id: string) => resolvePeerLabel(id, members.find((m) => m.deviceId === id)?.displayName);
  return { ids, nameOf };
}

/** The ticked viewers as rows of the list — a stored sibling id marks its person's row. */
export function pickedViewerRows(
  candidates: readonly string[],
  viewers: readonly string[],
  samePerson: (a: string, b: string) => boolean,
): string[] {
  return candidates.filter((c) => viewers.some((v) => samePerson(v, c)));
}

export default function GroupVisibilityPart({
  title,
  candidates,
  picked,
  nameOf,
  onChange,
  disabled,
}: {
  /** „Wer darf die Aufgabe außerdem sehen?" / „… die Liste …". */
  title: string;
  candidates: string[];
  picked: string[];
  nameOf: (id: string) => string;
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  // Vanishes without a group, or when every member is invited.
  if (candidates.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-bold text-fg-muted mb-2">{t("calendar.form.cardVisibility")}</p>
      <p className="text-sm font-medium text-fg">{title}</p>
      <MultiSelect<string>
        form="list"
        ariaLabel={title}
        options={candidates.map((id) => ({ value: id, label: nameOf(id), disabled }))}
        value={picked}
        onChange={onChange}
        summary={picked.length === 0
          ? t("day.viewersNone")
          : t("calendar.form.countOf", { count: picked.length, total: candidates.length })}
      />
    </div>
  );
}
