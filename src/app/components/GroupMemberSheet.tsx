import { useEffect, useMemo, useReducer, useState } from "react";
import { Check, Copy, Crown, MessageCircle, ShieldCheck, UserPlus, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "@/app/components/Button";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import InlineError from "@/app/components/InlineError";
import LiveRegion from "@/app/components/LiveRegion";
import NoticeBox from "@/app/components/NoticeBox";
import VerifyWallNotice from "@/app/components/VerifyWallNotice";
import { loadContacts } from "@/app/auth/contacts";
import { useGuardianBitten } from "@/app/hooks/use-guardian-bitten";
import { groupMemberLabel as memberLabel } from "@/app/lib/app-helpers";
import { isAccountUnverified } from "@/app/lib/child-lock";
import { CONTACT_OUTBOX_CHANGED } from "@/app/lib/contact-outbox";
import { isContactRequestPending, sendContactRequest } from "@/app/lib/contact-pairing";
import { groupContactWay } from "@/app/lib/group-contact";
import { askGuardiansForContact } from "@/app/lib/guardian-bitte-state";
import { IDENTITY_CONTACTS_CHANGED_EVENT } from "@/app/lib/identities/identity-contacts";
import { kreisIdentity } from "@/app/lib/identities/kreis-identity";
import { getLearnedIdentityKey } from "@/app/lib/learned-identity-keys";
import { loadGroupMeta, type GroupMember } from "@/app/lib/menschen-group-members";
import { getInitials } from "@/app/lib/initials";
import { guardianAskReasonKey } from "@/app/lib/parent-inbox";
import { localImageSrc } from "@/app/lib/safe-image-src";

/**
 * 6660 (cards 4.15, 4.29): the way from a group member to a contact. „Einfügen"
 * sends the request as the identity the group knows (3301) and stays „gesendet"
 * after a reload (6513); below 12 the question goes to the guardians instead.
 */
function MemberContact({ groupId, member }: { groupId: string; member: GroupMember }) {
  const { t } = useTranslation();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useGuardianBitten().some((b) => b.bitte.deviceId === member.deviceId);

  useEffect(() => {
    const events = ["aregoland-contacts-changed", IDENTITY_CONTACTS_CHANGED_EVENT, CONTACT_OUTBOX_CHANGED];
    for (const e of events) window.addEventListener(e, redraw);
    return () => { for (const e of events) window.removeEventListener(e, redraw); };
  }, []);

  const me = kreisIdentity(groupId);
  const way = groupContactWay(me, member.deviceId);
  if (way === "none") return null;
  if (way === "wall") {
    return (
      <div className="w-full mt-5 text-start">
        {isAccountUnverified() ? <VerifyWallNotice /> : <NoticeBox tone="accent">{t("verifyWall.socialBlocked")}</NoticeBox>}
      </div>
    );
  }

  if (way === "ask") {
    const ask = () => {
      const reason = guardianAskReasonKey(askGuardiansForContact({
        fromDeviceId: member.deviceId,
        fromDisplayName: member.displayName,
        fromPublicKeyJwk: getLearnedIdentityKey(member.deviceId) ?? undefined,
        fromGroup: true,
        groupName: loadGroupMeta(groupId)?.name,
      }));
      setError(reason ? t(reason) : null);
    };
    return (
      <div className="w-full mt-5">
        <LiveRegion tone="polite">
          {asked && (
            <div className="bg-icon-pink-soft border border-icon-pink/30 rounded-2xl p-3 text-center">
              <p className="font-bold text-sm text-icon-pink flex items-center justify-center gap-1.5">
                <ShieldCheck size={16} aria-hidden="true" />
                {t("childLock.contactAskedTitle")}
              </p>
              <p className="text-sm text-fg-muted leading-relaxed">{t("childLock.contactAskedDesc")}</p>
            </div>
          )}
        </LiveRegion>
        {!asked && (
          <>
            <p className="text-sm text-fg-muted mb-3">{t("childLock.contactAskQuestion")}</p>
            <Button variant="soft" tone="accent" block onClick={ask}>
              <UserPlus size={18} aria-hidden="true" />
              {t("childLock.contactAskButton")}
            </Button>
          </>
        )}
        <InlineError className="justify-center">{error}</InlineError>
      </div>
    );
  }

  const sent = isContactRequestPending(me, member.deviceId);
  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await sendContactRequest(me, member.deviceId);
      if (!r.ok && r.reason !== "requests_disabled") setError(t("spaces.insertContactFailed", { name: memberLabel(member) }));
    } finally {
      setBusy(false);
    }
  };
  // The asked note is written before the send: „gesendet" stands only once it went through.
  const done = sent && !busy && !error;
  return (
    <div className="w-full mt-5">
      <Button
        block
        disabled={done || busy}
        onClick={() => void send()}
        aria-describedby={error ? `group-member-refusal-${member.deviceId}` : undefined}
        className="bg-accent-soft hover:bg-accent-soft text-accent border border-accent/30"
      >
        {done ? <Check size={18} aria-hidden="true" /> : <UserPlus size={18} aria-hidden="true" />}
        {done ? t("contactRequest.sentToast") : t("spaces.insertContact")}
      </Button>
      <InlineError id={`group-member-refusal-${member.deviceId}`} className="justify-center">{error}</InlineError>
    </div>
  );
}

interface GroupMemberSheetProps {
  groupId: string;
  member: GroupMember | null;
  onClose: () => void;
  onOpenChat: (member: GroupMember) => void;
}

/** The member window (4.15), opened from the group profile and from a message in the group chat (6660). */
export default function GroupMemberSheet({ groupId, member, onClose, onOpenChat }: GroupMemberSheetProps) {
  const { t } = useTranslation();
  // 2950f: „copied" only once the clipboard took it; a refusal says so.
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);

  useEffect(() => {
    if (!member) setCopied(null);
  }, [member]);

  const open = member !== null;
  // 2950h: two roles only (owner/member) — any other wire value reads as member.
  const roleLabel = t(member?.role === "owner" ? "groupProfile.role.owner" : "groupProfile.role.member");

  // 377: sichtbare Personen-Kennung ist die AL-ID, nicht die Geräte-ID. Sie kommt
  // aus dem lokalen Kontaktspeicher (Kontakt-/QR-Austausch, Aufgabe 359), per
  // Geräte-ID nachgeschlagen. Ist das Mitglied kein gespeicherter Kontakt oder
  // liegt keine AL-ID vor, zeigen wir keine ID statt der Geräte-ID.
  const memberAlId = useMemo(
    () => (member ? loadContacts().find((c) => c.deviceId === member.deviceId)?.alId : undefined),
    [member],
  );

  const handleCopy = async () => {
    if (!memberAlId) return;
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(memberAlId);
      setCopied("done");
      setTimeout(() => setCopied((c) => (c === "done" ? null : c)), 2000);
    } catch {
      setCopied("failed");
    }
  };

  return (
    <AdaptiveSheet open={open} onClose={onClose} size="md" padding="none">
      {member && (
        <>
          <header className="px-4 py-3 flex items-center justify-between border-b border-line">
            <DialogTitle className="text-base font-bold">{t("groupProfile.memberTitle")}</DialogTitle>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="text-fg-muted"
              aria-label={t("common.cancel")}
            >
              <X size={20} aria-hidden="true" />
            </Button>
          </header>

          <div className="px-6 py-6 flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center shadow-lg mb-3">
              {localImageSrc(member.avatar) ? (
                <ImageWithFallback src={localImageSrc(member.avatar)} alt={memberLabel(member)} className="w-full h-full object-cover" />
              ) : (
                <span className="text-2xl font-bold select-none">{getInitials(memberLabel(member))}</span>
              )}
            </div>
            <h4 className="text-lg font-bold text-fg flex items-center gap-2">
              {memberLabel(member)}
              {member.role === "owner" && <Crown size={16} className="text-warning" aria-hidden="true" />}
            </h4>
            <p className="text-xs text-fg-muted mt-0.5">{roleLabel}</p>

            {/* 377: Aregoland-ID — die AL-ID des Mitglieds, nicht seine Geräte-ID.
                Nur sichtbar, wenn die AL-ID lokal vorliegt. */}
            {memberAlId && (
              <div className="w-full mt-5 bg-accent-soft border border-accent/30 rounded-xl p-3 flex flex-col items-center">
                <span className="text-accent text-[10px] font-bold uppercase tracking-wider mb-1">
                  {t("groupProfile.aregolandId")}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-mono font-semibold tracking-wider text-fg break-all">{memberAlId}</span>
                  <Button
                    variant="ghost"
                    onClick={() => void handleCopy()}
                    className="w-11 h-11 rounded-lg px-0 text-accent hover:bg-accent-soft"
                    title={t("profile.copyId")}
                    aria-label={t("profile.copyId")}
                  >
                    {copied === "done" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                  </Button>
                </div>
                {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
                <InlineError className="justify-center">{copied === "failed" ? t("groupProfile.copyIdFailed") : null}</InlineError>
              </div>
            )}

            <MemberContact key={member.deviceId} groupId={groupId} member={member} />

            <Button onClick={() => onOpenChat(member)} block className="mt-5">
              <MessageCircle size={18} aria-hidden="true" />
              {t("groupProfile.openChatBtn")}
            </Button>
          </div>
        </>
      )}
    </AdaptiveSheet>
  );
}
