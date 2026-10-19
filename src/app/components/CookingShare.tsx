import { useMemo, useState } from "react";
import { BookOpen, CalendarPlus, Check, ChevronRight, Send, Sparkles, Users, Utensils, type LucideIcon } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle } from "./ui/AppDialog";
import Button from "./Button";
import SelectField from "./SelectField";
import TextField from "./TextField";
import Toggle from "./Toggle";
import { loadPersistedChats } from "@/app/lib/chats";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { bringItemsOf, openFoodOfferInGroup, shareRecipeInGroup } from "@/app/lib/cooking-nav";
import { addDaysIso } from "@/app/lib/cooking";
import { dayLabel } from "@/app/lib/cooking-labels";
import { localImageSrc } from "@/app/lib/safe-image-src";
import { todayIso } from "@/app/lib/shopping-list";
import type { Recipe } from "@/app/types";

type ShareKind = "offer" | "show" | "send" | "invite";

const KINDS: { kind: ShareKind; icon: LucideIcon }[] = [
  { kind: "offer", icon: Utensils },
  { kind: "show", icon: Sparkles },
  { kind: "send", icon: Send },
  { kind: "invite", icon: CalendarPlus },
];

/** Shown as the next full hour after now, at least 12:00, at most 20:00 — a time to eat. */
function suggestedTime(): string {
  const h = Math.min(20, Math.max(12, new Date().getHours() + 1));
  return `${String(h).padStart(2, "0")}:00`;
}

/**
 * „Teilen" on a recipe page (0.1.106): shared only into Kreis groups, device to
 * device, each way through a transport the group already has —
 *  - „In einer Gruppe anbieten": the group's area „Essen" with the offer sheet;
 *  - „Zeigen, was ich koche": a moment in the group (photo and name);
 *  - „Rezept schicken": the recipe as its own card in „Essen", to take over;
 *  - „Zum Essen einladen": a group appointment, on wish with „Wer bringt was"
 *    from the ingredients.
 * The last three show „So sieht es die Gruppe" before anything goes.
 */
export function CookingShareSheet({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState<ShareKind | null>(null);
  const [groupId, setGroupId] = useState<string>("");
  const today = todayIso();
  const [date, setDate] = useState(today);
  const [time, setTime] = useState(suggestedTime);
  const bringItems = useMemo(() => bringItemsOf(recipe), [recipe]);
  const [bring, setBring] = useState(false);
  const groups = useMemo(
    () => loadPersistedChats()
      .filter((c) => c.isGroup && !isHiddenConversation(c) && !groupMembershipEnded(c.id))
      .sort((a, b) => a.name.localeCompare(b.name, i18n.language)),
    [i18n.language],
  );
  const group = groups.find((g) => g.id === groupId);
  const photo = localImageSrc(recipe.photo);
  const titles: Record<ShareKind, string> = {
    offer: t("cooking.share.offer"),
    show: t("cooking.share.show"),
    send: t("cooking.share.send"),
    invite: t("cooking.share.invite"),
  };
  const hints: Record<ShareKind, string> = {
    offer: t("cooking.share.offerHint"),
    show: t("cooking.share.showHint"),
    send: t("cooking.share.sendHint"),
    invite: t("cooking.share.inviteHint"),
  };
  const actions: Record<Exclude<ShareKind, "offer">, string> = {
    show: t("cooking.share.showAction"),
    send: t("cooking.share.send"),
    invite: t("cooking.share.inviteAction"),
  };
  const dayOptions = Array.from({ length: 7 }, (_, i) => addDaysIso(today, i))
    .map((d, i) => ({ value: d, label: i === 0 ? t("cooking.today") : i === 1 ? t("kreis.foodTomorrow") : dayLabel(d, t, false) }));

  const go = () => {
    if (!kind || kind === "offer" || !group) return;
    onClose();
    shareRecipeInGroup({
      groupId: group.id,
      recipeId: recipe.id,
      action: kind,
      ...(kind === "invite" ? { invite: { date, time: /^\d{2}:\d{2}$/.test(time) ? time : suggestedTime(), bring: bring && bringItems.length > 0 } } : {}),
    });
  };

  const groupRow = (g: (typeof groups)[number], picked: boolean, onClick: () => void, chevron: boolean) => (
    <li key={g.id}>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={chevron ? undefined : picked}
        className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2.5 min-h-[48px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${picked ? "border-accent bg-accent/10" : "border-line bg-surface-2"}`}
      >
        <Users size={16} className="text-fg-muted shrink-0" aria-hidden="true" />
        <span className="flex-1 min-w-0 text-sm text-fg truncate">{g.name}</span>
        {chevron
          ? <ChevronRight size={16} className="rtl-mirror text-fg-muted shrink-0" aria-hidden="true" />
          : picked && <Check size={16} className="text-accent shrink-0" aria-hidden="true" />}
      </button>
    </li>
  );

  const previewText = () => {
    if (kind === "show") return <p className="text-sm text-fg">{t("cooking.share.showText", { name: recipe.name })}</p>;
    if (kind === "send") {
      return (
        <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2">
          <BookOpen size={15} className="shrink-0 text-accent" aria-hidden="true" />
          <span className="flex-1 min-w-0 text-sm text-fg">
            <span className="block font-semibold truncate">{t("kreis.foodSentTitle", { title: recipe.name })}</span>
            <span className="block text-xs text-fg-muted">{t("cooking.ingredientCount", { count: recipe.ingredients?.length ?? 0 })}</span>
          </span>
          <span className="shrink-0 text-xs font-semibold text-accent">{t("kreis.foodTakeShort")}</span>
        </div>
      );
    }
    const dayText = dayOptions.find((d) => d.value === date)?.label ?? dayLabel(date, t, false);
    return (
      <div className="space-y-1">
        <p className="text-sm font-semibold text-fg">{t("cooking.share.inviteEventTitle", { name: recipe.name })}</p>
        <p className="text-xs text-fg-muted">{t("cooking.share.inviteWhen", { day: dayText, time })}</p>
        {bring && bringItems.length > 0 && (
          <p className="text-xs text-fg-muted">
            {t("cooking.share.bringPreview", { list: bringItems.slice(0, 3).join(", ") + (bringItems.length > 3 ? " …" : "") })}
          </p>
        )}
      </div>
    );
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-3">
        <DialogTitle className="text-lg font-bold">
          {!kind ? t("cooking.share.title") : kind === "offer" ? t("cooking.share.offerTitle") : titles[kind]}
        </DialogTitle>
        {!kind ? (
          <>
            <ul className="space-y-2">
              {KINDS.map(({ kind: k, icon: Icon }) => (
                <li key={k}>
                  <button
                    type="button"
                    onClick={() => setKind(k)}
                    className="w-full flex items-center gap-3 rounded-2xl border border-line bg-surface-2 px-3 py-3 min-h-[56px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Icon size={18} className="text-accent shrink-0" aria-hidden="true" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold text-fg">{titles[k]}</span>
                      <span className="block text-xs text-fg-muted">{hints[k]}</span>
                    </span>
                    <ChevronRight size={16} className="rtl-mirror text-fg-muted shrink-0" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-xs text-fg-muted">{t("cooking.share.onlyKreis")}</p>
          </>
        ) : groups.length === 0 ? (
          <>
            <p className="text-sm text-fg-muted">{t("cooking.share.noGroups")}</p>
            <Button variant="secondary" block onClick={() => setKind(null)}>{t("common.back")}</Button>
          </>
        ) : kind === "offer" ? (
          <ul className="space-y-1.5" aria-label={t("cooking.share.whichGroup")}>
            {groups.map((g) => groupRow(g, false, () => { onClose(); openFoodOfferInGroup({ groupId: g.id, recipeId: recipe.id }); }, true))}
          </ul>
        ) : (
          <>
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-fg">{t("cooking.share.offerTitle")}</p>
              <ul className="space-y-1.5" aria-label={t("cooking.share.whichGroup")}>
                {groups.map((g) => groupRow(g, g.id === groupId, () => setGroupId(g.id), false))}
              </ul>
            </div>
            {kind === "invite" && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <SelectField<string> label={t("kreis.foodWhen")} value={date} onChange={setDate} options={dayOptions} />
                  <TextField form="time" label={t("cooking.share.inviteTime")} value={time} onChange={setTime} />
                </div>
                {bringItems.length > 0 && (
                  <div>
                    <label className="w-full flex items-center gap-3 min-h-[44px]">
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm text-fg">{t("cooking.share.bringToggle")}</span>
                        <span className="block text-xs text-fg-muted">{t("cooking.share.bringHint")}</span>
                      </span>
                      <Toggle checked={bring} onChange={setBring} aria-label={t("cooking.share.bringToggle")} />
                    </label>
                  </div>
                )}
              </>
            )}
            {group && (
              <section className="space-y-1.5" aria-label={t("cooking.share.preview")}>
                <h3 className="text-xs font-semibold text-fg-muted">{t("cooking.share.preview")}</h3>
                <div className="rounded-2xl border border-line bg-surface-2 p-3 space-y-2">
                  <p className="text-xs text-fg-muted">{t("cooking.share.previewFrom", { group: group.name })}</p>
                  {kind === "show" && photo && <img src={photo} alt="" className="w-full h-32 rounded-xl object-cover" />}
                  {previewText()}
                </div>
                {kind === "invite" && <p className="text-xs text-fg-muted">{t("cooking.share.inviteForm")}</p>}
              </section>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => { setKind(null); setGroupId(""); }}>{t("common.back")}</Button>
              <Button className="flex-1" disabled={!group} onClick={go}>{actions[kind]}</Button>
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  );
}
