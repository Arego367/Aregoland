import { useCallback, useEffect, useMemo, useState } from "react";
import AppHeader, { FLUSH_EDGE, SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import InlineError from "./InlineError";
import GroupIdentityEditor from "./GroupIdentityEditor";
import { useTranslation } from "@/i18n/react";
import {
  MessageCircle, Phone, Video, Check, X, UserPlus,
  Users as UsersIcon, Crown, LogOut, Copy,
} from "lucide-react";
import {
  AdaptiveSheet,
  ConfirmDialog,
  DialogTitle,
} from "@/app/components/ui/AppDialog";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import {
  loadGroupMembers, loadGroupMeta, addGroupMember,
  removeGroupMember, subscribeGroupMembersChanged,
  type GroupMember, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import {
  buildOwnerHandover, defaultSuccessor, groupOwnership, successorCandidates, type GroupOwnership,
} from "@/app/lib/group-ownership";
import type { GroupOwnerHandover } from "@/app/lib/group-owner-handover";
import { getGroupSettings, setGroupSettings } from "@/app/lib/menschen-groups";
import { removeGroupForMe } from "@/app/lib/group-teardown";
import { membershipEndedSentence } from "@/app/lib/group-membership-ended";
import { useGroupMembershipEnded } from "@/app/hooks/use-group-membership-ended";
import LiveRegion from "./LiveRegion";
import { loadContacts, isBlocked, type StoredContact } from "@/app/auth/contacts";
import { resolvePeerName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { contactPersonRows } from "@/app/lib/person-picker";
import { buildPersonIndex, countPersons } from "@/app/lib/person-identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { groupAdmission } from "@/app/lib/group-guardian-admission";
import { localImageSrc } from "@/app/lib/safe-image-src";
import { appLocale } from "@/app/lib/clock-format";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";
import SettingRow from "@/app/components/SettingRow";
import TextField from "@/app/components/TextField";

interface GroupProfileScreenProps {
  groupId: string;
  myDeviceId: string;
  onBack: () => void;
  onStartChat: () => void;
  /**
   * Startet den Gruppen-Anruf. Rückgabe: `null` = läuft, sonst der GRUND — er
   * steht dann unter der Knopf-Reihe (`0 App Module.md` 0.1.56).
   */
  onStartCall: (type: "audio" | "video", onLateReason: (reason: string) => void) => string | null;
  /** Owner tappt auf ein Mitglied → 1:1-Chat dieses Mitglieds öffnen. */
  onOpenMember: (member: GroupMember) => void;
  /** Wird gerufen, nachdem die Gruppe verlassen wurde — App.tsx soll zurück zur Menschen-Liste. */
  onGroupLeft: () => void;
  // Konto-Menü des globalen Kopfes (0.1.1) — jede Seite reicht es durch.
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** Hook für „Mitglied hinzufügen / entfernen / Meta-Update" — App.tsx schickt die jeweiligen P2P-Events. */
  onMemberAdded?: (member: GroupMember) => void;
  /** 2950n: the owner's own leave carries her signed handover (`ownerHandover`). */
  onMemberRemoved?: (deviceId: string, ownerHandover?: GroupOwnerHandover[]) => void;
  onMetaUpdated?: (meta: GroupMeta) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}


/**
 * 6328: a member is shown with the shared label (`resolvePeerLabel`), never the
 * raw wire name — a member without a profile name would read as an empty line.
 */
function memberLabel(m: Pick<GroupMember, "deviceId" | "displayName">): string {
  return resolvePeerLabel(m.deviceId, m.displayName);
}

export default function GroupProfileScreen({
  groupId,
  myDeviceId,
  onBack,
  onStartChat,
  onStartCall,
  onOpenMember,
  onGroupLeft,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
  onMemberAdded,
  onMemberRemoved,
  onMetaUpdated,
}: GroupProfileScreenProps) {
  const { t } = useTranslation();
  // Absage zum Gruppen-Anruf — unter der Knopf-Reihe, aus der sie kam (0.1.56).
  const [callError, setCallError] = useState<string | null>(null);
  const [meta, setMeta] = useState<GroupMeta | null>(() => loadGroupMeta(groupId));
  const [members, setMembers] = useState<GroupMember[]>(() => loadGroupMembers(groupId));
  const [hideCalls, setHideCalls] = useState<boolean>(() => getGroupSettings(groupId).hideCallButtons);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState<GroupMember | null>(null);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
  // 2950n: the owner leaving while others stay picks a successor first.
  const [successorOpen, setSuccessorOpen] = useState(false);
  // 1271c: Member-Detail-Sheet — Tap auf Mitglied öffnet erst Detail (ID + Rolle), Chat folgt aus dem Sheet.
  const [detailMember, setDetailMember] = useState<GroupMember | null>(null);

  useEffect(() => {
    const off = subscribeGroupMembersChanged((id) => {
      if (id === groupId || id === null) {
        setMembers(loadGroupMembers(groupId));
        setMeta(loadGroupMeta(groupId));
      }
    });
    return off;
  }, [groupId]);

  const owner = useMemo(() => members.find((m) => m.role === "owner"), [members]);

  /**
   * Die Eigentümer-Frage (11.41) — konto-weit, nicht geräte-genau: wer sein
   * Handy ersetzt, behält seine Gruppen. Sie ist asynchron, weil der Anker in
   * der Kennung gegen den eigenen Konto-Schlüssel gerechnet wird (**S17**);
   * bis die Antwort da ist, gilt der ENGERE Zustand (kein Gründer). Ein
   * verspätet erscheinender Knopf ist harmlos, ein zu früh erscheinender wäre
   * eine Zusage, die noch niemand geprüft hat (**P16**).
   */
  const [ownership, setOwnership] = useState<GroupOwnership | null>(null);
  useEffect(() => {
    let alive = true;
    void groupOwnership(groupId, myDeviceId).then((v) => { if (alive) setOwnership(v); });
    return () => { alive = false; };
  }, [groupId, myDeviceId, members]);
  const iAmOwner = ownership?.mine === true;
  // **P14**: Bei einer alten Kennung (`group-`, `fg-`) kann dieses Gerät die
  // Frage nicht beantworten, sobald das Gerät, unter dem ich hier eingetragen
  // bin, nicht mehr zum Konto gehört. Dann fehlen die Knöpfe aus einem Grund,
  // und der Grund steht dort, wo sie fehlen.
  const ownerUnknown = ownership?.mine === false && ownership.reason === "device-gone";
  // 0.1.78: taken out of this group. Call and video go, the one sentence stands
  // at the top of the members, and leaving becomes removing — there is nothing
  // left to leave, and nobody left to tell.
  const membershipEnded = useGroupMembershipEnded(groupId, myDeviceId);

  const handleToggleHideCalls = useCallback((next: boolean) => {
    setHideCalls(next);
    setGroupSettings(groupId, { hideCallButtons: next });
  }, [groupId]);

  const handleRemoveMember = useCallback((member: GroupMember) => {
    // Erst das „du bist raus"-Paket verschicken, solange das Mitglied noch in
    // der Liste steht — sonst baut der Sender den Empfänger-Kreis aus der schon
    // bereinigten Liste und genau der Entfernte bekommt die Nachricht NICHT.
    onMemberRemoved?.(member.deviceId);
    removeGroupMember(groupId, member.deviceId);
    setMembers(loadGroupMembers(groupId));
    setRemoveConfirm(null);
  }, [groupId, onMemberRemoved]);

  // Derselbe Weg wie „Gruppe entfernen" im Kreis (11.26): EINE Aufräum-Stelle,
  // damit beide Einstiege nie auseinanderlaufen. Sie schickt zuerst das
  // `left`-Event (das braucht die Mitglieder-Liste, die es danach wegräumt) und
  // löst dann alles, was an der Gruppen-Kennung hängt.
  // 2950n: an owner's leave carries her signed handover — built before this
  // runs, because the teardown takes meta and members away.
  const handleLeave = useCallback((ownerHandover?: GroupOwnerHandover[]) => {
    removeGroupForMe(groupId, () => onMemberRemoved?.(myDeviceId, ownerHandover));
    setLeaveConfirm(false);
    setSuccessorOpen(false);
    onGroupLeft();
  }, [groupId, myDeviceId, onGroupLeft, onMemberRemoved]);
  // 2950n (Aras: „b"): owner + others still in → the successor sheet instead of the plain confirm.
  const startLeave = useCallback(() => {
    if (iAmOwner && !membershipEnded && successorCandidates(groupId, myDeviceId).length > 0) setSuccessorOpen(true);
    else setLeaveConfirm(true);
  }, [iAmOwner, membershipEnded, groupId, myDeviceId]);

  // 2950f: the picker offers PEOPLE (one row per person, proof mode — the row
  // becomes a member, i.e. a delivery target), and „already in" is asked per
  // person: a second device of a member is not a new member.
  const [personRows, setPersonRows] = useState(() => contactPersonRows());
  useEffect(() => { if (pickerOpen) setPersonRows(contactPersonRows()); }, [pickerOpen]);
  const existingPeople = useMemo(
    () => ({ has: (id: string) => members.some((m) => personRows.samePerson(m.deviceId, id)) }),
    [members, personRows],
  );
  // 2950f: taking someone in asks the same door as creating (`groupAdmission`):
  // only an account that creates groups itself adds members itself — a child's
  // group holds the list its guardian said yes to. And the same cap as a new group.
  const canAddMembers = groupAdmission() === "self";
  const [addError, setAddError] = useState<string | null>(null);
  const handleAddMember = useCallback((contact: StoredContact) => {
    if (members.some((m) => personRows.samePerson(m.deviceId, contact.deviceId))) {
      setPickerOpen(false);
      return;
    }
    if (groupAdmission() !== "self") {
      setAddError(t("groupProfile.addMemberNotAllowed"));
      setPickerOpen(false);
      return;
    }
    setAddError(null);
    const member: GroupMember = {
      deviceId: contact.deviceId,
      // 1187: dieser Name wird gespeichert und reist zu den anderen
      // Mitgliedern — nie die Geräte-Kennung, nie leer. Teilbare Fassung:
      // ohne meinen rein lokalen Spitznamen (732).
      displayName: resolvePeerName(contact.deviceId, contact.displayName),
      role: "member",
    };
    addGroupMember(groupId, member);
    setMembers(loadGroupMembers(groupId));
    onMemberAdded?.(member);
    setPickerOpen(false);
  }, [groupId, members, onMemberAdded, personRows, t]);

  // 2950f: people, not device rows — the same count as the circle's manage
  // sheet (`countPersons`): all my devices are me, a member's two devices one.
  const personCount = useMemo(() => countPersons(
    members.map((m) => m.deviceId),
    new Set([myDeviceId, ...getAccountRoster().map((d) => d.deviceId)]),
    buildPersonIndex({ provenOnly: false, claimsOk: "Gruppen-Profil: reine Anzeige der Mitglieder-Zahl \u2014 eine falsche Faltung ist \u00e4rgerlich, nicht gef\u00e4hrlich" }),
  ), [members, myDeviceId]);

  if (!meta) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg">
        <AppHeader
          title={t("groupProfile.notFound")}
          onBack={onBack}
          onOpenProfile={onOpenProfile}
          onOpenQRCode={onOpenQRCode}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
        />
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
          <UsersIcon size={48} className="text-fg-muted mb-3" aria-hidden="true" />
          <p className="text-sm text-fg-muted">{t("groupProfile.notFoundDesc")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg">
      {/* Der EINE globale Kopf (0.1.1) — kein Eigenbau: nur so wandern
          Kopf-Personalisierung (Zurück-Symbol, Profil-Größe, Hintergrundbild)
          und das Profil-Menü mit, und ein künftiger Kopf-Umbau greift auch hier. */}
      <AppHeader
        title={t("groupProfile.title")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_BODY_TOP}`}>
        {/* Group Avatar + Name */}
        <section className={`${SCREEN_EDGE} py-8 flex flex-col items-center text-center border-b border-line`}>
          {/* 2950s: picture and name — the same block as in „Gruppe verwalten". */}
          <GroupIdentityEditor groupId={groupId} canEdit={iAmOwner && !membershipEnded} onMetaUpdated={onMetaUpdated} />

          <p className="text-sm text-fg-muted mt-1">
            {t("groupProfile.memberCount", { count: personCount, n: personCount })}
          </p>

          {/* 0.1.78: the one sentence, once, at the very top — directly under
              the name and the member count, above the „Mitglieder" heading
              (draft „Kein-Mitglied-mehr-2020"). The state arrives while the
              person may already be here, so the region stands always and is
              empty otherwise (0.1.13). Damped line, no box, no colour
              (**P13**), no button. */}
          <LiveRegion tone="polite" className="mt-3">
            {membershipEnded && <p className="text-xs text-fg-muted">{membershipEndedSentence(t)}</p>}
          </LiveRegion>

          {/* Action-Buttons */}
          <div className="mt-6 flex items-center gap-3">
            <Button onClick={onStartChat} className="flex-col gap-1 p-3 rounded-2xl min-w-[72px] h-auto font-medium">
              <MessageCircle size={22} aria-hidden="true" />
              <span className="text-xs">{t("groupProfile.chat")}</span>
            </Button>
            {!membershipEnded && (<>
            <Button
              variant="secondary"
              onClick={() => setCallError(onStartCall("audio", setCallError))}
              disabled={hideCalls}
              aria-describedby={callError ? "gruppen-anruf-absage" : undefined}
              className="flex-col gap-1 p-3 rounded-2xl min-w-[72px] h-auto disabled:opacity-30 font-medium"
            >
              <Phone size={22} aria-hidden="true" />
              <span className="text-xs">{t("groupProfile.call")}</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => setCallError(onStartCall("video", setCallError))}
              disabled={hideCalls}
              aria-describedby={callError ? "gruppen-anruf-absage" : undefined}
              className="flex-col gap-1 p-3 rounded-2xl min-w-[72px] h-auto disabled:opacity-30 font-medium"
            >
              <Video size={22} aria-hidden="true" />
              <span className="text-xs">{t("groupProfile.video")}</span>
            </Button>
            </>)}
          </div>
          {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
          <InlineError id="gruppen-anruf-absage">{callError}</InlineError>
        </section>

        {/* Mitglieder */}
        <section className="px-4 py-4">
          <header className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wider">
              {t("groupProfile.members")}
            </h3>
            {iAmOwner && canAddMembers && (
              <Button
                variant="soft"
                size="sm"
                onClick={() => { setAddError(null); setPickerOpen(true); }}
                className="text-xs"
              >
                <UserPlus size={14} aria-hidden="true" />
                {t("groupProfile.addMember")}
              </Button>
            )}
          </header>
          {/* 2950f: the refusal stands under the button it came from; the region is always there (1745). */}
          <InlineError className="mb-2">{addError}</InlineError>
          {/* **P14**: Der Grund steht dort, wo es nicht ging. Diese Gruppe trägt
              eine Kennung der alten Sorte (ohne Gründer-Anker), und MEIN eigener
              Mitglieds-Eintrag darin nennt ein Gerät, das nicht mehr zum Konto
              gehört. Damit ist nicht bloß offen, ob die Gruppe mir gehört,
              sondern wer ich hier überhaupt bin — darum fehlen Umbenennen,
              Aufnehmen und Entfernen.

              Der Text verspricht deshalb NICHT, dass die Knöpfe zurückkommen
              (**P16**): dieselbe Lage entsteht auch in der Gruppe eines
              Kontakts, und dort bin ich nach dem Wiederverbinden Mitglied, nicht
              Gründerin. Zugesagt wird nur, was sicher stimmt — dass die Gruppe
              mich wiedererkennt. */}
          {ownerUnknown && (
            <NoticeBox
              tone="warning"
              className="mb-2"
            >
              {t("groupProfile.ownerUnknown")}
            </NoticeBox>
          )}
          <ul className="divide-y divide-line bg-surface rounded-xl overflow-hidden">
            {members.map((m) => {
              const isMe = m.deviceId === myDeviceId;
              return (
                <li
                  key={m.deviceId}
                  className="flex items-center gap-3 px-3 py-2.5 hover:bg-surface transition-colors"
                >
                  <button
                    onClick={() => { if (!isMe) setDetailMember(m); }}
                    disabled={isMe}
                    /* 1172e: `min-h-[44px]` ist das EAA-Tap-Ziel (R5). Die Hoehe
                       kam vorher allein vom 40-px-Avatar — die Zeile mass
                       334 × 40. Die Polsterung des `<li>` half nicht: sie
                       vergroessert die ZEILE, nicht den Knopf, und getroffen
                       werden muss der Knopf. */
                    className="flex items-center gap-3 flex-1 min-w-0 min-h-[44px] text-start disabled:cursor-default"
                  >
                    <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
                      {localImageSrc(m.avatar) ? (
                        <ImageWithFallback src={localImageSrc(m.avatar)} alt={memberLabel(m)} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-xs font-bold select-none">{getInitials(memberLabel(m))}</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-fg truncate flex items-center gap-1.5">
                        {memberLabel(m)}
                        {isMe && <span className="text-[10px] text-fg-muted">({t("groupProfile.you")})</span>}
                        {m.role === "owner" && <Crown size={12} className="text-warning" aria-hidden="true" />}
                      </p>
                      <p className="text-xs text-fg-muted truncate">
                        {t(m.role === "owner" ? "groupProfile.role.owner" : "groupProfile.role.member")}
                      </p>
                    </div>
                  </button>
                  {iAmOwner && !isMe && (
                    <Button
                      variant="soft"
                      tone="danger"
                      size="icon"
                      onClick={() => setRemoveConfirm(m)}
                      aria-label={t("groupProfile.removeMember")}
                      title={t("groupProfile.removeMember")}
                    >
                      <X size={16} aria-hidden="true" />
                    </Button>
                  )}
                </li>
              );
            })}
            {members.length === 0 && (
              <li className="px-4 py-6 text-center text-sm text-fg-muted">{t("groupProfile.noMembers")}</li>
            )}
          </ul>
        </section>

        {/* Owner-Aktionen */}
        {iAmOwner && (
          <section className="px-4 py-2">
            <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wider mb-2">
              {t("groupProfile.settings")}
            </h3>
            <div className="bg-surface rounded-xl overflow-hidden divide-y divide-line">
              {/* An/Aus ist der Schalter (0.1.4) in der Schalter-Zeile (0.1.17) —
                  das rohe Kästchen trug Systemfarben und ignorierte das
                  Erscheinungsbild. */}
              <SettingRow
                className="px-4 py-3"
                title={t("contactDetail.groupHideCalls")}
                description={t("contactDetail.groupHideCallsDesc")}
                checked={hideCalls}
                onChange={handleToggleHideCalls}
              />
            </div>
          </section>
        )}

        {/* Gruppe verlassen */}
        <section className="px-4 py-4">
          <Button variant="soft" tone="danger" block onClick={startLeave}>
            <LogOut size={16} aria-hidden="true" />
            {membershipEnded ? t("kreis.groupRemove") : t("groupProfile.leaveGroup")}
          </Button>
        </section>
      </div>

      {/* Add-Member Picker */}
      <AddMemberPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        existingIds={existingPeople}
        onPick={handleAddMember}
      />

      {/* 2950n: Nachfolge beim Austritt der Gründerin. */}
      <SuccessorPicker
        open={successorOpen}
        onClose={() => setSuccessorOpen(false)}
        groupId={groupId}
        myDeviceId={myDeviceId}
        onLeave={handleLeave}
      />

      {/* 1271c: Member-Detail-Sheet — zeigt Aregoland-ID + Aktionen. */}
      <MemberDetailSheet
        member={detailMember}
        onClose={() => setDetailMember(null)}
        onOpenChat={(m) => { setDetailMember(null); onOpenMember(m); }}
      />

      {/* Mitglied entfernen — zweistufig (0.1.8, 3276). */}
      <ConfirmDialog
        open={!!removeConfirm}
        onOpenChange={(open) => { if (!open) setRemoveConfirm(null); }}
        size="md"
        title={t("groupProfile.removeMemberTitle")}
        description={t("groupProfile.removeMemberDesc", { name: removeConfirm ? memberLabel(removeConfirm) : "" })}
        confirmLabel={t("groupProfile.removeMember")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        finalDescription={t("groupProfile.removeMemberFinal", { name: removeConfirm ? memberLabel(removeConfirm) : "" })}
        onConfirm={() => { if (removeConfirm) handleRemoveMember(removeConfirm); }}
      />

      {/* Gruppe verlassen — zweistufig (0.1.8, 3276). */}
      <ConfirmDialog
        open={leaveConfirm}
        onOpenChange={setLeaveConfirm}
        size="md"
        title={membershipEnded ? t("kreis.groupRemoveTitle", { name: meta.name }) : t("groupProfile.leaveGroupTitle")}
        description={<>
          {membershipEnded ? t("groupProfile.leaveGroupDescEnded") : t("groupProfile.leaveGroupDesc")}
          {/* 2754 (0.1.68, 11.26): my leaving is the one Sendung without a
              place — with it the group goes, and the row above the group list
              with it. So the dialog says it before the act: what the device
              does, nothing about the others, no deadline, no count. Not in the
              ended state: there nothing goes out. */}
          {!membershipEnded && <span className="block mt-2">{t("kreis.leaveStillSending")}</span>}
        </>}
        confirmLabel={membershipEnded ? t("kreis.groupRemove") : t("groupProfile.leaveGroup")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        finalDescription={t("kreis.groupGoneFinal", { name: meta.name })}
        onConfirm={() => handleLeave()}
      />
    </div>
  );
}

// ── Member-Detail-Sheet ───────────────────────────────────────────────────

interface MemberDetailSheetProps {
  member: GroupMember | null;
  onClose: () => void;
  onOpenChat: (member: GroupMember) => void;
}

function MemberDetailSheet({ member, onClose, onOpenChat }: MemberDetailSheetProps) {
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

// ── Add-Member-Picker ──────────────────────────────────────────────────────

interface AddMemberPickerProps {
  open: boolean;
  onClose: () => void;
  /** 2950f: asked per person (`samePerson`), not per device id. */
  existingIds: { has(deviceId: string): boolean };
  onPick: (contact: StoredContact) => void;
}

function AddMemberPicker({ open, onClose, existingIds, onPick }: AddMemberPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  // 2950f: one row per person (proof mode) — not one per device.
  const [contacts, setContacts] = useState<StoredContact[]>(() => contactPersonRows().rows);

  useEffect(() => {
    if (open) {
      setContacts(contactPersonRows().rows);
      setQuery("");
    }
  }, [open]);

  const candidates = useMemo(() => {
    const q = query.trim().toLocaleLowerCase(appLocale());
    return contacts
      .filter((c) => !existingIds.has(c.deviceId))
      // 2943: a blocked contact is not offered as a new member (card 4.60).
      .filter((c) => !isBlocked(c.deviceId))
      // 1187: gesucht wird über den ANGEZEIGTEN Namen — der gespeicherte
      // kann leer sein; die AL-ID ist zusätzlich tippbar.
      .filter((c) => !q
        || resolvePeerLabel(c.deviceId, c.displayName).toLocaleLowerCase(appLocale()).includes(q)
        || (c.alId ?? "").toLocaleLowerCase(appLocale()).includes(q));
  }, [contacts, query, existingIds]);

  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      size="lg"
      padding="none"
      className="max-h-[80vh] sm:max-h-[80vh] overflow-hidden flex flex-col"
    >
      <header className="px-4 py-3 flex items-center justify-between border-b border-line">
        <DialogTitle className="text-base font-bold">{t("groupProfile.addMember")}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} className="text-fg-muted" aria-label={t("common.close")}>
          <X size={20} aria-hidden="true" />
        </Button>
      </header>
      <div className="px-4 py-2 border-b border-line">
        {/* Such-Form des Eingabefelds (0.1.37) — Lupe und Leeren-Kreuz inklusive. */}
        <TextField
          form="search"
          value={query}
          onChange={setQuery}
          ariaLabel={t("groupProfile.searchContacts")}
          placeholder={t("groupProfile.searchContacts")}
          size="sm"
          autoFocus
        />
      </div>
      {/* Randbündig (0.1.50, Stufe 0) — Trennstrich bis an den Rand, Zeile trägt ihren Rand selbst. */}
      <ul className={`flex-1 overflow-y-auto divide-y divide-line ${FLUSH_EDGE}`}>
        {candidates.length === 0 && (
          <li className="px-4 py-8 text-center text-sm text-fg-muted">
            {contacts.length === 0
              ? t("groupProfile.noContacts")
              : t("groupProfile.noPickResults")}
          </li>
        )}
        {candidates.map((c) => {
          // 1187: ein Kontakt ohne gesetzten Namen stand hier als leere Zeile
          // (davor als rohe Geräte-Kennung). Ende der Kaskade: AL-ID, sonst
          // „Unbekannt".
          const name = resolvePeerLabel(c.deviceId, c.displayName);
          return (
            <li key={c.deviceId}>
              <button
                onClick={() => onPick(c)}
                className="w-full px-4 py-3 flex items-center gap-3 hover:bg-surface text-start transition-colors"
              >
                <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
                  <span className="text-xs font-bold select-none">{getInitials(name)}</span>
                </div>
                <p className="text-sm font-medium text-fg truncate flex-1">{name}</p>
                <UserPlus size={16} className="text-accent shrink-0" aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
    </AdaptiveSheet>
  );
}

// ── 2950n: Nachfolge-Auswahl beim Austritt der Gründerin ──────────────────

interface SuccessorPickerProps {
  open: boolean;
  onClose: () => void;
  groupId: string;
  myDeviceId: string;
  /** Leaves the group; with the signed chain, or without one after a failed signing. */
  onLeave: (ownerHandover?: GroupOwnerHandover[]) => void;
}

/**
 * The owner leaves while others stay (Aras 2950n „b"): she picks who takes the
 * group over. Preselected is the default successor — longest in the group,
 * adults first as far as this device knows (`defaultSuccessor`), so „just
 * confirm" IS the rule without a pick. The handover is signed on confirm; if
 * this device cannot sign it, the sheet says so and offers to leave without
 * one (the group then has no owner, as before) — never a silent fallback.
 * Same building blocks as the add-member picker (0.1: AdaptiveSheet, rows,
 * Button, InlineError).
 */
function SuccessorPicker({ open, onClose, groupId, myDeviceId, onLeave }: SuccessorPickerProps) {
  const { t } = useTranslation();
  const [candidates, setCandidates] = useState<GroupMember[]>([]);
  const [suggestedId, setSuggestedId] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // 3276: leaving asks twice (0.1.8) — the sheet's button opens the question,
  // only its stage 2 signs and leaves.
  const [askOpen, setAskOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAskOpen(false);
    const suggested = defaultSuccessor(groupId, myDeviceId)?.deviceId ?? null;
    setCandidates(successorCandidates(groupId, myDeviceId));
    setSuggestedId(suggested);
    setPickedId(suggested);
    setBusy(false);
    setFailed(false);
  }, [open, groupId, myDeviceId]);

  const handleConfirm = async () => {
    if (!pickedId || busy) return;
    setBusy(true);
    setFailed(false);
    const chain = await buildOwnerHandover(groupId, myDeviceId, pickedId).catch(() => null);
    if (!chain) {
      setBusy(false);
      setFailed(true);
      return;
    }
    onLeave(chain);
  };

  return (
    // delete-confirm-ok: „Ohne Übergabe verlassen" kommt erst nach dem zweistufigen Ja, wenn das Signieren scheiterte
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      size="lg"
      padding="none"
      className="max-h-[80vh] sm:max-h-[80vh] overflow-hidden flex flex-col"
    >
      <header className="px-4 py-3 flex items-center justify-between border-b border-line">
        <DialogTitle className="text-base font-bold">{t("groupProfile.successorTitle")}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} className="text-fg-muted" aria-label={t("common.close")}>
          <X size={20} aria-hidden="true" />
        </Button>
      </header>
      <div className="px-4 py-3 border-b border-line text-sm text-fg-muted space-y-2">
        <p>{t("groupProfile.successorDesc")}</p>
        <p>{t("groupProfile.successorHint")}</p>
      </div>
      <ul className={`flex-1 overflow-y-auto divide-y divide-line ${FLUSH_EDGE}`}>
        {candidates.map((m) => {
          const picked = m.deviceId === pickedId;
          return (
            <li key={m.deviceId}>
              <button
                onClick={() => { setPickedId(m.deviceId); setFailed(false); }}
                aria-pressed={picked}
                disabled={busy}
                className={`w-full px-4 py-3 min-h-[44px] flex items-center gap-3 text-start transition-colors ${picked ? "bg-accent-soft" : "hover:bg-surface"}`}
              >
                <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
                  {localImageSrc(m.avatar) ? (
                    <ImageWithFallback src={localImageSrc(m.avatar)} alt={memberLabel(m)} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-xs font-bold select-none">{getInitials(memberLabel(m))}</span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-fg truncate">{memberLabel(m)}</p>
                  {m.deviceId === suggestedId && (
                    <p className="text-xs text-fg-muted">{t("groupProfile.successorSuggested")}</p>
                  )}
                </div>
                {picked && <Check size={18} className="text-accent shrink-0" aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="px-4 py-3 border-t border-line space-y-2">
        <p className="text-xs text-fg-muted">{t("kreis.leaveStillSending")}</p>
        {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
        <InlineError>{failed ? t("groupProfile.successorFailed") : null}</InlineError>
        <Button variant="danger" block onClick={() => setAskOpen(true)} disabled={!pickedId || busy}>
          <LogOut size={16} aria-hidden="true" />
          {t("groupProfile.successorConfirm")}
        </Button>
        <ConfirmDialog
          open={askOpen}
          onOpenChange={setAskOpen}
          layer="stacked"
          title={t("groupProfile.leaveGroupTitle")}
          description={t("groupProfile.successorAskDesc", { name: candidates.filter((m) => m.deviceId === pickedId).map(memberLabel)[0] ?? "" })}
          confirmLabel={t("groupProfile.successorConfirm")}
          cancelLabel={t("common.cancel")}
          variant="delete"
          finalDescription={t("groupProfile.successorAskFinal")}
          finalLabel={t("groupProfile.successorConfirmYes")}
          onConfirm={() => void handleConfirm()}
        />
        {failed && (
          <Button variant="soft" tone="danger" block onClick={() => onLeave()}>
            {t("groupProfile.successorLeaveWithout")}
          </Button>
        )}
      </div>
    </AdaptiveSheet>
  );
}
