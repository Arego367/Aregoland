/**
 * TaskListEditorModal — voller CRUD-Editor für Tages-Listen (Alltag-Modul, 1108b).
 *
 * Sheet-Modal von unten. Pflichtfeld Titel; optional Mitglieder-Picker
 * (Sub d, 1108d) für kollaborative Listen. Im Bearbeiten-Modus zusätzlich
 * Löschen-Aktion (zweistufig). Beim Löschen einer Liste bleiben die Tasks
 * erhalten und werden zu freistehenden Tasks (siehe `removeTaskList` in
 * `tasks.ts`).
 *
 * Container über AppDialog/BottomSheet (Welle 4b, 1358). Vorher
 * eigenes Motion-Overlay mit `bg-black/60` und `rounded-t-3xl`; jetzt
 * zentrale Tokens.
 */

import { useState, useMemo, type FC } from "react";
import { useTranslation } from "@/i18n/react";
import { resolvePeerLabel } from "@/app/lib/app-helpers";
import { AnimatePresence, motion } from "@/app/components/ui/motion";
import { X, Trash2, UserPlus, Lock, Users } from "lucide-react";
import { BottomSheet, ConfirmDialog, DialogTitle, type Layer } from "@/app/components/ui/AppDialog";
import Button from "./Button";
import ChoicePills from "./ChoicePills";
import Badge from "./Badge";
import MultiSelect from "./MultiSelect";
import { ToggleTrack } from "./Toggle";
import TextField from "./TextField";
import NoticeBox from "./NoticeBox";
import type { TaskList, TaskListInvitedMember } from "@/app/types";
import { onePerPerson, togglePerson } from "@/app/lib/person-picker";
import { ownDeviceIds } from "@/app/lib/tasks";
import { TaskSendingLine } from "./SendingLine";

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
   * Stapel-Ebene (0.1.8). `stacked`, wenn die Maske AUS einem anderen Dialog
   * heraus aufgeht — etwa als „Neue Liste" im Aufgaben-Editor (5.39).
   */
  layer?: Layer;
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

const TaskListEditorModal: FC<Props> = ({
  initial,
  defaultInvitedMemberIds,
  defaultIncludeSelf,
  myDeviceId,
  contacts,
  samePerson,
  readOnly,
  layer,
  onSave,
  onDelete,
  onClose,
  onCreateShoppingList,
  shoppingListExists = false,
}) => {
  const { t } = useTranslation();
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
  const [showMemberPicker, setShowMemberPicker] = useState(false);
  // „Ich mache selbst mit" (5.66): beim Bearbeiten aus dem Bestand ableiten (stehe
  // ich in den Mitgliedern?), beim Neu-Anlegen greift die Vorbelegung aus der
  // Kreis-Zuweisung, sonst Default an — abwählbar wie jedes Mitglied.
  const [includeSelf, setIncludeSelf] = useState<boolean>(() =>
    initial?.invitedMembers && initial.invitedMembers.length > 0 && myDeviceId
      ? initial.invitedMembers.some((m) => isMine(m.deviceId))
      : defaultIncludeSelf !== false,
  );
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

  // Picking a row picks the PERSON — see `TaskEditorModal` (1967b).
  const toggleMember = (deviceId: string) => {
    setMemberIds((prev) => togglePerson(prev, deviceId, samePerson));
  };

  // The rows decide for everyone who IS a contact; an id that no row represents
  // (a member who is no longer a contact) is kept untouched, so the picker never
  // silently drops somebody it cannot show.
  const pickerValue = availableContacts
    .filter((c) => memberIds.some((id) => samePerson(id, c.deviceId)))
    .map((c) => c.deviceId);
  const setFromPicker = (next: string[]) => {
    const unrepresented = memberIds.filter(
      (id) => !availableContacts.some((c) => samePerson(c.deviceId, id)),
    );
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
    });
  };

  // Enter speichert nur aus einem Textfeld (2944 e18). Auf einem Knopf
  // (Schließen, Löschen, Mitglied entfernen) gehört Enter dem Knopf — vorher
  // speicherte es zusätzlich die Liste.
  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || showMemberPicker || readOnly || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement | null;
    if (!(target instanceof HTMLInputElement) || !["text", "search", ""].includes(target.type)) return;
    e.preventDefault();
    handleSave();
  };

  return (
    <BottomSheet open onClose={onClose} layer={layer} className="max-w-lg mx-auto">
      {/* One scroll area — the sheet's own: its cap leaves out the banner row and
          the keyboard. A second one in here with a flat 90vh did not, and under
          the test banner „Speichern" stood out of reach (3576al). */}
      <div
        className="p-6 pt-2"
        onKeyDown={handleKey}
      >
        <div className="flex items-center justify-between mb-6">
          <DialogTitle className="text-lg font-bold text-fg">
            {initial ? t("day.listEdit") : t("day.listNew")}
          </DialogTitle>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 rounded-full hover:bg-surface text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={t("common.close")}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {readOnly && (
          <div className="mb-4 flex items-start gap-2 px-4 py-3 rounded-xl bg-surface border border-line text-sm text-fg-muted">
            <Lock size={16} className="mt-0.5 shrink-0 text-fg-muted" aria-hidden="true" />
            <span>{t("day.editorListReadOnlyHint")}</span>
          </div>
        )}
        {asksKind && (
          <div className="mb-4">
            <p className="text-xs text-fg-muted font-bold mb-1.5">{t("day.listKind")}</p>
            <ChoicePills<"list" | "shop">
              ariaLabel={t("day.listKind")}
              value={kind}
              onChange={setKind}
              options={[
                { value: "list", label: t("day.listKindList") },
                { value: "shop", label: t("day.listKindShop") },
              ]}
            />
            {shop && (
              <p className="text-xs text-fg-muted mt-2">
                {shoppingListExists ? t("day.listKindShopExists") : t("day.listKindShopHint")}
              </p>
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

        {/* Listen-Mitglieder-Picker (Sub d, 1108d) */}
        {availableContacts.length > 0 && !shop && (
          <div className="mt-4">
            <span className="text-xs text-fg-muted font-bold mb-1 block">
              {t("day.editorListMembers")}
            </span>
            <p className="text-xs text-fg-muted mb-2">{t("day.editorListMembersHint")}</p>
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
            {memberIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {/* One badge per PERSON (1967b). */}
                {onePerPerson(memberIds, samePerson).map((id) => {
                  const c = availableContacts.find((ct) => samePerson(ct.deviceId, id));
                  // 1187: `||` statt `??` (leerer Name eines Kontakts ohne
                  // gesetzten Namen) und am Ende die Auflösung statt des
                  // Geräte-Kennungs-Anfangs.
                  const name = c?.label
                    || memberMap.get(id)?.name
                    || (initial?.invitedMembers ?? []).find((m) => samePerson(m.deviceId, id))?.name
                    || c?.displayName
                    || resolvePeerLabel(id);
                  // Schildchen (0.1.39): der Baustein macht das Schildchen mit
                  // Entfernen-Kreuz 44 px hoch — von Hand war das Kreuz 12 px
                  // und trug als Namen nur „Schließen", ohne zu sagen WEN es
                  // entfernt. Gleiche Stelle wie bei den Datei-Schlagwörtern.
                  // Kreuz und Kreuz-Name sind am Baustein ein Paar (Union-Typ),
                  // darum zwei getrennte Zweige statt eines bedingten Spreads:
                  // aus einem Spread kann der Typ-Prüfer das Paar nicht ablesen.
                  //
                  // Ton neutral (Vorgabe des Bausteins) statt `warning`: die
                  // Schildchen zeigen nur AN, wer gewählt ist — und „ausgewählt"
                  // trägt nie eine Bedeutungs-Farbe (0.1.7). Amber hiesse hier
                  // „Achtung", und ein eingeladenes Mitglied ist keine Warnung.
                  return readOnly ? (
                    <Badge key={id}>
                      {name}
                    </Badge>
                  ) : (
                    <Badge
                      key={id}
                      onRemove={() => toggleMember(id)}
                      removeLabel={t("day.editorRemoveMember", { name }) as string}
                    >
                      {name}
                    </Badge>
                  );
                })}
              </div>
            )}
            {!readOnly && (
              // Standard-Knopf (0.1.7) statt der von Hand gebauten Pille: die
              // war 28 px hoch, der Baustein bringt die 44 px selbst mit.
              <Button variant="secondary" size="sm" onClick={() => setShowMemberPicker((v) => !v)}>
                <UserPlus size={14} aria-hidden="true" /> {t("day.editorAddMembers")}
              </Button>
            )}
            {readOnly && (
              <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                <Lock size={12} aria-hidden="true" />
                {t("day.editorMembersReadOnly")}
              </div>
            )}
            <AnimatePresence>
              {showMemberPicker && !readOnly && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden mt-2"
                >
                  {/* Mehrere aus einer festen Menge → Mehrfachauswahl (0.1.38),
                      Form „Liste mit Häkchen": wie viele Kontakte jemand hat,
                      ist offen — die Pillen-Reihe trägt das nicht.
                      Von Hand war die gewählte Zeile `bg-warning-soft
                      text-warning` samt amber Häkchen; „ausgewählt" trägt aber
                      nie eine Bedeutungs-Farbe (0.1.7), gewählt ist die weiche
                      Akzent-Tönung aus dem Baustein. Der bringt zugleich
                      Häkchen, den Klick auf die GANZE Zeile, 44 px,
                      `aria-checked` und den Stand als Wörter mit — vorher trug
                      die Zeile nur `p-2` (unter dem Tap-Ziel) und meldete der
                      Sprachausgabe ihren Zustand überhaupt nicht. */}
                  <div className="max-h-40 overflow-y-auto bg-surface rounded-xl p-2">
                    <MultiSelect
                      form="list"
                      options={availableContacts.map((c) => ({
                        value: c.deviceId,
                        label: c.label ?? c.displayName,
                      }))}
                      value={pickerValue}
                      onChange={setFromPicker}
                      ariaLabel={t("day.editorListMembers")}
                      // Gezählt wird die Schnittmenge mit den Kontakten: in
                      // `memberIds` kann ein früher eingeladenes Mitglied
                      // stehen, das heute kein Kontakt mehr ist — „5 von 3"
                      // wäre kein Stand, sondern ein Fehler.
                      summary={t("day.editorListMembersChosen", {
                        count: pickerValue.length,
                        total: availableContacts.length,
                      }) as string}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* „Ich mache selbst mit" (5.66) — nur bei geteilten Listen. Aus =
                ich stelle die Liste nur für die Gewählten und stehe selbst nicht
                als Mitglied drin. Beim Empfänger sinnlos → nur beim Urheber.
                Gleiche Form wie im Aufgaben-Editor. */}
            {memberIds.length > 0 && !readOnly && (
              <div className="mt-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeSelf}
                  onClick={() => setIncludeSelf(!includeSelf)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl bg-surface border border-line text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="text-sm text-fg-muted">
                    {t("day.editorIncludeSelf")}
                  </span>
                  <ToggleTrack checked={includeSelf} />
                </button>
                <p className="text-xs text-fg-muted mt-1">{t("day.editorListIncludeSelfHint")}</p>
              </div>
            )}
          </div>
        )}

        {/* Nur-Lesen (fremde Liste): kein Fuß-Knopf, der bloß schließt (0.1.8) —
            geschlossen wird über das X im Kopf, Zurück, Esc oder Klick daneben. */}
        {!readOnly && (
        /* Fuß-Zeile bricht um. Ohne `flex-wrap` braucht Löschen + Abbrechen +
           Speichern 373 px in einem 340 px breiten Dialog — bei 390 px
           Handy-Breite ragte „Speichern" hinaus und war angeschnitten, also
           ausgerechnet die Haupt-Aktion. Der frühere `flex-1`-Abstandhalter
           kann hier nicht bleiben: beim Umbruch nähme er eine ganze Zeile für
           sich. `ms-auto` an der rechten Gruppe schiebt genauso, verschwindet
           aber beim Umbruch. Gleiche Form wie die Tagebuch-Fußzeile. */
        <div className="flex flex-wrap items-center gap-2 mt-6">
          {initial && onDelete && (
            <Button
              variant="soft"
              tone="danger"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={16} aria-hidden="true" /> {t("day.editorDelete")}
            </Button>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 ms-auto">
            <Button variant="secondary" onClick={onClose} className="text-fg-muted">
              {t("day.editorCancel")}
            </Button>
            <Button onClick={handleSave} disabled={shop ? shoppingListExists : !title.trim()}>
              {shop ? t("day.listKindShopCreate") : t("day.editorSave")}
            </Button>
          </div>
        </div>
        )}
      </div>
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
          {sharedMemberCount > 0 && (
            <NoticeBox tone="warning" icon={<Users size={16} aria-hidden="true" />}>
              {t("day.editorListDeleteSharedHint")}
            </NoticeBox>
          )}
        </ConfirmDialog>
      )}
    </BottomSheet>
  );
};

export default TaskListEditorModal;
