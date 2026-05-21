import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft, MessageCircle, Phone, Video, Pencil, Check, X, UserPlus,
  Users as UsersIcon, Crown, Shield, LogOut, Search, Trash2, Copy,
} from "lucide-react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { ImageWithFallback } from "@/app/components/ImageWithFallback";
import {
  loadGroupMembers, loadGroupMeta, saveGroupMeta, addGroupMember,
  removeGroupMember, leaveGroup, isGroupOwner, subscribeGroupMembersChanged,
  type GroupMember, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { getGroupSettings, setGroupSettings } from "@/app/lib/menschen-groups";
import { loadContacts, type StoredContact } from "@/app/auth/contacts";

interface GroupProfileScreenProps {
  groupId: string;
  myAregolandId: string;
  onBack: () => void;
  onStartChat: () => void;
  onStartCall: (type: "audio" | "video") => void;
  /** Owner tappt auf ein Mitglied → 1:1-Chat dieses Mitglieds öffnen. */
  onOpenMember: (member: GroupMember) => void;
  /** Wird gerufen, nachdem die Gruppe verlassen wurde — App.tsx soll zurück zur Menschen-Liste. */
  onGroupLeft: () => void;
  /** Hook für „Mitglied hinzufügen / entfernen / Meta-Update" — App.tsx schickt die jeweiligen P2P-Events. */
  onMemberAdded?: (member: GroupMember) => void;
  onMemberRemoved?: (aregolandId: string) => void;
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
  myAregolandId,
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
  const [toast, setToast] = useState<string | null>(null);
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

  useEffect(() => {
    if (!toast) return;
    const handle = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(handle);
  }, [toast]);

  const owner = useMemo(() => members.find((m) => m.role === "owner"), [members]);
  const iAmOwner = isGroupOwner(groupId, myAregolandId);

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
    removeGroupMember(groupId, member.aregolandId);
    setMembers(loadGroupMembers(groupId));
    onMemberRemoved?.(member.aregolandId);
    setRemoveConfirm(null);
  }, [groupId, onMemberRemoved]);

  const handleLeave = useCallback(() => {
    onMemberRemoved?.(myAregolandId);
    leaveGroup(groupId);
    setLeaveConfirm(false);
    onGroupLeft();
  }, [groupId, myAregolandId, onGroupLeft, onMemberRemoved]);

  const handleAddMember = useCallback((contact: StoredContact) => {
    if (members.some((m) => m.aregolandId === contact.aregolandId)) {
      setPickerOpen(false);
      return;
    }
    const member: GroupMember = {
      aregolandId: contact.aregolandId,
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
      <div className="flex flex-col h-screen w-full bg-gray-900 text-white">
        <header className="px-4 py-3 flex items-center gap-2 bg-gray-900 border-b border-gray-800">
          <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full">
            <ArrowLeft size={22} />
          </button>
          <h1 className="text-lg font-bold truncate">{t("groupProfile.notFound")}</h1>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
          <UsersIcon size={48} className="text-gray-700 mb-3" />
          <p className="text-sm text-gray-400">{t("groupProfile.notFoundDesc")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full bg-gray-900 text-white">
      {/* Header */}
      <header className="px-4 py-3 flex items-center gap-2 bg-gray-900 border-b border-gray-800 sticky top-0 z-10">
        <button onClick={onBack} className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full">
          <ArrowLeft size={22} />
        </button>
        <h1 className="text-lg font-bold truncate flex-1">{t("groupProfile.title")}</h1>
      </header>

      <div className="flex-1 overflow-y-auto">
        {/* Group Avatar + Name */}
        <section className="px-6 py-8 flex flex-col items-center text-center border-b border-gray-800">
          <button
            onClick={() => setToast(t("groupProfile.avatarSoon"))}
            className="relative group"
            title={t("groupProfile.avatarSoon")}
          >
            <div className="w-28 h-28 rounded-full overflow-hidden bg-gradient-to-br from-purple-600 to-purple-400 flex items-center justify-center border-4 border-gray-900 shadow-xl">
              {meta.avatar ? (
                <ImageWithFallback src={meta.avatar} alt={meta.name} className="w-full h-full object-cover" />
              ) : (
                <span className="text-3xl font-bold select-none">{getInitials(meta.name)}</span>
              )}
            </div>
            <span className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-purple-600 border-2 border-gray-900 flex items-center justify-center">
              <UsersIcon size={16} />
            </span>
          </button>

          {editingName ? (
            <div className="mt-4 flex items-center gap-2 w-full max-w-xs">
              <input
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
              <button onClick={handleSaveName} className="p-2 bg-blue-600 hover:bg-blue-500 rounded-lg" aria-label={t("common.save")}>
                <Check size={18} />
              </button>
              <button onClick={() => { setEditingName(false); setDraftName(meta.name); }} className="p-2 bg-gray-800 hover:bg-gray-700 rounded-lg" aria-label={t("common.cancel")}>
                <X size={18} />
              </button>
            </div>
          ) : (
            <button
              onClick={() => { if (iAmOwner) { setDraftName(meta.name); setEditingName(true); } }}
              className={`mt-4 flex items-center gap-2 ${iAmOwner ? "hover:bg-white/5" : "cursor-default"} px-3 py-2 rounded-lg transition-colors`}
              disabled={!iAmOwner}
            >
              <h2 className="text-2xl font-bold">{meta.name}</h2>
              {iAmOwner && <Pencil size={16} className="text-gray-400" />}
            </button>
          )}

          <p className="text-sm text-gray-500 mt-1">
            {t("groupProfile.memberCount", { n: members.length })}
          </p>

          {/* Action-Buttons */}
          <div className="mt-6 flex items-center gap-3">
            <button
              onClick={onStartChat}
              className="flex flex-col items-center gap-1 p-3 bg-blue-600 hover:bg-blue-500 rounded-2xl min-w-[72px]"
            >
              <MessageCircle size={22} />
              <span className="text-xs font-medium">{t("groupProfile.chat")}</span>
            </button>
            <button
              onClick={() => onStartCall("audio")}
              disabled={hideCalls}
              className="flex flex-col items-center gap-1 p-3 bg-gray-800 hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed rounded-2xl min-w-[72px]"
              title={t("groupProfile.callSoonHint")}
            >
              <Phone size={22} />
              <span className="text-xs font-medium">{t("groupProfile.call")}</span>
            </button>
            <button
              onClick={() => onStartCall("video")}
              disabled={hideCalls}
              className="flex flex-col items-center gap-1 p-3 bg-gray-800 hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed rounded-2xl min-w-[72px]"
              title={t("groupProfile.callSoonHint")}
            >
              <Video size={22} />
              <span className="text-xs font-medium">{t("groupProfile.video")}</span>
            </button>
          </div>
          <p className="text-[11px] text-gray-500 mt-2 max-w-xs">{t("groupProfile.callSoonHint")}</p>
        </section>

        {/* Mitglieder */}
        <section className="px-4 py-4">
          <header className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
              {t("groupProfile.members")}
            </h3>
            {iAmOwner && (
              <button
                onClick={() => setPickerOpen(true)}
                className="flex items-center gap-1 px-3 py-1.5 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 hover:text-white rounded-lg text-xs font-medium transition-colors"
              >
                <UserPlus size={14} />
                {t("groupProfile.addMember")}
              </button>
            )}
          </header>
          <ul className="divide-y divide-gray-800/60 bg-gray-800/40 rounded-xl overflow-hidden">
            {members.map((m) => {
              const isMe = m.aregolandId === myAregolandId;
              const RoleIcon = m.role === "owner" ? Crown : m.role === "admin" ? Shield : null;
              return (
                <li
                  key={m.aregolandId}
                  className="flex items-center gap-3 px-3 py-2.5 hover:bg-gray-800/60 transition-colors"
                >
                  <button
                    onClick={() => { if (!isMe) setDetailMember(m); }}
                    disabled={isMe}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left disabled:cursor-default"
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
                  {iAmOwner && !isMe && (
                    <button
                      onClick={() => setRemoveConfirm(m)}
                      className="p-2 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded-full transition-colors"
                      aria-label={t("groupProfile.removeMember")}
                      title={t("groupProfile.removeMember")}
                    >
                      <X size={16} />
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

        {/* Gruppe verlassen */}
        <section className="px-4 py-4">
          <button
            onClick={() => setLeaveConfirm(true)}
            className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-xl text-sm font-medium transition-colors"
          >
            <LogOut size={16} />
            {t("groupProfile.leaveGroup")}
          </button>
        </section>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-gray-800 text-white text-sm px-4 py-2 rounded-full shadow-xl border border-gray-700 z-50">
          {toast}
        </div>
      )}

      {/* Add-Member Picker */}
      <AddMemberPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        existingIds={new Set(members.map((m) => m.aregolandId))}
        onPick={handleAddMember}
      />

      {/* 1271c: Member-Detail-Sheet — zeigt Aregoland-ID + Aktionen. */}
      <MemberDetailSheet
        member={detailMember}
        onClose={() => setDetailMember(null)}
        onOpenChat={(m) => { setDetailMember(null); onOpenMember(m); }}
      />

      {/* Mitglied entfernen — Confirm */}
      <AlertDialog.Root open={!!removeConfirm} onOpenChange={(open) => !open && setRemoveConfirm(null)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="bg-black/60 backdrop-blur-sm fixed inset-0 z-50" />
          <AlertDialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[90vw] max-w-md bg-gray-900 border border-gray-800 rounded-2xl p-6 z-50">
            <AlertDialog.Title className="text-lg font-bold">{t("groupProfile.removeMemberTitle")}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-gray-400 mt-2">
              {t("groupProfile.removeMemberDesc", { name: removeConfirm?.displayName ?? "" })}
            </AlertDialog.Description>
            <div className="flex gap-2 mt-6">
              <AlertDialog.Cancel className="flex-1 py-2.5 bg-gray-800 hover:bg-gray-700 text-white rounded-xl font-medium">
                {t("common.cancel")}
              </AlertDialog.Cancel>
              <AlertDialog.Action
                onClick={() => removeConfirm && handleRemoveMember(removeConfirm)}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white rounded-xl font-medium flex items-center justify-center gap-2"
              >
                <Trash2 size={16} />
                {t("groupProfile.removeMember")}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>

      {/* Gruppe verlassen — Confirm */}
      <AlertDialog.Root open={leaveConfirm} onOpenChange={setLeaveConfirm}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="bg-black/60 backdrop-blur-sm fixed inset-0 z-50" />
          <AlertDialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[90vw] max-w-md bg-gray-900 border border-gray-800 rounded-2xl p-6 z-50">
            <AlertDialog.Title className="text-lg font-bold">{t("groupProfile.leaveGroupTitle")}</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-gray-400 mt-2">
              {t("groupProfile.leaveGroupDesc")}
            </AlertDialog.Description>
            <div className="flex gap-2 mt-6">
              <AlertDialog.Cancel className="flex-1 py-2.5 bg-gray-800 hover:bg-gray-700 text-white rounded-xl font-medium">
                {t("common.cancel")}
              </AlertDialog.Cancel>
              <AlertDialog.Action
                onClick={handleLeave}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 text-white rounded-xl font-medium flex items-center justify-center gap-2"
              >
                <LogOut size={16} />
                {t("groupProfile.leaveGroup")}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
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

  if (!member) return null;

  const RoleIcon = member.role === "owner" ? Crown : member.role === "admin" ? Shield : null;
  const roleLabel = t(`groupProfile.role.${member.role ?? "member"}`);

  const handleCopy = () => {
    navigator.clipboard?.writeText(member.aregolandId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t("groupProfile.memberTitle")}
    >
      <div
        className="w-full sm:w-[420px] bg-gray-900 border border-gray-800 rounded-t-2xl sm:rounded-2xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="px-4 py-3 flex items-center justify-between border-b border-gray-800">
          <h3 className="text-base font-bold">{t("groupProfile.memberTitle")}</h3>
          <button
            onClick={onClose}
            className="p-1.5 text-gray-400 hover:text-white hover:bg-white/10 rounded-full focus-visible:ring-2 focus-visible:ring-blue-500 outline-none"
            aria-label={t("common.cancel")}
          >
            <X size={20} />
          </button>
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

          {/* Aregoland-ID */}
          <div className="w-full mt-5 bg-blue-900/10 border border-blue-500/20 rounded-xl p-3 flex flex-col items-center">
            <span className="text-blue-400 text-[10px] font-bold uppercase tracking-wider mb-1">
              {t("groupProfile.aregolandId")}
            </span>
            <div className="flex items-center gap-2">
              <span className="text-sm font-mono font-semibold tracking-wider text-white break-all">{member.aregolandId}</span>
              <button
                onClick={handleCopy}
                className="p-1.5 text-blue-400 hover:text-white hover:bg-blue-500/20 rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 outline-none"
                title={t("profile.copyId")}
                aria-label={t("profile.copyId")}
              >
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </button>
            </div>
          </div>

          <button
            onClick={() => onOpenChat(member)}
            className="w-full mt-5 py-3 px-4 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-medium flex items-center justify-center gap-2 transition-colors focus-visible:ring-2 focus-visible:ring-blue-300 outline-none"
          >
            <MessageCircle size={18} />
            {t("groupProfile.openChatBtn")}
          </button>
        </div>
      </div>
    </div>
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
      .filter((c) => !existingIds.has(c.aregolandId))
      .filter((c) => !q || c.displayName.toLocaleLowerCase("de-DE").includes(q));
  }, [contacts, query, existingIds]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center" onClick={onClose}>
      <div
        className="w-full sm:w-[480px] max-h-[80vh] bg-gray-900 border border-gray-800 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="px-4 py-3 flex items-center justify-between border-b border-gray-800">
          <h3 className="text-base font-bold">{t("groupProfile.addMember")}</h3>
          <button onClick={onClose} className="p-1.5 text-gray-400 hover:text-white hover:bg-white/10 rounded-full">
            <X size={20} />
          </button>
        </header>
        <div className="px-4 py-2 border-b border-gray-800">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("groupProfile.searchContacts")}
              className="w-full pl-9 pr-3 py-2 text-sm bg-gray-800 border border-gray-700 focus:border-blue-500 outline-none rounded-xl"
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
            <li key={c.aregolandId}>
              <button
                onClick={() => onPick(c)}
                className="w-full px-4 py-3 flex items-center gap-3 hover:bg-gray-800/60 text-left transition-colors"
              >
                <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-blue-600 to-blue-400 flex items-center justify-center">
                  <span className="text-xs font-bold select-none">{getInitials(c.displayName)}</span>
                </div>
                <p className="text-sm font-medium text-white truncate flex-1">{c.displayName}</p>
                <UserPlus size={16} className="text-blue-400 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
