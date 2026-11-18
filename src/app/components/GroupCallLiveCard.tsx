/**
 * 5042 (11.12): a group call runs in this group and I am not in it — the
 * card „Anruf läuft" / „Videoanruf läuft" (StatusCard 0.1.13, tone accent)
 * with who is in it and the way in: „Beitreten" in a voice call; in a video
 * call two round buttons, „Mit Video beitreten" and „Nur mit Ton beitreten".
 * Full (8): the buttons are off and the reason stands under the sentence.
 * It stands above the group window's call row (11.2) and at the top of the
 * group chat; the Kreis list row carries {@link GroupCallLiveLine} (11.1).
 * When the last one hangs up, all of it goes — nothing stays behind.
 */
import { useId, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Phone, Video } from "lucide-react";
import Button from "./Button";
import StatusCard from "./StatusCard";
import {
  groupCallLiveOf, groupCallLiveFull, groupCallLiveWho, useGroupCallLiveVersion, type GroupCallLive,
} from "@/app/lib/group-call-live";
import { ownDeviceIds } from "@/app/lib/tasks";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { resolveKnownSenderName } from "@/app/lib/app-helpers";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";

/** The group's running call without me, re-read on every notice. */
export function useGroupCallLive(groupId: string): GroupCallLive | null {
  useGroupCallLiveVersion();
  return groupCallLiveOf(groupId, ownDeviceIds());
}

/** The names of the people in the call, each person once (their devices count as one). */
function namesInCall(groupId: string, rec: GroupCallLive, unknown: string): string[] {
  const members = loadGroupMembers(groupId);
  const index = buildDeliveryIndex();
  const seen = new Set<string>();
  const names: string[] = [];
  for (const id of rec.participantDeviceIds) {
    if (seen.has(id)) continue;
    for (const sib of index.devicesOf(id)) seen.add(sib);
    seen.add(id);
    const member = members.find((m) => m.deviceId === id);
    names.push(resolveKnownSenderName(id) ?? (member?.displayName || unknown));
  }
  return names;
}

interface GroupCallLiveCardProps {
  groupId: string;
  /** Join the call; `withCamera` false = „Nur mit Ton". `null` = joining, else the reason. */
  onJoin: (withCamera: boolean) => string | null;
  className?: string;
}

export default function GroupCallLiveCard({ groupId, onJoin, className }: GroupCallLiveCardProps) {
  const { t } = useTranslation();
  const rec = useGroupCallLive(groupId);
  const reasonId = useId();
  const [refusal, setRefusal] = useState<{ call: string; text: string } | null>(null);
  if (!rec) return null;
  const video = rec.callType === "video";
  const full = groupCallLiveFull(rec.participantDeviceIds.length);
  const who = groupCallLiveWho(namesInCall(groupId, rec, t("menschen.unknownLabel")));
  const description = who.key === "one" ? t("groupCall.live.whoOne", { a: who.a })
    : who.key === "two" ? t("groupCall.live.whoTwo", { a: who.a, b: who.b })
    : who.key === "more" ? t("groupCall.live.whoMore", { a: who.a, b: who.b, n: who.count })
    : undefined;
  const reason = full ? t("spaceCall.error_call_full") : refusal?.call === rec.callSpaceId ? refusal.text : null;
  const join = (withCamera: boolean) => {
    const why = onJoin(withCamera);
    setRefusal(why ? { call: rec.callSpaceId, text: why } : null);
  };
  const described = reason ? reasonId : undefined;
  const action = video ? (
    <div className="flex items-center gap-2">
      <Button variant="primary" size="icon" disabled={full} aria-describedby={described}
        aria-label={t("groupCall.live.joinVideo")} onClick={() => join(true)}>
        <Video size={20} aria-hidden="true" />
      </Button>
      <Button variant="primary" size="icon" disabled={full} aria-describedby={described}
        aria-label={t("groupCall.live.joinAudio")} onClick={() => join(false)}>
        <Phone size={20} aria-hidden="true" />
      </Button>
    </div>
  ) : (
    <Button variant="primary" disabled={full} aria-describedby={described} onClick={() => join(false)}>
      {t("groupCall.live.join")}
    </Button>
  );
  return (
    <StatusCard
      tone="accent"
      icon={video ? <Video size={20} /> : <Phone size={20} />}
      title={video ? t("groupCall.live.titleVideo") : t("groupCall.live.title")}
      description={description}
      action={action}
      className={className}
    >
      {reason && <div id={reasonId} className="text-xs text-warning mt-1">{reason}</div>}
    </StatusCard>
  );
}

/** The Kreis list row's second line while the group's call runs without me (11.1). */
export function GroupCallLiveLine({ groupId }: { groupId: string }) {
  const { t } = useTranslation();
  const rec = useGroupCallLive(groupId);
  if (!rec) return null;
  const video = rec.callType === "video";
  return (
    <span className="flex items-center gap-1 text-xs text-accent truncate">
      {video ? <Video size={12} aria-hidden="true" /> : <Phone size={12} aria-hidden="true" />}
      {video ? t("groupCall.live.titleVideo") : t("groupCall.live.title")}
    </span>
  );
}
