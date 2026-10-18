import { useTranslation } from "@/i18n/react";
import RadioCardGroup from "./RadioCardGroup";
import type { EventVisibility } from "@/app/lib/event-visibility";

// 3399 (variant C, Aras 3399g/k): who sees a house event — ONE question with
// three cards instead of the guest switch. „Auch für Gäste sichtbar" used to
// do two things at once: open the event to guests in the anteroom AND, in a
// public house, put it on the open web (house page, calendar subscription).
// Here the second is its own card that says what it costs, and „on the web
// but hidden from guests" cannot be chosen at all.

interface EventVisibilityChoiceProps {
  value: EventVisibility;
  onChange: (value: EventVisibility) => void;
  /** The web card exists only in a house that is public in the directory. */
  houseIsPublic: boolean;
}

export default function EventVisibilityChoice({ value, onChange, houseIsPublic }: EventVisibilityChoiceProps) {
  const { t } = useTranslation();
  const options = [
    { value: "members" as const, label: t("spaces.events.visibilityMembers"), description: t("spaces.events.visibilityMembersHint") },
    { value: "guests" as const, label: t("spaces.events.visibilityGuests"), description: t("spaces.events.visibilityGuestsHint") },
    ...(houseIsPublic
      ? [{ value: "web" as const, label: t("spaces.events.visibilityWeb"), description: t("spaces.events.visibilityWebHint") }]
      : []),
  ];
  // A web event in a house that is no longer public shows as guest-visible:
  // nothing of it goes out while the house is private.
  const shown = !houseIsPublic && value === "web" ? "guests" : value;
  return (
    <div className="space-y-1.5">
      <div className="px-1 text-xs font-medium text-fg-muted">{t("spaces.events.visibilityHeading")}</div>
      <RadioCardGroup<EventVisibility>
        options={options}
        value={shown}
        onChange={onChange}
        ariaLabel={t("spaces.events.visibilityHeading")}
      />
    </div>
  );
}
