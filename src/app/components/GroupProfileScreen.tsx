import { useCallback, useEffect, useMemo, useState } from "react";
import AppHeader, { FLUSH_EDGE, SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import InlineError from "./InlineError";
import { useTranslation } from "@/i18n/react";
import {
  MessageCircle, Phone, Video, Pencil, Check, X, UserPlus,
  Users as UsersIcon, Crown, Shield, LogOut, Trash2, Copy,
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
  removeGroupMember, subscribeGroupMembersChanged,
  type GroupMember, type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { groupOwnership, type GroupOwnership } from "@/app/lib/group-ownership";
import { getGroupSettings, setGroupSettings } from "@/app/lib/menschen-groups";
import { removeGroupForMe } from "@/app/lib/group-teardown";
import { membershipEndedSentence } from "@/app/lib/group-membership-ended";
import { useGroupMembershipEnded } from "@/app/hooks/use-group-membership-ended";
import LiveRegion from "./LiveRegion";
import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import { resolvePeerName, resolvePeerLabel } from "@/app/lib/app-helpers";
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
  // „Bild ändern folgt bald" — steht nach dem Tipp unter dem Bild und bleibt.
  const [avatarNote, setAvatarNote] = useState(false);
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
  // 11.11: System-Gruppe (Safe-Space Kind + Verwalter) — Mitglieder folgen der
  // Verwalter-Beziehung; Umbenennen/Hinzufügen/Entfernen/Verlassen sind gesperrt.
  const isSystem = !!meta?.system;
  // 0.1.78: taken out of this group. Call and video go, the one sentence stands
  // at the top of the members, and leaving becomes removing — there is nothing
  // left to leave, and nobody left to tell.
  const membershipEnded = useGroupMembershipEnded(groupId, myDeviceId);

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
  const handleLeave = useCallback(() => {
    removeGroupForMe(groupId, () => onMemberRemoved?.(myDeviceId));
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
  }, [groupId, members, onMemberAdded]);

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
          <button
            // Der Tipp bewirkt nichts — dann steht wenigstens da, warum, und
            // zwar an der Stelle, an der getippt wurde (**P14**,
            // `0 App Module.md` 0.1.56). Vorher war es ein Toast am oberen Rand.
            onClick={() => setAvatarNote(true)}
            className="relative group"
            title={t("groupProfile.avatarSoon")}
            aria-label={t("groupProfile.avatarSoon")}
            aria-describedby={avatarNote ? "gruppenbild-absage" : undefined}
          >
            <div className="w-28 h-28 rounded-full overflow-hidden bg-icon-violet-solid text-white flex items-center justify-center border-4 border-line shadow-xl">
              {meta.avatar ? (
                <ImageWithFallback src={meta.avatar} alt={meta.name} className="w-full h-full object-cover" />
              ) : (
                <span className="text-3xl font-bold select-none">{getInitials(meta.name)}</span>
              )}
            </div>
            <span className="absolute -bottom-1 -end-1 w-8 h-8 rounded-full bg-icon-violet-solid text-white border-2 border-line flex items-center justify-center">
              <UsersIcon size={16} aria-hidden="true" />
            </span>
          </button>
          {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
          <InlineError id="gruppenbild-absage" className="justify-center">{avatarNote ? t("groupProfile.avatarSoon") : null}</InlineError>

          {editingName ? (
            <div className="mt-4 flex items-center gap-2 w-full max-w-xs">
              <TextField
                autoFocus
                value={draftName}
                onChange={setDraftName}
                ariaLabel={t('groupProfile.editNameAria')}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSaveName();
                  if (e.key === "Escape") { setEditingName(false); setDraftName(meta.name); }
                }}
                maxLength={40}
                className="flex-1"
              />
              <Button size="icon" onClick={handleSaveName} aria-label={t("common.save")}>
                <Check size={18} aria-hidden="true" />
              </Button>
              <Button variant="secondary" size="icon" onClick={() => { setEditingName(false); setDraftName(meta.name); }} aria-label={t("common.cancel")}>
                <X size={18} aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <button
              onClick={() => { if (iAmOwner && !isSystem) { setDraftName(meta.name); setEditingName(true); } }}
              className={`mt-4 flex items-center gap-2 ${iAmOwner && !isSystem ? "hover:bg-fg/5" : "cursor-default"} px-3 py-2 rounded-lg transition-colors`}
              disabled={!iAmOwner || isSystem}
            >
              <h2 className="text-2xl font-bold">{meta.name}</h2>
              {iAmOwner && !isSystem && <Pencil size={16} className="text-fg-muted" aria-hidden="true" />}
            </button>
          )}

          <p className="text-sm text-fg-muted mt-1">
            {t("groupProfile.memberCount", { count: members.length, n: members.length })}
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

        {/* 11.11: Safe-Space-Hinweis — Mitglieder folgen der Verwalter-Beziehung. */}
        {isSystem && (
          <section className="px-4 pt-4">
            <div className="bg-accent-soft border border-accent/30 rounded-xl p-3 flex items-start gap-2.5">
              <Shield size={18} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-xs text-accent leading-relaxed">{t("groupProfile.safeSpaceInfo")}</p>
            </div>
          </section>
        )}

        {/* Mitglieder */}
        <section className="px-4 py-4">
          <header className="flex items-center justify-between mb-2">
            <h3 className="text-xs font-semibold text-fg-muted uppercase tracking-wider">
              {t("groupProfile.members")}
            </h3>
            {iAmOwner && !isSystem && (
              <Button
                variant="soft"
                size="sm"
                onClick={() => setPickerOpen(true)}
                className="text-xs"
              >
                <UserPlus size={14} aria-hidden="true" />
                {t("groupProfile.addMember")}
              </Button>
            )}
          </header>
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
          {ownerUnknown && !isSystem && (
            <NoticeBox
              tone="warning"
              icon={<UsersIcon size={16} aria-hidden="true" />}
              className="mb-2"
            >
              {t("groupProfile.ownerUnknown")}
            </NoticeBox>
          )}
          <ul className="divide-y divide-line bg-surface rounded-xl overflow-hidden">
            {members.map((m) => {
              const isMe = m.deviceId === myDeviceId;
              const RoleIcon = m.role === "owner" ? Crown : null;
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
                      {m.avatar ? (
                        <ImageWithFallback src={m.avatar} alt={m.displayName} className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-xs font-bold select-none">{getInitials(m.displayName)}</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-fg truncate flex items-center gap-1.5">
                        {m.displayName}
                        {isMe && <span className="text-[10px] text-fg-muted">({t("groupProfile.you")})</span>}
                        {RoleIcon && <RoleIcon size={12} className={m.role === "owner" ? "text-warning" : "text-accent"} />}
                      </p>
                      <p className="text-xs text-fg-muted truncate">
                        {t(`groupProfile.role.${m.role ?? "member"}`)}
                      </p>
                    </div>
                  </button>
                  {iAmOwner && !isMe && !isSystem && (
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

        {/* Gruppe verlassen — bei System-Gruppen gesperrt (Beziehung entscheidet). */}
        {!isSystem && (
        <section className="px-4 py-4">
          <Button variant="soft" tone="danger" block onClick={() => setLeaveConfirm(true)}>
            <LogOut size={16} aria-hidden="true" />
            {membershipEnded ? t("kreis.groupRemove") : t("groupProfile.leaveGroup")}
          </Button>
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
        <AlertDialogDescription className="text-sm text-fg-muted mt-2">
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
        <AlertDialogTitle className="text-lg font-bold">
          {membershipEnded ? t("kreis.groupRemoveTitle", { name: meta.name }) : t("groupProfile.leaveGroupTitle")}
        </AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted mt-2">
          {membershipEnded ? t("groupProfile.leaveGroupDescEnded") : t("groupProfile.leaveGroupDesc")}
          {/* 2754 (0.1.68, 11.26): my leaving is the one Sendung without a
              place — with it the group goes, and the row above the group list
              with it. So the dialog says it before the act: what the device
              does, nothing about the others, no deadline, no count. Not in the
              ended state: there nothing goes out. */}
          {!membershipEnded && <span className="block mt-2">{t("kreis.leaveStillSending")}</span>}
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
              {membershipEnded ? t("kreis.groupRemove") : t("groupProfile.leaveGroup")}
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
  const RoleIcon = member?.role === "owner" ? Crown : null;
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
              {member.avatar ? (
                <ImageWithFallback src={member.avatar} alt={member.displayName} className="w-full h-full object-cover" />
              ) : (
                <span className="text-2xl font-bold select-none">{getInitials(member.displayName)}</span>
              )}
            </div>
            <h4 className="text-lg font-bold text-fg flex items-center gap-2">
              {member.displayName}
              {RoleIcon && <RoleIcon size={16} className={member.role === "owner" ? "text-warning" : "text-accent"} />}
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
                    onClick={handleCopy}
                    className="w-11 h-11 rounded-lg px-0 text-accent hover:bg-accent-soft"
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
      // 1187: gesucht wird über den ANGEZEIGTEN Namen — der gespeicherte
      // kann leer sein; die AL-ID ist zusätzlich tippbar.
      .filter((c) => !q
        || resolvePeerLabel(c.deviceId, c.displayName).toLocaleLowerCase("de-DE").includes(q)
        || (c.alId ?? "").toLocaleLowerCase("de-DE").includes(q));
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
