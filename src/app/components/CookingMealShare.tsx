import { useMemo, useState } from "react";
import { Timer } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle } from "./ui/AppDialog";
import Button from "./Button";
import MultiSelect from "./MultiSelect";
import { loadPersistedChats } from "@/app/lib/chats";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { contactPersonRows } from "@/app/lib/person-picker";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadIdentity } from "@/app/auth/identity";
import { ownShareableName, resolveKnownMemberName } from "@/app/lib/app-helpers";
import { showAppToast } from "@/app/lib/app-toast";
import { announceMealSuggestion, buildMealSuggestion, cleanMeals, mealSuggestionRecipients } from "@/app/lib/meal-suggestions";
import { mealName } from "@/app/lib/cooking-labels";
import type { CookingMeal } from "@/app/lib/cooking-settings";

/**
 * Settings › Kochen › Mahlzeiten › „Mit Familie teilen" (0.1.106): pick Kreis
 * groups and/or contacts; they get my meals with their times as a suggestion
 * for their Alltag („Vorschlag von <Name>", `MealSuggestionCard`). Only meals
 * with a time go; the preview shows exactly what they will see.
 */
export function MealShareSheet({ meals, onClose }: { meals: CookingMeal[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const me = loadIdentity();
  const myId = me?.deviceId ?? "";
  const myName = ownShareableName();
  const ownDevices = useMemo(() => {
    const ids = new Set(getAccountRoster().map((d) => d.deviceId));
    if (myId) ids.add(myId);
    return ids;
  }, [myId]);
  const groups = useMemo(
    () => loadPersistedChats()
      .filter((c) => c.isGroup && !isHiddenConversation(c) && !groupMembershipEnded(c.id) && !kreisIdentityId(c.id))
      .sort((a, b) => a.name.localeCompare(b.name, i18n.language)),
    [i18n.language],
  );
  const contacts = useMemo(
    () => contactPersonRows().rows
      .map((c) => ({ value: c.deviceId, label: resolveKnownMemberName(c.deviceId, myId) ?? c.displayName ?? t("menschen.unknownLabel") }))
      .sort((a, b) => a.label.localeCompare(b.label, i18n.language)),
    [myId, i18n.language, t],
  );
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [contactIds, setContactIds] = useState<string[]>([]);
  const named = meals.map((m) => ({ name: mealName(m, t), from: m.from, to: m.to }));
  const going = cleanMeals(named);
  const withoutTime = named.length - going.length;
  const nothing = groupIds.length === 0 && contactIds.length === 0;

  const share = () => {
    if (!myId) return;
    const suggestion = buildMealSuggestion(named, { deviceId: myId, name: myName });
    if (!suggestion) return;
    const { devices, persons } = mealSuggestionRecipients(groupIds, contactIds, ownDevices);
    if (devices.length === 0) { showAppToast({ type: "danger", text: t("cooking.mealShare.nobody") }); return; }
    announceMealSuggestion(suggestion, devices);
    showAppToast({ type: "success", text: t("cooking.mealShare.sent", { count: persons }) });
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-3">
        <DialogTitle className="text-lg font-bold">{t("cooking.mealShare.title")}</DialogTitle>
        <p className="text-sm text-fg-muted">{t("cooking.mealShare.intro")}</p>
        {going.length === 0 ? (
          <p className="text-sm text-fg">{t("cooking.mealShare.noTimes")}</p>
        ) : (
          <>
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-fg">{t("cooking.mealShare.groups")}</p>
              {groups.length === 0
                ? <p className="text-xs text-fg-muted">{t("cooking.share.noGroups")}</p>
                : <MultiSelect<string> form="list" ariaLabel={t("cooking.mealShare.groups")} value={groupIds} onChange={setGroupIds} options={groups.map((g) => ({ value: g.id, label: g.name }))} />}
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-fg">{t("cooking.mealShare.contacts")}</p>
              {contacts.length === 0
                ? <p className="text-xs text-fg-muted">{t("cooking.mealShare.noContacts")}</p>
                : <MultiSelect<string> form="list" ariaLabel={t("cooking.mealShare.contacts")} value={contactIds} onChange={setContactIds} options={contacts} />}
            </div>
            <section className="space-y-1.5" aria-label={t("cooking.mealShare.preview")}>
              <h3 className="text-xs font-semibold text-fg-muted">{t("cooking.mealShare.preview")}</h3>
              <div className="rounded-2xl border border-line bg-surface-2 p-3 space-y-1.5">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-fg">
                  <Timer size={14} className="text-accent shrink-0" aria-hidden="true" />
                  {t("cooking.mealShare.from", { name: myName })}
                </p>
                <ul className="space-y-0.5">
                  {going.map((m, i) => (
                    <li key={i} className="flex gap-2 text-sm text-fg">
                      <span className="flex-1 min-w-0 truncate">{m.name}</span>
                      <span className="text-fg-muted">{t("cooking.mealShare.span", { from: m.from, to: m.to })}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {withoutTime > 0 && <p className="text-xs text-fg-muted">{t("cooking.mealShare.withoutTime", { count: withoutTime })}</p>}
            </section>
          </>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
          <Button className="flex-1" disabled={going.length === 0 || nothing} onClick={share}>{t("cooking.mealShare.share")}</Button>
        </div>
      </div>
    </BottomSheet>
  );
}
