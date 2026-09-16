import { useEffect, useId, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Check, X } from "lucide-react";
import { AdaptiveSheet, DialogTitle } from "./ui/AppDialog";
import { FLUSH_EDGE } from "./AppHeader";
import Button from "./Button";
import TextField from "./TextField";
import { loadContacts } from "@/app/auth/contacts";
import { buildPersonIndex } from "@/app/lib/person-identity";
import { resolveSenderDisplayName, resolveShareableSenderName, resolvePeerName, ownShareableName } from "@/app/lib/app-helpers";
import { type GroupMember } from "@/app/lib/menschen-group-members";
import { getVerwalter, type UserIdentity } from "@/app/auth/identity";
import { groupAdmission } from "@/app/lib/group-guardian-admission";
import { createGroupWithCard, requestGroupCreation } from "@/app/lib/group-create-request";
import { MAX_GROUP_CREATE_MEMBERS } from "@/app/lib/parent-inbox";
import { guardianName } from "@/app/hooks/use-guardian-lock";
import NoticeBox from "./NoticeBox";
import InlineError from "./InlineError";

/**
 * Gruppen-Anlege-Sheet (app-weit) — aus dem MenschenScreen extrahiert, damit
 * auch der Kreis Gruppen anlegen kann. Name + Mitglieder-Multi-Select; bei
 * „Erstellen" wird die Gruppe lokal angelegt (`createGroupWithCard`) + als Chat
 * persistiert, der Aufrufer übernimmt announce + Chat-Öffnen (`onCreated`).
 * Unter 12 mit Verwalter (1730o) entsteht nichts: der Wunsch wird gehalten und
 * der Verwalter gefragt (`requestGroupCreation`, `onRequested`).
 *
 * **Hier stehen keine Bereichs-Schalter** (11.17). Der Moment, in dem jemand
 * eine Gruppe anlegt, ist der schlechteste für diese Wahl: er hat die Gruppe
 * noch nie gesehen und weiss nicht, was „Momente", „Pinnwand" oder „Wer bringt
 * was" für ihn bedeuten — zehn Schalter vor der ersten Nutzung sind zehn Fragen
 * ohne Grundlage (**P13**). Geschaltet wird ausschliesslich in „Gruppe
 * verwalten", dort, wo auch das Ausblenden und das Entfernen sitzen; der
 * Standard ist aus, und ein Bereich mit Inhalt taucht ohnehin von selbst auf
 * (Auto-Aktivität, 11.17). Es geht nichts verloren — es rückt einen Fingertipp
 * dorthin, wo die Gruppe schon vor einem steht.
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
  // 1589 (Aras, Support #122): „Auch deren Alte Geräte Sichtbar." Diese Liste
  // hing an der Kontakt-Zeile, und die gibt es je GERÄT — ein Mensch mit Handy
  // und Rechner stand hier zweimal, mit derselben Aufschrift und ohne dass man
  // die Zeilen unterscheiden konnte. Die Menschen-Liste faltet das seit 538o
  // (`collapsePersons`), diese Auswahl nicht; sie war die letzte Stelle, an der
  // Aregoland Geräte statt Menschen anbietet.
  //
  // **Beweis-Modus, nicht der volle Index** (1561/1650): Was hier gewählt wird,
  // wird MITGLIED einer Gruppe — die Kennung dieser Zeile ist ein Zustell-Ziel,
  // kein Anzeigewert. Eine behauptete Geräte-Liste dürfte darum nicht
  // entscheiden, welcher von zwei echten Kontakten die Zeile ist; sonst lädt
  // ein Fremder sich über eine untergeschobene Behauptung in fremde Gruppen.
  // Ungefaltet bleibt damit, was nur behauptet ist — eine Zeile zu viel ist
  // der richtige Preis (dieselbe Abwägung wie in `collapsePersons`).
  const index = buildPersonIndex({ provenOnly: true });
  const kontakte = loadContacts();
  const kontaktIds = new Set(kontakte.map((k) => k.deviceId));
  const gesehen = new Set<string>();
  const kandidaten: { deviceId: string; displayName: string; label: string }[] = [];
  for (const c of kontakte) {
    const pid = index.personIdOf(c.deviceId);
    if (gesehen.has(pid)) continue;
    gesehen.add(pid);
    // Vertreter: das Hauptgerät, sonst die Zeile, die wir gerade in der Hand
    // haben. Beides sind echte Kontakt-Kennungen, also bleibt die Zeile
    // ansprechbar — dieselbe Regel wie bei der Menschen-Liste.
    const geraete = index.devicesOf(c.deviceId);
    const haupt = geraete.find((d) => index.isMain(d.deviceId))?.deviceId;
    const vertreter = haupt && kontaktIds.has(haupt) ? haupt : c.deviceId;
    kandidaten.push({
      deviceId: vertreter,
      displayName: resolveShareableSenderName(vertreter),
      label: resolveSenderDisplayName(vertreter),
    });
  }
  return kandidaten;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}

export default function NewGroupModal({
  open, identity, onClose, onCreated, onRequested, initialMemberIds,
}: {
  open: boolean;
  identity: UserIdentity;
  onClose: () => void;
  onCreated: (groupId: string) => void;
  /**
   * 1730o: The account asked its guardian instead of creating. Nothing exists
   * yet — the caller only closes the sheet; the wish stands in the Kreis.
   */
  onRequested: () => void;
  /** Vorbelegte Mitglieder-Auswahl (z.B. die Mitglieder eines Kreises) — abwählbar. */
  initialMemberIds?: string[];
}) {
  const { t } = useTranslation();
  const nameInputId = useId();
  const errorId = useId();
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [contacts, setContacts] = useState(() => loadGroupCandidates());
  // 1730o: Unter 12 mit Verwalter wird aus „Anlegen" eine Bitte. Die Frage wird
  // beim Öffnen gestellt — derselbe Schnappschuss wie die Kandidaten.
  const [admission, setAdmission] = useState(() => groupAdmission());
  const [requestError, setRequestError] = useState<string | null>(null);
  // Bereiche stehen standardmäßig AUS (Aras) — der Ersteller schaltet ein, was gebraucht wird.

  useEffect(() => {
    if (open) {
      setName("");
      setAdmission(groupAdmission());
      setRequestError(null);
      const candidates = loadGroupCandidates();
      setContacts(candidates);
      // Vorbelegung nur mit tatsächlich wählbaren Kontakten.
      const candidateIds = new Set(candidates.map((c) => c.deviceId));
      setPicked(new Set((initialMemberIds ?? []).filter((id) => candidateIds.has(id))));
    }
    // initialMemberIds bewusst nur beim Öffnen ausgewertet (Schnappschuss).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const askWho = admission === "guardian" ? guardianName(null, getVerwalter()) : null;

  const togglePick = (deviceId: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(deviceId)) next.delete(deviceId);
      else next.add(deviceId);
      return next;
    });
  };

  const handleCreate = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const memberContacts = contacts.filter((c) => picked.has(c.deviceId));
    const owner: GroupMember = {
      deviceId: identity.deviceId,
      // 1187: eigener Name, sonst AL-ID — der rohe Blob-Wert ist bei einem
      // Konto ohne Namen leer (961) und stand bei den anderen als leere Zeile.
      displayName: ownShareableName(),
      role: "owner",
    };
    const members: GroupMember[] = memberContacts.map((c) => ({
      deviceId: c.deviceId,
      // 1187: gespeichert und verschickt — nie die Geräte-Kennung, nie leer.
      displayName: resolvePeerName(c.deviceId, c.displayName),
      role: "member",
    }));
    // 1730o: Die Frage wird beim Tippen noch einmal gestellt, nicht nur beim
    // Öffnen — eine Stufe, die sich dazwischen geändert hat, zählt.
    const nowAdmission = groupAdmission();
    if (nowAdmission === "guardian") {
      // Held is not created (P16): kein Gruppen-Eintrag, keine Karte, keine
      // Einladung. Der Wunsch wartet und steht im Kreis.
      const result = requestGroupCreation({
        name: trimmedName,
        members: members.map((m) => ({ deviceId: m.deviceId, displayName: m.displayName })),
      });
      if (result.kind === "too_many") { setRequestError(t("kreis.newGroup.askTooMany", { max: MAX_GROUP_CREATE_MEMBERS })); return; }
      if (result.kind === "not_stored") { setRequestError(t("kreis.newGroup.askNotStored")); return; }
      onRequested();
      return;
    }
    // 1730v: Kippt die Frage zwischen Öffnen und Tippen auf `none` (der letzte
    // Verwalter ist weg, die Stufe gefallen), bleibt der Knopf gesperrt — und
    // der Grund steht darunter, statt eines grauen Knopfs ohne Wort (P14).
    if (nowAdmission !== "self") {
      setAdmission(nowAdmission);
      setRequestError(t("kreis.newGroup.nobodyCanAnswer"));
      return;
    }
    const meta = await createGroupWithCard({ name: trimmedName, owner, members });
    // Hier werden KEINE Bereiche eingeschaltet — siehe Kopf-Kommentar.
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
      {/* 1730o: Wer vor dem Tippen wissen muss, dass die Gruppe noch nicht
          entsteht, liest es hier — und bei wem es liegt (P14). Der Satz
          nennt den Menschen, nicht die Rolle (1588). */}
      {admission === "guardian" && (
        <div className="px-4 pt-3">
          <NoticeBox tone="info">
            {askWho
              ? t("kreis.newGroup.askHint", { name: askWho })
              : t("kreis.newGroup.askHintNoName")}
          </NoticeBox>
        </div>
      )}
      <footer className="px-4 py-3 border-t border-line flex flex-col gap-2">
        {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
        <InlineError id={errorId}>{requestError}</InlineError>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleCreate()}
            disabled={!name.trim() || admission === "none"}
            className="flex-1"
            aria-describedby={requestError ? errorId : undefined}
          >
            {admission === "guardian" ? t("kreis.newGroup.ask") : t("kreis.newGroup.create")}
          </Button>
        </div>
      </footer>
    </AdaptiveSheet>
  );
}
