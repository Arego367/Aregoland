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
import { useEffect, useId, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Phone, Video } from "lucide-react";
import Button from "./Button";
import StatusCard from "./StatusCard";
import {
  groupCallLiveOf, groupCallLiveFull, groupCallLiveWho, useGroupCallLiveVersion, type GroupCallLive,
} from "@/app/lib/group-call-live";
import { inviterChat, leaveEndedGuestCall, useGuestCallReturn } from "@/app/lib/guest-call-return";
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
  const [refusal, setRefusal] = useState<{ call: string; text: string } | null>(null);
  if (!rec) return null;
  const video = rec.callType === "video";
  const full = groupCallLiveFull(rec.participantDeviceIds.length);
  const who = groupCallLiveWho(namesInCall(groupId, rec, t("menschen.unknownLabel")));
  const description = who.key === "one" ? t("groupCall.live.whoOne", { a: who.a })
    : who.key === "two" ? t("groupCall.live.whoTwo", { a: who.a, b: who.b })
    : who.key === "more" ? t("groupCall.live.whoMore", { a: who.a, b: who.b, n: who.count })
    : undefined;
  const join = (withCamera: boolean) => {
    const why = onJoin(withCamera);
    setRefusal(why ? { call: rec.callSpaceId, text: why } : null);
  };
  return (
    <RunningCallCard video={video} description={description} off={full} onJoin={join} className={className}
      reason={full ? t("spaceCall.error_call_full") : refusal?.call === rec.callSpaceId ? refusal.text : null} />
  );
}

/** The card itself: a call runs without me, with the way in (group call, and a guest's way back into a house call). */
export function RunningCallCard({ video, description, reason, off, onJoin, className }: {
  video: boolean; description?: string; reason: string | null; off: boolean; onJoin: (withCamera: boolean) => void; className?: string;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const described = reason ? reasonId : undefined;
  const action = video ? (
    <div className="flex items-center gap-2">
      <Button variant="primary" size="icon" disabled={off} aria-describedby={described}
        aria-label={t("groupCall.live.joinVideo")} onClick={() => onJoin(true)}>
        <Video size={20} aria-hidden="true" />
      </Button>
      <Button variant="primary" size="icon" disabled={off} aria-describedby={described}
        aria-label={t("groupCall.live.joinAudio")} onClick={() => onJoin(false)}>
        <Phone size={20} aria-hidden="true" />
      </Button>
    </div>
  ) : (
    <Button variant="primary" disabled={off} aria-describedby={described} onClick={() => onJoin(false)}>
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

/**
 * 5530hp (6.25): the house call I was in as a guest still runs — at the top of
 * the chat with the person who invited me. `chatId`: that chat.
 */
export function GuestCallReturnCard({ chatId, onJoin }: { chatId: string; onJoin: (withCamera: boolean) => void }) {
  const { t } = useTranslation();
  const back = useGuestCallReturn();
  useEffect(() => leaveEndedGuestCall, [chatId]);
  if (!back || inviterChat(back.call.inviter)?.id !== chatId) return null;
  return (
    <RunningCallCard
      video={back.call.callType === "video"}
      description={t("groupCall.live.asGuest", { house: back.call.houseName })}
      reason={back.ended ? t("groupCall.live.over") : back.refusal}
      off={back.ended || back.checking}
      onJoin={onJoin}
    />
  );
}

/** The same in the inviter's row in Menschen. */
export function GuestCallReturnLine({ chatId }: { chatId: string }) {
  const back = useGuestCallReturn();
  if (!back || back.ended || inviterChat(back.call.inviter)?.id !== chatId) return null;
  return <RunningCallLine video={back.call.callType === "video"} />;
}

/** The Kreis list row's second line while the group's call runs without me (11.1). */
export function GroupCallLiveLine({ groupId }: { groupId: string }) {
  const rec = useGroupCallLive(groupId);
  return rec ? <RunningCallLine video={rec.callType === "video"} /> : null;
}

function RunningCallLine({ video }: { video: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-1 text-xs text-accent truncate">
      {video ? <Video size={12} aria-hidden="true" /> : <Phone size={12} aria-hidden="true" />}
      {video ? t("groupCall.live.titleVideo") : t("groupCall.live.title")}
    </span>
  );
}
