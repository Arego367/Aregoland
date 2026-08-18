import { useEffect, useId, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Check, X } from "lucide-react";
import { AdaptiveSheet, DialogTitle } from "./ui/AppDialog";
import { FLUSH_EDGE } from "./AppHeader";
import Button from "./Button";
import TextField from "./TextField";
import type { UserIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { resolveSenderDisplayName, resolveShareableSenderName, resolvePeerName, ownKnownDisplayName } from "@/app/lib/app-helpers";
import { createGroup, type GroupMember } from "@/app/lib/menschen-group-members";
import { savePersistedChat } from "@/app/lib/chats";
import SettingRow from "./SettingRow";
import { setGroupAreasEnabled, announceGroupAreaConfig, type GroupAreaKey } from "@/app/lib/group-areas";
import { buildPersonIndex } from "@/app/lib/person-identity";

/** Die schon gebauten Bereiche, die man bei der Erstellung einschalten kann. */
const CREATE_AREA_OPTIONS: { key: GroupAreaKey; label: string }[] = [
  { key: "events", label: "kreis.areaEvents" },
  { key: "tasks", label: "kreis.areaTasks" },
  { key: "lists", label: "kreis.areaLists" },
  { key: "moments", label: "kreis.areaMoments" },
];

/**
 * Gruppen-Anlege-Sheet (app-weit) — aus dem MenschenScreen extrahiert, damit
 * auch der Kreis Gruppen anlegen kann. Name + Mitglieder-Multi-Select; bei
 * „Erstellen" wird die Gruppe lokal angelegt (`createGroup`) + als Chat
 * persistiert, der Aufrufer übernimmt announce + Chat-Öffnen (`onCreated`).
 */

/**
 * Mitglieder-Picker-Quelle: Kontakte, Name über den kanonischen Resolver.
 *
 * 732: ZWEI Namen pro Kandidat, und das ist Absicht. `label` ist der angezeigte
 * Name und enthält meinen eigenen lokalen Spitznamen (Forgejo #70). `displayName`
 * ist der Name, der in die Gruppen-Mitgliederliste geschrieben und per
 * `group_announce`/Gruppen-Nachricht an ALLE Mitglieder verschickt wird — dort
 * darf der Spitzname nicht hinein, er ist rein lokal (`contact-notes.ts`).
 */
function loadGroupCandidates(): { deviceId: string; displayName: string; label: string }[] {
  return loadContacts().map((c) => ({
    deviceId: c.deviceId,
    displayName: resolveShareableSenderName(c.deviceId),
    label: resolveSenderDisplayName(c.deviceId),
  }));
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}

export default function NewGroupModal({
  open, identity, onClose, onCreated, initialMemberIds,
}: {
  open: boolean;
  identity: UserIdentity;
  onClose: () => void;
  onCreated: (groupId: string) => void;
  /** Vorbelegte Mitglieder-Auswahl (z.B. die Mitglieder eines Kreises) — abwählbar. */
  initialMemberIds?: string[];
}) {
  const { t } = useTranslation();
  const nameInputId = useId();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [contacts, setContacts] = useState(() => loadGroupCandidates());
  // Bereiche stehen standardmäßig AUS (Aras) — der Ersteller schaltet ein, was gebraucht wird.
  const [areas, setAreas] = useState<Set<GroupAreaKey>>(() => new Set());

  useEffect(() => {
    if (open) {
      setName("");
      const candidates = loadGroupCandidates();
      setContacts(candidates);
      // Vorbelegung nur mit tatsächlich wählbaren Kontakten.
      const candidateIds = new Set(candidates.map((c) => c.deviceId));
      setPicked(new Set((initialMemberIds ?? []).filter((id) => candidateIds.has(id))));
      setAreas(new Set());
    }
    // initialMemberIds bewusst nur beim Öffnen ausgewertet (Schnappschuss).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const togglePick = (deviceId: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(deviceId)) next.delete(deviceId);
      else next.add(deviceId);
      return next;
    });
  };

  const handleCreate = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const memberContacts = contacts.filter((c) => picked.has(c.deviceId));
    const owner: GroupMember = {
      deviceId: identity.deviceId,
      // 1187: eigener Name, sonst AL-ID — der rohe Blob-Wert ist bei einem
      // Konto ohne Namen leer (961) und stand bei den anderen als leere Zeile.
      displayName: ownKnownDisplayName() ?? "",
      role: "owner",
    };
    const members: GroupMember[] = memberContacts.map((c) => ({
      deviceId: c.deviceId,
      // 1187: gespeichert und verschickt — nie die Geräte-Kennung, nie leer.
      displayName: resolvePeerName(c.deviceId, c.displayName),
      role: "member",
    }));
    const meta = createGroup({ name: trimmedName, owner, members });
    // PersistedChat-Eintrag anlegen.
    savePersistedChat({
      id: meta.id,
      name: meta.name,
      avatarUrl: meta.avatar ?? "",
      isGroup: true,
      lastMessage: "",
      roomId: meta.id,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      sortKey: Date.now(),
      unreadCount: 0,
    });
    // Bereiche der neuen Gruppe einschalten (geteilt) + an die Mitglieder fächern (kein Server).
    const areaConfig = setGroupAreasEnabled(meta.id, Array.from(areas), identity.deviceId);
    const idx = buildPersonIndex();
    const recipients = new Set<string>();
    for (const m of members) {
      recipients.add(m.deviceId);
      for (const d of idx.devicesOf(m.deviceId)) recipients.add(d.deviceId);
    }
    announceGroupAreaConfig(areaConfig, Array.from(recipients));
    onCreated(meta.id);
  };

  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      size="lg"
      padding="none"
      className="flex flex-col overflow-hidden"
      ariaLabel={t("kreis.newGroup.title") as string}
    >
      <header className="px-4 py-3 flex items-center justify-between border-b border-line">
        <DialogTitle className="text-base font-bold text-fg">{t("kreis.newGroup.title")}</DialogTitle>
        <Button variant="ghost" size="icon" onClick={onClose} className="text-fg-muted" aria-label={t("common.close")}>
          <X size={20} aria-hidden="true" />
        </Button>
      </header>
      <div className="px-4 py-3 border-b border-line">
        <TextField
          id={nameInputId}
          value={name}
          onChange={setName}
          label={t("kreis.newGroup.nameLabel")}
          placeholder={t("kreis.newGroup.namePlaceholder")}
          maxLength={40}
          autoFocus
          size="sm"
        />
      </div>
      <div className="px-4 py-2 border-b border-line">
        <p className="text-xs font-semibold text-fg-muted uppercase tracking-wider">
          {t("kreis.newGroup.membersLabel", { n: picked.size })}
        </p>
      </div>
      {/* Randbündig (0.1.50, Stufe 0): der Trennstrich läuft bis an den Rand, die
          Zeile trägt ihren Rand selbst (`px-4`). Kein vergessenes Polster. */}
      <ul className={`flex-1 overflow-y-auto divide-y divide-line ${FLUSH_EDGE}`}>
        {contacts.length === 0 && (
          <li className="px-4 py-8 text-center text-sm text-fg-muted">
            {t("kreis.newGroup.noContacts")}
          </li>
        )}
        {contacts.map((c) => {
          const isPicked = picked.has(c.deviceId);
          return (
            <li key={c.deviceId}>
              <button
                onClick={() => togglePick(c.deviceId)}
                aria-pressed={isPicked}
                className="w-full min-h-[44px] px-4 py-3 flex items-center gap-3 hover:bg-surface text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <div className="shrink-0 w-10 h-10 rounded-full overflow-hidden bg-icon-blue-solid text-white flex items-center justify-center">
                  <span className="text-xs font-bold select-none">{getInitials(c.label)}</span>
                </div>
                <p className="text-sm font-medium text-fg truncate flex-1">{c.label}</p>
                <span className={`shrink-0 w-5 h-5 rounded-md border-2 ${isPicked ? "bg-accent border-accent" : "border-line"} flex items-center justify-center transition-colors`}>
                  {isPicked && <Check size={12} className="text-accent-fg" aria-hidden="true" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="px-4 py-3 border-t border-line">
        <p className="text-xs font-semibold text-fg-muted uppercase tracking-wider">{t("kreis.newGroup.areasLabel")}</p>
        <p className="mt-1 text-xs text-fg-muted">{t("kreis.newGroup.areasHint")}</p>
        <div className="mt-2 space-y-1">
          {CREATE_AREA_OPTIONS.map((a) => (
            <SettingRow
              key={a.key}
              title={t(a.label)}
              checked={areas.has(a.key)}
              onChange={(on) =>
                setAreas((prev) => {
                  const next = new Set(prev);
                  if (on) next.add(a.key);
                  else next.delete(a.key);
                  return next;
                })
              }
            />
          ))}
        </div>
      </div>
      <footer className="px-4 py-3 border-t border-line flex gap-2">
        <Button variant="secondary" onClick={onClose} className="flex-1">
          {t("common.cancel")}
        </Button>
        <Button onClick={handleCreate} disabled={!name.trim()} className="flex-1">
          {t("kreis.newGroup.create")}
        </Button>
      </footer>
    </AdaptiveSheet>
  );
}
