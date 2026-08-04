import { useCallback, useEffect, useMemo, useState } from "react";
import { Baby, Check, HeartHandshake, Pencil, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import type { UserIdentity } from "@/app/auth/identity";
import ActionRow from "../ActionRow";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import RadioCardGroup from "../RadioCardGroup";
import SettingsCard from "../SettingsCard";
import {
  AdaptiveSheet,
  CenteredDialog,
  CenteredAlertDialog,
  DialogTitle,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "../ui/AppDialog";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadLinkedChildren, getChildDisplayName } from "@/app/lib/guardian-children";
import { getFamilyRound } from "@/app/lib/family-round";
import { resolveSenderDisplayName } from "@/app/lib/app-helpers";
import { buildPersonIndex } from "@/app/lib/person-identity";
import {
  familyGroupsOwnedBy,
  childrenAwaitingPlacement,
  createFamilyGroup,
  addFamilyGroupMember,
  removeFamilyGroupMember,
  renameFamilyGroup,
  deleteFamilyGroup,
  FAMILY_GROUP_EVENT,
  type FamilyGroup,
} from "@/app/lib/family-group";
import TextField from "../TextField";

type T = (key: string, opts?: Record<string, unknown>) => string;

const NEW_FAMILY = "__new__";

/**
 * Familien-Gruppen-Verwaltung (11.16): der Verwalter (Ersteller) ordnet ein neu
 * aufgenommenes Kind einer Familie zu („zusammen oder separat") und verwaltet
 * seine Familien — Kind/Verwalter einfügen oder entfernen, umbenennen, auflösen.
 * Änderungen wirken direkt aufs Familien-Momente-Publikum (11.15): jede Änderung
 * wird an die Mitglieder-Geräte verteilt (bei Entfernung auch an den Entfernten,
 * der die Gruppe dann fallen lässt).
 */
export default function FamilyGroupsManager({ identity, t }: { identity: UserIdentity; t: T }) {
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    window.addEventListener(FAMILY_GROUP_EVENT, bump);
    window.addEventListener("aregoland-linked-children-updated", bump);
    window.addEventListener("aregoland-family-round-changed", bump);
    return () => {
      window.removeEventListener(FAMILY_GROUP_EVENT, bump);
      window.removeEventListener("aregoland-linked-children-updated", bump);
      window.removeEventListener("aregoland-family-round-changed", bump);
    };
  }, [bump]);

  const myDeviceIds = useMemo(
    () => [identity.deviceId, ...getAccountRoster().map((d) => d.deviceId)],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [identity.deviceId, version],
  );
  const linkedChildren = useMemo(() => loadLinkedChildren(), [version]);
  const groups = useMemo(
    () => familyGroupsOwnedBy(myDeviceIds).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)),
    [myDeviceIds, version],
  );
  const awaiting = useMemo(
    () => childrenAwaitingPlacement(linkedChildren.map((c) => c.childId), myDeviceIds),
    [linkedChildren, myDeviceIds, version],
  );

  // ── Namen ──────────────────────────────────────────────────────────────────
  const personName = useCallback(
    (id: string): string => {
      if (myDeviceIds.includes(id)) return t("familyGroups.you");
      const n = resolveSenderDisplayName(id);
      return n !== id ? n : t("familyGroups.guardianFallback");
    },
    [myDeviceIds, t],
  );
  const groupLabel = useCallback(
    (g: FamilyGroup): string => {
      const name = g.name?.trim();
      if (name) return name;
      const firstChild = g.members.find((m) => m.role === "child");
      return firstChild
        ? t("familyGroups.defaultName", { name: getChildDisplayName(firstChild.deviceId) })
        : t("familyGroups.unnamed");
    },
    [t],
  );

  // ── Verteilung an die Mitglieder (bei Entfernung auch an den Entfernten) ─────
  const broadcast = useCallback(
    (group: FamilyGroup, extraTargets: string[] = []) => {
      const index = buildPersonIndex();
      const targets = new Set<string>();
      for (const m of group.members) {
        targets.add(m.deviceId);
        for (const d of index.devicesOf(m.deviceId)) targets.add(d.deviceId);
      }
      for (const id of extraTargets) {
        targets.add(id);
        for (const d of index.devicesOf(id)) targets.add(d.deviceId);
      }
      targets.delete(identity.deviceId);
      if (targets.size === 0) return;
      window.dispatchEvent(
        new CustomEvent("aregoland-send-family-group", {
          detail: { group, targetDeviceIds: Array.from(targets) },
        }),
      );
    },
    [identity.deviceId],
  );

  // ── Aktionen ────────────────────────────────────────────────────────────────
  const placeChild = (childId: string, target: string) => {
    if (target === NEW_FAMILY) {
      const g = createFamilyGroup({ creatorId: identity.deviceId, members: [{ deviceId: childId, role: "child" }] });
      broadcast(g);
    } else {
      const g = addFamilyGroupMember(target, { deviceId: childId, role: "child" });
      if (g) broadcast(g);
    }
  };
  const addMember = (groupId: string, deviceId: string, role: "child" | "guardian") => {
    const g = addFamilyGroupMember(groupId, { deviceId, role });
    if (g) broadcast(g);
  };
  const removeMember = (group: FamilyGroup, deviceId: string) => {
    const g = removeFamilyGroupMember(group.id, deviceId);
    if (g) broadcast(g, [deviceId]); // Entfernten mit-benachrichtigen → er lässt die Gruppe fallen
  };
  const rename = (groupId: string, name: string) => {
    const g = renameFamilyGroup(groupId, name.trim());
    if (g) broadcast(g);
  };
  const dissolve = (group: FamilyGroup) => {
    // Nur an die FREMDEN Mitglieder eine kinderlose Fassung schicken (sie lassen die
    // Gruppe fallen); die eigenen Geräte räumt die Lösch-Notiz (syncRemove) auf.
    const former = group.members.map((m) => m.deviceId).filter((id) => !myDeviceIds.includes(id));
    const tombstone: FamilyGroup = {
      ...group,
      members: group.members.filter((m) => myDeviceIds.includes(m.deviceId)),
      updatedAt: new Date().toISOString(),
    };
    if (former.length > 0) {
      const index = buildPersonIndex();
      const targets = new Set<string>();
      for (const id of former) {
        targets.add(id);
        for (const d of index.devicesOf(id)) targets.add(d.deviceId);
      }
      targets.delete(identity.deviceId);
      if (targets.size > 0) {
        window.dispatchEvent(
          new CustomEvent("aregoland-send-family-group", {
            detail: { group: tombstone, targetDeviceIds: Array.from(targets) },
          }),
        );
      }
    }
    deleteFamilyGroup(group.id);
  };

  // ── Dialog-/Sheet-Zustände ──────────────────────────────────────────────────
  const [placeChoice, setPlaceChoice] = useState<Record<string, string>>({});
  const [childPicker, setChildPicker] = useState<FamilyGroup | null>(null);
  const [guardianPicker, setGuardianPicker] = useState<FamilyGroup | null>(null);
  const [renameTarget, setRenameTarget] = useState<FamilyGroup | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [removeTarget, setRemoveTarget] = useState<{ group: FamilyGroup; deviceId: string; name: string } | null>(null);
  const [dissolveTarget, setDissolveTarget] = useState<FamilyGroup | null>(null);

  const placementOptions = useMemo(
    () => [
      ...groups.map((g) => ({ value: g.id, label: groupLabel(g), icon: <HeartHandshake size={18} aria-hidden="true" /> })),
      { value: NEW_FAMILY, label: t("familyGroups.newFamily"), icon: <Baby size={18} aria-hidden="true" /> },
    ],
    [groups, groupLabel, t],
  );

  // Kandidaten für „+ Kind": eigene verknüpfte Kinder, die noch nicht in der Gruppe sind.
  const childCandidates = (g: FamilyGroup) => {
    const inGroup = new Set(g.members.map((m) => m.deviceId));
    return linkedChildren.filter((c) => !inGroup.has(c.childId));
  };
  // Kandidaten für „+ Verwalter": die Mit-Verwalter der Kinder dieser Gruppe (vom Kind
  // gesendete Verwalter-Liste), ohne mich und ohne schon vorhandene Mitglieder.
  const guardianCandidates = (g: FamilyGroup) => {
    const inGroup = new Set(g.members.map((m) => m.deviceId));
    const ids = new Set<string>();
    for (const m of g.members) {
      if (m.role !== "child") continue;
      for (const gid of getFamilyRound(m.deviceId)?.guardianIds ?? []) {
        if (!myDeviceIds.includes(gid) && !inGroup.has(gid)) ids.add(gid);
      }
    }
    return Array.from(ids);
  };

  return (
    <div className="p-3 space-y-3">
      <p className="text-xs text-fg-muted">{t("familyGroups.intro")}</p>

      {/* Aufnahme-Abfrage: neu verknüpfte Kinder ohne Familie einordnen (11.16). */}
      {awaiting.map((childId) => {
        const value = placeChoice[childId] ?? NEW_FAMILY;
        return (
          <NoticeBox key={childId} tone="accent" icon={<Baby size={18} aria-hidden="true" />}>
            <p className="text-sm font-medium text-fg mb-1">
              {t("familyGroups.placeTitle", { name: getChildDisplayName(childId) })}
            </p>
            <p className="text-xs text-fg-muted mb-2">{t("familyGroups.placeHint")}</p>
            <RadioCardGroup
              ariaLabel={t("familyGroups.placeAria", { name: getChildDisplayName(childId) })}
              value={value}
              onChange={(v) => setPlaceChoice((prev) => ({ ...prev, [childId]: v }))}
              options={placementOptions}
              className="mb-2"
            />
            <Button
              size="sm"
              onClick={() => {
                placeChild(childId, value);
                setPlaceChoice((prev) => {
                  const next = { ...prev };
                  delete next[childId];
                  return next;
                });
              }}
            >
              {t("familyGroups.placeConfirm")}
            </Button>
          </NoticeBox>
        );
      })}

      {/* Familien-Liste (Ersteller verwaltet). */}
      {groups.length === 0 && awaiting.length === 0 ? (
        <NoticeBox tone="info">{t("familyGroups.empty")}</NoticeBox>
      ) : (
        groups.map((g) => {
          const children = g.members.filter((m) => m.role === "child");
          const guardians = g.members.filter((m) => m.role === "guardian");
          return (
            <SettingsCard key={g.id} padding="md" className="space-y-2">
              <div className="flex items-center gap-2">
                <HeartHandshake size={16} className="text-icon-pink shrink-0" aria-hidden="true" />
                <span className="font-medium text-sm text-fg flex-1 truncate">{groupLabel(g)}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("familyGroups.renameAria", { name: groupLabel(g) })}
                  onClick={() => {
                    setRenameDraft(g.name ?? "");
                    setRenameTarget(g);
                  }}
                >
                  <Pencil size={16} aria-hidden="true" />
                </Button>
              </div>

              {children.length === 0 && (
                <p className="text-xs text-fg-muted">{t("familyGroups.noChildrenYet")}</p>
              )}
              <div className="divide-y divide-line">
                {children.map((m) => (
                  <ActionRow
                    key={m.deviceId}
                    icon={<Baby size={16} aria-hidden="true" />}
                    iconTone="accent"
                    title={getChildDisplayName(m.deviceId)}
                    subtitle={t("familyGroups.roleChild")}
                    actionLabel={t("familyGroups.remove")}
                    actionAriaLabel={t("familyGroups.removeAria", { name: getChildDisplayName(m.deviceId) })}
                    actionVariant="danger"
                    onAction={() =>
                      setRemoveTarget({ group: g, deviceId: m.deviceId, name: getChildDisplayName(m.deviceId) })
                    }
                  />
                ))}
                {guardians.map((m) => {
                  const isMe = myDeviceIds.includes(m.deviceId);
                  return (
                    <ActionRow
                      key={m.deviceId}
                      icon={<ShieldCheck size={16} aria-hidden="true" />}
                      title={personName(m.deviceId)}
                      subtitle={isMe ? t("familyGroups.roleGuardianOwner") : t("familyGroups.roleGuardian")}
                      actionLabel={t("familyGroups.remove")}
                      actionAriaLabel={t("familyGroups.removeAria", { name: personName(m.deviceId) })}
                      actionVariant="danger"
                      // Der Ersteller (mein Konto) entfernt sich nicht selbst — dafür „auflösen".
                      disabled={isMe}
                      disabledHint={isMe ? t("familyGroups.ownerCannotLeave") : undefined}
                      onAction={() =>
                        setRemoveTarget({ group: g, deviceId: m.deviceId, name: personName(m.deviceId) })
                      }
                    />
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setChildPicker(g)}
                  disabled={childCandidates(g).length === 0}
                >
                  <UserPlus size={14} aria-hidden="true" /> {t("familyGroups.addChild")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setGuardianPicker(g)}
                  disabled={guardianCandidates(g).length === 0}
                >
                  <ShieldCheck size={14} aria-hidden="true" /> {t("familyGroups.addGuardian")}
                </Button>
              </div>

              <ActionRow
                icon={<Trash2 size={16} aria-hidden="true" />}
                iconTone="danger"
                title={t("familyGroups.dissolveTitle")}
                subtitle={t("familyGroups.dissolveRowHint")}
                actionLabel={t("familyGroups.dissolveAction")}
                actionAriaLabel={t("familyGroups.dissolveAria", { name: groupLabel(g) })}
                actionVariant="danger"
                onAction={() => setDissolveTarget(g)}
              />
            </SettingsCard>
          );
        })
      )}

      {/* „+ Kind"-Auswahl. */}
      {childPicker && (
        <AdaptiveSheet open onClose={() => setChildPicker(null)} ariaLabel={t("familyGroups.addChild")} padding="none">
          <DialogTitle className="text-base font-semibold text-fg px-4 pt-4">{t("familyGroups.addChild")}</DialogTitle>
          <div className="p-2">
            {childCandidates(childPicker).length === 0 ? (
              <p className="p-4 text-sm text-fg-muted">{t("familyGroups.noChildCandidates")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {childCandidates(childPicker).map((c) => (
                  <li key={c.childId}>
                    <button
                      type="button"
                      onClick={() => {
                        addMember(childPicker.id, c.childId, "child");
                        setChildPicker(null);
                      }}
                      aria-label={t("familyGroups.addChildAria", { name: getChildDisplayName(c.childId) })}
                      className="w-full min-h-[44px] px-4 py-3 flex items-center gap-3 text-start hover:bg-surface-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <Baby size={18} className="text-icon-pink shrink-0" aria-hidden="true" />
                      <span className="text-sm text-fg flex-1 truncate">{getChildDisplayName(c.childId)}</span>
                      <UserPlus size={16} className="text-accent shrink-0" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </AdaptiveSheet>
      )}

      {/* „+ Verwalter"-Auswahl (Mit-Verwalter der Kinder). */}
      {guardianPicker && (
        <AdaptiveSheet open onClose={() => setGuardianPicker(null)} ariaLabel={t("familyGroups.addGuardian")} padding="none">
          <DialogTitle className="text-base font-semibold text-fg px-4 pt-4">{t("familyGroups.addGuardian")}</DialogTitle>
          <div className="p-2">
            {guardianCandidates(guardianPicker).length === 0 ? (
              <p className="p-4 text-sm text-fg-muted">{t("familyGroups.noGuardianCandidates")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {guardianCandidates(guardianPicker).map((gid) => (
                  <li key={gid}>
                    <button
                      type="button"
                      onClick={() => {
                        addMember(guardianPicker.id, gid, "guardian");
                        setGuardianPicker(null);
                      }}
                      aria-label={t("familyGroups.addGuardianAria", { name: personName(gid) })}
                      className="w-full min-h-[44px] px-4 py-3 flex items-center gap-3 text-start hover:bg-surface-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <ShieldCheck size={18} className="text-icon-green shrink-0" aria-hidden="true" />
                      <span className="text-sm text-fg flex-1 truncate">{personName(gid)}</span>
                      <UserPlus size={16} className="text-accent shrink-0" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </AdaptiveSheet>
      )}

      {/* Umbenennen. */}
      {renameTarget && (
        <CenteredDialog open onClose={() => setRenameTarget(null)} size="sm" ariaLabel={t("familyGroups.renameTitle")}>
          <DialogTitle className="text-base font-semibold text-fg mb-3">{t("familyGroups.renameTitle")}</DialogTitle>
          <TextField
            value={renameDraft}
            onChange={setRenameDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter" && renameDraft.trim() && renameTarget) {
                rename(renameTarget.id, renameDraft);
                setRenameTarget(null);
              } else if (e.key === "Escape") {
                setRenameTarget(null);
              }
            }}
            maxLength={40}
            autoFocus
            placeholder={t("familyGroups.renamePlaceholder")}
            ariaLabel={t("familyGroups.renameTitle")}
          />
          {/* `flex-1` statt `block`: `block` heisst volle Breite, und beide
              Knöpfe nebeneinander wollten dann je 100 % des Behälters. Weil der
              Standard-Knopf (0.1.7) `shrink-0` trägt, kann keiner nachgeben —
              der erste füllte die Zeile, der zweite wurde komplett
              hinausgeschoben: „Speichern" stand 276 px ausserhalb des Fensters
              und war nicht erreichbar. `flex-1` teilt die Zeile und hebt das
              `shrink-0` mit auf. */}
          <div className="flex gap-2 mt-4">
            <Button variant="secondary" className="flex-1" onClick={() => setRenameTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              className="flex-1"
              onClick={() => {
                if (renameDraft.trim()) rename(renameTarget.id, renameDraft);
                setRenameTarget(null);
              }}
            >
              <Check size={16} aria-hidden="true" /> {t("common.save")}
            </Button>
          </div>
        </CenteredDialog>
      )}

      {/* Mitglied entfernen (Bestätigung). */}
      <CenteredAlertDialog
        open={!!removeTarget}
        onOpenChange={(o) => { if (!o) setRemoveTarget(null); }}
        ariaLabel={t("familyGroups.remove")}
      >
        <AlertDialogTitle className="text-base font-semibold text-fg mb-2">{t("familyGroups.remove")}</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted mb-4">
          {removeTarget ? t("familyGroups.removeConfirm", { name: removeTarget.name }) : ""}
        </AlertDialogDescription>
        <div className="flex flex-col gap-2">
          <AlertDialogCancel asChild>
            <Button variant="secondary" block>{t("common.cancel")}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="danger"
              block
              onClick={() => {
                if (removeTarget) removeMember(removeTarget.group, removeTarget.deviceId);
                setRemoveTarget(null);
              }}
            >
              <Trash2 size={16} aria-hidden="true" /> {t("familyGroups.remove")}
            </Button>
          </AlertDialogAction>
        </div>
      </CenteredAlertDialog>

      {/* Familie auflösen (Bestätigung). */}
      <CenteredAlertDialog
        open={!!dissolveTarget}
        onOpenChange={(o) => { if (!o) setDissolveTarget(null); }}
        ariaLabel={t("familyGroups.dissolveTitle")}
      >
        <AlertDialogTitle className="text-base font-semibold text-fg mb-2">{t("familyGroups.dissolveTitle")}</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-fg-muted mb-4">
          {dissolveTarget ? t("familyGroups.dissolveConfirm", { name: groupLabel(dissolveTarget) }) : ""}
        </AlertDialogDescription>
        <div className="flex flex-col gap-2">
          <AlertDialogCancel asChild>
            <Button variant="secondary" block>{t("common.cancel")}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="danger"
              block
              onClick={() => {
                if (dissolveTarget) dissolve(dissolveTarget);
                setDissolveTarget(null);
              }}
            >
              <Trash2 size={16} aria-hidden="true" /> {t("familyGroups.dissolveTitle")}
            </Button>
          </AlertDialogAction>
        </div>
      </CenteredAlertDialog>
    </div>
  );
}
