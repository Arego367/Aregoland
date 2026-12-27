/**
 * TaskListEditorModal — voller CRUD-Editor für Tages-Listen (Alltag-Modul, 1108b).
 *
 * Eine eigene Seite unter dem einen App-Kopf (3695, wie die Aufgabe 3694):
 * oben die Art (neu, 3300b) und der Titel offen, darunter die Karte „Einladen"
 * mit der Mehrfachauswahl (1108d), „Abbrechen"/„Speichern" fest unten. Im
 * Bearbeiten-Modus zusätzlich Löschen (zweistufig). Beim Löschen einer Liste
 * bleiben die Tasks erhalten und werden zu freistehenden Tasks (siehe
 * `removeTaskList` in `tasks.ts`).
 */

import { useState, useMemo, type FC } from "react";
import { ColumnSlotContext, useColumnPage, useColumnPageSlot } from "./column-slot";
import { createPortal } from "react-dom";
import { useTranslation } from "@/i18n/react";
import { resolvePeerLabel } from "@/app/lib/app-helpers";
import { Trash2, Lock, UserPlus } from "lucide-react";
import { ConfirmDialog, type Layer } from "@/app/components/ui/AppDialog";
import Button from "./Button";
import ChoicePills from "./ChoicePills";
import CollapsibleSection from "./CollapsibleSection";
import SectionTile from "./SectionTile";
import SettingRow from "./SettingRow";
import HelpLink from "./HelpLink";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import MultiSelect from "./MultiSelect";
import TextField from "./TextField";
import NoticeBox from "./NoticeBox";
import type { TaskList, TaskListInvitedMember } from "@/app/types";
import { onePerPerson } from "@/app/lib/person-picker";
import { ownDeviceIds } from "@/app/lib/tasks";
import { TaskSendingLine } from "./SendingLine";
import GroupVisibilityPart, { pickedViewerRows, useViewerCandidates } from "./GroupVisibilityPart";
import { taskViewOnly } from "@/app/lib/task-invitations";

export interface TaskListEditorPatch {
  title: string;
  /** DeviceIds der eingeladenen Mitglieder (1108d). */
  invitedMemberIds?: string[];
  /**
   * Ersteller-Selbst-Teilnahme (5.66): `false` = ich stelle die Liste nur für
   * die Gewählten und bin selbst kein Mitglied. Nur bei geteilten Listen
   * gesetzt; fehlt es, bin ich dabei wie bisher.
   */
  includeSelf?: boolean;
  /** 4115t: the Kreis group the list was made in (kept on the list). */
  groupId?: string;
  /** 4115t: group members who are not invited but may see the list, view only. */
  viewerIds?: string[];
}

export interface ContactPickerEntry {
  deviceId: string;
  /**
   * Der Name, der als Mitglieds-Name GESPEICHERT und mit der Aufgabe/Liste
   * VERSCHICKT wird — ohne meinen rein lokalen Spitznamen (732).
   */
  displayName: string;
  /**
   * 732 (Forgejo #70): Was im Picker ANGEZEIGT wird — hier gewinnt mein
   * eigener lokaler Spitzname. Fehlt er, gilt `displayName`.
   */
  label?: string;
}

interface Props {
  initial: TaskList | null;
  /** Vorbelegte Mitglieder beim NEU-Anlegen (z.B. Kreis-Mitglieder) — abwählbar. */
  defaultInvitedMemberIds?: string[];
  /**
   * Vorbelegung für „Ich mache selbst mit" beim NEU-Anlegen (5.66) — kommt aus
   * der Kreis-Zuweisung, in der ich mich schon ausgetragen habe. Default an.
   */
  defaultIncludeSelf?: boolean;
  /** 4115t: the Kreis group a NEW list is made in (an existing one carries `groupId`). */
  defaultGroupId?: string;
  myDeviceId?: string;
  /** Verfügbare Kontakte für den Mitglieder-Picker — EINE ZEILE JE MENSCH, nicht
   *  je Gerät (`contactPersonRows`, 1967b). */
  contacts?: ContactPickerEntry[];
  /**
   * Whether two device ids are provably the same person — comes with the rows
   * (`contactPersonRows().samePerson`, 1967b), required for the same reason as
   * in `TaskEditorModal`: a caller who forgot it would lose the fold silently.
   */
  samePerson: (a: string, b: string) => boolean;
  /** True, wenn die Liste von jemand anderem eingeladen wurde — Mitglieder-
   *  Anzeige read-only. */
  readOnly?: boolean;
  /**
   * Stapel-Ebene (0.1.8). `stacked`, wenn die Seite AUS einer anderen Seite
   * heraus aufgeht — etwa als „Neue Liste" auf der Aufgaben-Seite (5.39): dann
   * steht sie über ihr.
   */
  layer?: Layer;
  /** The one app header's account menu (0.1.1) — the editor is a page of its own (3695). */
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
  /** „Mehr zu Listen" at the end of the page; without it the help link shows nothing. */
  onOpenHelp?: () => void;
  onSave: (input: TaskListEditorPatch) => void;
  onDelete?: () => void;
  onClose: () => void;
  /**
   * New list only (3300b): the shopping list is a kind of list. Given → the
   * sheet asks „Art: Normale Liste · Einkaufsliste"; choosing the second puts
   * the one shopping list under „Listen" instead of creating a list.
   */
  onCreateShoppingList?: () => void;
  /** The shopping list already stands under „Listen" — there is only one. */
  shoppingListExists?: boolean;
}

const noop = () => {};

const TaskListEditorModal: FC<Props> = ({
  initial,
  defaultInvitedMemberIds,
  defaultIncludeSelf,
  defaultGroupId,
  myDeviceId,
  contacts,
  samePerson,
  readOnly,
  layer,
  onOpenProfile = noop,
  onOpenQRCode = noop,
  onOpenSettings = noop,
  onOpenHelp,
  onSave,
  onDelete,
  onClose,
  onCreateShoppingList,
  shoppingListExists = false,
}) => {
  const { t } = useTranslation();
  const columnPage = useColumnPage("list");
  const pageSlot = useColumnPageSlot("list");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [kind, setKind] = useState<"list" | "shop">("list");
  const asksKind = !initial && !!onCreateShoppingList;
  const shop = asksKind && kind === "shop";
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Initial aus invitedMembers (ohne mich); beim Neu-Anlegen greift die
  // optionale Vorbelegung (Kreis-Mitglieder).
  // „Ich" konto-weit (2944 e5): meine Zeile kann unter der Kennung meines anderen
  // Geräts stehen — sie ist trotzdem ICH, kein Mitglied im Picker.
  const ownIds = useMemo(() => {
    const own = ownDeviceIds();
    if (myDeviceId) own.add(myDeviceId);
    return own;
  }, [myDeviceId]);
  const isMine = (id: string | undefined) => !!id && ownIds.has(id);
  const initialMemberIds = initial
    ? (initial.invitedMembers ?? [])
        .filter((m) => !isMine(m.deviceId))
        .map((m) => m.deviceId)
    : (defaultInvitedMemberIds ?? []).filter((id) => !isMine(id));
  const [memberIds, setMemberIds] = useState<string[]>(initialMemberIds);
  const [inviteOpen, setInviteOpen] = useState(false);
  // „Ich mache selbst mit" (5.66): beim Bearbeiten aus dem Bestand ableiten (stehe
  // ich in den Mitgliedern?), beim Neu-Anlegen greift die Vorbelegung aus der
  // Kreis-Zuweisung, sonst Default an — abwählbar wie jedes Mitglied.
  const [includeSelf, setIncludeSelf] = useState<boolean>(() =>
    initial?.invitedMembers && initial.invitedMembers.length > 0 && myDeviceId
      ? initial.invitedMembers.some((m) => isMine(m.deviceId))
      : defaultIncludeSelf !== false,
  );
  // ── Sichtbarkeit in a group (4115t, as the appointment's 4115r) ──
  const groupId = initial?.groupId ?? defaultGroupId;
  const [viewers, setViewers] = useState<string[]>(() => initial?.viewers ?? []);
  const viewerCandidates = useViewerCandidates(groupId, memberIds, samePerson);
  const pickedViewers = pickedViewerRows(viewerCandidates.ids, viewers, samePerson);
  const memberMap = useMemo(() => {
    const map = new Map<string, TaskListInvitedMember>();
    for (const m of initial?.invitedMembers ?? []) map.set(m.deviceId, m);
    return map;
  }, [initial]);
  const availableContacts = contacts ?? [];
  // Geteilte Liste (817b): beim Löschen soll der Ersteller ehrlich erfahren, dass
  // die Mitglieder nur gefragt werden — die Liste verschwindet nicht bei ihnen.
  const sharedMemberCount = (initial?.invitedMembers ?? [])
    .filter((m) => !isMine(m.deviceId)).length;

  // The rows decide for everyone who IS a contact; an id that no row represents
  // (a member who is no longer a contact) is kept untouched, so the picker never
  // silently drops somebody it cannot show.
  const pickerValue = availableContacts
    .filter((c) => memberIds.some((id) => samePerson(id, c.deviceId)))
    .map((c) => c.deviceId);
  const unrepresented = memberIds.filter(
    (id) => !availableContacts.some((c) => samePerson(c.deviceId, id)),
  );
  const setFromPicker = (next: string[]) => {
    setMemberIds([...unrepresented, ...next]);
  };

  const handleSave = () => {
    // Eingeladene Listen sind inhaltlich gesperrt — nur der Sender ändert Titel
    // und Mitglieder (1108d, 5.41). Guard verhindert fremdes Überschreiben per
    // LWW-Broadcast (163b). Eigenen Item-Status pflegt der Empfänger separat.
    if (readOnly) return;
    if (shop) {
      if (!shoppingListExists) onCreateShoppingList?.();
      return;
    }
    const trimmed = title.trim();
    if (!trimmed) return;
    onSave({
      title: trimmed,
      invitedMemberIds: memberIds.length > 0 ? memberIds : undefined,
      includeSelf: memberIds.length > 0 ? includeSelf : undefined,
      // 4115t: the group, and who of it sees the list besides the members.
      groupId,
      viewerIds: pickedViewers.length > 0 ? pickedViewers : undefined,
    });
  };

  // Enter speichert nur aus einem Textfeld (2944 e18). Auf einem Knopf
  // (Zurück, Löschen, eine Zeile der Auswahl) gehört Enter dem Knopf — vorher
  // speicherte es zusätzlich die Liste. Esc schließt die Seite. Nichts davon
  // läuft weiter zur Aufgaben-Seite, aus der „Neue Liste" aufgehen kann: die
  // Seite hängt am Dokument, im React-Baum aber in ihr.
  const handleKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    // Keys from the delete question (its own layer) are its own.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === "Escape") { onClose(); return; }
    if (e.key !== "Enter" || readOnly || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement | null;
    if (!(target instanceof HTMLInputElement) || !["text", "search", ""].includes(target.type)) return;
    e.preventDefault();
    handleSave();
  };

  // One name per PERSON (1967b). 1187: `||` statt `??` (leerer Name eines
  // Kontakts ohne gesetzten Namen) und am Ende die Auflösung statt des
  // Geräte-Kennungs-Anfangs.
  const memberName = (id: string) => {
    const c = availableContacts.find((ct) => samePerson(ct.deviceId, id));
    return c?.label
      || memberMap.get(id)?.name
      || (initial?.invitedMembers ?? []).find((m) => samePerson(m.deviceId, id))?.name
      || c?.displayName
      || resolvePeerLabel(id);
  };
  const inviteName = t("day.editorAddMembers") as string;

  // A page of its own under the one app header (3695, like the task page 3694).
  // It hangs at the document, so it stands over whichever screen opened it —
  // from the task page one level higher; that screen makes itself inert
  // meanwhile. Back — also the device's — closes it.
  // 4873ag (0.1.120): on a wide window the list page stands as its own column
  // (the frame's slot „list") — beside the day view, or beside the task page it
  // was made from — not over the screen; its head is then the rightmost one.
  return createPortal(
    <ColumnSlotContext.Provider value={pageSlot}>
    <div
      className={columnPage
        ? "h-full min-h-0 flex flex-col bg-background text-fg font-sans"
        : `inset-visible ${layer === "stacked" ? "z-50" : "z-40"} flex flex-col bg-background text-fg font-sans safe-edges`}
      data-list-page=""
      onKeyDown={handleKey}
    >
      <AppHeader
        title={initial ? t("day.listEdit") : t("day.listNew")}
        onBack={onClose}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-3">
          {readOnly && (
            <div className="flex items-start gap-2 px-4 py-3 rounded-xl bg-surface border border-line text-sm text-fg-muted">
              <Lock size={16} className="mt-0.5 shrink-0 text-fg-muted" aria-hidden="true" />
              <span>{t(taskViewOnly(initial) ? "day.editorListViewerHint" : "day.editorListReadOnlyHint")}</span>
            </div>
          )}
          {/* Die Art steht offen ganz oben (Q462 A): sie ändert die ganze Seite.
              Beschriftet wie das Titel-Feld darunter. */}
          {asksKind && (
            <div>
              <p className="block mb-1.5 text-sm font-medium text-fg">{t("day.listKind")}</p>
              <ChoicePills<"list" | "shop">
                ariaLabel={t("day.listKind")}
                value={kind}
                onChange={setKind}
                options={[
                  { value: "list", label: t("day.listKindList") },
                  { value: "shop", label: t("day.listKindShop") },
                ]}
              />
              {/* Was die Einkaufsliste kann, sagt die Anleitung. Gibt es sie
                  schon, sagt dieser Satz, warum der Knopf grau ist. */}
              {shop && shoppingListExists && (
                <p className="text-xs text-fg-muted mt-2">{t("day.listKindShopExists")}</p>
              )}
            </div>
          )}
          {!shop && (
            <TextField
              label={t("day.editorTitle")}
              value={title}
              onChange={setTitle}
              placeholder={t("day.listPlaceholder")}
              autoFocus
              disabled={readOnly}
            />
          )}

          {/* Einladen (1108d) — eine Karte wie auf der Aufgaben-Seite: zugeklappt
              steht nur der Titel (6972), aufgeklappt die Mehrfachauswahl
              (0.1.38), eine Zeile je MENSCH (1967b). */}
          {availableContacts.length > 0 && !shop && (
            <CollapsibleSection
              variant="card"
              title={inviteName}
              leading={<SectionTile icon={UserPlus} tone="blue" />}
              isOpen={inviteOpen}
              onToggle={() => setInviteOpen((v) => !v)}
            >
              <div className="p-3 space-y-3">
                {/* 6972: members the picker has no row for — named here, or nobody sees them. */}
                {unrepresented.length > 0 && (
                  <p className="text-xs text-fg-muted">{onePerPerson(unrepresented, samePerson).map(memberName).join(", ")}</p>
                )}
                {/* 2755 (0.1.68): the line above the picker, as at the task —
                    every Sendung of this list folded, only for the owner. */}
                {initial && myDeviceId && !readOnly && (
                  <TaskSendingLine
                    object="task-list"
                    id={initial.id}
                    members={(initial.invitedMembers ?? []).map((m) => m.deviceId)}
                    myDeviceId={myDeviceId}
                  />
                )}
                {/* Gezählt wird die Schnittmenge mit den Kontakten: in
                    `memberIds` kann ein früher eingeladenes Mitglied stehen,
                    das heute kein Kontakt mehr ist — „5 von 3" wäre kein Stand,
                    sondern ein Fehler. Nur-Lesen: die Gewählten stehen mit
                    Haken da, gesperrt. */}
                <MultiSelect
                  form="list"
                  options={availableContacts.map((c) => ({
                    value: c.deviceId,
                    label: c.label ?? c.displayName,
                    disabled: readOnly,
                  }))}
                  value={pickerValue}
                  onChange={setFromPicker}
                  ariaLabel={inviteName}
                  summary={t("day.editorListMembersChosen", {
                    count: pickerValue.length,
                    total: availableContacts.length,
                  }) as string}
                />
                {readOnly && (
                  <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                    <Lock size={12} aria-hidden="true" />
                    {t("day.editorMembersReadOnly")}
                  </div>
                )}
                {/* „Ich mache selbst mit" (5.66) — nur beim Urheber einer
                    geteilten Liste. Gleiche Zeile wie auf der Aufgaben-Seite. */}
                {memberIds.length > 0 && !readOnly && (
                  <SettingRow
                    title={t("day.editorIncludeSelf")}
                    checked={includeSelf}
                    onChange={setIncludeSelf}
                  />
                )}
                {/* Sichtbarkeit (4115t) — only in a group, only its members
                    who are not invited; only the owner chooses. */}
                {!readOnly && (
                  <GroupVisibilityPart
                    title={t("day.listViewersTitle")}
                    candidates={viewerCandidates.ids}
                    picked={pickedViewers}
                    nameOf={viewerCandidates.nameOf}
                    onChange={setViewers}
                  />
                )}
              </div>
            </CollapsibleSection>
          )}

          {/* Wer eingeladen ist, was „Ich mache selbst mit" heißt und was die
              Einkaufsliste kann, sagt die Anleitung (0.1.34) — die Seite
              wiederholt es nicht (3695). */}
          <HelpLink
            file="5 Alltag Bedienung.md"
            section="Aufgaben & Listen anlegen, ändern, löschen"
            label={t("day.listHelpMore")}
            onOpenHelp={onOpenHelp}
          />
        </div>
      </div>
      {/* „Abbrechen" und „Speichern" bleiben in Sicht, außerhalb der Liste.
          Nur-Lesen (fremde Liste): kein Knopf, der bloß schließt (0.1.8) —
          dafür ist Zurück im Kopf da. Die Leiste bleibt nur, wenn sie etwas trägt. */}
      {(!readOnly || (initial && onDelete)) && (
        <div className={`shrink-0 border-t border-line bg-background ${SCREEN_EDGE} py-3`}>
          <div className="max-w-lg mx-auto flex flex-wrap items-center gap-2">
            {initial && onDelete && (
              <Button
                variant="secondary"
                onClick={() => setConfirmDelete(true)}
                className="text-danger hover:bg-danger-soft"
              >
                <Trash2 size={16} aria-hidden="true" /> {t("day.editorDelete")}
              </Button>
            )}
            {!readOnly && (
              <div className="flex flex-wrap items-center justify-end gap-2 ms-auto">
                <Button variant="secondary" onClick={onClose} className="text-fg-muted">
                  {t("day.editorCancel")}
                </Button>
                <Button onClick={handleSave} disabled={shop ? shoppingListExists : !title.trim()}>
                  {shop ? t("day.listKindShopCreate") : t("day.editorSave")}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* 3276: Löschen fragt zweimal (0.1.8). */}
      {initial && onDelete && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          layer="stacked"
          title={t("day.listDeleteTitle", { title: title.trim() || initial?.title || "" })}
          confirmLabel={t("day.editorDelete")}
          cancelLabel={t("common.cancel")}
          variant="delete"
          finalDescription={t("day.listDeleteFinal")}
          onConfirm={onDelete}
        >
          {!readOnly && sharedMemberCount > 0 && (
            <NoticeBox tone="info">
              {t("day.editorListDeleteSharedHint")}
            </NoticeBox>
          )}
        </ConfirmDialog>
      )}
    </div>
    </ColumnSlotContext.Provider>,
    columnPage ?? document.body,
  );
};

export default TaskListEditorModal;
