import { useCallback, useEffect, useMemo, useState } from "react";
import { showAppToast } from "@/app/lib/app-toast";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft, MessageCircle, Phone, Video, Pencil, Check, X, UserPlus,
  Users as UsersIcon, Crown, Shield, LogOut, Search, Trash2, Copy,
} from "lucide-react";
import {
  CenteredAlertDialog,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  AdaptiveSheet,
  DialogTitle,
} from "@/app/components/ui/AppDialog";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import {
  loadGroupMembers, loadGroupMeta, saveGroupMeta, addGroupMember,
  removeGroupMember, leaveGroup, isGroupOwner, subscribeGroupMembersChanged,
  type GroupMember, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { getGroupSettings, setGroupSettings } from "@/app/lib/menschen-groups";
import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import Button from "@/app/components/Button";

interface GroupProfileScreenProps {
  groupId: string;
  myDeviceId: string;
  onBack: () => void;
  onStartChat: () => void;
  onStartCall: (type: "audio" | "video") => void;
  /** Owner tappt auf ein Mitglied → 1:1-Chat dieses Mitglieds öffnen. */
  onOpenMember: (member: GroupMember) => void;
  /** Wird gerufen, nachdem die Gruppe verlassen wurde — App.tsx soll zurück zur Menschen-Liste. */
  onGroupLeft: () => void;
  /** Hook für „Mitglied hinzufügen / entfernen / Meta-Update" — App.tsx schickt die jeweiligen P2P-Events. */
  onMemberAdded?: (member: GroupMember) => void;
  onMemberRemoved?: (deviceId: string) => void;
  onMetaUpdated?: (meta: GroupMeta) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}

export default function GroupProfileScreen({
  groupId,
  myDeviceId,
  onBack,
  onStartChat,
  onStartCall,
  onOpenMember,
  onGroupLeft,
  onMemberAdded,
  onMemberRemoved,
  onMetaUpdated,
}: GroupProfileScreenProps) {
  const { t } = useTranslation();
  const [meta, setMeta] = useState<GroupMeta | null>(() => loadGroupMeta(groupId));
  const [members, setMembers] = useState<GroupMember[]>(() => loadGroupMembers(groupId));
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(meta?.name ?? "");
  const [hideCalls, setHideCalls] = useState<boolean>(() => getGroupSettings(groupId).hideCallButtons);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState<GroupMember | null>(null);
  const [leaveConfirm, setLeaveConfirm] = useState(false);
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
  const iAmOwner = isGroupOwner(groupId, myDeviceId);
  // 11.11: System-Gruppe (Safe-Space Kind + Verwalter) — Mitglieder folgen der
  // Verwalter-Beziehung; Umbenennen/Hinzufügen/Entfernen/Verlassen sind gesperrt.
  const isSystem = !!meta?.system;

  const handleSaveName = useCallback(() => {
    const trimmed = draftName.trim();
    if (!trimmed || !meta || trimmed === meta.name) {
      setEditingName(false);
      return;
    }
    const next: GroupMeta = { ...meta, name: trimmed };
    saveGroupMeta(next);
    setMeta(next);
    setEditingName(false);
    onMetaUpdated?.(next);
  }, [draftName, meta, onMetaUpdated]);

  const handleToggleHideCalls = useCallback(() => {
    const next = !hideCalls;
    setHideCalls(next);
    setGroupSettings(groupId, { hideCallButtons: next });
  }, [groupId, hideCalls]);

  const handleRemoveMember = useCallback((member: GroupMember) => {
    // Erst das „du bist raus"-Paket verschicken, solange das Mitglied noch in
    // der Liste steht — sonst baut der Sender den Empfänger-Kreis aus der schon
    // bereinigten Liste und genau der Entfernte bekommt die Nachricht NICHT.
    onMemberRemoved?.(member.deviceId);
    removeGroupMember(groupId, member.deviceId);
    setMembers(loadGroupMembers(groupId));
    setRemoveConfirm(null);
  }, [groupId, onMemberRemoved]);

  const handleLeave = useCallback(() => {
    onMemberRemoved?.(myDeviceId);
    leaveGroup(groupId);
    setLeaveConfirm(false);
    onGroupLeft();
  }, [groupId, myDeviceId, onGroupLeft, onMemberRemoved]);

  const handleAddMember = useCallback((contact: StoredContact) => {
    if (members.some((m) => m.deviceId === contact.deviceId)) {
      setPickerOpen(false);
      return;
    }
    const member: GroupMember = {
      deviceId: contact.deviceId,
      displayName: contact.displayName,
      role: "member",
    };
    addGroupMember(groupId, member);
    setMembers(loadGroupMembers(groupId));
    onMemberAdded?.(member);
    setPickerOpen(false);
  }, [groupId, members, onMemberAdded]);

  if (!meta) {
    return (
      <div className="flex flex-col h-full w-full bg-gray-900 text-white">
        <header className="px-4 py-3 flex items-center gap-2 bg-gray-900 border-b border-gray-800">
          <Button variant="ghost" size="icon" onClick={onBack} className="-ms-2 text-gray-400" aria-label={t("common.back")}>
            <ArrowLeft className="rtl-mirror" size={22} aria-hidden="true" />
          </Button>
          <h1 className="text-lg font-bold truncate">{t("groupProfile.notFound")}</h1>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
          <UsersIcon size={48} className="text-gray-700 mb-3" aria-hidden="true" />
          <p className="text-sm text-gray-400">{t("groupProfile.notFoundDesc")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white">
      {/* Header */}
      <header className="px-4 py-3 flex items-center gap-2 bg-gray-900 border-b border-gray-800 sticky top-0 z-10">
        <Button variant="ghost" size="icon" onClick={onBack} className="-ms-2 text-gray-400" aria-label={t("common.back")}>
          <ArrowLeft className="rtl-mirror" size={22} aria-hidden="true" />
        </Button>
        <h1 className="text-lg font-bold truncate flex-1">{t("groupProfile.title")}</h1>
      </header>

      <div className="flex-1 overflow-y-auto">
        {/* Group Avatar + Name */}
        <section className="px-6 py-8 flex flex-col items-center text-center border-b border-gray-800">
          <button
            onClick={() => showAppToast({ text: t("groupProfile.avatarSoon"), type: 'info', durationMs: 2400 })}
            className="relative group"
            title={t("groupProfile.avatarSoon")}
            aria-label={t("groupProfile.avatarSoon")}
          >
            <div className="w-28 h-28 rounded-full overflow-hidden bg-gradient-to-br from-purple-600 to-purple-400 flex items-center justify-center border-4 border-gray-900 shadow-xl">
              {meta.avatar ? (
                <ImageWithFallback src={meta.avatar} alt={meta.name} className="w-full h-full object-cover" />
              ) : (
                <span className="text-3xl font-bold select-none">{getInitials(meta.name)}</span>
              )}
            </div>
            <span className="absolute -bottom-1 -end-1 w-8 h-8 rounded-full bg-purple-600 border-2 border-gray-900 flex items-center justify-center">
              <UsersIcon size={16} aria-hidden="true" />
            </span>
          </button>

          {editingName ? (
            <div className="mt-4 flex items-center gap-2 w-full max-w-xs">
              <input aria-label={t('groupProfile.editNameAria')}
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveName();
                  if (e.key === "Escape") { setEditingName(false); setDraftName(meta.name); }
                }}
                maxLength={40}
                className="flex-1 bg-gray-800 border border-gray-700 focus:border-blue-500 outline-none rounded-lg px-3 py-2 text-base text-white text-center"
              />
              <Button onClick={handleSaveName} className="w-11 h-11 rounded-lg px-0" aria-label={t("common.save")}>
                <Check size={18} aria-hidden="true" />
              </Button>
              <Button variant="secondary" onClick={() => { setEditingName(false); setDraftName(meta.name); }} className="w-11 h-11 rounded-lg px-0" aria-label={t("common.cancel")}>
                <X size={18} aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <button
              onClick={() => { if (iAmOwner && !isSystem) { setDraftName(meta.name); setEditingName(true); } }}
              className={`mt-4 flex items-center gap-2 ${iAmOwner && !isSystem ? "hover:bg-white/5" : "cursor-default"} px-3 py-2 rounded-lg transition-colors`}
              disabled={!iAmOwner || isSystem}
            >
              <h2 className="text-2xl font-bold">{meta.name}</h2>
              {iAmOwner && !isSystem && <Pencil size={16} className="text-gray-400" aria-hidden="true" />}
            </button>
          )}

          <p className="text-sm text-gray-500 mt-1">
            {t("groupProfile.memberCount", { count: members.length, n: members.length })}
          </p>

          {/* Action-Buttons */}
          <div className="mt-6 flex items-center gap-3">
            <Button onClick={onStartChat} className="flex-col gap-1 p-3 rounded-2xl min-w-[72px] h-auto font-medium">
              <MessageCircle size={22} aria-hidden="true" />
              <span className="text-xs">{t("groupProfile.chat")}</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => onStartCall("audio")}
              disabled={hideCalls}
              className="flex-col gap-1 p-3 rounded-2xl min-w-[72px] h-auto disabled:opacity-30 font-medium"
              title={t("groupProfile.callSoonHint")}
            >
              <Phone size={22} aria-hidden="true" />
              <span className="text-xs">{t("groupProfile.call")}</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => onStartCall("video")}
              disabled={hideCalls}
              className="flex-col gap-1 p-3 rounded-2xl min-w-[72px] h-auto disabled:opacity-30 font-medium"
              title={t("groupProfile.callSoonHint")}
            >
              <Video size={22} aria-hidden="true" />
              <span className="text-xs">{t("groupProfile.video")}</span>
            </Button>
          </div>
          <p className="text-[11px] text-gray-500 mt-2 max-w-xs">{t("groupProfile.callSoonHint")}</p>
        </section>

        {/* 11.11: Safe-Space-Hinweis — Mitglieder folgen der Verwalter-Beziehung. */}
        {isSystem && (
          <section className="px-4 pt-4">
            <div className="bg-blue-900/10 border border-blue-500/20 rounded-xl p-3 flex items-start gap-2.5">
              <Shield size={18} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-xs text-blue-200/90 leading-relaxed">{t("groupProfile.safeSpaceInfo")}</p>
            </div>
          </section>
        )}

        {/* Mitglieder */}
        <section className="px-4 py-4">
          <header className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
              {t("groupProfile.members")}
            </h3>
            {iAmOwner && !isSystem && (
              <Button
                size="sm"
                onClick={() => setPickerOpen(true)}
                className="bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 hover:text-white text-xs"
              >
                <UserPlus size={14} aria-hidden="true" />
                {t("groupProfile.addMember")}
              </Button>
            )}
          </header>
          <ul className="divide-y divide-gray-800/60 bg-gray-800/40 rounded-xl overflow-hidden">
            {members.map((m) => {
              const isMe = m.deviceId === myDeviceId;
              const RoleIcon = m.role === "owner" ? Crown : m.role === "admin" ? Shield : null;
              return (
                <li
                  key={m.deviceId}
                  className="flex items-center gap-3 px-3 py-2.5 hover:bg-gray-800/60 transition-colors"
                >
                  <button
                    onClick={() => { if (!isMe) setDetailMember(m); }}
                    disabled={isMe}
                    className="flex items-center gap-3 flex-1 min-w-0 text-start disabled:cursor-default"
                  >
                    <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
                      {m.avatar ? (
                        <ImageWithFallback src={m.avatar} alt={m.displayName} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-xs font-bold select-none">{getInitials(m.displayName)}</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-white truncate flex items-center gap-1.5">
                        {m.displayName}
                        {isMe && <span className="text-[10px] text-gray-500">({t("groupProfile.you")})</span>}
                        {RoleIcon && <RoleIcon size={12} className={m.role === "owner" ? "text-yellow-400" : "text-blue-300"} />}
                      </p>
                      <p className="text-xs text-gray-500 truncate">
                        {t(`groupProfile.role.${m.role ?? "member"}`)}
                      </p>
                    </div>
                  </button>
                  {iAmOwner && !isMe && !isSystem && (
                    <button
                      onClick={() => setRemoveConfirm(m)}
                      className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-full transition-colors"
                      aria-label={t("groupProfile.removeMember")}
                      title={t("groupProfile.removeMember")}
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  )}
                </li>
              );
            })}
            {members.length === 0 && (
              <li className="px-4 py-6 text-center text-sm text-gray-500">{t("groupProfile.noMembers")}</li>
            )}
          </ul>
        </section>

        {/* Owner-Aktionen */}
        {iAmOwner && (
          <section className="px-4 py-2">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
              {t("groupProfile.settings")}
            </h3>
            <div className="bg-gray-800/40 rounded-xl overflow-hidden divide-y divide-gray-800/60">
              <label className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer hover:bg-gray-800/60 transition-colors">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-white">{t("contactDetail.groupHideCalls")}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{t("contactDetail.groupHideCallsDesc")}</p>
                </div>
                <input
                  type="checkbox"
                  checked={hideCalls}
                  onChange={handleToggleHideCalls}
                  className="w-5 h-5 accent-blue-500"
                />
              </label>
            </div>
          </section>
        )}

        {/* Gruppe verlassen — bei System-Gruppen gesperrt (Beziehung entscheidet). */}
        {!isSystem && (
        <section className="px-4 py-4">
          <button
            onClick={() => setLeaveConfirm(true)}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-xl text-sm font-medium transition-colors"
          >
            <LogOut size={16} aria-hidden="true" />
            {t("groupProfile.leaveGroup")}
          </button>
        </section>
        )}
      </div>

      {/* Add-Member Picker */}
      <AddMemberPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        existingIds={new Set(members.map((m) => m.deviceId))}
        onPick={handleAddMember}
      />

      {/* 1271c: Member-Detail-Sheet — zeigt Aregoland-ID + Aktionen. */}
      <MemberDetailSheet
        member={detailMember}
        onClose={() => setDetailMember(null)}
        onOpenChat={(m) => { setDetailMember(null); onOpenMember(m); }}
      />

      {/* Mitglied entfernen — Confirm */}
      <CenteredAlertDialog
        open={!!removeConfirm}
        onOpenChange={(open) => !open && setRemoveConfirm(null)}
        size="md"
      >
        <AlertDialogTitle className="text-lg font-bold">{t("groupProfile.removeMemberTitle")}</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-gray-400 mt-2">
          {t("groupProfile.removeMemberDesc", { name: removeConfirm?.displayName ?? "" })}
        </AlertDialogDescription>
        <div className="flex gap-2 mt-6">
          <AlertDialogCancel asChild>
            <Button variant="secondary" className="flex-1">
              {t("common.cancel")}
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="danger"
              onClick={() => removeConfirm && handleRemoveMember(removeConfirm)}
              className="flex-1"
            >
              <Trash2 size={16} aria-hidden="true" />
              {t("groupProfile.removeMember")}
            </Button>
          </AlertDialogAction>
        </div>
      </CenteredAlertDialog>

      {/* Gruppe verlassen — Confirm */}
      <CenteredAlertDialog open={leaveConfirm} onOpenChange={setLeaveConfirm} size="md">
        <AlertDialogTitle className="text-lg font-bold">{t("groupProfile.leaveGroupTitle")}</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-gray-400 mt-2">
          {t("groupProfile.leaveGroupDesc")}
        </AlertDialogDescription>
        <div className="flex gap-2 mt-6">
          <AlertDialogCancel asChild>
            <Button variant="secondary" className="flex-1">
              {t("common.cancel")}
            </Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button variant="danger" onClick={handleLeave} className="flex-1">
              <LogOut size={16} aria-hidden="true" />
              {t("groupProfile.leaveGroup")}
            </Button>
          </AlertDialogAction>
        </div>
      </CenteredAlertDialog>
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
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!member) setCopied(false);
  }, [member]);

  const open = member !== null;
  const RoleIcon = member?.role === "owner" ? Crown : member?.role === "admin" ? Shield : null;
  const roleLabel = t(`groupProfile.role.${member?.role ?? "member"}`);

  // 377: sichtbare Personen-Kennung ist die AL-ID, nicht die Geräte-ID. Sie kommt
  // aus dem lokalen Kontaktspeicher (Kontakt-/QR-Austausch, Aufgabe 359), per
  // Geräte-ID nachgeschlagen. Ist das Mitglied kein gespeicherter Kontakt oder
  // liegt keine AL-ID vor, zeigen wir keine ID statt der Geräte-ID.
  const memberAlId = useMemo(
    () => (member ? loadContacts().find((c) => c.deviceId === member.deviceId)?.alId : undefined),
    [member],
  );

  const handleCopy = () => {
    if (!memberAlId) return;
    navigator.clipboard?.writeText(memberAlId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <AdaptiveSheet open={open} onClose={onClose} size="md" padding="none">
      {member && (
        <>
          <header className="px-4 py-3 flex items-center justify-between border-b border-gray-700">
            <DialogTitle className="text-base font-bold">{t("groupProfile.memberTitle")}</DialogTitle>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="text-gray-400"
              aria-label={t("common.cancel")}
            >
              <X size={20} aria-hidden="true" />
            </Button>
          </header>

          <div className="px-6 py-6 flex flex-col items-center text-center">
            <div className="w-20 h-20 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center shadow-lg mb-3">
              {member.avatar ? (
                <ImageWithFallback src={member.avatar} alt={member.displayName} className="w-full h-full object-cover" />
              ) : (
                <span className="text-2xl font-bold select-none">{getInitials(member.displayName)}</span>
              )}
            </div>
            <h4 className="text-lg font-bold text-white flex items-center gap-2">
              {member.displayName}
              {RoleIcon && <RoleIcon size={16} className={member.role === "owner" ? "text-yellow-400" : "text-blue-300"} />}
            </h4>
            <p className="text-xs text-gray-500 mt-0.5">{roleLabel}</p>

            {/* 377: Aregoland-ID — die AL-ID des Mitglieds, nicht seine Geräte-ID.
                Nur sichtbar, wenn die AL-ID lokal vorliegt. */}
            {memberAlId && (
              <div className="w-full mt-5 bg-blue-900/10 border border-blue-500/20 rounded-xl p-3 flex flex-col items-center">
                <span className="text-blue-400 text-[10px] font-bold uppercase tracking-wider mb-1">
                  {t("groupProfile.aregolandId")}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-mono font-semibold tracking-wider text-white break-all">{memberAlId}</span>
                  <Button
                    variant="ghost"
                    onClick={handleCopy}
                    className="w-11 h-11 rounded-lg px-0 text-blue-400 hover:bg-blue-500/20"
                    title={t("profile.copyId")}
                    aria-label={t("profile.copyId")}
                  >
                    {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                  </Button>
                </div>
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
  existingIds: Set<string>;
  onPick: (contact: StoredContact) => void;
}

function AddMemberPicker({ open, onClose, existingIds, onPick }: AddMemberPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [contacts, setContacts] = useState<StoredContact[]>(() => loadContacts());

  useEffect(() => {
    if (open) {
      setContacts(loadContacts());
      setQuery("");
    }
  }, [open]);

  const candidates = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("de-DE");
    return contacts
      .filter((c) => !existingIds.has(c.deviceId))
      .filter((c) => !q || c.displayName.toLocaleLowerCase("de-DE").includes(q));
  }, [contacts, query, existingIds]);

  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      size="lg"
      padding="none"
      className="max-h-[80vh] sm:max-h-[80vh] overflow-hidden flex flex-col"
    >
      <header className="px-4 py-3 flex items-center justify-between border-b border-gray-700">
        <DialogTitle className="text-base font-bold">{t("groupProfile.addMember")}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} className="text-gray-400" aria-label={t("common.close")}>
          <X size={20} aria-hidden="true" />
        </Button>
      </header>
      <div className="px-4 py-2 border-b border-gray-700">
        <div className="relative">
          <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500" aria-hidden="true" />
          <input aria-label={t("groupProfile.searchContacts")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("groupProfile.searchContacts")}
            className="w-full ps-9 pe-3 py-2 text-sm bg-gray-800 border border-gray-700 focus:border-blue-500 outline-none rounded-xl"
            autoFocus
          />
        </div>
      </div>
      <ul className="flex-1 overflow-y-auto divide-y divide-gray-800/60">
        {candidates.length === 0 && (
          <li className="px-4 py-8 text-center text-sm text-gray-500">
            {contacts.length === 0
              ? t("groupProfile.noContacts")
              : t("groupProfile.noPickResults")}
          </li>
        )}
        {candidates.map((c) => (
          <li key={c.deviceId}>
            <button
              onClick={() => onPick(c)}
              className="w-full px-4 py-3 flex items-center gap-3 hover:bg-gray-800/60 text-start transition-colors"
            >
              <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
                <span className="text-xs font-bold select-none">{getInitials(c.displayName)}</span>
              </div>
              <p className="text-sm font-medium text-white truncate flex-1">{c.displayName}</p>
              <UserPlus size={16} className="text-blue-400 shrink-0" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </AdaptiveSheet>
  );
}
